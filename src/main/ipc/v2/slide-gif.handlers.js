'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const gif = require('../../services/slide-gif.service');
const writeback = require('../../services/ppt-page-writeback.service');
const TYPE = 'ppt_gif_candidate';
async function context(db, p) {
  const notebookId = Number(p.notebookId), lessonNumber = Number(p.lessonNumber);
  if (!Number.isSafeInteger(notebookId) || notebookId < 1 || !Number.isSafeInteger(lessonNumber) || lessonNumber < 1) throw Error('请先选择课程与课次');
  if (!await db.getNotebookById(notebookId)) throw Error('课程不存在或无权访问');
  const outline = await writeback.outlineFor(db, notebookId, lessonNumber);
  const pages = outline?.content?.pptPages || outline?.content?.pages || [];
  const rawPage = pages.find(x => String(x.id) === String(p.pageId));
  let courseTheme = rawPage?.courseTheme || outline?.content?.courseTheme;
  if (!courseTheme && typeof db.getWorkflowState === 'function') {
    const state = await db.getWorkflowState(notebookId);
    courseTheme = require('../../../shared/reference-theme').resolveReferenceTheme(state?.pptExternalReferences || []);
  }
  const page = rawPage && { ...rawPage, courseTheme };
  if (!outline || !page) throw Error('请先保存本页课件，再制作 GIF');
  if (p.expectedPage && JSON.stringify([p.expectedPage.title, p.expectedPage.keyContent]) !== JSON.stringify([page.title, page.keyContent])) throw Error('页面有未保存的文字修改，请先保存课件，再制作或采用 GIF');
  return { notebookId, lessonNumber, outline, page };
}
async function candidate(db, p) {
  const c = await context(db, p);
  const list = await db.listArtifacts({ notebookId: c.notebookId, type: TYPE, stage: 'ppt' });
  const art = list.filter(a => a.type === TYPE && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) === c.lessonNumber && String(a.metadata?.pageId) === String(c.page.id) && (!p.candidateId || String(a.id) === String(p.candidateId))).sort((a, b) => Number(b.id) - Number(a.id))[0];
  return { ...c, art };
}
function publicCandidate(a) { return a ? { id: a.id, ...a.content, outputDir: undefined } : null; }
function directory(app, notebookId, runId) {
  if (!/^[a-f0-9-]{36}$/.test(runId)) throw Error('无效的 GIF 任务');
  return path.join(app.getPath('userData'), 'generated-slide-gifs', String(notebookId), runId);
}
function register(ipcMain, getDeps) {
  const wrap = fn => async (event, p = {}) => { try { return { success: true, data: await fn(getDeps(), p, event) }; } catch (e) { return { success: false, noRetry: true, error: e.message }; } };
  ipcMain.handle('v2:slideGifSources', wrap(async ({ db, app }, p) => {
    const c = await context(db, p);
    const resources = await db.listResources({ notebookId: c.notebookId });
    const videos = [];
    for (const r of resources) {
      if (Number(r.notebookId) !== c.notebookId || !/\.(mp4|webm|mov|m4v)$/i.test(r.storagePath || '')) continue;
      try { const file = gif.safeFile(r.storagePath, app.getPath('userData')); if (fs.statSync(file).size <= gif.LIMITS.videoBytes) videos.push({ id: r.id, name: r.originalName || r.name || path.basename(file) }); } catch (_) { /* inaccessible assets are not offered */ }
    }
    return { steps: gif.teachingSteps(c.page), videos, limits: gif.LIMITS };
  }));
  ipcMain.handle('v2:slideGifStatus', wrap(async ({ db }, p) => publicCandidate((await candidate(db, p)).art)));
  ipcMain.handle('v2:cancelSlideGif', wrap(async ({ db, app }, p) => {
    const { notebookId, art } = await candidate(db, p);
    if (!art || art.content?.state !== 'rendering') return { cancelled: false };
    fs.writeFileSync(path.join(directory(app, notebookId, art.content.runId), 'cancel'), 'cancel');
    return { cancelled: true };
  }));
  ipcMain.handle('v2:generateSlideGif', wrap(async ({ db, app }, p, event) => {
    const c = await context(db, p);
    let videoPath = null;
    if (p.mode === 'video') {
      const resources = await db.listResources({ notebookId: c.notebookId });
      const resource = resources.find(r => Number(r.notebookId) === c.notebookId && String(r.id) === String(p.resourceId));
      if (!resource) throw Error('请选择本课程已有视频');
      videoPath = resource.storagePath;
    }
    const runId = crypto.randomUUID(), dir = directory(app, c.notebookId, runId);
    fs.mkdirSync(dir, { recursive: true });
    const base = { runId, state: 'rendering', sourceFingerprint: gif.fingerprint(c.page), message: '正在准备 GIF' };
    const art = await db.createArtifact({ notebookId: c.notebookId, type: TYPE, stage: 'ppt', title: `第${c.lessonNumber}节 ${c.page.title || ''} GIF候选`, content: base, confirmed: false, status: 'draft', metadata: { lessonNumber: c.lessonNumber, pageId: c.page.id } });
    const cancelled = async () => fs.existsSync(path.join(dir, 'cancel')) || Boolean(await event?.__job?.isCancelled?.());
    try {
      const output = await gif.render({ page: c.page, mode: p.mode, videoPath, storageRoot: app.getPath('userData'), outputDir: dir, duration: p.duration, start: p.start, cancelled, progress: async message => {
        await db.updateArtifact(art.id, { content: { ...base, message } });
        await event?.__job?.setProgress?.({ text: message });
      } });
      if (await cancelled()) throw Error('已停止 GIF 制作');
      const content = { ...base, ...output, state: 'ready', message: 'GIF候选已保存，等待检查后采用' };
      await db.updateArtifact(art.id, { content });
      return { id: art.id, ...content };
    } catch (e) {
      await db.updateArtifact(art.id, { content: { ...base, state: await cancelled() ? 'cancelled' : 'failed', message: e.message } });
      for (const name of ['animation.gif', 'poster.png']) { const file = path.join(dir, name); if (fs.existsSync(file)) fs.unlinkSync(file); }
      throw e;
    }
  }));
  ipcMain.handle('v2:applySlideGif', wrap(async ({ db, syncWorkflowStageAvailability }, p) => {
    const { notebookId, lessonNumber, page, outline, art } = await candidate(db, p);
    if (!art || art.content?.state !== 'ready') throw Error('请先完成 GIF 候选制作');
    if (art.content.sourceFingerprint !== gif.fingerprint(page)) throw Error('本页内容或配图已修改，请按最新内容重新制作 GIF');
    if (!fs.existsSync(art.content.animatedImagePath)) throw Error('GIF 文件不存在，请重新制作');
    const patch = { imagePath: art.content.animatedImagePath, imageUrl: '', animatedImagePath: art.content.animatedImagePath, animationPosterPath: art.content.animationPosterPath, animationMetadata: art.content.animationMetadata, cutoutImagePath: '', compositeImagePath: '', imageSource: 'gif' };
    const result = await writeback.patchPptPage(db, { notebookId, lessonNumber, pageId: page.id, patch });
    if (!result.ok) throw Error(result.reason || 'GIF写回失败');
    await db.updateArtifact(outline.id, { confirmed: false, status: 'draft' });
    await db.updateArtifact(art.id, { content: { ...art.content, state: 'applied' } });
    let warning = '';
    try {
      await db.markDownstreamDirty?.(notebookId, 'ppt', 'ppt-gif-applied');
      await syncWorkflowStageAvailability?.(notebookId);
    } catch (_) { warning = '；课程状态同步失败，请刷新后重新核对下游状态'; }
    return { patch, message: '已采用 GIF，本节需要重新审阅确认；不代表专业正确性已通过' + warning };
  }));
}
module.exports = { register, context, publicCandidate };
