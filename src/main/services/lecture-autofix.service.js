/**
 * lecture-autofix.service.js — 讲稿质检问题自动修复（2026-08-21 老师拍板「AI先修老师批」）
 *
 * 定位：②批量复核发现的问题，机器能修的机器修——老师只做审批（满意/不满意/忽略），
 *   不做修理工。诊断（batch-review 确定性检查）→ 本服务把 finding 翻译成精准修复指令
 *   → AI patch（页级结构保持）→ 重跑质检闭环。
 *
 * 分诊三类：
 *   FIXABLE      机器有明确修法（字数扩写/引用修正/时长调平/占位补写/人设纠偏/平台统一/空话删除）
 *   NEEDS_TEACHER 内容取向类，必须老师拍板（主题与进度表不一致 / 无页骨架需重生成）
 *   其余未知 code 一律按 NEEDS_TEACHER 处理（不越权）
 *
 * H3 同精神：本文件零 AI 调用（只产指令文本），AI 调用在 handler 层。
 */

const FIXABLE_CODES = new Set([
  'narration-short', 'narration-too-short',
  'CIT1', 'CIT2', 'CIT3',
  'CIT5',                // F80：不可溯源引用（无文件名/段号）——与 CIT1-3 同类修法
  'minutes-ledger', 'placeholder', 'persona-drift',
  'platform-names', 'unanchored-numbers',
  'INV10-link',          // 2026-08-22 二期：开头补回顾上一节知识点（衔接链）
  'INV9-coverage',       // 2026-08-22 二期：漏讲的知识点在相应页口播里补讲
  'INV10-next',          // 2026-08-22 三期：末尾补预告下一节真实主题
  'INV11-opening',       // 2026-08-22 三期：改写与其他节雷同的开场句
  'INV8-weight-dup',     // F80（2026-08-28 老师拍板）：同页两套考核权重 → 删自编那套
  'LEC-topic-audit',     // 2026-10-04 专题讲义体检：正文残留课堂指令 / 页码 / 出处标注 / 成人称呼 / 编造亲历 / 合规重复
  'LEC-unsupported-numbers',   // 2026-10-04 专题讲义无据数字（时长 / 天数 / 场景数 / 百分比）
]);

const NEEDS_TEACHER_CODES = new Set([
  'topic-mismatch',      // 哪边才是对的，只有老师知道
  'no-page-structure',   // 缺页骨架 = 需重新生成，patch 修不了
  'empty-script',        // 空壳 = 需重新生成
]);

function isFixable(code) { return FIXABLE_CODES.has(String(code)); }
function needsTeacher(code) { return !isFixable(String(code)); }

/**
 * 把一条 finding 翻译成修复指令（确定性模板，含定位信息与反编造护栏）。
 * @returns {string|null} null = 不可自动修
 */
/**
 * 2026-10-04 专题讲义（不按页、正文零出处、文末按板块归集）的修复指令：与页相关的说法换成「板块」；
 *   出处类问题改的是文末「参考与出处」那一行。返回 undefined = 沿用通用指令。
 */
function topicFixInstruction(code, detail, hours) {
  switch (code) {
    case 'narration-short':
    case 'narration-too-short':
      return `正文偏短（${detail}）。保持板块标题与顺序不变，把内容单薄的板块各扩写 300-600 字：从已有要点向深处讲（原理 / 为什么 / 易错点 / 素材里的真实例子），`
        + `使正文达到 ${hours * 2500}-${hours * 4000} 字。严禁编造数字、案例、命令。`;
    case 'CIT1': case 'CIT2': case 'CIT3':
      return `文末「参考与出处」有问题（${detail}）。只改「参考与出处」里对应的那一行：文件名改成素材池里真实的文件名、段号改成真正支撑该板块内容的段号；确定不了就删掉那个段号。正文不动。`;
    case 'CIT5':
    case 'minutes-ledger':
      return null;
    case 'INV9-coverage':
      return `知识点漏讲（${detail}）。在与之最相关的板块里补讲这些知识点（每个 150-300 字：先讲是什么，再讲为什么、怎么做），不新增板块、不改板块标题与顺序、不编造数字与案例。`;
    case 'INV10-next':
      return `末尾预告缺失（${detail}）。在「小结」末尾加 1-2 句：点名下一讲的真实主题（用括号里给出的原话），不展开、不编造。`;
    case 'INV10-link':
      return `衔接缺失（${detail}）。在「开场」板块里加 2-3 句回顾：点名上一讲的知识点（用括号里列出的原话），再自然引到本讲主题。只加回顾句，不改其余内容。`;
    case 'persona-drift':
      return `人设漂移（${detail}）。删除"各位老师 / 说课 / 我是 AI"类表述，改回讲课人对读者讲解的口吻。只改口吻，不改知识内容。`;
    case 'LEC-topic-audit':
      return `讲稿问题（${detail}）。逐处处理：删掉正文里的页码 / 「这一页」「下一页」/ 课堂动作 / 板书 / 「一会请××分享」「给大家 N 分钟」这类课堂指令（改成讲解本身）；`
        + `编造的亲历（"我上个月……""我自己试过……"）和虚构的客户案例（"某运营商的项目……"）删掉，需要举例就改成明确的假设（"假设你要……"）；`
        + `合规 / 脱敏提醒只保留一处；正文里的〔来源：…〕保留原样（系统会自动归到文末）；读者是成年在职人员时把「同学 / 同学们」改成「大家 / 你」。其余内容一字不动。`;
    case 'LEC-unsupported-numbers':
      return `无据数字（${detail}）。这些数字在本节素材和教学设计里找不到：逐个删掉，或改成不带具体数字的表述；严禁换一个新数字顶上。其余内容一字不动。`;
    default:
      return undefined;
  }
}

function buildFixInstruction(finding, ctx = {}) {
  const code = String(finding?.code || '');
  const detail = String(finding?.detail || '');
  const hours = Number(ctx.hours) || 2;
  if (ctx.topic) { const t = topicFixInstruction(code, detail, hours); if (t !== undefined) return t; }
  const minChars = hours * 2000;
  const maxChars = hours * 3000;
  switch (code) {
    case 'narration-short':
    case 'narration-too-short':
      return `口播字数偏少（${detail}）。在**严格保持页级结构**（每页标题、页数、顺序都不变）的前提下，`
        + `把讲述内容单薄的页各扩写 100-200 字，扩写内容必须从该页已有要点向深处展开（讲透原理/给出课堂追问/补一个贴合主题的口头例子），`
        + `使教师讲述合计达到 ${minChars}-${maxChars} 字。严禁编造数字、金额、百分比、案例数据。`;
    case 'CIT1':
      return `引用断链（${detail}）。检查全部〔来源：文件·第N段〕标记：文件名不在素材池的，`
        + `改为素材池中真实的文件名；确实无出处的，删掉该引用标记但保留正文。不改动其他内容。`;
    case 'CIT2':
      return `引用段号越界（${detail}）。把该〔来源〕标记的段号改为素材中真实存在且支撑前文的段落号；`
        + `无法确定正确段号就删掉该引用标记，保留正文。不改动其他内容。`;
    case 'CIT3':
      return `疑似引错段（${detail}）。该〔来源〕标记引用的段落与它前面的正文内容不匹配——`
        + `把段号改为真正支撑该句的段落；找不到支撑段就删掉该引用标记，保留正文。不改动其他内容。`;
    case 'CIT5':
      return `引用格式不可溯源（${detail}）。这些〔来源：…〕没写清楚是哪个文件的第几段，老师无法核对。`
        + `逐个处理：能对应到素材池某文件某段的，改写为〔来源：完整文件名·第N段〕；`
        + `对应不上的（如"PPT数据点""某某章节"这类），**直接删掉该引用标记、保留正文**。不改动正文内容。`;
    case 'minutes-ledger':
      return `页级时长账不平（${detail}）。调整各页"（约 X 分钟）"数字使合计等于额定分钟数（±10%），`
        + `重点校正与内容量明显不匹配的页（内容多的页给足时间，过渡页压缩）。只改分钟数，不改讲述内容。`;
    case 'placeholder':
      return `含占位话术（${detail}）。把"请补充/待填写/TODO"处替换为真实内容——从该页已有要点展开，严禁编造数字与案例数据。`;
    case 'persona-drift':
      return `人设漂移（${detail}）。通篇改回"教师对学生上课"口吻：删除"各位老师/说课"类表述，`
        + `称呼统一为"同学们/大家"。只改口吻，不改知识内容。`;
    case 'platform-names':
      return `平台名不统一（${detail}）。把全稿的作业/资料平台名统一为出现次数最多的那一个，其余改写为同一名称。`;
    case 'unanchored-numbers':
      return `疑似无据数字（${detail}）。这些数字在素材和设计文档中找不到出处——`
        + `逐个处理：能删的删（改为不带具体数值的表述），承担关键论证的就改写为"具体数据以行业实际为准"式表述。严禁编一个新数字替换。`;
    // F80（2026-08-28 老师拍板）：权重语义错位一键去重。模型习惯"先引课程级框架、
    //   再自编一套本节维度"，两套并存学生会懵。修法是**只删自编那套**，不动课程级引用。
    case 'INV8-weight-dup':
      return `同一页出现了两套考核权重（${detail}）。这是"先正确引用课程级考核框架、又自编一套本节维度"造成的重复。`
        + `处理方式：**只保留带〔来源：课程级事实…〕的那一套**（课程统一框架，权重与维度名逐字不动）；`
        + `删掉自编的那套维度表述（如"课堂表现占X%、实操作品占Y%、课后作业占Z%"整段）。`
        + `如果自编那套里有课程级框架没有的**有用信息**（例如本节实操在过程性考核里怎么算分），`
        + `就改写成对课程级框架的补充说明，且不带新的百分比数字。严禁新增或改动任何权重数值。`;
    case 'INV9-coverage':
      return `知识点漏讲（${detail}）。在与之最相关的页的"教师讲述"里补讲这些知识点（每个 150-300 字：先给定义/要点，再给一个贴课堂的例子），不新增页、不改页标题与顺序、不编造数字与案例。`;
    case 'INV10-next':
      return `末尾预告缺失（${detail}）。在讲稿最后一页的"教师讲述"末尾加 1-2 句预告：点名下一节的真实主题（用括号里给出的原话），不展开内容、不编造下一节没有的东西。`;
    case 'INV11-opening':
      return `开场雷同（${detail}）。只改写本节开场的前 2-3 句：从本节主题/一个贴课堂的小场景切入，不许沿用"同学们好，我是…任课老师"这类通用模板；其余内容一字不动。`;
    case 'INV10-link':
      return `衔接缺失（${detail}）。在讲稿开头（课程导入段、第 1-2 页口播内）加 2-3 句回顾：点名上一节的知识点名称（用括号里列出的原话），再自然引到本节主题。只加回顾句，不改其余内容，不编造上一节没讲的内容。`;
    default:
      return null;
  }
}

/**
 * 把一节的多条 fixable findings 合并成一条组合修复指令（一次 AI patch 全修）。
 */
function buildCombinedInstruction(findings, ctx = {}) {
  const fixable = (Array.isArray(findings) ? findings : []).filter((f) => isFixable(f.code) && buildFixInstruction(f, ctx) != null);
  if (!fixable.length) return { instruction: '', fixableCount: 0, skipped: [] };
  const lines = fixable
    .map((f, i) => `${i + 1}. ${buildFixInstruction(f, ctx)}`)
    .filter(Boolean);
  const instruction = [
    '你是讲稿修订助手。对下面的讲稿执行以下修复（只修列出的问题，其他内容一字不动）：',
    ...lines,
    '',
    ...(ctx.topic
      ? ['铁律：这是专题讲义（不按页）：「## 板块」标题与顺序不变，正文不出现页码与课堂指令；', '文末「参考与出处」保留；输出修改后的完整讲稿全文，不要任何解释。']
      : ['铁律：保持页级结构（"## 第 N 页 ·《标题》（约 X 分钟）"的页数、标题、顺序不变）；', '保持"**教师讲述：**/**课堂动作附栏：**"格式；输出修改后的完整讲稿全文，不要任何解释。']),
  ].join('\n');
  const skipped = (Array.isArray(findings) ? findings : []).filter((f) => !fixable.includes(f));
  return { instruction, fixableCount: fixable.length, skipped };
}

/**
 * 修复后校验（确定性）：页骨架不许变少、正文不许缩水超 10%——AI 把稿子改坏就拒收。
 */
function validatePatchedScript(before, after) {
  const b = String(before || '');
  const a = String(after || '');
  if (a.trim().length < 200) return { ok: false, reason: 'AI 返回过短' };
  const skelB = (b.match(/第\s*\d+\s*页/g) || []).length;
  const skelA = (a.match(/第\s*\d+\s*页/g) || []).length;
  if (skelB > 0 && skelA < skelB) return { ok: false, reason: `页骨架从 ${skelB} 段减到 ${skelA} 段——结构被改坏` };
  // 2026-10-04 专题讲义：板块（## 标题，不含文末出处）不许变少
  const lfx = require('../../shared/lecture-format');
  if (lfx.isTopicLecture(b)) {
    const secB = lfx.sectionBodies(b).length; const secA = lfx.sectionBodies(a).length;
    if (secA < secB) return { ok: false, reason: `板块从 ${secB} 个减到 ${secA} 个——结构被改坏` };
  }
  if (a.length < b.length * 0.9) return { ok: false, reason: `正文缩水超 10%（${b.length}→${a.length} 字）` };
  return { ok: true };
}

// ═══ 2026-08-21 第3批复制：quiz / homework 的分诊、指令与校验 ═══════════════
//   与讲稿同一心智：机器能修的机器修（结构化 JSON patch），题目对错/任务取向归老师。

const QUIZ_FIXABLE = new Set(['missing-explanation', 'missing-answer', 'answer-invalid', 'no-source-page', 'dup-stem']);
const HW_FIXABLE = new Set(['missing-deliverables', 'missing-criteria', 'missing-minutes', 'minutes-out-of-range', 'CIT1']);
// 汇入总分诊表（isFixable 是 findings 标注的唯一来源）
QUIZ_FIXABLE.forEach((c) => FIXABLE_CODES.add(c));
HW_FIXABLE.forEach((c) => FIXABLE_CODES.add(c));
// 2026-08-22 二期：知识点覆盖缺口（INV9）在测验=补题、作业=补要求，可自动修
QUIZ_FIXABLE.add('INV9-coverage'); HW_FIXABLE.add('INV9-coverage');
// 题量增减 / 空壳 / 题干缺失 = 内容取向或需重生成，归老师
['too-few-questions', 'too-many-questions', 'empty-quiz', 'missing-stem', 'missing-options', 'empty-homework', 'missing-task-body']
  .forEach((c) => NEEDS_TEACHER_CODES.add(c));

function buildQuizCombinedInstruction(findings) {
  const fixable = (Array.isArray(findings) ? findings : []).filter((f) => QUIZ_FIXABLE.has(String(f.code)));
  if (!fixable.length) return { instruction: '', fixableCount: 0, skipped: findings || [] };
  const lines = fixable.map((f, i) => {
    const d = String(f.detail || '');
    switch (String(f.code)) {
      case 'missing-explanation': return `${i + 1}. ${d}——补写答案解析：说明为什么选该答案、对应课件哪一页的知识点。严禁编造数字。`;
      case 'missing-answer': return `${i + 1}. ${d}——补上参考答案（从题干与解析推导，不确定就按题目知识点给要点式答案）。`;
      case 'answer-invalid': return `${i + 1}. ${d}——把 correctAnswer 修正为选项中真正正确的 key（依据题干与解析判断）。`;
      case 'no-source-page': return `${i + 1}. ${d}——按题目知识点补上对应的课件页号 sourcePageNumber。`;
      case 'dup-stem': return `${i + 1}. ${d}——改写其中一题的题干表述（考点不变，问法换角度）。`;
      case 'INV9-coverage': return `${i + 1}. ${d}——为每个未覆盖的知识点新增 1 道题（题型按本套已有分布；带 options/correctAnswer/explanation/sourcePageNumber，解析要点明对应课件页），原有题目一字不动。`;
      default: return null;
    }
  }).filter(Boolean);
  const instruction = [
    '你是测验题修订助手。对下面的测验 JSON 执行以下修复（只修列出的问题，其他题目一字不动）：',
    ...lines, '',
    '铁律：题目数量、顺序、id 不变；保持 JSON schema（questions[{id,sourcePageNumber,type,stem,options,correctAnswer,explanation,difficulty,knowledgePoint}]）；',
    '只输出修改后的完整 JSON 对象（{"questions":[...]}），不要任何解释。',
  ].join('\n');
  return { instruction, fixableCount: fixable.length, skipped: (findings || []).filter((f) => !QUIZ_FIXABLE.has(String(f.code))) };
}

function buildHomeworkCombinedInstruction(findings, ctx = {}) {
  const fixable = (Array.isArray(findings) ? findings : []).filter((f) => HW_FIXABLE.has(String(f.code)));
  if (!fixable.length) return { instruction: '', fixableCount: 0, skipped: findings || [] };
  const hours = Number(ctx.hours) || 2;
  const lines = fixable.map((f, i) => {
    const d = String(f.detail || '');
    switch (String(f.code)) {
      case 'missing-deliverables': return `${i + 1}. ${d}——补写 deliverables：学生具体交什么（文件形式+数量+字数/规格）。`;
      case 'missing-criteria': return `${i + 1}. ${d}——补写 evaluationCriteria：怎么算合格（可检查的标准，不写"完成度高"类空话）。`;
      case 'missing-minutes': return `${i + 1}. ${d}——按任务量补上合理的 estimatedMinutes。`;
      case 'minutes-out-of-range': return `${i + 1}. ${d}——调整各任务 estimatedMinutes 使总量落在 ${hours * 30}-${hours * 60} 分钟（只调数字，不改任务内容）。`;
      case 'CIT1': return `${i + 1}. ${d}——把该〔来源〕的文件名改为素材池中真实文件名；确实无出处就删掉该引用标记，保留描述正文。`;
      case 'INV9-coverage': return `${i + 1}. ${d}——在最贴近的任务 description 里补上这些知识点的具体要求（或新增 1 个 ≤15 分钟的小任务，带 deliverables/evaluationCriteria/estimatedMinutes），其他任务不动。`;
      default: return null;
    }
  }).filter(Boolean);
  const instruction = [
    '你是课后作业修订助手。对下面的作业 JSON 执行以下修复（只修列出的问题，其他任务一字不动）：',
    ...lines, '',
    '铁律：任务数量、顺序、id 不变；保持 JSON schema（tasks[{id,type,title,description,deliverables,estimatedMinutes,knowledgePoints,evaluationCriteria}]）；',
    '只输出修改后的完整 JSON 对象（{"tasks":[...]}），不要任何解释。',
  ].join('\n');
  return { instruction, fixableCount: fixable.length, skipped: (findings || []).filter((f) => !HW_FIXABLE.has(String(f.code))) };
}

/** quiz 修后校验：题数不减、每题结构完整 */
function validatePatchedQuiz(beforeQs, parsed) {
  const qs = Array.isArray(parsed?.questions) ? parsed.questions : null;
  if (!qs) return { ok: false, reason: 'AI 未返回 questions 数组' };
  if (qs.length < (beforeQs || []).length) return { ok: false, reason: `题数从 ${(beforeQs || []).length} 减到 ${qs.length}` };
  const broken = qs.find((q) => !String(q?.stem || '').trim());
  if (broken) return { ok: false, reason: '存在缺题干的题——结构被改坏' };
  return { ok: true };
}

/** homework 修后校验：任务数不减、每任务标题描述完整 */
function validatePatchedHomework(beforeTasks, parsed) {
  const ts = Array.isArray(parsed?.tasks) ? parsed.tasks : null;
  if (!ts) return { ok: false, reason: 'AI 未返回 tasks 数组' };
  if (ts.length < (beforeTasks || []).length) return { ok: false, reason: `任务数从 ${(beforeTasks || []).length} 减到 ${ts.length}` };
  const broken = ts.find((t) => !String(t?.title || '').trim() || !String(t?.description || '').trim());
  if (broken) return { ok: false, reason: '存在缺标题/描述的任务——结构被改坏' };
  return { ok: true };
}

// ═══ 2026-08-21 第3批复制：video（微课方案）分诊/指令/校验 ═══════════════
const VIDEO_FIXABLE = new Set(['duration-out-of-range', 'narration-placeholder', 'prompt-empty', 'shot-prompt-mismatch', 'shot-over-15s']);   // F22：拆镜可修
VIDEO_FIXABLE.forEach((c) => FIXABLE_CODES.add(c));
VIDEO_FIXABLE.add('INV9-coverage');   // 2026-08-22 二期：微课漏知识点 → 补口播+分镜
['empty-video', 'missing-topic', 'no-lesson-tag'].forEach((c) => NEEDS_TEACHER_CODES.add(c));

function buildVideoCombinedInstruction(findings) {
  const fixable = (Array.isArray(findings) ? findings : []).filter((f) => VIDEO_FIXABLE.has(String(f.code)));
  if (!fixable.length) return { instruction: '', fixableCount: 0, skipped: findings || [] };
  const lines = fixable.map((f, i) => {
    const d = String(f.detail || '');
    switch (String(f.code)) {
      case 'duration-out-of-range': return `${i + 1}. ${d}——这是片头导入视频（F19 新口径）：调整/增补镜头使总时长落在 90-150 秒（每镜 ≤15 秒；storyboard 与 jimengPrompts 同 shotNumber 的 duration 同步改），口播随镜头补足，不足的从本节核心知识点展开，严禁编造。`;
      case 'narration-placeholder': return `${i + 1}. ${d}——把占位句替换为真实口播（从 videoTopic 与分镜画面展开，教师对学生口吻），严禁编造数字与案例。`;
      case 'prompt-empty': return `${i + 1}. ${d}——按该镜头 visualDescription/cameraAngle/lighting 补写即梦提示词（画面无文字，横屏 16:9，风格与其余镜头一致）。`;
      case 'INV9-coverage': return `${i + 1}. ${d}——为每个未覆盖的知识点在 narrationScript 里补 1-2 句，并对应新增/改写一个分镜（storyboard 与 jimengPrompts 同步、shotNumber 连续），总时长仍在 90-150 秒、每镜 ≤15 秒。`;
      case 'shot-prompt-mismatch': return `${i + 1}. ${d}——让 storyboard 与 jimengPrompts 一一对应：缺的按 shotNumber 补齐，多的删去，两数组长度一致。`;
      // F22：拆镜——AI 视频单段上限 15 秒，超限镜头拆成多个片段
      case 'shot-over-15s': return `${i + 1}. ${d}——把每个超过 15 秒的镜头拆成若干 ≤15 秒的片段：画面描述按动作/景别自然切分，对应口播文字同步切分到各片段，即梦提示词一片段一条；拆完 shotNumber 从 1 连续重排，storyboard 与 jimengPrompts 保持一一对应。`;
      default: return null;
    }
  }).filter(Boolean);
  const instruction = [
    '你是微课视频方案修订助手。对下面的方案 JSON 执行以下修复（只修列出的问题，其他内容一字不动）：',
    ...lines, '',
    '铁律：保持 schema（narrationScript/storyboard/jimengPrompts/shootingGuide/editingGuide/videoTopic）；分镜与提示词一一对应；总时长 90-150 秒、每镜 ≤15 秒；',
    '只输出修改后的完整 JSON 对象，不要任何解释。',
  ].join('\n');
  return { instruction, fixableCount: fixable.length, skipped: (findings || []).filter((f) => !VIDEO_FIXABLE.has(String(f.code))) };
}

/** video 修后校验：分镜数不减、分镜=提示词 */
function validatePatchedVideo(beforeShots, normalized) {
  const shots = Array.isArray(normalized?.storyboard) ? normalized.storyboard : null;
  const prompts = Array.isArray(normalized?.jimengPrompts) ? normalized.jimengPrompts : [];
  if (!shots) return { ok: false, reason: 'AI 未返回 storyboard' };
  if (shots.length < (beforeShots || []).length) return { ok: false, reason: `分镜从 ${(beforeShots || []).length} 个减到 ${shots.length}` };
  if (shots.length !== prompts.length) return { ok: false, reason: '修复后分镜与提示词仍不对应' };
  return { ok: true };
}

module.exports = {
  FIXABLE_CODES,
  NEEDS_TEACHER_CODES,
  QUIZ_FIXABLE,
  HW_FIXABLE,
  isFixable,
  needsTeacher,
  buildFixInstruction,
  buildCombinedInstruction,
  buildQuizCombinedInstruction,
  buildHomeworkCombinedInstruction,
  validatePatchedScript,
  validatePatchedQuiz,
  validatePatchedHomework,
  VIDEO_FIXABLE,
  buildVideoCombinedInstruction,
  validatePatchedVideo,
};
