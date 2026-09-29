#!/usr/bin/env node
'use strict';
/**
 * verify-course-flow.js — 课程会话重构 B1 门禁：会话账本 + 状态机（2026-09-29，方案 §5 B1 判据逐条）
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
 * 零外部依赖：pglite 内存库；B1 段全是空段（不调 AI、不花钱）。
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

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
async function until(fn, { timeout = 10000, step = 50 } = {}) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(step); } }
const STEP = flowStore.STEP_CHANNEL;

// ── 注册：与生产同一个注册口（wrapIpcMain → 计量层 → HANDLERS）──────────────────
const ipc = inv.wrapIpcMain({ handle() {}, removeHandler() {} });
const getDeps = () => ({ db: Pg.fromTenant(ctx.currentUserId() || '_system') });
cf.register(ipc, getDeps);
br.register(ipc, getDeps);
ap.register(ipc, getDeps);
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
    if (o.refs) await db.upsertWorkflowState(nb.id, { pptExternalReferences: [{ purpose: 'style', confirmed: true }, { purpose: 'content', confirmed: true }, { purpose: 'imageStyle', confirmed: true }] });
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
    id: 1, status: from, activity: act, plan: { batchStages: ['ppt', 'lecture'], maxReworkPerItem: 3 }, sampleLesson: 1, reworkCounts: {},
    cursor: t.id === 'T11' ? { stageIndex: 1 } : (t.id === 'T17' ? { stageIndex: 0, resumeActivity: { kind: 'batch', stage: 'ppt' } } : { stageIndex: 0 }),
    resumeTo: t.id === 'T17' ? 'batch_running' : null, rev: 5,
  };
}
const ALL_FACTS = Object.fromEntries(Object.entries(machine.GUARDS).filter(([, g]) => g.fact).map(([k]) => [k, true]));
function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; }

async function partA() {
  console.log('\n═══ A 段 · 状态机（纯函数）═══\n');
  const T = machine.TRANSITIONS;
  ok(T.length === 20 && machine.pairCount() === 37, `转移表 ${T.length} 条规则 / 展开 ${machine.pairCount()} 个（状态, 动作）对（方案 §2.2 逐行）`);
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
  ok(gBad.length === 0 && gCount === 7, `事实守卫逐条置假 → GUARD_FAILED 且点名守卫（${gCount} 条；失败：${gBad.join(', ') || '无'}）`);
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
  ok(icGz.data.ok && icGz.data.items.find((i) => i.key === 'pptRefs').mode === 'gnfz', '广纺织课程：参考三类不要求（gnfz 版式，与 v2:generatePptPlan 同一道闸）');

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
  const nb1 = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'confirmBlueprint' });
  ok(nb1.code === 'GUARD_FAILED' && nb1.guard === 'sampleLessonSet', '确认蓝图没选样章 → GUARD_FAILED');
  const cb = await call(TA, 'v2:courseFlowAct', { flowId: oA.id, rev: fA.rev, action: 'confirmBlueprint', args: { sampleLesson: 1 } });
  ok(cb.success && cb.data.flow.status === 'sample_running' && cb.data.flow.sampleLesson === 1 && cb.data.deferredEffects.includes('markReviewed') && (await liveStep(oA.id)).length === 1, '确认蓝图 → 样章段（1 张单）；markReviewed 标 deferred（B2 实现）');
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
  ok(ai.success && ai.data.flow.status === 'acceptance' && ai.data.deferredEffects.includes('markReviewed'), '逐件通过（所选无红）→ 仍在验收，markReviewed 标 deferred');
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
  ok(fin2.success && fin2.data.flow.status === 'done' && fin2.data.flow.finishedAt && fin2.data.deferredEffects.includes('unlockReport'), '全部已复核且无红 → done（finished_at 落库）');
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
  segments.setSegmentImpl('blueprint_gen', null);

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
  const flowSrc = ['src/main/v2/course-flow-machine.js', 'src/main/v2/course-flow-segments.js', 'src/main/ipc/v2/course-flow.handlers.js', 'src/main/jobs/flow-store.js'].map(read).join('\n');
  ok(!/userForceAccept|acknowledgeSkippedReview/.test(flowSrc), 'H10：会话代码零 userForceAccept / acknowledgeSkippedReview');
  ok(!/createAiClient|pickAiClient|resolveProviderConfig|aiClient|invokeHandler\(/.test(flowSrc), 'B1 零 AI 调用、零进程内生成（段业务体在 B2）');
  const srv = read('src/server/server.js');
  ok(/flowStore\.patrol\(\)/.test(srv.split('const stallWatch')[1] || '') && /require\(path\.join\(ROOT, 'src\/main\/jobs\/flow-store\.js'\)\)/.test(srv), 'API 进程巡检挂在 stallWatch 每分钟定时器上');
  ok(/flowId: sc\.flowId \|\| null/.test(read('src/server/boot.js')) && /tenant,/.test(read('src/server/boot.js')) && /global\.__yukeJobs = makeJobsApi\(\)/.test(read('src/server/boot.js')), 'boot：__yukeJobs 抽成 makeJobsApi（门禁用同一份）、带 tenant()、runEvent 从 scope 带 flowId');
  ok(/\.\.\.\(sc\.flowId \? \{ flowId: sc\.flowId \} : \{\}\)/.test(read('src/main/jobs/worker.js')), 'Worker setScope 带 flowId（段里子调用的事件自动归会话）');
  ok(/flowStore\.hostedBlock\(/.test(read('src/main/ipc/v2/batch-run.handlers.js')) && /flowStore\.hostedBlock\(/.test(read('src/main/ipc/v2/autopath.handlers.js')), '互斥守卫：batchRunStart / autoPathStart 各一处 hostedBlock');
  const pkg = JSON.parse(read('package.json'));
  ok(/node scripts\/verify-course-flow\.js/.test(pkg.scripts['verify:gate'] || '') && pkg.scripts['verify:course-flow'] === 'node scripts/verify-course-flow.js', '本门禁进 verify:gate，另设 npm run verify:course-flow');
}

(async () => {
  console.log('\n═══ verify-course-flow · 课程会话 B1：会话账本 + 状态机 ═══');
  await client.ensureSchema();
  await partA();
  await partB();
  await partC();
  await partD();
  await partE();
  await partF();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { await client.closeAll(); } catch (_) { /* ignore */ }
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
