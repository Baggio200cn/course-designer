/**
 * image-batch-run.handlers.js — 配图批量运行单（2026-09-27 服务端托管化第二块）
 *
 * 为什么：每一页出图早已是服务器任务单，但整批的循环、失败重试、把图片路径写回课件、合成（标题要点画到图上）
 *   都在老师的浏览器里——页面一停配图就停（09-20 补缺 54 张跑到第 24 张，电脑休眠后剩下 30 张没人登记）。
 *
 * 现在：页面做完「提示词预检」后只提交一次（每页已按页面端同一套规则归一好的 page + 模板），服务器登记一张
 *   v2:imageBatchRun，Worker 领走：两路并发逐页 → 调**现有的** v2:generatePptPageCandidates 出图（不复制生成逻辑）
 *   → 服务器写回该节课件（ppt-page-writeback，只改配图字段、按产物串行）→ 服务器端合成（slide-composite：
 *   注入无头 Chrome 执行与页面端同一份 slide-compositor.js）→ 记断点（donePageIds）。全部跑完按节重新归档课程库。
 *   · 重试：与页面端同一条可重试判定正则、等 5 / 15 / 30 秒、每页最多 4 次（门禁逐字比对正则）。
 *   · 续跑：按原来的页清单续（中断的「全部节重新配图」也续得回来——原来一律退化成"补缺"）。
 *   · 停止：不再开新页，在画的那一张画完即止。
 * 桌面版 / JSON 账本模式没有任务表 → start 返回 NO_SERVER_BATCH，页面走原来的页面端循环。
 */
const path = require('path');
const { invokeHandler, invokeHandlerWithEvent } = require('../_invoke');
const writeback = require('../../services/ppt-page-writeback.service');
const composite = require('../../services/slide-composite.service');

const RUN_CHANNEL = 'v2:imageBatchRun';
const jobsApi = () => (global.__yukeJobs && global.__yukeJobs.enabled ? global.__yukeJobs : null);
// —— 与页面端 V2App.handleBatchGenerateImages 同一套（门禁逐字比对）——
const { RETRYABLE, pauseReason } = require('../../../shared/image-order-policy');
const WAITS_S = [5, 15, 30];
const MAX_ATTEMPTS = 4;
const LANES = 2;
const MAX_PAGES = 400;
const HEAVY = ['imageBase64', 'imageDataUri', 'dataUri', 'base64', '_preview'];

const sleep = (ms, shouldStop) => new Promise((resolve) => {
  const t0 = Date.now();
  const tick = () => { if (shouldStop && shouldStop()) return resolve(false); if (Date.now() - t0 >= ms) return resolve(true); setTimeout(tick, Math.min(1000, ms)); };
  tick();
});
function cleanPage(p) { const o = { ...(p || {}) }; for (const k of HEAVY) delete o[k]; return o; }
function scopePages(pages, scope) {
  const lesson = Number(scope?.lessonNumber) || 0;
  return pages.map(page => {
    const tagged = Number(page._lessonNumber) || Number(page.lessonNumber) || 0;
    if (lesson && tagged && tagged !== lesson || Number(page.lessonNumber) && tagged !== Number(page.lessonNumber))
      throw Error('提交的配图页与所选课次不一致，请重新打开本节。');
    if (tagged) return {...page, _lessonNumber:tagged};
    if (scope?.lessonPreflight && lesson) return {...page, _lessonNumber:lesson};
    if (scope?.lessonPreflight || lesson) throw Error('配图页缺少已核对的课次，请重新打开本节。');
    return page;
  });
}
function pageKey(p) { return Number(p._lessonNumber) > 0 ? `${Number(p._lessonNumber)}:${p.id}` : String(p.id); }
function completedKeys(checkpoint, pages) {
  const ids = (checkpoint?.donePageIds || []).map(String);
  if (checkpoint?.pageKeyVersion === 2) return ids;
  return ids.map(id => {
    const matches = pages.filter(p => String(p.id) === id);
    if (matches.length > 1) throw Object.assign(new Error('旧配图断点跨课次页码重复，请使用补缺配图重新建立批次'), {retryable:false});
    return matches.length ? pageKey(matches[0]) : id;
  });
}

/** 纯调度（门禁可直接喂假 hooks）：LANES 路逐页，每页最多 4 次，可重试错误等 5/15/30 秒 */
async function scheduleImages(pages, { hooks, lanes = LANES }) {
  const state = { done: [], failed: [], active: [], retry: null, aborted: false };
  hooks.onState && hooks.onState(state);
  let cursor = 0;
  const shouldStop = () => Boolean(state.pausedReason || (hooks.shouldStop && hooks.shouldStop()));
  const doSleep = hooks.sleepMs || ((ms) => sleep(ms, shouldStop));
  async function runOne(page) {
    const id = pageKey(page);
    if (hooks.isDone && hooks.isDone(id)) return;
    state.active.push(id);
    hooks.onEvent && hooks.onEvent('page.started', page, {});
    let res = null;
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        if (shouldStop()) { state.aborted = true; res = null; break; }
        try { res = await hooks.runPage(page, attempt + 1); } catch (e) { res = { ok: false, error: (e && e.message) || String(e) }; }
        if (res.ok) break;
        const hold = pauseReason(res);
        if (hold) { state.pausedReason = hold; break; }
        if (!RETRYABLE.test(String(res.error || '')) || attempt === MAX_ATTEMPTS - 1) break;
        const waitMs = WAITS_S[attempt] * 1000;
        state.retry = { pageNumber: page.pageNumber, lessonNumber: Number(page._lessonNumber) || null, waitMs, error: String(res.error || '').slice(0, 200) };
        hooks.onEvent && hooks.onEvent('page.retry', page, state.retry);
        const slept = await doSleep(waitMs);
        state.retry = null;
        if (slept === false) { state.aborted = true; res = null; break; }
      }
    } finally { const k = state.active.indexOf(id); if (k >= 0) state.active.splice(k, 1); }
    if (res === null) return;
    if (res.ok) { state.done.push(id); hooks.onEvent && hooks.onEvent('page.done', page, { composite: res.composite !== false }); }
    else { state.failed.push({ pageId: id, pageNumber: page.pageNumber, lessonNumber: Number(page._lessonNumber) || null, error: String(res.error || '失败').slice(0, 300) }); hooks.onEvent && hooks.onEvent('page.fail', page, { error: res.error }); }
  }
  async function lane() {
    while (cursor < pages.length) {
      if (shouldStop()) { state.aborted = true; return; }
      await runOne(pages[cursor++]);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(lanes, pages.length)) }, () => lane()));
  return state;
}

function register(ipcMain, getDeps) {
  ipcMain.handle('v2:imageBatchRunStart', async (event, payload = {}) => {
    try {
      const ja = jobsApi();
      if (!ja) return { success: false, code: 'NO_SERVER_BATCH', error: '服务器端配图需要任务台（Postgres），本环境走页面端配图' };
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const running = await ja.latest({ notebookId, channel: RUN_CHANNEL, live: true });
      if (running) {
        if (payload.scope?.lessonPreflight || payload.resumeRunId) return {success:false,error:'已有配图运行单，请等待当前运行单结束，再查看未完成页。'};
        return { success: true, data: { runId: running.id, reused: true } };
      }
      let base = payload;
      let pages = Array.isArray(payload.pages) ? payload.pages : [];
      // 续跑：按上一张运行单的原页清单，去掉已完成的（中断的「全部节重新配图」也续得回来）
      if (payload.resumeRunId) {
        const old = await ja.get(Number(payload.resumeRunId));
        if (!old || old.channel !== RUN_CHANNEL || Number(old.payload && old.payload.notebookId) !== notebookId) return { success: false, error: '找不到上次的配图批量' };
        const latest = await ja.latest({notebookId, channel: RUN_CHANNEL});
        if (Number(latest?.id) !== Number(old.id)) return {success:false,error:'已有更新的配图运行单，请刷新后按最新结果补图。'};
        base = old.payload || {};
        const done = new Set(completedKeys(old.checkpoint, base.pages || []));
        pages = (Array.isArray(base.pages) ? base.pages : []).filter((p) => !done.has(pageKey(p)));
        if (!pages.length) return { success: false, error: '上次的配图已经全部完成，没有要续的' };
      }
      pages = scopePages(pages.filter((p) => p && p.id != null).map(cleanPage), base.scope);
      if (base.scope?.lessonPreflight) {
        const {confirmedGenerationPages}=require('../../services/lesson-visual-review-save');
        pages=await confirmedGenerationPages(getDeps().db,notebookId,pages,base.scope);
      } else if (base.scope?.protectExisting) {
        const all = await getDeps().db.listArtifacts({ notebookId });
        const plans = require('../../services/course-scene-plan.service');
        const outlines = plans.activeOutlines(all);
        const cached = {listArtifacts:async({type})=>all.filter(a=>a.type===type)};
        const latest = new Map();
        for (const ln of new Set(pages.map(p=>Number(p._lessonNumber)))) {
          const outline = outlines.get(ln);
          if (!outline) throw new Error(`第${ln}节课件已变化，请刷新`);
          for (const p of await require('../../v2/ppt-page-image-resolver').attachPptPageImages(cached,notebookId,plans.pagesOf(outline),ln)) latest.set(ln+':'+p.id,p);
        }
        pages = pages.filter(p=>{
          const fresh = latest.get(pageKey(p));
          if (!fresh || fresh.title!==p.title) throw new Error('配图方案对应的页面已变化，请刷新');
          if (['pending','unknown'].includes(fresh.visualReview?.generationOrder?.status)) throw new Error('请先核对本页上次生图订单');
          const hasImage=Boolean(fresh.imagePath || fresh.imageUrl);
          return !(hasImage && (base.scope.skipExisting!==false || Number(p._lessonNumber)===1));
        });
      }
      if (!base.scope?.lessonPreflight) {
        pages=await require('../../services/lesson-visual-review-save').gateStoredPages(getDeps().db,notebookId,pages,{skipExisting:base.scope?.skipExisting!==false});
      }
      const visualReview = require('../../../shared/ppt-visual-review');
      const blocked = pages.find(p => visualReview.generationIssue(p));
      if (blocked) return {success:false,error:`P${blocked.pageNumber}: ${visualReview.generationIssue(blocked)}`};
      const seen = new Set(); pages = pages.filter((p) => (seen.has(pageKey(p)) ? false : (seen.add(pageKey(p)), true)));
      if (!pages.length) return { success: false, error: '没有要配图的页面' };
      if (pages.length > MAX_PAGES) return { success: false, error: `一次最多 ${MAX_PAGES} 页，请按节分批` };
      const visualApproval=await require('../../services/visual-sample-review.service').allowBatch(getDeps().db,notebookId,pages,base.visualReceipts);
      const refs = (await getDeps().db.getWorkflowState(notebookId))?.pptExternalReferences || [];
      const themeTools = require('../../../shared/reference-theme');
      themeTools.requireTheme(themeTools.resolveReferenceTheme(refs));
      const lessons = [...new Set(pages.map(p => Number(p._lessonNumber)))];
      const lessonNumber = lessons.length === 1 && lessons[0] > 0 ? lessons[0] : null;
      const { job, reused } = await ja.enqueue({
        channel: RUN_CHANNEL,
        payload: {
          notebookId, pages, visualReceipts:visualApproval?.receipts, templateKey: String(base.templateKey || ''), template: base.template && typeof base.template === 'object' ? base.template : null,
          courseName: String(base.courseName || ''), globalImageStyle: String(base.globalImageStyle || ''), scope: {...base.scope, lessonNumber},
          resumedFrom: payload.resumeRunId ? Number(payload.resumeRunId) : null,
        },
        idempotencyKey: `imagerun:${notebookId}`,
        scope: { notebookId, lessonNumber, stage: 'images' },
        maxAttempts: 1,
      });
      return { success: true, data: { runId: job.id, reused, total: pages.length } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:imageBatchRunStatus', async (event, payload = {}) => {
    try {
      const ja = jobsApi();
      if (!ja) return { success: true, data: { status: 'unsupported' } };
      const notebookId = Number(payload.notebookId);
      const j = payload.runId ? await ja.get(Number(payload.runId)) : await ja.latest({ notebookId, channel: RUN_CHANNEL });
      if (payload.runId && (!j || j.channel!==RUN_CHANNEL || Number(j.payload?.notebookId)!==notebookId))
        return {success:false,error:'未找到本课程的配图任务。'};
      if (!j) return { success: true, data: { status: 'idle' } };
      const total = j.payload && Array.isArray(j.payload.pages) ? j.payload.pages.length : 0;
      const doneIds = (j.checkpoint && j.checkpoint.donePageIds) || [];
      const failed = Number(j.progress?.failCount) || 0;
      const status = j.status === 'done' && failed ? (doneIds.length ? 'partial' : 'failed') : j.status;
      return { success: true, data: { runId: j.id, status, cancelRequested: Boolean(j.cancelRequested), progress: j.progress || null, error: j.error || j.result?.error || j.progress?.failed?.[0]?.error || '', total, remaining: Math.max(0, total - doneIds.length), scope: (j.payload && j.payload.scope) || null, finishedAt: j.finishedAt } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:imageBatchRunCancel', async (event, payload = {}) => {
    try {
      const ja = jobsApi();
      if (!ja) return { success: false, error: '本环境没有服务器端配图' };
      const j = payload.runId ? await ja.get(Number(payload.runId)) : await ja.latest({ notebookId: Number(payload.notebookId), channel: RUN_CHANNEL, live: true });
      if (!j) return { success: true, data: { cancelled: false } };
      if (j.channel !== RUN_CHANNEL || Number(j.payload?.notebookId) !== Number(payload.notebookId)) return { success: false, error: '配图运行单与课程不匹配' };
      if (!['queued', 'running'].includes(j.status)) return { success: true, data: { cancelled: false, runId: j.id } };
      await ja.cancel(j.id);
      return { success: true, data: { cancelled: true, runId: j.id } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle(RUN_CHANNEL, async (event, payload = {}) => {
    const { db, app } = getDeps();
    const jb = event && event.__job;
    const notebookId = Number(payload.notebookId);
    if (!db || !(notebookId > 0)) return { success: false, error: '配图运行单参数无效' };
    let pages = Array.isArray(payload.pages) ? payload.pages : [];
    try { pages = scopePages(pages, payload.scope); } catch (e) { return {success:false,error:e.message}; }
    if (payload.scope?.lessonPreflight) {
      const {confirmedGenerationPages}=require('../../services/lesson-visual-review-save');
      try { pages=await confirmedGenerationPages(db,notebookId,pages,payload.scope); }
      catch(e) {return {success:false,error:e.message};}
    } else {
      try { pages=await require('../../services/lesson-visual-review-save').gateStoredPages(db,notebookId,pages,{skipExisting:payload.scope?.skipExisting!==false}); }
      catch(e) {return {success:false,error:e.message};}
    }
    try { await require('../../services/visual-sample-review.service').allowBatch(db,notebookId,pages,payload.visualReceipts); }
    catch(e) { return { success:false,error:e.message }; }
    const cp = { donePageIds: [], ...((jb && jb.checkpoint) || {}) };
    const doneSet = new Set(completedKeys(cp, pages));
    const ja = jobsApi();
    const ev = (type, page, p) => { try { if (ja && typeof ja.runEvent === 'function') void ja.runEvent({ type, lessonNumber: Number(page && page._lessonNumber) || null, payload: { stage: 'images', pageNumber: page && page.pageNumber, ...(p || {}) } }); } catch (_) { /* best-effort */ } };
    const shouldStop = () => Boolean(jb && typeof jb.isCancelled === 'function' && jb.isCancelled());
    const courseName = payload.courseName || ((await db.getNotebookById(notebookId)) || {}).name || '课程';
    let outDir = '';
    try { outDir = path.join(app.getPath('userData'), 'generated-composites', String(notebookId)); } catch (_) { outDir = ''; }
    const touchedLessons = new Set();
    let state = null; let last = 0; let pending = null;
    const progressOf = () => {
      const s = state || { done: [], failed: [], active: [] };
      const done = doneSet.size; const failCount = s.failed.length;
      return { kind: 'images', step: done + failCount, total: pages.length, text: s.pausedReason || `配图已完成 ${done}/${pages.length}${failCount ? ` · 失败 ${failCount}` : ''}`, pausedReason:s.pausedReason || '', doneCount: done, failCount, failed: s.failed.slice(-50), active: s.active.length, retry: s.retry || null };
    };
    const flush = async () => { if (jb && typeof jb.setProgress === 'function') { try { await jb.setProgress(progressOf()); } catch (_) { /* ignore */ } } };
    const bump = () => { const now = Date.now(); if (now - last > 800) { last = now; void flush(); } else if (!pending) { pending = setTimeout(() => { pending = null; last = Date.now(); void flush(); }, 900); } };
    const saveCp = async () => { if (jb && typeof jb.setCheckpoint === 'function') { try { await jb.setCheckpoint({ donePageIds: [...doneSet], pageKeyVersion: 2 }); } catch (_) { /* ignore */ } } };
    const childEvent = () => ({ __job: jb ? { id: jb.id, attempt: jb.attempt, checkpoint: null, setProgress: async () => {}, setCheckpoint: async () => {}, isCancelled: () => shouldStop() } : undefined });

    ev('started', null, { total: pages.length, resumed: doneSet.size > 0, scope: payload.scope || null });
    await flush();
    state = await scheduleImages(pages, {
      hooks: {
        onState: (s) => { state = s; },
        isDone: (id) => doneSet.has(String(id)),
        shouldStop,
        onEvent: (type, page, p) => { ev(type, page, p); bump(); },
        runPage: async (page) => {
          const r = await invokeHandlerWithEvent('v2:generatePptPageCandidates', childEvent(), {
            notebookId, lessonNumber:Number(page._lessonNumber) || null, templateKey: payload.templateKey, courseName, page, batchVisualReview:true,visualReceipts:payload.visualReceipts,globalImageStyle:payload.globalImageStyle,
          });
          if (!r || !r.success) return { ok: false, error: (r && r.error) || '出图失败' };
          const got = (r.data && r.data.page) || {};
          const imagePath = got.imagePath || ''; const imageUrl = got.imageUrl || '';
          if (!imagePath && !imageUrl) return { ok: false, error: '出图成功但没有图片路径' };
          const merged = { ...page, ...got };
          let compositeImagePath = '';
          // The same saved reference theme used by image generation drives composition.
          const refs = (await db.getWorkflowState(notebookId))?.pptExternalReferences || [];
          const template = require('../../../shared/reference-theme').templateFromRefs(refs);
          if (merged.needImage !== false && imagePath && outDir) compositeImagePath = await composite.compositeOnServer({ page: merged, template, imagePath, outDir });
          const wb = await writeback.patchPptPage(db, { notebookId, lessonNumber: page._lessonNumber, pageId: page.id, pageNumber: page.pageNumber, patch: { imagePath, imageUrl, imageProvider: got.imageProvider || '', imageEndpointId: got.imageEndpointId || '', imagePrompt: page.imagePrompt, compositeImagePath, imageSource: got.imageSource === 'diagram' ? 'diagram' : '' } });
          if (!wb.ok) ev('note', page, { text: `第 ${page.pageNumber} 页图已生成，但写回课件失败：${wb.reason}（刷新后会按图片库补回）` });
          // 2026-10-02 图内文字检测：重画一次后图里仍有字 → 记一条提醒（图照常写回，老师可改提示词后单页重画）
          const tc = r.data && r.data.textCheck;
          if (tc && tc.stillText) ev('note', page, { text: `第 ${page.pageNumber} 页图里仍有字「${(tc.textsAfter && tc.textsAfter.length ? tc.textsAfter : tc.texts || []).join('、')}」（已自动重画一次），建议改提示词后单页重画` });
          doneSet.add(pageKey(page));
          if (Number(page._lessonNumber) > 0) touchedLessons.add(Number(page._lessonNumber));
          await saveCp();
          return { ok: true, composite: Boolean(compositeImagePath) };
        },
      },
    });
    if (pending) { clearTimeout(pending); pending = null; }
    await flush();
    // 配图后按节重新归档课程库（原来页面端 archiveTouchedLessons 做的事）
    let archiveNote = '';
    if (touchedLessons.size) {
      try {
        const ar = await invokeHandler('v2:archivePptLessons', { notebookId, lessons: [...touchedLessons].sort((a, b) => a - b) });
        if (ar && ar.success === false) archiveNote = `课件重新归档失败：${ar.error || '未知'}`;
        else if (ar && ar.data && Array.isArray(ar.data.failed) && ar.data.failed.length) archiveNote = `第 ${ar.data.failed.map((f) => f.lessonNumber).join('、')} 节重新归档失败`;
      } catch (e) { archiveNote = '课件重新归档异常：' + e.message; }
    }
    const status = state.aborted ? 'cancelled' : (state.failed.length ? 'done_with_notes' : 'done');
    ev('finished', null, { status, done: doneSet.size, failed: state.failed.length, archiveNote });
    if (state.pausedReason) throw Object.assign(new Error(`配图已暂停：${state.pausedReason}。已完成 ${doneSet.size}/${pages.length}，${state.failed[0]?.error || ''}`), {retryable:false});
    if (!state.aborted && state.failed.length && !doneSet.size) throw Object.assign(new Error(`配图全部失败（${state.failed.length}/${pages.length}）：${state.failed[0].error}`), { retryable: false });
    if (!state.aborted && state.failed.length) return { success: false, noRetry: true, error: `配图部分失败：${doneSet.size}/${pages.length}成功，${state.failed.length}失败；${state.failed[0].error}`, data: { status, done: doneSet.size, total: pages.length, failed: state.failed, archiveNote } };
    return { success: true, data: { status, done: doneSet.size, total: pages.length, failed: state.failed, aborted: state.aborted, archiveNote } };
  });

  // 2026-10-02 图内文字检测·只读体检：查某节已有配图里有没有画出字（不重画、不写库；每张图 1 次视觉调用）。
  //   用途：上线后拿第 1 节已知答案的 13 张图核准确率；老师也可用来找存量课件里的问题图。
  ipcMain.handle('v2:imageTextCheckLesson', async (event, payload = {}) => {
    try {
      const { db } = getDeps();
      const notebookId = Number(payload.notebookId); const lessonNumber = Number(payload.lessonNumber);
      if (!db || !notebookId || !lessonNumber) return { success: false, error: 'notebookId / lessonNumber 无效' };
      const itc = require('../../services/image-text-check.service');
      const art = await writeback.outlineFor(db, notebookId, lessonNumber);
      if (!art) return { success: false, error: `第 ${lessonNumber} 节还没有课件` };
      // 2026-10-03：课件 outline 里本身常不存图路径，图是读取时从页图记录回贴的——与课件读取同一份回贴（attachPptPageImages）
      const rawPages = (art.content && (art.content.pptPages || art.content.pages)) || [];
      const pages = (await require('../../v2/ppt-page-image-resolver').attachPptPageImages(db, notebookId, rawPages, lessonNumber))
        .filter((p) => p && p.imagePath && p.imageSource !== 'diagram');
      const aiClient = await itc.visionClientFor(db);
      if (!aiClient) return { success: false, error: '未配置视觉模型（文本类 Endpoint）' };
      const out = [];
      for (const p of pages.slice(0, 60)) {
        const r = await itc.checkImageForText(p.imagePath, { aiClient });
        out.push({ pageNumber: p.pageNumber, title: p.title || '', checked: r.checked, hasText: r.hasText, texts: r.texts, error: r.error || '' });
      }
      return { success: true, data: { lessonNumber, pages: out } };
    } catch (e) { return { success: false, error: (e && e.message) || String(e) }; }
  });
}

module.exports = { register, scheduleImages, RUN_CHANNEL, RETRYABLE, WAITS_S, MAX_ATTEMPTS, LANES };
