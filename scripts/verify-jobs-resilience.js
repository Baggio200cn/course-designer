#!/usr/bin/env node
'use strict';
/**
 * verify-jobs-resilience.js — 作业台抗卡死门禁（2026-09-19 事故：4 张卡死的单占满槽位，队列停摆 3 小时）
 *
 * A 段（进程内 · pglite 内存库 · 假 handler，不调 AI）：
 *   ① 单张任务最长运行时限：卡死的单到点判超时、释放槽位、后面的单照跑；首次超时自动重试一次，再超时判失败
 *   ② 有序自愈：弃用的卡死单过多 / 堆水位过线 → 停止领单，跑完手头的交给 onDrainExit；进程内 Worker 只告警不停领
 *   ③ 下载带超时：对端发了响应头不给 body → 到点中止（不是无限等）；正常与 404 行为不变
 *   ④ 向量索引内存模型：查缺只要 hash、分批嵌入分批落库、中途死掉已落库的不白算、上游全挂两批即停
 *   ⑤ 停摆探测：有单排队超时限且期间无单结束 → stalled；有单结束 → 解除
 *   ⑥ 管理员总览与批量取消：必须带条件；按账号 × 类型取消；在跑的只打标记
 * B 段（真起 server.js）：/api/jobs 带 queue；healthz 带 stalled；/api/admin/jobs 管理员 200、老师 403；无条件批量取消 400
 * C 段（静态）：配图 / 视频下载不再裸 fetch；索引幂等键一门课一张；Worker 以非零码自愈退出；任务台与夜跑体检接线
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
process.env.YUKE_PG_URL = 'pglite://memory';   // 门禁绝不连生产库
const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
const { runWorkerLoop, maxRunMsFor, CHANNEL_MAX_MIN } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
const { downloadWithTimeout } = require(path.join(ROOT, 'src/main/api/request-utils.js'));
const mi = require(path.join(ROOT, 'src/main/services/material-index.service.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 10000, step = 40 } = {}) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(step); } }
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const ctx = { runAs(c, fn) { return fn(); }, setScope() {} };
const handlers = new Map();
handlers.set('test:hang', () => new Promise(() => {}));                 // 永不结束
handlers.set('test:quick', async () => ({ success: true, data: { ok: true } }));
const quiet = () => {};

async function partA() {
  console.log('\n═══ A 段 · 抗卡死行为 ═══\n');
  await client.ensureSchema();

  // ① 时限
  ok(maxRunMsFor('v2:generatePptPageCandidates') === 15 * 60000 && maxRunMsFor('v2:unknownChannel') >= 60000 && CHANNEL_MAX_MIN['v2:buildMaterialIndex'] >= 60, '① 每类任务有最长运行时限（配图 15 分钟、索引 60 分钟、其余默认）');
  const w1 = runWorkerLoop({ handlers, ctx }, { name: 'w1', concurrency: 1, pollMs: 40, heartbeatMs: 100000, maxRunMs: { 'test:hang': 300 }, log: quiet, healthCheckMs: 100000 });
  const h1 = await store.enqueue({ tenant: 'T1', channel: 'test:hang', payload: { n: 1 }, maxAttempts: 1 });
  const q1 = await store.enqueue({ tenant: 'T2', channel: 'test:quick', payload: { n: 1 } });
  const doneQ = await until(async () => { const j = await store.get(q1.job.id); return j && j.status === 'done' ? j : null; }, { timeout: 6000 });
  const hung = await store.get(h1.job.id);
  ok(hung.status === 'failed' && /最长运行时限/.test(hung.error || ''), `① 卡死的单到点判超时失败（status=${hung.status}）`);
  ok(Boolean(doneQ), '① 槽位释放：排在后面的单照常跑完（并发 1 也不被堵死）');
  ok(w1.leaked === 1, `① 弃用的卡死单计数 = 1（实际 ${w1.leaked}）`);
  const h2 = await store.enqueue({ tenant: 'T1', channel: 'test:hang', payload: { n: 2 } });   // 默认 3 次机会
  const retried = await until(async () => { const j = await store.get(h2.job.id); return j && j.attempt === 1 && j.status === 'queued' ? j : null; }, { timeout: 4000 });
  ok(Boolean(retried) && /自动重试一次/.test(retried.error || ''), '① 首次超时 → 回队列自动重试一次（退避后再领）');
  await client.query("UPDATE jobs SET not_before = now() WHERE id = $1", [h2.job.id]);
  const dead = await until(async () => { const j = await store.get(h2.job.id); return j && j.status === 'failed' ? j : null; }, { timeout: 6000 });
  ok(Boolean(dead) && dead.attempt === 2, `① 第二次仍超时 → 判失败，不再无限重试（attempt=${dead && dead.attempt}）`);
  w1.stop();

  // ② 自愈
  let exit2 = null;
  const w2 = runWorkerLoop({ handlers, ctx }, { name: 'w2', concurrency: 1, pollMs: 40, heartbeatMs: 100000, maxRunMs: { 'test:hang': 200 }, leakedMax: 1, healthCheckMs: 50, log: quiet, onDrainExit: (x) => { exit2 = x; } });
  await store.enqueue({ tenant: 'T3', channel: 'test:hang', payload: { n: 3 }, maxAttempts: 1 });
  await until(() => exit2, { timeout: 5000 });
  ok(exit2 && /卡死/.test(exit2.reason) && exit2.running === 0, `② 弃用的卡死单达阈值 → 排空后交给 onDrainExit（${exit2 && exit2.reason}）`);
  const late = await store.enqueue({ tenant: 'T3', channel: 'test:quick', payload: { n: 99 } });
  await sleep(400);
  ok((await store.get(late.job.id)).status === 'queued', '② 排空 / 退出后不再领新单');
  w2.stop();
  let exit3 = null;
  const w3 = runWorkerLoop({ handlers, ctx }, { name: 'w3', concurrency: 2, pollMs: 40, healthCheckMs: 50, log: quiet, health: () => ({ heapUsed: 900, heapLimit: 1000, rss: 1 }), onDrainExit: (x) => { exit3 = x; } });
  await until(() => exit3, { timeout: 3000 });
  ok(exit3 && /堆内存/.test(exit3.reason), `② 堆水位过线（90% > 72%）→ 有序重启（${exit3 && exit3.reason}）`);
  w3.stop();
  const w4 = runWorkerLoop({ handlers, ctx }, { name: 'w4', inprocess: true, concurrency: 1, pollMs: 40, healthCheckMs: 50, log: quiet, health: () => ({ heapUsed: 900, heapLimit: 1000, rss: 1 }) });
  const stillRuns = await until(async () => { const j = await store.get(late.job.id); return j && j.status === 'done'; }, { timeout: 4000 });
  ok(Boolean(stillRuns) && w4.draining === null, '② 进程内 Worker（与网页同进程）水位过线只告警：不停领、不退出');
  w4.stop();

  // ③ 下载超时
  const srv = http.createServer((req, res) => {
    if (req.url === '/hang') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.write('x'); return; }   // 给了头和 1 字节，然后永远不结束
    if (req.url === '/ok') { res.writeHead(200); res.end(Buffer.from('PNGDATA')); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const t0 = Date.now(); let e3 = null;
  try { await downloadWithTimeout(base + '/hang', { timeoutMs: 300, retries: 1, backoffMs: 50 }); } catch (e) { e3 = e; }
  ok(e3 && /下载超时/.test(e3.message) && Date.now() - t0 < 3000, `③ 对端给了响应头却不给完 body → 到点中止并重试后报「下载超时」（${Date.now() - t0} ms，不是无限等）`);
  const g = await downloadWithTimeout(base + '/ok', { timeoutMs: 2000 });
  const n = await downloadWithTimeout(base + '/nope', { timeoutMs: 2000, retries: 0 });
  ok(g.ok && g.buffer.toString() === 'PNGDATA' && n.ok === false && n.status === 404, '③ 正常下载拿到完整内容；404 如实返回 ok:false');
  srv.closeAllConnections && srv.closeAllConnections(); srv.close();

  // ④ 向量索引
  const mkDb = () => { const d = { have: new Set(), hashCalls: 0, vecCalls: 0, upserts: [] };
    d.listPassageHashes = async (hs) => { d.hashCalls++; return hs.filter((h) => d.have.has(h)); };
    d.listPassageVectors = async () => { d.vecCalls++; return []; };
    d.upsertPassageVectors = async (rows) => { d.upserts.push(rows.length); rows.forEach((r) => d.have.add(r.hash)); return rows.length; };
    return d; };
  const passages = Array.from({ length: 95 }, (_, i) => ({ hash: mi.hashPassage('段落 ' + i), text: '段落 ' + i, source: 't', index: i + 1 }));
  const embedOk = { calls: 0, embedTexts: async (texts, { onProgress } = {}) => { embedOk.calls += texts.length; if (onProgress) onProgress(texts.length, texts.length); return texts.map(() => [0.1, 0.2, 0.3]); } };
  const d1 = mkDb();
  const r1 = await mi.ensureIndex({ db: d1, embed: embedOk, passages });
  ok(d1.hashCalls === 1 && d1.vecCalls === 0, '④ 查缺只查 hash（不再把整段向量读回内存）');
  ok(JSON.stringify(d1.upserts) === JSON.stringify([40, 40, 15]) && r1.embedded === 95 && r1.failed === 0, `④ 分批嵌入分批落库：95 段 → ${JSON.stringify(d1.upserts)}`);
  const d2 = mkDb(); let batchNo = 0;
  const embedCrash = { embedTexts: async (texts) => { batchNo++; if (batchNo === 2) throw new Error('进程被杀'); return texts.map(() => [1]); } };
  let crashed = false; try { await mi.ensureIndex({ db: d2, embed: embedCrash, passages }); } catch (_) { crashed = true; }
  embedOk.calls = 0;
  const r2 = await mi.ensureIndex({ db: d2, embed: embedOk, passages });
  ok(crashed && d2.upserts[0] === 40 && r2.existing === 40 && embedOk.calls === 55, `④ 中途死掉：已落库的 40 段不白算，重跑只嵌剩下的 ${embedOk.calls} 段`);
  const d3 = mkDb(); let deadCalls = 0;
  const r3 = await mi.ensureIndex({ db: d3, embed: { embedTexts: async (texts) => { deadCalls++; return texts.map(() => null); } }, passages });
  ok(deadCalls === 2 && r3.embedded === 0 && r3.failed === 95, `④ 上游全挂：连续两批全败即停（只调了 ${deadCalls} 批，不空转几千次）`);

  // ⑤ 停摆探测
  await client.query("DELETE FROM jobs");
  const s0 = await store.stats();
  ok(s0.stalled === false && s0.queued === 0, '⑤ 空队列不算停摆');
  const old = await store.enqueue({ tenant: 'T5', channel: 'test:quick', payload: { n: 5 } });
  await client.query("UPDATE jobs SET created_at = now() - interval '25 minutes' WHERE id = $1", [old.job.id]);
  const s1 = await store.stats();
  ok(s1.stalled === true && s1.oldestQueuedSec > 1400, `⑤ 有单排了 25 分钟且期间没有任何单结束 → stalled（oldestQueuedSec=${s1.oldestQueuedSec}）`);
  const fin = await store.enqueue({ tenant: 'T6', channel: 'test:quick', payload: { n: 6 } });
  await client.query("UPDATE jobs SET status = 'done', finished_at = now() WHERE id = $1", [fin.job.id]);
  const s2 = await store.stats();
  ok(s2.stalled === false, '⑤ 刚有单结束（队列在流动）→ 不算停摆');

  // ⑥ 总览与批量取消
  await client.query("DELETE FROM jobs");
  for (let i = 0; i < 5; i++) await store.enqueue({ tenant: 'TA', channel: 'test:quick', payload: { i } });
  for (let i = 0; i < 2; i++) await store.enqueue({ tenant: 'TB', channel: 'test:hang', payload: { i } });
  const run1 = await store.claim('wX', { leaseSec: 90 });
  const ov = await store.overview();
  ok(ov.running.length === 1 && ov.running[0].id === run1.job.id && ov.queued.reduce((s, x) => s + x.n, 0) === 6 && ov.queued.some((x) => x.tenant === 'TA' && x.channel === 'test:quick'), '⑥ 总览：在跑逐张、排队按账号 × 类型汇总');
  let eC = null; try { await store.cancelMany({}); } catch (e) { eC = e; }
  ok(eC && /至少给一个条件/.test(eC.message), '⑥ 批量取消不带条件 → 拒绝（防误清全库）');
  const tenantOfRun = run1.job.tenant;
  const c1 = await store.cancelMany({ tenant: 'TB', channel: 'test:hang' });
  const c2 = await store.cancelMany({ ids: [run1.job.id], includeRunning: true });
  const st = await store.stats();
  ok(c1.cancelled === (tenantOfRun === 'TB' ? 1 : 2) && c2.flaggedRunning === 1 && st.cancelled >= 1, `⑥ 按账号 × 类型取消排队的 ${c1.cancelled} 张；在跑的只打取消标记（${c2.flaggedRunning} 张）`);
}

function req(base, method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const r = http.request(`${base}${p}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(t); } catch (_) { /* raw */ } resolve({ status: res.statusCode, headers: res.headers, json, text: t }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cookieOf = (res) => (res.headers['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');

async function partB() {
  console.log('\n═══ B 段 · 真起服务 ═══\n');
  const PORT = 9400 + Math.floor(Math.random() * 300);
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-jobs-res-'));
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({
    'YK-VERIFY-ADMIN': { name: '平台管理员', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false },
    'YK-VERIFY-T': { name: '老师', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false },
  }));
  const base = `http://127.0.0.1:${PORT}/yuke`;
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], { env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT), YUKE_ADMIN_CODES: 'YK-VERIFY-ADMIN', YUKE_PG_URL: 'pglite://memory' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  try {
    const up = await until(async () => { try { return (await req(base, 'GET', '/healthz')).status === 200; } catch (_) { return false; } }, { timeout: 90000, step: 500 });
    ok(up, '服务起来了');
    if (!up) { console.log(logs.slice(-2000)); return; }
    const hz = await req(base, 'GET', '/healthz');
    ok(hz.json.jobs && hz.json.jobs.stalled === false && typeof hz.json.jobs.oldestQueuedSec === 'number' && typeof hz.json.jobs.oldestRunningSec === 'number', 'healthz.jobs 带 stalled / oldestQueuedSec / oldestRunningSec（夜跑仪器体检与告警的数据源）');
    const admin = cookieOf(await req(base, 'POST', '/api/login', { body: { code: 'YK-VERIFY-ADMIN' } }));
    const teacher = cookieOf(await req(base, 'POST', '/api/login', { body: { code: 'YK-VERIFY-T' } }));
    const lj = await req(base, 'GET', '/api/jobs?limit=5', { cookie: teacher });
    ok(lj.json && Array.isArray(lj.json.jobs) && lj.json.queue && lj.json.queue.stalled === false && typeof lj.json.queue.queued === 'number', '老师的 /api/jobs 带全平台队列事实 queue（任务台据此区分「排队」与「执行服务异常」）');
    const oa = await req(base, 'GET', '/api/admin/jobs', { cookie: admin });
    ok(oa.status === 200 && oa.json && oa.json.stats && Array.isArray(oa.json.running) && Array.isArray(oa.json.queued) && oa.json.stallWatch, '平台管理员 /api/admin/jobs：总览可读');
    const ot = await req(base, 'GET', '/api/admin/jobs', { cookie: teacher });
    ok(ot.status === 403, '老师账号读不到任务总览（403）');
    const bad = await req(base, 'POST', '/api/admin/jobs/cancel', { cookie: admin, body: {} });
    ok(bad.status === 400 && /条件/.test(JSON.stringify(bad.json)), '无条件批量取消 → 400');
    const good = await req(base, 'POST', '/api/admin/jobs/cancel', { cookie: admin, body: { tenant: 'YK-NOBODY' } });
    ok(good.status === 200 && good.json.cancelled === 0, '带条件批量取消 → 200（没有匹配的单则 0 张）');
    const rw = await req(base, 'POST', '/api/admin/jobs/restart-worker', { cookie: admin, body: {} });
    ok(rw.status === 400, '进程内 Worker 模式下「重启执行服务」如实拒绝（400），不去碰 systemctl');
    const pg = await req(base, 'GET', '/admin', { cookie: admin });
    ok(pg.status === 200 && /任务队列/.test(pg.text) && /重启执行服务/.test(pg.text), '管理后台 /admin 带「任务队列」面板');
  } finally {
    child.kill(); await sleep(300);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

function partC() {
  console.log('\n═══ C 段 · 静态接线 ═══\n');
  const ig = read('src/main/services/image-generator.service.js');
  ok(/downloadWithTimeout\(imageUrl/.test(ig) && !/await fetch\(imageUrl\)/.test(ig), '配图下载走 downloadWithTimeout（裸 fetch(imageUrl) 已清）');
  ok(!/await fetch\(parsed\.videoUrl\)/.test(read('src/main/services/video-generator.service.js')), '视频分段下载同样不再裸 fetch');
  const mh = read('src/main/ipc/v2/material.handlers.js');
  ok(/idempotencyKey: 'mindex:' \+ notebookId,/.test(mh) && !/mindex:' \+ notebookId \+ ':'/.test(mh), '索引单幂等键 = 一门课一张（不再带素材指纹并行重嵌）');
  ok(/for \(let round = 1; round <= 3/.test(mh), '索引单收尾复查指纹，期间素材变过就在同一张单里补一轮');
  const sw = read('src/server/worker.js');
  ok(/onDrainExit/.test(sw) && /process\.exit\(75\)/.test(sw), '外部 Worker 自愈退出用非零码（单元是 Restart=on-failure，exit 0 不会被拉起）');
  const sv = read('src/server/server.js');
  ok(/restartWorkerUnit\(/.test(sv) && /YUKE_STALL_AUTORESTART/.test(sv) && /任务队列停摆/.test(sv), '网页进程：停摆看门狗 + 自动重启执行服务（可关）+ healthz 告警文案');
  const tc = read('src/renderer/src/v2/workbench/TaskConsole.jsx');
  ok(/执行服务异常/.test(tc) && /publishQueue\(/.test(tc) && /全平台/.test(tc), '任务台：停摆时提示「执行服务异常」，排队时显示全平台排队数');
  ok(/job-queue-stalled/.test(read('scripts/deploy/nightly-report.js')) && /job-running-too-long/.test(read('scripts/deploy/nightly-report.js')), '夜跑仪器体检：查队列停摆 / 单张跑太久 / 无 Worker 心跳');
  ok(/listPassageHashes/.test(read('src/main/database/db-pg.js')) && /listPassageHashes/.test(read('src/main/database/db-simple.js')), '两个账本后端都有 listPassageHashes');
}

(async () => {
  try { await partA(); await client.closeAll(); await partB(); partC(); }
  catch (e) { fail++; console.log('  ✗ 异常：' + (e && e.stack || e)); }
  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})();
