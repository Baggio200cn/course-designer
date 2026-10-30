'use strict';
/**
 * context.js — Web 版每请求上下文（Phase-11 W0，2026-08-23）
 *   - AsyncLocalStorage 携带当前用户（邀请码 → userId）
 *   - 每用户数据目录 data/users/<id>/{userData, documents, downloads}
 *   - 邀请码：data/invites.json  { code: { name, quotaCNY, createdAt, disabled } }
 *   - 用量：data/users/<id>/usage.jsonl（每次 AI 调用一行）+ used.json 汇总
 *   - 老师拍板（2026-08-23）：邀请码 + 阈值 100 元，超出让客户自己付费（填自己的 key）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();
/**
 * DATA_ROOT — 全部用户数据（课程库 / JSON 库 / 下载 / 邀请码 / 用量台账）的根。
 *
 * 2026-08-23 部署前修：原来不设环境变量就默认写 `项目目录/data`，服务器上会出事——
 *   老师的数据长在代码目录里，`git pull` 更新代码时和数据打架，备份也容易漏。
 *   现在保留该默认值只为本地开发方便，但 server.js 启动时**必须显式指定**，
 *   否则拒绝启动（宁可起不来，也不要悄悄把数据写进代码目录）。
 */
const DATA_ROOT_EXPLICIT = !!process.env.YUKE_DATA_ROOT;
const DATA_ROOT = process.env.YUKE_DATA_ROOT || path.join(process.cwd(), 'data');
const SESSION_SECRET = process.env.YUKE_SESSION_SECRET || 'yuke-dev-secret-change-me';
const DEFAULT_QUOTA_CNY = Number(process.env.YUKE_DEFAULT_QUOTA_CNY || 100);

function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); return p; }
function userRoot(userId) { return ensureDir(path.join(DATA_ROOT, 'users', String(userId))); }
function userPaths(userId) {
  const root = userRoot(userId);
  return {
    root,
    userData: ensureDir(path.join(root, 'userData')),
    documents: ensureDir(path.join(root, 'documents')),
    downloads: ensureDir(path.join(root, 'downloads')),
    temp: ensureDir(path.join(root, 'temp')),
  };
}
/** 系统级（启动期/夜跑）目录——没有用户上下文时用 */
function systemPaths() { return userPaths('_system'); }

function current() { return als.getStore() || null; }
function currentUserId() { const s = current(); return s && s.userId ? s.userId : null; }
function runAs(ctx, fn) { return als.run(ctx, fn); }
// 用量归因 scope（P1，2026-08-24）：IPC 路由在请求开始时写入 {channel, notebookId, lessonNumber}，
// 记账钩子读它——每笔 AI 花费从此知道"是哪门课哪个环节花的"。
function setScope(obj) { const st = als.getStore(); if (st) st.scope = obj; }
function currentScope() { const st = als.getStore(); return (st && st.scope) || null; }
/** 在现有归因上补字段（计量层认出节次后补 lessonNumber，让这次调用里的配图记到这一节） */
function patchScope(obj) { const st = als.getStore(); if (st) st.scope = { ...(st.scope || {}), ...obj }; }
function pathsForCurrent() { const u = currentUserId(); return u ? userPaths(u) : systemPaths(); }

// ── 邀请码 ───────────────────────────────────────────────────────────────
const INVITES = path.join(DATA_ROOT, 'invites.json');
function loadInvites() { try { return JSON.parse(fs.readFileSync(INVITES, 'utf8')); } catch (_) { return {}; } }
function saveInvites(obj) { ensureDir(DATA_ROOT); fs.writeFileSync(INVITES, JSON.stringify(obj, null, 2), 'utf8'); }
/**
 * 批 5（2026-09-07 · 账号）：邀请码 = 额度凭证；账号 = 数据归属（租户 id）。
 *   老码：accountId 缺省 → 账号就是码本身（存量数据一字不动）。
 *   新码可挂到已有账号（accountId = 那个账号的 id）：登录后落到同一租户，看到同一批课，额度累加。
 *   这就是"同一老师换码不丢课"的最小实现；真正的用户名/密码账号留给下一阶段。
 */
function accountIdOf(code, inv) {
  const v = inv || loadInvites()[String(code || '').trim()];
  const base = v && v.accountId ? String(v.accountId) : String(code || '');
  return userIdForInvite(base);
}
function createInvite({ name = '', quotaCNY = DEFAULT_QUOTA_CNY, code = null, accountId = null, schoolId = null, role = null } = {}) {
  const quota = Number(quotaCNY);
  if (quotaCNY === null || quotaCNY === '' || !Number.isFinite(quota) || quota < 0) throw new Error('额度必须为非负有限数字，0表示尚未充值');
  const all = loadInvites();
  const c = code || ('YK-' + crypto.randomBytes(3).toString('hex').toUpperCase());
  let acct = null;
  if (accountId) {
    const target = String(accountId).trim();
    const known = Object.keys(all).some((k) => k === target || (all[k] && all[k].accountId === target));
    if (!known) throw new Error(`账号 ${target} 不存在（它应是某个已有邀请码，或已有码挂着的账号 id）`);
    acct = target;
  }
  // 2026-09-11 商用计量：schoolId = 这个码扣哪所学校的额度池（credit.js）；role = teacher | school_admin
  all[c] = { name, quotaCNY: quota, createdAt: new Date().toISOString(), disabled: false, ...(acct ? { accountId: acct } : {}), ...(schoolId ? { schoolId: String(schoolId), role: role || 'teacher' } : {}) };
  saveInvites(all);
  return { code: c, ...all[c], userId: accountIdOf(c, all[c]) };
}
/** 某账号名下所有可用的码（额度累加、管理面展示） */
function invitesOfAccount(userId) {
  const all = loadInvites();
  return Object.keys(all).filter((k) => all[k] && !all[k].disabled && accountIdOf(k, all[k]) === userId).map((k) => ({ code: k, ...all[k] }));
}
function findInvite(code) { const all = loadInvites(); const v = all[String(code || '').trim()]; return v && !v.disabled ? { code: String(code).trim(), ...v } : null; }
/** 用户 id = 邀请码（一码一户，简单直观；将来换账号体系时这里改映射） */
function userIdForInvite(code) { return String(code).replace(/[^A-Za-z0-9_-]/g, '_'); }

// ── 会话签名（无新依赖：HMAC cookie）──────────────────────────────────────
function sign(payload) { const body = Buffer.from(JSON.stringify(payload)).toString('base64url'); const mac = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url'); return body + '.' + mac; }
function verify(token) { try { const [body, mac] = String(token || '').split('.'); const exp = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url'); if (exp !== mac) return null; return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch (_) { return null; } }

// ── 用量与配额 ─────────────────────────────────────────────────────────────
// 价格表（估算，元/千 token；可用 data/pricing.json 覆盖）。老师拍板阈值 100 元。
const PRICING = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA_ROOT, 'pricing.json'), 'utf8')); } catch (_) { return { text_in_per_1k: 0.0008, text_out_per_1k: 0.002, image_per_call: 0.25, default_per_call: 0.01 }; } })();
function usageFiles(userId) { const r = userRoot(userId); return { log: path.join(r, 'usage.jsonl'), sum: path.join(r, 'used.json') }; }
function readUsed(userId) { try { return JSON.parse(fs.readFileSync(usageFiles(userId).sum, 'utf8')); } catch (_) { return { cny: 0, calls: 0, tokensIn: 0, tokensOut: 0, images: 0 }; } }
function recordUsage(userId, rec) {
  if (!userId) return;
  const f = usageFiles(userId);
  const cost = Number(rec.cny) || 0;
  fs.appendFileSync(f.log, JSON.stringify({ at: new Date().toISOString(), ...rec, cny: cost }) + '\n', 'utf8');
  const u = readUsed(userId);
  u.cny = Math.round((u.cny + cost) * 10000) / 10000; u.calls += 1; u.tokensIn += Number(rec.tokensIn) || 0; u.tokensOut += Number(rec.tokensOut) || 0; if (rec.kind === 'image') u.images += 1;
  fs.writeFileSync(f.sum, JSON.stringify(u), 'utf8');
  return u;
}
function estimateCost({ kind, tokensIn = 0, tokensOut = 0 }) {
  if (kind === 'image') return PRICING.image_per_call;
  if (kind === 'text') return (tokensIn / 1000) * PRICING.text_in_per_1k + (tokensOut / 1000) * PRICING.text_out_per_1k;
  return PRICING.default_per_call;
}
function quotaFor(userId) {
  // 批 5：账号名下所有可用码的额度之和（老师换码 = 加额度，不是另起炉灶）；没有任何码（系统上下文）→ 会话/默认
  const mine = invitesOfAccount(userId);
  if (mine.length) return mine.reduce((sum, v) => sum + (Number(v.quotaCNY) || 0), 0);
  const s = current(); const q = s?.quotaCNY ?? DEFAULT_QUOTA_CNY; return Number.isFinite(Number(q)) ? Number(q) : DEFAULT_QUOTA_CNY;
}
function quotaStatus(userId) { const used = readUsed(userId); const quota = quotaFor(userId); return { used: used.cny, quota, remaining: Math.max(0, quota - used.cny), exceeded: used.cny >= quota, calls: used.calls }; }

module.exports = { INVITES_FILE: INVITES, patchScope, accountIdOf, invitesOfAccount, als, DATA_ROOT, DATA_ROOT_EXPLICIT, setScope, currentScope, DEFAULT_QUOTA_CNY, PRICING, ensureDir, userRoot, userPaths, systemPaths, current, currentUserId, runAs, pathsForCurrent, loadInvites, saveInvites, createInvite, findInvite, userIdForInvite, sign, verify, recordUsage, readUsed, estimateCost, quotaStatus };
