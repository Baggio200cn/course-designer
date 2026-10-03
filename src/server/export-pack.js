'use strict';
/**
 * export-pack.js — 课程库「交付包」zip 的文件清单（2026-10-04 老师：课程库下载 zip 时需要包含配图、教学设计、教学课件、
 *   课堂讲稿（讲稿本身不含配图）、在线测验、课后作业、微课提示词）。唯一实现：体量预告（/api/export/pack-info）与下载（/api/export/pack）共用。
 *
 * 规则：
 *   · 环节成品：课程目录下这 6 个子目录整份打进去（存在才打）：02-教学设计 / 03-教学课件 / 04-课堂讲稿 / 05-在线测验 / 06-课后作业 / 07-微课视频（微课脚本 = 微课提示词）。
 *     不打 00-课程资料（老师自己的原始素材）/ 01-教学进度表 / 08-教学实施报告（老师没列）。
 *   · 配图：只打**当前课件各页正在用的底图**（读课件时的同一份回贴结果），不打 _生成图片 里历次重画留下的废图；
 *     包内路径「配图/第N节/P页号-页标题.扩展名」，老师一眼对得上是哪页的图。文件必须在本用户目录里且存在。
 *   · 2026-10-04 老师「只下载最新的覆盖文件，历史文件不要合在一起下载」：归档文件名是「第NN次课-本节标题」，标题一改旧文件就留在目录里——
 *     环节目录（01–08）里同一节、同一种文件只取最新修改的那份（latestOnly）；交付包、单环节 zip、整个课程库 zip 都经这里（stageZipEntries）。
 *     00-课程资料（老师自己的素材）与 _生成图片（配图原图）不是版本关系，原样打包。
 */
const fs = require('fs');
const path = require('path');

const PACK_DIRS = ['02-教学设计', '03-教学课件', '04-课堂讲稿', '05-在线测验', '06-课后作业', '07-微课视频'];
const safe = (s) => String(s == null ? '' : s).replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 40) || '未命名';

function walkFiles(dir, depth = 0, out = []) {
  if (depth > 12 || !fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    let st; try { st = fs.statSync(fp); } catch (_) { continue; }
    if (st.isDirectory()) walkFiles(fp, depth + 1, out); else out.push({ abs: fp, size: st.size });
  }
  return out;
}

const STAGE_DIR_RE = /^0[1-8]-/;
/** 文件名里的节次：「第01次课-…」「第 1 节…」；没有节次返回 0 */
function lessonOfArchiveName(name) {
  const m = String(name || '').match(/第\s*0*(\d{1,3})\s*[次节课讲]/);
  return m ? Number(m[1]) : 0;
}
/** 同一节 + 同一扩展名只留最新修改的一份；没有节次的文件（课程级 / 老师放的）各自保留 */
function latestOnly(files) {
  const best = new Map(); const keep = [];
  for (const f of files) {
    const ln = lessonOfArchiveName(path.basename(f.abs));
    if (!ln) { keep.push(f); continue; }
    const key = `${ln}|${path.extname(f.abs).toLowerCase()}`;
    const cur = best.get(key);
    if (!cur || f.mtime > cur.mtime) best.set(key, f);
  }
  return keep.concat([...best.values()]);
}
function filesWithMtime(dir) {
  return walkFiles(dir).map((f) => { let mtime = 0; try { mtime = fs.statSync(f.abs).mtimeMs; } catch (_) { /* ignore */ } return { ...f, mtime }; });
}
/**
 * 任意课程库目录要打进 zip 的文件：目录本身是环节目录 → 最新版；目录是课程根 → 环节子目录取最新版、其余原样。
 * @returns {Array<{abs, name, size}>}  name = zip 内路径（以 baseName 为根）
 */
function stageZipEntries(absDir, baseName = path.basename(absDir)) {
  const top = path.basename(absDir);
  if (STAGE_DIR_RE.test(top)) return latestOnly(filesWithMtime(absDir)).map((f) => ({ ...f, name: path.join(baseName, path.relative(absDir, f.abs)).replace(/\\/g, '/') }));
  const out = [];
  for (const name of fs.existsSync(absDir) ? fs.readdirSync(absDir) : []) {
    if (name === '_回收站') continue;   // 2026-10-04 回收站里是老师清理掉的历史文件，任何下载都不打
    const fp = path.join(absDir, name);
    let st; try { st = fs.statSync(fp); } catch (_) { continue; }
    if (st.isDirectory()) out.push(...stageZipEntries(fp, path.join(baseName, name)));
    else out.push({ abs: fp, size: st.size, name: path.join(baseName, name).replace(/\\/g, '/') });
  }
  return out;
}

/**
 * @param {{ uroot: string, courseDir: string, pages: Array, inside: (root, p) => boolean }} p
 * @returns {{ dirs: Array<{abs, name}>, images: Array<{abs, name, size}>, files: number, bytes: number, missingImages: number }}
 */
function packEntries({ uroot, courseDir, pages = [], inside }) {
  const dirs = PACK_DIRS.map((d) => ({ abs: path.join(courseDir, d), name: d })).filter((d) => fs.existsSync(d.abs) && fs.statSync(d.abs).isDirectory());
  let files = 0; let bytes = 0;
  const stageFiles = dirs.flatMap((d) => stageZipEntries(d.abs, d.name));   // 2026-10-04 每节只取最新版
  stageFiles.forEach((f) => { files += 1; bytes += f.size; });
  const images = []; const seen = new Set(); let missingImages = 0;
  for (const pg of Array.isArray(pages) ? pages : []) {
    const fp = String((pg && pg.imagePath) || '').trim();
    if (!fp) continue;
    if (!inside(uroot, fp) || !fs.existsSync(fp)) { missingImages += 1; continue; }
    const ln = Number(pg._lessonNumber) || 0;
    const name = `配图/${ln ? `第${ln}节` : '未分节'}/P${String(Number(pg.pageNumber) || 0).padStart(2, '0')}-${safe(pg.title)}${path.extname(fp) || '.png'}`;
    if (seen.has(name)) continue;
    seen.add(name);
    const size = fs.statSync(fp).size;
    images.push({ abs: fp, name, size });
    files += 1; bytes += size;
  }
  return { dirs, stageFiles, images, files, bytes, missingImages };
}

module.exports = { packEntries, stageZipEntries, latestOnly, lessonOfArchiveName, PACK_DIRS };
