'use strict';
/**
 * ppt-page-writeback.service.js — 服务器端把一页的配图结果写回该节课件（2026-09-27 服务端托管化第二块）
 *
 * 原来配图批量在页面里跑，图片路径由页面整页保存写回；搬到服务器后：
 *   ① patchPptPage：只改这一节课件里这一页的配图字段（imagePath / imageUrl / compositeImagePath / imagePrompt），
 *      不动文字、不动确认状态；同一份课件的写回按产物串行（两路并发配图不会互相覆盖）。
 *   ② preserveServerImages：页面还开着的老师可能保存 / 导出课件——页面内存里那份还没有服务器写回的新图，
 *      整页保存会把服务器刚写的图抹掉（后写者赢）、导出会漏图。保存与导出都调这里：来的页没有图而库里同一页有 → 用库里的。
 *      （2026-09-27 起只在运行单在跑时生效；2026-10-01 起常开，「同一页」判定见下方）
 */
const IMAGE_FIELDS = ['imagePath', 'imageUrl', 'compositeImagePath'];
const locks = new Map();   // 产物 id → Promise 链

function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => {}));
  return next;
}
function isLive(a) { return a && a.status !== 'deleted'; }
function lessonOf(a) { return Number(a && a.metadata && a.metadata.lessonNumber) || Number(a && a.content && a.content.lessonContext && a.content.lessonContext.lessonNumber) || 0; }

async function outlineFor(db, notebookId, lessonNumber) {
  const list = (await db.listArtifacts({ notebookId, type: 'ppt_outline', stage: 'ppt' })) || [];
  return list.filter((a) => isLive(a) && a.type === 'ppt_outline' && lessonOf(a) === Number(lessonNumber)).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
}

/** 写回一页。找不到那节课件 / 那一页返回 { ok:false, reason }。 */
async function patchPptPage(db, { notebookId, lessonNumber, pageId, pageNumber = null, patch = {} }) {
  const ln = Number(lessonNumber) || 0;
  if (!ln) return { ok: false, reason: '页面没有节次标签' };
  const art = await outlineFor(db, notebookId, ln);
  if (!art) return { ok: false, reason: `第 ${ln} 节还没有课件` };
  return withLock('ppt_outline:' + art.id, async () => {
    const fresh = (typeof db.getArtifactById === 'function' ? await db.getArtifactById(Number(art.id)) : null) || art;
    const content = fresh.content && typeof fresh.content === 'object' ? fresh.content : {};
    const pages = Array.isArray(content.pptPages) ? content.pptPages : (Array.isArray(content.pages) ? content.pages : null);
    if (!pages) return { ok: false, reason: '课件里没有页面' };
    let idx = pages.findIndex((p) => p && String(p.id) === String(pageId));
    if (idx < 0 && pageNumber != null) idx = pages.findIndex((p) => p && Number(p.pageNumber) === Number(pageNumber));
    if (idx < 0) return { ok: false, reason: '课件里找不到这一页（可能已重新生成）' };
    const clean = {};
    for (const k of [...IMAGE_FIELDS, 'imagePrompt']) if (patch[k] !== undefined) clean[k] = patch[k];
    const nextPages = pages.slice(); nextPages[idx] = { ...pages[idx], ...clean };
    const key = Array.isArray(content.pptPages) ? 'pptPages' : 'pages';
    await db.updateArtifact(Number(fresh.id), { content: { ...content, [key]: nextPages } });
    return { ok: true, artifactId: Number(fresh.id), index: idx };
  });
}

/**
 * 2026-10-01「导出时浏览器旧数据覆盖服务器配图」（老师拍板做）：保护不再只在运行单在跑时生效——
 *   运行单在页面打开期间**跑完**了，页面内存里那份照样没有新图，保存 / 导出都会把服务器写回的图抹掉或漏掉。
 *   现在保存（savePptStage / confirmPptStage）与导出（ppt:exportCourse）三处都调这一份，以服务器为准补配图字段。
 *
 * 「同一页」判定（只有同一页才补，防把旧图补到新内容上）：
 *   同节（页的 _lessonNumber，或调用方给的本节节次；页 id 每节都叫 ppt-page-N，不分节会串到别节）
 *   + 同 id + 同标题 + 同配图提示词（库里的提示词就是那张图画的依据，patchPptPage 连同图一起写回）。
 *   节次不明时：全课只有一页同 id 且指纹相同才补。
 * 补法：来的页 imagePath 为空、库里有 → imagePath / imageUrl / compositeImagePath 成组补（图与合成图同源）；
 *   来的页 imagePath 与库里相同、只缺合成图 → 补合成图；来的页换了别的图（老师自己换过）→ 一个字段都不动。
 * 「显式清图」不会被误补（2026-10-01 查清的现有清图动作，没有单页「删除配图」按钮）：
 *   ①「清空重做」= 保存空页面 → 没有来页可补，库里那节的页随之清空；
 *   ② 重新规划本节 / 单页重生改了提示词 → 标题或提示词变了 → 不是同一页，不补；
 *   ③ 改配图提示词想重画 → 提示词变了，不补。
 * 纯函数 mergeStoredImageFields 供断言直接测；preserveServerImages 读库后调它。
 */
const norm = (v) => String(v == null ? '' : v).trim();
function samePageForImage(incoming, stored) {
  return Boolean(incoming && stored)
    && norm(incoming.id) === norm(stored.id)
    && norm(incoming.title) === norm(stored.title)
    && norm(incoming.imagePrompt) === norm(stored.imagePrompt);
}
/** storedByLesson: Map<节次, Page[]>；lessonOf(page, i) → 该来页的节次（0 = 不明）。返回补了几页（就地改 pages）。 */
function mergeStoredImageFields(pages, storedByLesson, lessonOf = () => 0) {
  if (!Array.isArray(pages) || !pages.length || !storedByLesson) return 0;
  const all = [];
  for (const [ln, ps] of storedByLesson) for (const s of ps || []) all.push({ ln, s });
  let n = 0;
  pages.forEach((p, i) => {
    if (!p || p.id == null) return;
    const ln = Number(lessonOf(p, i)) || 0;
    let s = null;
    if (ln) s = (storedByLesson.get(ln) || []).find((x) => samePageForImage(p, x)) || null;
    else {
      const hits = all.filter((x) => samePageForImage(p, x.s));
      s = hits.length === 1 ? hits[0].s : null;
    }
    if (!s || !norm(s.imagePath) && !norm(s.imageUrl)) return;
    let touched = false;
    const inImg = norm(p.imagePath); const inUrl = norm(p.imageUrl);
    if (!inImg && !inUrl) {
      for (const k of IMAGE_FIELDS) if (norm(s[k])) { p[k] = s[k]; touched = true; }
    } else if (inImg && inImg === norm(s.imagePath) && !norm(p.compositeImagePath) && norm(s.compositeImagePath)) {
      p.compositeImagePath = s.compositeImagePath; touched = true;
    }
    if (touched) n += 1;
  });
  return n;
}
async function storedPagesByLesson(db, notebookId) {
  const byLn = new Map();
  const arts = ((await db.listArtifacts({ notebookId, type: 'ppt_outline', stage: 'ppt' })) || []).filter((a) => isLive(a) && a.type === 'ppt_outline');
  // 同节多份时取最新一份（与 outlineFor 同口径）
  arts.sort((a, b) => Number(b.id) - Number(a.id));
  for (const a of arts) {
    const ln = lessonOf(a);
    if (byLn.has(ln)) continue;
    const ps = a.content && (Array.isArray(a.content.pptPages) ? a.content.pptPages : a.content.pages);
    byLn.set(ln, (Array.isArray(ps) ? ps : []).filter((p) => p && p.id != null));
  }
  return byLn;
}
/**
 * 保存 / 导出时以服务器为准补配图字段（返回补了几页，就地改 pages）。
 * opts.lessonNumbers：与 pages 同序的节次数组（normalize 会洗掉 _lessonNumber，调用方按原始 payload 传）；
 * opts.lessonNumber：本次保存 / 导出的节次（页上没有节次标签时用）。
 */
async function preserveServerImages(db, notebookId, pages, opts = {}) {
  if (!Array.isArray(pages) || !pages.length) return 0;
  const byLn = await storedPagesByLesson(db, notebookId);
  const lns = Array.isArray(opts.lessonNumbers) ? opts.lessonNumbers : [];
  const fallback = Number(opts.lessonNumber) || 0;
  return mergeStoredImageFields(pages, byLn, (p, i) => Number(p && p._lessonNumber) || Number(lns[i]) || fallback);
}

module.exports = { patchPptPage, preserveServerImages, mergeStoredImageFields, samePageForImage, outlineFor, IMAGE_FIELDS, _withLock: withLock };
