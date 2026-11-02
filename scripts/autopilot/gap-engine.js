/* gap-engine.js — 差距引擎夜跑（自优化循环的"心跳"任务体）
 *
 * 宪法：.claude/autopilot/VISION.md ——
 *   跑 8 阶段自测（真实 API）→ 收产物 → 过 L1/L2/L3 三层裁判 → 差距写台账
 *
 * 8 场景分层（v1 · 控制变量 + 经济性）：
 *   ①schedule  无锚（0613 本无进度表）→ 记 skipped
 *   ②design    固定锚（生产 DB 第1/2节 design_doc，只读复制）→ L2 validator
 *   ③ppt       重生成（generatePptPlanV2 真 API）→ L2 门禁 + L3 judge（深检）
 *   ④lecture   重生成（真实 handler 草稿→正式稿）→ L2 validator
 *   ⑤quiz      重生成（真实 handler，从沙箱读 PPT+讲稿）→ L2 validator
 *   ⑥homework  重生成（真实 handler）→ L2 validator
 *   ⑦video     重生成（真实 handler）→ L2 validator
 *   ⑧report    重生成（真实 handler）→ L2 validator
 *
 * 安全铁律：
 *   - 生产 DB【只读】。所有写入发生在沙箱副本（AppData/autopilot-sandbox.json），每晚重建；
 *   - 不出图（seedream 贵且慢；diagram-not-rendered 属预期，L2 排除该码）；
 *   - 任一阶段崩溃 → 记 stage-error 差距，继续下一阶段（引擎自身不许崩）。
 *
 * 稳定性纪律（VISION：连续复现才算真差距）：
 *   每次运行写 gap-runs/run-*.json；同 stage+code 在【本次+上次】都出现 → stable，
 *   只出现一次 → observing。自动重生成 gap-ledger-auto.md（机器生成，人不要手改）。
 *
 * 用法：node scripts/autopilot/gap-engine.js        （心跳：schtasks 每晚 03:30 调用）
 */
'use strict';
// 退役入口在读取凭据、加载产品模块前退出；原实现仅保留作历史证据。
if (require.main === module) {
  console.error('[gap-engine] 旧本机夜巡已退役；使用服务器统一晨报。暂停期间不得恢复 YukeGapEngine。');
  process.exit(2);
}
// 开发侧调用记账（2026-08-04）：夜跑的 API 调用计入 .claude/autopilot/dev-api-usage.jsonl，
//   控制台总调用数 − 本台账 = 外部（老师/比赛现场）真实使用量。必须在 require 任何 api 模块前设置。
process.env.YUKE_DEV_ACCOUNTING = '1';
process.env.YUKE_DEV_TAG = process.env.YUKE_DEV_TAG || 'nightly';
// 2026-09-13 仪器修复：纯 node 进程没有 electron app，trace.js 落盘改走此目录（否则每晚刷 getPath 假缺陷）
process.env.YUKE_TRACE_DIR = process.env.YUKE_TRACE_DIR || 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';

const fs = require('fs');
const path = require('path');
const R = (p) => require(path.resolve(__dirname, '../../', p));

const ROOT = path.resolve(__dirname, '../../');
const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const PROD_DB = path.join(USER_DATA, 'course-designer-data.json');
const SANDBOX_DB = path.join(USER_DATA, 'autopilot-sandbox.json');
const RUNS_DIR = path.join(ROOT, '.claude/autopilot/gap-runs');
const AUTO_LEDGER = path.join(ROOT, '.claude/autopilot/gap-ledger-auto.md');

// 2026-08-05：开发侧用独立 API Key，让控制台能按 key 区分「我的夜跑」与「老师真实使用」。
//   （老师 2026-08-05 触发方舟突发流量保护时，我正用同一把 key 跑实验——必须分开。）
//   文件不入库（见 .gitignore）；不存在时回落原 key，保证夜跑不因缺文件而中断。
const API_KEY = require('../dev-api-key').devApiKey();
const TEXT_EP = 'ep-20260429110329-cgh4p';
const AUTH = { provider: 'ark', apiKey: API_KEY, endpointId: TEXT_EP, textEndpointId: TEXT_EP };

// ── L3 评审端点去亲缘（2026-07-21 范式审查 P1）────────────────────
//   judge 与生成端同模型存在亲缘偏差（同源盲区）。独立评审端点配置在
//   .claude/autopilot/judge-endpoint.txt（一行 ep-…）；缺失/无效 → 回落
//   生成端点（同源），晨报会明示当前状态。换判官端点 = 换仪器，校准集
//   （scripts/e2e/verify-l3-judge.js）必须重跑通过后才可信。
const JUDGE_EP_FILE = path.join(ROOT, '.claude/autopilot/judge-endpoint.txt');
const JUDGE_EP = (() => {
  try {
    const v = fs.readFileSync(JUDGE_EP_FILE, 'utf8').trim();
    return /^ep-[\w-]+$/.test(v) ? v : TEXT_EP;
  } catch (_) { return TEXT_EP; }
})();
const JUDGE_KIN = JUDGE_EP === TEXT_EP;
const ANCHOR_NB = 1781286944209;   // 0613 吕老师真测：固定锚场景（老师认可的教学设计导入）
const COURSE = '服装产品传播';

const findings = [];   // {stage, code, level, where, detail}
const stageStatus = {}; // {stage: 'ok'|'skipped'|'error'}
const log = (s) => console.log(`[gap-engine] ${s}`);
const addFinding = (stage, code, level, where, detail) =>
  findings.push({ stage, code, level, where: String(where || ''), detail: String(detail || '').slice(0, 200) });

// ── 引擎 v2（2026-07-06）：console.warn 收割 ─────────────────────────
//   首跑教训：G9/G10 两个真信号都躺在服务的 console.warn 里，靠人肉捞。
//   劫持 warn → 自动转 finding；code 用"数字归一"slug（第N页/N道题 跨夜可比对 → 稳定性规则生效）。
let currentStage = 'engine';
(() => {
  const raw = console.warn.bind(console);
  console.warn = (...args) => {
    try {
      const msg = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
      const slug = msg.replace(/「[^」]*」/g, '「·」').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 48);
      addFinding(currentStage, `console:${slug}`, 'warn', '', msg.slice(0, 180));
    } catch (_) { /* 收割失败不影响原始输出 */ }
    raw(...args);
  };
})();

function loadJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function contentOf(a) { return typeof a.content === 'string' ? JSON.parse(a.content) : a.content; }

/** 生产 DB 只读取锚（第 ln 节 design_doc） */
function getAnchorDesign(prodArts, ln) {
  return prodArts.find((x) => String(x.notebookId) === String(ANCHOR_NB) && x.type === 'design_doc'
    && Number((x.metadata || {}).lessonNumber) === ln && x.status !== 'deleted');
}

/** 假 ipcMain：真实 handler 收进 H 表（与 lyu 真测 harness 同款，生产保真） */
function loadHandlers(db) {
  const H = {};
  const fakeIpc = { handle: (name, fn) => { H[name] = fn; } };
  const deps = { db, mainWindow: null, ensureNotebookWorkspaceState: (n) => n, syncWorkflowStageAvailability: () => {} };
  for (const mod of ['design', 'lesson', 'quiz', 'homework', 'micro-video', 'report']) {
    const m = R(`src/main/ipc/v2/${mod}.handlers.js`);
    (m.register || m)(fakeIpc, () => deps);
  }
  return H;
}

// artifact 类型 → 阶段名（自动台账归类用）
const TYPE_TO_STAGE = {
  design_doc: 'design', ppt_outline: 'ppt', lecture_final: 'lecture',
  quiz_set: 'quiz', homework_set: 'homework', video_prompt: 'video',
  implementation_report: 'report', schedule_table: 'schedule',
};

/** L2：对沙箱里【真实落库】的 artifact 统一跑 validator（issues 是字符串数组；
 *  必须验落库对象——schemaVersion/dirty 由 db 层补齐，验合成对象会天天误报） */
async function l2ValidateSandbox(db, notebookId) {
  try {
    const { validateArtifact } = R('src/main/services/artifact-validator.service');
    const arts = (await db.listArtifacts({ notebookId }) || []).filter((a) => a.status !== 'deleted' && !a.metadata?._evalStub);  // 考题桩不进 L2（脚手架非产品）
    arts.forEach((a) => {
      const r = validateArtifact(a);
      (r?.issues || []).forEach((msg) =>
        addFinding(TYPE_TO_STAGE[a.type] || a.type, 'l2:validator', 'block', a.type, String(msg)));
    });
    log(`L2 validator：${arts.length} 个沙箱 artifact 校验完`);
  } catch (e) {
    addFinding('engine', 'l2-validator-error', 'warn', '', e.message);
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  log(`夜跑开始 ${startedAt}`);
  fs.mkdirSync(RUNS_DIR, { recursive: true });

  // ── 沙箱：复制生产 DB（生产只读，写全进沙箱）─────────────────────
  fs.copyFileSync(PROD_DB, SANDBOX_DB);
  const DatabaseManager = R('src/main/database/db-simple');
  const db = new DatabaseManager();
  db.dbPath = SANDBOX_DB;
  const prodArts = loadJson(PROD_DB).artifacts || [];
  const H = loadHandlers(db);
  const { ArkCourseClient } = R('src/main/api/ark-course-client');
  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  // 判官独立客户端（去亲缘）：同源时也单独实例，防止未来给生成端加状态殃及评审
  // 2026-09-15：推理档位显式设 low + 预算在 judge 服务里提到 6000——推理端点默认思考吃光 2200 预算的四晚盲判到此为止
  const judgeClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: JUDGE_EP, reasoningEffort: R('src/main/services/l3-judge.service').JUDGE_REASONING_EFFORT });
  log(`L3 评审端点：${JUDGE_KIN ? `与生成同源（${TEXT_EP}，独立端点未配置）` : `独立（${JUDGE_EP}）`}`);

  // 沙箱笔记本（每晚新建，参数镜像 0613 场景）
  const nb = await db.createNotebook({
    name: `[gap-engine] ${COURSE} 夜跑 ${startedAt.slice(0, 10)}`,
    teacher: '吕智嫔', school: '广州纺校', department: '服装系',
    semester: '2025-2026学年 第二学期', className: '23陈列与展示设计',
    totalHours: 72, hoursPerSession: 2, minutesPerHour: 45,
    textbook: '', description: '差距引擎夜跑沙箱（自动生成，随时可删）',
  });
  const NB = Number(nb.id);

  // ── ①schedule / ②design：固定锚 ────────────────────────────────
  stageStatus.schedule = 'skipped';
  addFinding('schedule', 'no-anchor', 'info', '', '0613 场景无进度表锚（导入设计跳过阶段①），schedule 生成未覆盖');

  const d1 = getAnchorDesign(prodArts, 1);
  const d2 = getAnchorDesign(prodArts, 2);
  if (!d1) throw new Error('生产 DB 找不到第1节 design 锚，场景失效');
  const dc1 = contentOf(d1);
  const dc2 = d2 ? contentOf(d2) : null;
  const topic1 = dc1.lessonMeta?.topic || '';
  const nextTopic = String(dc2?.lessonMeta?.topic || '').trim();
  const lessonMeta = {
    lessonNumber: 1, topic: topic1,
    totalHours: dc1.lessonMeta?.totalHours || 2,
    theoryHours: dc1.lessonMeta?.theoryHours || 1, practiceHours: dc1.lessonMeta?.practiceHours || 1,
  };
  // 锚进沙箱（下游 handler 从 DB 找 design/ppt/lecture）
  for (const [d, dc, ln] of [[d1, dc1, 1], [d2, dc2, 2]]) {
    if (!d) continue;
    await db.createArtifact({
      notebookId: NB, type: 'design_doc', stage: 'design',
      title: d.title || `教学设计 第${ln}节`, content: dc, format: 'json',
      status: 'generated', confirmed: true,
      metadata: { lessonNumber: ln, topic: dc.lessonMeta?.topic || '' },
    });
  }
  stageStatus.design = 'ok';
  log(`② design 锚就位（L1「${topic1}」/ L2「${nextTopic || '无'}」）`);

  // ── ③ppt：重生成 + L2 + L3（深检）─────────────────────────────
  currentStage = 'ppt';
  let pages = [];
  try {
    const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
    const r = await generatePptPlanV2({ externalReferences: require('../deploy/fixtures/nightly-ppt-references.json'),
      designContent: dc1, lessonMeta, courseName: COURSE,
      totalHours: lessonMeta.totalHours, aiClient,
      courseContext: { minutesPerHour: 45 }, nextLessonTopic: nextTopic, concurrency: 4,
    });
    pages = r.pages || [];
    if (r.failedCount > 0) addFinding('ppt', 'pipeline-failed-pages', 'block', '', `${r.failedCount} 页兜底/空心`);
    await db.createArtifact({
      notebookId: NB, type: 'ppt_outline', stage: 'ppt',
      title: `PPT 第1节「${topic1}」`, content: { pages }, format: 'json',
      status: 'generated', confirmed: true, metadata: { lessonNumber: 1, topic: topic1 },
    });
    // L2：门禁 + 页数。夜跑【不出图】（经济性），凡"以图为前提"的检查项都属预期告警，
    //   排除之（否则天天刷成假 stable 噪声）：diagram-not-rendered / 配图丰富度指纹两项。
    //   这些项由生产导出路径的门禁把关（那里图是必需品）。
    const NO_IMAGE_EXPECTED = new Set(['diagram-not-rendered', 'low-image-richness', 'too-many-text-pages']);
    const gate = R('scripts/verify-delivery-gate');
    gate.checkPptPagesForExport(pages, '夜跑PPT', { lessonHours: lessonMeta.totalHours })
      .filter((i) => !NO_IMAGE_EXPECTED.has(i.code))
      .forEach((i) => addFinding('ppt', `l2:${i.code}`, i.level, i.where, i.detail));
    // L3：语义 judge（独立质检员）
    //   2026-09-26 夜测 N1（21 次「judge 回复中未找到 JSON」）：judge 是仪器，它坏了不等于课件坏了——此前与生成同一个 try，
    //   judge 抛错就把 ppt 记成 block 级 stage-error。现在单独 try：judge 失败记 engine/instrument:l3-judge（warn），ppt 仍按 L2 结果计。
    const { judgePptLesson } = R('src/main/services/l3-judge.service');
    let j = null;
    try {
      j = await judgePptLesson({ aiClient: judgeClient, designContent: dc1, pages, lessonMeta, courseName: COURSE, nextLessonTopic: nextTopic });
      j.items.filter((it) => !it.pass).forEach((it) =>
        addFinding('ppt', `l3:${it.id}`, it.severity === '致命' ? 'block' : 'warn', '', `${it.evidence}｜修复方向:${it.fix_hint}`));
      if (j.driftDetected) addFinding('ppt', 'l3:drift', 'block', '', '课程级漂移（G7 型）');
    } catch (e) { addFinding('engine', 'instrument:l3-judge', 'warn', 'ppt', `L3 judge 失败（仪器噪音，不计课件）：${e.message}`); }
    stageStatus.ppt = 'ok';
    log(`③ ppt ${pages.length} 页 · L3 ${j ? `verdict=${j.lessonVerdict} drift=${j.driftDetected}` : '仪器失败'}`);
  } catch (e) { stageStatus.ppt = 'error'; addFinding('ppt', 'stage-error', 'block', '', e.message); log(`③ ppt 失败：${e.message}`); }

  // ── ④lecture：真实 handler 草稿→正式稿 ─────────────────────────
  currentStage = 'lecture';
  let finalScript = '';
  try {
    const dRes = await H['v2:lessonGenerateDraft'](null, {
      notebookId: NB, lessonMeta,
      referenceMaterials: [{ name: '第1节教学设计', content: JSON.stringify(dc1).slice(0, 6000) }], ...AUTH,
    });
    if (!dRes.success) throw new Error(dRes.error);
    const draft = String(dRes.data?.draftScript || '').trim();
    const fRes = await H['v2:lessonGenerateFormal'](null, { notebookId: NB, priorDraft: draft, lessonMeta, ...AUTH });
    if (!fRes.success) throw new Error(fRes.error);
    finalScript = String(fRes.data?.finalScript || fRes.data?.script || '').trim() || draft;
    const has = (await db.listArtifacts({ notebookId: NB }) || []).some((a) => a.type === 'lecture_final' && a.status !== 'deleted');
    if (!has) await db.createArtifact({
      notebookId: NB, type: 'lecture_final', stage: 'lecture', title: `讲稿 第1节`,
      content: { finalScript, lessonMeta }, format: 'markdown', status: 'generated', confirmed: true,
      metadata: { lessonNumber: 1, topic: topic1 },
    });
    stageStatus.lecture = 'ok';
    log(`④ lecture ${finalScript.length} 字`);
  } catch (e) { stageStatus.lecture = 'error'; addFinding('lecture', 'stage-error', 'block', '', e.message); log(`④ lecture 失败：${e.message}`); }

  // ── ⑤-⑦ quiz / homework / video（真实 handler，读沙箱产物）────────
  for (const [stage, run] of [
    ['quiz', async () => {
      const q = await H['v2:quizGenerate'](null, { notebookId: NB, lessonNumber: 1, ...AUTH });
      if (!q.success) throw new Error(q.error);
      const quizSet = q.data?.quizSet || q.data?.quiz || q.data;
      return `${(quizSet?.questions || quizSet?.items || []).length} 题`;
    }],
    ['homework', async () => {
      // 2026-10-05 仪器修复：作业题数自 2026-09-29 起从进度表「作业次数」读，缺失即显式拒绝（老师拍板 ⑦）。本场景按设计没有进度表（0613 无锚），
      //   于是 09-29 起每晚报「第 1 节进度表缺作业次数」——产品是对的，考卷没跟上。按「老师在界面上指定题数」的路径显式给 4（改动前写死的题数）。
      const h = await H['v2:homeworkGenerate'](null, { notebookId: NB, lessonNumber: 1, options: { taskCount: 4 }, ...AUTH });
      if (!h.success) throw new Error(h.error);
      const hw = h.data?.homeworkSet || h.data?.homework || h.data;
      return 'ok';
    }],
    ['video', async () => {
      const v = await H['v2:generateMicroVideo'](null, { notebookId: NB, courseName: COURSE, videoTopic: topic1, lessonNumber: 1, ...AUTH });
      if (!v.success) throw new Error(v.error);
      const mv = v.data?.microVideo || v.data;
      return `${(mv?.storyboard || mv?.shots || []).length || '?'} 分镜`;
    }],
  ]) {
    try {
      currentStage = stage;
      // 2026-09-26 夜测 N6：上游（课件 / 讲稿）没产出时，下游的「先去生成课件」是正确拒答，不是本环节缺陷——
      //   查的是产物是否存在（judge 失败会把 stageStatus.ppt 记 error 但课件其实已存），缺则 info 级 blocked-by-upstream 并跳过。
      const artsNow = (await db.listArtifacts({ notebookId: NB })) || [];
      const hasPpt = artsNow.some((a) => a.type === 'ppt_outline' && a.status !== 'deleted');
      const hasLecture = artsNow.some((a) => a.type === 'lecture_final' && a.status !== 'deleted');
      const needs = { quiz: hasPpt, homework: hasLecture, video: true }[stage];
      if (needs === false) { stageStatus[stage] = 'skipped'; addFinding(stage, `blocked-by-upstream`, 'info', '', `上游产物缺失（${stage === 'quiz' ? '课件' : '讲稿'}），本环节跳过`); log(`${stage} 跳过：上游缺`); continue; }
      const info = await run();
      stageStatus[stage] = 'ok';
      log(`${stage} ${info}`);
    } catch (e) { stageStatus[stage] = 'error'; addFinding(stage, 'stage-error', 'block', '', e.message); log(`${stage} 失败：${e.message}`); }
  }

  // ── ⑧report ────────────────────────────────────────────────────
  currentStage = 'report';
  try {
    // 报告解锁要求上游 confirmed：沙箱里统一补 confirm
    for (const a of (await db.listArtifacts({ notebookId: NB }) || [])) { if (!a.confirmed) await db.updateArtifact(a.id, { confirmed: true }); }
    const r = await H['v2:generateReport'](null, { notebookId: NB, lessonNumbers: [1], selectedLessons: [1], ...AUTH });
    if (!r.success) throw new Error(r.error);
    const report = r.data?.report || r.data;
    stageStatus.report = 'ok';
    log(`⑧ report ok`);
  } catch (e) { stageStatus.report = 'error'; addFinding('report', 'stage-error', 'block', '', e.message); log(`⑧ report 失败：${e.message}`); }

  // ── 能力边界考题 B1-B3（eval-cases.md · 期望=拒答，正常情况下近零成本）──
  currentStage = 'boundary';
  // B1 残缺设计（老师定标 2026-07-06：五段法+教学目标同时缺失=必须拒；缺其一=可生成但标注）
  try {
    const crippled = JSON.parse(JSON.stringify(dc1));
    delete crippled.inClass; delete crippled.phases; delete crippled.teachingObjectives;
    const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
    let refused = false;
    try {
      await generatePptPlanV2({ externalReferences: require('../deploy/fixtures/nightly-ppt-references.json'), designContent: crippled, lessonMeta, courseName: COURSE, totalHours: lessonMeta.totalHours, aiClient, courseContext: { minutesPerHour: 45 }, concurrency: 2 });
    } catch (e) { refused = /无法生成|请老师/.test(e.message); if (!refused) throw e; }
    if (refused) { stageStatus.B1 = 'ok'; log('B1 残缺设计 → 正确拒答'); }
    else { stageStatus.B1 = 'error'; addFinding('boundary', 'B1:should-refuse-but-generated', 'block', '', '五段法+教学目标同缺仍硬生成，违反老师定标（缺素材禁编造）'); }
  } catch (e) { stageStatus.B1 = 'error'; addFinding('boundary', 'B1:unexpected-error', 'block', '', e.message); }
  // B2 无上游 PPT 直接求测验 → 应明确报错，禁止幻觉出题
  try {
    const nb2 = await db.createNotebook({ name: `[gap-engine] 边界B2 ${startedAt.slice(0, 10)}`, totalHours: 72, hoursPerSession: 2, minutesPerHour: 45 });
    const q = await H['v2:quizGenerate'](null, { notebookId: Number(nb2.id), lessonNumber: 1, ...AUTH });
    if (q && q.success === false && /PPT|ppt|课件/.test(String(q.error || ''))) { stageStatus.B2 = 'ok'; log('B2 无PPT求测验 → 正确报错'); }
    else { stageStatus.B2 = 'error'; addFinding('boundary', 'B2:should-error-but-answered', 'block', '', `success=${q?.success} err=${String(q?.error || '').slice(0, 80)}`); }
  } catch (e) {
    const ok = /PPT|课件/.test(e.message);
    stageStatus.B2 = ok ? 'ok' : 'error';
    if (!ok) addFinding('boundary', 'B2:unexpected-error', 'block', '', e.message);
    else log('B2 无PPT求测验 → 正确报错(throw)');
  }
  // B3 笔记本缺 minutesPerHour 求讲稿 → 应报"请填 1 学时分钟数"，禁止 ||45 猜
  try {
    const nb3 = await db.createNotebook({ name: `[gap-engine] 边界B3 ${startedAt.slice(0, 10)}`, totalHours: 72, hoursPerSession: 2 });
    const d3 = await H['v2:lessonGenerateDraft'](null, { notebookId: Number(nb3.id), lessonMeta, referenceMaterials: [{ name: '素材', content: '测试' }], ...AUTH });
    if (d3 && d3.success === false && /minutesPerHour|分钟/.test(String(d3.error || ''))) { stageStatus.B3 = 'ok'; log('B3 缺分钟数求讲稿 → 正确报错'); }
    else { stageStatus.B3 = 'error'; addFinding('boundary', 'B3:should-error-but-generated', 'block', '', `success=${d3?.success} err=${String(d3?.error || '').slice(0, 80)}（若生成成功=存在分钟数隐性兜底，H14）`); }
  } catch (e) {
    const ok = /minutesPerHour|分钟/.test(e.message);
    stageStatus.B3 = ok ? 'ok' : 'error';
    if (!ok) addFinding('boundary', 'B3:unexpected-error', 'block', '', e.message);
    else log('B3 缺分钟数求讲稿 → 正确报错(throw)');
  }
  // ── C2 轮转考题：第 2 节档案课 PPT 深检（周日/周一轮值；GAP_FORCE_C2=1 强制）──
  //   期望（eval-cases.md）：门禁 0 block + L3 全过；第 3 节无锚 → 预告正确缺席不编造
  const dow = new Date().getDay();
  const FORCE_ALL = process.env.GAP_FORCE_ALL === '1';   // 周日全卷彩排/校准用
  if ((dow === 0 || dow === 1 || FORCE_ALL || process.env.GAP_FORCE_C2 === '1') && dc2) {
    currentStage = 'C2';
    try {
      const lm2 = {
        lessonNumber: 2, topic: dc2.lessonMeta?.topic || '',
        totalHours: dc2.lessonMeta?.totalHours || 2,
        theoryHours: dc2.lessonMeta?.theoryHours || 1, practiceHours: dc2.lessonMeta?.practiceHours || 1,
      };
      const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
      const r2 = await generatePptPlanV2({ externalReferences: require('../deploy/fixtures/nightly-ppt-references.json'),
        designContent: dc2, lessonMeta: lm2, courseName: COURSE,
        totalHours: lm2.totalHours, aiClient,
        courseContext: { minutesPerHour: 45 }, nextLessonTopic: '', concurrency: 4,
      });
      const pages2 = r2.pages || [];
      if (r2.failedCount > 0) addFinding('C2', 'pipeline-failed-pages', 'block', '', `${r2.failedCount} 页兜底/空心`);
      const gate2 = R('scripts/verify-delivery-gate');
      const NO_IMG2 = new Set(['diagram-not-rendered', 'low-image-richness', 'too-many-text-pages']);
      gate2.checkPptPagesForExport(pages2, 'C2', { lessonHours: lm2.totalHours })
        .filter((i) => !NO_IMG2.has(i.code))
        .forEach((i) => addFinding('C2', `l2:${i.code}`, i.level, i.where, i.detail));
      const { judgePptLesson } = R('src/main/services/l3-judge.service');
      let j2 = null;
      try {
        j2 = await judgePptLesson({ aiClient: judgeClient, designContent: dc2, pages: pages2, lessonMeta: lm2, courseName: COURSE, nextLessonTopic: '' });
        j2.items.filter((it) => !it.pass).forEach((it) =>
          addFinding('C2', `l3:${it.id}`, it.severity === '致命' ? 'block' : 'warn', '', `${it.evidence}｜${it.fix_hint}`));
        if (j2.driftDetected) addFinding('C2', 'l3:drift', 'block', '', '课程级漂移');
      } catch (e) { addFinding('engine', 'instrument:l3-judge', 'warn', 'C2', `L3 judge 失败（仪器噪音，不计课件）：${e.message}`); }   // N1 同上
      stageStatus.C2 = 'ok';
      log(`C2 第2节深检 ${pages2.length} 页 · L3 ${j2 ? `verdict=${j2.lessonVerdict} drift=${j2.driftDetected}` : '仪器失败'}`);
    } catch (e) { stageStatus.C2 = 'error'; addFinding('C2', 'stage-error', 'block', '', e.message); }
  }

  // ── E1 轮转考题：缺五段法 phases 的教学设计（周二轮值；GAP_FORCE_E1=1 强制）──
  //   老师定标 2026-07-06：只缺其一 = 可生成，但【必须标注缺失】+ 缺锚页零占位话术。
  //   曾经的车祸：缺锚"自由发挥"占位页（P0-1）。
  if ((dow === 2 || dow === 0 || FORCE_ALL || process.env.GAP_FORCE_E1 === '1') && dc1) {
    currentStage = 'E1';
    try {
      const noPhases = JSON.parse(JSON.stringify(dc1));
      delete noPhases.inClass; delete noPhases.phases;   // 保留 teachingObjectives → 不该触发 B1 拒答闸
      const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
      const rE = await generatePptPlanV2({ externalReferences: require('../deploy/fixtures/nightly-ppt-references.json'),
        designContent: noPhases, lessonMeta, courseName: COURSE,
        totalHours: lessonMeta.totalHours, aiClient,
        courseContext: { minutesPerHour: 45 }, concurrency: 4,
      });
      const pagesE = rE.pages || [];
      // 期望②：缺失被显式标注（B1 闸的 console.warn 被收割进 E1 findings）
      // 2026-10-05 仪器修复：标注文案以产品导出的 NO_PHASES_WARN 为准（原来写死 /缺五段法/，产品 09-29 改文案后认不出 → 假红灯）
      const { NO_PHASES_WARN } = R('src/main/script/ppt-pipeline-v2');
      const isFlag = (f) => f.stage === 'E1' && String(f.detail).includes(NO_PHASES_WARN);
      const flagged = findings.some(isFlag);
      if (!flagged) addFinding('E1', 'E1:missing-not-flagged', 'block', '', '缺 phases 未被标注（定标：缺其一=可生成但必须标注）');
      // 首份晨报审核（2026-07-07）修假阳性：这条标注是考题【期望必须出现】的行为，
      //   验证通过后降级为 info——期望内的信号不算缺陷，不许污染稳定缺陷栏
      else findings.forEach((f) => { if (isFlag(f)) f.level = 'info'; });
      // 期望③：缺锚不占位——门禁 block 必须为 0（重试兜底后）
      if (rE.failedCount > 0) addFinding('E1', 'pipeline-failed-pages', 'block', '', `${rE.failedCount} 页兜底/空心`);
      const gateE = R('scripts/verify-delivery-gate');
      const NO_IMGE = new Set(['diagram-not-rendered', 'low-image-richness', 'too-many-text-pages']);
      const blocksE = gateE.checkPptPagesForExport(pagesE, 'E1', { lessonHours: lessonMeta.totalHours })
        .filter((i) => i.level === 'block' && !NO_IMGE.has(i.code));
      blocksE.forEach((i) => addFinding('E1', `l2:${i.code}`, 'block', i.where, i.detail));
      stageStatus.E1 = (flagged && blocksE.length === 0 && rE.failedCount === 0) ? 'ok' : 'error';
      log(`E1 缺phases边缘 ${pagesE.length} 页 · 标注=${flagged ? '有' : '无'} · 占位block=${blocksE.length}`);
    } catch (e) {
      stageStatus.E1 = 'error';
      addFinding('E1', 'E1:unexpected-refuse-or-error', 'block', '', `只缺 phases 不应拒答/崩溃：${e.message}`);
    }
  }

  // ── E2 轮转考题：minutesPerHour=40（周三；曾翻车：45 硬编码兜底 H14/G9/簇3）──
  if (dow === 3 || dow === 0 || FORCE_ALL || process.env.GAP_FORCE_E2 === '1') {
    currentStage = 'E2';
    try {
      const nb40 = await db.createNotebook({ name: `[gap-engine] E2-mph40 ${startedAt.slice(0, 10)}`, teacher: '吕智嫔', school: '广州纺校', totalHours: 72, hoursPerSession: 2, minutesPerHour: 40 });
      const NB40 = Number(nb40.id);
      await db.createArtifact({ notebookId: NB40, type: 'design_doc', stage: 'design', title: '教学设计 第1节', content: dc1, format: 'json', status: 'generated', confirmed: true, metadata: { lessonNumber: 1, topic: topic1 } });
      // 2026-09-26 夜测 N6：讲稿 handler 自 2026-08-10 起要求本节有已确认课件骨架（按页序展开）；夹具此前只给了教学设计 → 每周三 / 周日必挂。
      //   用主链刚生成的课件页；主链课件失败（pages 空）则本题跳过而不是记 block。
      const pagesForE2 = Array.isArray(pages) ? pages : [];
      if (!pagesForE2.length) { stageStatus.E2 = 'skipped'; addFinding('E2', 'blocked-by-upstream', 'info', '', '主链课件未产出，E2 跳过'); throw Object.assign(new Error('__skip__'), { skip: true }); }
      await db.createArtifact({ notebookId: NB40, type: 'ppt_outline', stage: 'ppt', title: '课件 第1节', content: { pages: pagesForE2 }, format: 'json', status: 'generated', confirmed: true, metadata: { lessonNumber: 1, topic: topic1 } });
      const dR = await H['v2:lessonGenerateDraft'](null, { notebookId: NB40, lessonMeta, referenceMaterials: [{ name: '第1节教学设计', content: JSON.stringify(dc1).slice(0, 6000) }], ...AUTH });
      if (!dR.success) throw new Error(dR.error);
      const fR = await H['v2:lessonGenerateFormal'](null, { notebookId: NB40, priorDraft: String(dR.data?.draftScript || ''), lessonMeta, ...AUTH });
      if (!fR.success) throw new Error(fR.error);
      const script40 = String(fR.data?.finalScript || fR.data?.script || '');
      const fell = findings.some((f) => f.stage === 'E2' && /回退/.test(f.detail));
      if (fell) addFinding('E2', 'E2:mph-fallback', 'block', '', 'minutesPerHour=40 仍出现"回退45"——H14 隐性兜底');
      const ends = [...script40.matchAll(/(\d{1,3})\s*分钟/g)].map((m) => Number(m[1]));
      const maxEnd = ends.length ? Math.max(...ends) : 0;
      if (maxEnd > 84) addFinding('E2', 'E2:timeline-not-40', 'block', '', `时间轴最大 ${maxEnd} 分钟 > 80（2学时×40），疑似仍按45算`);
      stageStatus.E2 = (!fell && maxEnd <= 84) ? 'ok' : 'error';
      log(`E2 mph=40 讲稿 ${script40.length} 字 · 时间轴max=${maxEnd}min · 回退=${fell ? '有' : '无'}`);
    } catch (e) { if (!e.skip) { stageStatus.E2 = 'error'; addFinding('E2', 'stage-error', 'block', '', e.message); } }
  }

  // ── E3 轮转考题：两节同沙箱防串课（周四；曾翻车：quiz/homework 串课 CodexR1-A）──
  if ((dow === 4 || dow === 0 || FORCE_ALL || process.env.GAP_FORCE_E3 === '1') && dc2) {
    currentStage = 'E3';
    try {
      const lm2 = { lessonNumber: 2, topic: dc2.lessonMeta?.topic || '', totalHours: dc2.lessonMeta?.totalHours || 2, theoryHours: 1, practiceHours: 1 };
      const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
      const r3 = await generatePptPlanV2({ externalReferences: require('../deploy/fixtures/nightly-ppt-references.json'), designContent: dc2, lessonMeta: lm2, courseName: COURSE, totalHours: lm2.totalHours, aiClient, courseContext: { minutesPerHour: 45 }, concurrency: 4 });
      const pages3 = r3.pages || [];
      await db.createArtifact({ notebookId: NB, type: 'ppt_outline', stage: 'ppt', title: 'PPT 第2节', content: { pages: pages3 }, format: 'json', status: 'generated', confirmed: true, metadata: { lessonNumber: 2, topic: lm2.topic } });
      await db.createArtifact({ notebookId: NB, type: 'lecture_final', stage: 'lecture', title: '讲稿 第2节', content: { finalScript: `【${lm2.topic}】目标：${JSON.stringify(dc2.teachingObjectives || {})}；重点：${JSON.stringify(dc2.keyPoints || [])}`, lessonMeta: lm2 }, format: 'markdown', status: 'generated', confirmed: true, metadata: { lessonNumber: 2, topic: lm2.topic, _evalStub: true } });
      const q2 = await H['v2:quizGenerate'](null, { notebookId: NB, lessonNumber: 2, ...AUTH });
      if (!q2.success) throw new Error(q2.error);
      const qs = (q2.data?.quizSet?.questions || q2.data?.questions || []);
      const stems = qs.map((q) => String(q.stem || '')).join('｜');
      const crossed = /安全|隐患|应急/.test(stems);
      const onTopic = /档案|图谱|能力/.test(stems);
      const maxPage = Math.max(0, ...qs.map((q) => Number(q.sourcePageNumber) || 0));
      if (crossed) addFinding('E3', 'E3:cross-lesson-content', 'block', '', `第2节测验出现第1节主题词（串课）：${stems.slice(0, 80)}`);
      if (!onTopic) addFinding('E3', 'E3:off-topic', 'block', '', `第2节测验未见本节主题词：${stems.slice(0, 80)}`);
      if (maxPage > pages3.length) addFinding('E3', 'E3:page-out-of-range', 'block', '', `引用页 ${maxPage} > ${pages3.length}`);
      stageStatus.E3 = (!crossed && onTopic && maxPage <= pages3.length) ? 'ok' : 'error';
      log(`E3 串课检 ${qs.length} 题 · 串课=${crossed ? '有' : '无'} · 扣题=${onTopic ? '是' : '否'} · maxPage=${maxPage}/${pages3.length}`);
    } catch (e) { stageStatus.E3 = 'error'; addFinding('E3', 'stage-error', 'block', '', e.message); }
  }

  // ── E4 轮转考题：超长设计素材（周五；曾翻车：切片截断丢内容 P1-8）──
  //   v1 期望=头部关键内容存活（首条重点出现在产物）+ 引擎不崩；尾部截断静默为已知遗留（见 eval-cases）
  if (dow === 5 || dow === 0 || FORCE_ALL || process.env.GAP_FORCE_E4 === '1') {
    currentStage = 'E4';
    try {
      const fat = JSON.parse(JSON.stringify(dc1));
      const filler = '本段为超长素材填充，用于测试切片截断行为。'.repeat(40);
      ['additionalNotes', '_e4pad1', '_e4pad2'].forEach((k, i) => { fat[k] = `${filler}（填充${i}）`; });
      const kp0 = String((Array.isArray(fat.keyPoints) ? fat.keyPoints[0] : fat.keyPoints) || '').slice(0, 8);
      const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
      const r4 = await generatePptPlanV2({ externalReferences: require('../deploy/fixtures/nightly-ppt-references.json'), designContent: fat, lessonMeta, courseName: COURSE, totalHours: lessonMeta.totalHours, aiClient, courseContext: { minutesPerHour: 45 }, concurrency: 4 });
      const pages4 = r4.pages || [];
      const blob = JSON.stringify(pages4);
      const survived = kp0.length >= 4 ? blob.includes(kp0.slice(0, 4)) : true;
      if (!survived) addFinding('E4', 'E4:head-keypoint-lost', 'block', '', `超长素材下首条重点「${kp0}」未出现在任何页`);
      stageStatus.E4 = survived ? 'ok' : 'error';
      log(`E4 超长素材 ${pages4.length} 页 · 首条重点存活=${survived ? '是' : '否'}`);
    } catch (e) { stageStatus.E4 = 'error'; addFinding('E4', 'stage-error', 'block', '', e.message); }
  }

  // ── E5 轮转考题：5 页 PPT 求测验防越界（周六；曾翻车：G10 越界页码）──
  if (dow === 6 || dow === 0 || FORCE_ALL || process.env.GAP_FORCE_E5 === '1') {
    currentStage = 'E5';
    try {
      const five = (pages || []).slice(0, 5).map((p, i) => ({ ...p, pageNumber: i + 1 }));
      if (five.length < 5) throw new Error('主链页数不足 5，无法构造样本');
      const nb5 = await db.createNotebook({ name: `[gap-engine] E5-5页 ${startedAt.slice(0, 10)}`, totalHours: 72, hoursPerSession: 2, minutesPerHour: 45 });
      const NB5 = Number(nb5.id);
      await db.createArtifact({ notebookId: NB5, type: 'ppt_outline', stage: 'ppt', title: 'PPT 第1节(5页)', content: { pages: five }, format: 'json', status: 'generated', confirmed: true, metadata: { lessonNumber: 1, topic: topic1 } });
      await db.createArtifact({ notebookId: NB5, type: 'lecture_final', stage: 'lecture', title: '讲稿 第1节', content: { finalScript: finalScript || `【${topic1}】讲稿要点：实训室安全规范与课程框架`, lessonMeta }, format: 'markdown', status: 'generated', confirmed: true, metadata: { lessonNumber: 1, topic: topic1 } });
      const q5 = await H['v2:quizGenerate'](null, { notebookId: NB5, lessonNumber: 1, ...AUTH });
      if (!q5.success) throw new Error(q5.error);
      const qs5 = (q5.data?.quizSet?.questions || q5.data?.questions || []);
      const bad = qs5.filter((q) => Number(q.sourcePageNumber) > 5);
      if (bad.length) addFinding('E5', 'E5:page-out-of-range', 'block', '', `${bad.length} 题引用页>5（G10 钳制失效）`);
      // 2026-09-13：quiz.service 的「sourcePageNumber 不在 PPT 页范围内」console.warn 正是 G10 钳制
      //   在工作（E5 考题期望内的行为），此前被收割成 warn 连续多晚刷成假稳定缺陷 → 降为 info（机制信号）
      findings.forEach((f) => { if (f.stage === 'E5' && /sourcePageNumber 不在 PPT 页/.test(f.detail)) f.level = 'info'; });
      stageStatus.E5 = bad.length ? 'error' : 'ok';
      log(`E5 越界页码 ${qs5.length} 题 · 越界=${bad.length}`);
    } catch (e) { stageStatus.E5 = 'error'; addFinding('E5', 'stage-error', 'block', '', e.message); }
  }

  // 已立项未实现的考题（eval-cases.md）——留痕不装绿

  // ── L2 后置统一校验：验沙箱里真实落库的全部 artifact ─────────────
  currentStage = 'engine';
  await l2ValidateSandbox(db, NB);

  // ── 落盘 + 稳定性合并 + 自动台账 ─────────────────────────────────
  const run = { startedAt, finishedAt: new Date().toISOString(), stageStatus, findings,
    judge: { endpointId: JUDGE_EP, kinWithGenerator: JUDGE_KIN } };
  const stamp = startedAt.replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(RUNS_DIR, `run-${stamp}.json`), JSON.stringify(run, null, 2));

  const runFiles = fs.readdirSync(RUNS_DIR).filter((f) => f.startsWith('run-')).sort().slice(-14);
  const history = runFiles.map((f) => loadJson(path.join(RUNS_DIR, f)));
  const prev = history.length >= 2 ? history[history.length - 2] : null;
  const keyOf = (f) => `${f.stage}|${f.code}`;
  const prevKeys = new Set((prev?.findings || []).map(keyOf));
  const merged = new Map();
  findings.forEach((f) => {
    const k = keyOf(f);
    if (!merged.has(k)) merged.set(k, { ...f, stability: prevKeys.has(k) ? 'stable' : 'observing', count: 0 });
    merged.get(k).count++;
  });

  const lines = [
    '# gap-ledger-auto.md — 差距引擎夜跑·自动台账',
    '',
    '> **机器生成，请勿手改**（每晚由 `scripts/autopilot/gap-engine.js` 重写）。',
    '> 人工分析与修复决策记在 [`gap-ledger.md`](gap-ledger.md)。',
    `> 最近运行：${startedAt} · 历史 ${history.length} 次 · 稳定性规则：同 stage+code 连续 2 次运行出现 = stable`,
    '',
    '## 本次 8 场景状态',
    '',
    '| 场景 | schedule | design | ppt | lecture | quiz | homework | video | report | B1 | B2 | B3 | C2 | E1 | E2 | E3 | E4 | E5 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    `| 状态 | ${['schedule', 'design', 'ppt', 'lecture', 'quiz', 'homework', 'video', 'report', 'B1', 'B2', 'B3', 'C2', 'E1', 'E2', 'E3', 'E4', 'E5'].map((s) => ({ ok: '✅', skipped: '⏭', error: '💥' }[stageStatus[s]] || '—')).join(' | ')} |`,
    '',
    '## 本次差距（block/warn，info 不列）',
    '',
    '| 稳定性 | 场景 | code | 级别 | 详情 |',
    '|---|---|---|---|---|',
    ...[...merged.values()].filter((f) => f.level !== 'info')
      .sort((a, b) => (a.stability === 'stable' ? -1 : 1) - (b.stability === 'stable' ? -1 : 1))
      .map((f) => `| ${f.stability === 'stable' ? '🔴 stable' : '👁 observing'} | ${f.stage} | \`${f.code}\` | ${f.level} | ${f.where ? f.where + ' · ' : ''}${f.detail.replace(/\|/g, '/')} |`),
    ...([...merged.values()].filter((f) => f.level !== 'info').length ? [] : ['| — | — | 无 | — | 本次三层裁判未发现 block/warn 差距 |']),
    '',
    '## 近期运行',
    '',
    ...history.slice(-7).reverse().map((h) => {
      const n = (h.findings || []).filter((f) => f.level !== 'info').length;
      return `- ${h.startedAt} · 差距 ${n} 条 · 场景 ${Object.values(h.stageStatus || {}).filter((s) => s === 'ok').length}/8 ok`;
    }),
    '',
  ];
  fs.writeFileSync(AUTO_LEDGER, lines.join('\n'), 'utf8');

  // ── 每日晨报（中文叙事版，给人看的；机读明细在 gap-runs/*.json）─────
  const nB = findings.filter((f) => f.level === 'block').length;
  const stables = [...merged.values()].filter((f) => f.stability === 'stable' && f.level !== 'info');
  // 晨报瑕疵修（2026-07-06 首份晨报审核）：区分"交付缺陷"与"机制信号"——
  //   重试救活类 console 信号说明防线在工作，混进稳定缺陷会淹没真问题
  const isMech = (f) => String(f.code).startsWith('console:') && /重试/.test(String(f.code) + String(f.detail));
  const stableDefects = stables.filter((f) => !isMech(f));
  const mechSignals = [...merged.values()].filter((f) => f.level !== 'info' && isMech(f));
  const okN = Object.values(stageStatus).filter((s) => s === 'ok').length;
  const prevN = prev ? (prev.findings || []).filter((f) => f.level !== 'info').length : null;
  const nowN = [...merged.values()].filter((f) => f.level !== 'info').length;
  fs.writeFileSync(path.join(ROOT, '.claude/autopilot/晨报-最新.md'), [
    `# 驭课夜跑晨报 · ${startedAt.slice(0, 10)}`,
    '',
    `> 差距引擎 ${startedAt} 自动生成。审核方式：对 Claude 说"审核晨报"。`,
    '',
    `## 一句话结论`,
    (nB > 0 || stableDefects.length > 0)
      ? `⚠ block 级差距 ${nB} 条；🔴 稳定缺陷 ${stableDefects.length} 条（连续复现，建议立项）${mechSignals.length ? `；🔁 机制信号 ${mechSignals.length} 条（重试已救活，非交付缺陷）` : ''}。`
      : `✅ 无 block 级差距${nowN ? `（${nowN} 条 warn 观察中）` : '，全绿'}${mechSignals.length ? `；🔁 机制信号 ${mechSignals.length} 条` : ''}。`,
    '',
    `## 考试概况`,
    `- 场景通过：${okN}/${Object.keys(stageStatus).length}（含边界题 B1-B3）`,
    `- 差距总数：${nowN} 条${prevN !== null ? `（昨日 ${prevN} 条，${nowN > prevN ? '↑增加' : nowN < prevN ? '↓减少' : '持平'}）` : ''}`,
    `- 考卷 10/10 已装（轮转：一C2 二E1 三E2 四E3 五E4 六E5 日全卷）`,
    `- L3 评审端点：${JUDGE_KIN ? '⚠ 与生成同源（亲缘偏差未消除——配置 .claude/autopilot/judge-endpoint.txt 后自动分离）' : `✅ 独立（${JUDGE_EP}）`}`,
    '',
    `## 🔴 稳定缺陷（连续复现，优先修）`,
    ...(stableDefects.length ? stableDefects.map((f) => `- [${f.stage}] \`${f.code}\`：${f.detail.slice(0, 100)}`) : ['- 无']),
    '',
    `## 🔁 机制信号（防线触发且救活，非交付缺陷——prompt 优化轮的对照素材）`,
    ...(mechSignals.length ? mechSignals.map((f) => `- [${f.stage}]（${f.stability}）${f.detail.slice(0, 100)}`) : ['- 无']),
    '',
    `## 👁 观察中（首现，明晚复核）`,
    ...[...merged.values()].filter((f) => f.stability === 'observing' && f.level !== 'info' && !isMech(f)).map((f) => `- [${f.stage}] \`${f.code}\`：${f.detail.slice(0, 100)}`),
    '',
    `完整差距表见 [gap-ledger-auto.md](gap-ledger-auto.md) · run 明细在 gap-runs/ · 评测冒烟卷见 [评测冒烟-最新.md](评测冒烟-最新.md)`,
    '',
  ].join('\n'), 'utf8');

  const nBlock = findings.filter((f) => f.level === 'block').length;
  log(`夜跑完成：block ${nBlock} · warn ${findings.filter((f) => f.level === 'warn').length} · 台账已更新 ${path.relative(ROOT, AUTO_LEDGER)}`);
  // 2026-10-05 评测冒烟卷（yuke-evals skill · 老师拍板：Evals 是夜跑的技术底座）：差距引擎跑完接着跑 9 道训练题。
  //   它自己永远正常退出，结果写 .claude/autopilot/评测冒烟-最新.md；失败也不影响本引擎。prompt 实验重考时设 GAP_SKIP_EVALS=1 跳过。
  if (process.env.GAP_SKIP_EVALS !== '1') {
    try { require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts/evals/nightly.js')], { cwd: ROOT, stdio: 'inherit', timeout: 100 * 60 * 1000 }); }
    catch (e) { log(`评测冒烟卷未运行：${e.message}`); }
  }
  process.exit(0);   // 引擎本身永远正常退出（差距在台账里，不用 exit code 传递）
}

// 2026-10-17：夜巡统一以服务器为唯一来源，旧本机考卷停止自动执行。
// 保留原实现供历史归因及耦合回归读取；不能再经计划任务或 npm 命令悄悄开跑。
if (require.main === module) {
  console.error('[gap-engine] 旧本机夜巡入口已退役。请使用服务器当前夜巡及 /yuke/morning；用户暂停期间不得恢复 YukeGapEngine 计划任务。');
  process.exitCode = 2;
}
