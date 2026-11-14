'use strict';
/**
 * verify-db-pg-parity.js — db-simple（单 JSON 文件）vs db-pg（Postgres 适配器）差分测试
 *
 * 做法：同一段脚本化场景分别跑在两个后端上，每一步的返回值 / 抛错信息做归一化后深比较：
 *   - 数字 id（> 1e12）按首次出现顺序替换成 #1 #2 …
 *   - ISO 时间戳替换成 <ts>
 *   - 对象按键名排序比较（jsonb 不保留键顺序），undefined 值键视为不存在
 *
 * 零外部依赖：未设 YUKE_PG_URL 时默认 pglite://memory（进程内 Postgres）。
 * 为消除"同一毫秒 id 撞车 / updatedAt 平局"的随机性，整段场景用假时钟（Date.now 与 new Date()
 *   每次调用 +1ms，单调递增）+ Math.random=0；两个后端各自从同一起点开始计时。
 *
 * 用法：node scripts/verify-db-pg-parity.js
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';

const fs = require('fs');
const os = require('os');
const path = require('path');

// ── electron 替身：db-simple 顶部经宿主适配层 host/electron 拿 app.getPath / isPackaged ──
//    （2026-09-30 第 3 批：electron 包已卸载，原 Module._load 拦包名改为向适配层注册宿主）
const tmpRoot = path.join(os.tmpdir(), 'yuke-db-parity-' + Date.now() + '-' + Math.floor(Math.random() * 1e6));
fs.mkdirSync(tmpRoot, { recursive: true });
process.env.ELECTRON_USER_DATA = tmpRoot;
const electronStub = { app: { getPath: () => tmpRoot, isPackaged: false } };
require(path.resolve(__dirname, '..', 'src', 'main', 'host', 'electron.js')).__setHost(electronStub);

const DatabaseManagerJson = require(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-simple.js'));
const DatabaseManagerPg = require(path.resolve(__dirname, '..', 'src', 'main', 'database', 'db-pg.js'));
const dedupeSvc = require(path.resolve(__dirname, '..', 'src', 'main', 'services', 'design-dedupe.service.js'));
const dedupeIsAsync = dedupeSvc.dedupeNotebookArtifacts.constructor.name === 'AsyncFunction';

// ── 假时钟 ─────────────────────────────────────────────────────────────
const RealDate = Date;
const RealRandom = Math.random;
const CLOCK_START = RealDate.UTC(2026, 8, 7, 0, 0, 0);
let fakeNow = CLOCK_START;
class FakeDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(++fakeNow);
    else super(...args);
  }
  static now() { return ++fakeNow; }
}
FakeDate.UTC = RealDate.UTC;
FakeDate.parse = RealDate.parse;
function installFakeClock() { fakeNow = CLOCK_START; global.Date = FakeDate; Math.random = () => 0; }
function uninstallFakeClock() { global.Date = RealDate; Math.random = RealRandom; }

// ── 归一化与比较 ───────────────────────────────────────────────────────
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
function snapshot(v) {
  if (v === undefined) return { __undefined: true };
  return JSON.parse(JSON.stringify(v));   // 立即快照：JSON 后端返回的是共享缓存引用，后续步骤会原地改
}
function normalize(v, idMap) {
  if (typeof v === 'number') {
    if (v > 1e12) {
      if (!idMap.has(v)) idMap.set(v, '#' + (idMap.size + 1));
      return idMap.get(v);
    }
    return v;
  }
  if (typeof v === 'string') return ISO_RE.test(v) ? '<ts>' : v;
  if (Array.isArray(v)) return v.map((x) => normalize(x, idMap));
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (v[k] === undefined) continue;
      out[k] = normalize(v[k], idMap);
    }
    return out;
  }
  return v;
}
function firstDiff(a, b, p = '$') {
  if (a === b) return null;
  if (typeof a !== typeof b) return `${p}: 类型不同 ${typeof a} vs ${typeof b}（${JSON.stringify(a)} vs ${JSON.stringify(b)}）`;
  if (a === null || b === null) return `${p}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${p}: 数组/对象不一致`;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${p}: 长度 ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i++) { const d = firstDiff(a[i], b[i], `${p}[${i}]`); if (d) return d; }
    return null;
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a); const kb = Object.keys(b);
    for (const k of ka) if (!(k in b)) return `${p}.${k}: 仅 JSON 侧有（${JSON.stringify(a[k]).slice(0, 80)}）`;
    for (const k of kb) if (!(k in a)) return `${p}.${k}: 仅 PG 侧有（${JSON.stringify(b[k]).slice(0, 80)}）`;
    for (const k of ka) { const d = firstDiff(a[k], b[k], `${p}.${k}`); if (d) return d; }
    return null;
  }
  return `${p}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}

// ── 场景驱动：每一步 await（同步返回值 await 也没问题）────────────────
async function runScenario(db, readAudit) {
  const steps = [];
  const step = async (name, fn) => {
    try {
      const v = await fn();
      steps.push({ name, ok: true, value: snapshot(v) });
      return v;
    } catch (e) {
      steps.push({ name, ok: false, error: String(e && e.message) });
      return undefined;
    }
  };
  const pages = (n, ln) => Array.from({ length: n }, (_, i) => ({ title: `第${ln}节-页${i + 1}`, _lessonNumber: ln }));

  // 1. 笔记本
  const nb1 = await step('createNotebook nb1（多白名单字段）', async () => await db.createNotebook({
    name: '机器视觉', totalHours: 64, hoursPerSession: 2, minutesPerHour: 45, theoryHours: 32, practiceHours: 32,
    teacher: '赵老师', school: '广纺织', courseMaterials: [{ fileName: 'a.md', text: '课标全文' }],
    termsPerYear: '2', weeksPerTerm: 18, linkedResources: [1, 2], schoolPresetId: 'gz', implementationData: { done: false },
  }));
  const nb2 = await step('createNotebook nb2（最小字段）', async () => await db.createNotebook({ name: '光电检测', totalHours: 32 }));
  await step('createNotebook 白名单外字段 → 抛错', async () => await db.createNotebook({ name: 'x', totalHours: 1, bogusField: 1, another: 2 }));
  await step('getAllNotebooks', async () => await db.getAllNotebooks());
  await step('getNotebookById 命中', async () => await db.getNotebookById(nb1.id));
  await step('getNotebookById 字符串 id → undefined', async () => await db.getNotebookById(String(nb1.id)));
  await step('getNotebookById 不存在 → undefined', async () => await db.getNotebookById(999));
  await step('updateNotebook', async () => await db.updateNotebook(nb1.id, { teacher: '李老师', description: '课程简介', totalHours: 72 }));
  await step('updateNotebook 不存在 → null', async () => await db.updateNotebook(123, { teacher: 'x' }));
  await step('getAllNotebooks 更新后排序', async () => await db.getAllNotebooks());
  // 2026-09-30 C3 学校规范包：白名单补 normPackRef / normPack（原来建课带上会被静默丢弃）；没选包的课程两个键都不出现
  const PACK_SNAP = { id: 'test-school', version: 1, name: '测试校规范包', teachingMode: 'flexible', ppt: { defaultStyleMode: 'reference', exportTheme: null }, extraRules: [{ id: 'r1', text: '测试校规范：先讲验收标准' }] };
  const nb3 = await step('createNotebook nb3（显式选包：normPackRef + normPack 快照）', async () => await db.createNotebook({ name: '规范包课', totalHours: 8, normPackRef: { id: 'test-school', version: 1 }, normPack: PACK_SNAP }));
  await step('getNotebookById nb3（快照持久化）', async () => await db.getNotebookById(nb3.id));
  await step('nb2 没选包 → 无 normPackRef / normPack 键', async () => { const x = await db.getNotebookById(nb2.id); return { hasRef: 'normPackRef' in x, hasPack: 'normPack' in x }; });
  await step('updateNotebook nb3 升级快照（v2）', async () => await db.updateNotebook(nb3.id, { normPackRef: { id: 'test-school', version: 2 }, normPack: { ...PACK_SNAP, version: 2 } }));
  await step('updateNotebook nb2 选包（normPackRef + normPack）', async () => await db.updateNotebook(nb2.id, { normPackRef: { id: 'cmri-fde', version: 1 }, normPack: { id: 'cmri-fde', version: 1, teachingMode: 'flexible' } }));
  // 2026-09-30 D1 老师偏好：白名单补 teacherPrefs；没带的课程无此键；updateNotebook 整体替换 items
  const PREFS = { v: 1, items: [{ id: 'tp_1', text: '每页要点不超过 3 条', stages: ['ppt'], lessonScope: null, source: { kind: 'manual', lessonNumber: null, stage: null, artifactId: null, reasons: [], at: '2026-09-30T00:00:00.000Z' }, status: 'active', hits: 1, createdAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z' }] };
  const nb4 = await step('createNotebook nb4（带 teacherPrefs）', async () => await db.createNotebook({ name: '偏好课', totalHours: 8, teacherPrefs: PREFS }));
  await step('getNotebookById nb4（偏好持久化）', async () => { const x = await db.getNotebookById(nb4.id); return x.teacherPrefs; });
  await step('nb2 没带偏好 → 无 teacherPrefs 键', async () => { const x = await db.getNotebookById(nb2.id); return { has: 'teacherPrefs' in x }; });
  await step('updateNotebook nb4 偏好（加一条 proposed、第一条停用）', async () => { const x = await db.updateNotebook(nb4.id, { teacherPrefs: { v: 1, items: [{ ...PREFS.items[0], status: 'retired' }, { ...PREFS.items[0], id: 'tp_2', text: '案例要具体到真实品牌', stages: ['*'], lessonScope: [2], status: 'proposed' }] } }); return x.teacherPrefs; });
  await step('getNotebookById nb4（更新后）', async () => (await db.getNotebookById(nb4.id)).teacherPrefs);

  // 2. 工作流状态
  await step('getWorkflowState 已有', async () => await db.getWorkflowState(nb1.id));
  await step('getWorkflowState 不存在 → 默认对象', async () => await db.getWorkflowState(424242));
  await step('upsertWorkflowState 1', async () => await db.upsertWorkflowState(nb1.id, { currentStage: 'design', currentArtifactRefs: { design: 5 } }));
  await step('upsertWorkflowState 2（refs 合并 / unlocked 覆盖）', async () => await db.upsertWorkflowState(nb1.id, { unlockedStages: ['material', 'schedule', 'design'], currentArtifactRefs: { ppt: 7 } }));
  await step('visual-world guarded save', async () => {
    const assert = require('node:assert/strict');
    await db.upsertWorkflowState(nb1.id, { visualWorld: { anchors: [], mode: 'auto' } });
    await db.upsertWorkflowState(nb1.id, { visualWorld: { anchors: [{term:'白板'}], mode:'course' } }, {visualWorld:{mode:'auto',anchors:[]}});
    await assert.rejects(async()=>db.upsertWorkflowState(nb1.id,{visualWorld:{anchors:[]}},{visualWorld:{anchors:[],mode:'auto'}}),/已改变/);
    const state=await db.getWorkflowState(nb1.id); assert.equal(state.visualWorld.anchors[0].term,'白板');
    return state.visualWorld;
  });
  await step('upsertWorkflowState 新建（无笔记本）', async () => await db.upsertWorkflowState(777001, { currentStage: 'ppt' }));
  await step('getWorkflowState 新建后', async () => await db.getWorkflowState(777001));

  // 3. 框架
  const fw1 = await step('createFramework #1', async () => await db.createFramework(nb1.id, { chapters: ['一'] }));
  const fw2 = await step('createFramework #2', async () => await db.createFramework(nb1.id, { chapters: ['一', '二'] }));
  await step('listFrameworks', async () => await db.listFrameworks(nb1.id));
  await step('listFrameworks 字符串 id → []', async () => await db.listFrameworks(String(nb1.id)));
  await step('getCurrentFramework → #2', async () => await db.getCurrentFramework(nb1.id));
  await step('setCurrentFramework → #1', async () => await db.setCurrentFramework(nb1.id, fw1.id));
  await step('getCurrentFramework → #1', async () => await db.getCurrentFramework(nb1.id));
  await step('getNotebookById currentFrameworkId', async () => await db.getNotebookById(nb1.id));
  await step('createFramework overwrite', async () => await db.createFramework(nb1.id, { chapters: ['三'] }, 'overwrite'));
  await step('listFrameworks overwrite 后', async () => await db.listFrameworks(nb1.id));
  await step('updateFramework', async () => await db.updateFramework(fw2.id, { chapters: ['四'] }));
  await step('updateFramework 不存在 → 抛错', async () => await db.updateFramework(1, {}));
  await step('createFramework 笔记本不存在 → 抛错', async () => await db.createFramework(999, {}));
  await step('setCurrentFramework 框架不存在 → 抛错', async () => await db.setCurrentFramework(nb1.id, 999));
  await step('setCurrentFramework 框架属于别的笔记本 → 抛错', async () => await db.setCurrentFramework(nb2.id, fw1.id));
  await step('getCurrentFramework nb2 → null', async () => await db.getCurrentFramework(nb2.id));
  await step('getCurrentFramework 不存在 → null', async () => await db.getCurrentFramework(999));

  // 4. 模块
  const mB = await step('createModule B', async () => await db.createModule(nb1.id, { moduleNumber: 2, name: 'B', hours: 4 }));
  const mA = await step('createModule A', async () => await db.createModule(nb1.id, { moduleNumber: 1, name: 'A', hours: 4, isCore: true, content: { k: 1 }, objectives: ['o1'] }));
  await step('getModulesByNotebook', async () => await db.getModulesByNotebook(nb1.id));
  await step('getModuleById', async () => await db.getModuleById(mA));
  await step('getModuleById 不存在 → null', async () => await db.getModuleById(1));
  await step('updateModule', async () => await db.updateModule(mA, { hours: 8, teachingMethods: '项目式' }));
  await step('updateModuleContent merge', async () => await db.updateModuleContent(mA, { x: 1 }));
  await step('updateModuleContent replace', async () => await db.updateModuleContent(mA, { y: 2 }, false));
  await step('setModuleStructureImage', async () => await db.setModuleStructureImage(mA, { imagePath: '/p.png', prompt: '结构图', resourceId: 5 }));
  await step('setModuleStructureImage 不存在 → 抛错', async () => await db.setModuleStructureImage(1, {}));
  const replaced = await step('replaceModules（content 按序号/名称继承）', async () => await db.replaceModules(nb1.id, [
    { moduleNumber: 1, name: 'A', hours: 2, content: { z: 3 } },
    { moduleNumber: 3, name: 'C', hours: 2 },
    { moduleNumber: 9, name: 'B', hours: 1 },
  ]));
  await step('getModulesByNotebook replace 后', async () => await db.getModulesByNotebook(nb1.id));
  await step('deleteModule', async () => await db.deleteModule(replaced[1].id));
  await step('deleteModule 不存在 → 抛错', async () => await db.deleteModule(mB));
  await step('updateModule 不存在 → 抛错', async () => await db.updateModule(1, {}));
  await step('updateModuleContent 不存在 → 抛错', async () => await db.updateModuleContent(1, {}));

  // 5. 产物
  const art = {};
  for (const ln of [1, 2]) {
    art['d' + ln] = await step(`createArtifact design_doc L${ln}`, async () => await db.createArtifact({
      notebookId: nb1.id, type: 'design_doc', stage: 'design', title: `第${ln}节设计`, content: { goal: 'g' + ln }, metadata: { lessonNumber: ln },
    }));
    art['p' + ln] = await step(`createArtifact ppt_outline L${ln}`, async () => await db.createArtifact({
      notebookId: nb1.id, type: 'ppt_outline', stage: 'ppt', content: { pptPages: pages(3, ln) }, metadata: { lessonNumber: ln }, sourceArtifactIds: [art['d' + ln].id],
    }));
    art['l' + ln] = await step(`createArtifact lecture_final L${ln}`, async () => await db.createArtifact({
      notebookId: nb1.id, type: 'lecture_final', stage: 'lecture', content: { finalScript: '讲稿正文'.repeat(60) }, metadata: { lessonNumber: ln }, format: 'markdown',
    }));
  }
  await step('createArtifact nb2 design_doc L1', async () => await db.createArtifact({ notebookId: nb2.id, type: 'design_doc', stage: 'design', metadata: { lessonNumber: 1 } }));
  await step('createArtifact 默认字段（空对象）', async () => await db.createArtifact({ notebookId: nb2.id }));
  await step('createArtifact 传 confirmed=true / lifecycle / dirty', async () => await db.createArtifact({
    notebookId: nb2.id, type: 'schedule_table', stage: 'schedule', confirmed: true, dirty: true, dirtyReason: 'x', lifecycle: { generatedAt: 'g', extra: 1 }, version: '3', schemaVersion: 2,
  }));

  await step('updateArtifact content/title', async () => await db.updateArtifact(art.d1.id, { content: { goal: 'g1b' }, title: '第1节设计v2', reviewFlags: ['f1'] }));
  await step('updateArtifact confirmed:true（自动锁 / lifecycle / 清脏）', async () => await db.updateArtifact(art.d1.id, { confirmed: true, status: 'confirmed' }));
  await step('isArtifactLocked d1 → true', async () => await db.isArtifactLocked(art.d1.id));
  await step('updateArtifact confirmed:false（confirmedAt 清空）', async () => await db.updateArtifact(art.d1.id, { confirmed: false, status: 'draft' }));
  await step('updateArtifact confirmed:false + 显式 lockedByUser', async () => await db.updateArtifact(art.d1.id, { confirmed: false, lockedByUser: true }));
  await step('updateArtifact 显式 lifecycle 合并', async () => await db.updateArtifact(art.d1.id, { lifecycle: { note: 'n' } }));
  await step('markArtifactConfirmed p1', async () => await db.markArtifactConfirmed(art.p1.id));
  await step('setArtifactLock l1 true', async () => await db.setArtifactLock(art.l1.id, true));
  await step('setArtifactLock 不存在 → null', async () => await db.setArtifactLock(1, true));
  await step('isArtifactLocked 不存在 → false', async () => await db.isArtifactLocked(1));
  await step('isLatestArtifactLocked lecture', async () => await db.isLatestArtifactLocked(nb1.id, 'lecture_final', 'lecture'));
  await step('isLatestArtifactLocked 无产物 → false', async () => await db.isLatestArtifactLocked(nb1.id, 'nope'));
  const qz = await step('createArtifact quiz_set autoPath', async () => await db.createArtifact({ notebookId: nb1.id, type: 'quiz_set', stage: 'quiz', content: { questions: [1] }, metadata: { lessonNumber: 2, autoPath: { by: 'agent' } } }));
  const quiz1 = await step('createArtifact quiz_set L1', () => db.createArtifact({
    notebookId: nb1.id, type: 'quiz_set', stage: 'quiz', content: { questions: [1] }, metadata: { lessonNumber: 1 },
  }));
  await step('markDownstreamDirty lecture only L2', () => db.markDownstreamDirty(nb1.id, 'lecture', 'lecture-edited', [2]));
  if ((await db.getArtifactById(quiz1.id)).dirty || !(await db.getArtifactById(qz.id)).dirty) {
    throw new Error('Lecture L2 must invalidate quiz L2 and preserve quiz L1');
  }
  await step('updateArtifact confirmed:true → autoPath.reviewed', async () => await db.updateArtifact(qz.id, { confirmed: true, status: 'confirmed', metadata: { extra: 1 } }));
  await step('updateArtifact confirmed:true 且 dirty 显式', async () => await db.updateArtifact(art.l2.id, { confirmed: true, dirty: true }));

  await step('listArtifacts notebook', async () => await db.listArtifacts({ notebookId: nb1.id }));
  await step('listArtifacts notebook+type', async () => await db.listArtifacts({ notebookId: nb1.id, type: 'ppt_outline' }));
  await step('listArtifacts type 跨笔记本', async () => await db.listArtifacts({ type: 'design_doc' }));
  await step('listArtifacts notebook+stage', async () => await db.listArtifacts({ notebookId: nb1.id, stage: 'lecture' }));
  await step('listArtifacts 字符串 notebookId', async () => await db.listArtifacts({ notebookId: String(nb1.id) }));
  await step('listArtifacts 无过滤', async () => await db.listArtifacts());
  await step('getLatestArtifact design', async () => await db.getLatestArtifact(nb1.id, 'design_doc'));
  await step('getLatestArtifact 无 → null', async () => await db.getLatestArtifact(nb1.id, 'nope'));
  await step('getArtifactById', async () => await db.getArtifactById(art.d1.id));
  await step('getArtifactById 字符串数字', async () => await db.getArtifactById(String(art.p2.id)));
  await step('getArtifactById 非法 → null', async () => await db.getArtifactById('abc'));
  await step('getArtifactById 负数 → null', async () => await db.getArtifactById(-1));
  await step('getArtifactById 不存在 → null', async () => await db.getArtifactById(5));
  await step('getArtifactsByNotebook', async () => await db.getArtifactsByNotebook(nb1.id));
  await step('getArtifactsByNotebook 字符串', async () => await db.getArtifactsByNotebook(String(nb1.id)));

  await step('markDownstreamDirty design', async () => await db.markDownstreamDirty(nb1.id, 'design', 'r1'));
  await step('markDownstreamDirty design 再次（已脏不重复计）', async () => await db.markDownstreamDirty(nb1.id, 'design', 'r2'));
  await step('markDownstreamDirty 未知阶段', async () => await db.markDownstreamDirty(nb1.id, 'bogus'));
  await step('markDownstreamDirty 笔记本不存在', async () => await db.markDownstreamDirty(999, 'design'));
  await step('listArtifacts dirty 后', async () => await db.listArtifacts({ notebookId: nb1.id }));
  await step('clearArtifactDirty p1', async () => await db.clearArtifactDirty(art.p1.id));
  await step('clearArtifactDirty 字符串 id', async () => await db.clearArtifactDirty(String(art.l1.id)));
  await step('clearArtifactDirty 不存在 → null', async () => await db.clearArtifactDirty(1));
  await step('updateArtifact 不存在 → 抛错', async () => await db.updateArtifact(1, {}));

  // 本体硬约束：写入必须被拒绝且什么都不写
  await step('INV2 createArtifact 41 页 → 抛错', async () => await db.createArtifact({ notebookId: nb1.id, type: 'ppt_outline', stage: 'ppt', content: { pptPages: pages(41, 3) }, metadata: { lessonNumber: 3 } }));
  await step('INV2 之后 listArtifacts 数量不变', async () => await db.listArtifacts({ notebookId: nb1.id, type: 'ppt_outline' }));
  await step('INV2 updateArtifact 41 页 → 抛错', async () => await db.updateArtifact(art.p2.id, { content: { pptPages: pages(41, 2) } }));
  await step('INV2 之后 p2 未被改动', async () => await db.getArtifactById(art.p2.id));
  await step('INV3 页面节次错位 → 抛错', async () => await db.updateArtifact(art.p2.id, { content: { pptPages: pages(2, 1) } }));
  const l3 = await step('createArtifact 短讲稿', async () => await db.createArtifact({ notebookId: nb1.id, type: 'lecture_final', stage: 'lecture', content: { finalScript: '太短' }, metadata: { lessonNumber: 3 } }));
  await step('INV4 短讲稿确认 → 抛错', async () => await db.updateArtifact(l3.id, { confirmed: true }));
  await step('INV4 之后 l3 仍未确认', async () => await db.getArtifactById(l3.id));

  if (dedupeIsAsync) {
    const d1b = await step('INV5 同节再建 design_doc（软告警放行）', async () => await db.createArtifact({ notebookId: nb1.id, type: 'design_doc', stage: 'design', content: { goal: 'new' }, metadata: { lessonNumber: 1 } }));
    await step('确认新版 → 旧版进回收站', async () => await db.updateArtifact(d1b.id, { confirmed: true, status: 'confirmed' }));
    await step('旧版 d1 状态', async () => await db.getArtifactById(art.d1.id));
    await step('listArtifacts 顶旧后', async () => await db.listArtifacts({ notebookId: nb1.id, type: 'design_doc' }));
  }

  // 6. 操作记录
  const op1 = await step('createOperation 1', async () => await db.createOperation({ notebookId: nb1.id, stage: 'design', action: 'generate', input: { prompt: 'p'.repeat(50) }, metadata: { m: 1 } }));
  const op2 = await step('createOperation 2（默认）', async () => await db.createOperation({ notebookId: nb1.id }));
  const op3 = await step('createOperation 3 nb2', async () => await db.createOperation({ notebookId: nb2.id, stage: 'ppt', action: 'export', status: 'completed', output: 'ok', warnings: ['w1', 'w2', 'w3', 'w4'] }));
  await step('updateOperation 完成', async () => await db.updateOperation(op1.id, {
    status: 'completed', finishedAt: 'done', output: { ok: true, big: 'x'.repeat(100), n: 3, short: 's' },
    metadata: { quality: { valid: true, checks: { a: 1, b: 's' }, errors: [1, 2] } }, outputArtifactIds: [art.d1.id], warnings: ['w'],
  }));
  await step('updateOperation 不存在 → 抛错', async () => await db.updateOperation(1, {}));
  await step('compressOperationDetail auto', async () => await db.compressOperationDetail(op1.id));
  await step('compressOperationDetail auto 幂等', async () => await db.compressOperationDetail(op1.id));
  await step('compressOperationDetail running 不压', async () => await db.compressOperationDetail(op2.id));
  await step('compressOperationDetail success_summary 强制', async () => await db.compressOperationDetail(op2.id, { level: 'success_summary' }));
  await step('compressOperationDetail archive', async () => await db.compressOperationDetail(op3.id, { level: 'archive' }));
  await step('compressOperationDetail 不存在 → null', async () => await db.compressOperationDetail(1));
  await step('compactOperationsByNotebook', async () => await db.compactOperationsByNotebook(nb1.id));
  await step('compactOperationsByNotebook archive', async () => await db.compactOperationsByNotebook(nb1.id, { level: 'archive', includeRunning: true }));
  await step('listOperations notebook', async () => await db.listOperations({ notebookId: nb1.id }));
  await step('listOperations limit', async () => await db.listOperations({ limit: 2 }));
  await step('listOperations status', async () => await db.listOperations({ status: 'completed' }));
  await step('listOperations action+stage', async () => await db.listOperations({ action: 'export', stage: 'ppt' }));

  // 7. 后端事件 + 环形上限
  let evCount = 0;
  for (let i = 0; i < 1005; i++) {
    await db.createBackendEvent({ notebookId: i % 3 === 0 ? nb2.id : nb1.id, type: i % 5 === 0 ? 'progress' : 'log', stage: 'design', payload: { i } });
    evCount++;
  }
  await step('createBackendEvent ×1005', () => evCount);
  await step('listBackendEvents 全部（环形上限 1000）', async () => await db.listBackendEvents());
  await step('listBackendEvents notebook+limit', async () => await db.listBackendEvents({ notebookId: nb1.id, limit: 5 }));
  await step('listBackendEvents type', async () => await db.listBackendEvents({ type: 'progress', limit: 3 }));
  await step('createBackendEvent 默认字段', async () => await db.createBackendEvent({}));

  // 8. 进度表
  await step('saveTeachingSchedule', async () => await db.saveTeachingSchedule(nb1.id, { rows: [{ week: 1 }, { week: 2 }] }));
  await step('getTeachingSchedule', async () => await db.getTeachingSchedule(nb1.id));
  await step('getTeachingSchedule nb2 → null', async () => await db.getTeachingSchedule(nb2.id));
  await step('getTeachingSchedule 不存在 → null', async () => await db.getTeachingSchedule(999));
  await step('saveTeachingSchedule 不存在 → 抛错', async () => await db.saveTeachingSchedule(999, {}));

  // 9. 素材
  const r1 = await step('createResource 1', async () => await db.createResource({ name: '课标素材', originalName: 'a.pdf', type: 'pdf', notebookId: nb1.id, storagePath: '/s/a.pdf', size: 10, tags: ['t1'], moduleRef: 'M1' }));
  const r2 = await step('createResource 2', async () => await db.createResource({ originalName: 'b.png', type: 'image', notebookId: nb1.id, tags: ['t1', 't2'], description: '图片素材' }));
  await step('createResource 3 无笔记本', async () => await db.createResource({ name: 'c', type: 'image' }));
  await step('upsertResourceByStoragePath 新建', async () => await db.upsertResourceByStoragePath({ name: 'u', storagePath: '/s/u.txt', notebookId: nb1.id }));
  await step('upsertResourceByStoragePath 命中更新', async () => await db.upsertResourceByStoragePath({ name: 'u2', storagePath: '/s/u.txt', size: 5 }));
  await step('upsertResourceByStoragePath 无 storagePath → 新建', async () => await db.upsertResourceByStoragePath({ name: 'nopath' }));
  await step('upsertResourceByStoragePath null 命中 null', async () => await db.upsertResourceByStoragePath({ name: 'nopath2', storagePath: null }));
  await step('updateResource', async () => await db.updateResource(r1.id, { description: 'desc', tags: ['t1', 't2'] }));
  await step('updateResource 无 tags 保留', async () => await db.updateResource(String(r1.id), { size: 99 }));
  await step('updateResource 不存在 → 抛错', async () => await db.updateResource(1, {}));
  await step('addResourceTags', async () => await db.addResourceTags(r1.id, ['t2', 't3', '', '模块:M1']));
  await step('addResourceTags 不存在 → 抛错', async () => await db.addResourceTags(1, ['x']));
  await step('listResources keyword', async () => await db.listResources({ keyword: '素材' }));
  await step('listResources notebook', async () => await db.listResources({ notebookId: nb1.id }));
  await step('listResources type', async () => await db.listResources({ type: 'image' }));
  await step('listResources 全部', async () => await db.listResources());
  await step('listResourcesByTags', async () => await db.listResourcesByTags(['t1', 'T3'], { notebookId: nb1.id }));
  await step('listResourcesByTags 空标签', async () => await db.listResourcesByTags([], { type: 'image' }));
  await step('listResourcesByModule', async () => await db.listResourcesByModule(nb1.id, 'M1'));
  await step('listResourceTags notebook', async () => await db.listResourceTags(nb1.id));
  await step('listResourceTags 全部', async () => await db.listResourceTags());
  await step('getResourceById', async () => await db.getResourceById(r1.id));
  await step('getResourceById 字符串', async () => await db.getResourceById(String(r2.id)));
  await step('getResourceById 非法 → null', async () => await db.getResourceById('x'));
  await step('deleteResource', async () => await db.deleteResource(r2.id));
  await step('deleteResource 再删 → 抛错', async () => await db.deleteResource(r2.id));

  // 10. 设置 / API key
  await step('getSetting app_version（首装种子）', async () => await db.getSetting('app_version'));
  await step('getSetting first_run', async () => await db.getSetting('first_run'));
  await step('getApiKey ark（内置默认）', async () => await db.getApiKey('ark'));
  await step('getSetting ark endpoint', async () => await db.getSetting('api_key_ark_endpoint_text'));
  await step('saveApiKey', async () => await db.saveApiKey('openai', 'sk-测试密钥'));
  await step('getApiKey', async () => await db.getApiKey('openai'));
  await step('getApiKey 不存在 → null', async () => await db.getApiKey('none'));
  await step('saveSetting 字符串', async () => await db.saveSetting('theme', 'dark'));
  await step('getSetting', async () => await db.getSetting('theme'));
  await step('getSetting _updated_at', async () => await db.getSetting('theme_updated_at'));
  await step('getSetting 不存在 → null', async () => await db.getSetting('nope'));
  await step('saveSetting 对象', async () => await db.saveSetting('obj', { a: 1, b: [1, 2] }));
  await step('getSetting 对象', async () => await db.getSetting('obj'));
  await step('saveSetting 0', async () => await db.saveSetting('zero', 0));
  await step('getSetting 0 → null', async () => await db.getSetting('zero'));

  // 11. Agent 记忆（上限 50 + upsert）
  for (let i = 0; i < 52; i++) await db.saveAgentMemory({ notebookId: 1000 + i, summary: 's' + i });
  await step('getAgentMemories 52 → 50', async () => await db.getAgentMemories());
  await step('saveAgentMemory upsert 同笔记本', async () => await db.saveAgentMemory({ notebookId: 1030, summary: 'again' }));
  await step('getAgentMemories upsert 后', async () => await db.getAgentMemories());

  // 12. 暂停状态
  await step('saveAgentPauseState', async () => await db.saveAgentPauseState({ notebookId: nb1.id, stage: 'design', reason: 'r', suggestions: ['s'] }));
  await step('saveAgentPauseState 覆盖', async () => await db.saveAgentPauseState({ notebookId: String(nb1.id), reason: 'r2', pausedAt: 'fixed' }));
  await step('getAgentPauseState', async () => await db.getAgentPauseState(nb1.id));
  await step('getAgentPauseState 不存在 → null', async () => await db.getAgentPauseState(999));
  await step('clearAgentPauseState → true', async () => await db.clearAgentPauseState(nb1.id));
  await step('clearAgentPauseState 再清 → false', async () => await db.clearAgentPauseState(nb1.id));
  await step('saveAgentPauseState 缺 notebookId → 抛错', async () => await db.saveAgentPauseState({}));

  // 13. 生成审计（每课上限 200，最老的滚出）
  for (let i = 0; i < 205; i++) {
    await db.createGenerationAudit({ id: 'ga-' + i, notebookId: nb1.id, createdAt: '2026-09-07T00:00:' + String(i).padStart(2, '0') + '.' + String(i).padStart(3, '0') + 'Z', kind: 'text' });
  }
  for (let i = 0; i < 3; i++) await db.createGenerationAudit({ id: 'gb-' + i, notebookId: nb2.id, createdAt: 'c' + i });
  await step('createGenerationAudit 返回 entry', async () => await db.createGenerationAudit({ id: 'gb-x', notebookId: nb2.id, createdAt: 'cx' }));
  await step('generation_audit nb1 保留 200（最老 5 条滚出）', () => readAudit(db, nb1.id));
  await step('generation_audit nb2 全保留', () => readAudit(db, nb2.id));

  // 14. 会话上下文
  await step('getSessionContext 空 → null', async () => await db.getSessionContext(nb1.id));
  await step('getSessionContext 非法 → null', async () => await db.getSessionContext('x'));
  await step('updateSessionContext', async () => await db.updateSessionContext(nb1.id, { lastStageKey: 'design' }));
  await step('switchActiveLesson 1', async () => await db.switchActiveLesson(nb1.id, 1));
  await step('switchActiveLesson 2', async () => await db.switchActiveLesson(nb1.id, 2));
  await step('switchActiveLesson 0 → null', async () => await db.switchActiveLesson(nb1.id, 0));
  await step('switchActiveLesson 无笔记本', async () => await db.switchActiveLesson(555, 1));
  await step('setActiveArtifact ppt', async () => await db.setActiveArtifact(nb1.id, 'ppt', art.p1.id));
  await step('setActiveArtifact 非法 kind → null', async () => await db.setActiveArtifact(nb1.id, 'bogus', 1));
  await step('setActiveArtifact 非法 id → null 字段', async () => await db.setActiveArtifact(nb1.id, 'quiz', 'x'));
  await step('getSessionContext', async () => await db.getSessionContext(nb1.id));

  // 15. transaction 包装
  await step('transaction 回调返回值', () => db.transaction(async () => {
    await db.createOperation({ notebookId: nb2.id, action: 'in-tx' });
    return 'tx-ok';
  }));
  await step('listOperations nb2 事务后', async () => await db.listOperations({ notebookId: nb2.id }));

  // 16. 删除笔记本级联
  await step('deleteNotebook nb1', async () => await db.deleteNotebook(nb1.id));
  await step('getAllNotebooks 删除后', async () => await db.getAllNotebooks());
  await step('listArtifacts nb1 删除后 → []', async () => await db.listArtifacts({ notebookId: nb1.id }));
  await step('getModulesByNotebook 删除后 → []', async () => await db.getModulesByNotebook(nb1.id));
  await step('listFrameworks 删除后 → []', async () => await db.listFrameworks(nb1.id));
  await step('listOperations 删除后 → []', async () => await db.listOperations({ notebookId: nb1.id }));
  await step('listBackendEvents 删除后 → []', async () => await db.listBackendEvents({ notebookId: nb1.id }));
  await step('getWorkflowState 删除后 → 默认', async () => await db.getWorkflowState(nb1.id));
  await step('getSessionContext 删除后仍在（不级联）', async () => await db.getSessionContext(nb1.id));
  await step('listResources 删除后仍在（不级联）', async () => await db.listResources({ notebookId: nb1.id }));
  await step('deleteNotebook 字符串 id → 无操作', async () => await db.deleteNotebook(String(nb2.id)));
  await step('getAllNotebooks 仍有 nb2', async () => await db.getAllNotebooks());
  await step('listArtifacts type 删除后', async () => await db.listArtifacts({ type: 'design_doc' }));

  return steps;
}

function readAuditJson(db, nbId) {
  const data = db._readData();
  return (data.generation_audit || []).filter((e) => Number(e.notebookId) === Number(nbId));
}
async function readAuditPg(db, nbId) { return await db.listGenerationAudit(nbId); }

// ── 主流程 ─────────────────────────────────────────────────────────────
(async () => {
  console.log('═══ db-simple vs db-pg 差分测试 ═══');
  console.log(`后端：${process.env.YUKE_PG_URL}；临时 JSON 库：${tmpRoot}`);
  if (!dedupeIsAsync) console.log('（提示：design-dedupe.service 仍是同步版，跳过"确认即顶旧"场景；改成 async 后自动纳入）');

  let jsonSteps; let pgSteps;
  try {
    installFakeClock();
    const dbJson = new DatabaseManagerJson();
    jsonSteps = await runScenario(dbJson, readAuditJson);

    installFakeClock();
    const dbPg = DatabaseManagerPg.fromTenant('parity');
    pgSteps = await runScenario(dbPg, readAuditPg);
  } finally {
    uninstallFakeClock();
  }

  let pass = 0; let fail = 0;
  const idMapJson = new Map(); const idMapPg = new Map();
  const n = Math.max(jsonSteps.length, pgSteps.length);
  for (let i = 0; i < n; i++) {
    const a = jsonSteps[i]; const b = pgSteps[i];
    if (!a || !b || a.name !== b.name) {
      fail++;
      console.log(`✗ [${i + 1}] 步骤不对齐：JSON=${a && a.name} / PG=${b && b.name}`);
      continue;
    }
    let diff = null;
    if (a.ok !== b.ok) {
      diff = a.ok ? `JSON 正常返回而 PG 抛错：${b.error}` : `JSON 抛错（${a.error}）而 PG 正常返回：${JSON.stringify(b.value).slice(0, 120)}`;
    } else if (!a.ok) {
      if (a.error !== b.error) diff = `错误信息不同：\n    JSON: ${a.error}\n    PG:   ${b.error}`;
    } else {
      diff = firstDiff(normalize(a.value, idMapJson), normalize(b.value, idMapPg));
    }
    if (diff) { fail++; console.log(`✗ [${i + 1}] ${a.name}\n    ${diff}`); }
    else { pass++; console.log(`✓ [${i + 1}] ${a.name}${a.ok ? '' : '（双方同样抛错）'}`); }
  }

  // ── PG 专有补充方法自检（db-simple 无对应方法，不计入差分，只保证能跑）──
  try {
    const dbPg = DatabaseManagerPg.fromTenant('parity-extra');
    await dbPg.replaceSchoolPresets([{ id: 'p1', name: '广纺织', usedCount: 2 }, { id: 'p2', name: '通用' }]);
    const presets = await dbPg.listSchoolPresets();
    if (presets.length !== 2 || presets[0].name !== '广纺织') throw new Error('listSchoolPresets 结果不对：' + JSON.stringify(presets));
    await dbPg.setGlobalState('_recoverable', [{ id: 1 }]);
    const gs = await dbPg.getGlobalState('_recoverable');
    if (!Array.isArray(gs) || gs.length !== 1) throw new Error('getGlobalState 结果不对：' + JSON.stringify(gs));
    if ((await dbPg.getGlobalState('none')) !== null) throw new Error('getGlobalState 缺省应为 null');
    let threw = false;
    try { dbPg._readData(); } catch (_) { threw = true; }
    if (!threw) throw new Error('_readData 应抛错');
    // 租户隔离：parity 租户看不到 parity-extra 的预设
    const other = await DatabaseManagerPg.fromTenant('parity').listSchoolPresets();
    if (other.length !== 0) throw new Error('租户隔离失败：parity 看到了 parity-extra 的预设');
    pass++; console.log(`✓ [${n + 1}] PG 专有：schoolPresets / globalState / _readData 拒绝 / 租户隔离`);
  } catch (e) {
    fail++; console.log(`✗ [${n + 1}] PG 专有方法自检失败：${e.message}`);
  }

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { await DatabaseManagerPg.closeAll(); } catch (_) { /* ignore */ }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  uninstallFakeClock();
  console.error('✗ 差分测试异常退出：', e && e.stack || e);
  process.exit(1);
});
