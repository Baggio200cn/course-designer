'use strict';
/**
 * flow-pilot.js — 课程会话试点白名单的唯一判定入口（2026-09-29 课程会话重构 B3；2026-09-30 部署准备：网页开关）
 *
 * 老师拍板⑧：FDE 课试点，B4 验收通过后新课才默认进课程会话。试点期间 notebook.flowMode='flow' 只对白名单租户开放。
 * 名单从哪来（照 2026-09-13 计量开关 credit-meter.on 的先例：env 优先 + 数据目录标记文件 + 平台管理员在线开关）：
 *   ① 环境变量 YUKE_FLOW_PILOT **设了（非空）就以它为准**：逗号分隔的租户（账号）列表；'*' = 全部租户。
 *   ② env 没设 → 读数据目录里的标记文件 flow-pilot.json：{"tenants":["YK-XXX", …]} 或 {"all":true}
 *      （平台管理员 GET/POST /api/admin/flow-pilot 读 / 写它；网页与 Worker 共用同一个数据目录 → 两个进程天然一致，免重启）。
 *      为什么要文件开关：服务器 ssh 常年不可用（F63 / 2026-09-13），改 systemd 单元的 env 必须登录服务器。
 *   ③ 两样都没有 = 谁都不开（生产默认安全）。标记文件坏了（不是合法 JSON）按"没有"算，并在 state 里如实回报。
 * 前端不硬编码白名单：v2:courseFlowGet 回 data.pilot（本函数的结论），入口按它显示；
 * v2:courseFlowOpen 在服务器端再判一次（白名单外回 FLOW_NOT_PILOT），不信前端。
 * 全局铁律 6：限定到部分租户的行为只许一个判定入口——别处禁止自己读 YUKE_FLOW_PILOT / flow-pilot.json（门禁静态断言）。
 */
const fs = require('fs');
const path = require('path');

const FLAG_NAME = 'flow-pilot.json';
const MAX_TENANTS = 200;
const MAX_TENANT_LEN = 80;

function dataRoot() {
  try { const ctx = require('../../server/context'); if (ctx && ctx.DATA_ROOT) return ctx.DATA_ROOT; } catch (_) { /* 非 Web 环境 */ }
  return process.env.YUKE_DATA_ROOT || null;
}
function flagPath() { const r = dataRoot(); return r ? path.join(r, FLAG_NAME) : null; }

function envRaw(env) { return String((env && env.YUKE_FLOW_PILOT) || '').trim(); }
function pilotList(env = process.env) {
  return envRaw(env).split(',').map((x) => x.trim()).filter(Boolean);
}

/** 租户列表规整：数组或逗号 / 顿号 / 换行分隔的字符串 → 去空、去重；单项 ≤80 字、≤200 项（超了报错，不静默截） */
function normTenants(v) {
  const arr = Array.isArray(v) ? v : (v == null || v === '' ? [] : String(v).split(/[,，、\n]/));
  const out = [];
  for (const x of arr) {
    const t = String(x == null ? '' : x).trim();
    if (!t) continue;
    if (t.length > MAX_TENANT_LEN) { const e = new Error(`租户 id 太长（${t.length} 字，上限 ${MAX_TENANT_LEN}）：${t.slice(0, 20)}…`); e.code = 'BAD_TENANT'; throw e; }
    if (!out.includes(t)) out.push(t);
  }
  if (out.length > MAX_TENANTS) { const e = new Error(`名单最多 ${MAX_TENANTS} 个租户（现在 ${out.length} 个）`); e.code = 'BAD_TENANT'; throw e; }
  return out;
}

// 标记文件读取：3 秒缓存（同 credit-meter）；另一个进程（Worker）写的变化最迟 3 秒可见
let flagCache = { at: 0, file: null, v: null };
function readFlag() {
  const fp = flagPath();
  if (!fp) return { exists: false, all: false, tenants: [], error: null };
  if (Date.now() - flagCache.at < 3000 && flagCache.file === fp && flagCache.v) return flagCache.v;
  let v;
  try {
    if (!fs.existsSync(fp)) v = { exists: false, all: false, tenants: [], error: null };
    else {
      const j = JSON.parse(fs.readFileSync(fp, 'utf8'));
      const o = j && typeof j === 'object' ? j : {};
      let tenants = [];
      try { tenants = normTenants(o.tenants); } catch (_) { tenants = []; }
      v = { exists: true, all: o.all === true, tenants, updatedAt: o.updatedAt || null, by: o.by || null, error: null };
    }
  } catch (e) { v = { exists: true, all: false, tenants: [], error: '标记文件不是合法 JSON：' + String(e && e.message || e).slice(0, 120) }; }
  flagCache = { at: Date.now(), file: fp, v };
  return v;
}

/**
 * 当前生效的名单来源。
 * @param {Object} env      默认 process.env（门禁可传假 env）
 * @param {Function} flagFn 默认读数据目录标记文件（门禁可传假标记）
 * @returns {{ source:'env'|'flag'|'none', all:boolean, tenants:string[] }}
 */
function effective(env = process.env, flagFn = readFlag) {
  if (envRaw(env)) { const list = pilotList(env); return { source: 'env', all: list.includes('*'), tenants: list.filter((x) => x !== '*') }; }
  const f = (typeof flagFn === 'function' ? flagFn() : null) || {};
  if (f.exists && !f.error && (f.all === true || (Array.isArray(f.tenants) && f.tenants.length))) return { source: 'flag', all: f.all === true, tenants: Array.isArray(f.tenants) ? f.tenants : [] };
  return { source: 'none', all: false, tenants: [] };
}

/** @returns {{ allowed:boolean, reason:string, source:'env'|'flag'|'none' }} */
function pilotOf(tenant, env = process.env, flagFn = readFlag) {
  const eff = effective(env, flagFn);
  if (eff.source === 'none') return { allowed: false, source: eff.source, reason: '课程会话还在试点，本服务器没开放（试点名单未设）' };
  if (eff.all) return { allowed: true, source: eff.source, reason: '试点：全部账号开放' };
  const t = String(tenant || '').trim();
  if (t && eff.tenants.includes(t)) return { allowed: true, source: eff.source, reason: '试点：本账号在白名单里' };
  return { allowed: false, source: eff.source, reason: '课程会话还在试点，本账号不在试点名单里' };
}

/** 管理面看状态（GET /api/admin/flow-pilot）：生效结论 + env 与标记文件各自的内容 */
function pilotState(env = process.env) {
  const f = readFlag();
  const eff = effective(env, () => f);
  return {
    source: eff.source, all: eff.all, tenants: eff.tenants,
    env: { set: Boolean(envRaw(env)), list: envRaw(env) ? pilotList(env) : [] },
    flag: { exists: f.exists, all: f.all, tenants: f.tenants, updatedAt: f.updatedAt || null, by: f.by || null, error: f.error || null },
    note: eff.source === 'env' ? '服务器环境变量已设，以环境变量为准；网页开关写的名单暂不生效（去掉环境变量后才生效）' : (eff.source === 'flag' ? '按网页开关（数据目录标记文件）的名单' : '试点未开放：谁都看不到课程会话入口'),
  };
}

/**
 * 管理面写开关（POST /api/admin/flow-pilot {tenants?:[], all?:bool}）：整份替换名单。
 *   all=true → 全部开放；tenants 非空 → 只开这些；两样都没有 → 关闭（删标记文件）。写法：先写临时文件再改名（另一个进程不会读到半截）。
 */
function setPilotFlag(body = {}, who = '') {
  const fp = flagPath();
  if (!fp) { const e = new Error('没有数据目录（YUKE_DATA_ROOT），写不了试点开关'); e.code = 'NO_DATA_ROOT'; throw e; }
  const b = body && typeof body === 'object' ? body : {};
  const all = b.all === true;
  const tenants = normTenants(b.tenants);
  if (!all && !tenants.length) { try { fs.unlinkSync(fp); } catch (_) { /* 本来就没有 */ } }
  else {
    const doc = { all, tenants, updatedAt: new Date().toISOString(), by: String(who || '') };
    const tmp = `${fp}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
    fs.renameSync(tmp, fp);
  }
  flagCache = { at: 0, file: null, v: null };
  return pilotState();
}

function _resetCache() { flagCache = { at: 0, file: null, v: null }; }

module.exports = { pilotOf, pilotList, pilotState, setPilotFlag, effective, readFlag, flagPath, normTenants, FLAG_NAME, _resetCache };
