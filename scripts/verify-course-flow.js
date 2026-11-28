#!/usr/bin/env node
'use strict';
/**
 * verify-course-flow.js — 课程会话重构门禁（2026-09-29）：B1 会话账本 + 状态机（A–F 段）；B2 编排段（G 段，方案 §5 B2 判据逐条）
 *
 *   A 状态机（纯函数）：转移表穷举——合法全过、非法 BAD_TRANSITION、守卫不过 GUARD_FAILED、不改入参
 *   B schema：course_flows / 部分唯一索引 / run_events.flow_id；老库重跑 schema 自动补列（IF NOT EXISTS）
 *   C 账本 + 通道 + Worker（pglite 真 SQL · 真 pg 适配器 · 真 runOne / runWorkerLoop · 真 __yukeJobs（boot.makeJobsApi））：
 *     一课一个在跑会话 / 两租户同 notebookId 互不可见 / 同 rev 并发两次 Act 恰好成功一次 / 非法转移库不变 /
 *     等待态段单为 0 / 段结束下一段单恰好一张 / 重复 Act 不重复登记 / 段中 kill → 租约接手 → 已完成节不重做 /
 *     读时自愈与巡检恰好补一张 / pause 只取消本会话段单（同租户另一课的 batchRun 单不变）/ 批量 · 目标直达与托管互斥 /
 *     JSON 模式 NO_SERVER_FLOW / Worker 专用 / run_events 带 flow_id / 开课缺项与 buildPlan 逐字同源
 *   D 计量：会话通道 ∉ CHANNEL_STAGE；estimateFlow 只累加没扣过的
 *   E 老师拍板⑥：`|| 2` 兜底删除（源码 + 行为）
 *   F 接线静态断言：_registry（H2）/ preload / 时限表 / gen-job-channels --check / 零 force（H10）/ 进 verify:gate
 *
 *   G B2 编排段（假 handler 全链 + pglite + 真 batch-run / batch-step / autopath / 课程会话 handler + 真 Worker runOne）：
 *     开课缺项文案逐字同源 / 蓝图段 == autoPathRun(ppt) 且零课件讲稿 / 未处理不通过项拒确认蓝图 / 样章 6 件各一次且全为样章 /
 *     环节断点隔离 + kill 续跑 / 课件 payload 字段集 == 页面端 / 参考闸门 → fix_refs / 环节顺序满足 stage-graph / 已确认节跳过 /
 *     不通过件零 confirm / 零 force 字面量 / outcome 与 reviewStageBatch 逐节一致 / finish 守卫 / 计量每节每环节 1 行、重做 3 次仍 1 行、第 4 次拒 /
 *     托管互斥 / 拍板⑦作业题数 / 拍板⑤导出主题（广纺织逐字不变）/ 报告闸对会话产物生效
 *
 *   H B3 两项拍板 + 开课待补项 + 试点白名单（2026-09-29）：
 *     ① 验收红黄：只有 block / 生成失败 / 上游受阻 = 红，复核只有 warn = 黄；acceptItems 对黄草稿经现有确认 handler 确认（讲稿审核闸照样拒）、红项拒；finish = 无红 + 全已复核
 *     ② 作业题数 1–6，严格按进度表作业次数（prompt / 截断）；③ 开课检查「进度表缺作业次数」按节列出（待补项，文案与生成拦截逐字同源）
 *     试点：YUKE_FLOW_PILOT 唯一判定入口 flow-pilot.pilotOf；白名单外 Open → FLOW_NOT_PILOT；Open 写 notebook.flowMode='flow'；Get 回 pilot / estimate
 *   I D2 样章改动 → 偏好 + 一句话引导全环节化（2026-09-30）：快照比对口径（纯函数）/ 改 2 件恰好列 2 件 / 每条理由 1 条 proposed / 无理由不生成 /
 *     改完只存草稿也认得出 / bootstrap 落样章待审当场记快照 / 课件·讲稿·测验·作业·微课各一条 steer（按节生效偏好 → 该件重做 1 次 → 注入探针：本节本环节含、别节别环节不含）/
 *     升为全课 / 原因点选合并 / 只点原因用规范句 / 设计 teacherInstruction 同一句 / 带字与不带字调用序列相同（零新增 AI）/ 上限第 4 次拒 / PREFS_LIMIT / 转移失败回滚
 * 零外部依赖：pglite 内存库；A–F 段把段换成空段测账本，G 段用真段 + 假生成 handler（不调 AI、不花钱）。
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-flow-verify-'));
process.env.YUKE_DATA_ROOT = DATA;
process.env.YUKE_PG_URL = 'pglite://memory';   // 强制内存库：门禁绝不连生产库
process.env.YUKE_CREDIT_METER = '1';
process.env.YUKE_FLOW_PILOT = '*';   // B3 试点白名单：本门禁默认全开，H 段单独测白名单外被拒

const ctx = require(path.join(ROOT, 'src/server/context.js'));
const boot = require(path.join(ROOT, 'src/server/boot.js'));
const credit = require(path.join(ROOT, 'src/server/credit.js'));
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
const flowStore = require(path.join(ROOT, 'src/main/jobs/flow-store.js'));
const runEvents = require(path.join(ROOT, 'src/main/jobs/run-events.js'));
const { runOne, runWorkerLoop, CHANNEL_MAX_MIN } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
const machine = require(path.join(ROOT, 'src/main/v2/course-flow-machine.js'));
const segments = require(path.join(ROOT, 'src/main/v2/course-flow-segments.js'));
const blockersLib = require(path.join(ROOT, 'src/main/v2/intake-blockers.js'));
const inv = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
const Pg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
const ap = require(path.join(ROOT, 'src/main/ipc/v2/autopath.handlers.js'));
const br = require(path.join(ROOT, 'src/main/ipc/v2/batch-run.handlers.js'));
const cf = require(path.join(ROOT, 'src/main/ipc/v2/course-flow.handlers.js'));
const bstep = require(path.join(ROOT, 'src/main/ipc/v2/batch-step.handlers.js'));
const hwh = require(path.join(ROOT, 'src/main/ipc/v2/homework.handlers.js'));
const reviewSvc = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));
const outcomeLib = require(path.join(ROOT, 'src/main/v2/course-flow-outcome.js'));
const stageGraph = require(path.join(ROOT, 'src/main/v2/stage-graph.js'));
const refGate = require(path.join(ROOT, 'src/main/services/ppt-reference-gate.service.js'));
const pptExport = require(path.join(ROOT, 'src/main/export/ppt.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
async function until(fn, { timeout = 10000, step = 50 } = {}) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(step); } }
const STEP = flowStore.STEP_CHANNEL;

// ── G 段假生成 handler（B2）：只替换"会调 AI 的叶子"与它们的保存 / 确认，编排链（课程会话 / 目标直达 / 批量运行单 / 整节单）全用真的 ──
//   每个假 handler 都经 ipc.handle（wrapIpcMain）注册 → 与生产一样被计量层包（计量断言据此成立）。
//   控制面（FK）：reviewStatus[`${nb}:${stage}:${ln}`] 覆盖复核结论；reviewSkipped 让讲稿确认回 REVIEW_SKIPPED；hangLecture 让讲稿确认卡死一次（模拟 Worker 死在半路）。
function installFakes(ipcReg) {
  const FK = { calls: [], reviewStatus: {}, reviewSkipped: new Set(), hangLecture: null, schedules: {}, designInstr: [], hwCounts: [] };
  const dbNow = () => getDeps().db;
  const now = () => new Date().toISOString();
  const lnOf = (a) => Number(a && ((a.metadata && a.metadata.lessonNumber) || (a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber))) || 0;
  const confirmIt = async (id, nb, stage) => {
    const db = dbNow();
    const a = await db.updateArtifact(Number(id), { confirmed: true, status: 'confirmed', confirmedAt: now() });
    if (stage) await db.markDownstreamDirty(Number(nb), stage, stage + '-confirmed');   // 与真确认 handler 一样按环节标下游脏（方案 §6 的噪音来源）
    return a;
  };
  const H = (ch, fn) => ipcReg.handle(ch, async (event, payload = {}) => { FK.calls.push({ ch, p: payload }); return fn(payload, event); });
  H('v2:generateSchedule', async (p) => {
    const rows = FK.schedules[Number(p.notebookId)] || [{ session: 1, week: 1, content: '主题一', hours: 2, homework: 1 }];
    const a = await dbNow().createArtifact({ notebookId: Number(p.notebookId), type: 'schedule_table', stage: 'schedule', status: 'draft', confirmed: false, content: { schedule: rows } });
    return { success: true, data: { artifactId: a.id } };
  });
  H('v2:confirmSchedule', async (p) => { await confirmIt(p.artifactId, p.notebookId, 'schedule'); return { success: true }; });
  H('v2:generateDesign', async (p) => {
    const lm = p.lessonMeta || {};
    FK.designInstr.push({ ln: Number(lm.lessonNumber), text: String(p.teacherInstruction || '') });
    const a = await dbNow().createArtifact({ notebookId: Number(p.notebookId), type: 'design_doc', stage: 'design', status: 'draft', confirmed: false,
      content: { lessonMeta: lm, inClass: { phases: [] }, instr: String(p.teacherInstruction || '') }, metadata: { lessonNumber: Number(lm.lessonNumber), topic: lm.topic, theoryHours: lm.theoryHours, practiceHours: lm.practiceHours } });
    return { success: true, data: { artifactId: a.id, lessonNumber: Number(lm.lessonNumber) } };
  });
  H('v2:confirmDesign', async (p) => { await confirmIt(p.artifactId, p.notebookId, 'design'); return { success: true }; });
  H('v2:reviewStageBatch', async (p) => {
    const db = dbNow(); const nb = Number(p.notebookId); const stage = String(p.stage);
    const arts = await db.getArtifactsByNotebook(nb);
    const sch = arts.filter((a) => a.type === 'schedule_table').sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
    let res;
    try { res = reviewSvc.reviewStage({ stage, artifacts: arts.filter((a) => a.status !== 'deleted'), scheduleRows: (sch && sch.content && sch.content.schedule) || [], notebook: await db.getNotebookById(nb) }); } catch (e) { res = { items: [] }; }
    // 真 reviewStage 选"该节最新一份"；结论由控制面给（默认 ok）——假内容过不了真规则，这里只测编排对结论的用法
    const items = res.items.map((it) => { const st = FK.reviewStatus[`${nb}:${stage}:${it.lessonNumber}`] || 'ok'; return { ...it, status: st, blockCount: st === 'bad' ? 1 : 0, warnCount: st === 'warn' ? 1 : 0 }; });
    return { success: true, data: { items, summary: items.reduce((s, i) => { s[i.status] += 1; s.total += 1; return s; }, { ok: 0, warn: 0, bad: 0, total: 0 }) } };
  });
  H('v2:generatePptPlan', async (p) => ({ success: true, data: { pages: [1, 2, 3].map((i) => ({ title: `第${i}页`, keyContent: ['核对消息发布者及时间', '用独立来源交叉核对事实'], imagePrompt: 'x', needImage: i !== 1 })), textbookReceipt: { matchedSegments: 1 } } }));
  H('v2:savePptStage', async (p) => {
    const ln = Number(p.lessonContext && p.lessonContext.lessonNumber);
    if (!ln || !p.pptPages?.length) return { success: false, error: '缺少待保存页面' };
    const db = dbNow(), current = await require('../src/main/services/ppt-page-writeback.service').outlineFor(db, p.notebookId, ln);
    const patch = { notebookId: Number(p.notebookId), type: 'ppt_outline', stage: 'ppt', status: 'draft', confirmed: false,
      content: { pptPages: p.pptPages, templateKey: p.templateKey }, metadata: { ...(current?.metadata || {}), lessonNumber: ln } };
    const a = current ? await db.updateArtifact(current.id, patch) : await db.createArtifact(patch);
    return { success: true, data: { artifactId: a.id } };
  });
  H('v2:confirmPptStage', async (p) => {
    const ln = Number(p.lessonContext && p.lessonContext.lessonNumber);
    const a = await require('../src/main/services/ppt-page-writeback.service').outlineFor(dbNow(), p.notebookId, ln);
    if (!a || !p.pptPages?.length || JSON.stringify(a.content.pptPages) !== JSON.stringify(p.pptPages)) return { success: false, error: '缺少已保存的对应课件' };
    await confirmIt(a.id, p.notebookId, 'ppt');
    return { success: true, data: { artifactId: a.id } };
  });
  // 2026-10-04 讲稿专题讲义：真生成入口自己落库（待确认 + 体检元数据）并回 lectureFormat:'topic'——假 handler 与之同形
  H('v2:lessonGenerateDraft', async (p) => {
    const db = dbNow(); const lm = p.lessonMeta || {};
    const script = '# 课 · 第 ' + Number(lm.lessonNumber) + ' 节 · 主题 · 课堂讲稿\n\n## 一、开场\n\n' + '正文。'.repeat(120) +'\n\n## 小结\n\n1. 要点';
    const content = { draftScript: script, finalScript: script, lessonMeta: lm, qualityMeta: { reviewKind: 'topic-audit', reviewSkipped: false } };
    let id = Number(p.lessonId) || 0;
    if (id > 0) await db.updateArtifact(id, { content, status: 'draft', confirmed: false });
    else id = (await db.createArtifact({ notebookId: Number(p.notebookId), type: 'lecture_final', stage: 'lecture', status: 'draft', confirmed: false, content, metadata: { lessonNumber: Number(lm.lessonNumber), topic: lm.topic || '', lectureFormat: 'topic' } })).id;
    return { success: true, data: { draftScript: script, finalScript: script, lectureFormat: 'topic', lessonId: id, sourceReceipt: { summary: '专题讲义（假）' } } };
  });
  H('v2:lessonGenerateFormal', async () => ({ success: true, data: { finalScript: '教师讲述：正式稿正文。'.repeat(40), qualityMeta: {} } }));
  H('v2:lessonSave', async (p) => {
    const db = dbNow(); const lm = p.lessonMeta || {};
    if (Number(p.lessonId) > 0) { await db.updateArtifact(Number(p.lessonId), { content: { ...p.content, lessonMeta: lm }, status: 'draft', confirmed: false }); return { success: true, data: { lessonId: Number(p.lessonId) } }; }
    const a = await db.createArtifact({ notebookId: Number(p.notebookId), type: 'lecture_final', stage: 'lecture', status: 'draft', confirmed: false, content: { ...p.content, lessonMeta: lm }, metadata: { lessonNumber: Number(lm.lessonNumber), topic: lm.topic } });
    return { success: true, data: { lessonId: a.id } };
  });
  H('v2:lessonConfirm', async (p) => {
    const db = dbNow(); const a = await db.getArtifactById(Number(p.lessonId)); const ln = lnOf(a);
    if (FK.hangLecture && FK.hangLecture.nb === Number(p.notebookId) && !FK.hangLecture.hung) { FK.hangLecture.hung = true; await new Promise(() => {}); }
    if (FK.reviewSkipped.has(`${Number(p.notebookId)}:${ln}`)) return { success: false, code: 'REVIEW_SKIPPED', gate: { skipReason: '审核端点超时' }, error: '未经 AI 审核' };
    await confirmIt(p.lessonId, p.notebookId, 'lecture');
    return { success: true };
  });
  H('v2:quizGenerate', async () => ({ success: true, data: { quizSet: { questions: [{ q: '1' }], metadata: { chapter: '' } } } }));
  H('v2:quizSave', async (p) => { const a = await dbNow().createArtifact({ notebookId: Number(p.notebookId), type: 'quiz_set', stage: 'quiz', status: 'draft', confirmed: false, content: p.content, metadata: p.metadata }); return { success: true, data: { quizId: a.id } }; });
  H('v2:quizConfirm', async (p) => { await confirmIt(p.quizId, p.notebookId, 'quiz'); return { success: true }; });
  H('v2:homeworkGenerate', async (p) => {   // 真判定：题数从进度表读（hwh.resolveHomeworkTaskCount），缺则 noRetry 失败
    const tc = await hwh.resolveHomeworkTaskCount(dbNow(), Number(p.notebookId), Number(p.lessonNumber), p.options || {});
    if (!tc.ok) return { success: false, code: tc.code, noRetry: true, error: tc.error };
    FK.hwCounts.push({ nb: Number(p.notebookId), ln: Number(p.lessonNumber), n: tc.taskCount, source: tc.source });
    return { success: true, data: { homeworkSet: { tasks: new Array(tc.taskCount).fill({ t: 'x' }), metadata: {} } } };
  });
  H('v2:homeworkSave', async (p) => { const a = await dbNow().createArtifact({ notebookId: Number(p.notebookId), type: 'homework_set', stage: 'homework', status: 'draft', confirmed: false, content: p.content, metadata: p.metadata }); return { success: true, data: { homeworkId: a.id } }; });
  H('v2:homeworkConfirm', async (p) => { await confirmIt(p.homeworkId, p.notebookId, 'homework'); return { success: true }; });
  H('v2:generateMicroVideo', async (p) => { const a = await dbNow().createArtifact({ notebookId: Number(p.notebookId), type: 'video_prompt', stage: 'video', status: 'draft', confirmed: false, content: { videoTopic: p.videoTopic || '' }, metadata: { lessonNumber: Number(p.lessonNumber) } }); return { success: true, data: { artifactId: a.id } }; });
  H('v2:confirmMicroVideo', async (p) => { await confirmIt(p.artifactId, p.notebookId, 'video'); return { success: true }; });
  FK.fixUnconfirm = new Set();   // 与真 lectureAutoFix / pptCoverageFix 一样：修过就落回未确认（status=edited，「AI 先修老师批」）
  for (const ch of ['v2:pptCoverageFix', 'v2:lectureAutoFix', 'v2:quizAutoFix', 'v2:homeworkAutoFix', 'v2:videoAutoFix']) {
    H(ch, async (p) => {
      const st = { 'v2:pptCoverageFix': 'ppt', 'v2:lectureAutoFix': 'lecture' }[ch];
      if (st && FK.fixUnconfirm.has(Number(p.notebookId))) {
        const a = (await dbNow().listArtifacts({ notebookId: Number(p.notebookId) })).filter((x) => x.stage === st && x.status !== 'deleted' && lnOf(x) === Number(p.lessonNumber)).sort((x, y) => (ap.newerArtifact(x, y) ? -1 : 1))[0];
        if (a) await dbNow().updateArtifact(a.id, { content: { ...(a.content || {}), fixed: true }, status: 'edited', confirmed: false });
        return { success: true, data: { fixed: 1 } };
      }
      return { success: true, data: { fixed: 0 } };
    });
  }
  H('v2:assessPptPagesQuality', async () => ({ success: true, data: { blocks: [] } }));
  H('v2:imageBatchRun', async () => ({ success: true, data: { done: [] } }));
  return FK;
}

// ── 注册：与生产同一个注册口（wrapIpcMain → 计量层 → HANDLERS）──────────────────
const ipc = inv.wrapIpcMain({ handle() {}, removeHandler() {} });
const getDeps = () => ({ db: Pg.fromTenant(ctx.currentUserId() || '_system') });
cf.register(ipc, getDeps);
br.register(ipc, getDeps);
ap.register(ipc, getDeps);
bstep.register(ipc, getDeps);
const FK = installFakes(ipc);   // G 段假生成 handler（经同一注册口 wrapIpcMain → 同样被计量层包）
ipc.handle('test:flowEvent', async () => { await global.__yukeJobs.runEvent({ type: 'sub.step', payload: { from: 'child' } }); return { success: true }; });
global.__yukeJobs = boot.makeJobsApi();
global.__yukeMeter = credit.meter;

const call = (tenant, channel, payload) => ctx.runAs({ userId: tenant }, () => inv.invokeHandler(channel, payload));
const dbOf = (tenant) => Pg.fromTenant(tenant);
const rowOf = async (id) => (await client.query('SELECT * FROM course_flows WHERE id = $1', [id])).rows[0];
const stepJobs = async (flowId) => (await client.query(`SELECT id, status, idempotency_key, attempt, worker FROM jobs WHERE channel = $1 AND (scope->>'flowId')::numeric = $2 ORDER BY id`, [STEP, flowId])).rows;
const liveStep = async (flowId) => (await stepJobs(flowId)).filter((j) => j.status === 'queued' || j.status === 'running');
/** 指定这张段单：模拟 Worker 领到它（claim 改 running），然后走真的 runOne（Worker 同一条执行路径） */
async function runJobById(id, worker = 'wt') {
  await client.query(`UPDATE jobs SET status = 'running', worker = $2, attempt = attempt + 1, lease_until = now() + interval '60 seconds', heartbeat_at = now(), started_at = COALESCE(started_at, now()), updated_at = now() WHERE id = $1`, [id, worker]);
  const job = await store.get(id);
  await runOne(job, worker, { handlers: inv.HANDLERS, ctx }, { leaseSec: 60, heartbeatMs: 20000 });
  return store.get(id);
}
async function stepFlow(tenant, flowId) {
  const f = await flowStore.get(flowId, tenant);
  if (!f || !f.activity || !f.activity.jobId) return null;
  await runJobById(f.activity.jobId);
  return flowStore.get(flowId, tenant);
}
let tick = 0;
async function mkCourse(tenant, o = {}) {
  await sleep(3 + (tick++ % 2));   // db-pg 课程 id = Date.now()，隔开一毫秒
  return ctx.runAs({ userId: tenant }, async () => {
    const db = dbOf(tenant);
    const data = { name: o.name || 'FDE 测试课', school: o.school === undefined ? '某职业技术学院' : o.school, totalHours: o.totalHours === undefined ? 6 : o.totalHours, hoursPerSession: o.hoursPerSession === undefined ? 2 : o.hoursPerSession, minutesPerHour: o.minutesPerHour === undefined ? 60 : o.minutesPerHour };
    if (o.preset !== false) data.schoolPresetId = 'sp_test';
    const nb = await db.createNotebook(data);
    if (o.rows) await db.createArtifact({ notebookId: nb.id, type: 'schedule_table', stage: 'schedule', confirmed: true, status: 'confirmed', content: { schedule: o.rows } });
    if (o.context) await db.createArtifact({ notebookId: nb.id, type: 'course_context', stage: 'material', confirmed: true, status: 'confirmed', content: { summary: '语境' } });
    if (o.refs) await db.upsertWorkflowState(nb.id, { pptExternalReferences: JSON.parse(JSON.stringify(require('./deploy/fixtures/nightly-ppt-references.json'))) });
    return nb;
  });
}
const TYPES = { design: 'design_doc', ppt: 'ppt_outline', lecture: 'lecture_final', quiz: 'quiz_set', homework: 'homework_set', video: 'video_prompt' };
async function mkProduct(tenant, nbId, ln, stage, extra = {}) {
  return ctx.runAs({ userId: tenant }, () => dbOf(tenant).createArtifact({
    notebookId: nbId, type: TYPES[stage], stage, confirmed: true, status: 'confirmed',
    content: stage === 'lecture' ? { finalScript: '教师讲述：本节正文内容。'.repeat(12), lessonMeta: { lessonNumber: ln, topic: 't' + ln } } : { lessonMeta: { lessonNumber: ln, topic: 't' + ln } },
    metadata: { lessonNumber: ln, topic: 't' + ln, ...(extra.metadata || {}) }, ...(extra.dirty ? { dirty: true } : {}),
  }));
}
const rows3 = [1, 2, 3].map((n) => ({ session: n, content: '主题' + n, week: n, hours: 2 }));

function flowFixture(t, from) {
  const act = t.segment ? { kind: t.segment[0], stage: 'ppt', jobId: 1 } : ((t.guards || []).includes('segmentActive') ? { kind: 'batch', stage: 'ppt', jobId: 1 } : null);
  return {
    id: 1, status: from, activity: act, plan: { batchStages: ['ppt', 'lecture'], maxReworkPerItem: 3, firstLessonOnly: ['T22', 'T23'].includes(t.id) }, sampleLesson: 1, reworkCounts: {},
    cursor: t.id === 'T11' ? { stageIndex: 1 } : (t.id === 'T17' ? { stageIndex: 0, resumeActivity: { kind: 'batch', stage: 'ppt' } } : { stageIndex: 0 }),
    resumeTo: t.id === 'T17' ? 'batch_running' : null, rev: 5,
  };
}
const ALL_FACTS = Object.fromEntries(Object.entries(machine.GUARDS).filter(([, g]) => g.fact).map(([k]) => [k, true]));
function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; }

async function partA() {
  console.log('\n═══ A 段 · 状态机（纯函数）═══\n');
  const T = machine.TRANSITIONS;
  ok(T.length === 27 && machine.pairCount() === 45, `转移表 ${T.length} 条规则 / 展开 ${machine.pairCount()} 个（状态, 动作）对（含首课续跑和回蓝图）`);
  // ① 合法全过
  const bad = [];
  for (const t of T) for (const from of t.from) {
    const flow = deepFreeze(flowFixture(t, from));
    const r = machine.transition(flow, t.event, ALL_FACTS, { item: 'L1:ppt', sampleLesson: 1, now: 'N' });
    const want = typeof t.to === 'function' ? t.to(flow) : t.to;
    if (!r.ok || r.rule !== t.id || r.to !== want) bad.push(`${t.id}@${from}→${r.code || r.to}`);
  }
  ok(bad.length === 0, `合法转移全过（${machine.pairCount()} 对，守卫满足时每对命中自己的规则且到达目标态；失败：${bad.join(', ') || '无'}）`);
  // ② 穷举：状态 × 动作 × 在跑段种类
  const kinds = [null, ...machine.SEGMENT_KINDS];
  let illegal = 0; let legal = 0; const wrong = [];
  for (const s of machine.STATES) for (const e of machine.EVENTS) for (const k of kinds) {
    const has = T.some((t) => t.event === e && t.from.includes(s) && (!machine.INTERNAL_EVENTS.includes(e) || (k && t.segment.includes(k))));
    const flow = deepFreeze({ id: 1, status: s, activity: k ? { kind: k, stage: 'ppt', jobId: 1 } : null, plan: { batchStages: ['ppt', 'lecture'] }, cursor: { stageIndex: 0, resumeActivity: { kind: 'batch' } }, resumeTo: 'batch_running', sampleLesson: 1, reworkCounts: {}, rev: 0 });
    const r = machine.transition(flow, e, ALL_FACTS, { item: 'x', sampleLesson: 1 });
    if (has) { legal++; if (r.code === 'BAD_TRANSITION') wrong.push(`${s}/${e}/${k}：本应合法`); }
    else { illegal++; if (r.ok || r.code !== 'BAD_TRANSITION') wrong.push(`${s}/${e}/${k}：本应 BAD_TRANSITION 实得 ${r.code || r.to}`); }
  }
  ok(wrong.length === 0 && illegal > 600, `穷举 ${machine.STATES.length} 态 × ${machine.EVENTS.length} 动作 × ${kinds.length} 种段 = ${legal + illegal} 组：非法 ${illegal} 组全 BAD_TRANSITION，有规则的 ${legal} 组无一被判非法（${wrong.slice(0, 3).join('；') || '无误'}）`);
  // ③ 守卫不过 → GUARD_FAILED（不是 BAD_TRANSITION），逐条事实守卫
  const gBad = [];
  let gCount = 0;
  for (const t of T) for (const g of (t.guards || []).filter((x) => machine.GUARDS[x].fact)) {
    gCount++;
    const r = machine.transition(flowFixture(t, t.from[0]), t.event, { ...ALL_FACTS, [g]: false }, { item: 'L1:ppt', sampleLesson: 1 });
    if (r.ok || r.code !== 'GUARD_FAILED' || r.guard !== g) gBad.push(`${t.id}/${g}`);
  }
  ok(gBad.length === 0 && gCount === 8, `事实守卫逐条置假 → GUARD_FAILED 且点名守卫（${gCount} 条；失败：${gBad.join(', ') || '无'}）`);
  const f0 = deepFreeze({ id: 1, status: 'intake', activity: null, plan: {}, cursor: null, reworkCounts: {}, rev: 0 });
  const r1 = machine.transition(f0, 'submitIntake', { intakeOk: true }, { now: 'N' });
  const r2 = machine.transition(f0, 'submitIntake', { intakeOk: true }, { now: 'N' });
  ok(r1.ok && JSON.stringify(r1) === JSON.stringify(r2) && f0.status === 'intake', '纯函数：入参冻结也能跑、同输入同输出、不改入参');
  ok(r1.patch.activity.kind === 'blueprint_gen' && r1.effects.some((e) => e.kind === 'enqueueSegment' && e.segment === 'blueprint_gen'), 'submitIntake → 蓝图段（副作用描述：登记 blueprint_gen 段单）');
  ok(machine.transition(f0, 'nope', {}, {}).code === 'BAD_TRANSITION' && machine.transition({ status: 'weird' }, 'pause', {}, {}).code === 'BAD_TRANSITION', '不认识的动作 / 状态 → BAD_TRANSITION');
  ok(machine.allowedEvents({ status: 'abandoned' }).length === 0 && machine.allowedEvents({ status: 'done' }).sort().join(',') === 'abandon,reopen', 'abandoned 无出边；done 只有 reopen / abandon');
  const bat = { status: 'batch_running', activity: { kind: 'batch', stage: 'ppt', jobId: 3 }, plan: { batchStages: ['ppt', 'lecture'] }, cursor: { stageIndex: 0 }, rev: 1 };
  const nx = machine.transition(bat, 'segmentDone', {}, {});
  const last = machine.transition({ ...bat, cursor: { stageIndex: 1 }, activity: { kind: 'batch', stage: 'lecture' } }, 'segmentDone', {}, {});
  ok(nx.to === 'batch_running' && nx.newActivity.stage === 'lecture' && nx.patch.cursor.stageIndex === 1 && last.to === 'acceptance' && last.patch.activity === null && last.effects.some((e) => e.kind === 'computeOutcome'), '批量环节段结束：还有下一环节 → cursor+1 自接续；最后一段 → 验收 + 算 outcome');
  ok(machine.transition({ ...bat, activity: { kind: 'sample' } }, 'segmentDone', {}, {}).code === 'BAD_TRANSITION', '段事件要和在跑的段种类对上（batch 态收到 sample 段结束 → BAD_TRANSITION）');
  const p = machine.transition(bat, 'pause', {}, {});
  const res = machine.transition({ ...bat, ...p.patch }, 'resume', {}, { now: 'N2' });
  ok(p.to === 'paused' && p.effects.some((e) => e.kind === 'cancelSegments') && res.to === 'batch_running' && res.newActivity.kind === 'batch' && res.newActivity.stage === 'ppt' && res.patch.resumeTo === null, 'pause → 取消本会话段单、记 resume_to；resume → 回原态并重登记暂停时那一段');
  const sr = { status: 'sample_review', activity: null, plan: { maxReworkPerItem: 3 }, reworkCounts: { 'L1:ppt': 2 }, rev: 1 };
  const s3 = machine.transition(sr, 'steer', {}, { item: 'L1:ppt' });
  const s4 = machine.transition({ ...sr, reworkCounts: { 'L1:ppt': 3 } }, 'steer', {}, { item: 'L1:ppt' });
  ok(s3.ok && s3.patch.reworkCounts['L1:ppt'] === 3 && s4.code === 'GUARD_FAILED' && s4.guard === 'underReworkLimit' && machine.transition(sr, 'steer', {}, {}).code === 'GUARD_FAILED', '重做上限 3（老师拍板②）：第 3 次可、第 4 次 GUARD_FAILED；不指明哪一件也不行');
  ok(machine.transition({ status: 'acceptance', activity: null }, 'finish', { allReviewedNoRed: false }, {}).code === 'GUARD_FAILED', 'H11：finish 守卫看"全部已复核且无红"，不看"流程跑完"');
  ok(machine.transition({ status: 'blueprint_pending', activity: null }, 'confirmBlueprint', ALL_FACTS, {}).guard === 'sampleLessonSet', '确认蓝图前必须选定样章节次');
}

async function partB() {
  console.log('\n═══ B 段 · schema ═══\n');
  await client.ensureSchema();
  await client.ensureSchema();
  const cols = (await client.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'course_flows'")).rows.map((r) => r.column_name);
  const need = ['id', 'tenant', 'notebook_id', 'status', 'activity', 'required_action', 'sample_lesson', 'plan', 'norm_pack', 'cursor', 'segments', 'sample_snapshot', 'outcome', 'rework_counts', 'resume_to', 'rev', 'created_at', 'updated_at', 'finished_at'];
  ok(need.every((c) => cols.includes(c)), `course_flows 列齐（方案 §2.1 共 ${need.length} 列）`);
  const idx = (await client.query("SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('course_flows', 'run_events')")).rows;
  const live = idx.find((i) => i.indexname === 'course_flows_live');
  ok(live && /UNIQUE/i.test(live.indexdef) && /WHERE/i.test(live.indexdef) && /done/.test(live.indexdef) && /abandoned/.test(live.indexdef), '部分唯一索引 course_flows_live（done / abandoned 之外同课一行）');
  ok(idx.some((i) => i.indexname === 'run_events_flow'), 'run_events_flow 索引（flow_id, seq）');
  await client.query('DROP INDEX IF EXISTS run_events_flow');
  await client.query('ALTER TABLE run_events DROP COLUMN flow_id');
  await client.getPool().exec(read('src/main/database/pg/schema.sql'));
  const again = (await client.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'run_events' AND column_name = 'flow_id'")).rows.length;
  ok(again === 1, '老库（run_events 没有 flow_id）重跑 schema → 自动补列补索引，幂等（已上线库启动即升级）');
  const sch = read('src/main/database/pg/schema.sql');
  ok(/CREATE TABLE IF NOT EXISTS course_flows/.test(sch) && /ALTER TABLE run_events ADD COLUMN IF NOT EXISTS flow_id bigint/.test(sch) && /CREATE UNIQUE INDEX IF NOT EXISTS course_flows_live/.test(sch), 'schema 全部 IF NOT EXISTS（兼容已上线库）');
}

async function partC() {
  console.log('\n═══ C 段 · 账本 + 通道 + Worker（pglite 真 SQL）═══\n');
  const TA = 'YK-FLOW-A'; const TB = 'YK-FLOW-B';
  for (const k of machine.SEGMENT_KINDS) segments.setSegmentImpl(k, segments.emptySegment);   // A–F 段测账本：段换成空段（G 段测真段）

  // ── NO_SERVER_FLOW / Worker 专用 ──
  const saved = global.__yukeJobs; delete global.__yukeJobs;
  const noSrv = [];
  for (const ch of ['v2:courseFlowGet', 'v2:courseFlowOpen', 'v2:courseFlowIntakeCheck', 'v2:courseFlowAct', 'v2:courseFlowTimeline']) noSrv.push((await call(TA, ch, { notebookId: 1, flowId: 1, rev: 0, action: 'pause' })).code);
  noSrv.push((await ctx.runAs({ userId: TA }, () => inv.invokeHandlerWithEvent(STEP, { __job: { id: 1 } }, { flowId: 1 }))).code);
  global.__yukeJobs = saved;
  ok(noSrv.every((c) => c === 'NO_SERVER_FLOW'), `JSON 账本 / 桌面版（无任务台）：6 个通道全回 NO_SERVER_FLOW（${noSrv.join(',')}）`);
  const envSaved = process.env.YUKE_PG_URL; delete process.env.YUKE_PG_URL;
  let thrown = ''; try { await flowStore.get(1, TA); } catch (e) { thrown = e.code; }
  const hb = await flowStore.hostedBlock(TA, 1, ['ppt']);
  process.env.YUKE_PG_URL = envSaved;
  ok(thrown === 'NO_SERVER_FLOW' && hb === null, '无 YUKE_PG_URL：flow-store 抛 NO_SERVER_FLOW；托管守卫回 null（JSON 模式手动批量不受影响）');
  const wo = await call(TA, STEP, { flowId: 1 });
  ok(wo.code === 'WORKER_ONLY', 'v2:courseFlowStep 前端直调（没有 __job）→ WORKER_ONLY');

  // ── 开课检查：与 buildPlan 逐字同源 ──
  const bare = await mkCourse(TA, { name: '缺项课', hoursPerSession: 0, totalHours: 0, minutesPerHour: 0, preset: false });
  const ic0 = await call(TA, 'v2:courseFlowIntakeCheck', { notebookId: bare.id });
  const plan0 = await ctx.runAs({ userId: TA }, () => ap.buildPlan(dbOf(TA), bare.id, 'ppt'));
  const hrs0 = ic0.data.items.find((i) => i.key === 'hours');
  ok(ic0.success && !ic0.data.ok && JSON.stringify(hrs0.missing) === JSON.stringify(plan0.blockers) && plan0.blockers.length === 3, `开课检查学时缺项与目标直达 buildPlan blockers 逐字相等（${plan0.blockers.length} 条）`);
  ok(['normPack', 'materials', 'pptRefs'].every((k) => ic0.data.items.find((i) => i.key === k && !i.ok)) && ic0.data.items.find((i) => i.key === 'special').optional === true, '未选学校预设 / 素材未确认 / 非广纺织缺参考三类 → 各自缺项；特殊要求可选');
  const gapRows = [{ session: 1, content: 'a', week: 1, hours: 2 }, { session: 2, content: 'b', week: 2 }, { session: 3, content: 'c', week: 3, hours: 0 }];
  const gap = await mkCourse(TA, { name: '缺学时课', rows: gapRows, context: true, refs: true });
  await mkProduct(TA, gap.id, 3, 'design');
  const ic1 = await call(TA, 'v2:courseFlowIntakeCheck', { notebookId: gap.id });
  const plan1 = await ctx.runAs({ userId: TA }, () => ap.buildPlan(dbOf(TA), gap.id, 'ppt'));
  const hrs1 = ic1.data.items.find((i) => i.key === 'hours').missing;
  ok(JSON.stringify(hrs1) === JSON.stringify(plan1.blockers) && hrs1.join('|') === '第 2 次课缺学时，请到进度表补', `⑥ 进度表缺学时的次课进缺项（第 3 节设计已确认不再拦）· 两边逐字相等：${hrs1.join('|')}`);
  const noMat = await mkCourse(TA, { name: '无素材课', rows: rows3, refs: true });
  const ic2 = await call(TA, 'v2:courseFlowIntakeCheck', { notebookId: noMat.id });
  const ic3 = await call(TA, 'v2:courseFlowIntakeCheck', { notebookId: noMat.id, args: { noMaterials: true } });
  ok(!ic2.data.ok && ic2.data.missing.length === 1 && /无素材/.test(ic2.data.missing[0]) && ic3.data.ok, '素材：没确认就缺项；老师显式勾选「无素材」→ 通过');
  const gz = await mkCourse(TA, { name: '面料基础', school: '广州市纺织服装职业学校', rows: rows3, context: true });
  const icGz = await call(TA, 'v2:courseFlowIntakeCheck', { notebookId: gz.id });
  ok(icGz.data.ok && icGz.data.items.find((i) => i.key === 'pptRefs').mode === 'reference' && !icGz.data.items.find((i) => i.key === 'pptRefs').ok, '广纺织课程：开课仍允许待补参考，生成课件前同样要求参考主题');

  // ── Open：新建 / bootstrap 只落等待态 ──
  const o0 = await call(TA, 'v2:courseFlowOpen', { notebookId: bare.id });
  ok(o0.success && o0.data.flow.status === 'intake' && o0.data.flow.activity === null && o0.data.flow.requiredAction.kind === 'intake_missing' && (await liveStep(o0.data.flow.id)).length === 0, 'Open 新课 → intake（缺项写进 required_action），activity=null，零段单');
  const o0b = await call(TA, 'v2:courseFlowOpen', { notebookId: bare.id });
  ok(o0b.data.reused && o0b.data.flow.id === o0.data.flow.id, '一课一个在跑会话：再 Open 回同一个（reused）');
  const dup = await flowStore.create({ tenant: TA, notebookId: bare.id });
  ok(dup.reused && dup.flow.id === o0.data.flow.id, '一课一个在跑会话：库层部分唯一索引兜底（直接 create 也回在跑那个）');
  const bp = await mkCourse(TA, { name: '已铺蓝图课', rows: rows3, context: true, refs: true });
  for (const n of [1, 2, 3]) await mkProduct(TA, bp.id, n, 'design');
  const oBp = await call(TA, 'v2:courseFlowOpen', { notebookId: bp.id });
  ok(oBp.data.flow.status === 'blueprint_pending' && oBp.data.flow.activity === null && (await liveStep(oBp.data.flow.id)).length === 0, 'bootstrap：进度表 + 每节设计已确认 → 蓝图待确认（等待态，绝不自动开跑）');
  const sp = await mkCourse(TA, { name: '已有样章课', rows: rows3, context: true, refs: true });
  for (const n of [1, 2, 3]) await mkProduct(TA, sp.id, n, 'design');
  for (const st of ['ppt', 'lecture', 'quiz', 'homework', 'video']) await mkProduct(TA, sp.id, 2, st);
  const oSp = await call(TA, 'v2:courseFlowOpen', { notebookId: sp.id });
  ok(oSp.data.flow.status === 'sample_review' && oSp.data.flow.sampleLesson === 2 && oSp.data.flow.activity === null, 'bootstrap：某节 6 件已齐 → 样章待审（样章 = 该节），不开跑');

  // ── 两租户同 notebookId ──
  const tbFlow = (await flowStore.create({ tenant: TB, notebookId: bare.id })).flow;
  ok(tbFlow.id !== o0.data.flow.id && !(await flowStore.get(o0.data.flow.id, TB)) && !(await flowStore.get(tbFlow.id, TA)), '两租户同 notebookId：各一个会话，互相 get 不到');
  const xAct = await call(TB, 'v2:courseFlowAct', { flowId: o0.data.flow.id, rev: 0, action: 'abandon' });
  const xGet = await call(TB, 'v2:courseFlowGet', { flowId: o0.data.flow.id });
  const xTl = await call(TB, 'v2:courseFlowTimeline', { flowId: o0.data.flow.id });
  ok(xAct.code === 'NOT_FOUND' && xGet.data.flow === null && xTl.code === 'NOT_FOUND' && (await rowOf(o0.data.flow.id)).status === 'intake', '别的租户对本会话 Act / Get / Timeline 全部够不着，库不变');

  // ── 守卫不过 / 非法转移：库不变 ──
  const before0 = JSON.stringify(await rowOf(o0.data.flow.id));
  const g0 = await call(TA, 'v2:courseFlowAct', { flowId: o0.data.flow.id, rev: 0, action: 'submitIntake' });
  const b0 = await call(TA, 'v2:courseFlowAct', { flowId: o0.data.flow.id, rev: 0, action: 'finish' });
  const i0 = await call(TA, 'v2:courseFlowAct', { flowId: o0.data.flow.id, rev: 0, action: 'segmentDone' });
  ok(g0.code === 'GUARD_FAILED' && g0.guard === 'intakeOk' && b0.code === 'BAD_TRANSITION' && i0.code === 'BAD_TRANSITION' && JSON.stringify(await rowOf(o0.data.flow.id)) === before0 && (await stepJobs(o0.data.flow.id)).length === 0,
    '开课没齐 submitIntake → GUARD_FAILED；intake 态 finish / 内部事件 segmentDone → BAD_TRANSITION；库逐字不变、零段单');

  // ── 同 rev 并发两次 Act 恰好成功一次 ──
  const A = await mkCourse(TA, { name: '主线课', rows: rows3, context: true, refs: true });
  const oA = (await call(TA, 'v2:courseFlowOpen', { notebookId: A.id })).data.flow;
  ok(oA.status === 'intake' && oA.requiredAction.kind === 'submit_intake', '主线课：进度表已有、设计未铺 → intake，开课信息已齐（submit_intake）');
  const [c1, c2] = await Promise.all([
    call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: oA.rev, action: 'submitIntake' }),
    call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: oA.rev, action: 'submitIntake' }),
  ]);
  const okN = [c1, c2].filter((x) => x.success).length;
  const loser = [c1, c2].find((x) => !x.success);
  const js0 = await stepJobs(oA.id);
  ok(okN === 1 && loser && loser.code === 'REV_CONFLICT' && (await rowOf(oA.id)).rev === oA.rev + 1 && js0.length === 1, `同 rev 并发两次 Act：恰好成功 1 次、另一次 REV_CONFLICT；rev 只 +1；段单只 1 张（${okN}/${loser && loser.code}/${js0.length}）`);
  let fA = await flowStore.get(oA.id, TA);
  ok(fA.status === 'blueprint_pending' && fA.activity.kind === 'blueprint_gen' && Number(fA.activity.jobId) === Number(js0[0].id) && js0[0].idempotency_key === `flow:${oA.id}:${fA.rev}:blueprint_gen:`, '登记的段单 = activity.jobId，幂等键 flow:<flowId>:<rev>:<kind>:<stage>');
  const rep = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: oA.rev, action: 'submitIntake' });
  ok(rep.code === 'REV_CONFLICT' && (await stepJobs(oA.id)).length === 1, '重复 Act（旧 rev）→ REV_CONFLICT，不重复登记');
  const busy = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'reviseBlueprint' });
  ok(busy.code === 'GUARD_FAILED' && busy.guard === 'noSegment', '段在跑时再点"改蓝图" → GUARD_FAILED（noSegment），不叠第二段');

  // ── 段结束：等待态零段单 ──
  fA = await stepFlow(TA, oA.id);
  ok(fA.status === 'blueprint_pending' && fA.activity === null && fA.requiredAction.kind === 'confirm_blueprint' && (await liveStep(oA.id)).length === 0 && (await stepJobs(oA.id))[0].status === 'done', '空段跑完 → 等老师确认蓝图：activity=null、count(queued|running 段单)=0');
  for (const n of [1, 2, 3]) await mkProduct(TA, A.id, n, 'design');
  const cb = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'confirmBlueprint' });
  ok(cb.success && cb.data.flow.status === 'sample_running' && cb.data.flow.sampleLesson === 1 && cb.data.executedEffects.includes('markReviewed') && cb.data.deferredEffects.length === 0 && (await liveStep(oA.id)).length === 1, 'B2：确认蓝图没选样章 → 默认进度表最小节次（第 1 节）→ 样章段（1 张单）；markReviewed 已执行（不再 deferred）');
  fA = await stepFlow(TA, oA.id);
  ok(fA.status === 'sample_review' && fA.activity === null && (await liveStep(oA.id)).length === 0, '样章段结束 → 样章待审，零段单');
  const as0 = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'approveSample' });
  ok(as0.code === 'GUARD_FAILED' && as0.guard === 'sampleComplete' && (await rowOf(oA.id)).rev === fA.rev && (await rowOf(oA.id)).status === 'sample_review', '样章 6 件没齐 → approveSample GUARD_FAILED，库不变');
  for (const st of ['ppt', 'lecture', 'quiz', 'homework', 'video']) await mkProduct(TA, A.id, 1, st);
  const as1 = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'approveSample' });
  fA = await flowStore.get(oA.id, TA);
  ok(as1.success && fA.status === 'batch_running' && fA.activity.kind === 'batch' && fA.activity.stage === 'ppt' && (await liveStep(oA.id)).length === 1, '样章通过 → 批量第 1 段（课件），恰好 1 张段单');

  // ── 托管互斥 + pause 不波及他课 ──
  const Y = await mkCourse(TA, { name: '另一门课', rows: rows3 });
  const ySt = await call(TA, 'v2:batchRunStart', { notebookId: Y.id, stage: 'lecture', items: [{ lessonNumber: 1, payload: {} }] });
  const yJob = ySt.data && ySt.data.runId;
  const hostB = await call(TA, 'v2:batchRunStart', { notebookId: A.id, stage: 'lecture', items: [{ lessonNumber: 2, payload: {} }] });
  const hostA = await call(TA, 'v2:autoPathStart', { notebookId: A.id, target: 'lecture' });
  ok(yJob > 0 && hostB.code === 'FLOW_HOSTED' && /这门课正由课程会话托管/.test(hostB.error) && hostA.code === 'FLOW_HOSTED' && /这门课正由课程会话托管/.test(hostA.error), '会话托管中：本课手动批量 / 目标直达 → 「这门课正由课程会话托管」；另一门课的批量照常登记');
  const liveBefore = (await liveStep(oA.id))[0];
  const pz = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'pause' });
  const yAfter = await store.get(yJob);
  ok(pz.success && pz.data.flow.status === 'paused' && pz.data.flow.resumeTo === 'batch_running' && pz.data.cancelled.includes(liveBefore.id) && (await store.get(liveBefore.id)).status === 'cancelled' && (await liveStep(oA.id)).length === 0, 'pause → 已暂停，只取消本会话段单（记 resume_to）');
  ok(yAfter.status === 'queued' && !yAfter.cancelRequested, 'pause 后同租户另一课的 batchRun 单状态不变（queued、无取消标记）');
  const mStart = await call(TA, 'v2:batchRunStart', { notebookId: A.id, stage: 'lecture', items: [{ lessonNumber: 2, payload: {} }] });
  fA = await flowStore.get(oA.id, TA);
  const rsBlocked = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'resume' });
  ok(mStart.success && mStart.data.runId > 0 && rsBlocked.code === 'MANUAL_RUN_LIVE' && (await rowOf(oA.id)).status === 'paused', '暂停后让出高级模式：手动批量可登记；此时会话 resume → MANUAL_RUN_LIVE（反向互斥），库不变');
  await call(TA, 'v2:batchRunCancel', { notebookId: A.id, stage: 'lecture' });
  const rs = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'resume' });
  fA = await flowStore.get(oA.id, TA);
  ok(rs.success && fA.status === 'batch_running' && fA.activity.stage === 'ppt' && fA.resumeTo === null && (await liveStep(oA.id)).length === 1, '停掉手动批量后 resume → 回到批量课件段，重登记恰好 1 张');

  // ── 读时自愈 / 巡检 ──
  await client.query('DELETE FROM jobs WHERE id = $1', [fA.activity.jobId]);
  const g1 = await call(TA, 'v2:courseFlowGet', { flowId: oA.id });
  const g2 = await call(TA, 'v2:courseFlowGet', { flowId: oA.id });
  ok(g1.data.healed && g1.data.healed.action === 'requeued' && g1.data.liveJobs.length === 1 && !g2.data.healed && (await liveStep(oA.id)).length === 1, '读时自愈：在跑却无活单 → 补登记恰好一张；再读不再补');
  await client.query('DELETE FROM jobs WHERE id = $1', [(await flowStore.get(oA.id, TA)).activity.jobId]);
  await Promise.all([call(TA, 'v2:courseFlowGet', { flowId: oA.id }), call(TA, 'v2:courseFlowGet', { flowId: oA.id }), call(TA, 'v2:courseFlowGet', { notebookId: A.id })]);
  ok((await liveStep(oA.id)).length === 1, '三个读并发同时自愈 → 仍恰好一张（行锁串行 + 幂等键）');
  fA = await flowStore.get(oA.id, TA);
  await client.query("UPDATE jobs SET status = 'done', finished_at = now() WHERE id = $1", [fA.activity.jobId]);
  const g3 = await call(TA, 'v2:courseFlowGet', { flowId: oA.id });
  ok(g3.data.healed && g3.data.healed.action === 'requeued' && (await liveStep(oA.id)).length === 1, '段单已 done 但会话没推进 → 同样补一张');
  ok(Number((await flowStore.get(oA.id, TA)).activity.heals) === 3, '同一段的补登记次数记在 activity.heals（到 3 次再丢就判中断，见下方中断课）');
  await client.query(`UPDATE course_flows SET activity = activity - 'heals' WHERE id = $1`, [oA.id]);   // 门禁：清零计数再测巡检
  await client.query('DELETE FROM jobs WHERE id = $1', [(await flowStore.get(oA.id, TA)).activity.jobId]);
  const pt = await flowStore.patrol();
  const pt2 = await flowStore.patrol();
  ok(pt.healed.some((h) => h.flowId === oA.id && h.action === 'requeued') && !pt2.healed.some((h) => h.flowId === oA.id) && (await liveStep(oA.id)).length === 1, 'API 进程巡检（stallWatch 每分钟）：补一张；第二轮不再补');

  // ── 段接续：下一段单恰好一张 ──
  const stagesSeen = []; const liveCounts = [];
  for (let i = 0; i < 5; i++) {
    const cur = await flowStore.get(oA.id, TA);
    stagesSeen.push(cur.activity && cur.activity.stage);
    await stepFlow(TA, oA.id);
    liveCounts.push((await liveStep(oA.id)).length);
  }
  fA = await flowStore.get(oA.id, TA);
  ok(stagesSeen.join(',') === 'ppt,lecture,quiz,homework,video' && liveCounts.join(',') === '1,1,1,1,0', `批量 5 段逐段自接续：每段结束后下一段单恰好一张（${liveCounts.join(',')}），最后一段后零单`);
  ok(fA.status === 'acceptance' && fA.activity === null && fA.requiredAction.kind === 'accept', '最后一段结束 → 验收（等老师）');
  const keys = (await stepJobs(oA.id)).map((j) => j.idempotency_key);
  ok(new Set(keys).size === keys.length, `这个会话的段单幂等键两两不同（${keys.length} 张，无重复登记）`);

  // ── 验收：acceptItems / 重做上限 / finish（H11）/ reopen / abandon ──
  const ai = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'acceptItems', args: { items: [{ lessonNumber: 1, stage: 'ppt' }] } });
  ok(ai.success && ai.data.flow.status === 'acceptance' && ai.data.executedEffects.includes('markReviewed') && ai.data.executedEffects.includes('computeOutcome') && ai.data.flow.outcome && ai.data.deferredEffects.length === 0, '逐件通过（所选无红）→ 仍在验收；B2：markReviewed + 重算 outcome 已执行');
  fA = await flowStore.get(oA.id, TA);
  const fin0 = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'finish' });
  ok(fin0.code === 'GUARD_FAILED' && fin0.guard === 'allReviewedNoRed', 'H11：第 2、3 节还没有 6 件 → finish GUARD_FAILED（不看"流程跑完"）');
  let reworks = 0; let lastCode = '';
  for (let i = 0; i < 4; i++) {
    const cur = await flowStore.get(oA.id, TA);
    const r = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: cur.rev, action: 'steer', args: { item: 'L1:ppt' } });
    if (r.success) { reworks++; await stepFlow(TA, oA.id); } else lastCode = r.guard;
  }
  ok(reworks === 3 && lastCode === 'underReworkLimit' && (await flowStore.get(oA.id, TA)).reworkCounts['L1:ppt'] === 3, `验收一句话改：同一件重做 3 次后第 4 次被拦（重做 ${reworks} 次）`);
  for (const n of [2, 3]) for (const st of ['ppt', 'lecture', 'quiz', 'homework', 'video']) await mkProduct(TA, A.id, n, st, n === 3 && st === 'quiz' ? { metadata: { autoPath: { reviewed: false } } } : {});
  fA = await flowStore.get(oA.id, TA);
  const fin1 = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'finish' });
  ok(fin1.code === 'GUARD_FAILED', 'H11：还有一件自动铺路产物未复核 → finish 仍被拦');
  await ctx.runAs({ userId: TA }, async () => { const db = dbOf(TA); const a = (await db.listArtifacts({ notebookId: A.id })).find((x) => x.stage === 'quiz' && x.metadata && x.metadata.autoPath); await db.updateArtifact(a.id, { metadata: { ...a.metadata, autoPath: { ...a.metadata.autoPath, reviewed: true } } }); });
  const fin2 = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'finish' });
  ok(fin2.success && fin2.data.flow.status === 'done' && fin2.data.flow.finishedAt && fin2.data.executedEffects.includes('unlockReport') && fin2.data.report && fin2.data.report.unlocked === true, '全部已复核且无红 → done（finished_at 落库）；unlockReport：报告闸无未复核自动产物');
  const ro = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fin2.data.flow.rev, action: 'reopen' });
  ok(ro.success && ro.data.flow.status === 'acceptance' && ro.data.flow.finishedAt === null, 'done → reopen → 回验收');
  const ab = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: ro.data.flow.rev, action: 'abandon' });
  const reopenNew = await call(TA, 'v2:courseFlowOpen', { notebookId: A.id });
  ok(ab.success && ab.data.flow.status === 'abandoned' && reopenNew.data.flow.id !== oA.id && !reopenNew.data.reused && reopenNew.data.flow.status === 'acceptance', '放弃后同课可开新会话（旧的是终态，不占唯一索引）；产物还在 → bootstrap 直接到验收');
  await call(TA, 'v2:courseFlowAct', { flowId: reopenNew.data.flow.id, rev: reopenNew.data.flow.rev, action: 'abandon' });

  // ── 段失败 / 反复丢单 → 中断，resume 重跑 ──
  const Z = await mkCourse(TA, { name: '中断课', rows: rows3, context: true, refs: true });
  const oZ = (await call(TA, 'v2:courseFlowOpen', { notebookId: Z.id })).data.flow;
  await call(TA, 'v2:courseFlowAct', { flowId: oZ.id, rev: oZ.rev, action: 'submitIntake' });
  let fZ = await flowStore.get(oZ.id, TA);
  await client.query("UPDATE jobs SET status = 'failed', error = '模拟：重试 3 次仍失败', finished_at = now() WHERE id = $1", [fZ.activity.jobId]);
  const gz1 = await call(TA, 'v2:courseFlowGet', { flowId: oZ.id });
  fZ = gz1.data.flow;
  ok(gz1.data.healed && gz1.data.healed.action === 'failed' && fZ.status === 'failed' && fZ.resumeTo === 'blueprint_pending' && fZ.requiredAction.kind === 'segment_failed' && /重试 3 次/.test(fZ.requiredAction.items[0]) && (await liveStep(oZ.id)).length === 0, '段单 failed → 自愈判中断（不无限补单），失败原因写进 required_action');
  const rz = await call(TA, 'v2:courseFlowAct', { flowId: oZ.id, rev: fZ.rev, action: 'resume' });
  ok(rz.success && rz.data.flow.status === 'blueprint_pending' && rz.data.flow.activity.kind === 'blueprint_gen' && (await liveStep(oZ.id)).length === 1, '中断后 resume → 重登记失败的那一段（恰好 1 张）');
  fZ = await flowStore.get(oZ.id, TA);
  await client.query(`UPDATE course_flows SET activity = activity || '{"heals":3}'::jsonb WHERE id = $1`, [oZ.id]);
  await client.query('DELETE FROM jobs WHERE id = $1', [fZ.activity.jobId]);
  const gz2 = await call(TA, 'v2:courseFlowGet', { flowId: oZ.id });
  ok(gz2.data.flow.status === 'failed' && /反复丢失/.test(gz2.data.flow.requiredAction.items[0]), `同一段已补登记 ${flowStore.MAX_HEALS} 次仍丢 → 判中断（防无限补单）`);

  // ── 段中 kill → 租约过期接手 → 已完成节不重做 ──
  const K = await mkCourse(TA, { name: 'kill 课', rows: rows3, context: true, refs: true });
  const oK = (await call(TA, 'v2:courseFlowOpen', { notebookId: K.id })).data.flow;
  const counts = {}; let hang = null;
  segments.setSegmentImpl('blueprint_gen', async (sctx) => {
    const r = await segments.forEachSection(['s1', 's2', 's3'], async (id) => {
      counts[id] = (counts[id] || 0) + 1;
      if (id === 's3' && sctx.checkpoint && !(sctx.checkpoint.done || []).includes('s3') && !hang) { hang = new Promise(() => {}); await hang; }   // 第一任做完 s1 s2 后"死"在 s3
    }, sctx);
    return r.stopped ? { ok: false, error: 'stopped' } : { ok: true, summary: `做了 ${r.ran.join(',')}` };
  });
  const otherLive = (await client.query(`SELECT count(*)::int AS n FROM jobs WHERE channel = $1 AND status IN ('queued', 'running')`, [STEP])).rows[0].n;
  await call(TA, 'v2:courseFlowAct', { flowId: oK.id, rev: oK.rev, action: 'submitIntake' });
  const revBefore = (await flowStore.get(oK.id, TA)).rev;
  const w1 = runWorkerLoop({ handlers: inv.HANDLERS, ctx }, { name: 'kw1', pollMs: 40, leaseSec: 2, heartbeatMs: 300, channels: [STEP], log: () => {} });
  const mid = await until(async () => { const j = (await stepJobs(oK.id))[0]; const full = j && await store.get(j.id); return full && full.checkpoint && (full.checkpoint.done || []).length === 2 ? full : null; });
  w1.stop({ kill: true });
  await sleep(2600);
  const w2 = runWorkerLoop({ handlers: inv.HANDLERS, ctx }, { name: 'kw2', pollMs: 40, leaseSec: 2, heartbeatMs: 300, channels: [STEP], log: () => {} });
  const fK = await until(async () => { const f = await flowStore.get(oK.id, TA); return f.status === 'blueprint_pending' && f.activity === null ? f : null; });
  w2.stop();
  const kj = (await stepJobs(oK.id))[0];
  ok(otherLive === 0 && mid && mid.attempt === 1 && mid.worker === 'kw1', '第一任 Worker 做完 s1、s2 并记断点后被 kill（租约 2 秒）');
  ok(fK && kj.worker === 'kw2' && Number(kj.attempt) === 2 && kj.status === 'done', `租约过期 → kw2 接手（attempt=${kj.attempt}），段跑完`);
  ok(counts.s1 === 1 && counts.s2 === 1 && counts.s3 === 2 && fK.rev === revBefore + 1, `已完成节不重做：s1=${counts.s1} s2=${counts.s2}（s3 第一任死在半路、接手者补做）；会话只推进一次（rev ${revBefore}→${fK && fK.rev}）`);
  segments.setSegmentImpl('blueprint_gen', segments.emptySegment);

  // ── 陈旧段单 / run_events 带 flow_id ──
  const stale = await ctx.runAs({ userId: TA }, () => inv.invokeHandlerWithEvent(STEP, { __job: { id: 999999, attempt: 1, checkpoint: {}, isCancelled: () => false } }, { flowId: oK.id }));
  ok(stale.success && stale.data.stale === true && (await flowStore.get(oK.id, TA)).rev === fK.rev, '不归会话所有的段单（别处投的同通道单）→ stale，会话不动');
  const ej = (await store.enqueue({ tenant: TA, channel: 'test:flowEvent', payload: {}, scope: { notebookId: K.id, flowId: oK.id } })).job;
  await runJobById(ej.id);
  const tl = await call(TA, 'v2:courseFlowTimeline', { flowId: oK.id });
  const types = tl.data.events.map((e) => e.type);
  ok(tl.success && ['flow.open', 'flow.act', 'segment.start', 'segment.done', 'sub.step'].every((t) => types.includes(t)) && tl.data.events.every((e) => e.flowId === oK.id), `Timeline 按 flow_id 串起会话级 / 段内 / 段里子步骤事件（${[...new Set(types)].join(',')}）`);
  const sub = tl.data.events.find((e) => e.type === 'sub.step');
  const opened = tl.data.events.find((e) => e.type === 'flow.open');
  ok(sub && sub.runId === ej.id && opened && opened.runId === 0, '段里子步骤经 boot.runEvent（Worker setScope 带 flowId）写 flow_id；会话级事件 run_id=0（不混进任何运行单的「经过」）');
  ok((await runEvents.append({ runId: 0, tenant: TA, type: 'x' })) === null && (await runEvents.list(opened.runId || 1, 'nobody')).length === 0, 'run_id=0 且没 flowId 的事件不写（原约束不松）');
}

async function partD() {
  console.log('\n═══ D 段 · 计量 ═══\n');
  const flowChannels = ['v2:courseFlowGet', 'v2:courseFlowOpen', 'v2:courseFlowIntakeCheck', 'v2:courseFlowAct', 'v2:courseFlowStep', 'v2:courseFlowTimeline'];
  ok(flowChannels.every((c) => !Object.prototype.hasOwnProperty.call(credit.CHANNEL_STAGE, c)) && credit.enabled() && flowChannels.every((c) => !credit.meter.watches(c)), '会话通道 ∉ CHANNEL_STAGE，计量层不包它们（子调用走已计量 handler，同一幂等键只扣一次）');
  credit.setAdminCodes(new Set());
  const S = await credit.createSchool({ name: '会话测试学院', tier: '体验版' });
  const t = ctx.createInvite({ name: '会话老师', schoolId: S.schoolId }).userId;
  await credit.commitStage({ schoolId: S.schoolId, tenant: t, nb: 77, ln: 1, stage: 'ppt' });
  const e1 = await credit.estimateFlow(t, 77, [1, 2], ['ppt', 'lecture']);
  ok(e1.metered && e1.need === 50 + 15 + 15 && e1.items.length === 3 && !e1.items.some((x) => x.lessonNumber === 1 && x.stage === 'ppt') && e1.ok, `estimateFlow 只累加没扣过的（第 1 节课件已扣 → need=${e1.need}）`);
  await credit.adjust(S.schoolId, -(e1.remaining - 10), '压到 10');
  const e2 = await credit.estimateFlow(t, 77, [1, 2], ['ppt', 'lecture']);
  ok(e2.ok === false && e2.remaining === 10 && e2.need === 80, '余额不够 → ok:false（样章通过的 creditEnough 守卫据此拦）');
  const legacy = ctx.createInvite({ name: '老码', quotaCNY: 100 }).userId;
  const e3 = await credit.estimateFlow(legacy, 77, [1], ['ppt']);
  ok(e3.metered === false && e3.ok === true, '老码 / 未挂学校 → 不计量（ok）');
  ok(typeof credit.meter.estimateFlow === 'function' && /estimateFor\(tenant, flow/.test(read('src/main/ipc/v2/course-flow.handlers.js')) && /global\.__yukeMeter/.test(read('src/main/ipc/v2/course-flow.handlers.js')), 'approveSample 的额度事实经 __yukeMeter.estimateFlow（只读，不占用）');
}

async function partE() {
  console.log('\n═══ E 段 · 老师拍板⑥：缺学时显式报错（不再 || 2）═══\n');
  const apSrc = read('src/main/ipc/v2/autopath.handlers.js');
  ok(!/Number\(row\.hours\)\s*\|\|\s*2/.test(apSrc) && !/hours\)\s*\|\|\s*2/.test(apSrc), '源码：autopath 不再有 `Number(row.hours) || 2`');
  let e = null; try { ap.lessonFormFromRow({ session: 3, content: 'x', week: 3 }); } catch (x) { e = x; }
  let e0 = null; try { ap.lessonFormFromRow({ session: 4, content: 'x', week: 4, hours: '0' }); } catch (x) { e0 = x; }
  const f3 = ap.lessonFormFromRow({ session: 5, content: 'x', week: 5, hours: 3 });
  ok(e && e.code === 'LESSON_HOURS_MISSING' && e.message === '第 3 次课缺学时，请到进度表补' && e0 && /第 4 次课缺学时/.test(e0.message) && f3.theoryHours + f3.practiceHours === 3, '行为：缺学时 / 学时为 0 → 抛「第 N 次课缺学时，请到进度表补」；有学时照旧拆理论 / 实践');
  ok(blockersLib.lessonHoursMissingText(7) === '第 7 次课缺学时，请到进度表补' && /lessonHoursMissingText\(Number\(row\.session\)\)/.test(apSrc) && /hoursBlockers\(\{ notebook, rows, designDone/.test(apSrc), '文案唯一出处 v2/intake-blockers（autopath 与课程会话开课检查同调）');
  ok(!/缺「每学时分钟数」/.test(apSrc) && /hoursBlockers\(\{ notebook: nb, rows, designDone/.test(read('src/main/ipc/v2/course-flow.handlers.js')), '缺项文案不再在 autopath 里各写一份（抽成共享函数，不复制）');
  ok(/try \{ lessonForm = lessonFormFromRow\(row\); \} catch \(e\)/.test(apSrc), '目标直达设计段：缺学时的节记失败步骤 + notes，不整批崩');
  const T = 'YK-FLOW-E';
  const nb = await mkCourse(T, { name: '缺学时批量课', rows: [{ session: 1, content: 'a', week: 1 }] });
  const r = await call(T, br.RUN_CHANNEL, { notebookId: nb.id, stage: 'design', items: [{ lessonNumber: 1 }], concurrency: 1 });
  ok(r.success && r.data.failed.length === 1 && r.data.failed[0].error === '第 1 次课缺学时，请到进度表补' && r.data.done.length === 0, '批量运行单（同路径 lessonFormFromRow）：缺学时的节 noRetry 判败并说清，不调设计生成');
  const pl = await ctx.runAs({ userId: T }, () => ap.buildPlan(dbOf(T), nb.id, 'ppt'));
  ok(pl.blockers.includes('第 1 次课缺学时，请到进度表补'), '目标直达预检：缺学时进 blockers（开始按钮不可点）——广纺织同样生效（老师拍板范围，见 DECISIONS）');
}

async function partF() {
  console.log('\n═══ F 段 · 接线静态断言 ═══\n');
  const reg = read('src/main/ipc/_registry.js');
  ok(/require\('\.\/v2\/course-flow\.handlers'\)/.test(reg) && /v2CourseFlowHandlers\.register\(ipcMain, getDeps\)/.test(reg) && !/courseFlow/.test(read('src/main/index.js')), 'H2：经 _registry 注册，index.js 零新增');
  const chans = ['v2:courseFlowGet', 'v2:courseFlowOpen', 'v2:courseFlowIntakeCheck', 'v2:courseFlowAct', 'v2:courseFlowStep', 'v2:courseFlowTimeline'];
  ok(chans.every((c) => inv.hasHandler(c)), '6 个通道都在 _invoke.HANDLERS（Worker / 进程内调用同一注册表）');
  const pre = read('src/preload/index.js');
  ok(['courseFlowGetV2', 'courseFlowOpenV2', 'courseFlowIntakeCheckV2', 'courseFlowActV2', 'courseFlowTimelineV2'].every((k) => pre.includes(k + ':')) && !/courseFlowStepV2/.test(pre), 'preload 暴露 5 个方法；Step 只给 Worker 不暴露');
  ok(CHANNEL_MAX_MIN['v2:courseFlowStep'] === 360, 'Worker 时限表 v2:courseFlowStep = 360 分钟');
  const g = spawnSync(process.execPath, [path.join(ROOT, 'scripts/gen-job-channels.js'), '--check'], { encoding: 'utf8' });
  const jc = JSON.parse(read('src/main/jobs/job-channels.json'));
  ok(g.status === 0 && chans.every((c) => !jc.channels.includes(c)), 'gen-job-channels --check 无漂移，会话通道不进 HTTP 自动投单清单');
  ok(chans.every((c) => read('scripts/gen-job-channels.js').includes(`'${c}'`)), 'gen-job-channels EXCLUDE 含 6 个会话通道（Act 调确认类 handler 不被误判为长通道）');
  const flowSrc = ['src/main/v2/course-flow-machine.js', 'src/main/v2/course-flow-segments.js', 'src/main/v2/course-flow-outcome.js', 'src/main/ipc/v2/course-flow.handlers.js', 'src/main/jobs/flow-store.js'].map(read).join('\n');
  ok(!/userForceAccept|acknowledgeSkippedReview/.test(flowSrc), 'H10：会话代码零 userForceAccept / acknowledgeSkippedReview（B2 段体一并扫）');
  ok(!/createAiClient|pickAiClient|resolveProviderConfig|aiClient/.test(flowSrc) && !/invokeHandler/.test(read('src/main/v2/course-flow-machine.js') + read('src/main/jobs/flow-store.js') + read('src/main/v2/course-flow-outcome.js')), '会话代码不直接建 AI 客户端（只经现有 handler 进程内调用）；状态机 / 账本 / outcome 零进程内调用');
  const srv = read('src/server/server.js');
  ok(/flowStore\.patrol\(\)/.test(srv.split('const stallWatch')[1] || '') && /require\(path\.join\(ROOT, 'src\/main\/jobs\/flow-store\.js'\)\)/.test(srv), 'API 进程巡检挂在 stallWatch 每分钟定时器上');
  ok(/flowId: sc\.flowId \|\| null/.test(read('src/server/boot.js')) && /tenant,/.test(read('src/server/boot.js')) && /global\.__yukeJobs = makeJobsApi\(\)/.test(read('src/server/boot.js')), 'boot：__yukeJobs 抽成 makeJobsApi（门禁用同一份）、带 tenant()、runEvent 从 scope 带 flowId');
  ok(/\.\.\.\(sc\.flowId \? \{ flowId: sc\.flowId \} : \{\}\)/.test(read('src/main/jobs/worker.js')), 'Worker setScope 带 flowId（段里子调用的事件自动归会话）');
  ok(/flowStore\.hostedBlock\(/.test(read('src/main/ipc/v2/batch-run.handlers.js')) && /flowStore\.hostedBlock\(/.test(read('src/main/ipc/v2/autopath.handlers.js')), '互斥守卫：batchRunStart / autoPathStart 各一处 hostedBlock');
  const pkg = JSON.parse(read('package.json'));
  ok(/node scripts\/verify-course-flow\.js/.test(pkg.scripts['verify:gate'] || '') && pkg.scripts['verify:course-flow'] === 'node scripts/verify-course-flow.js', '本门禁进 verify:gate，另设 npm run verify:course-flow');
}


// ═══ G 段 · B2 编排段（真段 + 假生成 handler · 方案 §5 B2 判据逐条）═══
const LEAF = { ppt: 'v2:pptLessonBatchStep', lecture: 'v2:lectureLessonBatchStep', quiz: 'v2:quizLessonBatchStep', homework: 'v2:homeworkLessonBatchStep', video: 'v2:generateMicroVideo' };
const PPT_LECTURE_CHANNELS = ['v2:batchRun', 'v2:pptLessonBatchStep', 'v2:generatePptPlan', 'v2:confirmPptStage', 'v2:lectureLessonBatchStep', 'v2:lessonGenerateDraft', 'v2:lessonGenerateFormal', 'v2:lessonSave', 'v2:lessonConfirm'];
const rows2 = (hw = [1, 2]) => [1, 2].map((n) => ({ session: n, week: n, content: '主题' + n, hours: 2, ...(hw[n - 1] == null ? {} : { homework: hw[n - 1] }) }));

async function partG() {
  console.log('\n═══ G 段 · B2 编排段（真段 + 假生成 handler，方案 §5 B2 判据）═══\n');
  for (const k of machine.SEGMENT_KINDS) segments.setSegmentImpl(k, null);   // 回到 B2 真段
  // 真 handler 也记调用序列（包一层，内层仍是计量层 → 真函数）
  for (const ch of ['v2:autoPathRun', 'v2:batchRun', 'v2:pptLessonBatchStep', 'v2:lectureLessonBatchStep', 'v2:quizLessonBatchStep', 'v2:homeworkLessonBatchStep', 'v2:autoPathMarkReviewed']) {
    const orig = inv.HANDLERS.get(ch);
    inv.HANDLERS.set(ch, async (ev, ...a) => { FK.calls.push({ ch, p: a[0] }); return orig(ev, ...a); });
  }
  const T = 'YK-FLOW-G';
  const since = () => FK.calls.length;
  const callsFrom = (i, nb) => FK.calls.slice(i).filter((c) => Number(c.p && c.p.notebookId) === Number(nb));
  const lnOfCall = (c) => Number((c.p && (c.p.lessonNumber || (c.p.lessonMeta && c.p.lessonMeta.lessonNumber) || (c.p.lessonContext && c.p.lessonContext.lessonNumber)))) || 0;
  const act = (tenant, flow, action, args) => call(tenant, 'v2:courseFlowAct', { flowId: flow.id, rev: flow.rev, action, args });
  const fresh = (tenant, id) => flowStore.get(id, tenant);
  const arts = (tenant, nbId) => ctx.runAs({ userId: tenant }, () => dbOf(tenant).listArtifacts({ notebookId: nbId }));
  const latestOf = async (tenant, nbId, stage, ln) => (await arts(tenant, nbId)).filter((a) => a.stage === stage && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === ln).sort((a, b) => Number(b.id) - Number(a.id))[0];
  const confirmedOf = async (tenant, nbId, stage) => ctx.runAs({ userId: tenant }, () => ap.confirmedByLesson(dbOf(tenant), nbId, stage));
  const confirmSavedPpt = async (tenant, nbId, ln) => {
    const draft = await latestOf(tenant, nbId, 'ppt', ln);
    const result = await call(tenant, 'v2:confirmPptStage', { notebookId: nbId,
      lessonContext: { lessonNumber: ln }, pptPages: draft.content.pptPages });
    if (!result.success || result.data.artifactId !== draft.id) throw Error('测试中的显式课件确认未确认已保存版本');
  };
  const continueSampleAfterPpt = async (tenant, flow, nbId) => {
    await confirmSavedPpt(tenant, nbId, 1);
    return (await act(tenant, flow, 'steer', { item: 'L1:lecture' })).data.flow;
  };
  const STAGES6 = ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video'];

  const firstCourse = await mkCourse(T, { name: '首课闭环回归', rows: rows2(), context: true, refs: true });
  const firstDb = dbOf(T);
  await ctx.runAs({ userId: T }, async () => {
    const book = await firstDb.getNotebookById(firstCourse.id);
    const schedule = (await firstDb.listArtifacts({ notebookId: firstCourse.id })).find(item => item.type === 'schedule_table');
    const rows = schedule.content.schedule.map(row => ({ ...row, durationMinutes: 90 }));
    const point = { id: 'evidence', title: '核对证据', objective: '在核对单标注来源', difficulty: 2,
      estimateMinutes: 30, disposition: 'required', sourceKind: 'teacher-design', sourceNote: '回归课活动安排' };
    const plan = {
      sourceFingerprint: require('../src/main/services/course-material-write.service').fingerprint(book.courseMaterials || []),
      totalMinutes: 180, points: [point],
      lessons: rows.map(row => ({ session: row.session, minutes: 90, activities: [
        { kind: 'explain', minutes: 60, pointIds: [point.id] },
        { kind: 'review', minutes: 30, pointIds: [point.id], evidence: '填写核对单' },
      ] })),
    };
    await firstDb.updateArtifact(schedule.id, { content: { ...schedule.content, schedule: rows, teachingPlan: plan } });
  });
  const approvalCourse = await mkCourse(T, { name: '蓝图独立核准验收', rows: rows2(), context: true, refs: true });
  const scheduleFor = async id => (await arts(T,id)).find(a => a.type === 'schedule_table');
  const template = await scheduleFor(firstCourse.id);
  const initial = await scheduleFor(approvalCourse.id);
  const savePlan = async content => ctx.runAs({userId:T}, () => firstDb.updateArtifact(initial.id,{content}));
  const book = await ctx.runAs({userId:T}, () => firstDb.getNotebookById(approvalCourse.id));
  const originalContent = {...template.content, teachingPlan:{...template.content.teachingPlan,
    sourceFingerprint:require('../src/main/services/course-material-write.service').fingerprint(book.courseMaterials || [])}};
  await savePlan(originalContent);
  const stamp = a => require('../src/main/services/artifact-revision.service').version(a);
  const opened = (await call(T,'v2:courseFlowOpen',{notebookId:approvalCourse.id})).data.flow;
  const approvalArgs = {artifactId:initial.id,version:stamp(await scheduleFor(approvalCourse.id))};
  const denied = await act(T,opened,'reviseBlueprint',{generateMissing:true,lessonNumbers:[1]});
  const wrong = await act(T,opened,'approveCourseBlueprint',{...approvalArgs,version:'stale'});
  const approved = await act(T,opened,'approveCourseBlueprint',approvalArgs);
  const readFlow = async () => (await call(T,'v2:courseFlowGet',{flowId:opened.id})).data;
  const refreshed = await readFlow();
  ok(opened.status === 'blueprint_pending' && denied.code === 'BLUEPRINT_APPROVAL_REQUIRED' &&
    wrong.code === 'BLUEPRINT_CHANGED' && approved.success && approved.data.job === null && refreshed.liveJobs.length === 0 &&
    refreshed.flow.plan.blueprintApproval.version === approvalArgs.version && refreshed.flow.plan.blueprintApproval.totalMinutes === 180,
    '零教学设计可独立核准，拒绝过期版本与提前生成，刷新恢复确认且不产生任务');
  const reopened = await act(T,refreshed.flow,'reopenCourseBlueprint');
  ok(reopened.success && !(await readFlow()).flow.plan.blueprintApproval, '返回修改蓝图持久化清除核准');
  await act(T,reopened.data.flow,'approveCourseBlueprint',approvalArgs);
  await savePlan({...originalContent, teachingPlan:{...originalContent.teachingPlan,totalMinutes:1}});
  const invalidated = await readFlow();
  const badMinutes = await act(T,invalidated.flow,'approveCourseBlueprint',{...approvalArgs,version:stamp(await scheduleFor(approvalCourse.id))});
  ok(!invalidated.flow.plan.blueprintApproval && invalidated.flow.requiredAction.kind === 'confirm_blueprint' &&
    !badMinutes.success && invalidated.liveJobs.length === 0, '上游蓝图改动重新核准；课时不平衡阻断确认');
  const unsupported = {...originalContent.teachingPlan.points[0],sourceKind:'material',source:{materialId:'missing'}};
  await savePlan({...originalContent,teachingPlan:{...originalContent.teachingPlan,points:[unsupported]}});
  const rejected = await act(T,invalidated.flow,'approveCourseBlueprint',{...approvalArgs,version:stamp(await scheduleFor(approvalCourse.id))});
  ok(!rejected.success && !(await readFlow()).flow.plan.blueprintApproval,'缺少可核验知识点依据不进入教学设计');
  await savePlan(originalContent);
  const newlyApproved = await act(T,invalidated.flow,'approveCourseBlueprint',{...approvalArgs,version:stamp(await scheduleFor(approvalCourse.id))});
  const generateOne = await act(T,newlyApproved.data.flow,'reviseBlueprint',{generateMissing:true,lessonNumbers:[1]});
  await stepFlow(T,generateOne.data.flow.id);
  const afterDesign = (await readFlow()).flow;
  const draft = await latestOf(T,approvalCourse.id,'design',1);
  const early = await act(T,afterDesign,'openMaterialsWorkspace',{sampleLesson:1});
  ok(draft && !draft.confirmed && !early.success && !(await latestOf(T,approvalCourse.id,'design',2)),
    '仅生成所选课次的教学设计候选；教师未确认不能进入制作');
  const adopted = await call(T,'v2:confirmDesign',{notebookId:approvalCourse.id,artifactId:draft.id});
  const workspace = await act(T,afterDesign,'openMaterialsWorkspace',{sampleLesson:1});
  ok(adopted.success && workspace.success && !workspace.data.job && workspace.data.flow.status === 'sample_review' &&
    workspace.data.flow.sampleLesson === 1 && !(await readFlow()).liveJobs.length,
    '老师明确确认教学设计后打开材料制作台，零生成任务');
  const liveMaterial = (await store.enqueue({tenant:T,channel:'v2:batchRun',payload:{},scope:{notebookId:approvalCourse.id,stage:'lesson_materials'}})).job;
  const busyBack = await act(T,workspace.data.flow,'returnToDesign');
  const busySummary = await act(T,workspace.data.flow,'openAcceptance');
  ok(busyBack.code === 'MATERIALS_RUNNING' && busySummary.code === 'MATERIALS_RUNNING' &&
    busySummary.data.jobId === liveMaterial.id && (await store.get(liveMaterial.id,T)).status === 'queued',
    '材料批次在途时提示原任务编号并保留任务');
  await store.cancel(liveMaterial.id,T);
  const returned = await act(T,workspace.data.flow,'returnToDesign');
  const reentered = await act(T,returned.data.flow,'openMaterialsWorkspace',{sampleLesson:1});
  const summary = await act(T,reentered.data.flow,'openAcceptance');
  ok(returned.data.flow.plan.blueprintApproval && returned.data.flow.status === 'blueprint_pending' &&
    summary.data.flow.status === 'acceptance' && !summary.data.job && summary.data.flow.outcome && !(await readFlow()).liveJobs.length,
    '返回教学设计、查看汇总都保留审批，无隐藏批量任务');
  const snapshot = await call(T,'v2:courseFlowOutcome',{flowId:opened.id});
  const outRead = await readFlow();
  ok(snapshot.success && snapshot.data.outcome.summary.total>0 && outRead.flow.rev===summary.data.flow.rev &&
    !(await call('other-tenant','v2:courseFlowOutcome',{flowId:opened.id})).success && outRead.liveJobs.length===0,
    '跨阶段读取最新整课汇总不排单、不修改版本，其他租户不可读');
  const materialsAgain=await act(T,outRead.flow,'openMaterialsWorkspace',{sampleLesson:1});
  const materialSnapshot=await call(T,'v2:courseFlowOutcome',{flowId:opened.id});
  const missingDesign=await act(T,materialsAgain.data.flow,'openMaterialsWorkspace',{sampleLesson:2});
  ok(materialsAgain.success && materialsAgain.data.flow.status==='sample_review' && !materialsAgain.data.job &&
    materialSnapshot.success && !missingDesign.success && (await readFlow()).flow.rev===materialsAgain.data.flow.rev,
    '从验收打开已确认设计的课次；制作阶段亦可看汇总，未确认课次仍受保护');
  const fromMaterials=await act(T,materialsAgain.data.flow,'reviseBlueprint',{lessonNumbers:[2],generateMissing:true});
  ok(fromMaterials.success && fromMaterials.data.flow.status==='blueprint_pending' && fromMaterials.data.job,
    '材料制作期间返回教学设计并明确要求生成时，正常登记设计任务');
  await stepFlow(T,opened.id);
  const firstCalls = since();
  const firstOpen = await call(T, 'v2:courseFlowOpen', { notebookId: firstCourse.id, args: { firstLessonOnly: true } });
  ok(firstOpen.success && firstOpen.data.flow.status === 'blueprint_pending', '首课直接读取确认版蓝图，尚无全课设计亦可进入');
  const started = await act(T, firstOpen.data.flow, 'confirmBlueprint', { sampleLesson: 1 });
  let firstFlow = await stepFlow(T, started.data.flow.id);
  ok(firstFlow.status === 'sample_review' && firstFlow.plan.blueprintVersion && !firstFlow.plan.batchStages.length,
    '首课等待审阅，任务固定蓝图版本，不登记整课批量');
  await confirmSavedPpt(T, firstCourse.id, 1);
  const continued = await act(T, firstFlow, 'continueSample', {});
  firstFlow = await stepFlow(T, continued.data.flow.id);
  const firstDeliverable = await ctx.runAs({ userId: T }, () =>
    require('../src/main/services/first-lesson-export.service').prepare(firstDb, firstCourse.id));
  ok(firstFlow.status === 'sample_review' && firstDeliverable.artifacts.length === 5 &&
    callsFrom(firstCalls, firstCourse.id).every(c => lnOfCall(c) <= 1) &&
    !(await arts(T, firstCourse.id)).some(a => a.type !== 'schedule_table' && Number(a.metadata?.lessonNumber) > 1),
    '教师确认第一节课件后续跑五件，第二节没有生成，导出只读取第一节确认版');

  const pack = await ctx.runAs({ userId: T }, () =>
    require('../src/main/services/first-lesson-export.service').render(firstDb, firstCourse.id));
  try {
    const JSZip = require('jszip');
    const expectedParts = new Map([
      ['教学设计.docx', 'word/document.xml'],
      ['教学课件.pptx', 'ppt/slides/slide1.xml'],
      ['课堂讲稿.docx', 'word/document.xml'],
      ['在线测验.html', null],
      ['课后作业.docx', 'word/document.xml'],
    ]);
    const opened = [];
    for (const file of pack.files) {
      const contents = await fs.promises.readFile(file.path);
      const part = expectedParts.get(file.name);
      if (part ? (await JSZip.loadAsync(contents)).file(part) :
        expectedParts.has(file.name) && /<html\b/i.test(contents.toString('utf8'))) opened.push(file.name);
    }
    ok(opened.length === expectedParts.size && new Set(opened).size === expectedParts.size,
      '首课导出实跑：五件文件均可读，课件存在第一页');
  } finally {
    await pack.cleanup();
  }


  // ── ⓪ Worker 死在讲稿半路 → 接手：环节断点隔离（ppt 的 done 不让 lecture 跳过）+ 不重复生成 ──
  const liveOther = (await client.query(`SELECT count(*)::int AS n FROM jobs WHERE channel = $1 AND status IN ('queued', 'running')`, [STEP])).rows[0].n;
  const K3 = await mkCourse(T, { name: 'G 断点课', rows: rows2(), context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, K3.id, n, 'design');
  let fK3 = (await call(T, 'v2:courseFlowOpen', { notebookId: K3.id })).data.flow;
  ok(fK3.status === 'blueprint_pending', 'G⓪ 断点课 bootstrap 到蓝图待确认');
  fK3 = (await act(T, fK3, 'confirmBlueprint')).data.flow;
  let i0 = since();
  fK3 = await stepFlow(T, fK3.id);
  fK3 = await continueSampleAfterPpt(T, fK3, K3.id);
  FK.hangLecture = { nb: K3.id, hung: false };
  const w1 = runWorkerLoop({ handlers: inv.HANDLERS, ctx }, { name: 'gw1', pollMs: 40, leaseSec: 2, heartbeatMs: 300, channels: [STEP], log: () => {} });
  await until(async () => FK.hangLecture.hung, { timeout: 15000 });
  const faMid = await fresh(T, fK3.id);
  const cpMid = (faMid.activity && faMid.activity.jobId ? (await store.get(faMid.activity.jobId)).checkpoint : null) || {};   // 讲稿没卡住（断点串了 → 讲稿被跳过）时这里为空，下面断言挂
  w1.stop({ kill: true });
  await sleep(2600);
  const w2 = runWorkerLoop({ handlers: inv.HANDLERS, ctx }, { name: 'gw2', pollMs: 40, leaseSec: 2, heartbeatMs: 300, channels: [STEP], log: () => {} });
  fK3 = await until(async () => { const f = await fresh(T, fK3.id); return f.status === 'sample_review' ? f : null; }, { timeout: 20000 });
  w2.stop();
  const kc = callsFrom(i0, K3.id);
  const lecArts = (await arts(T, K3.id)).filter((a) => a.stage === 'lecture' && Number(a.metadata && a.metadata.lessonNumber) === 1);
  ok(liveOther === 0 && FK.hangLecture.hung && !(cpMid.stages?.ppt?.done || []).includes(1) && !(cpMid.stages?.lecture?.done || []).includes(1),
    'G⓪ 已确认课件不进入讲稿继续单的检查点，卡住的讲稿不记录 done');
  ok(fK3 && kc.filter((c) => c.ch === LEAF.ppt).length === 1 && kc.filter((c) => c.ch === LEAF.lecture).length >= 1 && lecArts.length === 1,
    `G⓪ Worker 死在讲稿确认 → 租约接手：课件不重做（1 次）、讲稿重跑（${kc.filter((c) => c.ch === LEAF.lecture).length} 次）且沿用同一份讲稿（${lecArts.length} 份）→ 样章待审`);
  // 单元：runStage 拿到的是本环节子断点
  const sx = { db: dbOf(T), flow: { id: fK3.id, notebookId: K3.id, plan: fK3.plan }, job: { id: 1, attempt: 1 }, notebook: { name: 'x' }, notebookId: K3.id, courseName: 'x', cp: { stages: { ppt: { done: [2] } }, post: {}, extra: {} }, saveCp: async () => {}, isCancelled: () => false, log: () => {}, setProgress: () => {} };
  i0 = since();
  await ctx.runAs({ userId: T }, async () => { await segments.runStage(sx, 'ppt', [2]); await segments.runStage(sx, 'lecture', [2]); });
  const uc = callsFrom(i0, K3.id);
  ok(uc.filter((c) => c.ch === LEAF.ppt).length === 0 && uc.filter((c) => c.ch === LEAF.lecture && lnOfCall(c) === 2).length === 1, 'G⓪ 环节断点隔离（单元）：checkpoint.stages.ppt.done=[2] → 课件第 2 节跳过；同一段里讲稿第 2 节照跑（ppt 的 done 不串到 lecture）');

  // ── ① 开课任一缺项 → submitIntake 被拒，文案与 buildPlan blockers / checkPptReferenceGate 逐字同源 ──
  const cases = [
    { key: 'hours', o: { name: 'G 缺分钟课', minutesPerHour: 0, context: true, refs: true } },
    { key: 'refs', o: { name: 'G 缺参考课', context: true } },
    { key: 'preset', o: { name: 'G 缺预设课', context: true, refs: true, preset: false } },
    { key: 'materials', o: { name: 'G 缺素材课', refs: true } },
  ];
  const BLOCKING = ['hours', 'preset', 'materials'];   // B3 起课件参考三类是待补项（不拦开课），闸在样章课件前（G⑧）
  const got = {};
  for (const c of cases) {
    const nb = await mkCourse(T, c.o);
    const f = (await call(T, 'v2:courseFlowOpen', { notebookId: nb.id })).data.flow;
    const r = await act(T, f, 'submitIntake');
    const ic = (await call(T, 'v2:courseFlowIntakeCheck', { notebookId: nb.id })).data;
    const bp = await ctx.runAs({ userId: T }, () => ap.buildPlan(dbOf(T), nb.id, 'ppt'));
    const g = await ctx.runAs({ userId: T }, () => refGate.checkPptReferenceGate(dbOf(T), nb.id));
    got[c.key] = { r, ic, bp, g, rev0: f.rev, rev1: (await rowOf(f.id)).rev };
  }
  ok(BLOCKING.map((k) => got[k]).every((x) => x.r.code === 'GUARD_FAILED' && x.r.guard === 'intakeOk' && x.r.error === x.r.data.missing.join('；') && x.rev0 === Number(x.rev1) && JSON.stringify(x.r.data.missing) === JSON.stringify(x.ic.missing)),
    'G① 三类必填缺项各开一门课：submitIntake 全被拒（intakeOk），报错 = 缺项清单原话，与 IntakeCheck 逐字相同，库不变');
  ok(got.hours.bp.blockers.length === 1 && JSON.stringify(got.hours.r.data.missing) === JSON.stringify(got.hours.bp.blockers), `G① 学时类缺项与目标直达 buildPlan blockers 逐字相同（${got.hours.bp.blockers[0].slice(0, 16)}…）`);
  const refIt = got.refs.ic.items.find((i) => i.key === 'pptRefs');
  ok(!got.refs.g.ok && got.refs.r.success && got.refs.r.data.flow.status === 'blueprint_pending' && got.refs.ic.ok && refIt && !refIt.ok && refIt.blocking === false && refIt.missing.length === 1 && refIt.missing[0] === got.refs.g.error && got.refs.ic.todo.includes(got.refs.g.error),
    'G① B3 改口：参考三类缺 → 待补项不拦开课（新课开课时课件环节没解锁、进不了参考区，拦了 = 死锁），文案与 checkPptReferenceGate().error 逐字相同；样章课件处再拦（G⑧ fix_refs）');
  await act(T, got.refs.r.data.flow, 'abandon');
  ok(got.preset.r.data.missing.length === 1 && /学校预设/.test(got.preset.r.data.missing[0]) && got.materials.r.data.missing.length === 1 && /无素材/.test(got.materials.r.data.missing[0]), 'G① 学校预设 / 素材缺项各自单列');

  // ── ② 蓝图段：调用序列 == autoPathRun(target='ppt')，零课件 / 讲稿；复核不通过的节列入 required_action ──
  const M = await mkCourse(T, { name: 'G 主线课', context: true, refs: true });
  FK.schedules[M.id] = rows2([1, 2]);
  FK.reviewStatus[`${M.id}:design:2`] = 'bad';
  let fM = (await call(T, 'v2:courseFlowOpen', { notebookId: M.id })).data.flow;
  fM = (await act(T, fM, 'submitIntake')).data.flow;
  i0 = since();
  fM = await stepFlow(T, fM.id);
  const bpc = callsFrom(i0, M.id);
  ok(bpc[0]?.p.target === 'design' && !bpc.some(c => c.ch === 'v2:generateDesign'), '蓝图初次排课只准备进度表，等待老师勾选课次');
  const selectedStart = since();
  fM = (await act(T, fM, 'reviseBlueprint', {generateMissing:true,lessonNumbers:[1,2]})).data.flow;
  fM = await stepFlow(T, fM.id);
  const selectedCalls = callsFrom(selectedStart,M.id);
  ok(selectedCalls.filter(c => c.ch === 'v2:generateDesign').length === 2, '选择两节实际发起两次教学设计');
  ok(fM.status === 'blueprint_pending' && fM.activity === null && fM.requiredAction.kind === 'confirm_blueprint' && fM.requiredAction.items.length === 1 && fM.requiredAction.items[0].lessonNumber === 2 && fM.requiredAction.items[0].status === 'pending' && fM.sampleLesson === 1,
    'G② 蓝图段结束 → 蓝图待确认，required_action 列出复核不通过的第 2 节；样章默认 = 进度表最小节次（第 1 节）');
  const cbBad = await act(T, fM, 'confirmBlueprint', { sampleLesson: 2 });
  ok(cbBad.code === 'GUARD_FAILED' && cbBad.guard === 'blueprintReady' && Number((await rowOf(fM.id)).rev) === fM.rev, 'G② 还有复核不通过的节 → confirmBlueprint 被拒（库不变）');
  FK.reviewStatus[`${M.id}:design:2`] = 'ok';
  fM = (await act(T, fM, 'reviseBlueprint', { lessonNumber: 2, text: '加一个真实企业案例' })).data.flow;
  ok(fM.activity && fM.activity.kind === 'blueprint_revise' && fM.activity.args && fM.activity.args.text === '加一个真实企业案例', 'G② 一句话改蓝图：段参数随 activity 落库（resume 可原样重跑）');
  fM = await stepFlow(T, fM.id);
  const lastInstr = FK.designInstr.filter((d) => d.ln === 2).pop();
  ok(lastInstr && lastInstr.text === '加一个真实企业案例' && fM.requiredAction.items.length === 0 && (await confirmedOf(T, M.id, 'design')).has(2), 'G② reviseBlueprint → generateDesign{teacherInstruction} → 复核 ok → 确认；缺项清空');
  const cb = await act(T, fM, 'confirmBlueprint');
  fM = cb.data.flow;
  const bpArts = (await arts(T, M.id)).filter((a) => ['schedule', 'design'].includes(a.stage) && a.metadata && a.metadata.autoPath && a.status !== 'deleted');
  ok(cb.success && fM.status === 'sample_running' && fM.sampleLesson === 1 && cb.data.executedEffects.includes('markReviewed') && bpArts.length >= 3 && bpArts.filter((a) => a.confirmed && (a.stage === 'schedule' || Number(a.metadata.lessonNumber) === 1)).every((a) => a.metadata.autoPath.reviewed === true), 'G② confirmBlueprint 副作用：进度表 / 设计 autoPathMarkReviewed（只翻 reviewed）→ 登记样章段（第 1 节）');

  // ── ③ 样章段：6 件各一次、节次全为样章、环节顺序满足 stage-graph、课件 payload 字段集 == 页面端 ──
  i0 = since();
  fM = await stepFlow(T, fM.id);
  const stoppedCalls = callsFrom(i0, M.id);
  const missingAtPpt = fM.requiredAction.items;
  const draft1 = await latestOf(T, M.id, 'ppt', 1);
  const blockedApproval = await act(T, fM, 'approveSample');
  ok(fM.status === 'sample_review' && draft1 && !draft1.confirmed && draft1.metadata.autoPath.pendingConfirm === true &&
    missingAtPpt.some(item => item.stage === 'ppt' && item.status === 'pending') &&
    missingAtPpt.some(item => item.stage === 'lecture' && item.status === 'blocked') &&
    !stoppedCalls.some(c => [LEAF.lecture, 'v2:confirmPptStage'].includes(c.ch)) && blockedApproval.guard === 'sampleComplete',
    'G③ 课件候选待确认时不得自动确认、开讲稿或通过样章');
  fM = await continueSampleAfterPpt(T, fM, M.id);
  fM = await stepFlow(T, fM.id);
  const sc = callsFrom(i0, M.id);
  const runs = sc.filter((c) => c.ch === 'v2:batchRun');
  ok(runs.map((c) => c.p.stage).join(',') === 'ppt,lecture,quiz,homework,video' && runs.every((c) => c.p.fix === true && c.p.items.length === 1 && Number(c.p.items[0].lessonNumber) === 1), `G③ 样章段按环节各调一次 v2:batchRun{items:[第 1 节], fix:true}（${runs.map((c) => c.p.stage).join('→')}）`);
  const leafCalls = sc.filter((c) => Object.values(LEAF).includes(c.ch));
  const designL1 = FK.calls.filter((c) => c.ch === 'v2:generateDesign' && Number(c.p.notebookId) === M.id && Number(c.p.lessonMeta.lessonNumber) === 1).length;
  ok(Object.values(LEAF).every((ch) => leafCalls.filter((c) => c.ch === ch).length === 1) && leafCalls.every((c) => lnOfCall(c) === 1) && designL1 === 1, 'G③ 样章 6 件各生成一次（设计在蓝图段 1 次 + 课件 / 讲稿 / 测验 / 作业 / 微课各 1 次），节次全为样章第 1 节');
  const order = Object.keys(LEAF).sort((a, b) => sc.findIndex((c) => c.ch === LEAF[a]) - sc.findIndex((c) => c.ch === LEAF[b]));
  ok(order.every((st, i) => stageGraph.upstreamStages(st).every((u) => ['schedule', 'design', ...order.slice(0, i)].includes(u))), `G③ 环节先后满足 stage-graph 依赖（${order.join('→')}）`);
  const vmx = require('vm');
  const sb = {}; vmx.createContext(sb);
  vmx.runInContext(read('src/renderer/src/v2/workbench/batch-step.js').replace(/^export /gm, '') + '\n;this.__f = pptBatchStepPayload;', sb);
  const pageKeys = Object.keys(sb.__f({ notebookId: 1, lessonNumber: 1, courseName: 'x', pptState: {} })).sort();
  const pptCall = sc.find((c) => c.ch === LEAF.ppt);
  const srvKeys = Object.keys(pptCall.p).sort();
  const srvItemKeys = Object.keys(runs[0].p.items[0].payload).sort();
  ok(pageKeys.every(key => srvKeys.includes(key) && srvItemKeys.includes(key)), `G③ 课件整节单包含页面端所有字段（${pageKeys.join(',')}）`);
  ok(pptCall.p.styleMode === 'reference' && pptCall.p.externalReferences.length === 3 && pptCall.p.externalReferences.every((r) => !('imageBase64' in r)) && pptCall.p.templateKey === 'reference' && pptCall.p.imageStylePreset === 'flat', 'G③ 课件 payload 按库构造：reference 模式、三类已确认参考、无旧默认模板');
  const snap = fM.sampleSnapshot;
  ok(fM.status === 'sample_review' && fM.activity === null && fM.requiredAction.kind === 'review_sample' && fM.requiredAction.items.length === 0 && snap && snap.lessonNumber === 1 &&
    STAGES6.filter(st => st !== 'ppt').every(st => snap.items[st]?.artifactId > 0 && /^[0-9a-f]{40}$/.test(snap.items[st].hash) && snap.items[st].confirmed) &&
    snap.items.ppt.latestId === draft1.id && (await confirmedOf(T, M.id, 'ppt')).get(1)?.id === draft1.id,
    'G③ 样章保留已审课件的候选版本与其余 5 件确认快照');
  const l1c = await Promise.all(['ppt', 'lecture', 'quiz', 'homework', 'video'].map(async (st) => (await confirmedOf(T, M.id, st)).get(1)));
  ok(l1c[0]?.id === draft1.id && l1c.slice(1).every((a) => a && a.metadata.autoPath && a.metadata.autoPath.target === 'flow' && a.metadata.autoPath.flowId === fM.id && a.metadata.autoPath.reviewed === false), 'G③ 课件沿用显式确认版本，其余样章件保留会话审阅标记');
  ok(['v2:quizConfirm', 'v2:homeworkConfirm', 'v2:confirmMicroVideo'].every((ch) => sc.filter((c) => c.ch === ch).length === 1) && !sc.some((c) => c.ch === 'v2:imageBatchRun'), 'G③ 测验 / 作业 / 微课复核 ok 后各确认一次；拍板①：默认不配图（零 imageBatchRun）');
  const hwc = FK.hwCounts.filter((x) => x.nb === M.id && x.ln === 1);
  ok(hwc.length === 1 && hwc[0].n === 1 && hwc[0].source === 'schedule', 'G③ ⑦ 作业题数 = 进度表该节「作业次数」（第 1 节 1 次），不再写死 4');
  const unrev = await ctx.runAs({ userId: T }, () => ap.hasUnreviewedAutoPath(dbOf(T), M.id));
  ok(['lecture', 'quiz', 'homework', 'video'].every((s) => unrev.includes(s)), `G③ 报告闸对未审阅的会话产物生效：${unrev.join(',')}`);
  const stBad = await act(T, fM, 'steer', { item: 'L2:ppt' });
  const stTxt = await act(T, fM, 'steer', { item: 'L1:ppt', note: '长'.repeat(121) });   // D2 改口：非设计件也能带一句话；这里改测「原话超 120 字」
  const fM3 = await fresh(T, fM.id);
  const nbM3 = await ctx.runAs({ userId: T }, () => dbOf(T).getNotebookById(M.id));
  ok(stBad.code === 'BAD_REQUEST' && /第 1 节/.test(stBad.error) && stTxt.code === 'TEXT_TOO_LONG' && !fM3.activity && !(fM3.reworkCounts || {})['L1:ppt'] && fM3.rev === fM.rev && !(nbM3.teacherPrefs && nbM3.teacherPrefs.items && nbM3.teacherPrefs.items.length),
    'G③ steer 限制：样章阶段只改样章节；D2 起非设计件也可带一句话，但原话超 120 字 → TEXT_TOO_LONG（不登记重做、不计次数、不写偏好、rev 不动）');

  // ── ④ 样章通过 → 批量段：剩余节次从产物推出、已确认节跳过、不通过件零 confirm、托管互斥 ──
  await mkProduct(T, M.id, 2, 'quiz');                  // 第 2 节测验老师早就手做确认了 → 批量测验段应跳过
  FK.reviewStatus[`${M.id}:homework:2`] = 'bad';       // 第 2 节作业复核不通过 → 零 confirm
  const asp = await act(T, fM, 'approveSample', { reason: '样章整体可以，讲稿再口语一点' });
  fM = asp.data.flow;
  ok(asp.success && fM.status === 'batch_running' && fM.activity.stage === 'ppt' && asp.data.executedEffects.includes('proposePrefs') && fM.segments.prefsLog.slice(-1)[0].text === '样章整体可以，讲稿再口语一点', 'G④ 样章通过 → 批量第 1 段（课件）；老师理由只记录进 flow（segments.prefsLog，D 批前不写偏好）');
  const hb = await call(T, 'v2:batchRunStart', { notebookId: M.id, stage: 'ppt', items: [{ lessonNumber: 2, payload: {} }] });
  ok(hb.code === 'FLOW_HOSTED' && /课程会话托管/.test(hb.error), 'G④ 会话课件段在跑时 batchRunStart(ppt) → 「这门课正由课程会话托管」');
  const bstages = [];
  for (let k = 0; k < 5; k++) {
    const cur = await fresh(T, fM.id);
    i0 = since();
    await stepFlow(T, fM.id);
    bstages.push({ stage: cur.activity.stage, calls: callsFrom(i0, M.id) });
    if (cur.activity.stage === 'ppt') await confirmSavedPpt(T, M.id, 2);
  }
  fM = await fresh(T, fM.id);
  const itemsOf = (b) => b.calls.filter((c) => c.ch === 'v2:batchRun').map((c) => c.p.items.map((x) => Number(x.lessonNumber)).join(','));
  ok(bstages.map((b) => b.stage).join(',') === 'ppt,lecture,quiz,homework,video' && ['ppt', 'lecture', 'homework', 'video'].every((st) => itemsOf(bstages.find((b) => b.stage === st)).join('|') === '2'), 'G④ 批量一环节一段自接续；每段 items = 剩余节次（样章第 1 节已确认 → 只剩第 2 节）');
  const qb = bstages.find((b) => b.stage === 'quiz');
  ok(qb.calls.filter((c) => c.ch === 'v2:batchRun').length === 0 && !qb.calls.some((c) => c.ch === LEAF.quiz), 'G④ 已确认节跳过：第 2 节测验已有确认产物 → 测验段零生成调用');
  const hbStage = bstages.find((b) => b.stage === 'homework');
  const hw2 = await latestOf(T, M.id, 'homework', 2);
  ok(!hbStage.calls.some((c) => c.ch === 'v2:homeworkConfirm') && hw2 && hw2.confirmed !== true && hw2.metadata.autoPath.pendingConfirm === true && /复核 bad/.test(hw2.metadata.autoPath.reason), 'G④ 复核不通过件零 confirm：第 2 节作业留草稿并打 pendingConfirm（原因：复核 bad）');
  ok(fM.status === 'acceptance' && fM.requiredAction.kind === 'accept' && fM.outcome && fM.outcome.stages.join(',') === STAGES6.join(','), 'G④ 最后一段结束 → 验收，outcome 落库');

  // ── ⑤ outcome：与 reviewStageBatch 逐节一致；红黄绿 / 脏标记按节判 ──
  const oc = fM.outcome;
  let consistent = true;
  for (const st of STAGES6) {
    const rv = await call(T, 'v2:reviewStageBatch', { notebookId: M.id, stage: st });
    for (const it of rv.data.items) { const cell = oc.cells[outcomeLib.keyOf(it.lessonNumber, st)]; if (!cell || cell.review !== it.status) consistent = false; }
  }
  ok(consistent && oc.summary.total === 12, 'G⑤ outcome 每一格的复核结论 == v2:reviewStageBatch 该节结论（2 节 × 6 件）');
  ok(oc.red.includes('L2:homework') && oc.cells['L2:homework'].reasons.join('').includes('没有已确认产物'), 'G⑤ 第 2 节作业（没确认）→ 红');
  const dL1 = oc.dirty.filter((d) => d.lessonNumber === 1);
  ok(dL1.length > 0 && dL1.every((d) => !d.sameLesson) && ['lecture', 'quiz', 'homework', 'video'].every((st) => oc.cells[`L1:${st}`].color !== 'red'), `G⑤ 批量确认第 2 节把样章第 1 节标脏（环节级噪音 ${dL1.length} 件）→ 单列「需重看」、按节判定不算红`);
  ok(oc.red.includes('L2:quiz') && oc.cells['L2:quiz'].sameLessonDirty === true, 'G⑤ 第 2 节测验早于本节讲稿确认（本节上游在它之后又改过）→ 真脏 → 红');
  const bo = outcomeLib.buildOutcome({ lessons: [1], stages: ['ppt'], confirmed: { ppt: new Map([[1, { id: 9, metadata: {} }]]) }, reviews: { ppt: new Map([[1, { status: 'warn' }]]) } });
  ok(bo.yellow.join() === 'L1:ppt' && outcomeLib.finishable(bo) === true && outcomeLib.finishable(outcomeLib.buildOutcome({ lessons: [1], stages: ['ppt'], confirmed: { ppt: new Map([[1, { id: 9, metadata: { autoPath: { reviewed: false } } }]]) }, reviews: {} })) === false, 'G⑤ 复核 warn → 黄（可结束）；未复核的自动产物 → 不可结束');

  // ── ⑥ 验收：acceptItems 所选含红拒绝；finish 守卫；steer 重做本节下游；上限 3 ──
  const aRed = await act(T, fM, 'acceptItems', { items: ['L2:homework', 'L1:ppt'] });
  ok(aRed.code === 'GUARD_FAILED' && aRed.guard === 'selectedNoRed' && aRed.data.red.includes('L2:homework'), 'G⑥ acceptItems 所选含红项 → 拒绝');
  const f0 = await act(T, fM, 'finish');
  ok(f0.code === 'GUARD_FAILED' && f0.guard === 'allReviewedNoRed', 'G⑥ H11：有红 / 未复核 → finish 被拒');
  const noSave = FK.calls.length;
  FK.reviewStatus[`${M.id}:homework:2`] = 'ok';
  fM = (await act(T, fM, 'steer', { item: 'L2:homework' })).data.flow;
  i0 = since();
  fM = await stepFlow(T, fM.id);
  const rw1 = callsFrom(i0, M.id);
  ok(rw1.filter((c) => c.ch === LEAF.homework && lnOfCall(c) === 2).length === 1 && !rw1.some((c) => [LEAF.ppt, LEAF.lecture, LEAF.quiz, LEAF.video].includes(c.ch)) && (await confirmedOf(T, M.id, 'homework')).has(2) && fM.outcome.cells['L2:homework'].color === 'green', 'G⑥ 验收 steer「重做第 2 节作业」（无文字）→ 只重做该件（作业无下游）→ 复核 ok 才确认 → outcome 转绿');
  fM = (await act(T, fM, 'steer', { item: 'L2:design', text: '换成本地企业真实案例' })).data.flow;
  i0 = since();
  fM = await stepFlow(T, fM.id);
  const rw2 = callsFrom(i0, M.id);
  ok(FK.designInstr.filter((d) => d.ln === 2).pop().text === '换成本地企业真实案例' &&
    rw2.filter(c => c.ch === LEAF.ppt && lnOfCall(c) === 2).length === 1 &&
    !rw2.some(c => [LEAF.lecture, LEAF.quiz, LEAF.homework, LEAF.video, 'v2:confirmPptStage'].includes(c.ch) || lnOfCall(c) === 1),
    'G⑥ 教学设计重做保存本节课件候选，讲稿及下游等待老师确认课件');
  ok(!FK.calls.slice(noSave).some((c) => c.ch === 'v2:savePptStage' && !c.p.pptPages?.length) && !/v2:savePptStage/.test(read('src/main/v2/course-flow-segments.js')), 'G⑥ 课件重做走整节单，不以空页面 savePptStage 清空原稿');
  ok(fM.reworkCounts['L2:homework'] === 1 && fM.reworkCounts['L2:design'] === 1 && fM.segments.prefsLog.some((p) => p.action === 'steer' && p.text === '换成本地企业真实案例'), 'G⑥ rework_counts 按件计数；steer 原话只记录（recordPreference，D 批前不写偏好）');
  await confirmSavedPpt(T, M.id, 2);
  fM = (await act(T, fM, 'steer', { item: 'L2:lecture' })).data.flow;
  fM = await stepFlow(T, fM.id);
  const allKeys = Object.keys(fM.outcome.cells);
  ok(fM.outcome.red.length === 0, `G⑥ 重做后 outcome 无红（红：${fM.outcome.red.join(',') || '无'}）`);
  const aAll = await act(T, fM, 'acceptItems', { items: allKeys });
  fM = aAll.data.flow;
  const fin = await act(T, fM, 'finish');
  const unrev2 = await ctx.runAs({ userId: T }, () => ap.hasUnreviewedAutoPath(dbOf(T), M.id));
  ok(aAll.success && fin.success && fin.data.flow.status === 'done' && fin.data.report.unlocked === true && unrev2.length === 0, 'G⑥ 全部逐件通过（只翻 reviewed）→ finish（无红 + 全已复核）→ done；报告闸自然解锁（hasUnreviewedAutoPath 为空）');

  // ── ⑦ 样章里讲稿未经审核：留草稿、零代确认、下游受阻；老师 steer 重做后补齐 ──
  const K2 = await mkCourse(T, { name: 'G 讲稿未审课', rows: rows2(), context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, K2.id, n, 'design');
  let fK2 = (await call(T, 'v2:courseFlowOpen', { notebookId: K2.id })).data.flow;
  fK2 = (await act(T, fK2, 'confirmBlueprint')).data.flow;
  FK.reviewSkipped.add(`${K2.id}:1`);
  i0 = since();
  fK2 = await stepFlow(T, fK2.id);
  fK2 = await continueSampleAfterPpt(T, fK2, K2.id);
  fK2 = await stepFlow(T, fK2.id);
  const k2c = callsFrom(i0, K2.id);
  const lec1 = await latestOf(T, K2.id, 'lecture', 1);
  const probs = fK2.requiredAction.items;
  ok(fK2.status === 'sample_review' && k2c.filter((c) => c.ch === LEAF.lecture).length === 1 && lec1 && lec1.confirmed !== true && lec1.metadata.autoPath.pendingConfirm === true && probs.some((p) => p.stage === 'lecture' && /未经 AI 审核|自动核查未通过/.test(p.reason))   /* 2026-10-04 专题讲义的审核 = 确定性体检 */ && ['quiz', 'homework', 'video'].every((st) => probs.some((p) => p.stage === st && p.status === 'blocked')),
    'G⑦ 讲稿 REVIEW_SKIPPED：走讲稿单留草稿（不重试 3 次、不代确认），测验 / 作业 / 微课因上游未确认受阻，逐项列进 required_action');
  ok(!k2c.some((c) => ['v2:quizConfirm', 'v2:homeworkConfirm', 'v2:confirmMicroVideo'].includes(c.ch)), 'G⑦ 不通过件零 confirm');
  const ap0 = await act(T, fK2, 'approveSample');
  ok(ap0.code === 'GUARD_FAILED' && ap0.guard === 'sampleComplete', 'G⑦ 样章 6 件不齐 → approveSample 被拒');
  FK.reviewSkipped.delete(`${K2.id}:1`);
  FK.fixUnconfirm.add(K2.id);   // 这次重做时 AI 先修把讲稿落回未确认（真 API 实测如此）
  fK2 = (await act(T, fK2, 'steer', { item: 'L1:lecture' })).data.flow;
  i0 = since();
  fK2 = await stepFlow(T, fK2.id);
  FK.fixUnconfirm.delete(K2.id);
  const k2r = callsFrom(i0, K2.id);
  ok(k2r.filter((c) => c.ch === 'v2:lessonConfirm').length === 2 && (await confirmedOf(T, K2.id, 'lecture')).has(1), 'G⑦ AI 先修把讲稿落回未确认 → 经 v2:lessonConfirm（带审核闸）再确认一次，不留死草稿');
  const k2ok = await Promise.all(STAGES6.map(async (st) => (await confirmedOf(T, K2.id, st)).has(1)));
  ok(k2ok.every(Boolean) && fK2.requiredAction.items.length === 0 && fK2.sampleSnapshot && fK2.sampleSnapshot.items.lecture && fK2.sampleSnapshot.items.lecture.confirmed === true, 'G⑦ steer 重做讲稿 → 讲稿 + 本节下游补齐，样章快照刷新该几件');
  await act(T, fK2, 'abandon');

  // ── ⑧ 参考闸门拦下 → 段判 noRetry 失败，required_action=fix_refs 列缺项；补齐后 resume 续跑 ──
  const R = await mkCourse(T, { name: 'G 参考被删课', rows: rows2(), context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, R.id, n, 'design');
  let fR = (await call(T, 'v2:courseFlowOpen', { notebookId: R.id })).data.flow;
  fR = (await act(T, fR, 'confirmBlueprint')).data.flow;
  await ctx.runAs({ userId: T }, () => dbOf(T).upsertWorkflowState(R.id, { pptExternalReferences: [] }));
  const rJob = fR.activity.jobId;
  i0 = since();
  fR = await stepFlow(T, fR.id);
  const rJ = await store.get(rJob);
  ok(fR.status === 'failed' && fR.resumeTo === 'sample_running' && fR.requiredAction.kind === 'fix_refs' && fR.requiredAction.items.join(',') === '风格参考,内容素材,配图风格' && !callsFrom(i0, R.id).some((c) => c.ch === LEAF.ppt) && rJ.status === 'done' && rJ.result && rJ.result.noRetry === true,
    'G⑧ 老师删了参考 → 样章段课件环节被闸门拦（零课件调用）→ 会话中断，required_action=fix_refs 列出缺的三类；段单 noRetry（不退避重试）');
  await ctx.runAs({ userId: T }, () => dbOf(T).upsertWorkflowState(R.id, { pptExternalReferences: JSON.parse(JSON.stringify(require('./deploy/fixtures/nightly-ppt-references.json'))) }));
  fR = (await act(T, fR, 'resume')).data.flow;
  fR = await stepFlow(T, fR.id);
  fR = await continueSampleAfterPpt(T, fR, R.id);
  fR = await stepFlow(T, fR.id);
  ok(fR.status === 'sample_review' && (await confirmedOf(T, R.id, 'video')).has(1), 'G⑧ 补齐参考 → resume → 样章段重跑到样章待审');
  await act(T, fR, 'abandon');

  // ── ⑨ 计量：2 节完整跑，credit_ledger 每节每环节恰好 1 行 charged；steer 3 次仍 1 行、第 4 次被上限拒；额度不够 → credit_short ──
  credit.setAdminCodes(new Set());
  const SC = await credit.createSchool({ name: 'G 会话计量学院', tier: '体验版' });
  const TM = ctx.createInvite({ name: 'G 计量老师', schoolId: SC.schoolId }).userId;
  const CM = await mkCourse(TM, { name: 'G 计量课', context: true, refs: true });
  FK.schedules[CM.id] = rows2([1, 1]);
  let fC = (await call(TM, 'v2:courseFlowOpen', { notebookId: CM.id })).data.flow;
  fC = (await act(TM, fC, 'submitIntake')).data.flow;
  fC = await stepFlow(TM, fC.id);
  fC = (await act(TM, fC, 'reviseBlueprint', {generateMissing:true,lessonNumbers:[1,2]})).data.flow;
  fC = await stepFlow(TM, fC.id);
  fC = (await act(TM, fC, 'confirmBlueprint')).data.flow;
  fC = await stepFlow(TM, fC.id);
  fC = await continueSampleAfterPpt(TM, fC, CM.id);
  fC = await stepFlow(TM, fC.id);
  const bal = await credit.balance(SC.schoolId);
  await credit.adjust(SC.schoolId, -(bal.remaining - 20), '压到 20');
  const short = await act(TM, fC, 'approveSample');
  fC = await fresh(TM, fC.id);
  ok(short.code === 'CREDIT_SHORT' && short.guard === 'creditEnough' && fC.status === 'sample_review' && fC.requiredAction.kind === 'credit_short' && fC.requiredAction.need === 90 && /还需 90 Credit/.test(fC.requiredAction.items[0]), 'G⑨ 额度不够跑完整课（第 2 节 5 件共需 90）→ approveSample 被拒，required_action=credit_short 说清缺多少');
  await credit.adjust(SC.schoolId, 1000, '补回');
  fC = (await act(TM, fC, 'approveSample')).data.flow;
  for (let k = 0; k < 5; k++) {
    const stage = fC.activity.stage;
    fC = await stepFlow(TM, fC.id);
    if (stage === 'ppt') await confirmSavedPpt(TM, CM.id, 2);
  }
  const ledger = async () => (await client.query(`SELECT lesson, stage, kind, status FROM credit_ledger WHERE tenant = $1 AND notebook_id = $2 ORDER BY lesson, stage`, [TM, CM.id])).rows;
  const L1 = await ledger();
  const perCell = (rows) => { const m = {}; rows.filter((r) => r.kind === 'stage' && r.status === 'charged').forEach((r) => { const k = `${r.lesson}:${r.stage}`; m[k] = (m[k] || 0) + 1; }); return m; };
  const pc1 = perCell(L1);
  ok(fC.status === 'acceptance' && Object.keys(pc1).length === 12 && Object.values(pc1).every((n) => n === 1) && L1.every((r) => r.status === 'charged' && r.kind === 'stage'), `G⑨ 计量开启：2 节完整跑 → credit_ledger 每节每环节恰好 1 行 charged（${Object.keys(pc1).length} 格，无 held 残留）`);
  let reworks = 0; let fourth = null;
  for (let k = 0; k < 4; k++) {
    const cur = await fresh(TM, fC.id);
    const r = await act(TM, cur, 'steer', { item: 'L1:ppt' });
    if (r.success) { reworks++; await stepFlow(TM, fC.id); } else fourth = r;
  }
  const pc2 = perCell(await ledger());
  ok(reworks === 3 && JSON.stringify(pc2) === JSON.stringify(pc1) && !(await ledger()).some((r) => r.kind === 'rebuild'), 'G⑨ 重做第 1 节课件 3 次（连同本节下游）→ 账本仍每格 1 行，无「清空重做」扣费');
  ok(fourth && fourth.code === 'GUARD_FAILED' && fourth.guard === 'underReworkLimit' && fourth.error === '重做次数已达上限，请到高级模式手改', 'G⑨ 第 4 次重做 → 「重做次数已达上限，请到高级模式手改」（拍板② 上限 3）');

  // ── ⑩ 老师拍板⑦：作业题数从进度表读，缺失 → 该节作业步骤显式失败（批量 / 会话同一处判定）──
  const HW = await mkCourse(T, { name: 'G 缺作业次数课', rows: rows2([null, 3]) });
  const tcMiss = await ctx.runAs({ userId: T }, () => hwh.resolveHomeworkTaskCount(dbOf(T), HW.id, 1, {}));
  const tcRow = await ctx.runAs({ userId: T }, () => hwh.resolveHomeworkTaskCount(dbOf(T), HW.id, 2, {}));
  const tcExp = await ctx.runAs({ userId: T }, () => hwh.resolveHomeworkTaskCount(dbOf(T), HW.id, 1, { taskCount: 5 }));
  ok(!tcMiss.ok && tcMiss.code === 'HOMEWORK_COUNT_MISSING' && tcMiss.error === '第 1 节进度表缺作业次数，请补' && tcRow.ok && tcRow.taskCount === 3 && tcRow.source === 'schedule' && tcExp.taskCount === 5 && tcExp.source === 'payload', '⑦ 判定：进度表缺作业次数 → 「第 1 节进度表缺作业次数，请补」；有次数照读（3）；老师显式指定照用');
  i0 = since();
  const hstep = await call(T, 'v2:homeworkLessonBatchStep', { notebookId: HW.id, lessonNumber: 1, topic: 'x' });
  const hrun = await call(T, 'v2:batchRun', { notebookId: HW.id, stage: 'homework', items: [{ lessonNumber: 1, payload: { topic: 'x' } }], concurrency: 1 });
  const hgen = callsFrom(i0, HW.id).filter((c) => c.ch === 'v2:homeworkGenerate').length;
  ok(hstep.data.ok === false && hstep.data.noRetry === true && hstep.data.error === '第 1 节进度表缺作业次数，请补' && hrun.data.failed.length === 1 && hrun.data.failed[0].error === '第 1 节进度表缺作业次数，请补' && hgen === 2, '⑦ 一节一张单 / 批量运行单：该节作业显式失败、原话给老师、noRetry（不退避重试，生成只调一次）');
  const hwSrc = read('src/main/ipc/v2/homework.handlers.js');
  ok(!/taskCount:\s*4/.test(read('src/main/ipc/v2/batch-step.handlers.js')) && !/taskCount:\s*4/.test(read('src/renderer/src/v2/HomeworkStage.jsx')) && !/taskCount\s*\|\|\s*4/.test(read('src/main/services/homework.service.js')) && hwSrc.indexOf('resolveHomeworkTaskCount(db, notebookId, lessonNumber') < hwSrc.indexOf('const aiClient = await createAiClient(payload);'),
    '⑦ 源码：batch-step / 前端 HomeworkStage 四处 / service 的写死 4 全删；判定在建 AI 客户端之前（缺项不调 AI、不扣费）');

  // 2026-11-02: teacher-approved removal of all school/default palettes.
  const themeTools = require('../src/shared/reference-theme');
  const courseTheme = themeTools.resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
  const expected = themeTools.exportStyle(courseTheme);
  const combos = [];
  for (const notebook of [{ school: '广州市纺织服装职业学校', name: '服装产品传播' }, { school: '广州纺校', name: '面料' }, { school: '', name: '广纺织·直播实务' }, { school: '中国移动人工智能研究室', name: 'FDE' }]) {
    for (const templateKey of [undefined, '', 'pro_minimalist', 'gft_standard', 'magazine_editorial', 'fashion_magazine', 'nope']) {
      for (const styleOverride of [undefined, { accent: 'FF0000', bg: '000000' }]) {
        for (const mainAccentColor of ['', '#2563EB']) combos.push({ notebook, templateKey, styleOverride, mainAccentColor, courseTheme });
      }
    }
  }
  const diff = combos.filter(c => { const a = pptExport.resolveExportStyle(c); return a.forced || JSON.stringify(a.style) !== JSON.stringify(expected) || a.mainAccentColor !== expected.accent; });
  ok(diff.length === 0 && combos.length === 112, '112 combinations: school aliases, legacy keys, styleOverride and blue accent cannot replace confirmed theme');
  let blocked = false;
  try { pptExport.resolveExportStyle({ notebook: { school: '广州市纺织服装职业学校' }, templateKey: 'gft_standard' }); } catch (e) { blocked = /课程视觉主题未确认/.test(e.message); }
  ok(blocked, 'Missing confirmed theme blocks export, including Guangzhou textile');
  ok(/resolveExportStyle\(\{ courseTheme \}\)/.test(read('src/main/export/ppt.js')) && !/exportThemeOf\(/.test(read('src/main/export/ppt.js')), 'Exporter uses course theme rather than school preset');
  // ── ⑫ 静态纪律 ──
  const flowFiles = ['src/main/v2/course-flow-segments.js', 'src/main/v2/course-flow-outcome.js', 'src/main/ipc/v2/course-flow.handlers.js', 'src/main/jobs/flow-store.js', 'src/main/v2/course-flow-machine.js'].map(read).join('\n');
  ok(!/userForceAccept|acknowledgeSkippedReview|force\s*:\s*true/.test(flowFiles), 'G⑫ H10：会话代码零 userForceAccept / acknowledgeSkippedReview / force:true 字面量');
  ok(!/confirmed\s*:\s*true/.test(read('src/main/v2/course-flow-segments.js')) && /v2:quizConfirm/.test(read('src/main/v2/course-flow-segments.js')), 'G⑫ 会话段零直写 confirmed（只经现有确认 handler）');
  ok(Object.keys(segments.DEFAULT_IMPLS).sort().join() === machine.SEGMENT_KINDS.slice().sort().join(), 'G⑫ 5 种段都有 B2 业务体（不再是空段）');
}

async function partH() {
  console.log('\n═══ H 段 · B3 两项拍板 + 开课待补项 + 试点白名单 ═══\n');
  const T = 'YK-FLOW-H';
  const act = (flow, action, args) => call(T, 'v2:courseFlowAct', { flowId: flow.id, rev: flow.rev, action, args });
  const fresh = (id) => flowStore.get(id, T);
  const db = () => dbOf(T);
  const confirmedOf = async (nbId, stage) => ctx.runAs({ userId: T }, () => ap.confirmedByLesson(db(), nbId, stage));
  const TY = { design: 'design_doc', ppt: 'ppt_outline', lecture: 'lecture_final', quiz: 'quiz_set', homework: 'homework_set', video: 'video_prompt' };
  const mkDraft = (nbId, ln, stage) => ctx.runAs({ userId: T }, async () => { await sleep(3); return db().createArtifact({ notebookId: nbId, type: TY[stage], stage, confirmed: false, status: 'draft', content: { lessonMeta: { lessonNumber: ln, topic: 't' + ln } }, metadata: { lessonNumber: ln, autoPath: { target: 'flow', reviewed: false, pendingConfirm: true, reason: '复核 warn' } } }); });

  // ── ① 纯函数口径 ──
  const M1 = (a) => new Map([[1, a]]);
  const bo = (o) => outcomeLib.buildOutcome({ lessons: [1], stages: ['quiz'], ...o });
  const yDraft = bo({ confirmed: {}, reviews: { quiz: M1({ status: 'warn', artifactId: 7 }) } });
  const rOkDraft = bo({ confirmed: {}, reviews: { quiz: M1({ status: 'ok', artifactId: 7 }) } });
  const rBadDraft = bo({ confirmed: {}, reviews: { quiz: M1({ status: 'bad', artifactId: 7 }) } });
  const rBlocked = bo({ confirmed: {}, reviews: { quiz: M1({ status: 'warn', artifactId: 7 }) }, failed: [{ lessonNumber: 1, stage: 'quiz', error: '上游 lecture 还没确认' }] });
  const yConf = bo({ confirmed: { quiz: M1({ id: 7, metadata: {} }) }, reviews: { quiz: M1({ status: 'warn', artifactId: 7 }) } });
  const yNewer = bo({ confirmed: { quiz: M1({ id: 5, metadata: {} }) }, reviews: { quiz: M1({ status: 'warn', artifactId: 9 }) } });
  const c = (o) => o.cells['L1:quiz'];
  ok(c(yDraft).color === 'yellow' && c(yDraft).pendingConfirm && yDraft.unreviewed.includes('L1:quiz') && !outcomeLib.finishable(yDraft), '① 没确认的草稿复核只有 warn → 黄（待老师确认，pendingConfirm），计入未复核 → 不可结束');
  ok(c(rOkDraft).color === 'red' && c(rBadDraft).color === 'red' && c(rBadDraft).reasons.includes('草稿复核不通过') && c(rBlocked).color === 'red' && c(rBlocked).reasons[0] === '上游 lecture 还没确认', '① 红 = 生成失败（草稿复核 ok 却没确认上 = 确认失败）/ 复核 block / 上游受阻（失败记录优先，哪怕草稿复核是 warn）');
  ok(c(yConf).color === 'yellow' && !c(yConf).pendingConfirm && outcomeLib.finishable(yConf) && c(yNewer).color === 'yellow' && c(yNewer).pendingConfirm && yNewer.unreviewed.includes('L1:quiz'), '① 已确认 + warn → 黄（只差看过）；复核看的是更新的一份草稿 → 黄且待确认');
  ok(outcomeLib.yellowKeys(yDraft).join() === 'L1:quiz' && outcomeLib.selectionHasNoRed(yDraft, ['L1:quiz']) && !outcomeLib.selectionHasNoRed(rBadDraft, ['L1:quiz']), '① 「我看过了，全部确认」对象 = 全部黄项；红项进不了 acceptItems');

  // ── ① 通道：验收里黄草稿经现有确认 handler 确认、讲稿审核闸照拒、红项拒、finish 守卫 ──
  const rows = [1, 2].map((n) => ({ session: n, content: '主题' + n, week: n, hours: 2, homework: 1 }));
  const A = await mkCourse(T, { name: 'H 验收红黄课', rows, context: true, refs: true });
  for (const n of [1, 2]) for (const st of ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video']) await mkProduct(T, A.id, n, st);
  let fA = (await call(T, 'v2:courseFlowOpen', { notebookId: A.id })).data.flow;
  ok(fA.status === 'acceptance' && fA.outcome && fA.outcome.summary.total === 12, 'H 验收课 bootstrap 到验收，当场算好 outcome（2 节 × 6 件；否则验收页空白）');
  const nbA = await ctx.runAs({ userId: T }, () => db().getNotebookById(A.id));
  ok(nbA.flowMode === 'flow', '试点：v2:courseFlowOpen 在服务器端把课程标成 flowMode="flow"');
  const q2 = await mkDraft(A.id, 2, 'quiz');                                     // 已确认旧版 + 更新的 warn 草稿
  const hwOld = (await confirmedOf(A.id, 'homework')).get(2);
  await ctx.runAs({ userId: T }, () => db().updateArtifact(hwOld.id, { status: 'deleted' }));
  const h2 = await mkDraft(A.id, 2, 'homework');                                 // 只有 warn 草稿
  const l2 = await mkDraft(A.id, 2, 'lecture');                                  // 讲稿 warn 草稿，但未经审核
  FK.reviewStatus[`${A.id}:quiz:2`] = 'warn'; FK.reviewStatus[`${A.id}:homework:2`] = 'warn'; FK.reviewStatus[`${A.id}:lecture:2`] = 'warn';
  FK.reviewStatus[`${A.id}:video:1`] = 'bad';
  FK.reviewSkipped.add(`${A.id}:2`);
  const red = await act(fA, 'acceptItems', { items: ['L1:video', 'L2:quiz'] });
  ok(red.code === 'GUARD_FAILED' && red.guard === 'selectedNoRed' && red.data.red.includes('L1:video'), '① 所选含红项（L1 微课复核 block）→ acceptItems 拒绝（红项没有「通过」）');
  const i0 = FK.calls.length;
  const yel = await act(fA, 'acceptItems', { items: ['L2:quiz', 'L2:homework', 'L2:lecture'] });
  const cl = FK.calls.slice(i0).filter((x) => Number(x.p && x.p.notebookId) === A.id);
  fA = yel.data.flow;
  const q2c = (await confirmedOf(A.id, 'quiz')).get(2); const h2c = (await confirmedOf(A.id, 'homework')).get(2); const l2c = (await confirmedOf(A.id, 'lecture')).get(2);
  ok(yel.success && cl.filter((x) => x.ch === 'v2:quizConfirm' && Number(x.p.quizId) === Number(q2.id)).length === 1 && cl.filter((x) => x.ch === 'v2:homeworkConfirm' && Number(x.p.homeworkId) === Number(h2.id)).length === 1 && q2c && Number(q2c.id) === Number(q2.id) && h2c && Number(h2c.id) === Number(h2.id),
    '① 「我看过了，全部确认」：测验 / 作业黄草稿各经现有确认 handler（v2:quizConfirm / v2:homeworkConfirm）确认一次，确认的正是复核的那一份');
  ok(yel.data.acceptFailures && yel.data.acceptFailures.length === 1 && yel.data.acceptFailures[0].item === 'L2:lecture' && /审核/.test(yel.data.acceptFailures[0].error) && (!l2c || Number(l2c.id) !== Number(l2.id)) && yel.data.executedEffects.includes('confirmDraft'),
    '① 讲稿黄草稿经 v2:lessonConfirm（自带审核闸）→ 未经审核照样拒，如实回报 acceptFailures，不绕复核');
  ok(fA.outcome.cells['L2:quiz'].color === 'yellow' && fA.outcome.cells['L2:quiz'].reviewed && !fA.outcome.cells['L2:quiz'].pendingConfirm && fA.outcome.unreviewed.includes('L2:lecture'), '① 确认后黄项只剩提醒、已复核；没确认上的讲稿仍在未复核里');
  const f1 = await act(fA, 'finish');
  ok(f1.code === 'GUARD_FAILED' && f1.guard === 'allReviewedNoRed', '① finish 守卫：还有红（L1 微课）/ 未复核（L2 讲稿）→ 拒');
  // 老师在高级模式放弃这份没审过的讲稿草稿、把微课改好（复核 ok）→ 没有红、全部看过 → 可以结束（讲稿后确认会把本节测验 / 作业标成真脏，这里不走那条）
  FK.reviewSkipped.delete(`${A.id}:2`); FK.reviewStatus[`${A.id}:video:1`] = 'ok';
  await ctx.runAs({ userId: T }, () => db().updateArtifact(l2.id, { status: 'deleted' }));
  fA = await fresh(fA.id);
  const f2 = await act(fA, 'finish');
  ok(f2.success && f2.data.flow.status === 'done' && f2.data.flow.outcome.red.length === 0 && f2.data.flow.outcome.unreviewed.length === 0, '① 红项处理掉、没确认上的草稿处理掉 → 无红 + 全已复核 → finish → done');
  const src = read('src/main/v2/course-flow-segments.js');
  ok(/async function confirmDraft\(/.test(src) && /CONFIRM_SPEC\[stage\]/.test(src.slice(src.indexOf('async function confirmDraft('), src.indexOf('async function confirmDraft(') + 1400)) && !/userForceAccept|acknowledgeSkippedReview/.test(src), '① confirmDraft 只走 CONFIRM_SPEC / v2:lessonConfirm / v2:confirmPptStage，零强制字面量');

  // ── ② 作业题数 1–6 严格按作业次数 ──
  const hwSvc = require(path.join(ROOT, 'src/main/services/homework.service.js'));
  const fakeAi = (n) => { const box = { prompt: '' }; box.client = { chatJson: async ({ systemPrompt }) => { box.prompt = systemPrompt; return { tasks: Array.from({ length: n }, (_, i) => ({ id: 'h' + i, type: 'practice', title: '题' + i, description: 'd', deliverables: 'x', estimatedMinutes: 30, evaluationCriteria: ['a', 'b', 'c'] })) }; } }; return box; };
  const b1 = fakeAi(4); const r1 = await hwSvc.generateHomeworkFromLecture({ aiClient: b1.client, lessonMeta: { lessonNumber: 1, theoryHours: 1, practiceHours: 1 }, lectureScript: '讲稿', options: { taskCount: 1 } });
  const b3 = fakeAi(3); await hwSvc.generateHomeworkFromLecture({ aiClient: b3.client, lessonMeta: { lessonNumber: 1 }, lectureScript: '讲稿', options: { taskCount: 3 } });
  const b9 = fakeAi(8); const r9 = await hwSvc.generateHomeworkFromLecture({ aiClient: b9.client, lessonMeta: { lessonNumber: 1 }, lectureScript: '讲稿', options: { taskCount: 9 } });
  ok(r1.success && r1.homeworkSet.tasks.length === 1 && /共出 1 道作业/.test(b1.prompt) && !/必须包含 ≥ 3 种/.test(b1.prompt), '② 进度表 1 次 → prompt「共出 1 道」、不再要求 ≥3 种题型，AI 多给的题截掉（实际 1 道）');
  ok(/共出 3 道作业/.test(b3.prompt) && /3\. 题型组合（必须包含 ≥ 3 种）：/.test(b3.prompt) && r9.homeworkSet.tasks.length === 6 && /共出 6 道作业/.test(b9.prompt), '② ≥3 道时 prompt 原文不变（广纺织逐字）；超过 6 → 6 道');
  const hs = read('src/main/services/homework.service.js');
  ok(/Math\.max\(1, Math\.min\(6,/.test(hs) && !/Math\.max\(2, Math\.min\(6/.test(hs), '② service 下限 2 → 1（1–6）');

  // ── ③ 开课检查：进度表缺作业次数按节列出（待补项，不拦开课；文案与生成拦截逐字同源）──
  const HW = await mkCourse(T, { name: 'H 缺作业次数课', rows: [{ session: 1, content: 'a', week: 1, hours: 2 }, { session: 2, content: 'b', week: 2, hours: 2, homework: 2 }, { session: 3, content: 'c', week: 3, hours: 2, homework: 0 }], context: true, refs: true });
  const icH = (await call(T, 'v2:courseFlowIntakeCheck', { notebookId: HW.id })).data;
  const hwIt = icH.items.find((i) => i.key === 'homework');
  const miss1 = await ctx.runAs({ userId: T }, () => hwh.resolveHomeworkTaskCount(db(), HW.id, 1, {}));
  ok(hwIt && !hwIt.ok && hwIt.blocking === false && hwIt.missing.join('|') === '第 1 节进度表缺作业次数，请补|第 3 节进度表缺作业次数，请补' && hwIt.missing[0] === miss1.error && icH.ok && icH.todo.length === 2,
    '③ 开课检查按节列出缺作业次数（第 1、3 节），文案与 v2:homeworkGenerate 拦下时逐字相同；待补项不拦开课');
  ok(JSON.stringify(blockersLib.homeworkBlockers([{ session: 4, homework: '' }, { session: 5, homework: 1 }])) === JSON.stringify(['第 4 节进度表缺作业次数，请补']), '③ intake-blockers.homeworkBlockers 纯函数');

  // ── 试点白名单：唯一判定入口 ──
  const pilot = require(path.join(ROOT, 'src/main/v2/flow-pilot.js'));
  ok(!pilot.pilotOf('a', {}).allowed && pilot.pilotOf('a', { YUKE_FLOW_PILOT: 'a, b' }).allowed && !pilot.pilotOf('c', { YUKE_FLOW_PILOT: 'a,b' }).allowed && pilot.pilotOf('z', { YUKE_FLOW_PILOT: '*' }).allowed, '试点：不设 = 谁都不开；列表内开；列表外不开；* = 全开');
  const P = await mkCourse(T, { name: 'H 白名单外课', rows, context: true, refs: true });
  process.env.YUKE_FLOW_PILOT = 'SOMEONE-ELSE';
  const denied = await call(T, 'v2:courseFlowOpen', { notebookId: P.id });
  const probe = await call(T, 'v2:courseFlowGet', { pilot: true });
  const nbP = await ctx.runAs({ userId: T }, () => db().getNotebookById(P.id));
  process.env.YUKE_FLOW_PILOT = '*';
  const probe2 = await call(T, 'v2:courseFlowGet', { pilot: true });
  ok(denied.code === 'FLOW_NOT_PILOT' && denied.noRetry && nbP.flowMode !== 'flow' && !(await flowStore.getLive(T, P.id)) && probe.success && probe.data.pilot.allowed === false && probe2.data.pilot.allowed === true,
    '试点：白名单外 Open → FLOW_NOT_PILOT（不建会话、不标 flowMode）；Get{pilot:true} 回服务器结论（前端据此显示入口）');
  const srcFiles = [];
  const walk = (d) => { for (const f of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const rel = d + '/' + f.name; if (f.isDirectory()) walk(rel); else if (/\.(js|jsx|mjs)$/.test(f.name)) srcFiles.push(rel); } };
  walk('src');
  const readers = srcFiles.filter((f) => /YUKE_FLOW_PILOT/.test(read(f)));
  ok(readers.length === 1 && readers[0] === 'src/main/v2/flow-pilot.js', `试点：YUKE_FLOW_PILOT 只在 flow-pilot.js 里读（铁律 6 单一判定入口；读到它的文件：${readers.join(',')}）`);

  // ── 2026-09-30 部署准备：试点开关网页化（env 优先 + 数据目录标记文件 flow-pilot.json，照 credit-meter 先例）──
  const flagOf = (o) => () => ({ exists: true, all: false, tenants: [], error: null, ...o });
  ok(pilot.pilotOf('a', {}, flagOf({ tenants: ['a'] })).allowed && pilot.pilotOf('a', {}, flagOf({ tenants: ['a'] })).source === 'flag' && !pilot.pilotOf('b', {}, flagOf({ tenants: ['a'] })).allowed
    && pilot.pilotOf('z', {}, flagOf({ all: true })).allowed && !pilot.pilotOf('a', {}, flagOf({ all: true, error: '坏 JSON' })).allowed && !pilot.pilotOf('a', {}, () => ({ exists: false })).allowed,
  '试点（部署准备）：env 未设时按标记文件——名单内开 / 名单外不开 / all=true 全开 / 文件坏了按没有 / 没文件谁都不开');
  ok(!pilot.pilotOf('a', { YUKE_FLOW_PILOT: 'b' }, flagOf({ tenants: ['a'] })).allowed && pilot.pilotOf('b', { YUKE_FLOW_PILOT: 'b' }, flagOf({ tenants: ['a'] })).source === 'env' && !pilot.pilotOf('a', { YUKE_FLOW_PILOT: 'b' }, flagOf({ all: true })).allowed && pilot.pilotOf('a', { YUKE_FLOW_PILOT: '  ' }, flagOf({ tenants: ['a'] })).allowed,
    '试点（部署准备）：env 设了（非空）就以 env 为准——标记文件写了 a / all=true 也不生效；env 只有空白 = 没设');
  delete process.env.YUKE_FLOW_PILOT;
  const st1 = pilot.setPilotFlag({ tenants: [T, ' ', T] }, 'verify');
  const flagFile = path.join(DATA, 'flow-pilot.json');
  const onDisk = JSON.parse(fs.readFileSync(flagFile, 'utf8'));
  const gF = await call(T, 'v2:courseFlowGet', { pilot: true });
  const oF = await call(T, 'v2:courseFlowOpen', { notebookId: P.id });
  const nbPF = await ctx.runAs({ userId: T }, () => db().getNotebookById(P.id));
  ok(st1.source === 'flag' && JSON.stringify(onDisk.tenants) === JSON.stringify([T]) && onDisk.by === 'verify' && gF.data.pilot.allowed === true && gF.data.pilot.source === 'flag' && oF.success && nbPF.flowMode === 'flow',
    '试点（部署准备）：env 未设 + 标记文件列了本租户（去重去空）→ Get 回 allowed（来源 flag）、Open 建会话并标 flowMode（免重启：同进程下一次调用即生效）');
  // 网页与 Worker 同读：另起一个进程（= Worker，同一个 YUKE_DATA_ROOT、不带试点 env）读到同一结论
  const childEnv = { ...process.env, YUKE_DATA_ROOT: DATA }; delete childEnv.YUKE_FLOW_PILOT;
  const probeChild = (tenant) => { const r = spawnSync(process.execPath, ['-e', `const p=require(${JSON.stringify(path.join(ROOT, 'src/main/v2/flow-pilot.js'))});process.stdout.write(JSON.stringify(p.pilotOf(${JSON.stringify(tenant)})))`], { env: childEnv, encoding: 'utf8', timeout: 30000 }); try { return JSON.parse(r.stdout); } catch (_) { return { err: r.stderr }; } };
  const w1 = probeChild(T); const w2 = probeChild('SOMEONE-ELSE');
  ok(w1.allowed === true && w1.source === 'flag' && w2.allowed === false, `试点（部署准备）：另一个进程（模拟 Worker，同数据目录）读到同一名单——本租户开、别人不开（${JSON.stringify(w1).slice(0, 60)}）`);
  pilot.setPilotFlag({ tenants: ['SOMEONE-ELSE'] }, 'verify');
  const P2 = await mkCourse(T, { name: 'H 标记文件名单外课', rows, context: true, refs: true });
  const oF2 = await call(T, 'v2:courseFlowOpen', { notebookId: P2.id });
  const w3 = probeChild(T);
  ok(oF2.code === 'FLOW_NOT_PILOT' && w3.allowed === false, '试点（部署准备）：标记文件改成别人 → 本租户 Open 被拒（FLOW_NOT_PILOT），另一个进程也同时变');
  pilot.setPilotFlag({ tenants: [T] }, 'verify');
  process.env.YUKE_FLOW_PILOT = 'SOMEONE-ELSE';
  const gE = await call(T, 'v2:courseFlowGet', { pilot: true });
  const stE = pilot.pilotState();
  ok(gE.data.pilot.allowed === false && gE.data.pilot.source === 'env' && stE.source === 'env' && stE.flag.tenants.includes(T) && /以环境变量为准/.test(stE.note), '试点（部署准备）：env 设了 → 标记文件里的本租户不生效（env 优先），state 写明"以环境变量为准"');
  delete process.env.YUKE_FLOW_PILOT;
  fs.writeFileSync(flagFile, '{ 坏掉的 json');
  pilot._resetCache();
  const stBad = pilot.pilotState();
  ok(!pilot.pilotOf(T).allowed && stBad.source === 'none' && /不是合法 JSON/.test(stBad.flag.error || ''), '试点（部署准备）：标记文件坏了 → 按"没开"算（安全默认），state 如实报错');
  const stOff = pilot.setPilotFlag({}, 'verify');
  ok(!fs.existsSync(flagFile) && stOff.source === 'none' && !pilot.pilotOf(T).allowed, '试点（部署准备）：POST 空名单 = 关闭（删标记文件）');
  let badT = null; try { pilot.setPilotFlag({ tenants: ['x'.repeat(81)] }, 'verify'); } catch (e) { badT = e; }
  ok(badT && badT.code === 'BAD_TENANT' && !fs.existsSync(flagFile), '试点（部署准备）：租户 id 超 80 字 → BAD_TENANT，不写文件');
  const flagReaders = srcFiles.filter((f) => /flow-pilot\.json/.test(read(f)));
  ok(flagReaders.length === 1 && flagReaders[0] === 'src/main/v2/flow-pilot.js', `试点（部署准备）：标记文件名只在 flow-pilot.js 里出现（铁律 6；${flagReaders.join(',')}）`);
  process.env.YUKE_FLOW_PILOT = '*';

  // ── Get 带预估 / steer 范围记录 ──
  const S = await mkCourse(T, { name: 'H 样章课', rows, context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, S.id, n, 'design');
  for (const st of ['ppt', 'lecture', 'quiz', 'homework', 'video']) await mkProduct(T, S.id, 1, st);
  let fS = (await call(T, 'v2:courseFlowOpen', { notebookId: S.id })).data.flow;
  const gS = await call(T, 'v2:courseFlowGet', { notebookId: S.id, withEstimate: true });
  ok(fS.status === 'sample_review' && gS.data.estimate && typeof gS.data.estimate.need === 'number' && gS.data.pilot.allowed === true, `样章待审 Get{withEstimate} 回整课预估（need=${gS.data.estimate && gS.data.estimate.need}，与 approveSample 额度守卫同一个 estimateFlow）`);
  const stS = await act(fS, 'steer', { item: 'L1:design', text: '案例换成本地企业', scope: 'course', reasons: ['case-too-generic'] });
  const lastP = stS.data.flow.segments.prefsLog.slice(-1)[0];
  ok(stS.success && stS.data.flow.activity.kind === 'rework' && lastP.scope === 'course' && lastP.reasons.join() === 'case-too-generic' && lastP.text === '案例换成本地企业', 'SteerBox：一句话 + 范围（全课）+ 点选原因 → activity=rework；原话 / 范围 / 原因只记进 prefsLog（D 批前不影响生成）');
  await act(await fresh(fS.id), 'pause');
}

// ═══ I 段 · D2 样章改动 → 偏好 · 一句话引导全环节化（2026-09-30 · 方案 §5 D2 判据）═══
//   假生成叶子之外全用真的（课程会话 Act / Worker 段 / 批量运行单 / 整节单 / 偏好服务 / 反馈台账）。
//   注入探针：每个生成叶子被调时，用真生成器同一个注入口（knowledge-graph.contextInjectionText）按该节该环节算一遍——
//   真生成器把它原样放进 userPrompt（D1 金样对照已证）；真 prompt 层面的逐字检查在 verify-teacher-prefs ⑤（capture --cases steer）。
const STAGE_CN = { design: '教学设计', ppt: '课件', lecture: '讲稿', quiz: '测验', homework: '作业', video: '微课' };
async function partI() {
  console.log('\n═══ I 段 · D2 样章改动 → 偏好 · 一句话引导全环节化 ═══\n');
  const T = 'YK-FLOW-I';
  const prefsSvc = require(path.join(ROOT, 'src/main/services/teacher-prefs.service.js'));
  const kg = require(path.join(ROOT, 'src/main/services/knowledge-graph.service.js'));
  const feedback = require(path.join(ROOT, 'src/main/services/teacher-feedback-store.service.js'));
  require(path.join(ROOT, 'src/main/ipc/v2/teacher-prefs.handlers.js')).register(ipc, getDeps);
  const act = (flow, action, args) => call(T, 'v2:courseFlowAct', { flowId: flow.id, rev: flow.rev, action, args });
  const fresh = (id) => flowStore.get(id, T);
  const db = () => dbOf(T);
  const since = () => FK.calls.length;
  const callsFrom = (i, nb) => FK.calls.slice(i).filter((c) => Number(c.p && c.p.notebookId) === Number(nb));
  const lnOfCall = (c) => Number((c.p && (c.p.lessonNumber || (c.p.lessonMeta && c.p.lessonMeta.lessonNumber) || (c.p.lessonContext && c.p.lessonContext.lessonNumber)))) || 0;
  const nbOf = (id) => ctx.runAs({ userId: T }, () => db().getNotebookById(id));
  const prefsOf = async (id) => prefsSvc.readPrefs(await nbOf(id)).items;
  const confirmedOf = async (nbId, stage) => ctx.runAs({ userId: T }, () => ap.confirmedByLesson(db(), nbId, stage));
  const map = prefsSvc.rejectReasonMap();
  // 零新增 AI：除假生成 handler 外，任何对模型端点的真请求都记数（应恒为 0）
  let aiFetch = 0;
  const realFetch = global.fetch;
  global.fetch = async (u, init) => { if (/chat\/completions|embeddings/.test(String(u))) aiFetch++; return realFetch ? realFetch(u, init) : { ok: false, status: 599, json: async () => ({}), text: async () => '' }; };
  const GEN = new Set(['v2:generateSchedule', 'v2:generateDesign', 'v2:generatePptPlan', 'v2:lessonGenerateDraft', 'v2:lessonGenerateFormal', 'v2:quizGenerate', 'v2:homeworkGenerate', 'v2:generateMicroVideo', 'v2:pptCoverageFix', 'v2:lectureAutoFix', 'v2:quizAutoFix', 'v2:homeworkAutoFix', 'v2:videoAutoFix', 'v2:imageBatchRun']);
  const genCalls = (i, nb) => callsFrom(i, nb).filter((c) => GEN.has(c.ch));
  // 注入探针（包在生成叶子外层）
  const INJ = [];
  const PROBE = { ...LEAF, design: 'v2:generateDesign' };
  const restore = [];
  for (const [st, ch] of Object.entries(PROBE)) {
    const orig = inv.HANDLERS.get(ch);
    restore.push([ch, orig]);
    inv.HANDLERS.set(ch, async (ev, ...a) => {
      const p = a[0] || {}; const ln = lnOfCall({ p });
      try { const nb = await getDeps().db.getNotebookById(Number(p.notebookId)); INJ.push({ nb: Number(p.notebookId), stage: st, ln, text: kg.contextInjectionText(nb, ln, { stage: st }) }); } catch (e) { INJ.push({ nb: Number(p.notebookId), stage: st, ln, text: '', error: e.message }); }
      return orig(ev, ...a);
    });
  }

  // ── ⓪ 纯函数：快照比对口径 ──
  const snap = (o) => ({ lessonNumber: 1, items: o });
  const it = (id, h, lid, lh) => ({ artifactId: id, hash: h, confirmed: true, ...(lid ? { latestId: lid, latestHash: lh } : {}) });
  const d0 = outcomeLib.diffSampleSnapshot(snap({ ppt: it(1, 'a', 1, 'a'), quiz: it(2, 'b', 2, 'b'), video: it(3, 'c', 3, 'c') }), snap({ ppt: it(1, 'a', 1, 'a'), quiz: it(2, 'b', 9, 'z'), video: it(3, 'c2', 3, 'c2') }));
  const d1 = outcomeLib.diffSampleSnapshot(snap({ ppt: null, lecture: it(4, 'd') }), snap({ ppt: it(5, 'e', 5, 'e'), lecture: it(4, 'd', 4, 'd'), quiz: it(6, 'f', 6, 'f') }));
  const d2 = outcomeLib.diffSampleSnapshot(snap({ ppt: it(1, 'a', 1, 'a') }), { lessonNumber: 2, items: { ppt: it(7, 'x', 7, 'x') } });
  const d3 = outcomeLib.diffSampleSnapshot(snap({ ppt: it(1, 'a', 1, 'a') }), snap({ ppt: null }));
  ok(d0[0].before.artifactId === d0[0].after.artifactId
    && d0[0].revisionEvidence.before.artifactId === 2 && d0[0].revisionEvidence.after.artifactId === 9
    && d0[0].revisionEvidence.before.hash === 'b' && d0[0].revisionEvidence.after.hash === 'z',
  '规则学习凭据引用实际改动的草稿版本，同时保留现役确认件的记录');
  ok(d0.map((e) => e.item).join() === 'L1:quiz,L1:video' && d0.every((e) => e.kind === 'edited') && d1.map((e) => `${e.item}/${e.kind}`).join() === 'L1:ppt/added' && d2.length === 0 && d3.length === 0 && outcomeLib.diffSampleSnapshot(null, snap({})).length === 0,
    'D2⓪ 快照比对（纯函数）：现役件换份 / 哈希变 / 只存草稿（最新一份变）= 改过；快照记为「没有」、现在有 = 你补的；快照没记的环节 / 换了节 / 被删 → 不算（不猜）');

  // ── ① 样章改动识别 + 理由 → proposed ──
  const C = await mkCourse(T, { name: 'I 样章改动课', rows: rows2(), context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, C.id, n, 'design');
  await mkProduct(T, C.id, 1, 'ppt');
  let f = (await call(T, 'v2:courseFlowOpen', { notebookId: C.id })).data.flow;
  f = (await act(f, 'confirmBlueprint')).data.flow;
  f = await stepFlow(T, f.id);
  const g0 = await call(T, 'v2:courseFlowGet', { notebookId: C.id });
  ok(f.status === 'sample_review' && Array.isArray(g0.data.sampleEdits) && g0.data.sampleEdits.length === 0 && f.sampleSnapshot.items.quiz.latestId > 0 && /^[0-9a-f]{40}$/.test(f.sampleSnapshot.items.quiz.latestHash),
    'D2① 进入样章待审：Get 回 sampleEdits=[]（快照刚记）；快照每件多记 latestId / latestHash（改完只存草稿也认得出）');
  const vid = (await confirmedOf(C.id, 'video')).get(1);
  await ctx.runAs({ userId: T }, () => db().updateArtifact(vid.id, { metadata: { ...(vid.metadata || {}), note: '只动 metadata' } }));
  await call(T, 'v2:reviewStageBatch', { notebookId: C.id, stage: 'quiz' });
  const qz = (await confirmedOf(C.id, 'quiz')).get(1);
  await ctx.runAs({ userId: T }, () => db().updateArtifact(qz.id, { content: { ...(qz.content || {}), questions: [{ q: '老师改过的题干' }] } }));
  await sleep(3);
  const hs = await call(T, 'v2:homeworkSave', { notebookId: C.id, content: { tasks: [{ t: '老师重写的作业' }] }, metadata: { lessonNumber: 1, topic: 't1' } });
  await call(T, 'v2:homeworkConfirm', { notebookId: C.id, homeworkId: hs.data.homeworkId });
  const g1 = await call(T, 'v2:courseFlowGet', { notebookId: C.id });
  const E1 = g1.data.sampleEdits;
  ok(E1.map((e) => e.item).join() === 'L1:quiz,L1:homework' && E1.every((e) => e.kind === 'edited') && E1[0].before.artifactId === E1[0].after.artifactId && E1[0].before.hash !== E1[0].after.hash && E1[1].after.artifactId === Number(hs.data.homeworkId),
    `D2① 样章改了 2 件（测验原地改内容 · 作业另存一份并确认）→ 恰好列出这 2 件（${E1.map((e) => e.item).join('、')}）；只动 metadata 的微课、只读复核都不算改动`);
  let i0 = since(); let a0 = aiFetch;
  f = await fresh(f.id);
  const apR = await act(f, 'approveSample', { edits: [{ item: 'L1:quiz', reason: '题干都改成企业真实情境' }, { item: 'L1:homework', reason: '   ' }, { item: 'L1:ppt', reason: '没改这件却写了理由' }] });
  const P1 = await prefsOf(C.id);
  ok(apR.success && apR.data.flow.status === 'batch_running' && apR.data.prefsProposed && apR.data.prefsProposed.added === 1 && apR.data.prefsProposed.edits === 2 && apR.data.prefsProposed.fromEdits.length === 1 && apR.data.prefsProposed.fromEdits[0].item === 'L1:quiz' && JSON.stringify(apR.data.prefsProposed.ignored) === '["L1:ppt"]',
    'D2① 样章通过：服务器重算改动清单（2 件）；写了理由的 1 条 → 1 条提议；空白理由不算；不在改动清单里的理由（L1:ppt）不采信（ignored）');
  const q1 = P1[0];
  ok(P1.length === 1 && q1.status === 'proposed' && q1.text === '题干都改成企业真实情境' && q1.stages.join() === 'quiz' && q1.lessonScope === null && q1.source.kind === 'sample_edit' && q1.source.stage === 'quiz' && q1.source.lessonNumber === 1 && q1.source.artifactId === Number(qz.id),
    'D2① 那条偏好：proposed · source.kind=sample_edit · stages=[该件环节 quiz] · lessonScope=null · 来源件 = 被改的测验');
  ok(prefsSvc.prefsBlock(await nbOf(C.id), { stage: 'quiz', lessonNumber: 2 }) === '', 'D2① 提议不注入（老师在偏好面板「采纳」后才进生成）');
  const segE = apR.data.flow.segments.sampleEdits;
  const fb = await ctx.runAs({ userId: T }, () => feedback.list('sample_edit', { notebookId: C.id }));
  ok(segE && segE.items.map((x) => `${x.item}:${x.reason}`).join('|') === 'L1:quiz:题干都改成企业真实情境|L1:homework:' && fb.length === 2 && fb.find((x) => x.meta.item === 'L1:quiz').meta.hasReason === true && fb.find((x) => x.meta.item === 'L1:homework').meta.hasReason === false,
    'D2① 审计：会话 segments.sampleEdits 记 2 件 + 理由；反馈台账每件一行（有无理由都记，hasReason 区分）');
  ok(genCalls(i0, C.id).length === 0 && aiFetch === a0, `D2① 样章通过（改动识别 + 理由成偏好）零 AI：生成类调用 ${genCalls(i0, C.id).length} 次、模型端点请求 ${aiFetch - a0} 次（第一版不做 AI 归纳）`);
  f = apR.data.flow;

  // 无理由不生成 + 改完只存草稿也认得出
  const K = await mkCourse(T, { name: 'I 无理由课', rows: rows2(), context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, K.id, n, 'design');
  await mkProduct(T, K.id, 1, 'ppt');
  let fk = (await call(T, 'v2:courseFlowOpen', { notebookId: K.id })).data.flow;
  fk = (await act(fk, 'confirmBlueprint')).data.flow;
  fk = await stepFlow(T, fk.id);
  await sleep(3);
  await ctx.runAs({ userId: T }, () => db().createArtifact({ notebookId: K.id, type: 'lecture_final', stage: 'lecture', status: 'draft', confirmed: false, content: { finalScript: '老师在高级模式改了讲稿，只存了草稿' }, metadata: { lessonNumber: 1, topic: 't1' } }));
  FK.reviewStatus[`${K.id}:lecture:1`] = 'warn';   // 草稿复核 warn → 黄（不挡样章通过）
  const gk = await call(T, 'v2:courseFlowGet', { notebookId: K.id });
  ok(gk.data.sampleEdits.map((e) => e.item).join() === 'L1:lecture', `D2① 老师改完只存草稿（没确认）→ 也列为改过（比最新一份的哈希）：${gk.data.sampleEdits.map((e) => e.item).join(',')}`);
  i0 = since(); a0 = aiFetch;
  const apK = await act(await fresh(fk.id), 'approveSample', {});
  const fbK = await ctx.runAs({ userId: T }, () => feedback.list('sample_edit', { notebookId: K.id }));
  ok(apK.success && apK.data.prefsProposed.added === 0 && (await prefsOf(K.id)).length === 0 && fbK.length === 1 && fbK[0].meta.hasReason === false && genCalls(i0, K.id).length === 0 && aiFetch === a0,
    `D2① 改了但没写理由 → 只列出 / 记台账，零偏好（提议 0 条），零 AI${apK.success ? '' : ' ← ' + apK.error}`);
  if (apK.success) await act(await fresh(fk.id), 'pause');
  // 现有课程 bootstrap 直接落样章待审 → 当场记快照（否则认不出老师改了哪件）
  const B = await mkCourse(T, { name: 'I bootstrap 样章课', rows: rows2(), context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, B.id, n, 'design');
  for (const st of ['ppt', 'lecture', 'quiz', 'homework', 'video']) await mkProduct(T, B.id, 1, st);
  const fb0 = (await call(T, 'v2:courseFlowOpen', { notebookId: B.id })).data.flow;
  const bppt = (await confirmedOf(B.id, 'ppt')).get(1);
  await ctx.runAs({ userId: T }, () => db().updateArtifact(bppt.id, { content: { ...(bppt.content || {}), pages: [{ title: '老师改的页' }] } }));
  const gb = await call(T, 'v2:courseFlowGet', { notebookId: B.id });
  ok(fb0.status === 'sample_review' && fb0.sampleSnapshot && Object.keys(fb0.sampleSnapshot.items).length === 6 && gb.data.sampleEdits.map((e) => e.item).join() === 'L1:ppt',
    'D2① 现有课程 bootstrap 直接落样章待审 → 当场记 6 件快照；之后改课件 → 列出 L1:ppt');
  await act(await fresh(fb0.id), 'abandon');

  // ── ② 一句话引导全环节化：课件 / 讲稿 / 测验 / 作业 / 微课各一条 steer 链路 ──
  for (let k = 0; k < 5; k++) {
    const stage = f.activity.stage;
    f = await stepFlow(T, f.id);
    if (stage === 'ppt') {
      const draft = await segments.latestArtifact(db(), C.id, 'ppt', 2);
      await call(T, 'v2:confirmPptStage', { notebookId: C.id, lessonContext: { lessonNumber: 2 }, pptPages: draft.content.pptPages });
    }
  }
  f = await fresh(f.id);
  ok(f.status === 'acceptance', `D2② 主线课批量跑完 → 验收（${f.status}）`);
  const SAY = { ppt: '每页加一个客户现场的真实场景', lecture: '讲稿多用第二人称和学生对话', quiz: '题目全部改成情境题', homework: '作业要交一份现场检测照片', video: '微课开头先放一个故障现象' };
  const R = {};
  for (const st of Object.keys(SAY)) {
    const cur = await fresh(f.id);
    const n0 = INJ.length; const i1 = since(); const a1 = aiFetch;
    const r = await act(cur, 'steer', { item: `L2:${st}`, note: SAY[st] });
    const p = (await prefsOf(C.id)).find((x) => x.text === SAY[st]);
    f = await stepFlow(T, f.id);
    const rc = callsFrom(i1, C.id);
    if (st === 'ppt') {
      const draft = await segments.latestArtifact(db(), C.id, 'ppt', 2);
      await call(T, 'v2:confirmPptStage', { notebookId: C.id, lessonContext: { lessonNumber: 2 }, pptPages: draft.content.pptPages });
    }
    const inj = INJ.slice(n0).filter((x) => x.nb === C.id);
    const nbNow = await nbOf(C.id);
    R[st] = {
      act: Boolean(r.success && r.data.flow.activity && r.data.flow.activity.kind === 'rework' && r.data.flow.activity.args.item === `L2:${st}` && r.data.steerPref && p && r.data.steerPref.id === p.id),
      pref: Boolean(p && p.status === 'active' && JSON.stringify(p.lessonScope) === '[2]' && p.stages.join() === st && p.source.kind === 'steer' && p.source.lessonNumber === 2),
      once: rc.filter((c) => c.ch === LEAF[st] && lnOfCall(c) === 2).length === 1 && !rc.some((c) => Object.values(LEAF).includes(c.ch) && lnOfCall(c) === 1),
      injOwn: inj.filter((x) => x.stage === st && x.ln === 2).length >= 1 && inj.filter((x) => x.stage === st && x.ln === 2).every((x) => x.text.includes(SAY[st])),
      injOther: !inj.some((x) => !(x.stage === st && x.ln === 2) && x.text.includes(SAY[st])),
      l1: !kg.contextInjectionText(nbNow, 1, { stage: st }).includes(SAY[st]),
      ai: aiFetch - a1, back: f.status === 'acceptance' && !f.activity, err: r.success ? '' : r.error,
    };
  }
  for (const st of Object.keys(SAY)) {
    const x = R[st];
    const good = x.act && x.pref && x.once && x.injOwn && x.injOther && x.l1 && x.ai === 0 && x.back;
    ok(good, `D2② ${STAGE_CN[st]} steer「${SAY[st]}」→ 先写 1 条按节生效偏好（lessonScope=[2]、stages=[${st}]、来源 steer）→ 该节该件重做 1 次（第 1 节零调用）→ 重做时本环节第 2 节注入块含这句话、下游环节与第 1 节不含 → 回验收；模型端点 0 次${good ? '' : ' ← ' + JSON.stringify(x)}`);
  }
  f = await fresh(f.id);
  ok(Object.keys(SAY).every((st) => f.reworkCounts[`L2:${st}`] === 1) && f.segments.prefsLog.filter((p) => p.action === 'steer').length >= 5, 'D2② 各件 rework_counts=1；原话照旧记进 prefsLog（审计）');

  // 升为全课
  const pptPref = (await prefsOf(C.id)).find((x) => x.text === SAY.ppt);
  const up = await call(T, 'v2:teacherPrefsSave', { notebookId: C.id, op: 'update', id: pptPref.id, lessonScope: null });
  const nbUp = await nbOf(C.id);
  const pptPref2 = (await prefsOf(C.id)).find((x) => x.id === pptPref.id);
  ok(up.success && pptPref2.lessonScope === null && pptPref2.status === 'active' && kg.contextInjectionText(nbUp, 1, { stage: 'ppt' }).includes(SAY.ppt) && !kg.contextInjectionText(nbUp, 1, { stage: 'quiz' }).includes(SAY.ppt),
    'D2② 「升为全课」= v2:teacherPrefsSave update lessonScope=null → 第 1 节课件注入块也含这句话（其它环节仍不含）');

  // 原因点选 + 文字合并成一条；只点原因 = 规范句；设计照旧 teacherInstruction（同一句）
  let n0 = INJ.length;
  let r = await act(await fresh(f.id), 'steer', { item: 'L2:design', note: '案例换成本地企业', reasons: ['case-too-generic', 'other', 'practice-unclear'] });
  const want = `案例换成本地企业；${map['case-too-generic']}；${map['practice-unclear']}`;
  f = await stepFlow(T, f.id);
  const dp = (await prefsOf(C.id)).find((x) => x.stages.join() === 'design');
  const di = FK.designInstr.filter((d) => d.ln === 2).pop();
  const dinj = INJ.slice(n0).filter((x) => x.nb === C.id && x.stage === 'design' && x.ln === 2);
  ok(r.success && r.data.steerPref.text === want && dp && dp.text === want && JSON.stringify(dp.lessonScope) === '[2]' && di && di.text === want && dinj.length === 1 && dinj[0].text.includes(want),
    'D2③ 原因点选 + 老师文字 → 按 D1 映射表转规范句、与原话合并成同一条偏好（other 不映射）；设计照旧把同一句当 teacherInstruction，注入块里也有（两处一致）');
  r = await act(await fresh(f.id), 'steer', { item: 'L1:quiz', note: '', reasons: ['case-too-generic'] });
  f = await stepFlow(T, f.id);
  const rq = (await prefsOf(C.id)).find((x) => x.stages.join() === 'quiz' && JSON.stringify(x.lessonScope) === '[1]');
  ok(r.success && rq && rq.text === map['case-too-generic'] && rq.status === 'active' && rq.source.reasons.join() === 'case-too-generic', 'D2③ 只点原因不写字 → 用规范句写成这一节这一件的生效偏好');

  // 零新增 AI：同一件「带一句话重做」与「不带字重做」的调用序列完全相同
  const seqOf = (i) => callsFrom(i, C.id).map((c) => c.ch).join('>');
  let i2 = since();
  r = await act(await fresh(f.id), 'steer', { item: 'L2:homework' });
  f = await stepFlow(T, f.id);
  const seqPlain = seqOf(i2);
  i2 = since(); a0 = aiFetch;
  r = await act(await fresh(f.id), 'steer', { item: 'L2:homework', note: '作业再加一张评分表' });
  f = await stepFlow(T, f.id);
  const seqText = seqOf(i2);
  ok(r.success && seqPlain.length > 0 && seqPlain === seqText && aiFetch === a0 && R.homework.ai === 0, `D2④ 零新增 AI 调用（mock 计数）：同一件带一句话重做与不带字重做的调用序列逐项相同（${seqText.split('>').length} 次调用），模型端点 0 次`);
  const before4 = JSON.stringify(await prefsOf(C.id));
  const r4 = await act(await fresh(f.id), 'steer', { item: 'L2:homework', note: '第四次不该生效的一句话' });
  f = await fresh(f.id);
  ok(r4.code === 'GUARD_FAILED' && r4.guard === 'underReworkLimit' && r4.error === '重做次数已达上限，请到高级模式手改' && f.reworkCounts['L2:homework'] === 3 && JSON.stringify(await prefsOf(C.id)) === before4 && !f.activity,
    'D2④ 重做上限仍生效：同一件第 4 次 → 拒（上限 3），且这句话不写偏好、不登记重做');
  ok(!FK.calls.some((c) => c.ch === 'v2:savePptStage' && Number(c.p && c.p.notebookId) === C.id && !c.p.pptPages?.length), 'D2④ 课件重做保存有效候选页，无空页面清空原稿');

  // 生效偏好已满 → PREFS_LIMIT，不登记重做
  const TS = '2026-09-30T00:00:00.000Z';
  const full = { v: 1, items: Array.from({ length: 10 }, (_, k) => ({ id: `full${k}`, text: `占满的第${k}条生效偏好甲乙`, stages: ['*'], lessonScope: null, status: 'active', hits: 1, createdAt: TS, updatedAt: TS, source: { kind: 'manual', at: TS } })) };
  const saved = (await nbOf(C.id)).teacherPrefs;
  await ctx.runAs({ userId: T }, () => db().updateNotebook(C.id, { teacherPrefs: full }));
  const fl0 = await fresh(f.id);
  const rl = await act(fl0, 'steer', { item: 'L2:video', note: '满了还想加的一句话' });
  const fl1 = await fresh(f.id);
  ok(rl.code === 'PREFS_LIMIT' && /10 条/.test(rl.error) && !fl1.activity && fl1.rev === fl0.rev && fl1.reworkCounts['L2:video'] === 1 && (await prefsOf(C.id)).length === 10,
    `D2④ 生效偏好已满（10 条）→ PREFS_LIMIT「${String(rl.error).slice(0, 24)}…」：不登记重做、不计次数、不写偏好（否则重做时 AI 看不到这句话）`);
  // 2026-09-30 部署准备：上限按链算——别的 9 节各已有 2 条按节生效偏好（= 老师 9 节各 steer 2 次，共 18 条），本节本环节 steer 照样生效
  const nineOther = { v: 1, items: [] };
  for (let n = 3; n <= 11; n++) for (const st of ['ppt', 'quiz']) nineOther.items.push({ id: `nine${n}${st}`, text: `第${n}节${st === 'ppt' ? '课件' : '测验'}按节偏好${'甲乙丙丁戊己庚辛壬'[n - 3]}`, stages: [st], lessonScope: [n], status: 'active', hits: 1, createdAt: TS, updatedAt: TS, source: { kind: 'steer', at: TS } });
  await ctx.runAs({ userId: T }, () => db().updateNotebook(C.id, { teacherPrefs: nineOther }));
  const rNine = await act(await fresh(f.id), 'steer', { item: 'L2:video', note: '九节都引导过也还能再加的一句话' });
  f = await stepFlow(T, f.id);
  const nineAfter = await prefsOf(C.id);
  ok(rNine.success && rNine.data.steerPref && rNine.data.steerPref.status === 'active' && nineAfter.filter((x) => x.status === 'active').length === 19 && f.reworkCounts['L2:video'] === 2,
    `部署准备·上限新口径：9 节各 steer 过 2 次（18 条按节生效偏好）后，第 2 节微课 steer 仍写成生效偏好并登记重做（全课生效 ${nineAfter.filter((x) => x.status === 'active').length} 条；旧口径第 11 条即 PREFS_LIMIT）`);
  const tenSame = { v: 1, items: Array.from({ length: 10 }, (_, k) => ({ id: `same${k}`, text: `第二节微课已有的第${k}条按节偏好${'子丑寅卯辰巳午未申酉'[k]}`, stages: ['video'], lessonScope: [2], status: 'active', hits: 1, createdAt: TS, updatedAt: TS, source: { kind: 'steer', at: TS } })).concat(nineOther.items) };
  await ctx.runAs({ userId: T }, () => db().updateNotebook(C.id, { teacherPrefs: tenSame }));
  const fs0 = await fresh(f.id);
  const rSame = await act(fs0, 'steer', { item: 'L2:video', note: '同一节同一环节第十一条' });
  const fs1 = await fresh(f.id);
  ok(rSame.code === 'PREFS_LIMIT' && /第 2 节·微课/.test(rSame.error) && /每条链上限 10 条/.test(rSame.error) && !fs1.activity && fs1.rev === fs0.rev && fs1.reworkCounts['L2:video'] === 2 && (await prefsOf(C.id)).length === 28,
    `部署准备·上限新口径：同一节同一环节（第 2 节·微课）第 11 条 → PREFS_LIMIT「${String(rSame.error).slice(0, 40)}…」（点名那条链），不登记重做、不写偏好`);
  // 转移落库失败 → 偏好回滚
  await ctx.runAs({ userId: T }, () => db().updateNotebook(C.id, { teacherPrefs: saved }));
  const origApply = flowStore.applyTransition;
  flowStore.applyTransition = async () => { throw new Error('模拟转移落库失败'); };
  const before5 = JSON.stringify(await prefsOf(C.id));
  const rb = await act(await fresh(f.id), 'steer', { item: 'L2:video', note: '落库失败时要回滚的一句话' });
  flowStore.applyTransition = origApply;
  ok(!rb.success && /模拟转移落库失败/.test(rb.error) && JSON.stringify(await prefsOf(C.id)) === before5 && !(await fresh(f.id)).activity, 'D2④ 偏好先写、转移落库失败 → 偏好回滚到写之前（不留孤儿偏好）');

  // 样章阶段 steer（非设计件带字）→ 按样章节写偏好
  const S2 = await mkCourse(T, { name: 'I 样章 steer 课', rows: rows2(), context: true, refs: true });
  for (const n of [1, 2]) await mkProduct(T, S2.id, n, 'design');
  await mkProduct(T, S2.id, 1, 'ppt');
  let fs2 = (await call(T, 'v2:courseFlowOpen', { notebookId: S2.id })).data.flow;
  fs2 = (await act(fs2, 'confirmBlueprint')).data.flow;
  fs2 = await stepFlow(T, fs2.id);
  n0 = INJ.length;
  const rs = await act(fs2, 'steer', { item: 'L1:lecture', note: '讲稿多举产线上的例子' });
  fs2 = await stepFlow(T, fs2.id);
  const sp = (await prefsOf(S2.id))[0];
  const sinj = INJ.slice(n0).filter((x) => x.nb === S2.id && x.stage === 'lecture' && x.ln === 1);
  ok(rs.success && sp && sp.status === 'active' && JSON.stringify(sp.lessonScope) === '[1]' && sp.stages.join() === 'lecture' && sp.source.kind === 'steer' && sinj.length === 1 && sinj[0].text.includes('讲稿多举产线上的例子') && fs2.status === 'sample_review' && fs2.sampleSnapshot.items.lecture.artifactId > 0,
    'D2② 样章阶段对讲稿 steer（非设计件带字）→ 样章节的生效偏好 + 重做，重做时注入块含这句话；回样章待审');
  const gs = await call(T, 'v2:courseFlowGet', { notebookId: S2.id });
  ok(gs.data.sampleEdits.length === 0, `D2② 会话自己的重做（快照刷新）不算「老师改过」（sampleEdits：${gs.data.sampleEdits.map((e) => e.item).join(',') || '空'}）`);
  await act(await fresh(fs2.id), 'abandon');

  // ── ⑤ 接线 / 静态 ──
  const cfSrc = read('src/main/ipc/v2/course-flow.handlers.js');
  ok(cfSrc.indexOf('writeSteerPref(db, flow, steer, at)') > 0 && cfSrc.indexOf('writeSteerPref(db, flow, steer, at)') < cfSrc.indexOf('out = await flowStore.applyTransition') && /savePrefs\(db, flow\.notebookId, steerWrite\.before\)/.test(cfSrc), 'D2⑤ 源码：steer 偏好在登记重做（applyTransition）之前写；失败回滚');
  ok(!/createAiClient|aiClient|chatJson/.test(cfSrc) && /segments\.sampleEdits\(db, flow\)/.test(cfSrc) && /diffSampleSnapshot/.test(read('src/main/v2/course-flow-segments.js')), 'D2⑤ 源码：改动识别只比哈希（sampleEdits → diffSampleSnapshot），会话代码零 AI 客户端');
  for (const [ch, orig] of restore) inv.HANDLERS.set(ch, orig);
  global.fetch = realFetch;
}

(async () => {
  console.log('\n═══ verify-course-flow · 课程会话 B1 会话账本 + 状态机 · B2 编排段 · B3 拍板 ═══');
  await client.ensureSchema();
  await partA();
  await partB();
  await partC();
  await partD();
  await partE();
  await partF();
  await partG();
  await partH();
  await partI();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { await client.closeAll(); } catch (_) { /* ignore */ }
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
