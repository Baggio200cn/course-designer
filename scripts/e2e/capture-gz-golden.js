#!/usr/bin/env node
'use strict';
/**
 * capture-gz-golden.js — 广纺织金样捕获器（2026-09-30 课程会话重构 C0：先冻结，后改代码）
 *
 * 目的：学校规范包（C1 起）把「五段法 / 版式默认 / 导出主题 / 信息图版式」的判定从 teaching-mode 的正则
 *   迁到包数据。迁移前把广纺织（及 FDE 对照）全链路**发给模型的每一个请求**与**落库产物**冻结成金样，
 *   verify-norm-golden 每次重捕获逐字比对——广纺织回归红线从"口头承诺"变成门禁。
 *
 * 怎么捕获（不花钱、不联网、可重复）：
 *   · 真 boot（src/server/boot.install，pglite 内存库，临时数据根）+ 真 handler：进度表 → 设计（第 1、2 节）→ 设计导入 → 课件整节单
 *     （大纲 + 单页）→ 讲稿整节单（草稿 → 正式稿 → 讲稿审核 → 保存 → 确认）→ 测验 / 作业整节单 → 微课 → 报告；
 *     另走服务层：L3 判官、normalizeDesign、信息图 spec（buildEnhancedPrompt）、batch-review reviewStage、
 *     导出主题 resolveExportStyle、课件默认版式 defaultPptStyleMode、参考闸门结论。
 *   · 假 AI = 替换 global.fetch（全部 AI 调用的咽喉 request-utils → fetch）：记录线上真实请求体
 *     {model, system（含平台基线）, user, temperature, max_tokens, response_format, reasoning_effort}，按请求内容确定性地回 JSON。
 *   · 冻结时间（Date 单调假钟，起点 2026-09-30T02:00:00Z，每次取值 +1ms）与随机数（Math.random 种子 PRNG）；
 *     检索只走关键词（YUKE_VECTOR_RETRIEVAL=0，嵌入请求一律记为违规并拒绝）。
 *   · 所有字符串 CRLF → LF（本机 autocrlf=true，工作区 prompt 是 CRLF，服务器是 LF；换行不是语义）。
 *   · 同一链内的调用按内容哈希排序（课件单页并发，顺序不作比较）；产物去掉 id / 时间戳等易变字段后比较。
 *
 * 用例（fixtures/norm-golden/ 下每例一个目录）：
 *   gz-full      school=广州市纺织服装职业学校 · 服装产品传播 · 40 分钟/学时
 *   gz-alias     school=广州纺校（存量别名）· 品牌视觉营销 · 40 分钟/学时
 *   gz-noschool  school 为空 · 服装陈列与展示设计（只靠 course-profile 识别）· 40 分钟/学时
 *   fde          school=中国移动人工智能研究室 · FDE 培训课 · 60 分钟/学时（非五段对照，参考模式带三类已确认参考）
 *
 * 用法：
 *   node scripts/e2e/capture-gz-golden.js --write           重写金样（只在老师批准 prompt 变更后做，并在 DECISIONS 记录）
 *   node scripts/e2e/capture-gz-golden.js --out <dir>       捕获到指定目录（verify-norm-golden 用）
 *   环境变量 YUKE_GOLDEN_MUTATE=<prompts 下文件名>：读取该 prompt 时在正中插入 1 个字节（门禁变异自证用）
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../..');
const FIXTURE_DIR = path.join(ROOT, 'scripts/e2e/fixtures/norm-golden');
const GOLDEN_VERSION = 1;

// ── 用例 ──────────────────────────────────────────────────────────────────
const CASES = [
  { id: 'gz-full', school: '广州市纺织服装职业学校', name: '服装产品传播', minutesPerHour: 40, topics: ['服装产品传播起源', '服装产品传播渠道'] },
  { id: 'gz-alias', school: '广州纺校', name: '品牌视觉营销', minutesPerHour: 40, topics: ['品牌视觉识别', '橱窗视觉营销'] },
  { id: 'gz-noschool', school: '', name: '服装陈列与展示设计', minutesPerHour: 40, topics: ['陈列的基本原则', '橱窗展示设计'] },
  { id: 'fde', school: '中国移动人工智能研究室', name: '中国移动 AI 研究室 FDE 培训课', minutesPerHour: 60, topics: ['需求澄清与方案设计', '部署托管智能体'], refs: true },
];

// 金样之外的对照用例（C2 · 2026-09-30）：不进金样、不写 fixtures，只给 verify-norm-pack-store 用 `--cases bound --out <dir>` 捕获。
//   gz-bound-fde：广纺织学校 + 广纺织课程名，但老师**显式选了** cmri-fde（flexible）包——全部链必须走 flexible（与 fde 例同一组 prompt 变体），
//     且 prompt 带 cmri-fde 的追加规范。任何一个消费点把 normPack 快照丢了，就会按校名落回五段法，这里立刻看得出来。
const EXTRA_CASES = [
  { id: 'gz-bound-fde', school: '广州市纺织服装职业学校', name: '服装产品传播', minutesPerHour: 40, topics: ['服装产品传播起源', '服装产品传播渠道'], refs: true, normPackId: 'cmri-fde', materialOf: 'gz-full' },
];

// 老师偏好对照用例（D1 · 2026-09-30）：不进金样，只给 verify-teacher-prefs 用 `--cases prefs --out <dir>` 捕获。
//   gz-prefs = gz-full 原样（同租户名、同素材、同课程字段），只多带 notebook.teacherPrefs——
//   六条注入链的 userPrompt 去掉偏好块后必须与金样 gz-full 逐字相等；其余链（进度表 / 导入 / 判官 / 报告）逐字相等。
const PREFS_AT = '2026-09-30T01:00:00.000Z';
const pref = (id, text, stages, lessonScope, status) => ({ id, text, stages, lessonScope, status, hits: 1, createdAt: PREFS_AT, updatedAt: PREFS_AT,
  source: { kind: 'manual', lessonNumber: null, stage: null, artifactId: null, reasons: [], at: PREFS_AT } });
const PREFS_CASES = [
  { ...CASES[0], id: 'gz-prefs', tenantAs: 'gz-full', materialOf: 'gz-full', teacherPrefs: { v: 1, items: [
    pref('tp_all', '案例要具体到真实的品牌、人物或场景，不要用泛泛而谈的例子', ['*'], null, 'active'),
    pref('tp_ppt', '每页要点不超过三条', ['ppt'], null, 'active'),
    pref('tp_l2', '第二节多安排一次课堂小测', ['*'], [2], 'active'),
    pref('tp_quiz', '测验题干不要出现否定句', ['quiz'], null, 'active'),
    pref('tp_retired', '这条已停用的偏好不应出现在任何提示词里', ['*'], null, 'retired'),
    pref('tp_proposed', '这条还在提议中的偏好不应出现在任何提示词里', ['*'], null, 'proposed'),
  ] } },
];
// 只有停用 / 提议条目（没有生效的）→ 注入块为空，全部请求必须与金样 gz-full 逐字相等（「为空不输出」）
const PREFS_EMPTY_CASES = [
  { ...CASES[0], id: 'gz-prefs-empty', tenantAs: 'gz-full', materialOf: 'gz-full', teacherPrefs: { v: 1, items: PREFS_CASES[0].teacherPrefs.items.filter((x) => x.status !== 'active') } },
];
// 一句话引导对照用例（D2 · 2026-09-30）：不进金样，只给 verify-teacher-prefs 用 `--cases steer --out <dir>` 捕获。
//   gz-steer = gz-full 原样（金样 20 条链不带偏好、必须与金样逐字相等），全链跑完后逐环节模拟「第 1 节该件 steer 一句话」：
//   偏好由课程会话同一个函数 course-flow.handlers.steerPrefInput 构造（按节 lessonScope=[1]、stages=[该环节]、生效）→ 写进课程 →
//   重跑第 1 节该环节（steer-<环节>-L1）与第 2 节该环节（steer-<环节>-L2）；最后把课件那条「升为全课」再跑第 2 节课件（steer-ppt-L2-course）。
const STEER_SAY = {
  design: '实操环节全部改成客户现场的真实任务',
  ppt: '每页加一个客户现场的真实场景',
  lecture: '讲稿多用第二人称和学生对话',
  quiz: '题目全部改成情境题',
  homework: '作业要交一份现场检测照片',
  video: '微课开头先放一个故障现象',
};
const STEER_CASES = [
  { ...CASES[0], id: 'gz-steer', tenantAs: 'gz-full', materialOf: 'gz-full', steer: true },
];

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const lf = (s) => String(s).replace(/\r\n/g, '\n');

// ── 规范化：CRLF → LF；产物去易变字段 ─────────────────────────────────────
// 易变字段：库 id（Date.now + 随机抖动）/ 时间戳 / 耗时。id 类只在值是数字（或纯数字串）时去掉——'J-P1'、'q1' 这类语义 id 保留。
const ID_KEY_RE = /^(id|_id|jobId|runId|flowId|artifactId|designId|lessonId|quizId|homeworkId|notebookId|pptId|savedLessonId|targetArtifactId|sourceArtifactId|parentId|versionOf)$/;
const TIME_KEY_RE = /^(createdAt|updatedAt|confirmedAt|generatedAt|savedAt|reviewedAt|finishedAt|startedAt|judgedAt|auditedAt|at|since|ts|timestamp|elapsedMs|ms|durationMs|tookMs)$/;
const ISO_RE = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g;
const CANON_PATHS = [];   // 临时数据根等本机路径 → 占位（runCapture 填）
function canonString(s) {
  let out = lf(s).replace(ISO_RE, '<ts>');
  for (const [p, tag] of CANON_PATHS) if (p) out = out.split(p).join(tag);
  // 本机路径占位后，路径分隔符统一成 /（Windows 捕获的金样在 Linux 上重捕获也逐字相等）
  if (/<(DATA|ROOT|TMP)>/.test(out)) out = out.replace(/\\/g, '/');
  return out;
}
function canon(v, depth = 0) {
  if (depth > 40) return '<deep>';
  if (typeof v === 'string') return canonString(v);
  if (Array.isArray(v)) return v.map((x) => canon(x, depth + 1));
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      const x = v[k];
      if (TIME_KEY_RE.test(k)) continue;
      if (ID_KEY_RE.test(k) && (typeof x === 'number' || x === null || /^\d+$/.test(String(x)))) continue;
      if (typeof x === 'function' || x === undefined) continue;
      out[k] = canon(x, depth + 1);
    }
    return out;
  }
  return v;
}

// ── 确定性：假钟 + 种子随机 ───────────────────────────────────────────────
function installDeterminism() {
  process.env.TZ = 'Asia/Shanghai';   // 本地时间格式化与服务器时区无关
  const RealDate = Date;
  const BASE = RealDate.UTC(2026, 8, 30, 2, 0, 0);
  let tick = 0;
  class FakeDate extends RealDate {
    // Wall-clock metadata must not depend on asynchronous polling frequency.
    // Date.now remains monotonic for job deadlines and synthetic identifiers.
    constructor(...a) { if (a.length === 0) super(BASE); else super(...a); }
    static now() { tick += 1; return BASE + tick; }
  }
  FakeDate.UTC = RealDate.UTC; FakeDate.parse = RealDate.parse;
  global.Date = FakeDate;
  let s = 0x9e3779b9 >>> 0;
  Math.random = () => {   // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── 变异自证：读取指定 prompt 时在正中插入 1 个字节 ─────────────────────────
function installPromptMutation(fileName) {
  if (!fileName) return;
  const target = path.join(ROOT, 'prompts', fileName).toLowerCase();
  const orig = fs.readFileSync;
  fs.readFileSync = function patched(p, ...rest) {
    const out = orig.call(fs, p, ...rest);
    try {
      if (typeof p === 'string' && path.resolve(p).toLowerCase() === target) {
        const str = Buffer.isBuffer(out) ? out.toString('utf8') : String(out);
        const mid = Math.floor(str.length / 2);
        const mutated = str.slice(0, mid) + 'X' + str.slice(mid);
        return Buffer.isBuffer(out) ? Buffer.from(mutated, 'utf8') : mutated;
      }
    } catch (_) { /* 变异失败 = 不变异 */ }
    return out;
  };
}

// ── 假 AI：替换 fetch，按请求内容确定性作答 ────────────────────────────────
const REC = { chain: null, calls: [], violations: [] };
function recordCall(url, body) {
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const text = (m) => (typeof (m && m.content) === 'string' ? m.content : JSON.stringify(m && m.content));
  const call = {
    endpoint: String(url).replace(/^https?:\/\/[^/]+/, ''),
    model: body.model,
    system: canonString(text(msgs.find((m) => m.role === 'system')) || ''),
    user: canonString(msgs.filter((m) => m.role === 'user').map(text).join('\n\n---\n\n')),
    temperature: body.temperature,
    max_tokens: body.max_tokens,
    response_format: body.response_format || null,
    reasoning_effort: body.reasoning_effort || null,
    extraKeys: Object.keys(body).filter((k) => !['model', 'messages', 'temperature', 'max_tokens', 'response_format', 'reasoning_effort'].includes(k)).sort(),
  };
  REC.calls.push({ chain: REC.chain, call });
  return call;
}

function installFakeFetch(responder) {
  global.fetch = async (url, init = {}) => {
    const u = String(url);
    let body = {};
    try { body = JSON.parse(init.body || '{}'); } catch (_) { body = {}; }
    // v4.11: schedule now requests Seedream after saving its text. Keep this text/education
    // golden on the explicit image-failure branch; successful media/export is verified separately.
    if (/\/images\/generations$/.test(u) && String(REC.chain).endsWith('/schedule')) {
      return { ok: false, status: 503, json: async () => ({}), text: async () => 'golden: schedule image unavailable' };
    }
    if (/\/embeddings/.test(u)) {
      REC.violations.push({ chain: REC.chain, kind: 'embedding', url: u });
      return { ok: false, status: 400, json: async () => ({ error: { message: 'golden: embeddings disabled' } }), text: async () => 'golden: embeddings disabled' };
    }
    if (!/\/chat\/completions/.test(u)) {
      REC.violations.push({ chain: REC.chain, kind: 'other-fetch', url: u });
      return { ok: false, status: 404, json: async () => ({}), text: async () => 'golden: blocked' };
    }
    const call = recordCall(u, body);
    const content = String(responder(call));
    const payload = { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }], usage: { prompt_tokens: Math.ceil((call.system.length + call.user.length) / 2), completion_tokens: Math.ceil(content.length / 2), total_tokens: 0 } };
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
}


// ════════════════════════════════════════════════════════════════════════
// 运行器（真 boot + 真 handler）
// ════════════════════════════════════════════════════════════════════════
async function runCapture({ responder, log = () => {}, cases = CASES } = {}) {
  // 环境无关：清掉全部 YUKE_* 开关（来源契约 / 平台基线 / 路由 / 视觉世界 / 并行草稿等都会改 prompt），只留本捕获器显式设的
  for (const k of Object.keys(process.env)) if (/^YUKE_/.test(k) && k !== 'YUKE_GOLDEN_MUTATE' && k !== 'YUKE_GOLDEN_DEBUG' && k !== 'YUKE_GOLDEN_VERBOSE') delete process.env[k];
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-golden-'));
  process.env.YUKE_DATA_ROOT = DATA;
  for (const [p, tag] of [[DATA, '<DATA>'], [ROOT, '<ROOT>'], [os.tmpdir(), '<TMP>']]) {
    CANON_PATHS.push([p, tag], [p.replace(/\\/g, '/'), tag], [p.replace(/\\/g, '\\\\'), tag]);
  }
  process.env.YUKE_PG_URL = 'pglite://memory';      // 强制内存库：绝不连生产库
  process.env.YUKE_VECTOR_RETRIEVAL = '0';          // 检索只走关键词
  delete process.env.YUKE_DEV_ACCOUNTING;           // 不写 .claude/autopilot 台账
  delete process.env.YUKE_CREDIT_METER;
  process.env.YUKE_AI_MIN_GAP_MS = '1';             // 全局发车间隔按假钟算会越积越长；假 AI 不怕突发
  process.env.YUKE_AI_MAX_INFLIGHT = '4';
  installFakeFetch(responder);

  const boot = require(path.join(ROOT, 'src/server/boot.js'));
  const shim = require(path.join(ROOT, 'src/server/electron-shim.js'));
  const ctx = require(path.join(ROOT, 'src/server/context.js'));
  const Pg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
  // Artifact identities are inputs to provenance hashes. The advancing fake
  // clock also serves async queue polling, so its tick count is not an identity
  // generator. Pin only the synchronous ID allocation in createArtifact; leave
  // real handlers, persistence, confirmation and fingerprinting intact.
  const originalCreateArtifact = Pg.prototype.createArtifact;
  let artifactSequence = 0;
  Pg.prototype.createArtifact = function (...args) {
    const now = Date.now, random = Math.random;
    const id = 1790733600000 + (++artifactSequence);
    Date.now = () => id;
    Math.random = () => 0;
    try { return originalCreateArtifact.apply(this, args); }
    finally { Date.now = now; Math.random = random; }
  };
  const quiet = { log: console.log, warn: console.warn, info: console.info, error: console.error };
  if (!process.env.YUKE_GOLDEN_VERBOSE) { console.log = () => {}; console.warn = () => {}; console.info = () => {}; console.error = () => {}; }
  try { boot.install({ adminCodes: new Set(['YK-GOLDEN-ADMIN']) }); } finally { /* 日志在捕获结束后恢复 */ }
  const restoreLog = () => Object.assign(console, quiet);

  const out = { version: GOLDEN_VERSION, cases: {}, violations: REC.violations };
  const call = (tenant, ch, payload) => ctx.runAs({ userId: tenant }, async () => {
    const h = shim.handlers.get(ch);
    if (!h) return { success: false, error: `golden: 通道不存在 ${ch}` };
    try { return await h({ sender: {} }, payload); } catch (e) { return { success: false, error: `throw: ${e && e.message}` }; }
  });
  try {
    for (const c of cases) {
      const tenant = `YK-GOLDEN-${c.tenantAs || c.id}`;   // 对照用例可借用金样用例的租户名（产物里的数据目录路径逐字相同）
      const res = {};
      const chain = async (name, fn) => {
        REC.chain = `${c.id}/${name}`;
        const before = REC.calls.length;
        let result;
        const t0 = process.hrtime.bigint();
        try { result = await ctx.runAs({ userId: tenant }, fn); } catch (e) { result = { thrown: String(e && e.message || e) }; }
        if (process.env.YUKE_GOLDEN_DEBUG) process.stderr.write(`  ${c.id}/${name} ${Number((process.hrtime.bigint() - t0) / 1000000n)}ms\n`);
        const calls = REC.calls.slice(before).map((x) => x.call);
        res[name] = { calls, result: canon(result === undefined ? null : result) };
        REC.chain = null;
        return result;
      };
      await runCase({ c, tenant, chain, call, Pg, ctx, log });
      out.cases[c.id] = res;
    }
  } finally { Pg.prototype.createArtifact = originalCreateArtifact; restoreLog(); }
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* 留给系统清 */ }
  return out;
}

// ════════════════════════════════════════════════════════════════════════
// 假 AI 作答（纯函数：同一请求永远同一回答；只为让链路走完，内容不评价）
// ════════════════════════════════════════════════════════════════════════
const UNKNOWN = [];
function stripBaseline(sys) {
  try {
    const { PLATFORM_BASELINE_TEXT } = require(path.join(ROOT, 'src/main/agent/platform-baseline.js'));
    const b = lf(PLATFORM_BASELINE_TEXT);
    return sys.startsWith(b) ? sys.slice(b.length).replace(/^\n+/, '') : sys;
  } catch (_) { return sys; }
}
const pick = (re, s, d = '') => { const m = String(s).match(re); return m ? m[1] : d; };
const P = (o) => JSON.stringify(o, null, 2);

function fakeDesign(user, fivePhase) {
  const total = Number(pick(/总时长约等于 (\d+) 分钟/, user) || pick(/加起来 = (\d+) 分钟/, user) || pick(/(\d+) 分钟/, user) || 80);
  const names = fivePhase ? ['启·导入新课', '授·知识讲授', '创·实操练习', '展·互查反馈', '拓·总结升华'] : ['场景导入', '原理讲解', '动手实操', '验收复盘'];
  const share = fivePhase ? [0.1, 0.25, 0.4, 0.15, 0.1] : [0.2, 0.3, 0.3, 0.2];
  const topic = pick(/主题[：:]\s*([^\n，,]+)/, user, '本节主题');
  return {
    teachingObjectives: { knowledge: [`理解${topic}的核心概念与三条基本规律`, `掌握${topic}的典型分析方法`], skill: [`能独立完成一份${topic}的实操作品`], emotion: ['养成精益求精的职业习惯'] },
    keyPoints: [`${topic}的核心要素`, `${topic}的分析步骤`], difficulties: [`把${topic}迁移到真实任务`],
    teachingMethods: [{ name: '案例教学法', desc: '用真实案例引出概念', applicable: '讲授环节' }, { name: '任务驱动法', desc: '围绕实操任务分解步骤', applicable: '实操环节' }],
    teachingResources: { textbook: '校本教材', supplementary: ['行业案例集'], platform: '学习通', softwareTools: ['思维导图工具'], venues: ['一体化教室'] },
    preClass: { tasks: ['教师发布预习任务单', '学生完成预习并提交疑问'], expectedOutcome: '学生带着具体问题进入课堂' },
    inClass: { phases: names.map((phase, i) => ({ phase, duration: `${Math.round(total * share[i])} 分钟`,
      teacherActions: `1. 教师围绕「${topic}」组织${phase}活动，给出情境与任务要求，示范关键步骤并巡视指导，及时点评学生表现。`,
      studentActions: `1. 学生在${phase}中按要求完成任务，小组讨论并记录要点，展示阶段成果并互相提出改进意见。`,
      designIntent: `1. 通过${phase}让学生把「${topic}」的知识转化为可迁移的能力，形成完整的学习闭环。` })) },
    postClass: { homework: ['完成本节实训作业'], feedback: '线上提交作品，教师批阅并在群内反馈典型问题', platforms: ['学习通'] },
    informatization: { platform: '学习通', tools: ['思维导图工具'], purpose: '实现教学评全流程数字化', industryPlatforms: ['行业平台'] },
    assessment: { approach: '过程考核为主', components: [{ name: '日常表现', weight: 30, criteria: '课堂参与' }, { name: '项目作品', weight: 70, criteria: '作品质量' }] },
    ideologicalElements: ['工匠精神'],
  };
}

const GZ_SLOTS = ['phases.启-导入', 'phases.授-讲授', 'phases.创-实操', 'phases.展-反馈', 'phases.拓-总结'];
function fakeOutline(user) {
  const n = Number(pick(/## 本节教学环节（共 (\d+) 个/, user) || 0);
  const slots = n > 0 ? Array.from({ length: n }, (_, i) => `phases.环节${i + 1}`) : GZ_SLOTS;
  const types = n > 0 ? ['课程导入', '知识讲解', '操作步骤', '验收标准', '总结收束', '知识讲解'] : ['课程导入', '知识讲解', '操作步骤', '互查反馈', '总结收束'];
  const titles = ['情境设疑', '要点拆解', '动手实操', '展示互评', '总结升华', '延伸讲解'];
  const topic = (CASES.flatMap((c) => c.topics).find((t) => user.includes(t)) || '本节课程主题').slice(0, 12);
  return { pages: [{ pageType: '封面', title: topic, sourceDesignSection: 'lessonMeta' },{ pageType: '知识讲解', title: '核心要点', sourceDesignSection: 'keyPoints' }]
    .concat(slots.map((s, i) => ({ pageType: types[i] || '知识讲解', title: titles[i] || `环节${i + 1}`, sourceDesignSection: s })))
    .concat([{ pageType: '谢谢', title: '谢谢', sourceDesignSection: 'lessonMeta' }]) };
}
function fakePage(user) {
  const pageType = pick(/pageType：([^\n]+)/, user, '知识讲解').trim();
  const title = pick(/title：([^\n]+)/, user, '本页').trim();
  const sec = pick(/sourceDesignSection：([^\n]+)/, user, 'keyPoints').trim();
  return {
    pageType, title, subtitle: '',
    keyContent: ['某门店把当季主推款放在入口右侧黄金位，三周内进店试穿率从 18% 升到 31%。', '学生两人一组对照任务单，列出三处可改进的细节并说明理由，限时 8 分钟完成。', '对比表归纳正反两种做法：主题统一、色彩分区、视线高度，是评价作品的三条标准。'],
    speakerNotes: `同学们，这一页我们聚焦「${title}」。先看一个具体例子，再对照任务单，把关键词写下来，最后两人一组互相复述，我会随机请两组来分享你们的例子和理由。`,
    dataPoint: '', caseExample: '', interactionPrompt: '你能再举一个例子吗？', imagePrompt: '', imageCaption: '',
    diagram: { diagramType: null }, needImage: false, sourceSection: sec, sourceDesignSection: sec, layoutType: 'bullet-list', accentColor: '', themeMode: 'light',
  };
}
/** 2026-10-04 专题讲义（prompts/lecture-topic.md）：标题取系统提示里的 # 行，就地标一条素材出处（落库前会被归到文末） */
function fakeTopicLecture(sys, user) {
  const title = pick(/^# (.+课堂讲稿)\s*$/m, sys, '课程 · 第 1 节 · 本节 · 课堂讲稿');
  // Preparation labels evidence roles separately from the actual filename.
  // A deterministic responder must not turn that label into a fake citation.
  const m = String(user).match(/【(?:(?:知识正文|案例素材|边界约束)(?: \/ (?:知识正文|案例素材|边界约束))*｜)?(.+?) · 第(\d+)段】/);
  const cite = m ? `〔来源：${m[1]}·第${m[2]}段〕` : '';
  return [`# ${title}`, '', '> 这一讲带你把本节的核心方法走通一遍。', '',
    '## 一、开场：一个真实的工作场景', '', `你大概遇到过这样的情况：客户要的东西说不清，做出来又对不上。这一讲就从这个问题出发${cite}。`, '',
    '## 二、核心方法是什么', '', '先把需求问清楚，再把方案摆出来比较，最后让交付物能自己证明自己。我们一步一步来看每一步为什么这样做、怎么做、容易错在哪里。', '',
    '## 三、怎么落到自己的项目里', '', '把方法迁移到手上的项目，关键是先找准一个小场景试点，再逐步扩大。', '',
    '## 小结', '', '1. 先问清楚，再动手。', '2. 交付物要能自证。', '',
    '## 思考题', '', '1. 你手上的项目，哪一步最容易出问题？'].join('\n');
}
function fakeLecture(user) {
  const pages = [...new Set((String(user).match(/▶ P(\d+)/g) || []).map((x) => Number(x.replace(/\D/g, ''))))];
  const list = pages.length ? pages : [1, 2, 3];
  return list.map((p) => `【P${p}】教师讲述：同学们，我们来看第 ${p} 页。这一页讲的是本节的一个关键要点，我先给大家讲一个真实的例子，然后请大家对照任务单把关键词写下来。写完以后两人一组互相复述，我会请两组同学来分享。好，我们带着这个问题进入下一页。`).join('\n\n');
}
function fakeVideo(user) {
  const topic = pick(/本节主题[：:]\s*([^\n]+)/, user, '本节微课');
  return {
    courseTitle: pick(/课程[名称]*[：:]\s*([^\n]+)/, user, '课程'), videoTopic: `${topic}速览`,
    platformAdvice: { target: 'jimeng', reason: '本节以情境画面为主', mixNote: '' }, duration: 75, targetAudience: '中职学生',
    narrationScript: { intro: { text: '你有没有想过，一件好作品是怎么被看见的？', duration: 12, tone: '提问式' },
      body: [1, 2, 3].map((i) => ({ section: `知识点${i}`, narration: `第${i}个知识点：用一个真实案例说明它为什么重要，以及课堂上我们会怎么练。`, duration: 18 })),
      outro: { text: '带着这个问题，我们正式开始今天的课。', duration: 9, callToAction: '打开任务单' } },
    storyboard: [1, 2, 3, 4, 5].map((i) => ({ shotNumber: i, duration: 15, type: i === 1 ? 'intro' : 'content', visualDescription: `镜头${i}：教师在实训室展示样品`, cameraAngle: '中景', props: ['样品'], lighting: '柔光', linkedNarration: `片段${i}` })),
    jimengPrompts: [1, 2, 3, 4, 5].map((i) => ({ shotNumber: i, prompt: `实训室里教师手持样品向镜头讲解，柔和侧光，中景缓慢推近，写实教学风格，镜头${i}`, duration: 15, aspectRatio: '9:16', style: '写实教学风', negativePrompt: '文字' })),
    shootingGuide: { equipmentRecommendation: ['手机', '补光灯'], location: '实训室', lightingTips: '侧光为主', soundTips: '领夹麦', presenterTips: '眼神看镜头' },
    editingGuide: { rhythm: '开头快 → 中间稳 → 结尾收', music: { type: '轻快', volume: '人声前置' }, subtitles: { keyPoints: '关键名词强调' }, platforms: ['学习通'] },
  };
}
function fakeReport(user) {
  const phases = [...String(user).matchAll(/([^\s→（(]+)\((\d+) 分钟\)/g)].map((m) => ({ phase: m[1], duration: `${m[2]} 分钟` }));
  return {
    courseOverview: { positioning: '金样：课程定位', students: '金样：学情' },
    preInClassPostFlow: { preClass: '课前预习', inClassPhases: phases.length ? phases : [{ phase: '导入新课', duration: '10 分钟' }], postClass: '课后拓展' },
    highlights: ['金样亮点一', '金样亮点二'], reflection: { problems: ['金样问题'], improvements: ['金样改进'] },
  };
}

function defaultResponder(call) {
  const sys = stripBaseline(call.system);
  const user = call.user;
  if (sys.includes('教学进度表生成器')) {
    const n = Number(pick(/应生成行数：(\d+)/, user) || 2);
    const h = Number(pick(/每次课学时：(\d+)/, user) || 2);
    const name = pick(/课程名称：([^\n]+)/, user);
    const c = CASES.find((x) => x.name === name) || CASES[0];
    return P({ schedule: Array.from({ length: n }, (_, i) => ({ week: i + 1, session: i + 1, chapter: '一', chapterTitle: '', content: c.topics[i] || `主题${i + 1}`, hours: h, method: '讲授+实操', homework: 1 })) });
  }
  if (sys.includes('结构化解析器')) return P(fakeDesign(user, sys.includes('5 段对齐')));
  if (sys.includes('教学设计生成器')) return P(fakeDesign(user, sys.includes('启·导入新课')));
  if (sys.includes('PPT 页面大纲生成器')) return P(fakeOutline(user));
  if (sys.includes('视觉叙事板生成器')) {
    const pages = [...new Set((user.match(/第\s*(\d+)\s*页|"page"\s*:\s*(\d+)|P(\d+)\b/g) || []).map((x) => Number(x.replace(/\D/g, ''))).filter((n) => n > 0 && n < 60))].sort((a, b) => a - b);
    return P({ board: (pages.length ? pages : [1, 2, 3]).map((page) => ({ page, method: '以小见大', concept: `概念${page}`, visual: `第${page}页：教室里一张摊开的工作台，台面上摆着本课的实物样品，侧光照亮细节，俯拍构图`, hook: '这是怎么做到的', anchors: [] })) });
  }
  if (sys.includes('单页详情生成器')) return P(fakePage(user));
  if (sys.includes('L3 语义质检员')) {
    let ids = [];
    try { ids = require(path.join(ROOT, 'src/main/services/l3-judge.service.js')).JUDGE_ITEM_IDS || []; } catch (_) { ids = []; }
    return P({ items: ids.map((id) => ({ id, pass: true, severity: '一般', evidence: '金样：假判官一律通过', fix_hint: '' })), lessonVerdict: 'pass', driftDetected: false, summary: '金样假判官' });
  }
  if (sys.includes('讲稿质量审核专家')) return P({ score: 8, shouldRevise: false, referenceFusionDepth: 7, fiveStepTransform: 7, timelineConsistency: 8, copyrightSafety: 9, topicCoherence: 8, issues: [], summary: '金样：审核通过' });
  if (sys.includes('讲稿修订专家')) return P({ script: fakeLecture(user) });
  if (sys.includes('课堂在线测验出题专家')) {
    const n = Number(pick(/整节课共 (\d+) 道题/, user) || 3);
    return P({ questions: Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, sourcePageNumber: i + 1, type: 'single', stem: `关于本节第 ${i + 1} 个知识点，下列说法正确的是？`, options: [{ key: 'A', text: '选项甲' }, { key: 'B', text: '选项乙' }, { key: 'C', text: '选项丙' }, { key: 'D', text: '选项丁' }], correctAnswer: 'A', explanation: `答案来自 PPT 第 ${i + 1} 页`, difficulty: 2, knowledgePoint: `知识点${i + 1}` })) });
  }
  if (sys.includes('课后作业设计专家')) {
    const n = Number(pick(/共出 (\d+) 道作业/, sys) || 1);
    return P({ tasks: Array.from({ length: n }, (_, i) => ({ id: `hw${i + 1}`, type: ['practice', 'short_answer', 'reading'][i % 3], title: `本节作业 ${i + 1}：完成一份实操记录`, description: '按课堂步骤独立完成并提交记录', deliverables: '图文记录一份', estimatedMinutes: 40, knowledgePoints: [`知识点${i + 1}`], evaluationCriteria: ['步骤完整', '表达清楚'], referenceMaterials: ['课堂讲义'] })) });
  }
  if (sys.includes('微课视频整套方案生成器')) return P(fakeVideo(user));
  if (sys.includes('教学实施报告生成')) return P(fakeReport(user));
  if (sys.includes('参考资料相关性评判')) return P({ results: [] });
  if (sys.includes('讲师兼技术专栏作者')) return fakeTopicLecture(sys, user);   // 2026-10-04 专题讲义
  if (sys.includes('资深的职业教育课堂讲稿专家')) return fakeLecture(user);
  if (sys.includes('"script"')) return P({ script: fakeLecture(user) });
  if (sys.includes('职业培训课件的审稿人')) return P({ issues: [] });   // 2026-10-03 课件对照教学设计审查（prompts/ppt-design-review.md，仅非五段）
  UNKNOWN.push({ chain: REC.chain, sys: sys.slice(0, 120), user: user.slice(0, 200) });
  return '{}';
}

// ════════════════════════════════════════════════════════════════════════
// 一个用例的全链（顺序即生产顺序；每条链的调用与结果分开记录）
// ════════════════════════════════════════════════════════════════════════
const MATERIAL_TEXT = {
  'gz-full': '服装产品传播起源于集市叫卖与橱窗陈列。第一段：传播的三要素是信息源、渠道与受众。第二段：服装产品的传播渠道包括门店、社交平台与直播间。第三段：优秀案例——某国货品牌用新中式短视频三个月涨粉百万。',
  'gz-alias': '品牌视觉识别由标志、标准色与辅助图形构成。第一段：橱窗视觉营销要围绕一个主题讲一个故事。第二段：陈列道具与灯光决定顾客停留时间。第三段：案例——某童装品牌季节橱窗让进店率提升两成。',
  'gz-noschool': '陈列的基本原则包括对称、重复与节奏。第一段：橱窗展示设计需确定主题、色彩与道具。第二段：服装陈列要考虑动线与视线高度。第三段：案例——某快时尚门店通过色彩分区陈列提升连带销售。',
  fde: '托管智能体（managed agent）把模型、工具与运行环境打包交付。第一段：需求澄清要先写清验收标准。第二段：部署时用会话记录追踪每次调用。第三段：案例——某客服团队用托管智能体把工单首响时间从 4 小时降到 10 分钟。',
};
const EXPORT_COMBOS = (() => {
  const out = [];
  for (const templateKey of ['', 'pro_minimalist', 'gft_standard', 'magazine_editorial', 'no_such_template']) {
    for (const styleOverride of [null, { accent: '#123456', bg: '#FFFFFF' }]) {
      for (const mainAccentColor of ['', '#2563EB']) out.push({ templateKey, styleOverride, mainAccentColor });
    }
  }
  return out;
})();

async function runCase({ c, tenant, chain, call, Pg, ctx }) {
  const db = () => Pg.fromTenant(tenant);
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  const refGate = require(path.join(ROOT, 'src/main/services/ppt-reference-gate.service.js'));
  const pptExport = require(path.join(ROOT, 'src/main/export/ppt.js'));
  const ds = require(path.join(ROOT, 'src/main/services/design.service.js'));
  const ig = require(path.join(ROOT, 'src/main/services/infographic-card.service.js'));
  const l3 = require(path.join(ROOT, 'src/main/services/l3-judge.service.js'));
  const ap = require(path.join(ROOT, 'src/main/ipc/v2/autopath.handlers.js'));
  const bs = require(path.join(ROOT, 'src/main/ipc/v2/batch-step.handlers.js'));
  const segs = require(path.join(ROOT, 'src/main/v2/course-flow-segments.js'));
  const { createAiClientByConfig } = require(path.join(ROOT, 'src/main/api/provider-config.js'));

  // ── 建课（与老师建课同字段；素材一份，走关键词检索）──
  const nb = await chain('setup', async () => {
    const d = db();
    await d.saveApiKey('ark', 'golden-fake-key');
    await d.saveApiKey('ark_endpoint_text', 'ep-golden-text');
    return d.createNotebook({
      name: c.name, school: c.school, totalHours: 4, hoursPerSession: 2, minutesPerHour: c.minutesPerHour,
      teacher: '金样老师', className: '金样班', description: `${c.name}课程目标：学生能完成本课程核心任务。`,
      courseMaterials: [{ fileName: `${c.name}·教材节选.md`, tags: ['content'], text: MATERIAL_TEXT[c.materialOf || c.id] }],
      ...(c.teacherPrefs ? { teacherPrefs: c.teacherPrefs } : {}),   // 只有偏好对照用例带；金样 4 例没有这个键
    });
  });
  const nbId = Number(nb && nb.id);
  // 对照用例：显式绑包（写 normPackRef + 快照）；金样 4 例没有这一步。
  //   2026-09-30 D 前拍板②起老师通道 v2:normPackApply 只许选「看得到」的包（广纺织学校看不到 cmri-fde），
  //   对照用例改走服务层绑定（= 平台侧绑定，同一个 applyToNotebook，不带 viewer）——它要测的是"快照压过校名"，不是可见性。
  if (c.normPackId) {
    await chain('norm-pack-apply', async () => {
      const nps = require(path.join(ROOT, 'src/main/services/norm-pack-store.service.js'));
      const r = await nps.applyToNotebook(db(), nbId, { id: c.normPackId });
      return { success: true, data: { normPackRef: r.normPackRef, unitsApplied: r.unitsApplied, unitsKept: r.unitsKept, pack: r.pack } };
    });
  }
  const notebook = await chain('notebook', async () => db().getNotebookById(nbId));

  // ── 判定类结论（零 AI）──
  await chain('teaching-mode', async () => ({
    isFivePhaseCourse: tm.isFivePhaseCourse(notebook),
    isFivePhaseByCtx: tm.isFivePhaseCourse({ school: notebook.school, courseName: notebook.name }),
    teachingModeOf: tm.teachingModeOf(notebook),
    defaultPptStyleMode: tm.defaultPptStyleMode(notebook),
    resolvePptStyleMode: { none: tm.resolvePptStyleMode(null, notebook), gnfzImplicit: tm.resolvePptStyleMode({ pptStyleMode: 'gnfz' }, notebook), gnfzExplicit: tm.resolvePptStyleMode({ pptStyleMode: 'gnfz', pptStyleModeExplicit: true }, notebook), reference: tm.resolvePptStyleMode({ pptStyleMode: 'reference' }, notebook) },
    lessonInfographicLayout: tm.lessonInfographicLayout(tm.isFivePhaseCourse(notebook)),
    phaseTerm: tm.phaseTerm(tm.isFivePhaseCourse(notebook)),
  }));
  await chain('export-style', async () => EXPORT_COMBOS.map((x) => {
    const r = pptExport.resolveExportStyle({ notebook, ...x, courseTheme: require('../../src/shared/reference-theme').resolveReferenceTheme(require('../deploy/fixtures/nightly-ppt-references.json')) });
    return { in: x, style: r.style, mainAccentColor: r.mainAccentColor, forced: r.forced, log: r.log };
  }));
  await chain('ref-gate-before', async () => refGate.checkPptReferenceGate(db(), nbId));

  // ── 进度表 ──
  const sch = await chain('schedule', async () => {
    const g = await call(tenant, 'v2:generateSchedule', { notebookId: nbId });
    const aId = g && g.data && (g.data.artifactId || (g.data.artifact && g.data.artifact.id));
    const cf = aId ? await call(tenant, 'v2:confirmSchedule', { notebookId: nbId, artifactId: aId }) : null;
    const art = aId ? await db().getArtifactById(Number(aId)) : null;
    return { generate: g, confirm: cf, artifact: art && art.content };
  });
  const rows = (sch && sch.artifact && Array.isArray(sch.artifact.schedule)) ? sch.artifact.schedule : [];

  const { withoutReceipts, read: readDesignReceipt } = require('../../src/main/services/product-lineage.service');
  // ── 教学设计（第 1、2 节）+ 确认；normalizeDesign 产物 = 落库 content ──
  for (const ln of [1, 2]) {
    await chain(`design-L${ln}`, async () => {
      const row = rows.find((r) => Number(r.session) === ln);
      if (!row) return { error: `进度表缺第 ${ln} 次课` };
      const lessonMeta = ap.lessonFormFromRow(row);
      const g = await call(tenant, 'v2:generateDesign', { notebookId: nbId, courseName: c.name, lessonMeta });
      const aId = g && g.data && g.data.artifactId;
      const cf = aId ? await call(tenant, 'v2:confirmDesign', { notebookId: nbId, artifactId: aId }) : null;
      const art = aId ? await db().getArtifactById(Number(aId)) : null;
      if (g?.success && art?.content && !readDesignReceipt(art.content.generationLineage,
        { tenant, notebookId: nbId, lessonNumber: ln, stage: 'design', unit: art.content })) {
        throw new Error('Design generation did not persist a verifiable source receipt');
      }
      const generate = g?.data?.design ? { ...g, data: { ...g.data, design: withoutReceipts(g.data.design) } } : g;
      return { generate, confirm: cf, artifact: art && { content: withoutReceipts(art.content), metadata: art.metadata, title: art.title } };
    });
  }
  await chain('design-import', async () => {
    const rawText = `第 3 节 ${c.topics[1]}（复习课）\n教学目标：巩固前两节知识。\n教学过程：一、情境导入 10 分钟，教师展示案例，学生观察讨论；二、要点讲解 25 分钟，教师讲解，学生记录；三、分组实操 35 分钟，学生按任务单完成作品；四、展示点评 10 分钟，师生互评。`;
    const r = await call(tenant, 'v2:importDesign', { notebookId: nbId, rawText, lessonMeta: { lessonNumber: 3 } });
    const aId = r && r.data && r.data.artifactId;
    const art = aId ? await db().getArtifactById(Number(aId)) : null;
    return { import: r, artifact: art && { content: art.content, metadata: art.metadata } };
  });
  await chain('normalize-design', async () => {
    const fivePhase = tm.isFivePhaseCourse({ school: notebook.school, courseName: notebook.name, normPack: notebook.normPack });
    const nd = ds._internal.normalizeDesign;
    const five = fakeDesign('主题：规范化样例 总时长约等于 80 分钟', true);
    const four = fakeDesign('主题：规范化样例 加起来 = 120 分钟', false);
    return {
      fivePhase,
      fiveNamed: nd(JSON.parse(JSON.stringify(five)), { fivePhase, totalMin: 80 }),
      fourSelfNamed: nd(JSON.parse(JSON.stringify(four)), { fivePhase, totalMin: 120 }),
      empty: nd({ inClass: { phases: [] } }, { fivePhase, totalMin: 90 }),
    };
  });

  // ── 参考（FDE：三类已确认参考；广纺织不需要）──
  if (true) { // All courses now require confirmed reference theme; synthetic fixtures only.
    await chain('refs-seed', async () => db().upsertWorkflowState(nbId, { pptExternalReferences: [
      { purpose: 'style', confirmed: true, name: '风格参考.pptx', courseTheme: require('../deploy/fixtures/nightly-ppt-references.json')[0].courseTheme, digest: '深色科技风，标题左对齐，每页一张示意图。' },
      { purpose: 'content', confirmed: true, name: '内容素材.md', digest: '托管智能体上线清单：验收标准、会话记录、回滚预案。' },
      { purpose: 'imageStyle', confirmed: true, name: '配图风格.png', digest: '扁平插画，蓝紫主色。' },
    ] }).then(() => ({ seeded: 3 })));
  }
  await chain('ref-gate-after', async () => refGate.checkPptReferenceGate(db(), nbId));

  // ── 课件（整节单：大纲 + 单页 → 确认 → 质检）──
  const { read: readProductReceipt } = require('../../src/main/services/product-lineage.service');
  const assertReceipts = (stage, units) => {
    const recorded = units.filter(unit => unit.generationLineage);
    if (!recorded.length || recorded.some(unit => !readProductReceipt(unit.generationLineage,
      { tenant, notebookId: nbId, lessonNumber: 1, stage, unit }))) {
      throw new Error(stage + ' generation did not persist verifiable source receipts');
    }
  };
  await chain('ppt-L1', async () => {
    const wf = (await db().getWorkflowState(nbId)) || {};
    const gate = await refGate.checkPptReferenceGate(db(), nbId, { notebook, wf });
    if (!gate.ok) return { gate };
    const templateKey = wf.pptTemplateKey || await refGate.persistedPptTemplateKey(db(), nbId, 'magazine_editorial');
    const payload = segs.pptPayloadFromDb({ notebookId: nbId, lessonNumber: 1, courseName: c.name, wf, notebook, templateKey, refs: gate.refs });
    const r = await call(tenant, 'v2:pptLessonBatchStep', payload);
    const arts = await db().listArtifacts({ notebookId: nbId });
    const ppt = arts.filter((a) => a.stage === 'ppt' && a.type === 'ppt_outline' && a.status !== 'deleted').pop();
    if (r.success && ppt?.content?.pptPages?.length) assertReceipts('ppt', ppt.content.pptPages);
    // Installation-specific HMAC receipts are exercised in the separate
    // provenance gate. Preserve strict comparison of educational outputs.
    return { payload, step: r, artifact: ppt && { content: withoutReceipts(ppt.content), metadata: ppt.metadata, confirmed: ppt.confirmed } };
  });

  // ── L3 判官（离线 / 夜跑路径：服务层直调，真客户端 → 假 fetch）──
  await chain('l3-judge-L1', async () => {
    const design = await bs.confirmedDesignFor(db(), nbId, 1);
    const arts = await db().listArtifacts({ notebookId: nbId });
    const ppt = arts.filter((a) => a.stage === 'ppt' && a.type === 'ppt_outline' && a.status !== 'deleted').pop();
    const pages = (ppt && ppt.content && ppt.content.pptPages) || [];
    if (!design || !pages.length) return { skipped: !design ? 'no-design' : 'no-pages' };
    const aiClient = createAiClientByConfig({ provider: 'ark', apiKey: 'golden-fake-key', endpointId: 'ep-golden-judge' });
    const lm = bs.lessonMetaFromDesign(design);
    return l3.judgePptLesson({ aiClient, designContent: design.content, pages, lessonMeta: { ...lm, totalHours: lm.theoryHours + lm.practiceHours }, courseName: c.name, nextLessonTopic: c.topics[1] });
  });

  // ── 讲稿（整节单：草稿 → 正式稿 → 讲稿审核 → 保存 → 确认）──
  const design1 = await bs.confirmedDesignFor(db(), nbId, 1);
  const lm1 = design1 ? bs.lessonMetaFromDesign(design1) : { lessonNumber: 1, topic: c.topics[0] };
  await chain('lecture-L1', async () => {
    const r = await call(tenant, 'v2:lectureLessonBatchStep', { notebookId: nbId, lessonNumber: 1, courseName: c.name, lessonMeta: lm1 });
    const arts = await db().listArtifacts({ notebookId: nbId });
    const lec = arts.filter((a) => a.stage === 'lecture' && a.status !== 'deleted').pop();
    return { step: r, artifact: lec && { type: lec.type, content: lec.content, confirmed: lec.confirmed } };
  });
  // 金样中模拟教师采用合成讲稿，后续测验和作业继续验证正常生成请求。
  const lectureBeforeQuiz = await ctx.runAs({ userId: tenant }, async () => {
    const artifacts = await db().listArtifacts({ notebookId: nbId });
    const lecture = artifacts.filter((artifact) => artifact.stage === 'lecture' && artifact.status !== 'deleted').pop();
    if (!lecture?.content?.finalScript?.trim()) throw new Error('金样缺少可确认的第 1 节合成讲稿');
    await db().markArtifactConfirmed(lecture.id);
    return lecture;
  });
  for (const [stage, ch] of [['quiz', 'v2:quizLessonBatchStep'], ['homework', 'v2:homeworkLessonBatchStep']]) {
    await chain(`${stage}-L1`, async () => {
      const r = await call(tenant, ch, { notebookId: nbId, lessonNumber: 1, courseName: c.name, topic: lm1.topic });
      const arts = await db().listArtifacts({ notebookId: nbId });
      const a = arts.filter((x) => x.stage === stage && x.status !== 'deleted').pop();
      const units = a?.content?.[stage === 'quiz' ? 'questions' : 'tasks'];
      if (r.success && units?.length) assertReceipts(stage, units);
      return { step: r, artifact: a && { type: a.type, content: withoutReceipts(a.content) } };
    });
  }
  // 报告仍验证原有的未确认讲稿场景。
  await ctx.runAs({ userId: tenant }, () => db().updateArtifact(lectureBeforeQuiz.id, {
    confirmed: lectureBeforeQuiz.confirmed,
    status: lectureBeforeQuiz.status,
    confirmedAt: lectureBeforeQuiz.confirmedAt ?? null,
  }));
  await chain('video-L1', async () => ({ generate: await call(tenant, 'v2:generateMicroVideo', { notebookId: nbId, lessonNumber: 1, courseName: c.name, videoTopic: lm1.topic }) }));
  await chain('report-L1', async () => call(tenant, 'v2:generateReport', { notebookId: nbId, lessonNumber: 1 }));

  // ── 信息图 spec（本节版式按课程判定；只取 prompt，不渲染 PNG）──
  await chain('infographic', async () => {
    const opts = await call(tenant, 'v2:getInfographicOptions', { notebookId: nbId });
    const fivePhase = tm.isFivePhaseCourse(notebook);
    const layout = tm.lessonInfographicLayout(fivePhase);
    const svc = new ig.InfographicCardService({ db: db() });
    const content = design1 ? JSON.stringify(withoutReceipts(design1.content)).slice(0, 4000) : '';
    const prompt = svc.buildEnhancedPrompt({ course_name: c.name, topic: lm1.topic, content, style: '', software_context: '', job_context: '', layout, visualStyle: 'magazine_module', fivePhase });
    // promptSha 对**规范化后**文本求哈希（与 texts 全文同一规范化：时间戳 / 本机路径占位）——2026-09-30 D 前拍板①：
    //   原来对未规范化原文求哈希，design1.content 里的时间戳随假钟前移（例如 schema 多建一张表）就会让它变，而 prompt 语义一字未变。
    return { options: opts, layout, promptSha: sha256(canonString(prompt)), prompt };
  });

  // ── 批量复核结论（reviewStage 经生产通道 v2:reviewStageBatch）──
  await chain('review-stage', async () => {
    const out = {};
    for (const stage of ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video']) out[stage] = await call(tenant, 'v2:reviewStageBatch', { notebookId: nbId, stage });
    return out;
  });

  if (c.steer) await runSteer({ c, tenant, chain, call, db, nbId, rows, ap, bs, segs, refGate });
}

/** D2 一句话引导对照（只在 gz-steer 例跑，金样 4 例不经过这里）：各环节一条按节偏好 → 重跑第 1 / 2 节该环节 */
async function runSteer({ c, tenant, chain, call, db, nbId, rows, ap, bs, segs, refGate }) {
  const cf = require(path.join(ROOT, 'src/main/ipc/v2/course-flow.handlers.js'));
  const prefsSvc = require(path.join(ROOT, 'src/main/services/teacher-prefs.service.js'));
  const setPrefs = async (inputs) => {
    let prefs = prefsSvc.emptyPrefs();
    for (const x of inputs) prefs = prefsSvc.addItem(prefs, x, { now: PREFS_AT }).prefs;
    await db().updateNotebook(nbId, { teacherPrefs: prefs });
    return prefs;
  };
  const steerOf = (st, ln = 1, extra = {}) => cf.steerPrefInput({ status: 'acceptance' }, { item: `L${ln}:${st}`, note: STEER_SAY[st], ...extra }, PREFS_AT);
  const lmOf = async (ln) => { const d = await bs.confirmedDesignFor(db(), nbId, ln); return d ? bs.lessonMetaFromDesign(d) : { lessonNumber: ln, topic: c.topics[ln - 1] }; };
  const runPpt = async (ln) => {
    const notebook = await db().getNotebookById(nbId);
    const wf = (await db().getWorkflowState(nbId)) || {};
    const gate = await refGate.checkPptReferenceGate(db(), nbId, { notebook, wf });
    if (!gate.ok) return { gate };
    const templateKey = wf.pptTemplateKey || await refGate.persistedPptTemplateKey(db(), nbId, 'magazine_editorial');
    const payload = segs.pptPayloadFromDb({ notebookId: nbId, lessonNumber: ln, courseName: c.name, wf, notebook, templateKey, refs: gate.refs });
    // This probe explicitly reworks one lesson after the teacher changes a preference, just like segments.runLessonChain({ redo: true }).
    return { step: await call(tenant, 'v2:pptLessonBatchStep', { ...payload, reworkLessonNumber: ln }) };
  };
  const RUN = {
    design: async (ln, s) => {
      const row = rows.find((r) => Number(r.session) === ln);
      if (!row) return { error: `进度表缺第 ${ln} 次课` };
      // 与课程会话重做设计同一做法（segments.redoDesign）：第 1 节带 teacherInstruction = 同一句话；第 2 节不带
      const generate = await call(tenant, 'v2:generateDesign', { notebookId: nbId, courseName: c.name, lessonMeta: ap.lessonFormFromRow(row), ...(s ? { teacherInstruction: s.text } : {}) });
      // 下游偏好探针须先模拟老师确认刚重做的设计；旧设计已失效，不得绕过来源门禁。
      const artifactId = generate && generate.data && generate.data.artifactId;
      const confirm = artifactId ? await call(tenant, 'v2:confirmDesign', { notebookId: nbId, artifactId }) : null;
      return { generate, confirm };
    },
    ppt: (ln) => runPpt(ln),
    lecture: async (ln) => {
      const step = await call(tenant, 'v2:lectureLessonBatchStep', { notebookId: nbId, lessonNumber: ln, courseName: c.name, lessonMeta: await lmOf(ln) });
      const artifacts = await db().listArtifacts({ notebookId: nbId });
      const lecture = artifacts.filter((artifact) => artifact.stage === 'lecture' && artifact.status !== 'deleted'
        && Number(artifact.metadata?.lessonNumber) === ln).pop();
      if (!lecture?.content?.finalScript?.trim()) throw new Error(`偏好金样缺少第 ${ln} 节合成讲稿`);
      await db().markArtifactConfirmed(lecture.id);
      return { step };
    },
    quiz: async (ln) => ({ step: await call(tenant, 'v2:quizLessonBatchStep', { notebookId: nbId, lessonNumber: ln, courseName: c.name, topic: (await lmOf(ln)).topic }) }),
    homework: async (ln) => ({ step: await call(tenant, 'v2:homeworkLessonBatchStep', { notebookId: nbId, lessonNumber: ln, courseName: c.name, topic: (await lmOf(ln)).topic }) }),
    video: async (ln) => ({ generate: await call(tenant, 'v2:generateMicroVideo', { notebookId: nbId, lessonNumber: ln, courseName: c.name, videoTopic: (await lmOf(ln)).topic }) }),
  };
  for (const st of ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video']) {
    const s = steerOf(st);
    await setPrefs([s.input]);
    await chain(`steer-${st}-L1`, async () => ({ pref: s.input, run: await RUN[st](1, s) }));
    await chain(`steer-${st}-L2`, async () => ({ run: await RUN[st](2, null) }));
  }
  const course = steerOf('ppt', 1, { scope: 'course' });   // 「升为全课」后的同一条（lessonScope=null）
  await setPrefs([course.input]);
  await chain('steer-ppt-L2-course', async () => ({ pref: course.input, run: await runPpt(2) }));
  await db().updateNotebook(nbId, { teacherPrefs: prefsSvc.emptyPrefs() });
}

// 一条请求的指纹：固定字段顺序（落盘 / 读回后键序不同也算同一条）
const CALL_KEYS = ['endpoint', 'model', 'system', 'user', 'temperature', 'max_tokens', 'response_format', 'reasoning_effort', 'extraKeys'];
function callSha(cl) { return sha256(JSON.stringify(CALL_KEYS.map((k) => [k, cl[k] === undefined ? null : cl[k]]))); }

// ── 结果整理：链内调用按内容哈希排序（并发顺序不比较），每条调用带 sha256 ──
function finalize(raw) {
  const cases = {};
  for (const [cid, chains] of Object.entries(raw.cases)) {
    cases[cid] = {};
    for (const [name, v] of Object.entries(chains)) {
      const calls = v.calls.map((cl) => ({ sha256: callSha(cl), ...cl })).sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
      const resultJson = JSON.stringify(v.result);
      cases[cid][name] = { callCount: calls.length, callShas: calls.map((x) => x.sha256), resultSha256: sha256(resultJson), calls, result: v.result };
    }
  }
  return { version: raw.version, violations: raw.violations, unknownPrompts: UNKNOWN, cases };
}

/**
 * 落盘格式（全文可 diff、重复 prompt 只存一份）：
 *   manifest.json            每例每链：callCount / callShas（每条请求的 sha256）/ resultSha256
 *   texts.json               { sha256(文本): 文本 }——system / user 全文（单页详情等同一 system 重复几十次，只存一份）
 *   <case>/<chain>.json      { calls:[{ sha256, systemSha, userSha, endpoint, model, temperature, max_tokens, … }], result }
 */
function writeGolden(dir, golden) {
  fs.mkdirSync(dir, { recursive: true });
  const texts = {};
  const keep = (s) => { const h = sha256(s); texts[h] = s; return h; };
  const manifest = { version: golden.version, note: '由 scripts/e2e/capture-gz-golden.js --write 生成；勿手改。比对见 scripts/verify-norm-golden.js', violations: golden.violations, unknownPrompts: golden.unknownPrompts, cases: {} };
  for (const [cid, chains] of Object.entries(golden.cases)) {
    manifest.cases[cid] = {};
    fs.mkdirSync(path.join(dir, cid), { recursive: true });
    for (const [name, v] of Object.entries(chains)) {
      manifest.cases[cid][name] = { callCount: v.callCount, callShas: v.callShas, resultSha256: v.resultSha256 };
      const calls = v.calls.map(({ system, user, ...rest }) => ({ ...rest, systemSha: keep(system), userSha: keep(user) }));
      fs.writeFileSync(path.join(dir, cid, `${name}.json`), JSON.stringify({ calls, result: v.result }, null, 1) + '\n', 'utf8');
    }
  }
  const sorted = {};
  for (const k of Object.keys(texts).sort()) sorted[k] = texts[k];
  fs.writeFileSync(path.join(dir, 'texts.json'), JSON.stringify(sorted, null, 1) + '\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n', 'utf8');
}

/** 读回金样（与 finalize 同形：calls 带 system / user 全文） */
function loadGolden(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const texts = JSON.parse(fs.readFileSync(path.join(dir, 'texts.json'), 'utf8'));
  const cases = {};
  for (const [cid, chains] of Object.entries(manifest.cases)) {
    cases[cid] = {};
    for (const [name, m] of Object.entries(chains)) {
      const f = JSON.parse(fs.readFileSync(path.join(dir, cid, `${name}.json`), 'utf8'));
      const calls = f.calls.map(({ systemSha, userSha, ...rest }) => ({ ...rest, system: texts[systemSha], user: texts[userSha] }));
      cases[cid][name] = { ...m, calls, result: f.result };
    }
  }
  return { version: manifest.version, violations: manifest.violations, unknownPrompts: manifest.unknownPrompts, cases, texts };
}

async function captureGolden({ cases = CASES } = {}) {
  installDeterminism();
  installPromptMutation(process.env.YUKE_GOLDEN_MUTATE || '');
  return finalize(await runCapture({ responder: defaultResponder, cases }));
}

module.exports = { CASES, EXTRA_CASES, PREFS_CASES, PREFS_EMPTY_CASES, STEER_CASES, STEER_SAY, FIXTURE_DIR, GOLDEN_VERSION, canon, canonString, sha256, callSha, lf, captureGolden, writeGolden, loadGolden, finalize, defaultResponder, fakeDesign };

if (require.main === module) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const casesIdx = args.indexOf('--cases');
  const bound = casesIdx >= 0 && args[casesIdx + 1] === 'bound';
  const prefsCase = casesIdx >= 0 && args[casesIdx + 1] === 'prefs';
  const prefsEmpty = casesIdx >= 0 && args[casesIdx + 1] === 'prefs-empty';
  const steerCase = casesIdx >= 0 && args[casesIdx + 1] === 'steer';
  if ((bound || prefsCase || prefsEmpty || steerCase) && args.includes('--write')) { process.stderr.write('--cases bound / prefs / prefs-empty / steer 不进金样，不许 --write\n'); process.exit(2); }
  const target = args.includes('--write') ? FIXTURE_DIR : (outIdx >= 0 ? path.resolve(args[outIdx + 1]) : null);
  captureGolden({ cases: bound ? EXTRA_CASES : (prefsCase ? PREFS_CASES : (prefsEmpty ? PREFS_EMPTY_CASES : (steerCase ? STEER_CASES : CASES))) }).then((g) => {
    if (target) writeGolden(target, g);
    const summary = Object.entries(g.cases).map(([cid, ch]) => `${cid}: ` + Object.entries(ch).map(([n, v]) => `${n}=${v.callCount}`).join(' ')).join('\n');
    process.stdout.write(`[capture-gz-golden] ${target ? '写入 ' + target : '（未写盘）'}\n${summary}\nviolations=${g.violations.length} unknownPrompts=${g.unknownPrompts.length}\n`);
    if (process.env.YUKE_GOLDEN_DEBUG) process.stdout.write(JSON.stringify({ unknown: g.unknownPrompts, violations: g.violations }, null, 1).slice(0, 20000) + '\n');
    process.exit(0);
  }).catch((e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); });
}
