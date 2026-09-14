'use strict';
/**
 * access-log.js — 账号访问记录（2026-09-14 · 管理员账号控制台一期）
 *
 * 记什么：每个账号（tenant）× 邀请码 × 客户端 IP × 日期 一行（UPSERT 累计 hits），种类
 *   login / login_failed / active（打 IPC 或开 SSE）。只记 IP 与 UA，不记请求内容。
 * 怎么取 IP：服务在 Caddy 后面，socket 来源恒为本机；**只有来源是回环地址才信 X-Forwarded-For，
 *   取最后一跳**（Caddy 追加的那一个），否则用 socket 地址——防止直连伪造。
 * 节流：active 同账号同 IP 10 分钟只写一次；login / login_failed 每次都记（撞码检测要计数）。
 * 存储：PG `access_events`（pglite 门禁同样走这里）；无 PG 时退化为 DATA/access-events.jsonl。
 * 保留：YUKE_ACCESS_RETENTION_DAYS（默认 90，老师 2026-09-14 拍板），每小时清一次。
 * 城市：离线库 ip2region（依赖已批准 H8）；数据文件优先读服务器 DATA/geo/ip2region.db，没有就用包内自带。
 * 铁律：所有写入 fire-and-forget、永不抛错、永不阻塞请求。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RETENTION_DAYS = Math.max(1, Number(process.env.YUKE_ACCESS_RETENTION_DAYS) || 90);
const THROTTLE_MS = 10 * 60 * 1000;
const seen = new Map();
let warned = false;
let pruneTimer = null;

function pgReady() { return Boolean(process.env.YUKE_PG_URL); }
function pg() { return require('../main/database/pg/client'); }
function dataRoot() { return process.env.YUKE_DATA_ROOT || path.join(process.cwd(), 'data'); }
function jsonlFile() { return path.join(dataRoot(), 'access-events.jsonl'); }

// ── 纯函数（verify-admin-console A 段直接测）────────────────────────────────
function normIp(a) { a = String(a || '').trim(); if (a.startsWith('::ffff:')) a = a.slice(7); return a; }
function isLoopback(a) { a = normIp(a); return a === '127.0.0.1' || a === '::1'; }
function isPrivate(a) {
  a = normIp(a);
  return isLoopback(a) || /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^fc|^fd|^fe80/i.test(a);
}
/** 从请求取客户端 IP：仅当 socket 来源为回环（本机 Caddy）才信转发头，取最后一跳 */
function clientIp(req) {
  const sock = normIp(req && req.socket && req.socket.remoteAddress);
  if (!isLoopback(sock)) return sock || '';
  const h = (req && req.headers) || {};
  const xff = String(h['x-forwarded-for'] || '').split(',').map(normIp).filter(Boolean);
  if (xff.length) return xff[xff.length - 1];
  const xri = normIp(h['x-real-ip']);
  return xri || sock;
}
function maskIp(ip) {
  ip = normIp(ip);
  if (!ip) return '';
  if (ip.includes(':')) { const g = ip.split(':'); return g.slice(0, Math.min(4, g.length)).join(':') + ':••'; }
  const p = ip.split('.'); return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.•` : ip;
}
function net24(ip) { ip = normIp(ip); const p = ip.split('.'); return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}` : ip.split(':').slice(0, 4).join(':'); }
function fingerprint(tenant) { return crypto.createHash('sha1').update(String(tenant || '')).digest('hex').slice(0, 8); }
function uaBrief(ua) {
  ua = String(ua || '');
  const os = /Windows NT 10|Windows NT 11/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /MicroMessenger/.test(ua) ? '微信' : '';
  return [os, br].filter(Boolean).join(' ') || (ua ? ua.slice(0, 24) : '');
}

// ── 城市（ip2region 离线）─────────────────────────────────────────────────────
let geoQ = null; let geoTried = false;
function geo(ip) {
  ip = normIp(ip);
  if (!ip) return null;
  if (isPrivate(ip)) return { country: '', province: '', city: '内网', isp: '' };
  if (!geoQ && !geoTried) {
    geoTried = true;
    try {
      const IP2Region = require('ip2region').default;
      const db4 = process.env.YUKE_GEO_DB4 || path.join(dataRoot(), 'geo', 'ip2region.db');
      const db6 = process.env.YUKE_GEO_DB6 || path.join(dataRoot(), 'geo', 'ipv6wry.db');
      const opt = { disableIpv6: !fs.existsSync(db6) && !process.env.YUKE_GEO_DB6 };
      if (fs.existsSync(db4)) opt.ipv4db = db4;
      if (fs.existsSync(db6)) opt.ipv6db = db6;
      geoQ = new IP2Region(opt);
    } catch (e) { if (!warned) { warned = true; console.warn('[access] ip2region 不可用（城市列留空）：' + e.message); } return null; }
  }
  try { const r = geoQ && geoQ.search(ip); return r ? { country: r.country || '', province: r.province || '', city: r.city || '', isp: r.isp || '' } : null; } catch (_) { return null; }
}
function geoLabel(ip) {
  const g = geo(ip);
  if (!g) return '';
  if (g.city === '内网') return '内网';
  const place = [g.province, g.city].filter((x) => x && x !== '0').filter((x, i, a) => a.indexOf(x) === i).join('·');
  return [place || g.country, g.isp && g.isp !== '0' ? `(${g.isp})` : ''].filter(Boolean).join(' ');
}

// ── 写入 ─────────────────────────────────────────────────────────────────────
function record({ tenant = '', code = '', kind, ip, ua = '' } = {}) {
  try {
    if (!kind || !ip) return;
    const key = `${kind}|${tenant}|${ip}`;
    if (kind === 'active') { const t = seen.get(key); if (t && Date.now() - t < THROTTLE_MS) return; seen.set(key, Date.now()); if (seen.size > 5000) seen.clear(); }
    ua = String(ua || '').slice(0, 200);
    ensurePrune();
    if (pgReady()) {
      pg().query(
        `INSERT INTO access_events (tenant, code, kind, ip, ua, day, first_at, last_at, hits) VALUES ($1,$2,$3,$4,$5,current_date,now(),now(),1)
         ON CONFLICT (kind, tenant, code, ip, day) DO UPDATE SET last_at = now(), hits = access_events.hits + 1, ua = EXCLUDED.ua`,
        [String(tenant || ''), String(code || ''), kind, ip, ua],
      ).catch((e) => { if (!warned) { warned = true; console.warn('[access] 写入失败（不影响请求）：' + e.message); } });
    } else {
      fs.appendFile(jsonlFile(), JSON.stringify({ at: new Date().toISOString(), tenant, code, kind, ip, ua }) + '\n', () => {});
    }
  } catch (_) { /* 永不抛 */ }
}

function ensurePrune() {
  if (pruneTimer) return;
  pruneTimer = setInterval(() => prune().catch(() => {}), 3600 * 1000);
  if (pruneTimer.unref) pruneTimer.unref();
}
async function prune(days = RETENTION_DAYS) {
  if (pgReady()) {
    await pg().query(`DELETE FROM access_events WHERE last_at < now() - ($1 || ' days')::interval`, [String(days)]);
    await pg().query(`DELETE FROM admin_audit WHERE at < now() - ($1 || ' days')::interval`, [String(Math.max(days, 180))]);
    return;
  }
  const f = jsonlFile();
  if (!fs.existsSync(f)) return;
  const cut = Date.now() - days * 86400000;
  const keep = fs.readFileSync(f, 'utf8').split('\n').filter((l) => { try { return Date.parse(JSON.parse(l).at) >= cut; } catch (_) { return false; } });
  fs.writeFileSync(f, keep.join('\n') + (keep.length ? '\n' : ''));
}

// ── 读取（统一成 rows → 聚合，PG / JSONL 两种来源同一套聚合）────────────────
/** rows: [{tenant, code, kind, ip, ua, day, first_at, last_at, hits}] */
async function fetchEvents({ tenant = null, days = 7 } = {}) {
  const since = new Date(Date.now() - days * 86400000);
  if (pgReady()) {
    const r = await pg().query(
      `SELECT tenant, code, kind, ip, ua, day::text AS day, first_at, last_at, hits FROM access_events WHERE last_at > $1 ${tenant ? 'AND tenant = $2' : ''} ORDER BY last_at DESC LIMIT 5000`,
      tenant ? [since.toISOString(), tenant] : [since.toISOString()],
    );
    return r.rows.map((x) => ({ ...x, first_at: new Date(x.first_at).toISOString(), last_at: new Date(x.last_at).toISOString(), hits: Number(x.hits) || 1 }));
  }
  const f = jsonlFile();
  if (!fs.existsSync(f)) return [];
  const agg = new Map();
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    let e; try { e = JSON.parse(l); } catch (_) { continue; }
    if (Date.parse(e.at) < since.getTime()) continue;
    if (tenant && e.tenant !== tenant) continue;
    const day = String(e.at).slice(0, 10);
    const k = `${e.kind}|${e.tenant}|${e.code}|${e.ip}|${day}`;
    const r = agg.get(k) || { tenant: e.tenant || '', code: e.code || '', kind: e.kind, ip: e.ip, ua: e.ua || '', day, first_at: e.at, last_at: e.at, hits: 0 };
    r.hits++; if (e.at > r.last_at) { r.last_at = e.at; r.ua = e.ua || r.ua; } if (e.at < r.first_at) r.first_at = e.at;
    agg.set(k, r);
  }
  return [...agg.values()].sort((a, b) => (a.last_at < b.last_at ? 1 : -1));
}

/**
 * 按账号聚合 + 确定性异常标记（零 AI）。
 * 转发：同账号 7 日 ≥5 个不同 /24；撞码：同 IP 1 小时 login_failed ≥10（按 ip 返回）
 */
function aggregate(rows, { now = Date.now() } = {}) {
  const byTenant = new Map();
  const failByIp = new Map();
  for (const r of rows) {
    if (r.kind === 'login_failed') {
      if (now - Date.parse(r.last_at) < 3600 * 1000) failByIp.set(r.ip, (failByIp.get(r.ip) || 0) + r.hits);
      if (!r.tenant) continue;
    }
    const t = byTenant.get(r.tenant) || { tenant: r.tenant, lastActive: '', lastIp: '', lastUa: '', ips: new Set(), nets: new Set(), codes: new Set(), logins: 0, loginFails: 0, hits: 0 };
    if (r.kind === 'login_failed') t.loginFails += r.hits;
    else { t.hits += r.hits; if (r.kind === 'login') t.logins += r.hits; t.ips.add(r.ip); t.nets.add(net24(r.ip)); if (r.code) t.codes.add(r.code); if (r.last_at > t.lastActive) { t.lastActive = r.last_at; t.lastIp = r.ip; t.lastUa = r.ua || ''; } }
    byTenant.set(r.tenant, t);
  }
  const bruteIps = [...failByIp.entries()].filter(([, n]) => n >= 10).map(([ip, n]) => ({ ip, fails: n }));
  const out = {};
  for (const [tenant, t] of byTenant) {
    const flags = [];
    if (t.nets.size >= 5) flags.push({ level: 'orange', code: 'multi-net', text: `7 日内 ${t.nets.size} 个不同网段，疑似转发` });
    out[tenant] = { tenant, lastActive: t.lastActive, lastIp: t.lastIp, lastUa: uaBrief(t.lastUa), ips: t.ips.size, nets: t.nets.size, codes: [...t.codes], logins: t.logins, loginFails: t.loginFails, hits: t.hits, flags };
  }
  return { byTenant: out, bruteIps };
}

// ── 管理员查看留痕 ──────────────────────────────────────────────────────────
function audit({ admin, target = '', what, ip = '' }) {
  try {
    if (pgReady()) pg().query('INSERT INTO admin_audit (admin, target, what, ip) VALUES ($1,$2,$3,$4)', [String(admin || ''), String(target || ''), String(what || '').slice(0, 200), ip]).catch(() => {});
    else fs.appendFile(path.join(dataRoot(), 'admin-audit.jsonl'), JSON.stringify({ at: new Date().toISOString(), admin, target, what, ip }) + '\n', () => {});
  } catch (_) { /* ignore */ }
}

module.exports = { RETENTION_DAYS, THROTTLE_MS, normIp, isLoopback, isPrivate, clientIp, maskIp, net24, fingerprint, uaBrief, geo, geoLabel, record, prune, fetchEvents, aggregate, audit, _seen: seen };
