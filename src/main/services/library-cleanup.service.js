'use strict';
/**
 * library-cleanup.service.js — 课程库历史文件清理（2026-10-04 老师选方案 A：提醒 + 老师确认 + 回收站 7 天 + 到期自动清空；唯一实现）
 *
 * 老师：「历史文件都是老师在操作过程中产生的，如何去定期删除……经过老师同意可以在服务器端删除掉？」
 *
 * 可清理（宁可少删，不误删）：
 *   ① 课程库旧版本：01–08 环节目录里，同一节、同一种文件只留最新修改的一份，其余是旧版本（与下载「只打最新版」同一条规则 export-pack.latestOnly）。
 *   ② 废图：课程的 _生成图片 里，同时满足——
 *        a. 文件名在本课**任何现役记录**里都找不到（课件页 / 页图记录 / 信息图 / 封面…全部现役产物的内容整体搜文件名）；
 *        b. 不在任何一页「最近 2 个配图版本」里（保留「回退到上一版配图」）；
 *        c. 生成超过 7 天。
 *   永不清理：00-课程资料（老师自己的素材）、_回收站 本身、课程目录外的任何东西。
 *
 * 清理 = 移进 <课程>/_回收站/<时间戳>/（原相对路径不变 + manifest.json），7 天内可整批恢复；到期（列清单 / 打开回收站时顺手）彻底删除。
 * 「确认清理」时服务器重新算一遍清单，只移动**这一刻仍可清理**且老师勾了的文件（防页面那份清单过期）。
 */
const fs = require('fs');
const path = require('path');

const RECYCLE = '_回收站';
const IMG_DIR = '_生成图片';
const KEEP_DAYS = 7;
const IMG_MIN_AGE_DAYS = 7;
const KEEP_VERSIONS = 2;
const DAY = 86400000;
const STAGE_RE = /^0[1-8]-/;

function walk(dir, depth = 0, out = []) {
  if (depth > 12 || !fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    let st; try { st = fs.statSync(fp); } catch (_) { continue; }
    if (st.isDirectory()) walk(fp, depth + 1, out); else out.push({ abs: fp, size: st.size, mtime: st.mtimeMs });
  }
  return out;
}

/** 本课现役记录里出现过的所有文本（找文件名用）+ 每页最近 2 个配图版本的文件 */
function referencedText(artifacts, versionStore, notebookId) {
  const parts = [];
  for (const a of Array.isArray(artifacts) ? artifacts : []) {
    if (!a || a.status === 'deleted') continue;
    try { parts.push(JSON.stringify(a.content || {})); } catch (_) { /* ignore */ }
    if (a.storagePath) parts.push(String(a.storagePath));
  }
  const prefix = `${notebookId}-ppt-`;
  for (const [taskId, list] of Object.entries(versionStore || {})) {
    if (!String(taskId).startsWith(prefix) || !Array.isArray(list)) continue;
    list.slice().sort((x, y) => (Number(y.version) || 0) - (Number(x.version) || 0)).slice(0, KEEP_VERSIONS)
      .forEach((v) => { if (v && v.imagePath) parts.push(String(v.imagePath)); });
  }
  return parts.join('\n');
}

/**
 * 算可清理清单。
 * @returns {{ oldVersions: Array<{rel,size,mtime}>, unusedImages: Array<{rel,size,mtime}>, bytes: number, count: number }}
 */
function scanCourse({ courseDir, artifacts = [], versionStore = {}, notebookId, now = Date.now() }) {
  const { latestOnly } = require('../../server/export-pack');
  const oldVersions = [];
  for (const name of fs.existsSync(courseDir) ? fs.readdirSync(courseDir) : []) {
    const dir = path.join(courseDir, name);
    if (!STAGE_RE.test(name) || !fs.statSync(dir).isDirectory()) continue;
    const all = walk(dir);
    const keep = new Set(latestOnly(all).map((f) => f.abs));
    all.filter((f) => !keep.has(f.abs)).forEach((f) => oldVersions.push({ rel: path.relative(courseDir, f.abs).replace(/\\/g, '/'), size: f.size, mtime: f.mtime }));
  }
  const unusedImages = [];
  const imgDir = path.join(courseDir, IMG_DIR);
  if (fs.existsSync(imgDir)) {
    const ref = referencedText(artifacts, versionStore, notebookId);
    for (const f of walk(imgDir)) {
      if (now - f.mtime < IMG_MIN_AGE_DAYS * DAY) continue;
      if (ref.includes(path.basename(f.abs))) continue;
      unusedImages.push({ rel: path.relative(courseDir, f.abs).replace(/\\/g, '/'), size: f.size, mtime: f.mtime });
    }
  }
  const bytes = [...oldVersions, ...unusedImages].reduce((s, f) => s + f.size, 0);
  return { oldVersions, unusedImages, bytes, count: oldVersions.length + unusedImages.length };
}

function insideDir(root, p) {
  const r = path.relative(path.resolve(root), path.resolve(p));
  return Boolean(r) && !r.startsWith('..') && !path.isAbsolute(r);
}

/** 把老师勾选、且这一刻仍可清理的文件移进回收站；返回 { moved, bytes, batch } */
function moveToRecycle({ courseDir, scan, rels, now = Date.now() }) {
  const allowed = new Map([...scan.oldVersions, ...scan.unusedImages].map((f) => [f.rel, f]));
  const pick = (Array.isArray(rels) ? rels : []).map(String).filter((r) => allowed.has(r));
  if (!pick.length) return { moved: 0, bytes: 0, batch: null };
  const batch = new Date(now).toISOString().replace(/[:.]/g, '-');
  const bdir = path.join(courseDir, RECYCLE, batch);
  const items = [];
  for (const rel of pick) {
    const from = path.join(courseDir, rel);
    const to = path.join(bdir, rel);
    if (!insideDir(courseDir, from) || rel.startsWith(RECYCLE) || /^00-/.test(rel) || !fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    items.push({ rel, size: allowed.get(rel).size });
  }
  if (items.length) fs.writeFileSync(path.join(bdir, 'manifest.json'), JSON.stringify({ at: new Date(now).toISOString(), expiresAt: new Date(now + KEEP_DAYS * DAY).toISOString(), items }, null, 1));
  return { moved: items.length, bytes: items.reduce((s, x) => s + x.size, 0), batch: items.length ? batch : null };
}

function readManifest(bdir) {
  try { return JSON.parse(fs.readFileSync(path.join(bdir, 'manifest.json'), 'utf8')); } catch (_) { return null; }
}

/** 回收站里的批次（到期的顺手彻底删除）；返回 [{ batch, at, expiresAt, count, bytes }] */
function listRecycle({ courseDir, now = Date.now() }) {
  const root = path.join(courseDir, RECYCLE);
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const b of fs.readdirSync(root)) {
    const bdir = path.join(root, b);
    if (!fs.statSync(bdir).isDirectory()) continue;
    const m = readManifest(bdir);
    const expires = m && m.expiresAt ? Date.parse(m.expiresAt) : (fs.statSync(bdir).mtimeMs + KEEP_DAYS * DAY);
    if (now >= expires) { fs.rmSync(bdir, { recursive: true, force: true }); continue; }
    const items = (m && Array.isArray(m.items)) ? m.items : [];
    out.push({ batch: b, at: m && m.at, expiresAt: new Date(expires).toISOString(), count: items.length, bytes: items.reduce((s, x) => s + (x.size || 0), 0) });
  }
  return out.sort((x, y) => String(y.batch).localeCompare(String(x.batch)));
}

/** 整批恢复到原位置（原位置已有同名文件 → 恢复成「原名（恢复）」）；返回 { restored } */
function restoreBatch({ courseDir, batch }) {
  const bdir = path.join(courseDir, RECYCLE, String(batch || ''));
  if (!batch || !insideDir(path.join(courseDir, RECYCLE), bdir) || !fs.existsSync(bdir)) return { restored: 0 };
  const m = readManifest(bdir);
  let restored = 0;
  for (const it of (m && Array.isArray(m.items)) ? m.items : []) {
    const from = path.join(bdir, it.rel);
    if (!fs.existsSync(from)) continue;
    let to = path.join(courseDir, it.rel);
    if (fs.existsSync(to)) { const ext = path.extname(to); to = to.slice(0, to.length - ext.length) + '（恢复）' + ext; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    restored += 1;
  }
  fs.rmSync(bdir, { recursive: true, force: true });
  return { restored };
}

module.exports = { scanCourse, moveToRecycle, listRecycle, restoreBatch, referencedText, RECYCLE, IMG_DIR, KEEP_DAYS, IMG_MIN_AGE_DAYS, KEEP_VERSIONS };
