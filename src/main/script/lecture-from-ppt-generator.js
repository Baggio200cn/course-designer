/**
 * lecture-from-ppt-generator.js — PPT 驱动的讲稿生成器（v4.2.0 Phase A'-5 新建）
 *
 * 背景：
 *   v4.2.0 工作流顺序改为 schedule → design → PPT → 讲稿 → video → report
 *   老师原话："讲稿是根据 PPT 来讲的，PPT 是根据教学设计来做的"
 *
 * 与 formal-generator.js 的区别：
 *   formal-generator：基于 ABC 草稿 / 模块知识点生成讲稿（v4.1.x lecture-based 流程）
 *   本生成器       ：基于已确认的 PPT 页面数组逐页生成口播稿（v4.2.0 design-first 流程）
 *
 * 输出契约（与 prompts/lecture-from-ppt.md 严格对齐）：
 *   一份 markdown 文档，含：
 *     # 标题
 *     ## 整节开场
 *     ## 【SLIDE-1】...
 *     ## 【SLIDE-2】...
 *     ...
 *     ## 【SLIDE-N】...
 *     ## 整节收束
 *
 * H 约束遵守：
 *   - H1: 不动 contracts.js
 *   - H3: 不在 quality.js 调用 AI
 *   - H5: prompt 在 prompts/lecture-from-ppt.md
 *   - H8: 不新增依赖
 *   - H12: 不绕过 prompt-assembler——本路径 systemPrompt 来自单文件 prompt，本身就是源治理
 */

const fs = require('fs');
const path = require('path');

const PROMPT_DIR = path.join(__dirname, '../../../prompts');

const { computeNarrationBudget, renderBudgetBlock } = require('../services/lecture-budget.service');

function loadPrompt(name) {
  return fs.readFileSync(path.join(PROMPT_DIR, `${name}.md`), 'utf8').trim();
}

// ── 把 PPT 页面数组序列化成给 AI 看的"逐页清单" ──────────────────────────
function _serializePptPagesForPrompt(pages = []) {
  if (!Array.isArray(pages) || pages.length === 0) return '（PPT 页面为空）';

  return pages.map((p, i) => {
    const idx = i + 1;
    const lines = [`### 【PPT-${idx}】${p.title || `第${idx}页`}（pageType：${p.pageType || '知识讲解'}）`];
    if (p.subtitle) lines.push(`副标题：${p.subtitle}`);
    if (Array.isArray(p.keyContent) && p.keyContent.length) {
      lines.push('要点：');
      p.keyContent.forEach((k) => lines.push(`  - ${k}`));
    }
    if (p.speakerNotes) lines.push(`讲者备注：${p.speakerNotes}`);
    if (p.dataPoint) lines.push(`关键数据：${p.dataPoint}`);
    if (p.caseExample) lines.push(`涉及案例：${p.caseExample}`);
    if (p.interactionPrompt) lines.push(`课堂互动：${p.interactionPrompt}`);
    if (p.sourceDesignSection || p.sourceSection) {
      lines.push(`对应教学设计字段：${p.sourceDesignSection || p.sourceSection}`);
    }
    return lines.join('\n');
  }).join('\n\n');
}

// 2026-09-28：五段法只用于广纺织——拿不到课程上下文，按设计产物标记选文案（广纺织/存量设计逐字不变）
const { designUsesFivePhase, phaseTerm } = require('../../shared/teaching-mode');

// ── 把教学设计上下文序列化成精简块 ──────────────────────────────────────
function _serializeDesignDigest(designContent = {}, lessonMeta = {}) {
  if (!designContent || typeof designContent !== 'object') return '';
  const lm = { ...(designContent.lessonMeta || {}), ...lessonMeta };
  const lines = [];

  lines.push(`节课：第 ${lm.lessonNumber || '?'} 节 · ${lm.topic || '本节课'}`);

  const obj = designContent.teachingObjectives || {};
  if (obj.knowledge?.length || obj.skill?.length || obj.emotion?.length) {
    lines.push('教学目标：');
    if (obj.knowledge?.length) lines.push(`  · 知识 → ${obj.knowledge.join('；')}`);
    if (obj.skill?.length) lines.push(`  · 技能 → ${obj.skill.join('；')}`);
    if (obj.emotion?.length) lines.push(`  · 素养 → ${obj.emotion.join('；')}`);
  }
  if (designContent.keyPoints?.length) lines.push(`重点：${designContent.keyPoints.join('；')}`);
  if (designContent.difficulties?.length) lines.push(`难点：${designContent.difficulties.join('；')}`);

  const phases = designContent.inClass?.phases || [];
  if (phases.length) {
    lines.push(`${phaseTerm(designUsesFivePhase(designContent))}节奏：`);
    phases.forEach((p) => {
      lines.push(`  · ${p.phase || ''}（${p.duration || ''}）`);
    });
  }
  if (designContent.ideologicalElements?.length) {
    lines.push(`思政元素：${designContent.ideologicalElements.join('；')}`);
  }
  // 簇D（Codex审计②）：注入权威事实块（学时/考核），讲稿不得自由编造这些数字
  try {
    const { extractLessonFacts, buildFactsPromptBlock } = require('../services/lesson-facts.service');
    const block = buildFactsPromptBlock(extractLessonFacts({ ...designContent, lessonMeta: lm }));
    if (block) lines.push('', block);
  } catch { /* facts 模块不可用则跳过 */ }
  return lines.join('\n');
}

// ── 从 AI 输出的 markdown 中切片 SLIDE 段落 ──────────────────────────────
function parseSlideSegments(markdown = '') {
  const text = String(markdown || '');
  // 匹配 ## 【SLIDE-N】... 章节，到下一个 ## 之前
  const segments = [];
  const re = /##\s*【SLIDE-(\d+)】([^\n]*)\n([\s\S]*?)(?=\n##\s|$)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    segments.push({
      slideNumber: Number(m[1]),
      heading: (m[2] || '').trim(),
      body: (m[3] || '').trim(),
    });
  }
  return segments;
}

// ── 覆盖率检查（讲稿质量门槛核心） ──────────────────────────────────────
function checkPptCoverage(markdown = '', pptPages = []) {
  const segments = parseSlideSegments(markdown);
  const slideNumbers = new Set(segments.map((s) => s.slideNumber));
  const expectedCount = pptPages.length;
  const missingSlides = [];
  const duplicateSlides = [];

  // 1. 检查每个 PPT 页是否都有对应 SLIDE
  for (let i = 1; i <= expectedCount; i++) {
    if (!slideNumbers.has(i)) missingSlides.push(i);
  }

  // 2. 检查是否有重复编号
  const seen = new Set();
  segments.forEach((s) => {
    if (seen.has(s.slideNumber)) duplicateSlides.push(s.slideNumber);
    seen.add(s.slideNumber);
  });

  // 3. 检查超出范围编号（如 PPT 只有 10 页，但讲稿出现 SLIDE-15）
  const outOfRange = segments
    .filter((s) => s.slideNumber > expectedCount || s.slideNumber < 1)
    .map((s) => s.slideNumber);

  // 4. 检查每个 SLIDE 段落长度
  const tooShort = segments.filter((s) => {
    const wordCount = s.body.replace(/\s+/g, '').length;
    return wordCount < 30;   // 少于 30 字基本是空话
  }).map((s) => s.slideNumber);

  return {
    expectedCount,
    actualCount: segments.length,
    missingSlides,
    duplicateSlides,
    outOfRange,
    tooShort,
    allCovered: missingSlides.length === 0 && duplicateSlides.length === 0 && outOfRange.length === 0,
    coverage: expectedCount > 0 ? (expectedCount - missingSlides.length) / expectedCount : 0,
  };
}

/**
 * 主入口：基于已确认的 PPT 页面数组生成对应讲稿
 *
 * @param {Object} params
 * @param {Object} params.aiClient — 必须含 chat(systemPrompt, userPrompt, ...) 方法
 * @param {Array} params.pptPages — 已确认的 PPT 页面数组（含 keyContent / speakerNotes 等）
 * @param {Object} [params.designContent] — 教学设计内容（用于上下文）
 * @param {Object} [params.lessonMeta] — 节课元信息
 * @param {string} params.courseName
 * @param {number} [params.totalHours]
 * @param {Object} [params.courseContext] — softwareTools / jobTargets / industryScenarios / learnerProfile
 * @param {string} [params.styleRubricText] — 老师风格 Rubric
 * @returns {Promise<{ script, coverage, raw, attemptLog }>}
 */
async function generateLectureFromPpt(params = {}) {
  const {
    aiClient,
    pptPages = [],
    designContent = null,
    lessonMeta = {},
    courseName = '课程',
    totalHours = 1,
    courseContext = {},
    styleRubricText = '',
    // 2026-05-17 v4.2.0：mode 切换
    //   'slide-by-slide' = 旧 PPT 页 1:1 逐页解说（不推荐，与原 v4.x 设计偏离）
    //   'full-script'    = 完整课堂讲稿（按 5 段法时间线，每章节 ≥800 字教师讲述）← 默认
    mode = 'full-script',
  } = params;

  if (!aiClient || (typeof aiClient.chat !== 'function' && typeof aiClient.chatJson !== 'function')) {
    throw new Error('未提供有效的 AI 客户端（需含 chat 或 chatJson 方法）');
  }
  if (!Array.isArray(pptPages) || pptPages.length === 0) {
    throw new Error('PPT 页面数组为空，无法生成 PPT 驱动讲稿');
  }

  // 2026-05-17 v4.2.0：按 mode 选 prompt
  const promptName = mode === 'full-script' ? 'lecture-full-script' : 'lecture-from-ppt';
  const systemPrompt = loadPrompt(promptName);
  const pptListBlock = _serializePptPagesForPrompt(pptPages);
  const designBlock = _serializeDesignDigest(designContent, lessonMeta);
  const _five = designUsesFivePhase(designContent);   // 2026-09-28：非广纺织设计不再要求按五段组织讲稿

  // ══════════════════════════════════════════════════════════════════════
  // 2026-08-06：讲稿字数由**教学设计的环节时长**推导，不再由 PPT 页数或全局常数决定。
  //   审计发现此前有三套互不相干的规则同时存在：
  //     · 本文件 totalHours * 1250        （按学时的常数）
  //     · prompts/lecture-from-ppt.md 每页 120-250 字（按 PPT 页数）
  //     · quality.js 2200-3000 字/学时     （又一个常数）
  //   三套都不看"这节课老师到底要讲多少分钟"。详见 lecture-budget.service.js 顶部注释。
  // ══════════════════════════════════════════════════════════════════════
  const _budget = computeNarrationBudget(designContent, {
    speakingRate: Number(params.speakingRate) || Number(courseContext.speakingRate) || undefined,
    lessonMinutes: Number(lessonMeta?.totalMinutes) || undefined,
  });
  const budgetBlock = renderBudgetBlock(_budget);

  const ctxLines = [];
  if (courseContext.softwareTools) ctxLines.push(`软件工具：${courseContext.softwareTools}`);
  if (courseContext.jobTargets) ctxLines.push(`岗位：${courseContext.jobTargets}`);
  if (courseContext.industryScenarios) ctxLines.push(`行业场景：${courseContext.industryScenarios}`);
  if (courseContext.learnerProfile) ctxLines.push(`学情：${courseContext.learnerProfile}`);

  // 2026-05-17 v4.2.0：3 路参考素材（URL / 上传文件 / 老师自由提示词）拼到 userPrompt
  const referenceContext = params.referenceContext || {};
  const refBlocks = [];
  if (referenceContext.urlContent) {
    refBlocks.push(`### URL 抓取参考资料（${referenceContext.urlSource || '老师提供'}）\n${String(referenceContext.urlContent).slice(0, 3000)}`);
  }
  if (referenceContext.uploadContent) {
    refBlocks.push(`### 老师上传的参考文件（${referenceContext.uploadFilename || ''}）\n${String(referenceContext.uploadContent).slice(0, 3000)}`);
  }
  if (referenceContext.freePrompt) {
    refBlocks.push(`### 老师自由提示词（必须遵守所有指令）\n${referenceContext.freePrompt}`);
  }
  const referenceBlock = refBlocks.length > 0 ? `\n## 老师补充的参考素材（必须在讲稿中真实引用）\n\n${refBlocks.join('\n\n')}\n` : '';

  // 模式 A：full-script（完整课堂讲稿，按 5 段法时间线）
  const userPromptFullScript = [
    `## 课程信息`,
    `- 课程名：${courseName}`,
    `- 学时：${totalHours} 节`,
    ctxLines.length ? `- 上下文：${ctxLines.join(' | ')}` : '',
    '',
    budgetBlock,
    designBlock ? (_five
      ? `## 教学设计完整内容（讲稿章节必须按 5 段法 phases 组织）\n${designBlock}`
      : `## 教学设计完整内容（讲稿章节必须按教学设计的各教学环节 phases 组织）\n${designBlock}`) : '',
    referenceBlock,
    styleRubricText ? `## 老师风格 Rubric（口播语气参考）\n${String(styleRubricText).slice(0, 1500)}` : '',
    '',
    `## PPT 确认稿摘要（讲稿在合适章节引用 "PPT 第 X 页"，**不要逐页解说**）`,
    pptListBlock,
    '',
    `## 输出要求`,
    _five
      ? `1. 严格按 5 段法（启-导入 / 授-讲授 / 创-实操 / 展-反馈 / 拓-总结）组织讲稿章节`
      : `1. 严格按教学设计里的各教学环节组织讲稿章节（环节名与顺序照搬 phases，不要改成固定分段模板）`,
    `2. 每章节含「教师讲述」（连续口播 400-1500 字）+「课堂动作附栏」（教师/学生动作列表）`,
    _budget.ok
      ? `3. **总字数目标 ${_budget.target} 字（区间 ${_budget.min}–${_budget.max}）** —— 依据上方字数预算，按环节分配，不足不许灌水`
      : `3. 教学设计未填各环节时长，无法精确定字数；请按内容深度写足，不要灌水（下限 ${Math.max(1000, totalHours * 900)} 字）`,
    `4. PPT 在合适位置引用（"这时切到 PPT 第 X 页"），不要逐页解说`,
    `5. URL/上传文件/自由提示词内容必须真正引用，不能空喊`,
    `6. 思政元素自然嵌入 1-2 处`,
  ].filter(Boolean).join('\n');

  // 模式 B：slide-by-slide（旧逐页解说模式，保留向后兼容）
  const userPromptSlideBySlide = [
    `## 课程信息`,
    `- 课程名：${courseName}`,
    `- 学时：${totalHours}`,
    ctxLines.length ? `- 上下文：${ctxLines.join(' | ')}` : '',
    '',
    budgetBlock,
    designBlock ? `## 教学设计上下文（节课目标 / 重难点 / ${phaseTerm(_five)}节奏）\n${designBlock}` : '',
    '',
    styleRubricText ? `## 老师风格 Rubric（口播语气参考）\n${String(styleRubricText).slice(0, 1500)}` : '',
    '',
    `## 已确认的 PPT 页面清单（共 ${pptPages.length} 页 · 讲稿必须一一对应）`,
    pptListBlock,
    '',
    `## 输出要求`,
    `1. 严格按 ${pptPages.length} 页 PPT 生成 ${pptPages.length} 个【SLIDE-N】段落`,
    `2. 编号从 1 到 ${pptPages.length} 递增、不跳号、不重号`,
    `3. 每个 SLIDE 段落必须含三要素：①过渡承接 ②核心讲解（念出 dataPoint / caseExample）③下页过渡`,
    `4. interactionPrompt 必须念给学生，不允许跳过`,
    `5. 整节开场 + 整节收束两段必须有，不计入 SLIDE 编号`,
  ].filter(Boolean).join('\n');

  const userPrompt = mode === 'full-script' ? userPromptFullScript : userPromptSlideBySlide;

  // 用 chat 接口生成（非 JSON）
  let rawText;
  if (typeof aiClient.chat === 'function') {
    rawText = await aiClient.chat({
      systemPrompt,
      userPrompt,
      temperature: 0.5,
      maxTokens: 16000,   // 2026-05-17 v4.2.0：full-script 模式需要 ≥5000 字 ≈ 10000+ tokens
    });
  } else {
    // 退而用 chatJson（包一层 wrapper）
    rawText = await aiClient.chatJson({
      systemPrompt: systemPrompt + '\n\n⚠ 本次输出 markdown 而非 JSON，但请保留段落结构',
      userPrompt,
      temperature: 0.5,
      maxTokens: 16000,   // 2026-05-17 v4.2.0：full-script 模式需要 ≥5000 字 ≈ 10000+ tokens
    });
  }

  const script = String(rawText || '').trim();
  const coverage = checkPptCoverage(script, pptPages);

  return {
    script,
    coverage,
    raw: rawText,
    attemptLog: [
      {
        attempt: 1,
        slideExpected: pptPages.length,
        slideActual: coverage.actualCount,
        missingCount: coverage.missingSlides.length,
        coverage: coverage.coverage,
      },
    ],
  };
}

// ── 自检 ────────────────────────────────────────────────────────────────
function selfCheck() {
  const checks = [];

  checks.push({
    name: 'prompts/lecture-from-ppt.md 可加载',
    pass: (() => {
      try { return loadPrompt('lecture-from-ppt').length > 200; } catch { return false; }
    })(),
  });

  checks.push({
    name: 'parseSlideSegments 切 5 段',
    pass: (() => {
      const md = `# Title
## 整节开场
开场
## 【SLIDE-1】封面
内容一
## 【SLIDE-2】路线图
内容二
## 【SLIDE-3】知识讲解
内容三
## 整节收束
收尾`;
      const segs = parseSlideSegments(md);
      return segs.length === 3 && segs[0].slideNumber === 1 && segs[2].slideNumber === 3;
    })(),
  });

  checks.push({
    name: 'checkPptCoverage 检出缺失页',
    pass: (() => {
      const md = `## 【SLIDE-1】a\nx\n## 【SLIDE-3】c\ny`;
      const pages = [{ title: 'a' }, { title: 'b' }, { title: 'c' }];
      const cov = checkPptCoverage(md, pages);
      return cov.missingSlides.length === 1 && cov.missingSlides[0] === 2 && !cov.allCovered;
    })(),
  });

  checks.push({
    name: 'checkPptCoverage 检出重复页',
    pass: (() => {
      const md = `## 【SLIDE-1】a\nx\n## 【SLIDE-1】a\ny\n## 【SLIDE-2】b\nz`;
      const pages = [{ title: 'a' }, { title: 'b' }];
      const cov = checkPptCoverage(md, pages);
      return cov.duplicateSlides.includes(1);
    })(),
  });

  checks.push({
    name: 'checkPptCoverage 全覆盖通过',
    pass: (() => {
      const md = `## 【SLIDE-1】a\n${'x'.repeat(50)}\n## 【SLIDE-2】b\n${'y'.repeat(50)}`;
      const pages = [{ title: 'a' }, { title: 'b' }];
      const cov = checkPptCoverage(md, pages);
      return cov.allCovered && cov.coverage === 1;
    })(),
  });

  checks.push({
    name: '_serializePptPagesForPrompt 含 keyContent / interactionPrompt',
    pass: (() => {
      const pages = [
        { title: '色彩三要素', pageType: '知识讲解', keyContent: ['色相', '明度'], dataPoint: 'F9 缓动', interactionPrompt: '小组讨论' },
      ];
      const out = _serializePptPagesForPrompt(pages);
      return out.includes('色彩三要素') && out.includes('色相') && out.includes('F9 缓动') && out.includes('小组讨论');
    })(),
  });

  return checks;
}


/**
 * generateLectureByPhase — 按教学环节分段生成逐字稿（2026-08-06 新增）
 *
 * 为什么不再一次生成整节：
 *   ① 量：2 学时理论课口播近 60 分钟 → 12000+ 字，单次调用会被 max_tokens 截断；
 *   ② 质：一次要写 12000 字时模型会摊薄注意力，每段都写得浅——
 *      这正是老师说的"拼凑感"。分段后每次只写 1000–5000 字，能写实。
 *   ③ 依据：每个环节该讲的教材内容不同，分段才能**按环节检索教材原文**。
 *
 * 反拼凑三件套：
 *   · 字数来自该环节时长（lecture-budget.service），不是常数、不是 PPT 页数
 *   · 内容来自按环节检索的教材原文（textbook-retrieval.service），并要求标注出处
 *   · 单环节失败不拖垮整节（记进 failures，其余环节照常产出）
 *
 * @returns {Promise<{script, phases, budget, failures, textbookUsed, error?}>}
 */
async function generateLectureByPhase(params = {}) {
  const {
    aiClient,
    designContent = null,
    lessonMeta = {},
    courseName = '课程',
    pptPages = [],
    courseMaterials = [],
    speakingRate,
    styleRubricText = '',
    teacherInstruction = '',
  } = params;

  if (!aiClient || typeof aiClient.chat !== 'function') {
    throw new Error('未提供有效的 AI 客户端（本模式需要 chat 方法）');
  }
  const budget = computeNarrationBudget(designContent, { speakingRate });
  if (!budget.ok) {
    return { script: '', phases: [], budget, failures: [], textbookUsed: false, error: budget.reason };
  }

  const systemPrompt = loadPrompt('lecture-phase');
  // ══ 2026-08-07 单位声明注入（刘老师：「在源头设定单位换算规则，不然 AI 后面自己都乱了」）══
  //   老师选了学校预设后，notebook 上带 termsPerYear/weeksPerTerm/sessionsPerWeek 等字段；
  //   把它们渲染成统一口径块放进 prompt 靠前位置。没选预设 → 块内明示「缺什么、禁止自行假设」。
  let _unitBlock = '';
  try {
    const { renderUnitBlock } = require('../services/unit-system.service');
    _unitBlock = renderUnitBlock({ units: params.units || {}, content: params.contentLevels || null });
  } catch (e) { /* 单位声明缺失不阻断讲稿生成 */ }
  const retrieval = require('../services/textbook-retrieval.service');
  const lm = Object.assign({}, (designContent && designContent.lessonMeta) || {}, lessonMeta);
  const keyPoints = (designContent && designContent.keyPoints) || [];
  const difficulties = (designContent && designContent.difficulties) || [];
  const phaseDefs = (designContent && designContent.inClass && designContent.inClass.phases) || [];

  const NL = String.fromCharCode(10);
  const out = [];
  const phases = [];
  const failures = [];
  let textbookUsed = false;
  let prevTail = '';

  for (const b of budget.breakdown) {
    // 找回该环节在教学设计里的完整定义（教师动作 / 学生动作 / 方法）
    const def = phaseDefs.find((p) => String((p && (p.phase || p.name)) || '').trim() === b.phase) || {};

    // 按**本环节**检索教材原文——不同环节要用的原文不一样
    const hit = await retrieval.retrieveForLessonAsync(courseMaterials, {
      topic: lm.topic || '',
      keyPoints,
      difficulties,
      phaseName: b.phase,
    }, { maxChars: Math.max(1200, Math.min(3000, b.chars)) });
    if (hit.ok) textbookUsed = true;

    const lines = [];
    if (teacherInstruction) {
      lines.push('## ⚠ 老师对上一版的修改要求（最高优先级，必须满足）', teacherInstruction, '');
    }
    if (_unitBlock) lines.push(_unitBlock, '');
    lines.push('## 本节信息');
    lines.push('- 课程：' + courseName);
    lines.push('- 第 ' + (lm.lessonNumber || '?') + ' 节：' + (lm.topic || ''));
    if (keyPoints.length) lines.push('- 重点：' + keyPoints.join('；'));
    if (difficulties.length) lines.push('- 难点：' + difficulties.join('；'));
    lines.push('');
    lines.push('## 本环节的字数约束（硬约束）');
    lines.push('- 环节：' + b.phase + '（' + b.minutes + ' 分钟）');
    lines.push('- 教师主讲占比 ' + b.ratio + ' → **口播 ' + b.talkMinutes + ' 分钟**（' + b.why + '）');
    lines.push('- **目标字数 ' + b.chars + ' 字**（可接受 '
      + Math.round(b.chars * 0.85) + ' – ' + Math.round(b.chars * 1.15) + '）');
    lines.push('');
    lines.push('## 本环节在教学设计里的安排');
    if (def.teacherActions) lines.push('- 教师活动：' + [].concat(def.teacherActions).join('；'));
    if (def.studentActions) lines.push('- 学生活动：' + [].concat(def.studentActions).join('；'));
    if (def.method) lines.push('- 教学方法：' + def.method);
    lines.push('');
    lines.push(hit.ok
      ? retrieval.renderTextbookBlock(hit, { phaseName: b.phase })
      : '（本环节没有检索到教材原文，按 system prompt 第 2 条处理）');
    lines.push('');
    if (pptPages.length) {
      lines.push('## 可引用的 PPT 页（在合适处写"切到 PPT 第 X 页"）');
      lines.push(_serializePptPagesForPrompt(pptPages).slice(0, 2000));
      lines.push('');
    }
    lines.push(prevTail
      ? '## 上一环节结尾（你要自然接上）' + NL + '…' + prevTail.slice(-200)
      : '（这是本节第一个环节，需要开场）');
    if (styleRubricText) {
      lines.push('', '## 老师口播风格参考', String(styleRubricText).slice(0, 800));
    }
    const userPrompt = lines.join(NL);

    try {
      const text = String(await aiClient.chat({
        systemPrompt,
        userPrompt,
        temperature: 0.5,
        // 目标字数 × 1.6 换算 token 并留余量；单环节封顶 8000，避免一段吃掉整个额度
        maxTokens: Math.min(8000, Math.max(1500, Math.round(b.chars * 1.6))),
      }) || '').trim();
      if (!text) throw new Error('返回为空');
      out.push(text);
      prevTail = text;
      phases.push({
        phase: b.phase,
        minutes: b.minutes,
        targetChars: b.chars,
        actualChars: text.replace(/\s/g, '').length,
        textbookPassages: hit.ok ? hit.passages.length : 0,
      });
    } catch (e) {
      failures.push({ phase: b.phase, error: e.message });
      // 失败环节留占位：老师要一眼看出缺哪段，而不是拿到一份"看起来完整实则少一段"的稿子
      out.push('### ' + b.phase + '（' + b.minutes + ' 分钟）' + NL + NL
        + '〔本环节生成失败：' + e.message + '。请单独重试。〕');
      phases.push({ phase: b.phase, minutes: b.minutes, targetChars: b.chars, actualChars: 0, failed: true });
    }
  }

  return { script: out.join(NL + NL), phases, budget, failures, textbookUsed };
}


module.exports = {
  generateLectureFromPpt,
  generateLectureByPhase,
  parseSlideSegments,
  checkPptCoverage,
  selfCheck,
  _internal: {
    loadPrompt,
    _serializePptPagesForPrompt,
    _serializeDesignDigest,
  },
};
