'use strict';
/**
 * course-flow-segments.js — 课程会话的"段"（2026-09-29 课程会话重构 B1 骨架 → B2 业务体）
 *
 * 一段 = 一张 v2:courseFlowStep 单（Worker 领走跑），段结束由 course-flow.handlers 在一个事务里推进会话并登记下一段。
 * 段体签名：async (sctx) => { ok, error?, noRetry?, summary?, patch?, segmentsLog? }
 *   sctx = { db, job, flow, activity, kind, stage, checkpoint, setCheckpoint(patch), isCancelled(), log(type, payload), setProgress(p) }
 *   patch（可选，与转移同一事务落库）：{ requiredActionItems?, requiredAction?（仅失败时覆盖，如 fix_refs）, sampleLesson?, sampleSnapshot? }
 *
 * B2 五种段（方案 §3 / §5 B2）——全部进程内调**现有** handler（invokeHandler / invokeHandlerWithEvent，不复制生成逻辑）：
 *   blueprint_gen    v2:autoPathRun{target:'ppt'}：只铺进度表 + 全部设计（upstreamStages('ppt') = schedule, design；零课件 / 讲稿调用）
 *   blueprint_revise 指定节 generateDesign{teacherInstruction} → reviewStageBatch → 只确认 ok → 打标
 *   sample           样章节按环节顺序（stage-graph 拓扑序）ppt →（配图，plan.withImages 才跑）→ lecture → quiz → homework → video，
 *                    每环节进程内调 v2:batchRun{stage, items:[样章], fix:true}
 *   batch            一个环节一段：items = 剩余节次（每次从产物推出：该环节该节没有已确认产物、且本节上游已确认）
 *   rework           重做某节某件 + 本节内下游。D2（2026-09-30）起任何环节都可带一句话：Act 先把这句话写成按节的生效偏好
 *                    （lessonScope=[该节]、stages=[该环节]），重做时各生成链经 contextInjectionText 的偏好块自然带上——本文件不改、生成器签名不改；
 *                    设计另外照旧把这句话当 teacherInstruction（两处一致）
 * 断点（方案 §1 batch-run 坑）：每个环节的 v2:batchRun 拿到的是自己的子断点 checkpoint.stages[stage]——ppt 的 done 不会让 lecture 跳过；
 *   复核 / 确认 / 打标的后处理记在 checkpoint.post[stage]。Worker 被杀 → 重领后原样带回，已完成的节不重做。
 * 纪律（H10 / H11 / 方案 §2.3）：会话不拥有产物；只经现有确认 handler 写 confirmed（零直写 confirmed）；复核不是 ok 的一律不确认，
 *   打 pendingConfirm 留给老师；讲稿走 batch-step 讲稿单（未经审核 REVIEW_SKIPPED → 留草稿），本文件零"知情跳过 / 强制确认"字面量（门禁静态断言）；
 *   课件重做走完整的课件整节单（规划 → 确认），不走空页面保存（那是"清空重做"，会多扣 30 Credit）。
 */
const crypto = require('crypto');
const { SEGMENT_KINDS, DEFAULT_STAGES } = require('./course-flow-machine');
const { upstreamStages, downstreamStages } = require('./stage-graph');
const { STAGE_ORDER, STAGE_PRIMARY_TYPE } = require('./contracts');
const outcomeLib = require('./course-flow-outcome');
const tm = require('../../shared/teaching-mode');
const { invokeHandler, invokeHandlerWithEvent } = require('../ipc/_invoke');
const { checkPptReferenceGate, persistedPptTemplateKey, GATE_CODE } = require('../services/ppt-reference-gate.service');

const ap = () => require('../ipc/v2/autopath.handlers');      // 懒加载：autopath → flow-store → machine，避免循环 require 拿到半初始化的 exports
const bs = () => require('../ipc/v2/batch-step.handlers');
const LESSON_CONCURRENCY = Math.max(1, Number(process.env.YUKE_LESSON_CONCURRENCY) || 4);

/** 复核后才确认的环节（设计 / 测验 / 作业 / 微课的整节单只存草稿）→ 用哪个现有确认 handler、怎么传参 */
const CONFIRM_SPEC = {
  design: { channel: 'v2:confirmDesign', args: (nb, a) => ({ notebookId: nb, artifactId: Number(a.id) }) },
  quiz: { channel: 'v2:quizConfirm', args: (nb, a) => ({ notebookId: nb, quizId: Number(a.id) }) },
  homework: { channel: 'v2:homeworkConfirm', args: (nb, a) => ({ notebookId: nb, homeworkId: Number(a.id) }) },
  video: { channel: 'v2:confirmMicroVideo', args: (nb, a) => ({ notebookId: nb, artifactId: Number(a.id) }) },
};
const REVIEW_THEN_CONFIRM = Object.keys(CONFIRM_SPEC);

const impls = new Map();

/** 空段：立即完成（B1 骨架；门禁用 setSegmentImpl(kind, emptySegment) 把段换成空段测账本） */
async function emptySegment() { return { ok: true, empty: true, summary: '空段' }; }

/**
 * 按节 / 件推进并记断点（B1 保留的通用工具）：已在 checkpoint.done 里的跳过；每完成一个立刻写断点。
 * @returns {{ stopped:boolean, done:string[], ran:string[] }}
 */
async function forEachSection(ids, fn, sctx) {
  const done = new Set(((sctx && sctx.checkpoint && sctx.checkpoint.done) || []).map(String));
  const ran = [];
  for (const id of (Array.isArray(ids) ? ids : [])) {
    const key = String(id);
    if (done.has(key)) continue;
    if (sctx && typeof sctx.isCancelled === 'function' && sctx.isCancelled()) return { stopped: true, done: [...done], ran };
    await fn(id);
    done.add(key); ran.push(key);
    if (sctx && typeof sctx.setCheckpoint === 'function') await sctx.setCheckpoint({ done: [...done] });
  }
  return { stopped: false, done: [...done], ran };
}

// ── 产物读取（零 AI）─────────────────────────────────────────────────────────
const isLive = (a) => a && a.status !== 'deleted';
function lessonNumberOf(a) {
  const m = (a && a.metadata) || {};
  return Number(m.lessonNumber) || Number(m.lessonContext && m.lessonContext.lessonNumber) || Number(a && a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber) || 0;
}
/** 该节该环节最新一份（不论是否确认）——后处理打标 / 草稿定位用 */
async function latestArtifact(db, notebookId, stage, ln) {
  const type = STAGE_PRIMARY_TYPE[stage];
  return ((await db.listArtifacts({ notebookId })) || []).filter((a) => isLive(a) && a.type === type && a.stage === stage && lessonNumberOf(a) === Number(ln))
    .sort((a, b) => (ap().newerArtifact(a, b) ? -1 : 1))[0] || null;   // 按创建时间（产物 id 带 0~9999 随机抖动，不能按 id 比新旧）
}
/** 计划里的环节按 stage-graph 拓扑序（STAGE_ORDER）排：样章 / 重做都按这个顺序跑，保证上游先于下游 */
function orderedStages(stages) {
  return STAGE_ORDER.filter((s) => (Array.isArray(stages) ? stages : []).includes(s));
}
const planStagesOf = (flow) => (flow && flow.plan && Array.isArray(flow.plan.stages) ? flow.plan.stages : DEFAULT_STAGES.slice());
/** 本节要做 stage 前，本节在计划内的上游是否都已确认 */
function upstreamMissing(stage, ln, planStages, confirmed) {
  return upstreamStages(stage).filter((u) => planStages.includes(u) && !(confirmed[u] && confirmed[u].has(Number(ln))));
}
async function confirmedMaps(db, notebookId, stages) {
  const out = {};
  for (const st of stages) out[st] = await ap().confirmedByLesson(db, notebookId, st);
  return out;
}

// ── 打标：metadata.autoPath = { target:'flow', flowId, jobId, reviewed:false }（照抄目标直达设计段做法；报告闸 hasUnreviewedAutoPath 据此拦）──
async function tag(db, artifactId, sx, extra = {}) {
  try {
    const a = await db.getArtifactById(Number(artifactId));
    if (!a) return;
    await db.updateArtifact(Number(artifactId), { metadata: { ...(a.metadata || {}), autoPath: { target: 'flow', flowId: sx.flow.id, jobId: sx.job ? sx.job.id : null, at: new Date().toISOString(), reviewed: false, ...extra } } });
  } catch (e) { sx.log('flow.tag_error', { artifactId, error: e.message }); }
}

/**
 * 课件一节的请求体：服务器按库构造（2026-09-29 A 批同做法：模板 / 配图风格 / 版式模式 / 参考一律读库里老师确认过的）。
 * 字段集与页面端 src/renderer/src/v2/workbench/batch-step.js · pptBatchStepPayload 一致（门禁静态比对）。
 */
function pptPayloadFromDb({ notebookId, lessonNumber, courseName, wf, notebook, templateKey, refs }) {
  const w = wf || {};
  return {
    notebookId, lessonNumber, courseName: courseName || '课程',
    templateKey: templateKey || 'reference', textDraftOnly: false, imageQuality: 'medium', mainAccentColor: '',
    imageStylePreset: w.pptImageStylePreset || 'flat', styleMode: tm.resolvePptStyleMode(w, notebook || {}),
    externalReferences: (Array.isArray(refs) ? refs : []).map(({ imageBase64, ...x }) => x),   // eslint-disable-line no-unused-vars
  };
}

/** 段上下文：每段一份（db / 课程 / 断点 / 事件），各环节共用 */
async function makeSx(sctx) {
  const db = sctx.db;
  const flow = sctx.flow;
  const notebook = (await db.getNotebookById(flow.notebookId)) || {};
  const cp = { stages: {}, post: {}, extra: {}, ...(sctx.checkpoint || {}) };
  const saveCp = async () => { if (typeof sctx.setCheckpoint === 'function') { try { await sctx.setCheckpoint({ stages: cp.stages, post: cp.post, extra: cp.extra }); } catch (_) { /* 断点写不上：重领时这一步会重做（handler 可重入） */ } } };
  return {
    db, flow, job: sctx.job || null, notebook, notebookId: flow.notebookId, courseName: notebook.name || '课程', cp, saveCp,
    isCancelled: () => Boolean(typeof sctx.isCancelled === 'function' && sctx.isCancelled()),
    log: (type, payload) => { try { if (typeof sctx.log === 'function') void sctx.log(type, payload); } catch (_) { /* best-effort */ } },
    setProgress: (p) => { try { if (typeof sctx.setProgress === 'function') void sctx.setProgress({ kind: 'flow', segment: sctx.kind, ...(p || {}) }); } catch (_) { /* ignore */ } },
  };
}

/** 给子 handler 的"子单"：进度写进段单，断点存在 checkpoint[slot][key]（不覆盖段单自己的断点，也不串到别的环节） */
function childEvent(sx, slot, key) {
  const jb = sx.job;
  if (!jb) return {};
  return {
    __job: {
      id: jb.id, attempt: jb.attempt,
      checkpoint: (sx.cp[slot] && sx.cp[slot][key]) || null,
      setProgress: async (p) => { sx.setProgress({ stage: key, text: p && p.text }); },
      setCheckpoint: async (o) => { sx.cp[slot] = { ...(sx.cp[slot] || {}), [key]: { ...((sx.cp[slot] || {})[key] || {}), ...(o || {}) } }; await sx.saveCp(); },
      isCancelled: () => sx.isCancelled(),
    },
  };
}

/** 各环节一节的请求体（与页面端各 Stage 的 serverRun.item 同字段；课件由服务器按库构造） */
async function itemPayload(sx, stage, ln, { ppt = null, redo = false } = {}) {
  const { db, notebookId } = sx;
  if (stage === 'ppt') {
    const payload = pptPayloadFromDb({ notebookId, lessonNumber: ln, courseName: sx.courseName, wf: ppt.wf, notebook: sx.notebook, templateKey: ppt.templateKey, refs: ppt.refs });
    // A teacher-requested rework covers this lesson only; ordinary batch runs keep delivered slides.
    return redo ? {...payload,reworkLessonNumber:ln} : payload;
  }
  const design = await bs().confirmedDesignFor(db, notebookId, ln);
  const meta = design ? bs().lessonMetaFromDesign(design) : null;
  const topic = (meta && meta.topic) || '';
  if (stage === 'lecture') {
    if (!meta) return { __blocked: `第 ${ln} 节没有已确认教学设计` };
    const existing = await latestArtifact(db, notebookId, 'lecture', ln);
    // 2026-10-04 讲稿专题讲义：页面手动批量停在待确认；课程会话托管沿用「整节单确认（未经审核留草稿）」——显式带 autoConfirm
    return { lessonMeta: meta, autoConfirm: true, ...(existing && (redo || existing.confirmed !== true) ? { lessonId: Number(existing.id) } : {}) };
  }
  if (stage === 'quiz' || stage === 'homework') return { topic };
  if (stage === 'video') return { courseName: sx.courseName, videoTopic: topic };
  return {};
}

/**
 * 跑一个环节（样章 / 批量 / 重做共用）：进程内 v2:batchRun{stage, items, fix:true}（子断点 checkpoint.stages[stage]）→ 后处理：
 *   课件候选待人工确认；讲稿按现有审核结果确认或标记 pendingConfirm；
 *   设计 / 测验 / 作业 / 微课：reviewStageBatch → 只确认 ok → 打标；不是 ok 的打 pendingConfirm（零 confirm）。
 * @returns {{ ok:boolean, hard?:{code,error,missing?,noRetry}, done:number[], failed:Array, pending:Array, stopped?:boolean }}
 */
async function runStage(sx, stage, lessons, { redo = false } = {}) {
  const { db, notebookId } = sx;
  const out = { ok: true, done: [], failed: [], pending: [], stopped: false };
  const list = [...new Set((Array.isArray(lessons) ? lessons : []).map(Number).filter((n) => n > 0))].sort((a, b) => a - b);
  if (!list.length) return out;
  let pptCtx = null;
  if (stage === 'ppt') {
    const wf = (await db.getWorkflowState(notebookId)) || {};
    const gate = await checkPptReferenceGate(db, notebookId, { notebook: sx.notebook, wf });
    if (!gate.ok) return { ...out, ok: false, hard: { code: gate.code || GATE_CODE, error: gate.error, missing: gate.missingLabels || [], noRetry: true } };
    pptCtx = { wf, refs: gate.refs, templateKey: wf.pptTemplateKey || await persistedPptTemplateKey(db, notebookId, 'reference') };
  }
  const items = [];
  const awaitingConfirm = new Set();
  for (const ln of list) {
    const pl = await itemPayload(sx, stage, ln, { ppt: pptCtx, redo });
    if (pl && pl.__blocked) { out.failed.push({ lessonNumber: ln, stage, error: pl.__blocked }); continue; }
    items.push({ lessonNumber: ln, payload: pl });
  }
  if (items.length) {
    sx.setProgress({ stage, text: `${stage}：第 ${items.map((i) => i.lessonNumber).join('、')} 节` });
    sx.log('flow.stage.start', { stage, lessons: items.map((i) => i.lessonNumber), redo });
    const r = await invokeHandlerWithEvent('v2:batchRun', childEvent(sx, 'stages', stage), {
      notebookId, stage, items, fix: true, concurrency: Math.min(LESSON_CONCURRENCY, items.length), courseName: sx.courseName,
    });
    if (!r || r.success === false) {
      const code = (r && r.code) || '';
      const missing = (r && r.data && Array.isArray(r.data.missing)) ? r.data.missing : [];
      return { ...out, ok: false, hard: { code, error: (r && r.error) || `${stage} 批量失败`, missing, noRetry: code === GATE_CODE } };
    }
    const d = r.data || {};
    for (const ln of d.awaitingConfirm || []) awaitingConfirm.add(Number(ln));
    if (d.aborted) return { ...out, stopped: true };
    const want = new Set(items.map((i) => i.lessonNumber));
    out.done = (Array.isArray(d.done) ? d.done : []).map(Number).filter((n) => want.has(n));
    for (const f of (Array.isArray(d.failed) ? d.failed : [])) if (want.has(Number(f.lessonNumber))) out.failed.push({ lessonNumber: Number(f.lessonNumber), stage, error: String(f.error || '失败') });
  }
  // ── 后处理（断点 checkpoint.post[stage]：重领后不重复确认 / 打标）──
  const postDone = new Set(((sx.cp.post || {})[stage] || []).map(Number));
  const markPost = async (ln) => { postDone.add(ln); sx.cp.post = { ...(sx.cp.post || {}), [stage]: [...postDone] }; await sx.saveCp(); };
  const touched = [...new Set([...out.done, ...out.failed.map((f) => f.lessonNumber)])].sort((a, b) => a - b);
  let review = null;
  if (REVIEW_THEN_CONFIRM.includes(stage) && out.done.some((ln) => !postDone.has(ln))) {
    const rv = await invokeHandler('v2:reviewStageBatch', { notebookId, stage });
    review = new Map(((rv && rv.success && rv.data && Array.isArray(rv.data.items)) ? rv.data.items : []).map((it) => [Number(it.lessonNumber), it]));
  }
  for (const ln of touched) {
    if (postDone.has(ln)) continue;
    const failedHere = out.failed.find((f) => f.lessonNumber === ln);
    const art = await latestArtifact(db, notebookId, stage, ln);
    if (!art) { await markPost(ln); continue; }
    if (failedHere) {   // 生成失败 / 讲稿未经审核留草稿：有草稿就打 pendingConfirm，老师在样章 / 验收里看得到
      if (art.confirmed !== true) { await tag(db, art.id, sx, { pendingConfirm: true, reason: failedHere.error.slice(0, 200) }); out.pending.push({ lessonNumber: ln, stage, reason: failedHere.error }); }
      await markPost(ln); continue;
    }
    if (stage === 'ppt' && awaitingConfirm.has(ln) && art.confirmed !== true) {
      const reason = '课件候选已保存，等待审阅确认';
      await tag(db, art.id, sx, { pendingConfirm: true, reason });
      out.pending.push({ lessonNumber: ln, stage, reason });
    } else if (REVIEW_THEN_CONFIRM.includes(stage)) {
      const it = review && review.get(ln);
      if (it && it.status === 'ok' && Number(it.artifactId) === Number(art.id)) {
        const spec = CONFIRM_SPEC[stage];
        const c = await invokeHandler(spec.channel, spec.args(notebookId, art));
        if (c && c.success) await tag(db, art.id, sx);
        else { await tag(db, art.id, sx, { pendingConfirm: true, reason: `确认失败：${(c && c.error) || '未知'}` }); out.pending.push({ lessonNumber: ln, stage, reason: `确认失败：${(c && c.error) || '未知'}` }); }
      } else {
        const why = it ? `复核 ${it.status}` : '复核没有结论';
        await tag(db, art.id, sx, { pendingConfirm: true, reason: why });
        out.pending.push({ lessonNumber: ln, stage, reason: why });
      }
    } else if (art.confirmed === true) {
      await tag(db, art.id, sx);
    } else {
      // 整节单已确认过，但 AI 先修（fix:true）按「AI 先修老师批」把它落回未确认（status=edited）——真 API 实测讲稿就是这样。
      //   这里只经该环节现有的确认 handler 再确认一次（讲稿走 v2:lessonConfirm 自带审核闸，未经审核仍留草稿；零"知情跳过"）
      const rc = await reconfirmAfterFix(sx, stage, art, ln, pptCtx);
      if (rc.ok) await tag(db, rc.artifactId || art.id, sx);
      else { await tag(db, art.id, sx, { pendingConfirm: true, reason: rc.error }); out.pending.push({ lessonNumber: ln, stage, reason: rc.error }); }
    }
    await markPost(ln);
  }
  sx.log('flow.stage.done', { stage, done: out.done, failed: out.failed.map((f) => f.lessonNumber), pending: out.pending.map((p) => p.lessonNumber) });
  return out;
}

/** AI 先修把课件 / 讲稿落回未确认后，经现有确认 handler 再确认（课件：v2:confirmPptStage 同一套整节确认；讲稿：v2:lessonConfirm 带审核闸） */
async function reconfirmAfterFix(sx, stage, art, ln, pptCtx) {
  const { db, notebookId } = sx;
  if (stage === 'lecture') {
    const c = await invokeHandler('v2:lessonConfirm', { notebookId, lessonId: Number(art.id) });
    if (c && c.success) return { ok: true, artifactId: Number(art.id) };
    return { ok: false, error: c && c.code === 'REVIEW_SKIPPED' ? `AI 先修后未经审核（${(c.gate && c.gate.skipReason) || ''}），留草稿给老师` : `AI 先修后再确认失败：${(c && c.error) || '未知'}` };
  }
  if (stage === 'ppt') {
    const c0 = art.content || {};
    const pages = Array.isArray(c0.pptPages) ? c0.pptPages : (Array.isArray(c0.pages) ? c0.pages : []);
    if (!pages.length) return { ok: false, error: 'AI 先修后课件为空，未确认' };
    const lc = c0.lessonContext || { lessonNumber: ln };
    const c = await invokeHandler('v2:confirmPptStage', { notebookId, pptPages: pages, templateKey: c0.templateKey || (pptCtx && pptCtx.templateKey) || 'reference', lessonContext: { ...lc, lessonNumber: ln } });
    if (!c || !c.success) return { ok: false, error: `AI 先修后再确认失败：${(c && c.error) || '未知'}` };
    const after = (await ap().confirmedByLesson(db, notebookId, 'ppt')).get(Number(ln));
    return after ? { ok: true, artifactId: Number(after.id) } : { ok: false, error: 'AI 先修后再确认没生效' };
  }
  return { ok: false, error: '未确认' };
}

/**
 * B3 拍板①：验收「我看过了，全部确认」对黄草稿（复核只有 warn、还没确认）的确认——只经该环节现有确认 handler：
 *   设计 / 测验 / 作业 / 微课 = CONFIRM_SPEC；讲稿 = v2:lessonConfirm（自带审核闸，未经审核照样拒）；课件 = v2:confirmPptStage 整节确认。
 *   零强制确认、零"知情跳过审核"（门禁静态断言）；红项根本到不了这里（acceptItems 守卫 selectedNoRed）。
 */
async function confirmDraft(db, notebookId, stage, artifactId) {
  const art = await db.getArtifactById(Number(artifactId));
  if (!art || art.status === 'deleted') return { ok: false, error: '草稿不存在（可能已被删除）' };
  const ln = lessonNumberOf(art);
  const spec = CONFIRM_SPEC[stage];
  if (spec) {
    const c = await invokeHandler(spec.channel, spec.args(notebookId, art));
    return c && c.success ? { ok: true, artifactId: Number(art.id) } : { ok: false, error: `确认失败：${(c && c.error) || '未知'}` };
  }
  if (stage === 'lecture' || stage === 'ppt') {
    let pptCtx = null;
    if (stage === 'ppt') { const wf = (await db.getWorkflowState(notebookId)) || {}; pptCtx = { templateKey: wf.pptTemplateKey || await persistedPptTemplateKey(db, notebookId, 'reference') }; }
    const r = await reconfirmAfterFix({ db, notebookId }, stage, art, ln, pptCtx);
    return r.ok ? r : { ok: false, error: String(r.error || '确认失败').replace(/^AI 先修后/, '') };
  }
  return { ok: false, error: `不支持确认的环节：${stage}` };
}

/** 配图（拍板①：样章默认不配，plan.withImages === true 才跑）：进程内 v2:imageBatchRun，按该节已确认课件需要配图的页 */
async function runImages(sx, ln) {
  const { db, notebookId } = sx;
  const ppt = (await ap().confirmedByLesson(db, notebookId, 'ppt')).get(Number(ln));
  const pages = ((ppt && ppt.content && (Array.isArray(ppt.content.pptPages) ? ppt.content.pptPages : ppt.content.pages)) || [])
    .filter((p) => p && p.needImage !== false)
    .map((p, i) => ({ ...p, id: String(p.id || `ppt-page-${i + 1}`), _lessonNumber: Number(ln) }));
  if (!pages.length) return { ok: true, skipped: true };
  const r = await invokeHandlerWithEvent('v2:imageBatchRun', childEvent(sx, 'extra', 'images' + ln), {
    notebookId, pages, templateKey: (ppt.content && ppt.content.templateKey) || '', courseName: sx.courseName, scope: { lessons: [Number(ln)], by: 'flow' },
  });
  sx.log('flow.images', { lessonNumber: ln, ok: Boolean(r && r.success), pages: pages.length });
  return { ok: Boolean(r && r.success), error: r && r.error };
}

/** 教学设计重做（蓝图一句话改 / steer 设计）：generateDesign{teacherInstruction} → 复核 → 只确认 ok → 打标 */
async function redoDesign(sx, ln, instruction, { draftOnly = false } = {}) {
  const { db, notebookId } = sx;
  const rows = await ap().scheduleRows(db, notebookId);
  const row = rows.find((r) => Number(r.session) === Number(ln));
  if (!row) return { ok: false, error: `进度表里没有第 ${ln} 次课` };
  let lessonMeta;
  try { lessonMeta = ap().lessonFormFromRow(row); } catch (e) { return { ok: false, error: e.message }; }
  const g = await invokeHandler('v2:generateDesign', { notebookId, courseName: sx.courseName, lessonMeta, teacherInstruction: String(instruction || '').trim() });
  if (!g || !g.success) return { ok: false, error: `第 ${ln} 节教学设计生成失败：${(g && g.error) || '未知'}` };
  const artifactId = Number(g.data && g.data.artifactId);
  const rv = await invokeHandler('v2:reviewStageBatch', { notebookId, stage: 'design' });
  const it = ((rv && rv.success && rv.data && rv.data.items) || []).find((x) => Number(x.artifactId) === artifactId) || null;
  if (!it || it.status !== 'ok') {
    await tag(db, artifactId, sx, { pendingConfirm: true, reason: it ? `复核 ${it.status}` : '复核没有结论' });
    return { ok: false, pending: true, error: `第 ${ln} 节教学设计复核未过（${it ? it.status : '无结论'}），没有自动确认` };
  }
  if (draftOnly) {
    await tag(db, artifactId, sx, { pendingConfirm: true });
    return { ok: true, pending: true, artifactId };
  }
  const c = await invokeHandler('v2:confirmDesign', { notebookId, artifactId });
  if (!c || !c.success) { await tag(db, artifactId, sx, { pendingConfirm: true, reason: '确认失败' }); return { ok: false, error: `确认失败：${(c && c.error) || '未知'}` }; }
  await tag(db, artifactId, sx);
  return { ok: true, artifactId };
}

/** 还有哪些节的教学设计没确认（蓝图待确认的缺项清单：复核不通过 / pendingConfirm / 没生成出来） */
async function blueprintProblems(db, notebookId) {
  const rows = await ap().scheduleRows(db, notebookId);
  const d = await ap().confirmedByLesson(db, notebookId, 'design');
  const out = [];
  for (const r of rows) {
    const ln = Number(r.session);
    if (d.has(ln) && !d.get(ln).dirty && d.get(ln).status !== 'review_needed') continue;
    const draft = await latestArtifact(db, notebookId, 'design', ln);
    const why = draft && draft.metadata && draft.metadata.autoPath && draft.metadata.autoPath.reason;
    out.push({ lessonNumber: ln, stage: 'design', status: draft ? 'pending' : 'missing', reason: why ? `复核未过（${why}）` : (draft ? '未确认' : '尚未生成') });
  }
  return { rows, items: out };
}

// ── 段体 ────────────────────────────────────────────────────────────────────
async function blueprintGen(sctx) {
  const sx = await makeSx(sctx);
  const r = await invokeHandlerWithEvent('v2:autoPathRun', childEvent(sx, 'extra', 'autopath'), { notebookId: sx.notebookId, target: 'design' });
  if (!r || r.success === false) return { ok: false, error: `蓝图铺路失败：${(r && r.error) || (r && r.data && r.data.error) || '未知'}` };
  const { rows, items: raw } = await blueprintProblems(sx.db, sx.notebookId);
  // 铺路没生成出来的节：把目标直达记下的失败原因带给老师（原来只说"没生成出来"）
  const steps = (r.data && Array.isArray(r.data.steps)) ? r.data.steps : [];
  const items = raw.map((it) => {
    const st = steps.filter((x) => x && x.stage === 'design' && Number(x.lessonNumber) === it.lessonNumber && x.ok === false).pop();
    return st && st.error && it.status === 'missing' ? { ...it, reason: `没生成出来：${String(st.error).slice(0, 200)}` } : it;
  });
  const minSession = rows.length ? Math.min(...rows.map((x) => Number(x.session))) : null;
  return {
    ok: true, summary: `进度表 ${rows.length} 节 · 设计待处理 ${items.length} 节`,
    patch: { requiredActionItems: items, ...(!(Number(sctx.flow.sampleLesson) > 0) && minSession ? { sampleLesson: minSession } : {}) },
  };
}

async function blueprintRevise(sctx) {
  const sx = await makeSx(sctx);
  const args = (sctx.activity && sctx.activity.args) || {};
  let lessons = (Array.isArray(args.lessonNumbers) ? args.lessonNumbers : (args.lessonNumber ? [args.lessonNumber] : [])).map(Number).filter((n) => n > 0);
  if (!lessons.length) lessons = (await blueprintProblems(sx.db, sx.notebookId)).items.map((x) => x.lessonNumber);
  const failures = { ...(sx.cp.extra?.lessonFailures || {}) };
  const done = new Set(((sx.cp.extra || {}).revised || []).map(Number));
  const existing = args.generateMissing ? await ap().confirmedByLesson(sx.db, sx.notebookId, 'design') : new Map();
  for (const ln of lessons) {
    if (done.has(ln)) continue;
    if (sx.isCancelled()) return { ok: false, error: 'cancelled' };
    try {
      const design = existing.get(ln);
      if (design && !design.dirty && design.status !== 'review_needed') {
        const nb = await sx.db.getNotebookById(sx.notebookId);
        require('../services/teaching-plan-contract.service').readLessonBlueprint(await sx.db.listArtifacts({ notebookId: sx.notebookId }), nb?.courseMaterials || [], ln);
      } else {
        const approval = sx.flow.plan?.blueprintApproval;
        if (approval && !(await require('../services/course-blueprint-approval.service').effectiveFlow(sx.db,sx.flow)).plan?.blueprintApproval) {
          throw Error('课程蓝图已经变更，请重新确认后生成教学设计。');
        }
        const result = await redoDesign(sx, ln, args.text, {draftOnly:Boolean(approval)});
        if (!result.ok) failures[ln] = result.error;
      }
    } catch (error) { failures[ln] = error.message; }
    done.add(ln);
    sx.cp.extra = { ...(sx.cp.extra || {}), revised: [...done], lessonFailures: failures };
    await sx.saveCp();
  }
  const { items } = await blueprintProblems(sx.db, sx.notebookId);
  for (const [id, reason] of Object.entries(failures)) {
    const entry = items.find(item => item.lessonNumber === Number(id));
    if (entry) entry.reason = reason;
    else items.push({ lessonNumber: Number(id), stage: 'design', status: 'failed', reason });
  }
  return { ok: true, summary: `本轮处理 ${lessons.length} 节，${Object.keys(failures).length} 节待处理`, patch: { requiredActionItems: items } };
}

/** 样章 / 重做共用：对一节按环节顺序跑 stages（上游没确认的环节判受阻并说清，不硬跑） */
async function runLessonChain(sx, ln, stages, { redo = false, withImages = false } = {}) {
  const planStages = planStagesOf(sx.flow);
  const problems = [];
  for (const st of stages) {
    if (sx.isCancelled()) return { stopped: true, problems };
    if (sx.flow.plan?.firstLessonOnly) {
      try {
        await require('../services/teaching-plan-contract.service').assertBlueprintUnchanged(sx.db, sx.notebookId, ln,
          { version: sx.flow.plan.blueprintVersion });
      } catch (error) {
        return { hard: { error: error.message, noRetry: true, blueprintChanged: true }, problems };
      }
    }
    const confirmed = await confirmedMaps(sx.db, sx.notebookId, planStages);
    const confirmedItem = confirmed[st]?.get(ln);
    if (!redo && confirmedItem && (!sx.flow.plan?.firstLessonOnly || !confirmedItem.dirty)) {
      sx.log('flow.stage.skip', { stage: st, lessonNumber: ln, reason: '已确认（从产物推出）' });
      continue;
    }
    const miss = upstreamMissing(st, ln, planStages, confirmed);
    if (miss.length) { problems.push({ lessonNumber: ln, stage: st, status: 'blocked', reason: `上游 ${miss.join('、')} 还没确认` }); continue; }
    if (!redo && sx.flow.plan?.firstLessonOnly) {
      const existing = await latestArtifact(sx.db, sx.notebookId, st, ln);
      if (existing && !existing.dirty && !existing.confirmed && existing.metadata?.autoPath?.pendingConfirm === true) {
        problems.push({ lessonNumber: ln, stage: st, status: 'pending', reason: '这份草稿已保存，请先审阅并确认。' });
        continue;
      }
    }
    const r = await runStage(sx, st, [ln], { redo });
    if (r.stopped) return { stopped: true, problems };
    if (!r.ok) return { hard: r.hard, problems };
    for (const f of r.failed) problems.push({ lessonNumber: f.lessonNumber, stage: st, status: 'failed', reason: f.error });
    for (const p of r.pending) if (!problems.some((x) => x.stage === st && x.lessonNumber === p.lessonNumber)) problems.push({ lessonNumber: p.lessonNumber, stage: st, status: 'pending', reason: p.reason });
    if (st === 'ppt' && withImages && r.done.includes(ln)) {
      const im = await runImages(sx, ln);
      if (!im.ok) problems.push({ lessonNumber: ln, stage: 'ppt', status: 'images_failed', reason: `配图失败：${im.error || '未知'}` });
    }
  }
  return { problems };
}
function hardFail(hard) {
  const isRefs = hard && hard.code === GATE_CODE;
  return {
    ok: false, noRetry: Boolean(hard && hard.noRetry), error: (hard && hard.error) || '段失败',
    patch: isRefs ? { requiredAction: { kind: 'fix_refs', items: (hard.missing && hard.missing.length ? hard.missing : [hard.error]), error: hard.error } }
      : hard?.blueprintChanged ? { requiredAction: { kind: 'review_blueprint', items: [], error: hard.error } } : {},
  };
}

async function sampleSegment(sctx) {
  const sx = await makeSx(sctx);
  const ln = Number(sx.flow.sampleLesson);
  if (!(ln > 0)) return { ok: false, noRetry: true, error: '还没选样章节次' };
  const first = sx.flow.plan?.firstLessonOnly;
  if (first) {
    try {
      await require('../services/teaching-plan-contract.service').assertBlueprintUnchanged(sx.db, sx.notebookId, ln,
        { version: sx.flow.plan.blueprintVersion });
    } catch (error) { return hardFail({ error: error.message, noRetry: true, blueprintChanged: true }); }
    const existing = await latestArtifact(sx.db, sx.notebookId, 'design', ln);
    if (!existing?.confirmed || existing.dirty) {
      if (existing && !existing.dirty && existing.metadata?.autoPath?.pendingConfirm === true) {
        return { ok: true, summary: '教学设计草稿已保存', patch: { requiredActionItems: [
          { lessonNumber: ln, stage: 'design', status: 'pending', reason: '请先审阅并确认教学设计。' },
        ] } };
      }
      const design = await redoDesign(sx, ln, '');
      if (!design.ok) return { ok: true, summary: '教学设计待处理', patch: { requiredActionItems: [
        { lessonNumber: ln, stage: 'design', status: design.pending ? 'pending' : 'failed', reason: design.error },
      ] } };
    }
  }
  const stages = orderedStages(planStagesOf(sx.flow)).filter(s => s !== 'design');
  const r = await runLessonChain(sx, ln, stages, { withImages: Boolean(sx.flow.plan && sx.flow.plan.withImages === true) });
  if (r.stopped) return { ok: false, error: 'cancelled' };
  if (r.hard) return hardFail(r.hard);
  return { ok: true, summary: `样章第 ${ln} 节：${r.problems.length ? `${r.problems.length} 件待处理` : '齐'}`, patch: { requiredActionItems: r.problems } };
}

async function batchSegment(sctx) {
  const sx = await makeSx(sctx);
  const stage = String(sctx.stage || (sctx.activity && sctx.activity.stage) || '');
  if (!STAGE_PRIMARY_TYPE[stage]) return { ok: false, noRetry: true, error: `不认识的批量环节：${stage}` };
  const planStages = planStagesOf(sx.flow);
  const rows = await ap().scheduleRows(sx.db, sx.notebookId);
  const confirmed = await confirmedMaps(sx.db, sx.notebookId, planStages);
  // 剩余节次每次从产物推出：该环节该节没有已确认产物；本节上游没确认的列为受阻（不硬跑）
  const remaining = rows.map((r) => Number(r.session)).filter((ln) => !(confirmed[stage] && confirmed[stage].has(ln)));
  const blocked = []; const todo = [];
  for (const ln of remaining) { const miss = upstreamMissing(stage, ln, planStages, confirmed); if (miss.length) blocked.push({ lessonNumber: ln, stage, error: `上游 ${miss.join('、')} 还没确认` }); else todo.push(ln); }
  const r = await runStage(sx, stage, todo);
  if (r.stopped) return { ok: false, error: 'cancelled' };
  if (!r.ok) return hardFail(r.hard);
  const failed = [...r.failed, ...blocked];
  return {
    ok: true, summary: `${stage}：完成 ${r.done.length} 节${failed.length ? ` · 失败 / 受阻 ${failed.length} 节` : ''}${r.pending.length ? ` · 待老师确认 ${r.pending.length} 节` : ''}`,
    segmentsLog: { stage, todo, done: r.done, failed, pending: r.pending },
  };
}

/** 重做：item = 'L<节>:<环节>'；该件 + 本节内下游（按拓扑序）重做；设计可带一句话（teacherInstruction） */
async function reworkSegment(sctx) {
  const sx = await makeSx(sctx);
  const args = (sctx.activity && sctx.activity.args) || {};
  const it = outcomeLib.parseKey(args.item);
  if (!it) return { ok: false, noRetry: true, error: `重做对象无效：${args.item || '（空）'}` };
  const planStages = planStagesOf(sx.flow);
  const chain = orderedStages([it.stage, ...downstreamStages(it.stage)].filter((s) => planStages.includes(s) && s !== 'design'));
  const problems = [];
  if (it.stage === 'design') {
    if (!(sx.cp.extra && sx.cp.extra.designDone)) {
      const d = await redoDesign(sx, it.lessonNumber, args.text);
      sx.cp.extra = { ...(sx.cp.extra || {}), designDone: true, designOk: d.ok, designError: d.error || '' }; await sx.saveCp();
    }
    if (!sx.cp.extra.designOk) {
      problems.push({ lessonNumber: it.lessonNumber, stage: 'design', status: 'pending', reason: sx.cp.extra.designError || '设计重做未通过' });
      return { ok: true, summary: `第 ${it.lessonNumber} 节设计重做未通过复核，下游没动`, patch: { requiredActionItems: problems } };
    }
  }
  const r = await runLessonChain(sx, it.lessonNumber, chain, { redo: true });
  if (r.stopped) return { ok: false, error: 'cancelled' };
  if (r.hard) return hardFail(r.hard);
  problems.push(...r.problems);
  const patch = { requiredActionItems: problems };
  if (sx.flow.status === 'sample_review') patch.sampleSnapshot = await snapshotSample(sx.db, sx.flow, { only: it.stage === 'design' ? ['design', ...chain] : chain, base: sx.flow.sampleSnapshot });
  return { ok: true, summary: `重做第 ${it.lessonNumber} 节 ${(it.stage === 'design' ? ['design', ...chain] : chain).join(' → ')}`, patch };
}

// ── 副作用：样章快照 / 验收 outcome（由 course-flow.handlers 在段结束 / 老师动作时调用，结果与转移同一事务落库）──
const hashOf = (content) => crypto.createHash('sha1').update(JSON.stringify(content === undefined ? null : content)).digest('hex');
/**
 * 样章各件 {artifactId, hash, confirmed, latestId, latestHash}：artifactId / hash = 现役件（已确认优先，否则最新草稿）；
 *   latestId / latestHash = 该节该环节最新一份（不论是否确认）——D2 据此比对老师改了哪里（改完只存草稿也认得出）。only = 只刷新这些环节。
 */
async function snapshotSample(db, flow, { only = null, base = null } = {}) {
  const ln = Number(flow.sampleLesson);
  const stages = orderedStages(planStagesOf(flow));
  const items = { ...((base && base.items) || {}) };
  for (const st of stages) {
    if (only && !only.includes(st)) continue;
    const c = (await ap().confirmedByLesson(db, flow.notebookId, st)).get(ln);
    const latest = await latestArtifact(db, flow.notebookId, st, ln);
    const a = c || latest;
    items[st] = a ? { artifactId: Number(a.id), hash: hashOf(a.content), confirmed: Boolean(c), latestId: latest ? Number(latest.id) : Number(a.id), latestHash: hashOf((latest || a).content) } : null;
  }
  return { lessonNumber: ln, at: new Date().toISOString(), items };
}

/** D2 样章改动识别：现在的快照 vs 进入样章待审时记的快照（纯比对在 course-flow-outcome.diffSampleSnapshot；零 AI） */
async function sampleEdits(db, flow) {
  const snap = flow && flow.sampleSnapshot;
  if (!snap || !snap.items || !(Number(snap.lessonNumber || flow.sampleLesson) > 0)) return [];
  const cur = await snapshotSample(db, { ...flow, sampleLesson: Number(snap.lessonNumber || flow.sampleLesson) });
  return outcomeLib.diffSampleSnapshot(snap, cur);
}

/** 验收 outcome：各环节 reviewStageBatch（红 / 黄 / 绿逐节）+ 脏标记 + 失败 */
async function computeOutcome(db, flow) {
  const stages = orderedStages(planStagesOf(flow));
  const rows = await ap().scheduleRows(db, flow.notebookId);
  const lessons = rows.map((r) => Number(r.session)).sort((a, b) => a - b);
  const confirmed = await confirmedMaps(db, flow.notebookId, stages);
  const reviews = {};
  for (const st of stages) {
    const rv = await invokeHandler('v2:reviewStageBatch', { notebookId: flow.notebookId, stage: st });
    reviews[st] = new Map(((rv && rv.success && rv.data && Array.isArray(rv.data.items)) ? rv.data.items : []).map((it) => [Number(it.lessonNumber), it]));
  }
  const failed = [];
  const b = (flow.segments && flow.segments.batch) || {};
  for (const st of Object.keys(b)) for (const f of (b[st].failed || [])) failed.push({ lessonNumber: Number(f.lessonNumber), stage: st, error: f.error });
  return outcomeLib.buildOutcome({ lessons, stages, confirmed, reviews, failed, at: new Date().toISOString() });
}

// ── 注册表 ─────────────────────────────────────────────────────────────────
const DEFAULT_IMPLS = { blueprint_gen: blueprintGen, blueprint_revise: blueprintRevise, sample: sampleSegment, batch: batchSegment, rework: reworkSegment };

async function runSegment(kind, sctx) {
  if (!SEGMENT_KINDS.includes(kind)) return { ok: false, noRetry: true, error: `未知的段：${kind}` };
  const fn = impls.get(kind) || DEFAULT_IMPLS[kind] || emptySegment;
  return fn(sctx);
}

/** 替换段体（门禁挂计数桩 / 空段）。fn=null → 回到 B2 真段 */
function setSegmentImpl(kind, fn) {
  if (!SEGMENT_KINDS.includes(kind)) throw new Error(`未知的段：${kind}`);
  if (typeof fn === 'function') impls.set(kind, fn); else impls.delete(kind);
}

module.exports = {
  SEGMENT_KINDS, runSegment, forEachSection, setSegmentImpl, emptySegment, DEFAULT_IMPLS,
  runStage, runLessonChain, redoDesign, blueprintProblems, snapshotSample, sampleEdits, computeOutcome, confirmDraft, pptPayloadFromDb, orderedStages, planStagesOf, latestArtifact,
  CONFIRM_SPEC, REVIEW_THEN_CONFIRM,
};
