'use strict';
/**
 * ppt-page-writeback.service.js — 服务器端把一页的配图结果写回该节课件（2026-09-27 服务端托管化第二块）
 *
 * 原来配图批量在页面里跑，图片路径由页面整页保存写回；搬到服务器后：
 *   ① patchPptPage：只改这一节课件里这一页的配图字段（imagePath / imageUrl / compositeImagePath / imagePrompt），
 *      不动文字、不动确认状态；同一份课件的写回按产物串行（两路并发配图不会互相覆盖）。
 *   ② preserveServerImages：服务器配图批量在跑时，页面还开着的老师可能保存课件——页面内存里那份还没有新图，
 *      整页保存会把服务器刚写的图抹掉（后写者赢）。savePptStage 在有配图运行单在跑时调这里：
 *      来的页没有图而库里同一页有 → 用库里的。只在运行单在跑时生效，不改变平时的保存语义。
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

/** 服务器配图在跑时的保存保护：来的页缺图、库里同 id 的页有图 → 补回库里的（返回补了几页） */
async function preserveServerImages(db, notebookId, pages) {
  if (!Array.isArray(pages) || !pages.length) return 0;
  const stored = new Map();
  for (const a of ((await db.listArtifacts({ notebookId, type: 'ppt_outline', stage: 'ppt' })) || []).filter(isLive)) {
    const ps = a.content && (Array.isArray(a.content.pptPages) ? a.content.pptPages : a.content.pages);
    for (const p of Array.isArray(ps) ? ps : []) if (p && p.id != null) stored.set(String(p.id), p);
  }
  let n = 0;
  for (const p of pages) {
    if (!p || p.id == null) continue;
    const s = stored.get(String(p.id));
    if (!s) continue;
    let touched = false;
    for (const k of IMAGE_FIELDS) {
      if (!String(p[k] || '').trim() && String(s[k] || '').trim()) { p[k] = s[k]; touched = true; }
    }
    if (touched) n += 1;
  }
  return n;
}

module.exports = { patchPptPage, preserveServerImages, outlineFor, IMAGE_FIELDS, _withLock: withLock };
