'use strict';

/**
 * ppt-page-image-resolver.js — 把独立的 ppt_page_image 配图 join 回 PPT 页面
 *
 * 背景（2026-06-10 修「下载/预览全无配图」根因）：
 *   配图生成时，图片不是写进 ppt_outline 的 page.imagePath，而是另存为独立的
 *   `ppt_page_image` artifact（content.{pageId,pageNumber,imagePath,imageUrl,cutout*}）。
 *   per-lesson 聚合模式（批量）与下载路径都直接读 ppt_outline 的 pages（imagePath 为空），
 *   导致 app 预览、按节编辑、桌面下载三处全无图。
 *
 * 本 helper 是「读侧」的统一 join：把图回贴到页面，已有 imagePath 的页面不动。
 *   ⚠ 关键：PPT 页面 id 每节都从 `ppt-page-1` 重新开始（跨节不唯一），所以
 *     pageId 不能当跨节主键，必须优先用 lessonNumber+pageNumber。
 *   匹配优先级：
 *     1) lessonNumber + pageNumber 同时匹配     —— 主匹配（per-lesson 唯一可靠键）
 *     2) content.pageId === page.id            —— 单节场景兜底（节内 id 唯一）
 *     3) 仅 pageNumber                          —— 单节旧数据无 lessonNumber 时的最后兜底
 *   2026-10-03 老师线上实测（FDE 第 1 节重新生成后 S6「可验证架构」顶着旧 S6「访谈方法」那张画了 WONT 的图）：
 *     课件重新生成后页号还是 1..N，旧页图按「节次 + 页号」被贴到内容完全不同的新页上；这些页因"已有图"被补缺配图跳过，查字也轮不到。
 *     规则：图记录里有页标题、页面也有标题，两者（去空白标点后）不同 → 不是同一页，不回贴（三级匹配都过这一道）。
 *     记录或页面没有标题（历史数据）→ 维持原匹配。
 */

function asObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
const normTitle = (t) => String(t == null ? '' : t).replace(/[\s·•\-—|，,。.:：;；()（）《》「」"'“”、!！?？…]/g, '').toLowerCase();
/** 图记录与页面是不是同一页（都有标题时标题须相同） */
function samePageTitle(rec, page) {
  const a = normTitle(rec && rec.title); const b = normTitle(page && page.title);
  return !a || !b || a === b;
}

/**
 * @param {object} db          数据库句柄（需 db.listArtifacts）
 * @param {number} notebookId
 * @param {Array}  pages       PPT 页面数组（来自 ppt_outline.content.pages）
 * @param {number} lessonNumber 当前节次（per-lesson 时传入；0 表示单节/未知）
 * @returns {Array} 回贴了 imagePath/imageUrl/cutout* 的新页面数组（不改原数组）
 */
async function attachPptPageImages(db, notebookId, pages, lessonNumber = 0) {
  const list = Array.isArray(pages) ? pages : [];
  if (!list.length || !db || typeof db.listArtifacts !== 'function') return list;

  let imgs = [];
  try {
    imgs = await db.listArtifacts({ notebookId, type: 'ppt_page_image', stage: 'ppt' }) || [];
  } catch {
    imgs = [];
  }
  if (!imgs.length) return list;

  // 2026-08-08 修「第2节没配图却顶着第1节的图」：图的节次除 content.lessonNumber 外，
  //   还可由 parentArtifactId → ppt_outline.metadata.lessonNumber 反查——确认路径曾把
  //   content.lessonNumber 抹掉（写侧已修），历史数据靠这条反查自愈，老师不用重新配图。
  const parentLn = new Map();
  const activeIds = new Map();
  try {
    const outlines=await db.listArtifacts({ notebookId, type:'ppt_outline',stage:'ppt' }) || [];
    for(const [ln,a] of require('../services/course-scene-plan.service').activeOutlines(outlines)) activeIds.set(ln,Number(a.id));
    outlines.forEach((o) => {
      const oln = Number(o && o.metadata && o.metadata.lessonNumber) || 0;
      if (o && o.id && oln) parentLn.set(Number(o.id), oln);
    });
  } catch { /* 反查失败退回 content 字段 */ }

  const byPageId = new Map();
  const byLnPage = new Map();
  const byPage = new Map();
  for (const a of imgs) {
    if (a && a.status === 'deleted') continue;
    const c = asObj(a && a.content);
    const imagePath = String(c.imagePath || '').trim();
    const imageUrl = String(c.imageUrl || '').trim();
    if (!imagePath && !imageUrl) continue;
    const imgLn = Number(c.lessonNumber) || parentLn.get(Number(a.parentArtifactId)) || 0;
    const parent=Number(a.parentArtifactId);
    if (parent && parentLn.get(parent)===imgLn && activeIds.has(imgLn) && activeIds.get(imgLn)!==parent) continue;
    const rec = {
      imagePath,
      imageUrl,
      imageProvider: c.imageProvider || '',
      imageEndpointId: c.imageEndpointId || '',
      imageSource: c.imageSource === 'diagram' ? 'diagram' : '',
      cutoutMode: Boolean(c.cutoutMode),
      cutoutImagePath: String(c.cutoutImagePath || '').trim(),
      title: String(c.title || '').trim(),
      _ln: imgLn,
    };
    if (c.pageId) byPageId.set(String(c.pageId), rec);
    const pn = Number(c.pageNumber) || 0;
    if (imgLn && pn) byLnPage.set(imgLn + ':' + pn, rec);
    if (pn && !byPage.has(pn)) byPage.set(pn, rec);
  }

  return list.map((p) => {
    // 已有图不动（老师手动设过 / 单节模式已带）
    if (String((p && p.imagePath) || (p && p.imageUrl) || '').trim()) return p;
    const ln = Number(lessonNumber || (p && p._lessonNumber)) || 0;
    const pn = Number(p && p.pageNumber) || 0;
    // 1) per-lesson 主匹配（id 跨节会撞，节次+页号才唯一）
    let rec = (ln && pn) ? byLnPage.get(ln + ':' + pn) : null;
    if (rec && !samePageTitle(rec, p)) rec = null;   // 2026-10-03 重新生成后页号相同、内容不同 → 不贴旧图
    // 2) 节内 pageId 兜底——⚠ 必须节次不冲突才认（页 id 每节都从 ppt-page-1 起，
    //    无条件兜底就是"第2节顶着第1节的图"的直接凶手）
    if (!rec) {
      const cand = byPageId.get(String(p && p.id));
      if (cand && (!ln || !cand._ln || cand._ln === ln) && samePageTitle(cand, p)) rec = cand;
    }
    // 3) 仅页号兜底（单节旧数据，全局无节次时）
    if (!rec && !ln && pn) { const cand = byPage.get(pn); if (cand && samePageTitle(cand, p)) rec = cand; }
    if (!rec) return p;
    return {
      ...p,
      imagePath: rec.imagePath || (p && p.imagePath) || '',
      imageUrl: rec.imageUrl || (p && p.imageUrl) || '',
      imageProvider: rec.imageProvider,
      imageEndpointId: rec.imageEndpointId,
      imageSource: rec.imageSource,
      cutoutMode: rec.cutoutMode || Boolean(p && p.cutoutMode),
      cutoutImagePath: rec.cutoutImagePath || (p && p.cutoutImagePath) || '',
    };
  });
}

module.exports = { attachPptPageImages, samePageTitle };
