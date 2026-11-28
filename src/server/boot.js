'use strict';
/**
 * boot.js — Web 运行时的共同启动段（批 2 · 2026-09-07 从 server.js 原样抽出）
 *
 * API 进程（server.js）和 Worker 进程（worker.js）都要：装 electron 替身 → 挂用量/配额/文件闸/归因四个全局钩子 →
 * 加载 src/main/index.js（同步建账本 → 迁移 → 服务 → 隐藏广播窗口 → 注册全部 handler，实测计数见生成的 .claude/ipc-map.md）。
 * 两边共用这一份，Worker 调的就是 API 调的同一批函数。
 */
const fs = require('fs');
const path = require('path');
const shim = require('./electron-shim');
const ctx = require('./context');

const ROOT = path.resolve(__dirname, '../..');
function inside(base, p) { const r = path.resolve(p); return r === path.resolve(base) || r.startsWith(path.resolve(base) + path.sep); }

/**
 * global.__yukeJobs 的实现（2026-09-29 抽成函数：门禁 verify-course-flow 直接用同一份，不另写替身）。
 *   tenant()：当前租户（课程会话 flow-store 按租户隔离要显式传）；runEvent 从 scope 带 flowId（课程会话段单）。
 */
function makeJobsApi() {
  const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
  const runEvents = require(path.join(ROOT, 'src/main/jobs/run-events.js'));
  const { currentJob } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
  const tenant = () => ctx.currentUserId() || '_system';
  return {
    enabled: true,
    tenant,
    enqueue: ({ channel, payload, idempotencyKey = null, scope = null, maxAttempts }) => store.enqueue({ tenant: tenant(), channel, payload, idempotencyKey, scope, maxAttempts }),
    get: (id) => store.get(id, tenant()),
    // 2026-09-27 P0-2 / P0-3：一条 SQL 取本课该通道最新一张（整行带 payload）；原来只扫最新 30 张且 payload 为空
    latest: ({ notebookId = null, channel = null, live = false, stage = null, lessonNumber = null } = {}) => store.latest({ tenant: tenant(), notebookId, channel, live, stage, lessonNumber }),
    // 2026-09-27 服务端托管化第三块：在单里跑的代码记一条运行事件（run_id 默认 = 当前单；批量运行单内同进程执行时由 scope.runId 指定）
    runEvent: ({ type, payload = null, lessonNumber = null, runId = null } = {}) => {
      const j = currentJob(); if (!j || !type) return Promise.resolve(false);
      const sc = ctx.currentScope() || {};
      return runEvents.append({ runId: runId || sc.runId || j.id, jobId: j.id, tenant: j.tenant, notebookId: sc.notebookId || null, lessonNumber, type, payload, flowId: sc.flowId || null })
        .then(() => true).catch((e) => { console.warn('[run-events] 记录失败（不影响生成）：' + e.message); return false; });
    },
    cancel: (id) => store.cancel(id, tenant()),
    current: currentJob,
  };
}

let installed = false;
/**
 * @param {{ adminCodes: Set<string> }} opts
 */
function install({ adminCodes } = {}) {
  if (installed) return;
  installed = true;
  const ADMIN_CODES = adminCodes instanceof Set ? adminCodes : new Set(String(process.env.YUKE_ADMIN_CODES || 'YK-BAGGIO').split(',').map((x) => x.trim()).filter(Boolean));
  // 批 3（2026-09-07）：任务台的两个进程级挂钩
  //   ① global.__yukeJobs：handler（如目标直达）在当前租户下登记/查/取消单；JSON 账本模式不存在 → handler 走进程内旧路。
  //   ② 事件汇入：跑在单里的代码（Worker 进程，或 API 进程内 Worker）发出的 webContents.send → job_events，由 API 转推给该租户浏览器。
  if (process.env.YUKE_PG_URL) {
    const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
    const { currentJob } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
    global.__yukeJobs = makeJobsApi();
    shim.setEventSink((userId, channel, payload) => {
      const j = currentJob();
      if (!j) return false;
      store.appendEvent(j.id, userId || j.tenant, channel, payload).catch(() => {});
      return true;
    });
  }
  shim.install();
  // 2026-09-11 商用计量：学校额度池 + 按节 Credit（src/server/credit.js）。开关 YUKE_CREDIT_METER=1，网页与 Worker 两个单元要一致。
  //   __yukeMeter 由 _invoke.wrapIpcMain 在每个生成通道外面调用（生成前占用、成功扣、失败放）。
  const credit = require('./credit');
  credit.setAdminCodes(ADMIN_CODES);
  //   2026-09-13：有 Postgres 就挂上计量层；是否真计量每次调用时看开关（env 或数据目录标记文件，管理面可在线开关、无需重启）
  if (credit.pgReady()) { global.__yukeMeter = credit.meter; console.log(credit.enabled() ? '[credit] 学校额度池计量已开启' : '[credit] 学校额度池计量待开启（开关关闭）'); }
  // AI 用量计费挂钩（ark-course-client 在每次调用后回调；无用户上下文时忽略）
  global.__yukeUsageHook = (rec) => {
    try {
      const u = ctx.currentUserId(); if (!u) return;
      // P1（2026-08-24）：①带上归因 scope（课程/环节/节次）②不再落明文 apiKey——
      //   usage.jsonl 在用户自己目录里可被本人下载，落全 key 等于把平台 key 白送并绕开配额。
      const { apiKey, ...rest } = rec;
      const sc = ctx.currentScope() || {};
      ctx.recordUsage(u, { ...rest, key4: apiKey ? String(apiKey).slice(-4) : '', ...sc, cny: ctx.estimateCost(rec) });
      // 学校账号的配图计数（每节超 60 张后每满 50 张扣 25 Credit）；异步落 Postgres，失败只记日志不影响生成
      const ownKey = apiKey && PLATFORM_KEYS.size && !PLATFORM_KEYS.has(apiKey);
      if (rec.kind === 'image' && !ownKey && credit.enabled()) credit.imageAfter(u, sc).catch((e) => console.warn('[credit] 配图计数失败：' + e.message));
    } catch (_) { /* ignore */ }
  };
  // 配额闸：平台 key 且超额 → 拒绝（客户自填 key 不受限）
  // 平台 key（试用额度只对平台 key 计；客户自填 key 不受限）：env YUKE_PLATFORM_KEY 或 db-simple 内置默认 key
  const PLATFORM_KEYS = new Set([process.env.YUKE_PLATFORM_KEY, (() => { try { const m = fs.readFileSync(path.join(ROOT, 'src/main/database/db-simple.js'), 'utf8').match(/const apiKey = '([0-9a-f-]{20,})'/); return m ? m[1] : ''; } catch (_) { return ''; } })()].filter(Boolean));
  // Web 文件读取闸（2026-08-24）：payloadBuffer 支持按磁盘路径读文件（原桌面版的大文件通道，Web 上传后仍按服务器路径走它）。
  //   Web 上若不设闸，任何登录用户可传 filePath=/opt/yuke/data/invites.json 越权读服务器任意文件。
  //   钩子未挂（纯 node 门禁脚本直接 require handler）时不设闸；系统上下文（启动期/夜跑本地调用）不拦。
  global.__yukeFileReadGuard = (p) => {
    const uid = ctx.currentUserId();
    if (!uid) return;
    if (!inside(ctx.userPaths(uid).root, p)) throw new Error('文件路径越权：Web 版只能读取本账号目录内的文件');
  };
  // trace 归因桥：让 src/main/api/trace.js 读到当前请求的 {channel, notebookId, lessonNumber}
  //   （未挂此全局的纯 node 脚本 → trace 的归因字段留空，其余照常记）
  global.__yukeScopeGetter = () => ctx.currentScope();
  global.__yukeSelectedProvider = async () => {
    const session = ctx.current();
    if (!session?.userId) return null;
    const checking = require('../main/api/verify-model-connection').verificationProvider();
    if (checking) return checking;
    return String(await require('./moma-policy').readPinnedKey(shim.dbFor(session.userId), 'ai_provider', session) || '').trim().toLowerCase();
  };
  // 2026-09-11 起为 async：学校额度池要查 Postgres。唯一调用方 request-utils.postJsonWithRetry 已 await（抛错语义不变）
  global.__yukeQuotaGate = async (info) => {
    const u = ctx.currentUserId(); if (!u) return;
    if (ADMIN_CODES.has(u)) return;   // 管理员不限额（2026-08-24 老师拍板）；用量仍照常记账供报表
    if (info && info.apiKey && PLATFORM_KEYS.size && !PLATFORM_KEYS.has(info.apiKey)) return;   // 客户自己的 key：不限
    // 2026-09-11：挂了学校的账号走学校额度池——环节额度由计量层在生成前占用，这里只管配图超额
    if (credit.enabled() && credit.schoolOfTenant(u)) {
      if (/images\/generations/.test(String((info && info.url) || ''))) await credit.imageGate(u, ctx.currentScope() || {});
      return;
    }
    const q = ctx.quotaStatus(u);
    if (q.exceeded) { const e = new Error(`试用额度已用完（已用 ¥${q.used.toFixed(2)} / ¥${q.quota}）。请在右上角「API 配置」填写您自己的火山方舟 API Key 继续使用。`); e.code = 'QUOTA_EXCEEDED'; throw e; }
  };
  // 一次性脱敏（2026-08-24）：早期 usage.jsonl 记录过完整 apiKey；把历史行替换为末 4 位。幂等。
  try {
    const usersDir = path.join(ctx.DATA_ROOT, 'users');
    for (const uid of (fs.existsSync(usersDir) ? fs.readdirSync(usersDir) : [])) {
      const uf = path.join(usersDir, uid, 'usage.jsonl');
      if (!fs.existsSync(uf)) continue;
      const txt = fs.readFileSync(uf, 'utf8');
      if (!/"apiKey":"[^"]{8,}"/.test(txt)) continue;
      fs.writeFileSync(uf, txt.replace(/"apiKey":"([^"]*)"/g, (m, k) => '"key4":"' + k.slice(-4) + '"'));
      console.log('[boot] usage.jsonl 已脱敏：' + uid);
    }
  } catch (e) { console.warn('[boot] usage 脱敏失败（不阻断）：', e.message); }

  ctx.runAs({ userId: null }, () => { require(path.join(ROOT, 'src/main/index.js')); });
}

module.exports = { install, makeJobsApi, ROOT };
