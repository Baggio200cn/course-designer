/**
 * autopath.handlers.js — 目标直达 · AI 自动铺路（v4.8 第②批 · 2026-09-06 老师拍板 A 方案）
 *
 * 老师原话：「备课空间结束后，可否让老师不用连续操作，有的老师只想完成课件，有的只想设计讲稿。」
 * 做法（契约不动、事实链不断）：老师选一个目标环节 → 按 contracts.STAGE_REQUIREMENTS 算出必需的上游 →
 * 逐个用**同一批 IPC handler**（invokeHandler，不复制逻辑）生成 + 走同一把质检尺子确认 →
 * 产物打上 metadata.autoPath = { target, jobId, at, reviewed:false } → 老师落在目标环节。
 *
 * 纪律：
 *   · 只铺上游，**不生成目标环节本身**——目标环节是老师要亲手做的那一步。
 *   · 复核没过的节不自动确认（与批量复核同一把尺子），如实记进 notes 留给老师。
 *   · 自动铺路的产物在左栏标 🤖"AI 草稿·未复核"；老师后来在该环节点确认 = 复核过（db 层清标记）。
 *   · 实施报告要求上游全部复核过：report.handlers 在生成前检查，未复核的自动铺路产物会拦。
 *   · 任务在进程内异步跑（一门 4 节课到课件约 6-10 分钟），前端轮询 v2:autoPathStatus；服务重启任务即失，
 *     每一步幂等（已确认的节跳过），重跑即续。
 */
const { STAGE_ORDER, STAGE_TITLE, STAGE_PRIMARY_TYPE } = require('../../v2/contracts');
const { upstreamStages } = require('../../v2/stage-graph');
const { invokeHandler } = require('../_invoke');
const { checkPptReferenceGate, persistedPptTemplateKey, GATE_CODE } = require('../../services/ppt-reference-gate.service');   // 2026-09-29 课件参考闸门
const { hoursBlockers, lessonHoursMissingText } = require('../../v2/intake-blockers');   // 2026-09-29 缺项文案唯一出处（课程会话开课检查同源）
const flowStore = require('../../jobs/flow-store');   // 2026-09-29 课程会话 B1：同课被会话托管时不接目标直达

const ALLOWED_TARGETS = ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video'];
// 粗估：每节调用次数 / 分钟（写进 UI 的"预计"，不是承诺）
const EST = { schedule: { calls: 1, minutes: 1.0 }, design: { calls: 1, minutes: 0.8 }, ppt: { calls: 1, minutes: 1.5 }, lecture: { calls: 3, minutes: 2.0 } };
const JOBS = new Map();   // notebookId → job（JSON 账本模式的进程内旧路；Postgres 模式走 global.__yukeJobs 的 jobs 表）
const jobsApi = () => (global.__yukeJobs && global.__yukeJobs.enabled ? global.__yukeJobs : null);
const RUN_CHANNEL = 'v2:autoPathRun';
// 2026-09-08 老师拍板「A+B」：按节的三个阶段（设计 / 课件 / 讲稿）K 路并行，各节互不依赖；
//   上游全局闸门 MAX_INFLIGHT=4 是硬上限，K 与它对齐。取消：每开一节前看一次。
const LESSON_CONCURRENCY = Math.max(1, Number(process.env.YUKE_LESSON_CONCURRENCY) || 4);
async function runLessons(items, fn, { concurrency = LESSON_CONCURRENCY, shouldStop = () => false } = {}) {
  let cursor = 0; let stopped = false;
  async function lane() {
    while (cursor < items.length) {
      if (shouldStop()) { stopped = true; return; }
      const i = cursor++;
      await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => lane()));
  return { stopped };
}

function isLive(a) { return a && a.status !== 'deleted'; }
function isConfirmed(a) { return isLive(a) && a.confirmed === true && ['confirmed', 'exported', 'review_needed'].includes(String(a.status || '')); }
function lessonNumberOf(a) {
  const m = a.metadata || {};
  return Number(m.lessonNumber) || Number(m.lessonContext && m.lessonContext.lessonNumber) || Number(a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber) || 0;
}
async function latestConfirmedSchedule(db, notebookId) {
  return (await db.listArtifacts({ notebookId })).filter((a) => a.type === 'schedule_table' && a.stage === 'schedule' && isConfirmed(a))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0] || null;
}
async function scheduleRows(db, notebookId) {
  const sch = await latestConfirmedSchedule(db, notebookId);
  const rows = sch && sch.content && Array.isArray(sch.content.schedule) ? sch.content.schedule : [];
  return rows.filter((r) => Number(r.session) > 0);
}
// 2026-09-29 课程会话 B2：产物 id = Date.now() + 0~9999 随机数，10 秒内先后建的两份按 id 比会随机颠倒（重做后可能取到旧版）——
//   先比创建时间，同一毫秒再比 id
function newerArtifact(a, b) {
  const ta = new Date(a && a.createdAt || 0).getTime() || 0; const tb = new Date(b && b.createdAt || 0).getTime() || 0;
  return ta !== tb ? ta > tb : Number(a.id) > Number(b.id);
}
async function confirmedByLesson(db, notebookId, stage) {
  const type = STAGE_PRIMARY_TYPE[stage];
  const map = new Map();
  (await db.listArtifacts({ notebookId })).filter((a) => a.type === type && a.stage === stage && isConfirmed(a)).forEach((a) => {
    const ln = lessonNumberOf(a);
    if (ln > 0 && (!map.has(ln) || newerArtifact(a, map.get(ln)))) map.set(ln, a);
  });
  return map;
}
async function hasUnreviewedAutoPath(db, notebookId) {
  const stages = new Set();
  (await db.listArtifacts({ notebookId })).forEach((a) => {
    const ap = a.metadata && a.metadata.autoPath;
    if (isLive(a) && ap && ap.reviewed !== true) stages.add(a.stage);
  });
  return STAGE_ORDER.filter((s) => stages.has(s));
}
// 与前端 V2App.generateOneDesign 的 lessonForm 构造同字段（canvas 断言锁两边字段集一致）
// 2026-09-29 老师拍板⑥：进度表缺学时不再按 2 学时兜底（H14）——抛 LESSON_HOURS_MISSING，文案「第 N 次课缺学时，请到进度表补」
function lessonFormFromRow(row, fallbackTopic = '') {
  const hours = Number(row.hours);
  if (!(hours > 0)) { const e = new Error(lessonHoursMissingText(Number(row.session))); e.code = 'LESSON_HOURS_MISSING'; e.noRetry = true; throw e; }
  const theory = Math.round((hours / 2) * 2) / 2;
  return {
    lessonNumber: Number(row.session),
    topic: String(row.content || fallbackTopic || '').trim(),
    chapter: String(row.chapterTitle || row.chapterDisplay || row.chapter || '').trim(),
    weekRange: `第 ${row.week} 周`,
    theoryHours: theory,
    practiceHours: hours - theory,
  };
}
function lessonMetaFromDesign(a) {
  const m = a.metadata || {};
  const lm = (a.content && a.content.lessonMeta) || {};
  return {
    lessonNumber: lessonNumberOf(a),
    topic: String(m.topic || lm.topic || '').trim(),
    chapter: String(m.chapter || lm.chapter || ''),
    theoryHours: Number(m.theoryHours || lm.theoryHours) || 0,
    practiceHours: Number(m.practiceHours || lm.practiceHours) || 0,
    weekRange: String(m.weekRange || lm.weekRange || ''),
  };
}
// 前端 normalizePptPagesWithPrompts 的服务端最小等价：缺 imagePrompt 的页给一句确定性描述（配图链路会再兜底）
function ensurePagePrompts(pages, courseName) {
  return (Array.isArray(pages) ? pages : []).map((p, i) => {
    if (p && (p.visualReview || require('../../../shared/ppt-visual-review').routePage(p)==='diagram')) return require('../../../shared/ppt-visual-review').clearNonAiPrompt(p);
    if (p && String(p.imagePrompt || '').trim()) return p;
    const key = Array.isArray(p && p.keyContent) ? p.keyContent.join('；') : String((p && p.keyContent) || '');
    return { ...p, imagePrompt: `${courseName || '课程'}·${(p && p.title) || '第 ' + (i + 1) + ' 页'}：${key.slice(0, 80)}。扁平插画，无文字。` };
  });
}

async function buildPlan(db, notebookId, target) {
  const notebook = await db.getNotebookById(notebookId);
  if (!notebook) throw new Error('Notebook not found');
  if (!ALLOWED_TARGETS.includes(target)) throw new Error(`目标环节不支持：${target}（可选：${ALLOWED_TARGETS.join('/')}）`);
  const path = upstreamStages(target);
  const rows = await scheduleRows(db, notebookId);
  const scheduleDone = rows.length > 0;
  const lessons = rows.map((r) => Number(r.session));
  // 2026-09-26 台账 B13③：进度表未定时不再写「若干」——用基本信息 总学时 ÷ 每次课学时 先估节数（与 schedule.service / BasicInfoPanel 同一公式）
  const estLessons = (!scheduleDone && Number(notebook.totalHours) > 0 && Number(notebook.hoursPerSession) > 0)
    ? Math.floor(Number(notebook.totalHours) / Number(notebook.hoursPerSession)) : 0;
  let calls = 0; let minutes = 0;
  const steps = [];
  let designDone = null;   // 已有确认设计的节不再需要学时（缺学时只拦还要生成设计的节）
  for (const stage of path) {
    if (stage === 'schedule') {
      if (!scheduleDone) { calls += EST.schedule.calls; minutes += EST.schedule.minutes; }
      steps.push({ stage, title: STAGE_TITLE[stage] || stage, status: scheduleDone ? 'done' : 'todo', have: scheduleDone ? 1 : 0, need: 1 });
      continue;
    }
    const confirmedSet = scheduleDone ? await confirmedByLesson(db, notebookId, stage) : null;
    if (stage === 'design' && confirmedSet) designDone = new Set(confirmedSet.keys());
    const have = scheduleDone ? lessons.filter((ln) => confirmedSet.has(ln)).length : 0;
    const need = scheduleDone ? lessons.length : null;
    const missing = need === null ? (estLessons || null) : Math.max(0, need - have);
    const est = EST[stage] || { calls: 1, minutes: 1 };
    if (missing === null) { /* 进度表未定且基本信息也估不出节数：按未知记 */ } else { calls += est.calls * missing; minutes += est.minutes * missing; }
    steps.push({ stage, title: STAGE_TITLE[stage] || stage, status: need !== null && have >= need ? 'done' : (have > 0 ? 'partial' : 'todo'), have, need });
  }
  // 2026-09-26 台账 B13①：字段现在在「备课资料 → 课程基本信息」；每学时分钟数原来不在预检里，点开始后进度表立刻失败「缺少 1 学时分钟数」
  // 2026-09-29：文案收进 v2/intake-blockers（课程会话开课检查调同一个函数，逐字同源）；老师拍板⑥ 进度表缺学时的次课也进 blockers
  const blockers = hoursBlockers({ notebook, rows, designDone, needSchedule: !scheduleDone && path.includes('schedule'), needLessonHours: path.includes('design') });
  // 2026-09-29 课件参考闸门预告：要铺课件且「其他学校参考」三类没确认齐 → 先说清（铺到课件阶段会停下，不继续铺讲稿）
  const warnings = [];
  const pptStep = steps.find((x) => x.stage === 'ppt');
  if (pptStep && pptStep.status !== 'done') {
    const g = await checkPptReferenceGate(db, notebookId, { notebook });
    if (!g.ok) warnings.push(`铺到课件时会停下：${g.error}`);
  }
  const ja = jobsApi();
  const liveJob = ja ? await ja.latest({ notebookId, channel: RUN_CHANNEL, live: true }) : null;
  const running = JOBS.get(notebookId);
  return {
    target, targetTitle: STAGE_TITLE[target] || target, path: steps, lessons: scheduleDone ? lessons.length : null,
    lessonsEstimated: scheduleDone ? null : (estLessons || null),
    blockers, warnings, estimate: { calls, minutes: Math.round(minutes), unknownLessons: !scheduleDone && !estLessons },
    running: liveJob ? { id: 'ap-' + liveJob.id, target: liveJob.payload && liveJob.payload.target } : (running && running.status === 'running' ? { id: running.id, target: running.target } : null),
  };
}

function snapshot(job) {
  if (!job) return { status: 'idle' };
  return { id: job.id, notebookId: job.notebookId, target: job.target, status: job.status, current: job.current, steps: job.steps, notes: job.notes, error: job.error, startedAt: job.startedAt, endedAt: job.endedAt || null };
}

async function runJob(job, deps) {
  const { db, emitBackendEvent, syncWorkflowStageAvailability } = deps;
  const { notebookId, target } = job;
  const nb = await db.getNotebookById(notebookId);
  const courseName = (nb && nb.name) || '课程';
  const say = (stage, msg, extra = {}) => {
    job.current = msg;
    if (job.__onChange) job.__onChange();
    try { emitBackendEvent && emitBackendEvent({ notebookId, scope: 'autopath', type: 'autopath.progress', stage, payload: { msg, jobId: job.id, ...extra } }); } catch (_) { /* best-effort */ }
  };
  // 2026-09-27 服务端托管化第三块：铺路每一步也写进运行事件日志（任务台「经过」可回看；无任务表时静默跳过）
  const runEv = (type, payload, lessonNumber = null) => { try { const ja = jobsApi(); if (ja && typeof ja.runEvent === 'function') void ja.runEvent({ type, payload, lessonNumber }); } catch (_) { /* best-effort */ } };
  const step = (o) => { job.steps.push({ at: new Date().toISOString(), ...o }); if (job.__onChange) job.__onChange(); runEv('step', o, o && o.lessonNumber != null ? o.lessonNumber : null); };
  runEv('started', { target, courseName });
  const tag = async (artifactId, extra = {}) => {
    try {
      const a = await db.getArtifactById(Number(artifactId));
      if (!a) return;
      await db.updateArtifact(Number(artifactId), { metadata: { ...(a.metadata || {}), autoPath: { target, jobId: job.id, at: new Date().toISOString(), reviewed: false, ...extra } } });
    } catch (e) { job.notes.push(`产物 #${artifactId} 打自动铺路标记失败：${e.message}`); }
  };
  const cancelled = () => { if (job.cancel || (job.__isCancelled && job.__isCancelled())) { job.status = 'cancelled'; say('', '已取消'); return true; } return false; };

  try {
    const plan = await buildPlan(db, notebookId, target);
    if (plan.blockers.length) throw new Error(plan.blockers.join('；'));
    for (const st of plan.path) {
      if (cancelled()) return;
      const stage = st.stage;
      // ── ① 进度表（课程级，一份）──
      if (stage === 'schedule') {
        if (st.status === 'done') { step({ stage, ok: true, skipped: true, msg: '已有确认的进度表，跳过' }); continue; }
        say(stage, '正在生成教学进度表…');
        const r = await invokeHandler('v2:generateSchedule', {
          notebookId, courseName, school: nb.school || undefined, totalHours: Number(nb.totalHours) || undefined,
          textbook: nb.textbook || undefined, hoursPerSession: Number(nb.hoursPerSession) || 0,
        });
        if (!r || !r.success) throw new Error(`进度表生成失败：${(r && r.error) || '未知'}`);
        const artifactId = Number(r.data && r.data.artifactId);
        const c = await invokeHandler('v2:confirmSchedule', { notebookId, artifactId });
        if (!c || !c.success) throw new Error(`进度表确认失败：${(c && c.error) || '未知'}`);
        await tag(artifactId);
        step({ stage, ok: true, artifactId, msg: '进度表已生成并确认（AI 草稿·未复核）' });
        continue;
      }
      const rows = await scheduleRows(db, notebookId);
      if (!rows.length) throw new Error('没有已确认的进度表，无法按节铺路');
      // ── ② 教学设计（按节）──
      if (stage === 'design') {
        const have = await confirmedByLesson(db, notebookId, 'design');
        const made = [];
        const todoRows = rows.filter((row) => { const ln = Number(row.session); if (have.has(ln)) { step({ stage, lessonNumber: ln, ok: true, skipped: true }); return false; } return true; });
        const inFlight = new Set();
        const sayActive = () => say(stage, inFlight.size > 1 ? `并行生成第 ${[...inFlight].sort((a, b) => a - b).join('、')} 节教学设计…（同时 ${inFlight.size} 节）` : `正在生成第 ${[...inFlight][0] || ''} 节教学设计…`, { lessonNumber: [...inFlight][0] || null });
        const { stopped: dStop } = await runLessons(todoRows, async (row) => {
          const ln = Number(row.session);
          let lessonForm;
          try { lessonForm = lessonFormFromRow(row); } catch (e) { step({ stage, lessonNumber: ln, ok: false, code: e.code, error: e.message }); job.notes.push(e.message); return; }
          if (!lessonForm.topic) { step({ stage, lessonNumber: ln, ok: false, error: '进度表这一行缺主题' }); job.notes.push(`第 ${ln} 节：进度表缺主题，跳过`); return; }
          inFlight.add(ln); sayActive();
          try {
            const r = await invokeHandler('v2:generateDesign', { notebookId, courseName, lessonMeta: lessonForm });
            if (!r || !r.success) throw new Error((r && r.error) || '未知');
            made.push({ ln, artifactId: Number(r.data && r.data.artifactId) });
          } catch (e) { step({ stage, lessonNumber: ln, ok: false, error: e.message }); job.notes.push(`第 ${ln} 节教学设计生成失败：${e.message}`); }
          finally { inFlight.delete(ln); }
        }, { shouldStop: cancelled });
        if (dStop) return;
        made.sort((a, b) => a.ln - b.ln);
        if (made.length) {
          say(stage, '教学设计零 AI 复核中…');
          const rv = await invokeHandler('v2:reviewStageBatch', { notebookId, stage: 'design' });
          const items = (rv && rv.success && rv.data && Array.isArray(rv.data.items)) ? rv.data.items : [];
          for (const m of made) {
            if (cancelled()) return;
            const it = items.find((x) => Number(x.artifactId) === m.artifactId) || items.find((x) => Number(x.lessonNumber) === m.ln);
            // 2026-09-26 台账 B13②：复核未过的节原来只写进 notes（弹窗关了就没人知道），问题页签只列出自动确认的那些节——现在也打标（pendingConfirm），问题页签按节列出
            if (it && it.status !== 'ok') { step({ stage, lessonNumber: m.ln, ok: false, error: `复核未过（${it.status}），留给老师` }); job.notes.push(`第 ${m.ln} 节教学设计复核未过，没有自动确认——请到教学设计环节看一眼`); await tag(m.artifactId, { pendingConfirm: true, reason: `复核 ${it.status}` }); continue; }
            const c = await invokeHandler('v2:confirmDesign', { notebookId, artifactId: m.artifactId });
            if (!c || !c.success) { step({ stage, lessonNumber: m.ln, ok: false, error: `确认失败：${(c && c.error) || '未知'}` }); continue; }
            await tag(m.artifactId);
            step({ stage, lessonNumber: m.ln, ok: true, artifactId: m.artifactId });
          }
        }
        continue;
      }
      // ── ③ 课件（按节，需已确认设计）──
      if (stage === 'ppt') {
        const designs = await confirmedByLesson(db, notebookId, 'design');
        const have = await confirmedByLesson(db, notebookId, 'ppt');
        if (!designs.size) throw new Error('没有任何已确认的教学设计，课件铺不了');
        const wf = await db.getWorkflowState(notebookId) || {};
        // 2026-09-29：模板 / 配图风格 / 版式模式 / 参考一律读库里老师确认过的（原来模板读一个从没人写过的键、参考写死为空）
        const templateKey = wf.pptTemplateKey || await persistedPptTemplateKey(db, notebookId, 'reference');
        const pptTodo = Array.from(designs.entries()).sort((a, b) => a[0] - b[0]).filter(([ln]) => { if (have.has(ln)) { step({ stage, lessonNumber: ln, ok: true, skipped: true }); return false; } return true; });
        // 2026-09-29 课件参考闸门（与 v2:generatePptPlan 同一条规则）：「其他学校参考」三类没确认齐 → 停在课件阶段，
        //   任务台 / 运行事件写明缺哪类，不静默跳过、不继续铺讲稿。
        const refGate = pptTodo.length ? await checkPptReferenceGate(db, notebookId, { notebook: nb, wf }) : { ok: true, refs: [] };
        if (!refGate.ok) {
          step({ stage, ok: false, code: refGate.code, missing: refGate.missing, error: refGate.error });
          throw new Error(`课件阶段停下：${refGate.error}`);
        }
        let gateHit = '';
        const pptFlight = new Set();
        const pptSay = () => say(stage, pptFlight.size > 1 ? `并行生成第 ${[...pptFlight].sort((a, b) => a - b).join('、')} 节课件骨架…（同时 ${pptFlight.size} 节）` : `正在生成第 ${[...pptFlight][0] || ''} 节课件骨架…`, { lessonNumber: [...pptFlight][0] || null });
        const { stopped: pStop } = await runLessons(pptTodo, async ([ln, d]) => {
          pptFlight.add(ln); pptSay();
          try {
            const lm = lessonMetaFromDesign(d);
            const plan = await invokeHandler('v2:generatePptPlan', {
              notebookId, designId: d.id, courseName, prevPages: [], imageAspect: '16:9', imageQuality: 'medium',
              templateKey, mainAccentColor: '', imageStylePreset: wf.pptImageStylePreset || 'flat', externalReferences: refGate.refs,
            });
            if (plan && plan.success === false && plan.code === GATE_CODE) gateHit = plan.error;   // 铺路中途老师改了模式 / 删了参考
            if (!plan || !plan.success) throw new Error((plan && plan.error) || '大纲生成失败');
            const raw = plan.data && (Array.isArray(plan.data.pages) && plan.data.pages.length ? plan.data.pages : plan.data.pptPages);
            const pages = ensurePagePrompts(raw, courseName).map((p) => ({ ...p, _lessonNumber: ln }));
            const c = await invokeHandler('v2:confirmPptStage', {
              notebookId, pptPages: pages, templateKey,
              lessonContext: { lessonNumber: ln, topic: lm.topic, totalHours: (lm.theoryHours + lm.practiceHours) || undefined },
            });
            if (!c || !c.success) throw new Error((c && c.error) || '确认失败');
            const after = (await confirmedByLesson(db, notebookId, 'ppt')).get(ln);
            if (after) await tag(after.id);
            step({ stage, lessonNumber: ln, ok: true, artifactId: after ? after.id : null });
          } catch (e) { step({ stage, lessonNumber: ln, ok: false, error: e.message }); job.notes.push(`第 ${ln} 节课件：${e.message}`); }
          finally { pptFlight.delete(ln); }
        }, { concurrency: 1, shouldStop: cancelled });
        if (pStop) return;
        if (gateHit) throw new Error(`课件阶段停下：${gateHit}`);
        continue;
      }
      // ── ④ 讲稿（按节，需已确认课件 + 设计）──
      if (stage === 'lecture') {
        const designs = await confirmedByLesson(db, notebookId, 'design');
        const ppts = await confirmedByLesson(db, notebookId, 'ppt');
        const have = await confirmedByLesson(db, notebookId, 'lecture');
        if (!ppts.size) throw new Error('没有任何已确认的课件，讲稿铺不了');
        const lecTodo = Array.from(ppts.keys()).sort((a, b) => a - b).filter((ln) => { if (have.has(ln)) { step({ stage, lessonNumber: ln, ok: true, skipped: true }); return false; } return true; });
        const lecFlight = new Set();
        const lecSay = () => say(stage, lecFlight.size > 1 ? `并行生成第 ${[...lecFlight].sort((a, b) => a - b).join('、')} 节讲稿（草稿→正式稿）…（同时 ${lecFlight.size} 节）` : `正在生成第 ${[...lecFlight][0] || ''} 节讲稿（草稿→正式稿）…`, { lessonNumber: [...lecFlight][0] || null });
        const { stopped: lStop } = await runLessons(lecTodo, async (ln) => {
          const d = designs.get(ln);
          if (!d) { step({ stage, lessonNumber: ln, ok: false, error: '缺该节已确认教学设计' }); return; }
          lecFlight.add(ln); lecSay();
          try {
            const lessonMeta = lessonMetaFromDesign(d);
            const dr = await invokeHandler('v2:lessonGenerateDraft', { notebookId, lessonMeta, referenceMaterials: [] });
            if (!dr || !dr.success) throw new Error((dr && dr.error) || '草稿生成失败');
            const draftScript = String(dr.data && dr.data.draftScript || '');
            if (draftScript.length < 200) throw new Error('草稿过短');
            const f = await invokeHandler('v2:lessonGenerateFormal', { notebookId, lessonMeta, priorDraft: draftScript, referenceMaterials: [] });
            if (!f || !f.success) throw new Error((f && f.error) || '正式稿生成失败');
            const finalScript = String(f.data && f.data.finalScript || '');
            if (!finalScript) throw new Error('正式稿为空');
            const sv = await invokeHandler('v2:lessonSave', {
              notebookId, lessonMeta,
              content: { draftScript, finalScript, drafts: { a: draftScript, b: '', c: '' }, selectedDraft: 'a', referenceMaterials: [], qualityMeta: (f.data && f.data.qualityMeta) || null },
            });
            if (!sv || !sv.success) throw new Error((sv && sv.error) || '保存失败');
            const lessonId = Number(sv.data && sv.data.lessonId);
            // 第③批：审核跳过的稿子照样打"自动铺路·未复核"标记，确认时带知情标志并如实记 notes（不是替老师知情，是把话说清楚）
            const qmSkip = f.data && f.data.qualityMeta && f.data.qualityMeta.reviewSkipped === true;
            if (qmSkip) job.notes.push(`第 ${ln} 节讲稿未经 AI 审核（${(f.data.qualityMeta.reviewSkipReason) || '原因未记录'}），已按"AI 草稿·未复核"记录，请重点看`);
            const cf = await invokeHandler('v2:lessonConfirm', { notebookId, lessonId, acknowledgeSkippedReview: true });
            if (!cf || !cf.success) throw new Error((cf && cf.error) || '确认失败');
            await tag(lessonId);
            step({ stage, lessonNumber: ln, ok: true, artifactId: lessonId });
          } catch (e) { step({ stage, lessonNumber: ln, ok: false, error: e.message }); job.notes.push(`第 ${ln} 节讲稿：${e.message}`); }
          finally { lecFlight.delete(ln); }
        }, { shouldStop: cancelled });
        if (lStop) return;
        continue;
      }
      step({ stage, ok: false, error: '自动铺路暂不支持该环节' });
      job.notes.push(`${STAGE_TITLE[stage] || stage}：自动铺路暂不支持，需老师手动完成`);
    }
    try { if (typeof syncWorkflowStageAvailability === 'function') await syncWorkflowStageAvailability(notebookId, { preferredStage: target }); } catch (e) { job.notes.push('解锁重算失败：' + e.message); }
    job.status = job.notes.length ? 'done_with_notes' : 'done';
    say(target, job.status === 'done' ? `铺路完成，可以从「${STAGE_TITLE[target]}」开始了` : `铺路完成，但有 ${job.notes.length} 条需要你看`);
  } catch (e) {
    job.status = 'failed';
    job.error = e.message;
    say('', `铺路中断：${e.message}`);
  } finally {
    job.endedAt = new Date().toISOString();
    runEv('finished', { status: job.status, error: job.error || '', notes: (job.notes || []).slice(0, 30) });
    try { emitBackendEvent && emitBackendEvent({ notebookId, scope: 'autopath', type: 'autopath.finished', stage: target, payload: { jobId: job.id, status: job.status, error: job.error } }); } catch (_) { /* ignore */ }
  }
}

function register(ipcMain, getDeps) {
  ipcMain.handle('v2:autoPathPlan', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      return { success: true, data: await buildPlan(db, notebookId, String(payload.target || '')) };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:autoPathStart', async (event, payload = {}) => {
    const deps = getDeps();
    try {
      if (!deps.db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const target = String(payload.target || '');
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const existing = JOBS.get(notebookId);
      if (existing && existing.status === 'running') return { success: false, error: '这门课已有一个自动铺路任务在跑，等它结束或先取消' };
      const plan = await buildPlan(deps.db, notebookId, target);
      if (plan.blockers.length) return { success: false, error: plan.blockers.join('；') };
      // 批 3（2026-09-07）：Postgres 模式 → 登记一张 v2:autoPathRun 的单，Worker 领走跑；页面关掉照跑，刷新照看。
      const ja = jobsApi();
      if (ja) {
        const hosted = await flowStore.hostedBlock(typeof ja.tenant === 'function' ? ja.tenant() : null, notebookId, upstreamStages(target));   // 课程会话托管中 → 互斥
        if (hosted) return hosted;
        if (plan.running) return { success: false, error: '这门课已有一个自动铺路任务在跑，等它结束或先取消' };
        const { job: j } = await ja.enqueue({ channel: RUN_CHANNEL, payload: { notebookId, target }, idempotencyKey: 'autopath:' + notebookId, scope: { notebookId, lessonNumber: null }, maxAttempts: 1 });
        return { success: true, data: { jobId: 'ap-' + j.id, plan } };
      }
      const job = { id: `ap-${notebookId}-${Date.now()}`, notebookId, target, status: 'running', current: '准备中…', steps: [], notes: [], error: null, cancel: false, startedAt: new Date().toISOString() };
      JOBS.set(notebookId, job);
      // 不 await：任务在进程内异步跑，前端轮询 v2:autoPathStatus
      runJob(job, deps).catch((e) => { job.status = 'failed'; job.error = e.message; });
      return { success: true, data: { jobId: job.id, plan } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // 2026-09-26 台账 B13②：铺路产物已自动确认（confirmed=true）→ 底部「确认」是灰的，老师没有任何入口把「还没复核」消掉。
  //   这里只把 metadata.autoPath.reviewed 置 true：不翻 confirmed、不走 confirmX（那会 markDownstreamDirty 把下游全标脏）。
  ipcMain.handle('v2:autoPathMarkReviewed', async (event, payload = {}) => {
    const deps = getDeps();
    try {
      if (!deps.db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const stage = payload.stage ? String(payload.stage) : null;
      const lessonNumber = Number(payload.lessonNumber) || 0;
      const ids = new Set((Array.isArray(payload.artifactIds) ? payload.artifactIds : []).map(Number).filter((n) => n > 0));
      const arts = (await deps.db.listArtifacts({ notebookId })).filter((a) => isLive(a) && a.metadata && a.metadata.autoPath && a.metadata.autoPath.reviewed !== true)
        .filter((a) => (ids.size ? ids.has(Number(a.id)) : true))
        .filter((a) => (stage ? a.stage === stage : true))
        .filter((a) => (lessonNumber ? lessonNumberOf(a) === lessonNumber : true));
      const at = new Date().toISOString();
      for (const a of arts) await deps.db.updateArtifact(Number(a.id), { metadata: { ...(a.metadata || {}), autoPath: { ...(a.metadata.autoPath || {}), reviewed: true, reviewedAt: at, reviewedBy: 'teacher' } } });
      return { success: true, data: { count: arts.length, artifactIds: arts.map((a) => Number(a.id)) } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:autoPathStatus', async (event, payload = {}) => {
    const notebookId = Number(payload.notebookId);
    const ja = jobsApi();
    if (ja) {
      const j = await ja.latest({ notebookId, channel: RUN_CHANNEL });
      if (!j) return { success: true, data: { status: 'idle' } };
      const snap = (j.progress && j.progress.id) ? { ...j.progress } : { id: 'ap-' + j.id, notebookId, target: j.payload && j.payload.target, status: 'running', current: j.status === 'queued' ? '排队中，等 Worker 领单…' : '准备中…', steps: [], notes: [], error: null, startedAt: j.startedAt, endedAt: null };
      if (j.status === 'failed') { snap.status = 'failed'; snap.error = snap.error || j.error; snap.endedAt = snap.endedAt || j.finishedAt; }
      else if (j.status === 'cancelled') { snap.status = 'cancelled'; snap.endedAt = snap.endedAt || j.finishedAt; }
      else if (j.status === 'done' && !['done', 'done_with_notes', 'failed', 'cancelled'].includes(snap.status)) { snap.status = snap.notes && snap.notes.length ? 'done_with_notes' : 'done'; snap.endedAt = snap.endedAt || j.finishedAt; }
      return { success: true, data: snap };
    }
    return { success: true, data: snapshot(JOBS.get(notebookId)) };
  });

  ipcMain.handle('v2:autoPathCancel', async (event, payload = {}) => {
    const ja = jobsApi();
    if (ja) {
      const j = await ja.latest({ notebookId: Number(payload.notebookId), channel: RUN_CHANNEL, live: true });
      if (!j) return { success: false, error: '没有在跑的自动铺路任务' };
      await ja.cancel(j.id);
      return { success: true, data: { jobId: 'ap-' + j.id } };
    }
    const job = JOBS.get(Number(payload.notebookId));
    if (!job || job.status !== 'running') return { success: false, error: '没有在跑的自动铺路任务' };
    job.cancel = true;
    return { success: true, data: { jobId: job.id } };
  });

  // 批 3：目标直达真正干活的那张单（Worker 领走跑）。进度快照每 ≤600ms 写回 jobs.progress，status 接口读它。
  ipcMain.handle(RUN_CHANNEL, async (event, payload = {}) => {
    const deps = getDeps();
    const notebookId = Number(payload.notebookId);
    const target = String(payload.target || '');
    if (!deps.db || !Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
    const jb = event && event.__job;
    const job = { id: jb ? 'ap-' + jb.id : `ap-${notebookId}-${Date.now()}`, notebookId, target, status: 'running', current: '准备中…', steps: [], notes: [], error: null, cancel: false, startedAt: new Date().toISOString() };
    let last = 0; let pending = null;
    const flush = async () => { if (!jb || typeof jb.setProgress !== 'function') return; try { await jb.setProgress(snapshot(job)); } catch (_) { /* 进度写不上不阻断 */ } };
    job.__onChange = () => { const now = Date.now(); if (now - last > 500) { last = now; void flush(); } else if (!pending) { pending = setTimeout(() => { pending = null; last = Date.now(); void flush(); }, 600); } };   // 有意后台：进度快照节流写回
    job.__isCancelled = () => Boolean(jb && typeof jb.isCancelled === 'function' && jb.isCancelled());
    await flush();
    await runJob(job, deps);
    if (pending) { clearTimeout(pending); pending = null; }
    await flush();
    return { success: job.status !== 'failed', data: snapshot(job), ...(job.error ? { error: job.error } : {}) };
  });
}

module.exports = { register, scheduleRows, confirmedByLesson, newerArtifact, buildPlan, hasUnreviewedAutoPath, lessonFormFromRow, ensurePagePrompts, ALLOWED_TARGETS, LESSON_CONCURRENCY, runLessons, _JOBS: JOBS };
