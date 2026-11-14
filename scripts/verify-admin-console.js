#!/usr/bin/env node
'use strict';
/**
 * verify-admin-console.js — 管理员账号控制台一期门禁（2026-09-14）
 *
 * A 段（进程内，纯函数）：取 IP 的信任规则 / 掩码 / 指纹 / 节流 / 聚合与异常标记 / 城市离线查询
 * B 段（真起 src/server/server.js + pglite 内存库，HTTP 打）：
 *   登录 / 失败登录 / 活跃 → access_events；总览行正确（遮 IP、用量、失败、登录失败计数、撞码 IP）；
 *   详情可见完整 IP + 城市；非管理员 403（页面与接口）；学校管理员接口永不下发 IP；登录页有告知文案。
 * 不调 AI、不花钱、不连生产库。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
process.env.YUKE_PG_URL = 'pglite://memory';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function partA() {
  console.log('\n═══ A 段 · 纯函数 ═══\n');
  const A = require(path.join(ROOT, 'src/server/access-log'));
  const mk = (remote, headers = {}) => ({ socket: { remoteAddress: remote }, headers });
  ok(A.clientIp(mk('127.0.0.1', { 'x-forwarded-for': '203.0.113.7, 198.51.100.9' })) === '198.51.100.9', '来源回环 + XFF → 取最后一跳（Caddy 追加的那个）');
  ok(A.clientIp(mk('::ffff:127.0.0.1', { 'x-real-ip': '198.51.100.5' })) === '198.51.100.5', '来源回环（v4-mapped）+ X-Real-IP → 用它');
  ok(A.clientIp(mk('203.0.113.50', { 'x-forwarded-for': '1.2.3.4' })) === '203.0.113.50', '来源非回环 → 忽略伪造 XFF，用 socket 地址');
  ok(A.clientIp(mk('::ffff:198.51.100.2')) === '198.51.100.2', 'v4-mapped v6 归一化');
  ok(A.maskIp('198.51.100.9') === '198.51.100.•' && A.maskIp('2001:db8:1:2:3:4:5:6') === '2001:db8:1:2:••', '掩码：v4 遮最后一段，v6 留前 4 组');
  ok(A.fingerprint('YK-ABC').length === 8 && A.fingerprint('YK-ABC') === A.fingerprint('YK-ABC') && A.fingerprint('YK-ABC') !== A.fingerprint('YK-ABD'), '账号指纹 8 位稳定且不同账号不同');
  ok(A.isPrivate('10.1.2.3') && A.isPrivate('192.168.0.9') && A.isPrivate('172.16.5.5') && !A.isPrivate('120.24.78.68'), '内网判定');
  ok(A.geoLabel('127.0.0.1') === '内网', '回环 → 内网');
  const g = A.geoLabel('120.24.78.68');
  ok(/深圳|广东/.test(g), `离线库城市查询：120.24.78.68 → ${g || '(空)'}`);
  // 节流：active 同账号同 IP 10 分钟只记一次；login 每次记
  A._seen.clear();
  const now = Date.now();
  const rows = [
    { tenant: 'T1', code: 'C1', kind: 'login', ip: '1.1.1.1', ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120', day: '2026-09-14', first_at: new Date(now - 1000).toISOString(), last_at: new Date(now - 1000).toISOString(), hits: 1 },
    { tenant: 'T1', code: 'C1', kind: 'active', ip: '1.1.2.1', ua: '', day: '2026-09-14', first_at: new Date(now - 5000).toISOString(), last_at: new Date(now - 5000).toISOString(), hits: 3 },
    { tenant: 'T1', code: 'C1', kind: 'active', ip: '1.1.3.1', ua: '', day: '2026-09-13', first_at: new Date(now - 90000000).toISOString(), last_at: new Date(now - 90000000).toISOString(), hits: 1 },
    { tenant: 'T1', code: 'C2', kind: 'active', ip: '1.1.4.1', ua: '', day: '2026-09-13', first_at: new Date(now - 90000000).toISOString(), last_at: new Date(now - 90000000).toISOString(), hits: 1 },
    { tenant: 'T1', code: 'C2', kind: 'active', ip: '1.1.5.1', ua: '', day: '2026-09-12', first_at: new Date(now - 180000000).toISOString(), last_at: new Date(now - 180000000).toISOString(), hits: 1 },
    { tenant: '', code: 'YK-NOPE', kind: 'login_failed', ip: '9.9.9.9', ua: '', day: '2026-09-14', first_at: new Date(now - 100).toISOString(), last_at: new Date(now - 100).toISOString(), hits: 12 },
    { tenant: 'T2', code: 'C9', kind: 'login', ip: '8.8.8.8', ua: 'Mozilla/5.0 (Macintosh; Mac OS X) Safari/605', day: '2026-09-14', first_at: new Date(now - 200).toISOString(), last_at: new Date(now - 200).toISOString(), hits: 1 },
  ];
  const agg = A.aggregate(rows, { now });
  const t1 = agg.byTenant.T1;
  ok(t1 && t1.nets === 5 && t1.flags.some((f) => f.code === 'multi-net'), '同账号 5 个不同网段 → 疑似转发标记');
  ok(t1 && t1.lastIp === '1.1.1.1' && t1.lastUa === 'Windows Chrome' && t1.codes.length === 2, '最近 IP / 设备摘要 / 两个码归并');
  ok(agg.bruteIps.length === 1 && agg.bruteIps[0].ip === '9.9.9.9' && agg.bruteIps[0].fails === 12, '同 IP 1 小时登录失败 ≥10 → 撞码 IP');
  ok(agg.byTenant.T2 && agg.byTenant.T2.lastUa === 'macOS Safari', 'UA 摘要不引解析库');
  const C = require(path.join(ROOT, 'src/server/admin-console'));
  ok(C.maskCode('YK-AE91D4') === 'YK-AE••D4', '码遮中段');
  ok(C.stageOf('v2:lessonGenerateFormal') === 'lecture' && C.stageOf('v2:generatePptPageCandidates') === 'ppt', '通道 → 环节');
}

function req(base, method, p, { body, cookie, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const r = http.request(`${base}${p}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const buf = Buffer.concat(chunks); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) { /* raw */ } resolve({ status: res.statusCode, headers: res.headers, json, text: buf.toString('utf8') }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cookieOf = (res) => (res.headers['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');

async function partB() {
  console.log('\n═══ B 段 · 真起服务（pglite 内存库）═══\n');
  const PORT = 8600 + Math.floor(Math.random() * 300);
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-admin-console-'));
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({
    'YK-VERIFY-ADMIN': { name: '平台管理员', quotaCNY: 100, createdAt: now, disabled: false },
    'YK-VERIFY-T1': { name: '王老师', quotaCNY: 100, createdAt: now, disabled: false },
  }));
  const base = `http://127.0.0.1:${PORT}/yuke`;
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], {
    env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT), YUKE_ADMIN_CODES: 'YK-VERIFY-ADMIN', YUKE_PG_URL: 'pglite://memory' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  try {
    const deadline = Date.now() + 90000; let up = false;
    while (Date.now() < deadline) { try { const r = await req(base, 'GET', '/healthz'); if (r.status === 200) { up = true; break; } } catch (_) { /* 未起 */ } await sleep(500); }
    ok(up, '服务起来了');
    if (!up) { console.log(logs.slice(-3000)); return; }

    const lp = await req(base, 'GET', '/login.html');
    ok(/记录登录 IP/.test(lp.text) && /90 天/.test(lp.text), '登录页有告知文案（记什么 / 保留 90 天 / 仅管理员可见）');

    const XFF = { 'x-forwarded-for': '203.0.113.7, 198.51.100.9', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' };
    const la = await req(base, 'POST', '/api/login', { body: { code: 'YK-VERIFY-ADMIN' }, headers: XFF });
    const admin = cookieOf(la);
    const lt = await req(base, 'POST', '/api/login', { body: { code: 'YK-VERIFY-T1' }, headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Mac OS X) Safari/605' } });
    const teacher = cookieOf(lt);
    const tenant = lt.json && lt.json.userId;
    ok(la.json && la.json.ok && lt.json && lt.json.ok && tenant, `两个账号登录成功（老师租户 ${tenant}）`);
    for (let i = 0; i < 11; i++) await req(base, 'POST', '/api/login', { body: { code: 'YK-NOPE' }, headers: { 'x-forwarded-for': '198.51.100.77' } });
    await req(base, 'POST', '/api/ipc/notebook:getAll', { body: { args: [] }, cookie: teacher, headers: { 'x-forwarded-for': '198.51.100.9', 'user-agent': 'Mozilla/5.0 (Macintosh; Mac OS X) Safari/605' } });
    // 用量与失败：直接写老师的台账文件（与生产同格式）
    const udir = path.join(DATA, 'users', tenant); fs.mkdirSync(path.join(udir, 'userData'), { recursive: true });
    fs.writeFileSync(path.join(udir, 'usage.jsonl'), [
      { at: now, kind: 'text', channel: 'v2:generateSchedule', tokensIn: 1000, tokensOut: 200, cny: 0.0012 },
      { at: now, kind: 'text', channel: 'v2:lessonGenerateFormal', tokensIn: 3000, tokensOut: 900, cny: 0.0042 },
      { at: now, kind: 'image', channel: 'v2:generatePptPageCandidates', tokensIn: 0, tokensOut: 0, cny: 0.25 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n');
    fs.writeFileSync(path.join(udir, 'userData', 'trace.jsonl'), JSON.stringify({ at: now, ok: false, channel: 'v2:generatePptPlan', errorMsg: '429 too many requests', failClass: 'ratelimit', ms: 12 }) + '\n');
    await sleep(800);   // fire-and-forget 落库

    // A legacy summary alone must never be displayed as a new evaluation.
    const reports = path.join(DATA, 'reports');
    const day = '2026-11-13';
    const run = path.join(reports, 'evals', 'nightly-' + day);
    fs.mkdirSync(run, { recursive: true });
    const summary = { at: now, expected: 9, counts: { review: 9 }, complete: true, budget: { calls: 18 } };
    fs.writeFileSync(path.join(run, 'nightly-summary.json'), JSON.stringify(summary));
    const evaluation = (cookie) => req(base, 'GET', '/api/admin/evaluation/latest', { cookie });
    ok((await evaluation(admin)).json?.latest === null, '旧评测结果不会显示成新版凭据');
    ok((await evaluation(teacher)).status === 403, '普通教师无法读取平台评测管理记录');
    const receipt = path.join(reports, 'platform-eval-' + day + '.json');
    fs.writeFileSync(receipt, JSON.stringify({ mode: 'evaluation-only', evaluationAt: now, instrumentHealthy: true }));
    const latest = (await evaluation(admin)).json?.latest;
    ok(latest?.day === day && latest?.counts.review === 9 && latest?.calls === 18, '管理员读取匹配的新版评测凭据');
    fs.writeFileSync(path.join(DATA, 'platform-nightly-active'), 'test');
    ok((await req(base, 'GET', '/morning', { cookie: teacher })).status === 410, '接管后旧晨报页面已撤下');
    ok((await req(base, 'GET', '/api/admin/nightly/state', { cookie: admin })).status === 410, '接管后旧夜巡管理入口已撤下');

    const ov = await req(base, 'GET', '/api/admin/accounts?days=7', { cookie: admin });
    const rows = (ov.json && ov.json.rows) || [];
    const tr = rows.find((r) => r.tenant === tenant); const ar = rows.find((r) => r.tenant === (la.json && la.json.userId));
    ok(tr && ar, `总览有两个账号（共 ${rows.length} 行）`);
    ok(tr && tr.lastIp === '198.51.100.•' && tr.logins === 1 && tr.ips === 2, `老师行：最近 IP 遮最后一段（${tr && tr.lastIp}）· 登录 1 · IP 数 2（登录 127.0.0.1 + 活跃 198.51.100.9）`);
    ok(ar && ar.lastIp === '198.51.100.•', `管理员行：来源回环 + XFF 取最后一跳并遮掩（${ar && ar.lastIp}）`);
    ok(tr && tr.calls === 3 && tr.tokensIn === 4000 && tr.tokensOut === 1100 && tr.images === 1 && Math.abs(tr.cny - 0.255) < 1e-3, '老师行：用量汇总（3 次 · tokens 4000/1100 · 1 张图 · ¥0.255）');
    ok(tr && tr.traceFailed === 1 && tr.jobsFailed === 0, '老师行：trace 失败 1 次进统计');
    ok(tr && tr.codes.length === 1 && tr.codes[0].masked === 'YK-VE••T1', `码遮中段（${tr && tr.codes[0].masked}）`);
    ok(ov.json.bruteIps.length === 1 && ov.json.bruteIps[0].fails === 11 && ov.json.bruteIps[0].ip === '198.51.100.•', '同 IP 11 次失败登录 → 撞码提示（遮掩）');
    ok(ov.json.retentionDays === 90, '保留期 90 天');

    const ac = await req(base, 'GET', `/api/admin/account/${encodeURIComponent(tenant)}/access?days=30`, { cookie: admin });
    const acRows = (ac.json && ac.json.rows) || [];
    ok(acRows.some((r) => r.ip === '198.51.100.9' && r.kind === 'active') && acRows.some((r) => r.ip === '127.0.0.1' && r.kind === 'login'), '详情：完整 IP 可见（活跃 198.51.100.9 / 登录 127.0.0.1）');
    ok(acRows.every((r) => typeof r.geo === 'string') && acRows.find((r) => r.ip === '127.0.0.1').geo === '内网', '详情：城市列存在，回环显示「内网」');
    const us = await req(base, 'GET', `/api/admin/account/${encodeURIComponent(tenant)}/usage?days=30`, { cookie: admin });
    ok(us.json && us.json.byStage && us.json.byStage.lecture && us.json.byStage.lecture.tokensIn === 3000 && Object.keys(us.json.byDay).length === 1, '用量详情：按环节 / 按天');
    const fl = await req(base, 'GET', `/api/admin/account/${encodeURIComponent(tenant)}/failures?days=7`, { cookie: admin });
    ok(fl.json && fl.json.clusters.length === 1 && /ratelimit/.test(fl.json.clusters[0].key), '失败详情：按 通道×归因 聚类');

    const pg = require(path.join(ROOT, 'src/main/database/pg/client'));
    // 留痕在服务子进程的内存库里，这里只验接口行为；子进程日志不应有写入失败
    ok(!/\[access\] 写入失败/.test(logs), '子进程无 access 写入失败告警');

    const t403 = await req(base, 'GET', '/api/admin/accounts', { cookie: teacher });
    const tPage = await req(base, 'GET', '/admin', { cookie: teacher });
    const aPage = await req(base, 'GET', '/admin', { cookie: admin });
    ok(t403.status === 403 && tPage.status === 403, '老师：接口与页面均 403');
    ok(aPage.status === 200 && /账号控制台/.test(aPage.text) && /仅平台管理员可见|IP 只用于/.test(aPage.text), '管理员：/admin 页面 200 且含用途说明');

    // 学校管理员永不下发 IP
    const cs = await req(base, 'POST', '/api/admin/school', { cookie: admin, body: { name: '验证职院', tier: '专业群版' } });
    const sid = cs.json && cs.json.school && cs.json.school.schoolId;
    const sa = sid && await req(base, 'POST', '/api/admin/school/invite', { cookie: admin, body: { schoolId: sid, name: '张主任', role: 'school_admin' } });
    const saCookie = sa && sa.json && sa.json.code ? cookieOf(await req(base, 'POST', '/api/login', { body: { code: sa.json.code } })) : '';
    const st = saCookie ? await req(base, 'GET', '/api/school/teachers', { cookie: saCookie }) : { text: '' };
    const so = saCookie ? await req(base, 'GET', '/api/school/overview', { cookie: saCookie }) : { text: '' };
    ok(saCookie && !/"ip"|"lastIp"|"geo"/.test(st.text + so.text), '学校管理员接口：响应里没有任何 IP / 城市字段');
    const sAdmin = saCookie ? await req(base, 'GET', '/api/admin/accounts', { cookie: saCookie }) : { status: 0 };
    ok(sAdmin.status === 403, '学校管理员打平台控制台接口 → 403');
    void pg;
  } finally {
    child.kill();
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

(async () => {
  partA();
  await partB();
  console.log(`\n[verify-admin-console] ${pass} 过 / ${fail} 败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('[verify-admin-console] 致命：', e); process.exit(1); });
