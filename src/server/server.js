'use strict';
/**
 * server.js — 驭课 Web 版入口（Phase-11 W0，2026-08-23）
 *   零新依赖：Node http + 内置模块。
 *   路由（BASE 默认 /yuke）：
 *     GET  BASE/                      → dist/web/index.html（vite 以 base=/yuke/ 构建）
 *     GET  BASE/api-bridge.js         → 把 src/preload/index.js 原文包一层，在浏览器里定义 window.electronAPI
 *     POST BASE/api/login {code}      → 邀请码 → 签名 cookie
 *     GET  BASE/api/me                → 用户与配额
 *     POST BASE/api/ipc/<channel>     → body {args:[...]} → 原 handler(event, ...args)
 *     GET  BASE/api/events            → SSE（v2:invalidate / v2:pptProgress …）
 *     GET  BASE/files?p=<绝对路径>     → 只允许读本用户目录内的文件（图片/导出物）
 *   用法：YUKE_DATA_ROOT=/opt/yuke/data YUKE_PORT=8300 node src/server/server.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const ctx = require('./context');
const access = require('./access-log');          // 2026-09-14 账号控制台一期：访问记录（IP/UA）
const adminConsole = require('./admin-console');
const shim = require('./electron-shim');
const credit = require('./credit');   // 2026-09-11 商用计量：学校额度池 + 按节 Credit

// 启动闸（2026-08-23）：数据根必须显式指定。生产上数据绝不能落在代码目录里，
//   否则 git pull 会和老师的课程库打架，备份也容易漏掉。
if (!ctx.DATA_ROOT_EXPLICIT) {
  console.error([
    '',
    '✗ 拒绝启动：没有指定数据目录 YUKE_DATA_ROOT。',
    '',
    '  所有老师的课程库、生成产物、用量台账都存在这个目录里，它必须放在代码目录之外——',
    '  否则更新代码（git pull）会和数据打架，备份也容易漏。',
    '',
    '  服务器示例：',
    '    YUKE_DATA_ROOT=/opt/yuke/data YUKE_PORT=8300 node src/server/server.js',
    '',
    '  本地开发示例：',
    '    YUKE_DATA_ROOT=./.yuke-dev-data node src/server/server.js',
    '',
  ].join(String.fromCharCode(10)));
  process.exit(1);
}
const PORT = Number(process.env.YUKE_PORT || 8300);
const BASE = (process.env.YUKE_BASE || '/yuke').replace(/\/$/, '');
// ── 管理面（2026-08-24 老师拍板 ①）────────────────────────────────────────
//   管理员 = 邀请码在 YUKE_ADMIN_CODES 名单里的登录用户（默认 YK-BAGGIO）。
//   能看服务日志、触发部署——诊断/部署闭环从此不需要老师帮 Claude 跑 ssh。
const ADMIN_CODES = new Set(String(process.env.YUKE_ADMIN_CODES || 'YK-BAGGIO').split(',').map((x) => x.trim()).filter(Boolean));
const REPORTS_DIR = () => { const d = path.join(ctx.DATA_ROOT, 'reports'); try { fs.mkdirSync(d, { recursive: true }); } catch (_) { /* ignore */ } return d; };
// 2026-09-02 B7：夜跑暂停标记（与 scripts/deploy/nightly-report.js 的 PAUSE_FLAG 同一路径）
const platformEvaluationActive = () => fs.existsSync(path.join(ctx.DATA_ROOT, 'platform-nightly-active'));
const JOURNAL_UNITS = new Set(['yuke-web', 'yuke-worker', 'yuke-nightly', 'caddy']);   // 批 2：Worker 日志也能经管理面看   // 只许看这三个，防任意命令注入
const { execFile } = require('child_process');
function execOut(cmd, args, cb) { execFile(cmd, args, { timeout: 20000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => cb(err, String(stdout || ''), String(stderr || ''))); }
/** 用量记录 → 教学环节标签（P1 归因显示；顺序有讲究：先专名后泛名） */
function stageOfUsage(rec) {
  if (rec.kind === 'image') return '配图';
  const ch = String(rec.channel || '');
  if (/schedule/i.test(ch)) return '进度表';
  if (/design/i.test(ch)) return '教学设计';
  if (/ppt|slide|infographic/i.test(ch)) return '课件';
  if (/quiz/i.test(ch)) return '测验';
  if (/homework/i.test(ch)) return '作业';
  if (/video/i.test(ch)) return '微课';
  if (/report/i.test(ch)) return '报告';
  if (/lecture|lesson/i.test(ch)) return '讲稿';
  if (/context|material|knowledge|extract|skeleton/i.test(ch)) return '备课';
  return '其他';
}
/** 配额视图：管理员不限额（额度字段置 null + unlimited 标记；用量数字照常给） */
// ── 用量账本增量聚合缓存（2026-09-08）──────────────────────────────────────
//   key = 文件路径；记录已消费到的字节数 + 按 (notebookId → stage) 的累计。文件变短（被截断 / 轮转）就从头来。
const USAGE_CACHE = new Map();
const fsp = require('fs').promises;
const zeroAgg = () => ({ calls: 0, tokensIn: 0, tokensOut: 0, cny: 0 });
function addAgg(agg, r0) { agg.calls += 1; agg.tokensIn += Number(r0.tokensIn) || 0; agg.tokensOut += Number(r0.tokensOut) || 0; agg.cny += Number(r0.cny) || 0; }
async function usageSummaryOf(uf, nbFilter) {
  let st = null;
  try { st = await fsp.stat(uf); } catch (_) { st = null; }
  if (!st) return { total: zeroAgg(), byStage: {} };
  let c = USAGE_CACHE.get(uf);
  if (!c || st.size < c.offset) c = { offset: 0, rest: '', byNb: new Map() };
  if (st.size > c.offset) {
    const fh = await fsp.open(uf, 'r');
    try {
      const len = st.size - c.offset; const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, c.offset);
      const text = c.rest + buf.toString('utf8');
      const lines = text.split('\n'); c.rest = lines.pop() || '';   // 最后一段可能是半行，留到下次
      for (const line of lines) {
        if (!line.trim()) continue;
        let r0; try { r0 = JSON.parse(line); } catch (_) { continue; }
        const nb = Number(r0.notebookId) || 0; const stg = stageOfUsage(r0);
        const m = c.byNb.get(nb) || (c.byNb.set(nb, new Map()), c.byNb.get(nb));
        addAgg(m.get(stg) || (m.set(stg, zeroAgg()), m.get(stg)), r0);
      }
      c.offset = st.size;
    } finally { await fh.close(); }
    USAGE_CACHE.set(uf, c);
  }
  const total = zeroAgg(); const byStage = {};
  for (const [nb, m] of c.byNb) {
    if (nbFilter && nb !== nbFilter) continue;
    for (const [stg, agg] of m) { const t = byStage[stg] || (byStage[stg] = zeroAgg()); t.calls += agg.calls; t.tokensIn += agg.tokensIn; t.tokensOut += agg.tokensOut; t.cny += agg.cny; total.calls += agg.calls; total.tokensIn += agg.tokensIn; total.tokensOut += agg.tokensOut; total.cny += agg.cny; }
  }
  return { total, byStage };
}

function quotaView(userId) {
  const q = ctx.quotaStatus(userId);
  if (ADMIN_CODES.has(userId)) return { ...q, quota: null, remaining: null, exceeded: false, unlimited: true };
  return q;
}
/** 2026-09-11：挂了学校的账号显示学校额度池（Credit）；其余照旧（元额度 / 管理员不限额） */
async function quotaViewAsync(userId) {
  const base = quotaView(userId);
  if (base.unlimited || !credit.enabled()) return base;
  const sc = credit.schoolOfTenant(userId);
  if (!sc) return base;
  try {
    const b = await credit.balance(sc.schoolId);
    if (!b) return base;
    const rem = Math.max(0, b.remaining);
    return { mode: 'credit', unit: 'Credit', school: { id: b.schoolId, name: b.name, tier: b.tier, validTo: b.validTo, expired: b.expired }, quota: b.total, used: b.used + b.held, remaining: rem, lessonsLeft: b.lessonsLeft, exceeded: rem <= 0, calls: base.calls };
  } catch (e) { console.warn('[credit] 读学校余额失败：' + e.message); return base; }
}
const CONCURRENCY_WARN = Number(process.env.YUKE_CONCURRENCY_WARN) || 10;   // 老师拍板：>10 并发要提醒
const ROOT = path.resolve(__dirname, '../..');
// v4.8 第③批（Codex P0-1 线上版本证据）：启动时记一次 git 短 SHA（必须放在 ROOT 之后——首版放在 ROOT 前，TDZ 被 try 吃掉，COMMIT 永远为空，门禁只查了类型没查值），healthz / __YUKE_WEB__ 都带上——
//   "线上跑的是哪个 commit"从此一个 curl 就能证明，deploy.sh 的上线成功行也自然带出来。
const COMMIT = (() => { try { return require('child_process').execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).toString().trim(); } catch (_) { return ''; } })();
const STARTED_AT = new Date().toISOString();
const WEB_DIST = process.env.YUKE_WEB_DIST || path.join(ROOT, 'dist/web');
const PRELOAD_SRC = path.join(ROOT, 'src/preload/index.js');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };

// ── 1) 装替身，再原样加载主进程（它会注册 224 个 handler、实例化服务、"创建窗口"）──
require('./boot').install({ adminCodes: ADMIN_CODES });   // 批 2：启动段与 Worker 共用（见 boot.js）

// ── 批 2（2026-09-07）· 任务台 ─────────────────────────────────────────
//   长任务通道不再在 HTTP 请求里跑：登记一张单立即回单号（{__job}），浏览器桥按单号轮询；
//   Worker（独立进程 yuke-worker，或 pglite 单进程模式下在本进程内）领单调同一批 handler。
//   没设 YUKE_PG_URL（JSON 账本）时任务台不可用，通道照旧内联跑——行为等价于批 1 之前。
const JOBS_ENABLED = Boolean(process.env.YUKE_PG_URL);
// 批 3：通道清单由 scripts/gen-job-channels.js 从 handler 正文扫出（铁律 5），env YUKE_JOB_CHANNELS 只能追加
const JOB_CHANNELS = new Set([
  ...require(path.join(ROOT, 'src/main/jobs/job-channels.json')).channels,
  ...String(process.env.YUKE_JOB_CHANNELS || '').split(',').map((x) => x.trim()).filter(Boolean),
]);
const jobStore = JOBS_ENABLED ? require(path.join(ROOT, 'src/main/jobs/job-store.js')) : null;
const runEvents = JOBS_ENABLED ? require(path.join(ROOT, 'src/main/jobs/run-events.js')) : null;   // 2026-09-27 运行事件日志
const flowStore = JOBS_ENABLED ? require(path.join(ROOT, 'src/main/jobs/flow-store.js')) : null;   // 2026-09-29 课程会话账本（巡检自愈）
const WORKER_MODE = !JOBS_ENABLED ? 'off' : (process.env.YUKE_WORKER || (require(path.join(ROOT, 'src/main/database/pg/client.js')).isPglite() ? 'inprocess' : 'external'));
let inprocessWorker = null;
if (WORKER_MODE === 'inprocess') {
  const { runWorkerLoop } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
  const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  inprocessWorker = runWorkerLoop({ handlers: HANDLERS, ctx }, { inprocess: true, concurrency: Number(process.env.YUKE_WORKER_CONCURRENCY) || 4, pollMs: Number(process.env.YUKE_WORKER_POLL_MS) || 1000 });
  console.log('[jobs] 进程内 Worker 已启动：' + inprocessWorker.name);
}
// 安全阀：外部 Worker 模式下没有活着的 Worker（单元还没装 / 挂了）→ 通道退回内联执行并告警，老师的单不会永远排队。5 秒缓存一次查询。
let workerAliveCache = { at: 0, ok: false };
async function workerAlive() {
  if (!JOBS_ENABLED) return false;
  if (WORKER_MODE === 'inprocess') return true;
  if (Date.now() - workerAliveCache.at < 5000) return workerAliveCache.ok;
  try { const alive = await jobStore.workersAlive(60); workerAliveCache = { at: Date.now(), ok: alive.length > 0 }; }
  catch (e) { workerAliveCache = { at: Date.now(), ok: false }; }
  if (!workerAliveCache.ok) console.warn('[jobs] 没有活着的 Worker（60 秒内无心跳）——长任务退回内联执行；请检查 yuke-worker 单元');
  return workerAliveCache.ok;
}
// ── 2026-09-19 队列停摆探测 + 自动解卡（事故：4 张卡死的单占满槽位 3 小时，健康检查还显示"不繁忙"）────────
//   queueState()：5 秒缓存的队列事实（排队 / 在跑 / 最老排队多久 / 多久没有单结束 / stalled），healthz、任务台、管理面共用。
//   看门狗每分钟看一次：stalled → 每 5 分钟打一条 ERROR 日志；外部 Worker 模式下停摆超过 YUKE_STALL_RESTART_SEC（默认 900）
//   → `systemctl restart yuke-worker`（卡死的单靠租约由新进程接手），30 分钟内最多一次；YUKE_STALL_AUTORESTART=0 关闭。
let queueCache = { at: 0, v: null };
async function queueState() {
  if (!JOBS_ENABLED) return null;
  if (Date.now() - queueCache.at < 5000 && queueCache.v) return queueCache.v;
  try { const s = await jobStore.stats(); queueCache = { at: Date.now(), v: { queued: s.queued, running: s.running, oldestQueuedSec: s.oldestQueuedSec, sinceLastFinishSec: s.sinceLastFinishSec, oldestRunningSec: s.oldestRunningSec, stalled: Boolean(s.stalled) } }; }
  catch (_) { /* 沿用旧值 */ }
  return queueCache.v;
}
const stallWatch = { since: 0, lastLogAt: 0, lastRestartAt: 0, restarts: 0 };
function restartWorkerUnit(why, cb) {
  stallWatch.lastRestartAt = Date.now(); stallWatch.restarts += 1;
  console.error(`[jobs] ♻ 重启 yuke-worker：${why}`);
  execOut('systemctl', ['restart', 'yuke-worker'], (err, out, errOut) => {
    if (err) console.error('[jobs] 重启 yuke-worker 失败：' + String(errOut || err.message).slice(0, 200));
    if (typeof cb === 'function') cb(err, out, errOut);
  });
}
if (JOBS_ENABLED) {
  setInterval(async () => {
    // 2026-09-29 课程会话 B1：每分钟巡检「在跑却无活单」的会话，补登记恰好一张段单（不阻塞停摆探测）
    if (flowStore) flowStore.patrol().then((r) => { if (r.healed.length) console.log(`[flow] 巡检自愈 ${r.healed.length} 个会话：${r.healed.map((h) => '#' + h.flowId + ' ' + h.action).join('，')}`); }).catch((e) => console.warn('[flow] 巡检失败：' + e.message));
    const q = await queueState(); if (!q) return;
    if (!q.stalled) { if (stallWatch.since) console.log('[jobs] ✓ 队列恢复流动'); stallWatch.since = 0; return; }
    if (!stallWatch.since) stallWatch.since = Date.now();
    const mins = Math.round(q.oldestQueuedSec / 60);
    if (Date.now() - stallWatch.lastLogAt > 300000) { stallWatch.lastLogAt = Date.now(); console.error(`[jobs] ⚠ 队列停摆：排队 ${q.queued} 张、在跑 ${q.running} 张，最老的单已等 ${mins} 分钟，期间没有任何一张单结束`); }
    const auto = WORKER_MODE === 'external' && process.env.YUKE_STALL_AUTORESTART !== '0';
    const limitSec = Math.max(300, Number(process.env.YUKE_STALL_RESTART_SEC) || 900);
    if (auto && q.oldestQueuedSec > limitSec && Date.now() - stallWatch.lastRestartAt > 30 * 60000) restartWorkerUnit(`队列停摆 ${mins} 分钟（排队 ${q.queued} / 在跑 ${q.running}）`);
  }, 60000).unref();
}

// 转推：Worker 写进 job_events 的进度事件 → 该租户的 SSE；单状态变化 → job:update
if (JOBS_ENABLED) {
  let relaySeq = null; let relaySince = new Date().toISOString(); let relayBusy = false; let pruneAt = Date.now(); let runPruneAt = 0;
  setInterval(async () => {
    if (relayBusy) return; relayBusy = true;
    try {
      if (relaySeq === null) relaySeq = await jobStore.latestEventSeq();
      for (const e of await jobStore.pollEvents(relaySeq)) { relaySeq = e.seq; shim.pushEvent(e.tenant, e.channel, e.payload); }
      for (const j of await jobStore.pollUpdated(relaySince)) { relaySince = j.updatedAt; shim.pushEvent(j.tenant, 'job:update', { id: j.id, channel: j.channel, status: j.status, progress: j.progress, error: j.error, scope: j.scope, attempt: j.attempt }); }
      if (Date.now() - pruneAt > 3600000) { pruneAt = Date.now(); await jobStore.pruneEvents(3600); }
      if (Date.now() - runPruneAt > 86400000) { runPruneAt = Date.now(); await runEvents.prune(); }   // 2026-09-27 运行事件保留 90 天
    } catch (e) { console.warn('[jobs] 转推异常：' + (e && e.message || e)); }
    finally { relayBusy = false; }
  }, Number(process.env.YUKE_JOB_RELAY_MS) || 1000).unref();
}

// ── 2) 工具 ────────────────────────────────────────────────────────────────
/** 导出/归档/下载类通道：结果里本用户目录内的真实文件 → 回给浏览器自动下载（桌面版是"写到磁盘 + 打开文件夹"，Web 版没有文件夹可开） */
const DOWNLOAD_CHANNEL = /export|download|archive|zip|saveAs|writeFile|batchExport|deliverable/i;
function collectDownloadable(obj, root, depth = 0, acc = []) {
  if (obj == null || depth > 4 || acc.length >= 6) return acc;
  if (typeof obj === 'string') {
    if (/^([A-Za-z]:[\\/]|\/)/.test(obj) && obj.length < 500 && inside(root, obj)) { try { if (fs.statSync(obj).isFile() && !acc.includes(obj)) acc.push(obj); } catch (_) { /* ignore */ } }
    return acc;
  }
  if (Array.isArray(obj)) { for (const v of obj) collectDownloadable(v, root, depth + 1, acc); return acc; }
  if (typeof obj === 'object') { for (const k of Object.keys(obj)) { if (k === 'html' || k === 'text' || k === 'content' || k === 'markdown') continue; collectDownloadable(obj[k], root, depth + 1, acc); } }
  return acc;
}
function send(res, code, body, headers = {}) { const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body)); res.writeHead(code, { 'Content-Length': buf.length, ...headers }); res.end(buf); }
function json(res, code, obj, extra = {}) { send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', ...extra }); }
function readBody(req, limit = 50 * 1024 * 1024) { return new Promise((resolve, reject) => { const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('body too large')); req.destroy(); return; } chunks.push(c); }); req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject); }); }
function parseCookies(req) { const out = {}; String(req.headers.cookie || '').split(';').forEach((kv) => { const i = kv.indexOf('='); if (i > 0) out[kv.slice(0, i).trim()] = decodeURIComponent(kv.slice(i + 1).trim()); }); return out; }
function sessionOf(req) { const c = parseCookies(req); const s = ctx.verify(c.yuke_session); return s && s.userId ? s : null; }
function inside(base, p) { const r = path.resolve(p); return r === path.resolve(base) || r.startsWith(path.resolve(base) + path.sep); }
function serveStatic(res, file, opts = {}) { if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return false; const ext = path.extname(file).toLowerCase(); const extra = opts.download ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}` } : {}; send(res, 200, fs.readFileSync(file), { ...extra, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' }); return true; }

/** 把 preload 源码包成浏览器可执行的桥：preload 里取 electron 包的那一句 → HTTP 版 ipcRenderer（preload 不在 node 里跑） */
function bridgeScript() {
  const src = fs.readFileSync(PRELOAD_SRC, 'utf8');
  return `(function(){
var BASE=${JSON.stringify(BASE)};
var listeners={};var es=null;
function ensureSSE(){if(es)return;try{es=new EventSource(BASE+'/api/events',{withCredentials:true});es.onmessage=function(){};}catch(e){}}
function onEvent(channel,fn){ensureSSE();if(!es)return;var h=function(ev){var data={};try{data=JSON.parse(ev.data)}catch(e){}fn({},data);};h.__orig=fn;es.addEventListener(channel,h);(listeners[channel]=listeners[channel]||[]).push(h);}
function offEvent(channel,fn){var arr=listeners[channel]||[];for(var i=arr.length-1;i>=0;i--){if(arr[i].__orig===fn){if(es)es.removeEventListener(channel,arr[i]);arr.splice(i,1);}}}
// 批 2：任务台——长任务通道回的是单号，这里按单号轮询到终态，再把 handler 的返回值原样交给上层（api.xxx() 形状不变；刷新页面任务照跑）
function waitJob(job){var id=job.id;window.__yukeJobs=window.__yukeJobs||{};window.__yukeJobs[id]=job;
  return new Promise(function(resolve,reject){var n=0;(function poll(){n++;fetch(BASE+'/api/jobs/'+id,{credentials:'include'}).then(function(r){return r.json()}).then(function(x){var j=x&&x.job;if(!j){if(n>5)return reject(new Error('任务 #'+id+' 查不到'));return setTimeout(poll,2000);}window.__yukeJobs[id]=j;
    if(j.status==='done'){resolve({__result:j.result,__downloads:x.downloads||[]});}else if(j.status==='failed'){reject(new Error(j.error||('任务 #'+id+' 失败')));}else if(j.status==='cancelled'){var e=new Error('任务 #'+id+' 已取消');e.code='CANCELLED';reject(e);}else{setTimeout(poll,j.status==='running'?2000:3000);}
  }).catch(function(){setTimeout(poll,4000);});})();});}
var ipcRenderer={
  invoke:function(channel){var args=Array.prototype.slice.call(arguments,1);
    return fetch(BASE+'/api/ipc/'+encodeURIComponent(channel),{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({args:args})})
      .then(function(r){if(r.status===401){window.location.href=BASE+'/login.html?next='+encodeURIComponent(location.pathname+location.search);return new Promise(function(){});}return r.json();})
      .then(function(j){if(j&&j.__job){if(channel==='v2:microPlannerChat'&&args[0])window.dispatchEvent(new CustomEvent('yuke:micro-chat-queued',{detail:{requestId:args[0].requestId,job:j.__job}}));return waitJob(j.__job);}return j;})
      .then(function(j){if(j&&j.__error){var e=new Error(j.__error);e.code=j.__code;throw e;}if(j&&j.__downloads&&j.__downloads.length){window.__yukeDownload(j.__downloads);}return j&&Object.prototype.hasOwnProperty.call(j,'__result')?j.__result:j;});},
  on:onEvent,removeListener:offEvent,send:function(){},removeAllListeners:function(c){(listeners[c]||[]).slice().forEach(function(h){offEvent(c,h.__orig)})}
};
// 2026-09-08 批量并行：面板「停止」要把在飞的单按单号取消（它们跑在 Worker 进程，cancelGeneration 砍不到）
window.__yukeCancelLiveJobs=function(){var m=window.__yukeJobs||{};var n=0;Object.keys(m).forEach(function(id){var j=m[id];if(j&&(j.status==='queued'||j.status==='running')){n++;fetch(BASE+'/api/jobs/'+id+'/cancel',{method:'POST',credentials:'include'}).catch(function(){});}});return n;};
window.__yukeDownload=function(list){try{list.slice(0,3).forEach(function(d,i){setTimeout(function(){var a=document.createElement('a');a.href=d.url;a.download=d.name||'';a.style.display='none';document.body.appendChild(a);a.click();setTimeout(function(){a.remove();},2000);},i*600);});}catch(e){}};
// 批 2（2026-09-07 老师实测"切走再回来讲稿像停了"）：后台任务浮标——任务在 Worker 里照跑，但页面切走/刷新后
//   原来那条进度条没了。这里每几秒问一次 /api/jobs：在跑的显示"后台 N 张单在跑 · 第 X 节讲稿 · 用时"，
//   跑完的显示"已生成 · 点击刷新"。不动 React，任何页面都有；批 4 的任务台会替代它。
window.__yukeJobPill=(function(){
  var NAMES={'v2:lessonGenerateDraft':'讲稿草稿','v2:lessonGenerateFormal':'讲稿正式稿','v2:generatePptPlan':'课件框架','v2:generateMicroVideo':'微课','v2:generateReport':'实施报告'};
  var el=null,ackKey='yuke:jobs-acked',acked={};try{acked=JSON.parse(sessionStorage.getItem(ackKey)||'{}')}catch(e){}
  function label(j){var sc=j.scope||{};return (sc.lessonNumber?('第 '+sc.lessonNumber+' 节'):'')+(NAMES[j.channel]||j.channel.replace(/^v2:/,''));}
  function mmss(ms){var s=Math.max(0,Math.round(ms/1000));return (s<600?'0':'')+Math.floor(s/60)+':'+(s%60<10?'0':'')+(s%60);}
  function ensure(){if(el)return el;el=document.createElement('div');el.id='yuke-job-pill';el.style.cssText='position:fixed;right:14px;bottom:52px;z-index:99998;max-width:360px;background:#1E1E1C;color:#ECEBE6;padding:7px 12px;border-radius:14px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:default;display:none';var m=function(){if(document.body)document.body.appendChild(el);else setTimeout(m,300)};m();return el;}
  function render(live,done){var e=ensure();if(!live.length&&!done.length){e.style.display='none';return;}
    var html='';if(live.length){var j=live[0];var t=j.startedAt?mmss(Date.now()-new Date(j.startedAt).getTime()):'排队中';html+='<span style="color:#F2A65A">⏳</span> 后台 '+live.length+' 张单在跑 · '+label(j)+' · '+t+(j.progress&&j.progress.text?(' · '+j.progress.text):'')+'<br><span style="opacity:.7">切换页面、关掉浏览器都不会丢；写完会自动存进课程</span>';}
    if(done.length){html+=(live.length?'<div style="height:6px"></div>':'')+'<span style="color:#7FD1A0">✓</span> '+done.map(label).join('、')+' 已生成 · <u style="cursor:pointer">点击刷新查看</u>';}
    e.innerHTML=html;e.style.display='block';e.style.cursor=done.length?'pointer':'default';
    e.onclick=done.length?function(){done.forEach(function(j){acked[j.id]=1});try{sessionStorage.setItem(ackKey,JSON.stringify(acked))}catch(x){}location.reload();}:null;}
  var timer=null,stopped=false;
  function tick(){if(stopped)return;if(document.documentElement.getAttribute('data-yk-shell')==='wb'){clearTimeout(timer);timer=setTimeout(tick,60000);return;}fetch(BASE+'/api/jobs?limit=20',{credentials:'include'}).then(function(r){if(r.status===401){stopped=true;return null;}return r.json();}).then(function(x){if(!x)return;if(x.__error){if(/未启用/.test(String(x.__error)))stopped=true;else{clearTimeout(timer);timer=setTimeout(tick,10000);}return;}var jobs=x.jobs||[];var live=jobs.filter(function(j){return j.status==='queued'||j.status==='running'});var done=jobs.filter(function(j){return j.status==='done'&&!acked[j.id]&&j.finishedAt&&(Date.now()-new Date(j.finishedAt).getTime()<15*60*1000)&&j.result&&j.result.success!==false});render(live,done);clearTimeout(timer);timer=setTimeout(tick,live.length?3000:15000);}).catch(function(){clearTimeout(timer);timer=setTimeout(tick,10000);});}
  try{onEvent('job:update',function(){clearTimeout(timer);timer=setTimeout(tick,200);});}catch(e){}
  setTimeout(tick,800);
  return {tick:tick};
})();
// 2026-09-11 学校管理员入口：本账号是学校管理员 → 左下角「🏫 学校管理」（新标签打开 /school）
try{fetch(BASE+'/api/me',{credentials:'include'}).then(function(r){return r.json()}).then(function(me){
  if(me&&me.publishRoom){
    var link=document.createElement('a');link.href=BASE+'/learning';link.textContent='学习任务与复测';
    link.style.cssText='position:fixed;left:14px;bottom:54px;z-index:9999;background:#066c66;color:white;padding:6px 12px;border-radius:8px;font:14px system-ui;text-decoration:none';
    document.body.appendChild(link);
  }
  if(!me||!me.school||me.school.role!=='school_admin')return;
  var a=document.createElement('a');a.href=BASE+'/school';a.target='_blank';a.rel='noopener';a.textContent='🏫 学校管理';
  a.style.cssText='position:fixed;left:14px;bottom:14px;z-index:99999;background:#1f2937;color:#e5e7eb;padding:6px 12px;border-radius:16px;font:13px system-ui;text-decoration:none;box-shadow:0 2px 8px rgba(0,0,0,.35);opacity:.92';
  var mount=function(){if(document.body)document.body.appendChild(a);else setTimeout(mount,300);};mount();
}).catch(function(){});}catch(e){}
var __cb={exposeInMainWorld:function(k,obj){window[k]=obj;}};
var __module={exports:{}};var __require=function(n){if(n==='electron')return {contextBridge:__cb,ipcRenderer:ipcRenderer};throw new Error('web bridge: no module '+n);};
var console_log=console.log;console.log=function(){var a=arguments[0];if(typeof a==='string'&&a.indexOf('[preload]')===0)return;console_log.apply(console,arguments);};
(function(require,module,exports){
${src}
})(__require,__module,__module.exports);
console.log=console_log;
window.__YUKE_WEB__={base:BASE,version:${JSON.stringify(require(path.join(ROOT, 'package.json')).version)},commit:${JSON.stringify(COMMIT)},lessonConcurrency:${Number(process.env.YUKE_LESSON_CONCURRENCY) || 4}};
})();`;
}

const LOGIN_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="./brand/yuke-symbol.png" type="image/png"><title>驭课 Harness 课研 2.0 · 登录</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FAF8F2;font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#161616}
.card{box-sizing:border-box;background:#fff;border:1.5px solid #1A1A1A;border-radius:14px;padding:28px 30px;width:min(420px,92vw);box-shadow:6px 6px 0 #161616}h1{font-size:22px;margin:0 0 6px}p{color:#6B655B;font-size:13px;margin:0 0 16px}
input{width:100%;box-sizing:border-box;font-size:16px;padding:10px 12px;border:1.5px solid #161616;border-radius:8px;margin-bottom:12px;font-family:ui-monospace,monospace;letter-spacing:.08em}
button{width:100%;font-size:16px;padding:11px;border:0;border-radius:999px;background:#2563EB;color:#fff;cursor:pointer;font-weight:700}.err{color:#C05B4D;font-size:13px;min-height:18px;margin-top:8px}
small{display:block;margin-top:14px;color:#6B655B;font-size:12px}</style></head><body><div class="card"><h1><img src="./brand/research20.svg" alt="驭课 Harness 课研 2.0" style="display:block;width:min(100%,290px);height:auto;margin-bottom:12px"></h1><p>从真实任务出发，设计课程与评价。输入邀请码进入</p>
<input id="code" placeholder="邀请码，如 YK-3F9A1C" autocomplete="off"><button id="go">进入</button><div class="err" id="err"></div><small>每个邀请码含试用额度（默认 ¥100 AI 用量）；用完可在右上角「API 配置」填写自己的火山方舟 Key 继续。</small><small>为保障账号安全与排查故障，系统会记录登录 IP 与浏览器类型，保留 90 天，仅平台管理员可见，不用于其他用途。</small></div><div style="position:fixed;bottom:0;left:0;right:0;z-index:9999;text-align:center;padding:6px 0;font-size:12px;color:#9a938a"><a href="https://beian.miit.gov.cn/" target="_blank" rel="nofollow noopener" style="color:#9a938a;text-decoration:none">吉ICP备2025028127号-2</a></div>
<script>var BASE=${JSON.stringify(BASE)};function go(){var c=document.getElementById('code').value.trim();if(!c)return;fetch(BASE+'/api/login',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:c})}).then(function(r){return r.json()}).then(function(j){if(j.ok){var u=new URLSearchParams(location.search).get('next');location.href=u||(BASE+'/');}else{document.getElementById('err').textContent=j.error||'邀请码无效';}}).catch(function(){document.getElementById('err').textContent='网络错误';});}
document.getElementById('go').onclick=go;document.getElementById('code').addEventListener('keydown',function(e){if(e.key==='Enter')go();});</script></body></html>`;

// 2026-09-11 学校管理员自助页（服务端直出，不进前端打包）：额度概览 / 老师账号（开号、停用）/ 扣费明细 / 下载报表
const SCHOOL_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="./brand/yuke-symbol.png" type="image/png"><title>驭课 Harness 课研 2.0 · 学校管理</title>
<style>
:root{--bg:#F5F0E8;--ink:#161616;--mut:#6B655B;--acc:#E4622A;--ok:#2F7D4F;--line:#DDD5C7;--card:#FFFFFF;--soft:#F3EEE5}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 "PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:28px 20px 60px}
header{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px;justify-content:space-between;margin-bottom:18px}
h1{font-size:24px;margin:0;text-wrap:balance}h1 small{font-size:13px;color:var(--mut);font-weight:400;margin-left:10px}
.sub{color:var(--mut);font-size:13px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin-bottom:18px}
.tile{background:var(--card);border:1.5px solid var(--ink);border-radius:12px;padding:14px 16px}
.tile b{display:block;font-size:26px;font-variant-numeric:tabular-nums;line-height:1.25}.tile span{color:var(--mut);font-size:12px;letter-spacing:.02em}
.tile.main{box-shadow:5px 5px 0 var(--ink)}.tile.main b{color:var(--acc)}
.bar{height:8px;background:#EFE8DC;border-radius:99px;overflow:hidden;margin-top:8px}.bar i{display:block;height:100%;background:var(--acc)}
section{background:var(--card);border:1.5px solid var(--ink);border-radius:14px;padding:18px 18px 14px;margin-bottom:18px}
section h2{font-size:16px;margin:0 0 10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}.sp{flex:1}
.tbl{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
th{color:var(--mut);font-weight:600;font-size:12px}td.n{text-align:right;font-variant-numeric:tabular-nums}
code{font-family:ui-monospace,Consolas,monospace;background:var(--soft);padding:1px 6px;border-radius:5px}
button,.btn{font:inherit;font-size:13px;padding:6px 14px;border-radius:999px;border:1.5px solid var(--ink);background:#fff;cursor:pointer;color:var(--ink);text-decoration:none;display:inline-block}
button.pri{background:var(--acc);border-color:var(--acc);color:#fff;font-weight:700}button:disabled{opacity:.55;cursor:default}
button:focus-visible,.btn:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #F2B08C;outline-offset:2px}
textarea,select{font:inherit;border:1.5px solid var(--ink);border-radius:8px;padding:8px 10px;background:#fff;color:var(--ink)}textarea{width:100%;min-height:78px;margin-top:4px}
.tag{font-size:12px;padding:1px 8px;border-radius:99px;background:#EAF4EE;color:var(--ok)}.tag.off{background:#F3E4E1;color:#A2432F}.tag.adm{background:#EDE7F6;color:#5B3F99}
.msg{margin-top:8px;font-size:13px}.err{color:#B3412E}.new{background:#FFF6EE;border:1px dashed var(--acc);border-radius:8px;padding:10px 12px;margin-top:10px;line-height:1.9}
.rules{color:var(--mut);font-size:13px;margin:0;padding-left:18px;max-width:72ch}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head><body><div class="wrap">
<header><div><img src="./brand/research20.svg" alt="驭课 Harness 课研 2.0" style="display:block;width:min(100%,170px);height:auto;margin-bottom:12px"><h1 id="nm">学校管理</h1><div class="sub" id="meta">加载中…</div></div><div><a class="btn" id="dl">⬇ 下载用量报表</a> <a class="btn" href="${BASE}/">返回驭课</a></div></header>
<div class="tiles" id="tiles"></div>
<section><h2>老师账号<span class="sp"></span><span class="sub" id="acctCount"></span></h2>
<div class="tbl"><table><thead><tr><th>老师</th><th>邀请码（登录用）</th><th>状态</th><th>本期已用</th><th>做过的节数</th><th>产物确认率</th><th>最近使用</th><th></th></tr></thead><tbody id="accts"></tbody></table></div>
<div style="margin-top:14px"><label class="sub" for="names">新开账号：一行填一位老师的姓名，可以一次填多位</label><textarea id="names" placeholder="王老师&#10;李老师"></textarea>
<div style="margin-top:8px"><button class="pri" id="add">生成邀请码</button></div><div id="addMsg"></div></div></section>
<section><h2>扣费明细（本期）<span class="sp"></span><select id="who" aria-label="按老师筛选"><option value="">全部老师</option></select></h2>
<div class="tbl"><table><thead><tr><th>时间</th><th>老师</th><th>课程</th><th>节次</th><th>项目</th><th>Credit</th></tr></thead><tbody id="rows"></tbody></table></div></section>
<section><h2>计费规则</h2><ul class="rules">
<li>1 节课 = 100 Credit，按环节扣：教学设计 10、教学课件 50、课堂讲稿 15、在线测验 10、课后作业 5、微课 10；备课资料、进度表、实施报告不扣。</li>
<li>某一节的某个环节第一次生成成功时扣一次；之后重新生成、生成失败都不扣。</li>
<li>课件「清空重做」后再次生成，扣 30。</li>
<li>每节配图累计（含重新生成）超过 60 张后，每满 50 张扣 25。</li>
<li>额度不够时，生成前就会拦下并提示，不会做到一半失败。需要追加额度请联系服务方购买加油包。</li></ul></section>
</div><script>
var BASE=${JSON.stringify(BASE)};
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function fmt(n){return Number(n||0).toLocaleString('zh-CN');}
function day(s){if(!s)return '—';var d=new Date(s);return isNaN(d)?'—':d.toLocaleDateString('zh-CN');}
function tm(s){if(!s)return '—';var d=new Date(s);return isNaN(d)?'—':d.toLocaleString('zh-CN',{hour12:false});}
function api(p,body){return fetch(BASE+p,body?{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{credentials:'include'})
  .then(function(r){if(r.status===401){location.href=BASE+'/login.html?next='+encodeURIComponent(BASE+'/school');return new Promise(function(){});}return r.json();})
  .then(function(j){if(j&&j.__error)throw new Error(j.__error);return j;});}
var ACCTS=[],MAXA=null;
function loadOverview(){return api('/api/school/overview').then(function(j){var s=j.school;MAXA=s.maxAccounts;
  document.getElementById('nm').innerHTML=esc(s.name)+'<small>'+esc(s.tier)+'</small>';
  document.getElementById('meta').textContent='有效期 '+day(s.validFrom)+' — '+day(s.validTo)+(s.expired?'（已到期，请联系服务方续费）':'')+(j.meterOn?'':' · 计量尚未开启');
  var pct=s.total?Math.min(100,Math.round((s.used+s.held)/s.total*100)):0;
  document.getElementById('tiles').innerHTML='<div class="tile main"><span>剩余额度</span><b>'+fmt(s.remaining)+'</b><span>Credit · 约 '+fmt(s.lessonsLeft)+' 节课</span><div class="bar"><i style="width:'+pct+'%"></i></div></div>'
   +'<div class="tile"><span>本期总额度</span><b>'+fmt(s.total)+'</b><span>年度 '+fmt(s.grant)+(s.pack?' · 加油包 '+fmt(s.pack):'')+(s.carry?' · 结转 '+fmt(s.carry):'')+'</span></div>'
   +'<div class="tile"><span>本期已用</span><b>'+fmt(s.used)+'</b><span>'+(s.held?'另有 '+fmt(s.held)+' 正在生成中':'Credit')+'</span></div>'
   +'<div class="tile" id="acctTile"><span>老师账号</span><b>—</b><span></span></div>';});}
function loadAccts(){return api('/api/school/teachers').then(function(j){ACCTS=j.accounts||[];
  var n=ACCTS.filter(function(a){return a.role!=='school_admin'&&!a.disabled;}).length;
  document.getElementById('acctTile').innerHTML='<span>老师账号</span><b>'+n+(MAXA!=null?' / '+MAXA:'')+'</b><span>'+(MAXA!=null?'在用 / 上限':'账号数不限')+'</span>';
  document.getElementById('acctCount').textContent='共 '+ACCTS.length+' 个（含管理员）';
  document.getElementById('accts').innerHTML=ACCTS.map(function(a){
    var st=a.role==='school_admin'?'<span class="tag adm">管理员</span>':(a.disabled?'<span class="tag off">已停用</span>':'<span class="tag">正常</span>');
    var op=a.role==='school_admin'?'':'<button data-code="'+esc(a.code)+'" data-off="'+(a.disabled?'0':'1')+'">'+(a.disabled?'启用':'停用')+'</button>';
    return '<tr><td>'+esc(a.name)+'</td><td><code>'+esc(a.code)+'</code></td><td>'+st+'</td><td class="n">'+fmt(a.used)+'</td><td class="n">'+fmt(a.lessons)+'</td><td class="n">'+(a.confirmRate==null?'—':a.confirmRate+'%')+'</td><td>'+tm(a.lastAt)+'</td><td>'+op+'</td></tr>';
  }).join('')||'<tr><td colspan="8" class="sub">还没有老师账号，在下面新开。</td></tr>';
  var sel=document.getElementById('who');var cur=sel.value;
  sel.innerHTML='<option value="">全部老师</option>'+ACCTS.map(function(a){return '<option value="'+esc(a.tenant)+'">'+esc(a.name)+'</option>';}).join('');sel.value=cur;});}
function loadRows(){var t=document.getElementById('who').value;return api('/api/school/usage'+(t?'?tenant='+encodeURIComponent(t):'')).then(function(j){var rows=j.rows||[];
  document.getElementById('rows').innerHTML=rows.map(function(r){return '<tr><td>'+tm(r.at)+'</td><td>'+esc(r.teacher)+'</td><td>'+esc(r.course)+'</td><td>'+(r.lesson?'第 '+r.lesson+' 节':'')+'</td><td>'+esc(r.item)+(r.note?' <span class="sub">'+esc(r.note)+'</span>':'')+'</td><td class="n">'+fmt(r.credits)+'</td></tr>';}).join('')||'<tr><td colspan="6" class="sub">本期还没有扣费记录。</td></tr>';});}
function all(){return loadOverview().then(loadAccts).then(loadRows).catch(function(e){document.getElementById('meta').innerHTML='<span class="err">加载失败：'+esc(e.message)+'</span>';});}
document.getElementById('accts').addEventListener('click',function(ev){var b=ev.target.closest('button[data-code]');if(!b)return;var off=b.getAttribute('data-off')==='1';
  if(off&&!confirm('停用后这位老师将无法登录，已做的课程会保留。确定停用？'))return;b.disabled=true;
  api('/api/school/teacher/toggle',{code:b.getAttribute('data-code'),disabled:off}).then(all).catch(function(e){alert(e.message);b.disabled=false;});});
document.getElementById('who').addEventListener('change',loadRows);
document.getElementById('add').addEventListener('click',function(){var btn=this;var names=document.getElementById('names').value.split('\\n').map(function(s){return s.trim();}).filter(Boolean);var box=document.getElementById('addMsg');
  if(!names.length){box.innerHTML='<div class="msg err">请先填写老师姓名</div>';return;}btn.disabled=true;
  api('/api/school/teacher',{names:names}).then(function(j){var made=j.created||[];
    box.innerHTML='<div class="new"><b>已生成 '+made.length+' 个邀请码</b>，请分别发给老师，老师在登录页输入即可进入：<br>'+made.map(function(c){return esc(c.name)+'：<code>'+esc(c.code)+'</code>';}).join('<br>')+((j.errors&&j.errors.length)?'<div class="msg err">'+j.errors.map(esc).join('<br>')+'</div>':'')+'</div>';
    document.getElementById('names').value='';return all();}).catch(function(e){box.innerHTML='<div class="msg err">'+esc(e.message)+'</div>';}).then(function(){btn.disabled=false;});});
document.getElementById('dl').href=BASE+'/api/school/report.csv';
all();
</script></body></html>`;
const NOT_SCHOOL_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><link rel="icon" href="./brand/yuke-symbol.png" type="image/png"><title>驭课 Harness 课研 2.0 · 学校管理</title></head><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F5F0E8;font:15px/1.7 'PingFang SC','Microsoft YaHei',sans-serif;color:#161616"><div style="background:#fff;border:1.5px solid #161616;border-radius:14px;padding:26px 30px;max-width:440px"><h1 style="font-size:20px;margin:0 0 8px">这个页面只对学校管理员开放</h1><p style="margin:0 0 14px;color:#6B655B">当前登录的是老师账号。需要开新账号、查看全校用量，请联系本校的驭课管理员。</p><a href="${BASE}/" style="color:#E4622A">返回驭课</a></div></body></html>`;

// ── 3) 路由 ────────────────────────────────────────────────────────────────
async function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  let p = u.pathname;
  if (!p.startsWith(BASE + '/') && p !== BASE) { json(res, 404, { error: 'not under ' + BASE }); return; }
  p = p.slice(BASE.length) || '/';
  const sess = sessionOf(req);

  if (p === '/api/login' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const inv = ctx.findInvite(body.code);
    if (!inv) { access.record({ kind: 'login_failed', ip: access.clientIp(req), ua: req.headers['user-agent'], code: String(body.code || '').slice(0, 24) }); json(res, 200, { ok: false, error: '邀请码无效或已停用' }); return; }
    const userId = ctx.accountIdOf(inv.code, inv);   // 批 5：码挂在哪个账号，就落到哪个租户（老码 = 自己）
    access.record({ kind: 'login', tenant: userId, code: inv.code, ip: access.clientIp(req), ua: req.headers['user-agent'] });
    const token = ctx.sign({ userId, ...(inv.roomOnly===true?{roomOnly:true}:{}), name: inv.name || '', quotaCNY: inv.quotaCNY, code: inv.code, at: Date.now() });
    json(res, 200, { ok: true, userId, name: inv.name || '' }, { 'Set-Cookie': `yuke_session=${encodeURIComponent(token)}; Path=${BASE}; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}` });
    return;
  }
  if (p === '/api/logout') { json(res, 200, { ok: true }, { 'Set-Cookie': `yuke_session=; Path=${BASE}; Max-Age=0` }); return; }
  if (p === '/login.html') { send(res, 200, LOGIN_HTML, { 'Cache-Control':'no-store', 'Content-Type': 'text/html; charset=utf-8' }); return; }
  if(sess&&(sess.roomOnly||process.env.YUKE_ROOM_FILE&&ctx.findInvite(sess.code)?.roomOnly===true)&&p!=='/learning'&&p!=='/api/learning-room'){
    if(p==='/'||p==='/index.html'){res.writeHead(302,{Location:BASE+'/learning'});res.end();return;}
    return json(res,403,{error:'当前账号仅用于学习与评价'});
  }
  // 2026-08-26 任务④：使用安装手册——公开访问（免登录），服务 repo 的 dist/anzhuang/
  //   公网地址 https://115.190.155.2/yuke/anzhuang/（.md 纯文本版与 img/ 截图同目录）
  if (p === '/anzhuang' || p.startsWith('/anzhuang/')) {
    if (p === '/anzhuang') { res.writeHead(308, { Location: BASE + '/anzhuang/' }); res.end(); return; }
    let rel = p.slice('/anzhuang/'.length) || 'index.html';
    try { rel = decodeURIComponent(rel); } catch (_) { /* 保留原样 */ }   // 中文文件名（使用安装手册.md）
    const fp = path.join(ROOT, 'dist/anzhuang', rel === '' ? 'index.html' : rel);
    if (!inside(path.join(ROOT, 'dist/anzhuang'), fp)) { json(res, 403, { __error: 'forbidden' }); return; }
    if (!serveStatic(res, fp, {})) json(res, 404, { __error: 'not found' });
    return;
  }
  if (p === '/api-bridge.js') { send(res, 200, bridgeScript(), { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); return; }
  if (p === '/healthz') {
    // 老师拍板④：ECS 2vCPU/4GB 先顶，>10 并发再升配且要有提醒 → 这里是提醒的数据源。
    //   render：正在出图 / 排队中 / 历史峰值（每个 chromium page 吃 200-300MB，是内存大头）
    //   sse：当前连着的浏览器数 ≈ 在线老师数
    const rs = (() => { try { return require('./browser-shim').stats(); } catch (_) { return null; } })();
    let sse = 0; for (const set of shim.sseClients.values()) sse += set.size;
    const qs = await queueState();
    const stalledNow = Boolean(qs && qs.stalled);
    const busy = sse > CONCURRENCY_WARN || (rs && rs.queued > 0) || stalledNow;
    // 批 2：任务台状态（24h 内各状态计数 / 活着的 Worker）——没有活 Worker 时老师按生成会一直排队，这里要能看出来
    let jobsInfo = null;
    if (JOBS_ENABLED) { try { const st = await jobStore.stats(); const alive = await jobStore.workersAlive(60); jobsInfo = { ...st, workerMode: WORKER_MODE, workersAlive: alive.map((w) => w.name), channels: [...JOB_CHANNELS] }; } catch (e) { jobsInfo = { error: String(e && e.message || e) }; } }
    json(res, 200, {
      ok: true,
      jobs: jobsInfo,
      handlers: shim.handlers.size,
      version: require(path.join(ROOT, 'package.json')).version,
      commit: COMMIT,          // v4.8 第③批：线上 SHA 证据
      db: process.env.YUKE_PG_URL ? 'pg' : 'json',   // 批 1（2026-09-07）：线上跑的是哪种账本，一个 curl 可证
      platformBaseline: (() => { try { return require(path.join(ROOT, 'src/main/agent/platform-baseline')).enabled(); } catch (_) { return null; } })(),   // 夜跑对照要能看出这一晚基线是开是关
      startedAt: STARTED_AT,
      users: { online: shim.sseClients.size, connections: sse },
      render: rs,
      memoryMB: Math.round(process.memoryUsage().rss / 1048576),
      uptimeSec: Math.round(process.uptime()),
      busy,
      // 2026-08-27 B6（审计🟡⑦）：AI 端点健康——text/image 连续失败≥3 标 degraded（告警通道）
      aiHealth: (() => { try { return require(path.join(ROOT, 'src/main/api/request-utils')).getAiHealth(); } catch (_) { return null; } })(),
      ...(stalledNow ? { warn: `任务队列停摆：排队 ${qs.queued} 张、在跑 ${qs.running} 张，最老的单已等 ${Math.round(qs.oldestQueuedSec / 60)} 分钟且期间没有任何单结束——检查 yuke-worker（自动解卡 ${process.env.YUKE_STALL_AUTORESTART === '0' ? '已关闭' : '已开启'}，已重启 ${stallWatch.restarts} 次）` }
        : busy ? { warn: `当前在线 ${shim.sseClients.size} 人、渲染排队 ${rs ? rs.queued : 0} 个——超过 ${CONCURRENCY_WARN} 人同时用建议升配 ECS` } : {}),
    });
    return;
  }

  if(process.env.YUKE_ROOM_FILE&&(p==='/learning'||p==='/api/learning-room')){
    const headers={'Cache-Control':'no-store','X-Frame-Options':'DENY'};
    const invite=sess?.code&&ctx.findInvite(sess.code);
    if(!invite||ctx.accountIdOf(sess.code,invite)!==sess.userId){
      if(p==='/learning'){res.writeHead(302,{Location:BASE+'/login.html?next='+encodeURIComponent(BASE+p)});res.end();return;}
      return json(res,401,{error:'登录失效'},headers);
    }
    try{
      const rooms=require('./learning-room');
      const binding=rooms.room(sess.userId);
      if((binding.role!=='publisher')!==Boolean(invite.roomOnly)||Boolean(sess.roomOnly)!==Boolean(invite.roomOnly))throw Error('DENIED');
      if(p==='/learning'&&req.method==='GET')return send(res,200,require('./learning-room-page'),{...headers,'Content-Type':'text/html;charset=utf-8'});
      if(p!=='/api/learning-room'||req.method!=='POST'||req.headers['x-yuke-room']!=='1'||
         req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')throw Error('DENIED');
      const command=JSON.parse((await readBody(req,65536)).toString('utf8'));
      const result=await ctx.runAs({userId:sess.userId,code:sess.code},()=>rooms.dispatch(sess.userId,command));
      return json(res,200,result,headers);
    }catch{return json(res,403,{error:'任务或权限已变化'},headers);}
  }
  // 以下需要登录
  if ((p === '/school' || p === '/admin') && !sess) { res.writeHead(302, { Location: `${BASE}/login.html?next=${encodeURIComponent(BASE + p)}` }); res.end(); return; }
  if (p.startsWith('/api/') || p === '/files' || p === '/report-live' || p === '/school' || p === '/admin') {   // F28：在线可编辑报告页同属登录区；2026-09-11 学校管理页同属
    if (!sess) { json(res, 401, { __error: '未登录', __code: 'UNAUTHORIZED' }); return; }
    // 2026-09-11：学校管理员停用某位老师 → 立即失效（登录 cookie 有效期 30 天，不能等它自然过期）
    if (sess.code) { const ci = credit.codeInfo(sess.code); if (ci && ci.disabled) { json(res, 401, { __error: '该账号已被学校管理员停用', __code: 'UNAUTHORIZED' }, { 'Set-Cookie': `yuke_session=; Path=${BASE}; Max-Age=0` }); return; } }
    const userCtx = { userId: sess.userId, name: sess.name, quotaCNY: sess.quotaCNY, code: sess.code };
    if (p === '/api/me') {
      const ci = sess.code ? credit.codeInfo(sess.code) : null;
      const quota = await quotaViewAsync(sess.userId);
      let publishRoom=false;
      if(process.env.YUKE_ROOM_FILE&&ctx.findInvite(sess.code)){
        try{publishRoom=require('./learning-room').room(sess.userId).role==='publisher';}catch{}
      }
      await ctx.runAs(userCtx, async () => json(res, 200, { ...(publishRoom?{publishRoom}:{}), userId: sess.userId, name: sess.name, code: sess.code || null, codes: ctx.invitesOfAccount(sess.userId).map((v) => ({ code: v.code, name: v.name, quotaCNY: v.quotaCNY })), quota, school: ci ? { id: ci.schoolId, role: ci.role } : null }));
      return;
    }
    // ── 批 2 · 任务台：按单号看 / 列表 / 取消（全部按租户隔离）────────────────
    // ── 2026-09-27 服务端托管化第三块：一批生成的"经过"（按运行单号，按租户隔离）──────────
    if (p.startsWith('/api/runs/')) {
      if (!JOBS_ENABLED) { json(res, 200, { __error: '任务台未启用（JSON 账本模式）' }); return; }
      const m = p.match(/^\/api\/runs\/(\d+)\/events$/);
      if (!m || req.method !== 'GET') { json(res, 404, { __error: 'no route' }); return; }
      try {
        const run = await jobStore.get(Number(m[1]), sess.userId); if (!run) { json(res, 404, { __error: '没有这张单' }); return; }
        const after = Number(u.searchParams.get('after')) || 0;
        json(res, 200, { run: { id: run.id, channel: run.channel, status: run.status, scope: run.scope, startedAt: run.startedAt, finishedAt: run.finishedAt, error: run.error }, events: await runEvents.list(run.id, sess.userId, { afterSeq: after }) });
      } catch (e) { json(res, 200, { __error: String(e && e.message || e) }); }
      return;
    }
    if (p === '/api/jobs' || p.startsWith('/api/jobs/')) {
      if (!JOBS_ENABLED) { json(res, 200, { __error: '任务台未启用（JSON 账本模式）' }); return; }
      const m = p.match(/^\/api\/jobs\/(\d+)(?:\/(cancel))?$/);
      try {
        if (p === '/api/jobs' && req.method === 'GET') {
          const nb = u.searchParams.get('notebookId'); const st = u.searchParams.get('status'); const lim = u.searchParams.get('limit');
          if (u.searchParams.has('samplePageId')) {
            const jobs=await jobStore.list({tenant:sess.userId,notebookId:Number(nb),limit:1,
              samplePage:{lesson:Number(u.searchParams.get('lessonNumber')),pageId:u.searchParams.get('samplePageId')}});
            const sampleJobs=jobs.map(job=>{
              const failed=job.status==='failed' || job.result?.success===false;
              const failure=failed ? require('../main/services/course-scene-editor.service').failureReceipt(new Error(job.result?.error||job.error||''),false) : null;
              return {id:job.id,status:job.status,createdAt:job.createdAt,result:{success:job.result?.success},failure};
            });
            json(res,200,{jobs:sampleJobs});return;
          }
          // 2026-09-19：带上全平台队列事实（排队几张 / 是否停摆）——任务台据此告诉老师"在排队"还是"执行服务异常"，不再干等
          json(res, 200, { jobs: await jobStore.list({ tenant: sess.userId, notebookId: nb ? Number(nb) : null, status: st || null, limit: lim ? Number(lim) : 50 }), queue: await queueState() }); return;
        }
        if (m && !m[2] && req.method === 'GET') {
          const j = await jobStore.get(Number(m[1]), sess.userId); if (!j) { json(res, 404, { __error: '没有这张单' }); return; }
          // 批 3：导出/归档类通道跑成单后，结果里的文件同样要能自动下载（与内联路径同一套判定）
          let downloads;
          if (j.status === 'done' && DOWNLOAD_CHANNEL.test(j.channel) && j.channel !== 'v2:reportExportHtml') {
            const files = collectDownloadable(j.result, ctx.userPaths(sess.userId).root);
            if (files.length) downloads = files.map((fp) => ({ path: fp, name: path.basename(fp), url: `${BASE}/files?p=${encodeURIComponent(fp)}&dl=1` }));
          }
          json(res, 200, { job: j, ...(downloads ? { downloads } : {}) }); return;
        }
        if (m && m[2] === 'cancel' && req.method === 'POST') { const j = await jobStore.cancel(Number(m[1]), sess.userId); if (!j) { json(res, 404, { __error: '没有这张单' }); return; } json(res, 200, { job: j }); return; }
      } catch (e) { json(res, 200, { __error: String(e && e.message || e) }); return; }
      json(res, 404, { __error: 'no route' }); return;
    }
    // ── P1 用量归因汇总（2026-08-24 老师拍板：环节级成本标注的数据源）────────
    if (p === '/api/usage/summary') {
      // 2026-09-08 老师「批量点开始没反应」：此前每次都 readFileSync 整本账 + 逐行 JSON.parse——账本一大就把整个进程卡住
      //   （页面加载十几个请求齐刷刷慢、summary 挂起、批量开始前等它等到死）。改：按文件增量读（只读新追加的字节）、
      //   聚合结果按 (notebookId, 环节) 缓存在内存，异步 I/O，不再阻塞事件循环。
      const nbFilter = u.searchParams.get('notebookId') ? Number(u.searchParams.get('notebookId')) : null;
      const uf = path.join(ctx.userPaths(sess.userId).root, 'usage.jsonl');
      try {
        const { total, byStage } = await usageSummaryOf(uf, nbFilter);
        const quota = await quotaViewAsync(sess.userId);
        // 2026-09-11：学校订阅账号只看 Credit，不下发我方成本价（¥）
        let creditInfo = null;
        if (quota.mode === 'credit') {
          delete total.cny; for (const k of Object.keys(byStage)) delete byStage[k].cny;
          creditInfo = { courseUsed: nbFilter ? await credit.courseUsed(sess.userId, nbFilter).catch(() => null) : null };
        }
        json(res, 200, { total, byStage, quota, ...(creditInfo ? { credit: creditInfo } : {}) });
      } catch (e) { json(res, 200, { __error: '用量汇总失败：' + String(e && e.message || e) }); }
      return;
    }
    // ── 2026-09-11 学校管理员自助（邀请码 role=school_admin）：开号 / 停用 / 看用量 / 下载报表 ──────
    if (p === '/school' || p.startsWith('/api/school/')) {
      const ci = sess.code ? credit.codeInfo(sess.code) : null;
      const isSA = Boolean(ci && ci.role === 'school_admin' && !ci.disabled);
      if (p === '/school') { send(res, isSA ? 200 : 403, isSA ? SCHOOL_HTML : NOT_SCHOOL_HTML, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return; }
      if (!isSA) { json(res, 403, { __error: '需要学校管理员账号' }); return; }
      if (!credit.pgReady()) { json(res, 501, { __error: '学校额度池需要 Postgres 账本' }); return; }
      const sid = ci.schoolId;
      try {
        if (p === '/api/school/overview') { json(res, 200, { school: await credit.balance(sid), meterOn: credit.enabled() }); return; }
        if (p === '/api/school/teachers') { json(res, 200, { accounts: await credit.accountSummary(sid) }); return; }
        if (p === '/api/school/teacher' && req.method === 'POST') {
          const body = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8') || '{}');
          const names = (Array.isArray(body.names) ? body.names : [body.name]).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 200);
          const created = []; const errors = [];
          for (const nm of names) { try { created.push(await credit.createSchoolInvite(sid, { name: nm })); } catch (e) { errors.push(`${nm}：${e.message}`); break; } }
          console.log(`[school] ${sid} 管理员 ${sess.code} 新开账号 ${created.length} 个`);
          json(res, 200, { created, errors });
          return;
        }
        if (p === '/api/school/teacher/toggle' && req.method === 'POST') {
          const body = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8') || '{}');
          const r = credit.setInviteDisabled(sid, String(body.code || ''), Boolean(body.disabled));
          console.log(`[school] ${sid} 管理员 ${sess.code} ${r.disabled ? '停用' : '启用'} ${r.code}`);
          json(res, 200, r);
          return;
        }
        if (p === '/api/school/usage') {
          const t = String(u.searchParams.get('tenant') || '');
          if (t && !credit.accountsOf(sid).some((a) => a.tenant === t)) { json(res, 403, { __error: '该账号不属于本校' }); return; }
          json(res, 200, { rows: await credit.usageRows(sid, { tenant: t || null, limit: Number(u.searchParams.get('limit')) || 300 }) });
          return;
        }
        if (p === '/api/school/report.csv') {
          const csv = await credit.reportCsv(sid);
          const fname = `驭课用量报表-${sid}-${new Date().toISOString().slice(0, 10)}.csv`;
          send(res, 200, csv, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`, 'Cache-Control': 'no-store' });
          return;
        }
      } catch (e) { json(res, 200, { __error: String(e && e.message || e) }); return; }
      json(res, 404, { __error: 'no route' });
      return;
    }
    // ── 管理端点（仅管理员邀请码）────────────────────────────────────────
    // 2026-09-14 账号控制台页面（平台管理员）；学校管理员走 /school，且学校侧永不下发 IP
    if (p === '/admin' || p === '/admin/') {
      const isAdmin = ADMIN_CODES.has(sess.userId);
      send(res, isAdmin ? 200 : 403, isAdmin ? adminConsole.ADMIN_HTML : adminConsole.NOT_ADMIN_HTML, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return;
    }
    if (p.startsWith('/api/admin/')) {
      if (!ADMIN_CODES.has(sess.userId)) { json(res, 403, { __error: '需要管理员邀请码' }); return; }
      if (p === '/api/admin/teaching-organizations') {
        try {
          const service = require('../main/services/school-assets.service');
          if (req.method === 'GET') { json(res, 200, await service.administration()); return; }
          if (req.method !== 'POST') { json(res, 405, { __error: '不支持的操作' }); return; }
          const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}');
          let data;
          if (body.action === 'create') data = await service.provisionOrganization(sess.userId, body);
          else if (body.action === 'member') {
            const account = adminConsole.listAccounts().find(a => a.tenant === body.tenant);
            if (!account || body.active === true && account.disabled) throw new Error('请选择已存在且启用的账号。');
            data = await service.provisionMember(sess.userId, body);
          } else throw new Error('操作无效。');
          json(res, 200, { success: true, data });
        } catch (e) { json(res, 400, { __error: e.message, code: e.code || 'BAD_ARGS' }); }
        return;
      }
      try { if (await adminConsole.handleApi({ p, u, req, res, sess, json })) return; } catch (e) { json(res, 200, { __error: '控制台：' + String(e && e.message || e) }); return; }
      if (p === '/api/admin/logs') {
        const unit = String(u.searchParams.get('unit') || 'yuke-web');
        const nLines = Math.min(500, Math.max(10, Number(u.searchParams.get('n')) || 200));
        if (!JOURNAL_UNITS.has(unit)) { json(res, 400, { __error: '单元名不在白名单' }); return; }
        execOut('journalctl', ['-u', unit, '-n', String(nLines), '--no-pager', '-o', 'short-iso'], (err, out, errOut) => {
          if (err && !out) { json(res, 501, { __error: 'journalctl 不可用：' + (errOut || err.message).slice(0, 200) }); return; }
          send(res, 200, out, { 'Content-Type': 'text/plain; charset=utf-8' });
        });
        return;
      }
      // F63（2026-08-27 老师 ssh root 被拒）：系统巡检端点——磁盘/数据占用/Caddy 超时配置
      //   一次读出，管理员经 Web 查询，不再依赖 ssh（本项目 ssh 常年不可用的既定约束）。
      if (p === '/api/admin/sysinfo') {
        const run = (cmd, args) => new Promise((resolve) => {
          execOut(cmd, args, (err, out, errOut) => resolve(err && !out ? 'ERR: ' + String(errOut || err.message).slice(0, 200) : String(out || '').trim()));
        });
        (async () => {
          const info = {};
          info.disk = await run('df', ['-h', '/']);
          info.dataSize = await run('du', ['-sh', ctx.DATA_ROOT]);
          info.uptime = await run('uptime', []);
          try {
            info.caddyTimeouts = fs.readFileSync('/etc/caddy/Caddyfile', 'utf8').split('\n')
              .map((l, i) => [i + 1, l]).filter(([, l]) => /timeout/i.test(l)).map(([n, l]) => `${n}: ${l.trim()}`);
            if (!info.caddyTimeouts.length) info.caddyTimeouts = ['（Caddyfile 中无 timeout 配置——超时用 Caddy 默认值）'];
          } catch (e) { info.caddyTimeouts = ['读取 Caddyfile 失败：' + e.message]; }
          json(res, 200, info);
        })();
        return;
      }
      // 2026-09-11 学校额度池管理（平台管理员）：建校 / 学校账号 / 加油包 / 续期 / 调整 / 报表。
      //   服务器上等价的命令行：scripts/deploy/school.js
      // 2026-09-19 任务总览（事故复盘：管理面看不到全局队列，谁投了 212 张、哪 4 张卡着只能翻日志）
      //   GET  /api/admin/jobs                → 在跑逐张 / 排队按账号×通道 / 近 24h 按账号×状态 / 近 24h 失败 / Worker 心跳（含内存）
      //   POST /api/admin/jobs/cancel         → { ids | tenant | channel | olderThanMin, includeRunning }（至少一个条件）
      //   POST /api/admin/jobs/restart-worker → 手动解卡（免 ssh）
      if (p === '/api/admin/jobs' || p.startsWith('/api/admin/jobs/')) {
        if (!JOBS_ENABLED) { json(res, 501, { __error: '任务台未启用（JSON 账本模式）' }); return; }
        try {
          if (p === '/api/admin/jobs' && req.method === 'GET') { json(res, 200, { ...(await jobStore.overview()), workerMode: WORKER_MODE, stallWatch: { since: stallWatch.since || null, restarts: stallWatch.restarts, lastRestartAt: stallWatch.lastRestartAt || null, auto: process.env.YUKE_STALL_AUTORESTART !== '0' } }); return; }
          if (p === '/api/admin/jobs/cancel' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req, 1024 * 64)).toString('utf8') || '{}');
            const r = await jobStore.cancelMany(body);
            queueCache = { at: 0, v: null };
            console.log(`[admin/jobs] ${sess.userId} 批量取消：${JSON.stringify(body).slice(0, 200)} → 取消 ${r.cancelled}、标记在跑 ${r.flaggedRunning}`);
            json(res, 200, r); return;
          }
          if (p === '/api/admin/jobs/restart-worker' && req.method === 'POST') {
            if (WORKER_MODE !== 'external') { json(res, 400, { __error: '当前是进程内 Worker，没有独立单元可重启' }); return; }
            restartWorkerUnit(`管理员 ${sess.userId} 手动触发`, (err, out, errOut) => json(res, 200, err ? { ok: false, error: String(errOut || err.message).slice(0, 200) } : { ok: true }));
            return;
          }
        } catch (e) { json(res, 400, { __error: String(e && e.message || e) }); return; }
        json(res, 404, { __error: 'no route' }); return;
      }
      // 2026-09-13 计量开关（网页开关，免 ssh）：GET 看状态；POST {on:true|false}。env YUKE_CREDIT_METER 设了则以 env 为准
      if (p === '/api/admin/credit-meter') {
        if (req.method === 'POST') {
          let on = false;
          try { on = Boolean((JSON.parse((await readBody(req, 1024 * 16)).toString('utf8') || '{}')).on); } catch (_) { json(res, 400, { __error: 'bad json' }); return; }
          const st = credit.setMeterFlag(on, sess.userId);
          console.log(`[credit] 管理员 ${sess.userId} ${on ? '打开' : '关闭'}计量开关 → 实际 ${st.on ? '开' : '关'}（${st.source}）`);
          json(res, 200, st);
          return;
        }
        json(res, 200, credit.meterState());
        return;
      }
      // 2026-09-30 部署准备：课程会话试点开关（网页开关，免 ssh；照上面计量开关的先例）。GET 看状态；POST {tenants?:[], all?:bool} 整份替换名单，
      //   两样都空 = 关闭。服务器环境变量设了则以环境变量为准（GET 的 source / note 会写明）。读写只经唯一判定入口 src/main/v2/flow-pilot.js（铁律 6）。
      if (p === '/api/admin/flow-pilot') {
        const fp = require(path.join(ROOT, 'src/main/v2/flow-pilot.js'));
        if (req.method === 'POST') {
          let body = {};
          try { body = JSON.parse((await readBody(req, 1024 * 64)).toString('utf8') || '{}'); } catch (_) { json(res, 400, { __error: 'bad json' }); return; }
          try {
            const st = fp.setPilotFlag(body, sess.userId);
            console.log(`[flow-pilot] 管理员 ${sess.userId} 设置试点名单：${st.flag.all ? '全部开放' : (st.flag.tenants.length ? st.flag.tenants.join(',') : '关闭')} → 实际来源 ${st.source}`);
            json(res, 200, st);
          } catch (e) { json(res, 400, { __error: String(e && e.message || e), code: (e && e.code) || 'ERROR' }); }
          return;
        }
        if (req.method !== 'GET') { json(res, 405, { __error: '只支持 GET / POST' }); return; }
        json(res, 200, fp.pilotState());
        return;
      }
      // 2026-09-30 部署准备：旧反馈 JSONL 自动导入的回执（boot 时自动跑一次，见文件末尾 autoImportFeedbackJsonl）。
      //   GET 看最近一次导入的结果（数据目录 feedback-jsonl-import.json）；POST 立即重跑一次（忽略指纹，按内容去重，重复跑条数不变）。
      if (p === '/api/admin/feedback-import') {
        const imp = require(path.join(ROOT, 'scripts/deploy/import-feedback-jsonl.js'));
        if (req.method === 'POST') {
          try { json(res, 200, await imp.autoImport({ dataRoot: ctx.DATA_ROOT, force: true, who: sess.userId })); }
          catch (e) { json(res, 200, { ok: false, error: String(e && e.message || e) }); }
          return;
        }
        json(res, 200, imp.lastImport(ctx.DATA_ROOT) || { ok: null, note: '还没有导入记录（JSON 账本模式不导入；服务器账本下启动后几秒内自动跑一次）' });
        return;
      }
      // 2026-09-30 课程会话重构 C3：学校规范包（平台管理员）。GET 列表（内置包 + 库内全部版本）；
      //   POST 新建 / 新版本（版本不可变：同 id 再 POST = version+1，旧版本原样保留；内置包 id 不许用）。
      //   存取只经 services/norm-pack-store；老师侧选包走 v2:normPackList / v2:normPackApply。
      //   2026-09-30 D 前拍板②：POST 接受 visibleTo（学校名或租户 id 列表，数组或逗号分隔；空 = 仅平台管理员可见），GET 带回每个包的 visibleTo。
      if (p === '/api/admin/norm-packs') {
        const nps = require(path.join(ROOT, 'src/main/services/norm-pack-store.service.js'));
        try {
          if (req.method === 'POST') {
            const body = JSON.parse((await readBody(req, 1024 * 256)).toString('utf8') || '{}');
            const pack = await nps.createPack(body, { createdBy: sess.userId });
            console.log(`[admin/norm-packs] ${sess.userId} 新建规范包 ${pack.id} 第 ${pack.version} 版（${pack.teachingMode}，追加规则 ${pack.extraRulesCount} 条，可见 ${(pack.visibleTo || []).length ? pack.visibleTo.join('/') : '仅平台管理员'}）`);
            json(res, 200, { pack });
            return;
          }
          if (req.method !== 'GET') { json(res, 405, { __error: '只支持 GET / POST' }); return; }
          json(res, 200, { packs: await nps.listAll(), storeOn: nps.pgOn() });
        } catch (e) { json(res, e && e.code === 'NO_PACK_STORE' ? 501 : 400, { __error: String(e && e.message || e), code: (e && e.code) || 'ERROR' }); }
        return;
      }
      if (p === '/api/admin/schools' || p.startsWith('/api/admin/school/') || p === '/api/admin/school') {
        if (!credit.pgReady()) { json(res, 501, { __error: '学校额度池需要 Postgres 账本' }); return; }
        try {
          const body = req.method === 'POST' ? JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8') || '{}') : {};
          if (p === '/api/admin/schools') { json(res, 200, { schools: await credit.listSchools(), tiers: credit.TIERS, meterOn: credit.enabled() }); return; }
          if (p === '/api/admin/school' && req.method === 'POST') { json(res, 200, { school: await credit.createSchool(body) }); return; }
          if (p === '/api/admin/school/invite' && req.method === 'POST') { json(res, 200, await credit.createSchoolInvite(String(body.schoolId || ''), { name: body.name, role: body.role === 'school_admin' ? 'school_admin' : 'teacher' })); return; }
          if (p === '/api/admin/school/pack' && req.method === 'POST') { json(res, 200, { school: await credit.addPack(String(body.schoolId || ''), body) }); return; }
          if (p === '/api/admin/school/renew' && req.method === 'POST') { json(res, 200, await credit.renew(String(body.schoolId || ''), body)); return; }
          if (p === '/api/admin/school/adjust' && req.method === 'POST') { json(res, 200, { school: await credit.adjust(String(body.schoolId || ''), body.credits, body.note) }); return; }
          if (p === '/api/admin/school/report.csv') { send(res, 200, await credit.reportCsv(String(u.searchParams.get('schoolId') || '')), { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' }); return; }
        } catch (e) { json(res, 400, { __error: String(e && e.message || e) }); return; }
        json(res, 404, { __error: 'no route' });
        return;
      }
      // 2026-08-26 F32：邀请码管理——列出（含各账号用量/剩余额度）与创建
      if (p === '/api/admin/invites') {
        // F32b：显示走 quotaView——管理员（YK-BAGGIO）是"不限额"，此前直接显示配置里的
        //   历史数字（¥100）误导老师以为管理号被限额；实际配额闸早已对 ADMIN_CODES 放行。
        const all = ctx.loadInvites();
        const rows = Object.keys(all).map((code) => {
          const inv = all[code];
          const uid = ctx.userIdForInvite(code);
          let q = null;
          try { q = quotaView(uid); } catch (_) { /* ignore */ }
          return {
            code, name: inv.name || '', disabled: !!inv.disabled, createdAt: inv.createdAt, accountId: inv.accountId || null, userId: ctx.accountIdOf(code, inv), schoolId: inv.schoolId || null, role: inv.role || null,
            unlimited: Boolean(q && q.unlimited),
            quotaCNY: q && q.unlimited ? null : inv.quotaCNY,
            usedCNY: q ? Number((q.used || 0).toFixed(2)) : null,
            remaining: q && !q.unlimited ? Number((q.remaining || 0).toFixed(2)) : null,
          };
        });
        json(res, 200, { invites: rows });
        return;
      }
      if (p === '/api/admin/invite' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        // F32b：disable=true 停用指定码；code 透传支持同码覆盖（改名/改额度）
        if (body.disable && body.code) {
          const all = ctx.loadInvites();
          if (!all[body.code]) { json(res, 404, { __error: '码不存在' }); return; }
          all[body.code].disabled = true;
          ctx.saveInvites(all);
          console.log('[admin/invite] 停用 ' + body.code);
          json(res, 200, { code: body.code, disabled: true });
          return;
        }
        let inv;
        try { inv = ctx.createInvite({ name: String(body.name || ''), ...(body.quotaCNY !== undefined ? { quotaCNY: body.quotaCNY } : {}), ...(body.code ? { code: String(body.code) } : {}), ...(body.accountId ? { accountId: String(body.accountId) } : {}) }); }
        catch (e) { json(res, 400, { __error: e.message }); return; }
        console.log('[admin/invite] 写入邀请码 ' + inv.code + ' 额度¥' + inv.quotaCNY + (inv.accountId ? ' → 账号 ' + inv.accountId : ''));
        json(res, 200, inv);
        return;
      }
      if (p === '/api/admin/status') {
        const st = { healthz: { handlers: shim.handlers.size, memoryMB: Math.round(process.memoryUsage().rss / 1048576), uptimeSec: Math.round(process.uptime()) } };
        try { st.deploy = JSON.parse(fs.readFileSync(path.join(ctx.DATA_ROOT, 'deploy-state.json'), 'utf8')); } catch (_) { st.deploy = null; }
        st.storage = require('./storage-status').readStorageStatus(ctx.DATA_ROOT);
        execOut('git', ['-C', ROOT, 'log', '-1', '--format=%h %ci %s'], (e, out) => { st.head = (out || '').trim() || null; json(res, 200, st); });
        return;
      }
      if (p === '/api/admin/nightly' || p.startsWith('/api/admin/nightly/')) {
        json(res, 410, { __error: '旧夜巡入口已退役。' }); return;
      }
      if (p === '/api/admin/evaluation/latest' && req.method === 'GET') {
        const reports = REPORTS_DIR();
        const active = platformEvaluationActive();
        let latest = null;
        try {
          const receipts = fs.readdirSync(reports)
            .filter(name => /^platform-eval-\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort().reverse();
          if (receipts.length) {
            const file = receipts[0];
            const day = file.slice(14, 24);
            const receipt = JSON.parse(fs.readFileSync(path.join(reports, file), 'utf8'));
            const summary = JSON.parse(fs.readFileSync(path.join(reports, 'evals', 'nightly-' + day, 'nightly-summary.json'), 'utf8'));
            if (receipt.mode === 'evaluation-only' && receipt.evaluationAt === summary.at) {
              latest = {
                day, expected: summary.expected, counts: summary.counts,
                complete: summary.complete === true && receipt.instrumentHealthy === true,
                instrumentHealthy: receipt.instrumentHealthy === true,
                calls: summary.budget?.calls ?? null,
                rules: { commit: summary.rules?.commit || null, sourceFingerprint: summary.rules?.sourceFingerprint || null },
              };
            }
          }
        } catch (_) { /* no usable evaluation receipt */ }
        json(res, 200, { active, latest }); return;
      }
      // 2026-09-03 B8：只读目录浏览（维护工程师拍板）。ssh 密码被拒、控制台绕远，维护工程师需要
      //   不开控制台就看清服务器文件分布。安全边界与 JOURNAL_UNITS 同一思路——**白名单选键，不收绝对路径**：
      //   root 只能是 data/app/backups 三个键；p 是相对路径，resolve 后 inside() 校验，再 realpath 二次校验
      //   （防 data/ 里塞软链接指向 /etc）；只回 名字/类型/大小/mtime，**永不回文件内容**（invites.json /
      //   trace.jsonl 里的东西不经此门）；单层不递归，封顶 500 条。
      if (p === '/api/admin/ls') {
        const roots = { data: ctx.DATA_ROOT, app: ROOT, backups: path.resolve(ctx.DATA_ROOT, '..', 'backups') };   // backups 沿用 deploy.sh 的 /opt/yuke/{data,backups} 同级布局
        const rk = String(u.searchParams.get('root') || '');
        if (!rk) { json(res, 200, { roots: Object.keys(roots).map((k) => ({ root: k, abs: roots[k], exists: fs.existsSync(roots[k]) })) }); return; }
        if (!Object.prototype.hasOwnProperty.call(roots, rk)) { json(res, 400, { __error: 'root 不在白名单（data/app/backups）' }); return; }
        const base = path.resolve(roots[rk]);
        const rel = String(u.searchParams.get('p') || '');
        if (rel.includes('\0') || rel.length > 500) { json(res, 400, { __error: '路径非法' }); return; }
        const abs = path.resolve(base, rel);                       // p 若是绝对路径，resolve 会直接采用它 → 下一行 inside 拦住
        if (!inside(base, abs)) { json(res, 403, { __error: 'forbidden' }); return; }
        let realBase, real;
        try { realBase = fs.realpathSync(base); real = fs.realpathSync(abs); } catch (_) { json(res, 404, { __error: '目录不存在' }); return; }
        if (!inside(realBase, real)) { json(res, 403, { __error: 'forbidden' }); return; }   // 软链接逃逸也拦
        let st; try { st = fs.statSync(real); } catch (_) { json(res, 404, { __error: '目录不存在' }); return; }
        if (!st.isDirectory()) { json(res, 400, { __error: '不是目录（本端点只列目录，不读文件）' }); return; }
        const CAP = 500;
        let dirents; try { dirents = fs.readdirSync(real, { withFileTypes: true }); } catch (e) { json(res, 500, { __error: '读目录失败：' + e.message }); return; }
        const entries = dirents.map((d) => {
          const e = { name: d.name, type: d.isDirectory() ? 'dir' : (d.isSymbolicLink() ? 'link' : 'file'), size: null, mtime: null };
          try { const s = fs.statSync(path.join(real, d.name)); e.size = s.isDirectory() ? null : s.size; e.mtime = s.mtime.toISOString(); } catch (_) { /* 不可读条目只留名字 */ }
          return e;
        }).sort((a, b) => ((a.type === 'dir') === (b.type === 'dir') ? a.name.localeCompare(b.name) : (a.type === 'dir' ? -1 : 1)));
        json(res, 200, { root: rk, path: rel, abs: real, total: entries.length, truncated: entries.length > CAP, entries: entries.slice(0, CAP) });
        return;
      }
      if (p === '/api/admin/deploy' && req.method === 'POST') {
        // systemd-run 独立作用域：部署脚本会重启 yuke-web 自己，若作为本进程子进程会被连坐杀死
        const unitName = 'yuke-deploy-' + Date.now();
        execOut('systemd-run', ['--collect', '--unit=' + unitName, 'bash', path.join(ROOT, 'scripts/deploy/deploy.sh')], (err, out, errOut) => {
          if (err) { json(res, 500, { __error: '触发失败：' + (errOut || err.message).slice(0, 300) }); return; }
          json(res, 200, { started: true, unit: unitName, log: '用 GET /api/admin/deploy/log 跟进' });
        });
        return;
      }
      // trace 回放（2026-08-24）：老师截图报问题 → Claude 直接调本端点回放那次生成，
      //   不必再让老师贴终端输出。支持按课程/节次/仅失败/通道过滤。
      if (p === '/api/admin/trace') {
        const uid = u.searchParams.get('user') || sess.userId;   // 管理员可查任意用户（默认查自己）
        const nLines = Math.min(200, Math.max(1, Number(u.searchParams.get('n')) || 30));
        const filter = {
          notebookId: u.searchParams.get('notebookId') || null,
          lessonNumber: u.searchParams.get('lesson'),
          onlyFailed: u.searchParams.get('failed') === '1',
          channel: u.searchParams.get('channel') || '',
        };
        const rows = await ctx.runAs({ userId: uid, name: uid }, async () => {
          try { return require(path.join(ROOT, 'src/main/api/trace')).tail(nLines, filter); } catch (e) { return [{ error: e.message }]; }
        });
        json(res, 200, { user: uid, count: rows.length, filter, rows });
        return;
      }
      if (p === '/api/admin/deploy/log') {
        const nLines = Math.min(400, Math.max(10, Number(u.searchParams.get('n')) || 80));
        execOut('tail', ['-n', String(nLines), path.join(ctx.DATA_ROOT, 'deploy.log')], (err, out) => {
          send(res, 200, err ? '（还没有部署日志）' : out, { 'Content-Type': 'text/plain; charset=utf-8' });
        });
        return;
      }
      json(res, 404, { __error: 'no admin route' }); return;
    }
    if (p === '/api/morning' || p.startsWith('/api/morning/')) {
      json(res, 410, { latest: null, unseen: false }); return;
    }
    if (p === '/api/events') {
      access.record({ kind: 'active', tenant: sess.userId, code: sess.code || '', ip: access.clientIp(req), ua: req.headers['user-agent'] });
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      if (!shim.sseClients.has(sess.userId)) shim.sseClients.set(sess.userId, new Set());
      shim.sseClients.get(sess.userId).add(res);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) { /* ignore */ } }, 25000);
      req.on('close', () => { clearInterval(ping); const s = shim.sseClients.get(sess.userId); if (s) s.delete(res); });
      return;
    }
    // 大文件货运通道（2026-08-24 W1）：浏览器拿不到磁盘路径 → 原文件流式传上来落在
    //   本用户 temp/uploads/，返回服务器路径，前端再按 filePath 走与桌面版同一条解析链。
    //   流式写盘（不过内存），上限 200MB（与桌面版护栏一致），旧件 24 小时懒清扫。
    if (p === '/api/upload' && req.method === 'POST') {
      const upDir = path.join(ctx.userPaths(sess.userId).temp, 'uploads');
      fs.mkdirSync(upDir, { recursive: true });
      try { for (const f0 of fs.readdirSync(upDir)) { const fp0 = path.join(upDir, f0); if (Date.now() - fs.statSync(fp0).mtimeMs > 86400000) fs.unlinkSync(fp0); } } catch (_) { /* ignore */ }
      const rawName = decodeURIComponent(String(u.searchParams.get('name') || 'upload.bin'));
      const safe = rawName.replace(/[\\/:*?"<>|]/g, '_').slice(-120) || 'upload.bin';
      const dest = path.join(upDir, Date.now() + '-' + safe);
      const MAXB = 210 * 1024 * 1024;
      let got = 0; let aborted = false;
      const ws = fs.createWriteStream(dest);
      req.on('data', (c) => {
        got += c.length;
        if (got > MAXB && !aborted) {
          aborted = true; ws.destroy();
          try { fs.unlinkSync(dest); } catch (_) { /* ignore */ }
          json(res, 413, { error: '超过 200MB——这不像课程文档，请确认没选错文件（如视频）' });
          req.destroy();
        }
      });
      req.pipe(ws);
      ws.on('finish', () => { if (!aborted) json(res, 200, { path: dest, size: got, name: safe }); });
      ws.on('error', (e) => { if (!aborted) json(res, 500, { error: '写入失败：' + e.message }); });
      return;
    }
    if (p.startsWith('/api/ipc/') && req.method === 'POST') {
      const channel = decodeURIComponent(p.slice('/api/ipc/'.length));
      access.record({ kind: 'active', tenant: sess.userId, code: sess.code || '', ip: access.clientIp(req), ua: req.headers['user-agent'] });
      const fn = shim.handlers.get(channel);
      if (!fn) { json(res, 404, { __error: `未知通道 ${channel}` }); return; }
      let args = [];
      try { const b = (await readBody(req)).toString('utf8'); args = b ? (JSON.parse(b).args || []) : []; } catch (e) { json(res, 400, { __error: 'bad json' }); return; }
      // 批 2：长任务通道 → 登记一张单立即回单号。同键在排队/在跑 → 回同一张（老师点两次不烧两次）。?inline=1 强制内联（调试用）。
      let galleryRoute;
      try { galleryRoute = require('./gallery-dispatch').galleryDispatch(channel,args); }
      catch (err) { json(res,400,{__error:err.message}); return; }
      if (galleryRoute) args=[galleryRoute.payload];
      const paidGallery = galleryRoute?.inline === false;
      const resumableClassification = ['v2:draftMaterialClassification', 'v2:draftMaterialUnderstanding'].includes(channel);
      const resumableImprovement = channel === 'v2:runMaterialImprovementLesson';
      const resumableIntakeAudit = channel === 'v2:runMaterialIntakeAudit';
      const conversationOcr = channel === 'v2:readImageOcr' && args[0]?.mode === 'conversation';
      const wantsWorker = JOBS_ENABLED && !conversationOcr && !galleryRoute?.inline && JOB_CHANNELS.has(channel) &&
        (paidGallery || resumableClassification || resumableImprovement || resumableIntakeAudit || u.searchParams.get('inline') !== '1');
      const workerReady = wantsWorker && await workerAlive();
      if ((resumableClassification || resumableImprovement || resumableIntakeAudit) && !workerReady) {
        json(res,503,{__error:'备课助手暂不可用，请稍后重试；本次未调用模型。'}); return;
      }
      if (wantsWorker && !workerReady && paidGallery) {
        json(res,503,{__error:'配图 Worker 暂不可用，本次未提交生成；仍可查看和保存本页。'}); return;
      }
      if (workerReady) {
        let payload0 = args && args.length ? args[0] : {};
        if (resumableClassification) {
          const preflight = await ctx.runAs(userCtx, () => fn({}, { ...payload0, expectedScheduleFingerprint: undefined, preflightOnly: true }));
          if (!preflight?.success) { json(res,200,{__result:preflight}); return; }
          payload0 = { ...payload0, preflightOnly: false, expectedScheduleFingerprint: preflight.data.scheduleFingerprint };
        }
        if (resumableImprovement) {
          const preflight = await ctx.runAs(userCtx, () => fn({}, { ...payload0, preflightOnly: true }));
          if (!preflight?.success) { json(res,200,{__result:preflight}); return; }
          payload0 = { ...payload0, preflightOnly: false };
        }
        if (resumableIntakeAudit) {
          const preflight = await ctx.runAs(userCtx, () => fn({}, { ...payload0, preflightOnly: true }));
          if (!preflight?.success || !preflight.data?.goal || !preflight.data?.modelReady || preflight.data?.status === 'needs-readable-source' || (preflight.data?.report && preflight.data.report.state !== 'paused' && payload0.retry !== true)) { json(res,200,{__result:preflight}); return; }
          payload0 = { ...payload0, preflightOnly: false };
        }
        // 2026-09-11：学校额度不够 → 当场告诉老师，不登记一张注定失败的单（执行时计量层还会再拦一次）
        try { const why = await credit.precheck(channel, payload0, userCtx.userId); if (why) { json(res, 200, { __error: why, __code: 'QUOTA_EXCEEDED' }); return; } }
        catch (e) { console.warn('[credit] 预检失败（放行，执行时再拦）：' + e.message); }
        try {
          const singleAttempt = ['v2:microPlannerChat','v2:stageUnitReview','v2:draftMaterialClassification','v2:draftMaterialUnderstanding','v2:runMaterialImprovementLesson','v2:runMaterialIntakeAudit'].includes(channel) || (channel==='v2:pptStoryboardPrompts' && (payload0.courseTeachingPlan===true || payload0.courseLessonMachineReview===true || ['generate','proposeEdit','generateEdit'].includes(payload0.courseGalleryAction)));
          const { job, reused } = await jobStore.enqueue({ tenant: userCtx.userId, channel, payload: payload0, idempotencyKey: jobStore.idempotencyKeyFor(channel, payload0), scope: jobStore.scopeFor(payload0), ...(singleAttempt ? { maxAttempts: 1 } : {}), ...((resumableClassification || resumableImprovement) ? { reuseCompleted: true } : {}) });
          json(res, 200, { __job: { id: job.id, status: job.status, channel, reused, createdAt: job.createdAt } });
        } catch (e) { json(res, 200, { __error: '登记任务失败：' + String(e && e.message || e) }); }
        return;
      }
      // ── F86（2026-08-29 老师批量微课 4 节全报 Failed to fetch）────────────────────
      //   根因不在两端：失败时段 Caddy 日志零错误；Node 若掐断 Caddy 必记 upstream 错误，
      //   也没有。而 26 次调用服务端全部 ok=true、产物全部落库，前端却全部失败。
      //   分界线在耗时——课后作业 63~69s 全活，微课 99~131s 全死。请求发出后服务器要
      //   沉默 100 秒才吐第一个字节，这段静默期被路径上的 NAT/防火墙（常见空闲超时
      //   60~120s）当成死连接清理了。老师每看到一次"失败"就重试，后端每次真跑真扣费，
      //   堆出 22 份重复产物——这也是 2026-08-28「测试第2节课 Failed to fetch」的同一根因，
      //   当时只改了错误文案（F81b）没挖到根上。
      //
      //   解法：慢请求先把响应头发出去，之后每 15 秒写一个空格，连接就不再静默。
      //   ① 为什么空格安全：JSON 允许任意前导空白，JSON.parse('   {...}') 合法，
      //      前端 r.json() 零改动即可解析——不必改协议、不必前端配合。
      //   ② 为什么延迟 20 秒才启动：20 秒内完成的请求走原路径，状态码语义
      //      （401 跳登录等）完全不变，只有真正的慢请求才进入心跳模式。
      //   ③ 为什么不设 Content-Length：Caddy 对 ContentLength == -1 的响应判定为
      //      streaming 并立即 flush，心跳才能实时穿过反代到达浏览器。设了就会被缓冲。
      let hbTimer = null;
      let hbStarted = false;
      const hbStop = () => { if (hbTimer) { clearInterval(hbTimer); hbTimer = null; } };
      const hbKick = setTimeout(() => {
        if (res.writableEnded || res.headersSent) return;
        hbStarted = true;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
        try { res.write(' '); } catch (_) { return; }
        hbTimer = setInterval(() => {
          if (res.writableEnded) { hbStop(); return; }
          try { res.write(' '); } catch (_) { hbStop(); }
        }, 15000);
      }, 20000);
      const finish = (obj) => {
        clearTimeout(hbKick); hbStop();
        if (res.writableEnded) return;
        if (hbStarted) { try { res.end(JSON.stringify(obj)); } catch (_) { /* 客户端已走 */ } return; }
        json(res, 200, obj);
      };
      res.on('close', () => { clearTimeout(hbKick); hbStop(); });
      try {
        const a0 = args && args.length ? args[0] : null;
        const scopeNb = typeof a0 === 'number' ? a0 : ((a0 && typeof a0 === 'object' && Number(a0.notebookId)) || null);
        const scopeLn = (a0 && typeof a0 === 'object' && a0.lessonNumber != null) ? a0.lessonNumber : null;
        const tIpc0 = Date.now();
        const result = await ctx.runAs(userCtx, () => {
          ctx.setScope({ channel, notebookId: scopeNb, lessonNumber: scopeLn });
          return fn({ sender: { send(ch, payload) { shim.pushEvent(userCtx.userId, ch, payload); } } }, ...args);
        });
        const out = { __result: result === undefined ? null : result };
        // 2026-09-08 老师「刷新 15 秒」：线上没有任何按请求的计时，只能靠猜。> 1 s 的 IPC 一律记日志（通道 / 耗时 / 出站 KB / 池状态）
        const ipcMs = Date.now() - tIpc0;
        if (ipcMs > 1000) { let kb = 0; try { kb = Math.round(JSON.stringify(out).length / 1024); } catch (_) { /* ignore */ } console.log(`[ipc-slow] ${channel} ${ipcMs}ms 出站≈${kb}KB nb=${scopeNb || '-'}${(() => { try { const s = require('../main/database/pg/client').poolStats(); return s ? ` 池 total=${s.total} idle=${s.idle} waiting=${s.waiting}` : ''; } catch (_) { return ''; } })()}`); }
        // 2026-08-26 F28：HTML 互动版是「在线打开」型交付（/files inline + 课程库/zip 都有档），
        //   自动推下载=老师以为“还是要下载才能看”——排除出自动下载；Word/PDF/MD 仍自动下。
        const NO_AUTO_DL = channel === 'v2:reportExportHtml';
        if (!NO_AUTO_DL && DOWNLOAD_CHANNEL.test(channel)) { const files = collectDownloadable(result, ctx.userPaths(userCtx.userId).root); if (files.length) out.__downloads = files.map((fp) => ({ path: fp, name: path.basename(fp), url: `${BASE}/files?p=${encodeURIComponent(fp)}&dl=1` })); }
        finish(out);
      } catch (e) {
        finish({ __error: String(e && e.message || e), __code: e && e.code || '' });
      }
      return;
    }
    // 2026-08-26 F28：在线可编辑报告页——「HTML 互动版」在线打开的是它（可看+可填+
    //   可存+可打印），不再是只读静态文件。动态渲染 editable 版 + 注入独立页保存脚本：
    //   editable 版 blur 时 parent.postMessage（独立页 parent===window，消息发回自身），
    //   注入脚本收集这些编辑 → 浮动「保存」按钮 → POST v2:reportApplyEdits 落库。
    if (p === '/report-live') {
      const nbId = Number(u.searchParams.get('notebookId'));
      if (!Number.isFinite(nbId) || nbId <= 0) { json(res, 400, { __error: 'notebookId 无效' }); return; }
      const rlHandler = shim.handlers.get('v2:reportPreviewHtml');
      if (!rlHandler) { json(res, 501, { __error: '报告预览通道未注册' }); return; }
      // F89：这里是 Web 运行时，图片必须走 /files 端点——local-img:// 是桌面协议，浏览器不认
      const rl = await ctx.runAs(userCtx, () => rlHandler({}, {
        notebookId: nbId, editable: true, mediaMode: 'http', filesBase: BASE + '/files',
      }));
      if (!rl || !rl.success) { send(res, 200, '<!doctype html><meta charset="utf-8"><p style="font:15px system-ui;margin:40px">报告还没生成：' + String((rl && rl.error) || '') + '——回驭课「教学实施报告」阶段点「生成报告」。</p>', { 'Content-Type': 'text/html; charset=utf-8' }); return; }
      const inject = '<script>(function(){' +
        'if (window.parent !== window) return;' +
        'var NB=' + nbId + ', BASE=' + JSON.stringify(BASE) + ', ref=' + JSON.stringify({artifactId:rl.data.artifactId,expectedRevision:rl.data.version}) + ', edits={}, saved=true;' +
        'window.addEventListener("message",function(ev){if(ev.source!==window||ev.origin!==location.origin)return;var m=ev&&ev.data;if(!m||m.type!=="yk-report-edit"||!m.field)return;edits[m.field]={kind:m.kind==="list"?"list":"text",value:m.value};saved=false;bar();});' +
        'var b=document.createElement("button");b.textContent="\ud83d\udcbe \u4fdd\u5b58\u586b\u5199\u5230\u8bfe\u7a0b\u5e93";' +
        'b.style.cssText="position:fixed;left:16px;bottom:16px;z-index:999;padding:10px 18px;border:0;border-radius:999px;background:#0EA5E9;color:#fff;font:600 14px system-ui;cursor:pointer;box-shadow:0 6px 20px rgba(2,6,23,.3);display:none";' +
        'function bar(){b.style.display=Object.keys(edits).length?"block":"none";}' +
        'b.onclick=function(){var sent=Object.assign({},edits);b.disabled=true;b.textContent="\u4fdd\u5b58\u4e2d\u2026";' +
        'fetch(BASE+"/api/ipc/v2%3AreportApplyEdits",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({args:[{notebookId:NB,edits:sent,artifactId:ref.artifactId,expectedRevision:ref.expectedRevision}]})})' +
        '.then(function(r){return r.json();}).then(function(j){var ok=j&&j.__result&&j.__result.success&&j.__result.data&&j.__result.data.verified;' +
        'b.disabled=false;if(ok){ref.expectedRevision=j.__result.data.version;Object.keys(sent).forEach(function(k){if(edits[k]===sent[k])delete edits[k];});saved=!Object.keys(edits).length;if(!saved){b.textContent="仍有新修改，继续保存";bar();return;}b.textContent="\u2705 \u5df2\u4fdd\u5b58";setTimeout(function(){b.textContent="\ud83d\udcbe \u4fdd\u5b58\u586b\u5199\u5230\u8bfe\u7a0b\u5e93";bar();},1600);}' +
        'else{b.textContent="\u274c \u4fdd\u5b58\u5931\u8d25\uff0c\u91cd\u8bd5";alert("\u4fdd\u5b58\u5931\u8d25\uff1a"+((j&&j.__result&&j.__result.error)||(j&&j.__error)||"\u672a\u77e5"));}})' +
        '.catch(function(e){b.disabled=false;b.textContent="\u274c \u4fdd\u5b58\u5931\u8d25\uff0c\u91cd\u8bd5";alert("\u7f51\u7edc\u9519\u8bef\uff1a"+e.message);});};' +
        'window.addEventListener("beforeunload",function(ev){if(!saved){ev.preventDefault();ev.returnValue="";}});' +
        'function mount(){if(document.body)document.body.appendChild(b);else setTimeout(mount,200);}mount();' +
        '})();</script>';
      // F90（2026-08-29 老师两次说"图片不显示、课节不全"，而服务端产出已是好的）：
      //   /report-live 此前一个缓存头都没有 → 浏览器自行启发式缓存，老师刷新拿到的是旧副本。
      //   这页是**每次现算**的（报告内容会改、配图会重生成、汇编逻辑会升级），
      //   任何缓存都会让老师看到过期内容并误判成"保存没生效/修复没生效"。一律 no-store。
      send(res, 200, String(rl.data.html || '').replace('</body>', inject + '</body>'), {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
      });
      return;
    }
    // 2026-08-26 F27（台账 F6 兑现）：目录整包 zip 下载——老师"全部生成完成后在哪下载
    //   批量文件"的答案。rel 相对用户根目录，inside 校验保证多租户隔离；archiver（既有
    //   依赖）流式打包直出，不落临时文件。
    // 2026-08-26 F29：下载前体量预告——目录遍历求文件数与总字节，前端 confirm 告知
    // 2026-10-04 老师：课程库「交付包」zip = 设计 / 课件 / 讲稿 / 测验 / 作业 / 微课提示词 + 当前课件正在用的配图（唯一清单 export-pack.packEntries）
    if (p === '/api/export/first-lesson' && req.method === 'GET') {
      const notebookId = Number(u.searchParams.get('nb'));
      if (!Number.isSafeInteger(notebookId) || notebookId < 1) {
        json(res, 400, { __error: '课程编号无效。' }); return;
      }
      try {
        const archive = require('archiver')('zip', { store: true });
        const pack = await ctx.runAs(userCtx, () =>
          require('../main/services/first-lesson-export.service').render(shim.dbFor(sess.userId), notebookId));
        if (res.destroyed) { await pack.cleanup(); return; }
        res.once('close', () => { void pack.cleanup().catch(error => console.warn('[first-lesson-export] cleanup:', error.code)); });
        archive.on('error', error => res.destroy(error));
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('第一节配套材料.zip')}` });
        archive.pipe(res);
        for (const file of pack.files) archive.file(file.path, { name: file.name });
        await archive.finalize();
      } catch (error) {
        if (res.headersSent) res.destroy(error);
        else json(res, 409, { __error: '第一节暂时无法下载。' + error.message });
      }
      return;
    }
    if (p === '/api/export/pack-info' || p === '/api/export/pack') {
      const relq = String(u.searchParams.get('rel') || '').replace(/\\/g, '/');
      const nbId = Number(u.searchParams.get('nb')) || 0;
      const uroot = ctx.userPaths(sess.userId).root;
      const courseDir = path.join(uroot, relq);
      if (!relq || !nbId || !inside(uroot, courseDir)) { json(res, 403, { __error: 'forbidden' }); return; }
      let pages = [];
      try {
        const fn = shim.handlers.get('v2:getPptStageData');
        const r = fn ? await ctx.runAs(userCtx, () => fn({ sender: { send() {} } }, nbId)) : null;
        const d = (r && r.data) || {};
        pages = (d.pptData && d.pptData.pptPages) || d.pptPages || [];
      } catch (e) { console.warn('[export/pack] 读课件配图失败（只打环节成品）：' + e.message); }
      const pk = require('./export-pack').packEntries({ uroot, courseDir, pages, inside });
      if (p === '/api/export/pack-info') { json(res, 200, { files: pk.files, bytes: pk.bytes, dirs: pk.dirs.map((x) => x.name), images: pk.images.length, missingImages: pk.missingImages }); return; }
      if (!pk.files) { json(res, 404, { __error: '课程库里还没有可打包的成品——先在各环节点「确认」或批量复核「全部导出」' }); return; }
      const zname = (String(u.searchParams.get('name') || '交付包').replace(/[\\/:*?"<>|]/g, '_') || '交付包') + '.zip';
      let archiver;
      try { archiver = require('archiver'); } catch (e) { json(res, 501, { __error: 'zip 组件不可用：' + e.message }); return; }
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(zname)}` });
      const arch = archiver('zip', { zlib: { level: 0 }, store: true });   // 同 F29：png/docx 本身已压缩，store 让速度回到带宽上限
      arch.on('error', (e) => { console.warn('[export/pack] ' + e.message); try { res.destroy(); } catch (_) { /* ignore */ } });
      arch.pipe(res);
      pk.stageFiles.forEach((x) => arch.file(x.abs, { name: x.name }));   // 2026-10-04 每节只取最新版
      pk.images.forEach((x) => arch.file(x.abs, { name: x.name }));
      arch.finalize();
      return;
    }
    if (p === '/api/export/zip-info') {
      const relq = String(u.searchParams.get('rel') || '').replace(/\\/g, '/');
      const uroot = ctx.userPaths(sess.userId).root;
      const abs = path.join(uroot, relq);
      if (!relq || !inside(uroot, abs)) { json(res, 403, { __error: 'forbidden' }); return; }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) { json(res, 404, { __error: '目录不存在' }); return; }
      // 2026-10-04 老师「只下载最新的覆盖文件」：与下载同一份清单（环节目录里每节只取最新版，export-pack.stageZipEntries）
      let entries;
      try { entries = require('./export-pack').stageZipEntries(abs); } catch (e) { json(res, 500, { __error: e.message }); return; }
      json(res, 200, { files: entries.length, bytes: entries.reduce((s, f) => s + (f.size || 0), 0) });
      return;
    }
    if (p === '/api/export/zip') {
      const relq = String(u.searchParams.get('rel') || '').replace(/\\/g, '/');
      const uroot = ctx.userPaths(sess.userId).root;
      const abs = path.join(uroot, relq);
      if (!relq || !inside(uroot, abs)) { json(res, 403, { __error: 'forbidden' }); return; }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) { json(res, 404, { __error: '目录不存在——先在各环节点「全部导出」把成品写入课程库' }); return; }
      const zname = (String(u.searchParams.get('name') || path.basename(abs)).replace(/[\\/:*?"<>|]/g, '_') || 'export') + '.zip';
      let archiver;
      try { archiver = require('archiver'); } catch (e) { json(res, 501, { __error: 'zip 组件不可用：' + e.message }); return; }
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(zname)}` });
      // F29：store 不压缩——课程库大头是 png/docx（自身已压缩），zlib 再压收益 <5%
      //   但 CPU 成流式瓶颈（2C 服务器实测 34KB/s）；store 让速度回到带宽上限
      const arch = archiver('zip', { zlib: { level: 0 }, store: true });
      arch.on('error', (e) => { console.warn('[export/zip] ' + e.message); try { res.destroy(); } catch (_) { /* ignore */ } });
      arch.pipe(res);
      require('./export-pack').stageZipEntries(abs).forEach((f) => arch.file(f.abs, { name: f.name }));   // 2026-10-04 环节目录每节只取最新版，历史文件不打
      arch.finalize();
      return;
    }
    if (p === '/files') {
      const fp = String(u.searchParams.get('p') || '');
      const up = ctx.userPaths(sess.userId);
      if (!fp || !inside(up.root, fp)) { json(res, 403, { __error: 'forbidden' }); return; }
      const download = u.searchParams.get('dl') === '1';
      if (download && req.method === 'GET') {
        res.once('finish', () => {
          if (res.statusCode !== 200 || !res.writableFinished) return;
          require('../main/services/teacher-retention-inventory.service')
            .recordArchiveDownload(sess.userId, path.resolve(fp))
            .catch(error => console.warn('[archive-download] receipt failed', error.code || 'UNKNOWN'));
        });
      }
      if (!serveStatic(res, fp, { download })) json(res, 404, { __error: 'not found' });
      return;
    }
    json(res, 404, { __error: 'no route' }); return;
  }

  // 静态前端（未登录访问首页 → 登录页）
  if (p === '/morning' || p.startsWith('/morning/')) {
    json(res, 410, { __error: '旧晨报入口已撤下。' }); return;
  }
  if (p === '/' || p === '/index.html') {
    if (!sess) { res.writeHead(302, { Location: BASE + '/login.html' }); res.end(); return; }
    if (!serveStatic(res, path.join(WEB_DIST, 'index.html'))) send(res, 503, 'Web 前端尚未构建：npm run build:web', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }
  const file = path.join(WEB_DIST, p.replace(/^\//, ''));
  if (inside(WEB_DIST, file) && serveStatic(res, file)) return;
  json(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => { handle(req, res).catch((e) => { try { json(res, 500, { __error: String(e && e.message || e) }); } catch (_) { /* ignore */ } }); });
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[yuke-web] listening http://127.0.0.1:${server.address().port}${BASE}  handlers=${shim.handlers.size}  data=${ctx.DATA_ROOT}  dist=${WEB_DIST}`);
  autoImportFeedbackJsonl();
});
// 2026-09-30 部署准备：旧反馈台账 JSONL（代码目录 .claude/autopilot/）→ teacher_feedback，启动后自动导一次（免 ssh 跑脚本）。
//   只在 API 进程跑（Worker 不跑，免两进程抢）；只在服务器账本（YUKE_PG_URL）下跑；幂等（JSONL 指纹没变直接跳过 + 逐条按内容去重）；
//   失败只告警、不阻断启动。YUKE_FEEDBACK_AUTOIMPORT=0 可关。手动入口：scripts/deploy/import-feedback-jsonl.js / POST /api/admin/feedback-import。
function autoImportFeedbackJsonl() {
  if (!process.env.YUKE_PG_URL || process.env.YUKE_FEEDBACK_AUTOIMPORT === '0') return;
  const run = () => {
    try {
      require(path.join(ROOT, 'scripts/deploy/import-feedback-jsonl.js')).autoImport({ dataRoot: ctx.DATA_ROOT, who: 'boot' })
        .then((r) => { if (r && r.ok === false) console.warn('[feedback-import] ⚠ 启动自动导入失败（不影响服务）：' + r.error); })
        .catch((e) => console.warn('[feedback-import] ⚠ 启动自动导入失败（不影响服务）：' + (e && e.message || e)));
    } catch (e) { console.warn('[feedback-import] ⚠ 启动自动导入失败（不影响服务）：' + (e && e.message || e)); }
  };
  setTimeout(run, Math.max(0, Number(process.env.YUKE_FEEDBACK_AUTOIMPORT_DELAY_MS) || 3000)).unref();
}
module.exports = { server };
