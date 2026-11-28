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
// 2026-10-01：imageSource（配图来源，diagram = 代码渲染流程图）与图同组写回 / 补回——图换了来源标记跟着换
const IMAGE_FIELDS = ['imageProvider', 'imageEndpointId', 'imagePath', 'imageUrl', 'compositeImagePath', 'imageSource', 'animatedImagePath', 'animationPosterPath', 'animationMetadata', 'cutoutImagePath'];
function clearMismatchedAnimation(page) {
  if (!page || !page.animatedImagePath || norm(page.animatedImagePath) === norm(page.imagePath)) return;
  page.animatedImagePath = ''; page.animationPosterPath = ''; page.animationMetadata = null;
}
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
    if ((Object.hasOwn(clean,'imagePath') && clean.imagePath !== pages[idx].imagePath) || (clean.imageUrl && clean.imageUrl !== pages[idx].imageUrl)) {
      clean.imageProvider ||= '';
      clean.imageEndpointId ||= '';
    }
    if (((Object.hasOwn(clean, 'imagePath') && clean.imagePath !== pages[idx].imagePath) || (clean.imageUrl && clean.imageUrl !== pages[idx].imageUrl)) && !Object.hasOwn(clean, 'animatedImagePath')) {
      clean.animatedImagePath = ''; clean.animationPosterPath = ''; clean.animationMetadata = null;
    }
    const nextPages = pages.slice(); nextPages[idx] = { ...pages[idx], ...clean };
    clearMismatchedAnimation(nextPages[idx]);
    if (norm(clean.compositeImagePath)) delete nextPages[idx]._compositeStale;   // 2026-10-01 写回了新合成图 → 作废标记解除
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
/**
 * 2026-10-01 合成图随文字作废（老师拍板，PR #16 合并前补）：合成图把标题 / 副标题 / 要点 / 版式烤进了一张图。
 *   保存白名单现在保留合成图后，老师改了这些文字却没点「重新合成」，预览和导出都会是旧文字。规则（与库内同节同 id 的页比）：
 *   - 这些字段任一变了（layoutType / themeMode 只在两边都有值时比）且来页拿的是旧合成图（空或与库里同一张）→ 清空合成图，
 *     底图 imagePath 照留，页上记 _compositeStale { path: 作废的那张, fields, at }，前端据此显示「文字已改，合成图将按新文字重画」；
 *   - 来页还拿着已作废的那张（页面内存没刷新）→ 照样清空，标记延续；
 *   - 来页带了一张新的合成图（老师点了重新合成 / 运行单写回）→ 收下，去掉标记；
 *   - 下面的配图补齐（preserveServerImages）不会把刚作废的合成图从库里补回来。
 *   只改无关字段（讲者备注 / 配图提示词…）→ 合成图不动。
 */
const COMPOSITE_TEXT_FIELDS = ['title', 'subtitle', 'keyContent', 'layoutType', 'themeMode'];
const OPTIONAL_TEXT_FIELDS = new Set(['layoutType', 'themeMode']);
const textOf = (v) => (Array.isArray(v) ? v : String(v == null ? '' : v).split(/\n+/)).map(norm).filter(Boolean).join('\n');
function compositeTextChanges(incoming, stored) {
  return COMPOSITE_TEXT_FIELDS.filter((k) => {
    const a = textOf(incoming && incoming[k]); const b = textOf(stored && stored[k]);
    if (OPTIONAL_TEXT_FIELDS.has(k) && (!a || !b)) return false;
    return a !== b;
  });
}
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/** 就地处理一页的合成图作废；返回 true = 本页合成图按作废处理（调用方不得再从库里补合成图）。 */
function applyCompositeStale(p, stored, now = () => new Date().toISOString()) {
  if (!p) return false;
  if (!stored) { if (norm(p.compositeImagePath)) delete p._compositeStale; return false; }
  delete p._compositeStale;   // 标记只以库里为准，下面按规则重新给
  const marker = isObj(stored._compositeStale) ? stored._compositeStale : null;
  const stalePath = norm(marker && marker.path);
  const inComp = norm(p.compositeImagePath); const stComp = norm(stored.compositeImagePath);
  if (inComp && stalePath && inComp === stalePath) { p.compositeImagePath = ''; p._compositeStale = marker; return true; }
  const changed = compositeTextChanges(p, stored);
  if (changed.length && (inComp || stComp) && (!inComp || inComp === stComp)) {
    p.compositeImagePath = ''; p._compositeStale = { path: inComp || stComp, fields: changed, at: now() }; return true;
  }
  if (!inComp && !stComp && marker) { p._compositeStale = marker; return true; }
  return false;   // 有效合成图（新合成的 / 文字没变的）或本来就没有合成图
}
/** storedByLesson: Map<节次, Page[]>；lessonOf(page, i) → 该来页的节次（0 = 不明）。返回从库里补了配图的页数（就地改 pages；合成图作废就地处理，不计数）。 */
function mergeStoredImageFields(pages, storedByLesson, lessonOf = () => 0) {
  if (!Array.isArray(pages) || !pages.length || !storedByLesson) return 0;
  const all = [];
  for (const [ln, ps] of storedByLesson) for (const s of ps || []) all.push({ ln, s });
  const pick = (ln, test) => {
    if (ln) return (storedByLesson.get(ln) || []).find(test) || null;
    const hits = all.filter((x) => test(x.s));
    return hits.length === 1 ? hits[0].s : null;
  };
  let n = 0;
  pages.forEach((p, i) => {
    if (!p || p.id == null) return;
    const ln = Number(lessonOf(p, i)) || 0;
    let touched = false;
    // ① 合成图是否因文字变化作废：按同节同 id 认库里那一页（标题变了也是这一页）
    const sameId = pick(ln, (x) => norm(x.id) === norm(p.id));
    // Gallery candidates belong to the server. A save from an older tab must neither erase
    // the current candidate nor reinstate one the teacher already adopted or discarded.
    if (sameId?.editDraft) p.editDraft = sameId.editDraft;
    else delete p.editDraft;
    if (sameId?.teacherLayout && (!p.teacherLayout || p.teacherLayout.revision !== sameId.teacherLayout.revision)) {
      for (const field of [...IMAGE_FIELDS,'imagePrompt','needImage','teacherLayout','extraIllustration']) {
        if (sameId[field] !== undefined) p[field] = sameId[field];
        else delete p[field];
      }
      touched = true;
    }
    const stale = applyCompositeStale(p, sameId);   // 作废不计入返回数（返回数 = 从库里补了配图的页数）
    // ② 以服务器为准补配图字段（同一页才补；作废了的合成图不补回）
    const s = pick(ln, (x) => samePageForImage(p, x));
    if (s && (norm(s.imagePath) || norm(s.imageUrl))) {
      const inImg = norm(p.imagePath); const inUrl = norm(p.imageUrl);
      if (!inImg && !inUrl) {
        for (const k of IMAGE_FIELDS) if (norm(s[k]) && !(stale && k === 'compositeImagePath')) { p[k] = s[k]; touched = true; }
      } else if (!stale && inImg && inImg === norm(s.imagePath) && !norm(p.compositeImagePath) && norm(s.compositeImagePath)) {
        p.compositeImagePath = s.compositeImagePath; touched = true;
      }
      if ((inImg && inImg === norm(s.imagePath)) || (!inImg && inUrl && inUrl === norm(s.imageUrl))) {
        for (const key of ['imageProvider','imageEndpointId']) if (s[key] && !p[key]) { p[key] = s[key]; touched = true; }
      }
      if (inImg && inImg === norm(s.imagePath) && norm(s.animatedImagePath)) {
        for (const k of ['animatedImagePath', 'animationPosterPath', 'animationMetadata']) if (!p[k] && s[k]) { p[k] = s[k]; touched = true; }
      }
    }
    clearMismatchedAnimation(p);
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

/**
 * 2026-10-02 老师拍板 3A「确认后导出，本节又变回待确认」：导出前的保存（savePptStage）原来一律写 confirmed:false。
 *   规则：库里本节是已确认的，且这次来的页与库里逐页内容相同（页数 + 下列字段）→ 保存不降级确认状态；
 *   改了任何一个字段 → 照旧按「编辑过、待确认」存（改过的内容需要老师重新确认）。
 */
const CONFIRM_KEEP_FIELDS = ['pageType', 'title', 'subtitle', 'summary', 'keyContent', 'speakerNotes', 'dataPoint', 'caseExample', 'interactionPrompt', 'imagePrompt', 'imageCaption', 'layoutType', 'imagePath', 'imageUrl', 'compositeImagePath', 'imageSource', 'animatedImagePath', 'animationPosterPath', 'animationMetadata'];
function pptPagesContentEqual(a, b) {
  const x = Array.isArray(a) ? a : []; const y = Array.isArray(b) ? b : [];
  if (!x.length || x.length !== y.length) return false;
  return x.every((p, i) => {
    const q = y[i] || {};
    if (Boolean(p && p.needImage) !== Boolean(q.needImage)) return false;
    if (JSON.stringify((p && p.diagram) || null) !== JSON.stringify(q.diagram || null)) return false;
    for (const field of ['teacherLayout','extraIllustration']) {
      if (!require('util').isDeepStrictEqual(p?.[field] || null, q[field] || null)) return false;
    }
    return CONFIRM_KEEP_FIELDS.every((k) => k === 'animationMetadata'
      ? require('util').isDeepStrictEqual((p && p[k]) || null, q[k] || null)
      : textOf(p && p[k]) === textOf(q[k]));
  });
}

module.exports = { pptPagesContentEqual, patchPptPage, preserveServerImages, mergeStoredImageFields, samePageForImage, applyCompositeStale, compositeTextChanges, COMPOSITE_TEXT_FIELDS, outlineFor, IMAGE_FIELDS, _withLock: withLock };
