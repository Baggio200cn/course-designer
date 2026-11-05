#!/usr/bin/env node
'use strict';
/**
 * nightly-report.js — 夜跑合成考生 + 晨报生成（2026-08-24 老师拍板 ②）
 *
 * 理论落位（见 .claude/release-principles.md 第二部分）：
 *   A 合成监控——机器人考生走**真实 HTTP 生产路径**做一次生成（不是本机 shim，H9 精神）
 *   B 真实用户监控——汇总昨天所有用户的用量/花费/服务错误日志（免费的测试数据）
 *   C 环境体检——出图能力 selfTest（chromium + 中文字形），门禁快查
 *   产出 /opt/yuke/data/reports/morning-YYYY-MM-DD.{md,html}，网页 /yuke/morning 可看，
 *   应用右下角浮标亮红点提醒；Claude 会话开始时按 audit-morning-report 纪律审读。
 *
 * 成本护栏：HTTP合成考生沿用独立账号额度；独立9题另有45分钟/80次文本请求上限。
 *   多阶段实际费用以用量记录为准，不把历史单次进度表费用当成整晚费用。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync, spawnSync } = require('child_process');
const ops = require('./nightly-ops');

const ROOT = path.resolve(__dirname, '../..');
const DATA = process.env.YUKE_DATA_ROOT || '/opt/yuke/data';
const PORT = Number(process.env.YUKE_PORT || 8300);
const BASE = `http://127.0.0.1:${PORT}/yuke`;
const TODAY = ops.dayOf();
const HTTP_DEADLINE = Date.now() + 30 * 60000;
const REPORTS = path.join(DATA, 'reports');
fs.mkdirSync(REPORTS, { recursive: true });

const lines = [];
const add = (s) => { lines.push(s); console.log(s); };
let level = '🟢';   // 产品等级：🟢 正常 / 🟡 观察项（单晚）/ 🔴 稳定缺陷（连续 2 晚，由台账判定）
const worse = (l) => { if (l === '🔴' || (l === '🟡' && level === '🟢')) level = l; };
// 2026-09-13 夜跑重定位：仪器（🟠 盲判）与产品（🔴）分开报；所有发现进台账积攒，达阈值出修复批次
let instr = '🟢';   // 仪器等级：🟢 / 🟠 = 有仪器坏了 → 这一晚的产品结论不可信（盲判）
const instrBad = () => { instr = '🟠'; };
const findings = [];   // {section, code, level:'block'|'warn'|'instr', detail} → nightly-ledger
const F = (section, code, lvl, detail) => findings.push({ section, code, level: lvl, detail });
const { digestJournal, loadLedger, upsertLedger, maybeWriteFixBatch, renderLedgerSection } = require('./nightly-ledger');
const LEDGER = path.join(REPORTS, 'nightly-ledger.json');
const traceFileOf = (uid) => { const a = path.join(DATA, 'users', uid, 'userData', 'trace.jsonl'); return fs.existsSync(a) ? a : path.join(DATA, 'users', uid, 'trace.jsonl'); };
const lineCount = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length; } catch (_) { return 0; } };

// 2026-09-13 仪器修复（新格式晨报首晚就抓到的）：生产在 09-11..13 上了作业台（Postgres + 外部 Worker），
//   长任务通道 POST /api/ipc/<ch> 立即回 {__job:{id}}，结果要按单号轮询 GET /api/jobs/:id 到终态。
//   夜跑仍按同步读 __result → 所有生成"0.0s 失败"、trace 记录仪误报。这里包一层：见单号就等到 done/failed，
//   再还原成 {__result} 形状，下游（含 nightly-eval）不用改。上限 15 分钟。
async function req(method, p, opts = {}) {
  if (Date.now() >= HTTP_DEADLINE) throw new Error('夜巡 HTTP 流程超时（30分钟），停止提交新任务');
  const r = await reqRaw(method, p, opts);
  const job = r && r.json && r.json.__job;
  if (!(method === 'POST' && String(p).startsWith('/api/ipc/') && job && job.id)) return r;
  const t0 = Date.now();
  for (;;) {
    if (Date.now() >= HTTP_DEADLINE) return { status: 200, json: { __error: `夜巡 HTTP 流程超时（30分钟）；任务 #${job.id} 状态待核实，禁止重复提交` }, headers: r.headers };
    if (Date.now() - t0 > 15 * 60 * 1000) return { status: 200, json: { __error: `任务 #${job.id} 超过 15 分钟未完成（${job.channel || ''}）` }, text: '', headers: r.headers };
    await new Promise((res) => setTimeout(res, 2500));
    let s; try { s = await reqRaw('GET', `/api/jobs/${job.id}`, { cookie: opts.cookie }); } catch (_) { continue; }
    const j = s && s.json && s.json.job;
    if (!j) continue;
    if (j.status === 'done') return { status: 200, json: { __result: j.result }, text: '', headers: r.headers, jobMs: Date.now() - t0 };
    if (j.status === 'failed') return { status: 200, json: { __error: j.error || `任务 #${job.id} 失败` }, text: '', headers: r.headers, jobMs: Date.now() - t0 };
    if (j.status === 'cancelled') return { status: 200, json: { __error: `任务 #${job.id} 已取消` }, text: '', headers: r.headers, jobMs: Date.now() - t0 };
  }
}
function reqRaw(method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const r = http.request(`${BASE}${p}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (_) { /* raw */ } resolve({ status: res.statusCode, json: j, text: t, headers: res.headers }); });
    });
    r.on('error', reject);
    r.setTimeout(30000, () => r.destroy(new Error('夜巡 HTTP 请求超时')));
    if (data) r.write(data);
    r.end();
  });
}

const PAUSE_FLAG = path.join(DATA, 'nightly-paused.flag');

async function main() {
  // ── 暂停开关（2026-09-02 B7）───────────────────────────────────────────
  //   维护工程师 8-27 教训：停 YK-NIGHTLY 账号会被本脚本自愈重建，不是开关；
  //   ssh 密码登录被拒、HTTP 管理接口也没有停定时器的动作。正解＝flag 文件：
  //   定时器照常触发，但检到 flag 就整趟跳过（零 AI 花费、零晨报覆盖）。
  // 用户暂停优先于定时/手动入口；恢复必须显式移除暂停标记。
  if (fs.existsSync(PAUSE_FLAG)) {
    let why = '';
    try { why = fs.readFileSync(PAUSE_FLAG, 'utf8').trim(); } catch (_) { /* ignore */ }
    console.log(`[nightly] 已暂停（${why || 'nightly-paused.flag 存在'}），跳过本次夜跑——不生成、不覆盖晨报。`);
    console.log('[nightly] 恢复：删除 ' + PAUSE_FLAG + ' 或 POST /api/admin/nightly/resume');
    process.exit(0);
  }
  const release = ops.lock(path.join(REPORTS, '.nightly-report.lock'));
  process.once('exit', release);

  add(`# 驭课夜跑晨报 · ${TODAY}`);
  add('');
  let pendingCases = [];

  // ── 0. 确保合成考生邀请码在 ─────────────────────────────────────────────
  process.env.YUKE_DATA_ROOT = DATA;
  const ctx = require(path.join(ROOT, 'src/server/context.js'));
  if (!ctx.findInvite('YK-NIGHTLY')) { ctx.createInvite({ name: '夜跑合成考生', code: 'YK-NIGHTLY' }); add('（首次运行：已创建合成考生邀请码 YK-NIGHTLY）'); }

  // ── 0. 仪器体检（2026-09-13）：先验仪器，再看产品。仪器坏 = 盲判，永不混进产品统计 ──
  //   桌面差距引擎曾连续多晚「judge 回复中未找到 JSON」照常出晨报——PPT L3 盲判了好几天没人知道。
  add('## 0 · 仪器体检（🟠 = 盲判警告，当晚必须修仪器）');
  let hz0 = null;
  try {
    hz0 = (await req('GET', '/healthz')).json || null;
    if (!hz0?.ok) throw new Error('healthz没有返回ok，不能把缺数据记为健康');
    const ai = (hz0 && hz0.aiHealth) || {};
    const degraded = ['text', 'image'].filter((k) => ai[k] && ai[k].degraded);
    add(`- 上游 AI 可用：${degraded.length ? '✗ 降级 ' + degraded.map((k) => `${k}(${(ai[k].lastError || '').slice(0, 60)})`).join('，') : '✓ 文本/生图均未降级'}`);
    if (degraded.length) { instrBad(); F('仪器', 'ai-degraded:' + degraded.join('+'), 'instr', degraded.map((k) => ai[k].lastError).join(' | ')); }
    const rq = (hz0 && hz0.render) || {};
    add(`- 渲染队列：active ${rq.active || 0} · queued ${rq.queued || 0} · limit ${rq.limit || '?'}${(rq.queued || 0) > 0 ? '（03:30 仍有排队，异常）' : ''}`);
    if ((rq.queued || 0) > 0) { instrBad(); F('仪器', 'render-queue-stuck', 'instr', `queued=${rq.queued}`); }
    // 2026-09-19 事故（作业台停摆 3 小时无人知）：夜跑开考前先看队列——停摆 / 有单跑了超过 1 小时 / 没有活着的 Worker，当晚的考试结果都不可信
    const jq = (hz0 && hz0.jobs) || null;
    if (jq && !jq.error) {
      const oldRunMin = Math.round((jq.oldestRunningSec || 0) / 60);
      const noWorker = jq.workerMode === 'external' && !(Array.isArray(jq.workersAlive) && jq.workersAlive.length);
      add(`- 作业台：排队 ${jq.queued || 0} · 在跑 ${jq.running || 0} · 最老在跑 ${oldRunMin} 分钟 · Worker ${noWorker ? '✗ 无心跳' : '✓'}${jq.stalled ? ' · ✗ **队列停摆**（最老排队 ' + Math.round((jq.oldestQueuedSec || 0) / 60) + ' 分钟，期间无单结束）' : ''}`);
      if (jq.stalled) { instrBad(); F('仪器', 'job-queue-stalled', 'instr', `queued=${jq.queued} running=${jq.running} oldestQueuedSec=${jq.oldestQueuedSec}`); }
      if (oldRunMin > 60) { instrBad(); F('仪器', 'job-running-too-long', 'instr', `最老在跑 ${oldRunMin} 分钟（单张任务时限应已兜住，超过即时限失效）`); }
      if (noWorker) { instrBad(); F('仪器', 'job-no-worker', 'instr', '外部 Worker 模式下 60 秒内无心跳'); }
    } else { instrBad(); F('仪器', 'job-state-missing', 'instr', jq?.error || '作业台状态缺失'); add('- ! 作业台状态缺失，未验证Worker健康'); }
  } catch (e) { add(`- ✗ healthz 不可达：${e.message}`); instrBad(); F('仪器', 'healthz-unreachable', 'instr', e.message); }
  try {
    const gate = require(path.join(ROOT, 'scripts/verify-delivery-gate'));
    const okL2 = typeof gate.checkPptPagesForExport === 'function';
    add(`- L2 确定性复核器：${okL2 ? '✓ 可加载' : '✗ 缺 checkPptPagesForExport'}`);
    if (!okL2) { instrBad(); F('仪器', 'l2-validator-missing', 'instr', 'verify-delivery-gate 导出缺失'); }
  } catch (e) { add(`- ✗ L2 复核器加载失败：${e.message}`); instrBad(); F('仪器', 'l2-validator-load', 'instr', e.message); }
  add('- 语义评测：本晚另跑固定9题，第1阶段全部语义结论待人工确认，结果见 F 段；旧 HTTP 合成考卷的 L3 仍未覆盖，不借用9题成绩判定它通过。');
  try {
    const df = execFileSync('df', ['-k', '/']).toString().trim().split('\n').pop().split(/\s+/);
    const availGB = Number(df[3]) / 1048576, usePct = df[4];
    add(`- 磁盘：剩余 ${availGB.toFixed(1)} GB（已用 ${usePct}）${availGB < 5 ? ' ✗ 低于 5 GB' : ''}`);
    if (availGB < 5) { instrBad(); F('仪器', 'disk-low', 'instr', `剩余 ${availGB.toFixed(1)} GB`); }
  } catch (_) { instrBad(); F('仪器', 'disk-check-unavailable', 'instr', 'df不可用'); add('- 磁盘：df 不可用'); }
  add('');

  // ── A. 合成考生：真实 HTTP 路径生成一次进度表 ───────────────────────────
  add('## A · 合成考生（真实 HTTP 生产路径）');
  try {
    const hz = hz0 ? { json: hz0 } : await req('GET', '/healthz');
    add(`- healthz：${hz.json && hz.json.ok ? '✓' : '✗'} handlers=${hz.json && hz.json.handlers} 内存=${hz.json && hz.json.memoryMB}MB commit=${hz.json && hz.json.commit} 平台基线=${hz.json && hz.json.platformBaseline === false ? '关' : '开'}`);   // 2026-09-06 老师拍板：基线开/关各跑一轮对照，晨报必须标明这一晚是哪种
    if (!(hz.json && hz.json.ok)) { worse('🟡'); F('A·合成考生', 'healthz-not-ok', 'block', JSON.stringify(hz.json).slice(0, 120)); }

    const login = await req('POST', '/api/login', { body: { code: 'YK-NIGHTLY' } });
    const cookie = (login.headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
    if (!(login.json && login.json.ok)) { add('- ✗ 合成考生登录失败'); worse('🟡'); F('A·合成考生', 'login-failed', 'block', JSON.stringify(login.json).slice(0, 120)); }
    else {
      // 固定复用一个夜跑课程（避免每天堆一个新课）
      const all = await req('POST', '/api/ipc/notebook:getAll', { body: { args: [] }, cookie });
      let nb = ((all.json && all.json.__result && all.json.__result.data) || []).find((x) => x.name === '夜跑专用·整洁代码之道');
      if (!nb) {
        const cr = await req('POST', '/api/ipc/notebook:create', { body: { args: [{ name: '夜跑专用·整洁代码之道', totalHours: 8, hoursPerSession: 2, minutesPerHour: 45, theoryHours: 4, practiceHours: 4, school: '夜跑测试', className: '合成考生班' }] }, cookie });
        nb = cr.json && cr.json.__result && cr.json.__result.data;
      }
      if (!nb) { add('- ✗ 夜跑课程创建失败'); worse('🟡'); F('A·合成考生', 'notebook-create-failed', 'block', ''); }
      else {
        const beforeUsed = (await req('GET', '/api/me', { cookie })).json.quota.used;
        const traceBefore = lineCount(traceFileOf('YK-NIGHTLY'));
        const t0 = Date.now();
        const gen = await req('POST', '/api/ipc/v2:generateSchedule', { body: { args: [{ notebookId: nb.id, courseName: nb.name, school: '夜跑测试', totalHours: 8, hoursPerSession: 2 }] }, cookie });
        const ms = Date.now() - t0;
        const r = gen.json && gen.json.__result;
        const afterUsed = (await req('GET', '/api/me', { cookie })).json.quota.used;
        if (r && r.success) {
          const sch = r.data && r.data.schedule;
          // 课次数组在 schedule.schedule 嵌套字段（2026-08-24 首晚晨报误报"0 次课"的教训）
          const rows = (sch && (Array.isArray(sch.schedule) ? sch.schedule : (sch.sessions || sch.rows || []))).length;
          if (!rows) { worse('🟡'); F('A·合成考生', 'schedule-zero-rows', 'warn', ''); }
          add(`- ${rows ? '✓ 进度表真实生成成功' : '! 进度表生成返回成功但课次为 0（要人工看一眼）'}：${rows} 次课 · 耗时 ${(ms / 1000).toFixed(1)}s · 本次花费 ¥${(afterUsed - beforeUsed).toFixed(4)} · 累计 ¥${afterUsed.toFixed(2)}/100`);
        } else {
          const err = (gen.json && (gen.json.__error || (r && r.error))) || '未知';
          add(`- ✗ 进度表生成失败：${err}（耗时 ${(ms / 1000).toFixed(1)}s）`);
          worse('🟡'); F('A·合成考生', 'schedule-failed', 'block', String(err));
        }
        // 仪器：trace 记录仪——这次真实调用之后 YK-NIGHTLY 的 trace.jsonl 必须多出至少一行
        const traceAfter = lineCount(traceFileOf('YK-NIGHTLY'));
        if (traceAfter > traceBefore) add(`- 仪器·trace 记录仪：✓ 本次调用已落 trace（+${traceAfter - traceBefore} 行）`);
        else { add('- 仪器·trace 记录仪：✗ 真实调用后 trace.jsonl 没有新行——归因/延迟统计从此刻起是盲的'); instrBad(); F('仪器', 'trace-not-recording', 'instr', `before=${traceBefore} after=${traceAfter}`); }
      }
    }
  } catch (e) { add(`- ✗ 合成考生环节异常：${e.message}`); instrBad(); F('仪器', 'synthetic-section-exception', 'instr', e.message); }
  add('');

  // ── A2. 考卷（2026-08-27 B2，审计🔴④修复：晨报从"服务活着吗"回到"质量达标吗"）──
  try {
    const login2 = await req('POST', '/api/login', { body: { code: 'YK-NIGHTLY' } });
    const cookie2 = (login2.headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
    if (login2.json && login2.json.ok) {
      const { runEval } = require('./nightly-eval');
      const ev = await runEval(req, cookie2);
      ev.lines.forEach((l) => add(l));
      for (const issue of ev.stats.instrument || []) { instrBad(); F('仪器', issue, 'instr', issue); }
      // SPC：考卷单晚 🔴 只算观察项（🟡）；连续 2 晚由台账升 🔴
      worse(ev.level === '🔴' ? '🟡' : ev.level);
      // 直接消费结构化发现，不再靠晨报文本正则猜级别，避免把仪器错误升成产品硬伤。
      for (const f of ev.stats.findings || []) F(f.section, f.code, f.level, f.detail);
      if (ev.stats && ev.stats.pending && ev.stats.pending.length) pendingCases = ev.stats.pending.slice();
    } else { add('### A2 · 考卷'); add('- ! 考卷登录失败，本晚跳过'); instrBad(); F('仪器', 'login-failed', 'instr', 'HTTP考卷未执行'); }
  } catch (e) { add('### A2 · 考卷'); add(`- ! 考卷引擎异常：${e.message}`); instrBad(); F('仪器', 'engine-exception', 'instr', e.message); }
  add('');

  // ── B. 真实用户监控：昨天大家用得怎么样 ────────────────────────────────
  add('## B · 昨日账号用量与调用失败（含合成测试账号）');
  try {
    const yday = ops.dayOf(Date.now() - 86400000);
    const usersDir = path.join(DATA, 'users');
    const rows = [];
    for (const uid of (fs.existsSync(usersDir) ? fs.readdirSync(usersDir) : [])) {
      const uf = path.join(usersDir, uid, 'usage.jsonl');
      if (!fs.existsSync(uf)) continue;
      let calls = 0, cny = 0, tin = 0, tout = 0;
      for (const line of fs.readFileSync(uf, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { const j = JSON.parse(line); if (ops.dayOf(Date.parse(j.at)) === yday) { calls++; cny += Number(j.cny) || 0; tin += Number(j.tokensIn) || 0; tout += Number(j.tokensOut) || 0; } } catch (_) { /* ignore */ }
      }
      if (calls) rows.push(`  - ${uid}：${calls} 次调用 · tokens ${tin}/${tout} · ¥${cny.toFixed(3)}`);
    }
    add(rows.length ? `- ${yday} 有 ${rows.length} 个账号存在调用记录（包含合成测试，不能据此推定老师实际使用人数）：` : `- ${yday} 未找到调用记录，不能据此证明老师使用无故障`);
    rows.forEach((r) => add(r));
    // 2026-08-27 B5（审计🟡分诊）：昨日 AI 调用失败按四分类聚合——限流/预审/网络看
    //   基础设施趋势，生成质量类才逐条追 promptHash；SPC：连续两日复现的类才立项。
    const { classifyFailure } = require(path.join(ROOT, 'src/main/api/trace.js'));
    const byClass = {}; let failTotal = 0;
    for (const uid of (fs.existsSync(usersDir) ? fs.readdirSync(usersDir) : [])) {
      const tf = path.join(usersDir, uid, 'userData', 'trace.jsonl');
      const tf2 = fs.existsSync(tf) ? tf : path.join(usersDir, uid, 'trace.jsonl');
      if (!fs.existsSync(tf2)) continue;
      for (const line of fs.readFileSync(tf2, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let j; try { j = JSON.parse(line); } catch (_) { continue; }
        if (j.ok !== false || !Number.isFinite(Date.parse(j.at)) || ops.dayOf(Date.parse(j.at)) !== yday) continue;
        failTotal += 1;
        const c = j.failClass || classifyFailure(j.errorMsg);
        byClass[c] = (byClass[c] || 0) + 1;
      }
    }
    if (failTotal) {
      const CLS = { ratelimit: '限流', censor: '平台预审', network: '网络/超时', quality: '生成质量', other: '其他' };
      add(`- 昨日失败调用 ${failTotal} 次，归因：${Object.entries(byClass).map(([k, v]) => `${CLS[k] || k} ${v}`).join(' · ')}`);
      if (byClass.quality) { add('  - ⚠ 有「生成质量」类失败——用 /api/admin/trace?failed=1 逐条看 promptHash 是否同源'); worse('🟡'); }
    } else add('- 昨日日志未记录失败调用；这不代表教学产物质量通过或未记录的故障不存在');
  } catch (e) { add(`- ! 用量汇总异常：${e.message}`); worse('🟡'); }
  add('');

  // ── D. 服务日志提炼（2026-09-13）：近 24h journal 按标签聚类 + 重启次数，簇进台账积攒 ──
  add('## D · 服务日志提炼（近 24 小时）');
  let digest = null;
  try {
    const perUnit = ['yuke-web', 'yuke-worker'].map(unit => {
      const out = execFileSync('journalctl', ['-u', unit, '--since', '24 hours ago', '--no-pager', '-o', 'short-iso'], { maxBuffer: 32 * 1024 * 1024, timeout: 15000 }).toString();
      const d = digestJournal(out);
      add(`- ${unit}：日志 ${d.total} 行，PID切换至少 ${d.restarts} 次，失败 ${d.failedUnits} 次`);
      return { ...d, clusters: d.clusters.map(c => ({ ...c, tag: `${unit}/${c.tag}` })) };
    });
    digest = { total: 0, errorLines: 0, restarts: 0, failedUnits: 0, clusters: [] };
    for (const d of perUnit) { for (const k of ['total', 'errorLines', 'restarts', 'failedUnits']) digest[k] += d[k]; digest.clusters.push(...d.clusters); }
    add(`- 日志 ${digest.total} 行 · 错误/失败类 ${digest.errorLines} 行 · PID切换至少 ${digest.restarts} 次 · systemd 失败 ${digest.failedUnits} 次`);
    if (perUnit.some(d => d.restarts >= 3)) { add(`  - ⚠ 单服务观察到至少3次PID切换，需核对部署和进程日志；PID计数只是重启线索`); instrBad(); F('仪器', 'restarts-24h', 'instr', `两服务PID切换合计=${digest.restarts}`); }
    if (digest.clusters.length) {
      add('  - 错误簇（按出现次数）：');
      digest.clusters.forEach((c) => { add(`    - ×${c.n} \`[${c.tag}]\` ${c.sample.slice(0, 140)}${c.first ? `（${c.first.slice(5, 16)} → ${c.last.slice(5, 16)}）` : ''}`); if (c.n >= 2) F('D·日志', `${c.tag}|${c.key.split('|')[1] || ''}`.slice(0, 100), 'warn', c.sample); });
      if (digest.errorLines > 10) worse('🟡');
    } else add('  - 无错误簇');
  } catch (e) { add(`- 服务日志读取不可用：${e.message}`); instrBad(); F('仪器', 'journal-unavailable', 'instr', e.message); }
  add('');

  // ── C. 环境体检（仪器）──────────────────────────────────────────────────
  add('## C · 出图环境体检（仪器）');
  try {
    const bs = require(path.join(ROOT, 'src/server/browser-shim'));
    const st = await bs.selfTest();
    add(`- chromium + 中文字形：${st.ok && st.cjkFontsOk ? '✓ 正常' : '✗ ' + JSON.stringify(st).slice(0, 200)}`);
    if (!(st.ok && st.cjkFontsOk)) { instrBad(); F('仪器', 'chromium-selftest', 'instr', JSON.stringify(st).slice(0, 160)); }
    await bs.shutdown();
  } catch (e) { add(`- ✗ 出图体检异常：${e.message}`); instrBad(); F('仪器', 'chromium-selftest-exception', 'instr', e.message); }
  add('');

  // 新冒烟卷在临时数据目录/PGlite内生成；只读冻结训练夹具，不使用老师的课程数据库。
  let evalSummary;
  const evalRuns = path.join(REPORTS, 'evals');
  const evalRun = path.join(evalRuns, `nightly-${TODAY}`);
  try {
    const fd = fs.openSync(path.join(REPORTS, `eval-nightly-${TODAY}.log`), 'a', 0o600);
    let child;
    try {
      child = spawnSync(process.execPath, [path.join(ROOT, 'scripts/evals/nightly.js')], {
        cwd: ROOT, stdio: ['ignore', fd, fd], timeout: 46 * 60000, killSignal: 'SIGKILL',
        env: { ...process.env, EVAL_NIGHTLY_RUNS_ROOT: evalRuns, EVAL_NIGHTLY_OUTPUT: path.join(REPORTS, `eval-nightly-${TODAY}.md`) },
      });
    } finally { fs.closeSync(fd); }
    evalSummary = JSON.parse(fs.readFileSync(path.join(evalRun, 'nightly-summary.json'), 'utf8'));
    if (child.status !== 0 || child.error || child.signal) evalSummary.brokenSteps.push({ name: 'nightly-child', status: child.status, signal: child.signal, error: child.error?.message || '' });
  } catch (e) {
    evalSummary = ops.coverage([], require('../evals/cases').casesFor({ suite: 'smoke', split: 'all' }), [{ name: 'nightly-child', status: null, error: e.message }]);
  }
  if (evalSummary.brokenSteps.length || ['infra', 'instrument', 'fixture-blocked', 'missing', 'skipped', 'pending'].some(k => evalSummary.counts[k])) instrBad();
  if (evalSummary.counts.failed || evalSummary.counts.review || evalSummary.counts['generation-failed'] ||
      (evalSummary.controls || []).some(c => c.status !== 'expected-reject')) worse('🟡');
  if (evalSummary.regression?.status === 'instrument' || (evalSummary.regression?.rows || []).some(r => r.status !== 'passed')) worse('🟡');
  if (evalSummary.brokenSteps.length) evalSummary.complete = false;
  try {
    ops.collectOps({ reportsDir: REPORTS, day: TODAY, findings, evalSummary, version: require(path.join(ROOT, 'package.json')).version }).forEach(add);
  } catch (e) { instrBad(); add(`- 修复候选/7日总结保存失败：${e.message}`); }
  add('');

  // ── E. 缺陷积攒台账 → 修复批次（2026-09-13 夜跑重定位）───────────────────
  let ledgerLines = [];
  try {
    const ledger = loadLedger(LEDGER);
    const cls = upsertLedger(ledger, TODAY, findings);
    let batch = null;
    try {
      const ver = require(path.join(ROOT, 'package.json')).version;
      batch = maybeWriteFixBatch({ ledger, stable: cls.stable, digest, reportsDir: REPORTS, today: TODAY, currentVersion: ver });
    } catch (e) { batch = { written: false, reason: '批次生成异常：' + e.message }; }
    fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 1));
    ledgerLines = renderLedgerSection({ ...cls, batch });
    if (cls.stable.length) worse('🔴');
    if (pendingCases.length) { ledgerLines.push(`- 🕶 旧 HTTP 合成考卷未覆盖：${pendingCases.join(' / ')}；新9题独立列示，不能替代这些缺项。`); instrBad(); }
  } catch (e) { ledgerLines = ['## E · 缺陷积攒台账', `- ✗ 台账异常：${e.message}`]; instrBad(); }
  ledgerLines.forEach((l) => add(l));
  add('');
  add(`---`);
  add(`**总评：产品 ${level} · 仪器 ${instr}**`);
  add('- 规则：仪器 🟠 = 盲判警告，这一晚的产品结论不可信，当晚先修仪器；产品 🟡 = 单晚观察项；🔴 = 连续 2 晚稳定缺陷（台账判定）');
  add('- 出口：重复信号达到阈值 → 修复候选及版本建议 → 复现分类 → 分支修复与回归 → PR → 老师批准合并和部署。未再出现不能自动关闭问题。');
  add('');
  add(`> 生成于 ${new Date().toLocaleString('zh-CN')} · 合成考生 YK-NIGHTLY · 阅后请让 Claude 按 audit-morning-report 纪律复核`);

  // ── 防覆盖归档（2026-09-02 B7）─────────────────────────────────────────
  //   维护工程师 8-27 教训：手动首验晨报被 03:30 定时跑同名覆盖，burst 证据丢失、
  //   SPC「连续 2 晚」计数失真。落盘前若今天已有同名晨报，先把旧的按其生成时间
  //   归档成 morning-YYYY-MM-DD.T<HHMMSS>.{md,html}（不匹配 /morning 列表正则，
  //   不污染列表；直连静态路径可取回）。
  for (const ext of ['md', 'html']) {
    const cur = path.join(REPORTS, `morning-${TODAY}.${ext}`);
    if (fs.existsSync(cur)) {
      try {
        const t = fs.statSync(cur).mtime;
        const hhmmss = `${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`;
        fs.renameSync(cur, path.join(REPORTS, `morning-${TODAY}.T${hhmmss}.${ext}`));
      } catch (e) { console.warn(`[nightly] 旧晨报归档失败（继续覆盖）：${e.message}`); }
    }
  }

  // ── 落盘 md + html ─────────────────────────────────────────────────────
  const md = lines.join('\n');
  fs.writeFileSync(path.join(REPORTS, `morning-${TODAY}.md`), md);
  const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const htmlBody = lines.map((l) => {
    if (l.startsWith('# ')) return `<h1>${esc(l.slice(2))}</h1>`;
    if (l.startsWith('## ')) return `<h2>${esc(l.slice(3))}</h2>`;
    if (l.startsWith('> ')) return `<blockquote>${esc(l.slice(2))}</blockquote>`;
    if (l === '---') return '<hr>';
    if (l.startsWith('- ') || l.startsWith('  - ')) return `<div style="margin-left:${l.startsWith('  ') ? 24 : 0}px">• ${esc(l.replace(/^ *- /, ''))}</div>`;
    return l.trim() ? `<p>${esc(l)}</p>` : '';
  }).join('\n');
  fs.writeFileSync(path.join(REPORTS, `morning-${TODAY}.html`),
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>晨报 ${TODAY}</title><style>body{font-family:system-ui,sans-serif;max-width:760px;margin:36px auto;padding:0 16px;color:#222;line-height:1.7}blockquote{color:#666;border-left:3px solid #ccc;padding-left:10px}</style></head><body>${htmlBody}<p><a href="/yuke/morning">← 全部晨报</a></p></body></html>`);
  console.log(`\n[nightly] 晨报已写入 ${REPORTS}/morning-${TODAY}.{md,html} · 产品 ${level} · 仪器 ${instr}`);
  process.exit(level === '🔴' || instr === '🟠' ? 1 : 0);
}
main().catch((e) => {
  console.error('[nightly] 致命异常：', e);
  // 重复启动不能覆盖正在写的报告；其他致命故障也必须产生可见晨报。
  if (e.code !== 'EEXIST') {
    const stamp = Date.now();
    for (const ext of ['md', 'html']) {
      const file = path.join(REPORTS, `morning-${TODAY}.${ext}`);
      if (fs.existsSync(file)) fs.renameSync(file, path.join(REPORTS, `morning-${TODAY}.failed-archive-${stamp}.${ext}`));
    }
    const text = `# 夜巡执行失败 · ${TODAY}\n\n仪器异常：${String(e.message)}\n\n本次未完成，不能据此判断产品通过或关闭旧缺陷。请检查服务器夜巡日志。`;
    fs.writeFileSync(path.join(REPORTS, `morning-${TODAY}.md`), text);
    fs.writeFileSync(path.join(REPORTS, `morning-${TODAY}.html`), '<!doctype html><meta charset="utf-8"><pre>' + text.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</pre>');
  }
  process.exit(1);
});
