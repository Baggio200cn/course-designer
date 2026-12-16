/**
 * quiz.service.js — Step 5 在线测验生成（v4.3.3）
 *
 * 设计原则（H14 反模板化）：
 *   - 题量按本节学时定「整节课总量」（每 2 课时约 4 题，夹 [3,5]）——
 *     v4.3.3 老师反馈（2026-05-31）：一次课 80 分钟(2 课时) 3~5 题足够，
 *     旧"每页 1-2 题 × PPT 页数"会膨胀到 30 题，已废弃
 *   - 不硬编码"7 道题"等魔数；题量随学时，可被 options.totalQuestions 覆盖
 *   - AI prompt 显式说"基于 PPT 每页讲述要点出题，不允许编造没在 PPT/讲稿出现的事实"
 *
 * 输入：
 *   - pptOutline.pages: PPT 每页内容（title / keyContent / speakerNotes）
 *   - lectureScript: 对应节的正式讲稿（提供更丰富上下文）
 *   - lessonMeta: { lessonNumber, topic, chapter, theoryHours, practiceHours }
 *
 * 输出：QuizSet
 *   {
 *     metadata: { lessonNumber, topic, totalQuestions, generatedAt },
 *     questions: [
 *       {
 *         id, sourcePageNumber, type, // 'single' | 'multiple' | 'judge' | 'fill' | 'short_answer'
 *         stem,                       // 题干
 *         options?: [{ key, text }], // 单选/多选
 *         correctAnswer,              // 答案
 *         explanation,                // 解析
 *         difficulty,                 // 1-5
 *         knowledgePoint,             // 对应 PPT 页 title
 *       }
 *     ]
 *   }
 */

'use strict';

/**
 * 把「正式讲稿核心内容 + PPT 骨架」转成 AI 看的"出题素材"
 *
 * v4.3.3 老师反馈（2026-05-31）：在线测验题「一定要根据老师正式讲课稿的核心内容来制定，
 *   目的是精而不是多」。因此出题主依据 = 正式讲稿正文（放最前、给足篇幅）；
 *   PPT 每页骨架降级为「定位用途」——只用于把题目标到第几页(sourcePageNumber)，
 *   绝不为了"覆盖每一页"而硬凑题。
 */
function buildQuizSourceContext(pptPages = [], lectureScript = '') {
  const lines = [];
  // ① 出题主依据：老师正式讲课稿核心内容（放最前 + 给足篇幅）
  if (lectureScript) {
    const excerpt = String(lectureScript).slice(0, 8000);
    lines.push('═══【出题主依据】老师正式讲课稿正文（题目必须源自这里的核心内容，精选最关键知识点，宁精勿多）═══', '');
    lines.push(excerpt, '');
  } else {
    lines.push('（⚠ 本节暂无正式讲稿，只能依据 PPT 骨架出题；出题应仍以课堂讲授的核心知识点为准，不要逐页硬凑）', '');
  }
  // ② 定位骨架：PPT 每页（只用于标 sourcePageNumber，不作"覆盖每页"的出题指标）
  lines.push('═══【定位骨架】PPT 每页内容（仅用于把每题标到第几页 sourcePageNumber，不要为覆盖每页而出题）═══', '');
  pptPages.forEach((p) => {
    const keyContent = Array.isArray(p.keyContent)
      ? p.keyContent.filter(Boolean).join(' · ')
      : String(p.keyContent || '').split('\n').filter(Boolean).join(' · ');
    lines.push(`▶ P${p.pageNumber} 《${p.title || '未命名'}》`);
    if (keyContent) lines.push(`  要点：${keyContent.slice(0, 200)}`);
    if (p.speakerNotes) lines.push(`  讲述：${String(p.speakerNotes).slice(0, 150)}`);
    if (p.dataPoint) lines.push(`  数据：${String(p.dataPoint).slice(0, 100)}`);
    lines.push('');
  });
  return lines.join('\n');
}

/**
 * AI 生成测验题
 *
 * @param {Object} params
 * @param {Object} params.aiClient                  - 必填，已配置好的 ARK 客户端
 * @param {Object} params.lessonMeta                - { lessonNumber, topic, chapter, theoryHours, practiceHours }
 * @param {Array<Object>} params.pptPages           - PPT 每页内容数组
 * @param {string} params.lectureScript             - 对应节正式讲稿
 * @param {Object} [params.options]                 - { questionsPerPage, includeComprehensive }
 * @returns {Promise<{success, quizSet, error}>}
 */
async function generateQuizFromPpt({ aiClient, lessonMeta = {}, pptPages = [], lectureScript = '', options = {} , courseMaterials = [], courseFactsText = '' }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    return { success: false, error: 'aiClient 未配置或缺 chatJson 方法' };
  }
  if (!Array.isArray(pptPages) || pptPages.length === 0) {
    return { success: false, error: 'pptPages 为空，无法基于 PPT 骨架出题' };
  }

  const { totalQuestions, includeComprehensive } = resolveQuizCount(lessonMeta, options);
  const expectedQuestionCount = totalQuestions;
  const focusPage = Number(options.focusPageNumber || 0);
  const focus = focusPage ? pptPages.find(page => Number(page.pageNumber) === focusPage) : null;
  if (focusPage && !focus) {
    return { success: false, code: 'QUIZ_FOCUS_PAGE_MISSING', error: '所选测验依据页不存在，请刷新课件后重新选择。' };
  }

  const systemPrompt = [
    '你是职业教育课堂在线测验出题专家。',
    '出题原则（必须严格遵守）：',
    `1. 出题主依据是【老师正式讲课稿的核心内容】，从中精选最关键的知识点出题；PPT 骨架只用于把每题定位到第几页(sourcePageNumber)。整节课共出 ${totalQuestions} 道题。按本节已确认的课时和范围实施，每道题应有明确检测目标。`,
    includeComprehensive
      ? `2. 这 ${totalQuestions} 道题里最多含 1 道跨页综合题（sourcePageNumber 填 0）；其余覆盖本节最重要的知识点即可，不必覆盖每一页。`
      : `2. 题量很小，全部聚焦本节最核心的知识点，不必覆盖每一页。`,
    '3. 题型可在 单选 / 多选 / 判断 / 填空 / 简答 中灵活选用，不要求每种都出（题量小，优先考最核心知识点）。',
    '4. ❌ 严禁编造 PPT 和讲稿里没出现的事实、数据、案例。',
    '5. ❌ 严禁出"广州纺校 / 周老师 / 23 级"等专属信息（除非 PPT 明确出现）。',
    '6. 难度 1-5：1 容易记忆，3 理解应用，5 综合分析。',
    '7. 每题必须给出 explanation（解析），引用 PPT 第 X 页或讲稿哪段。',
    focus ? `8. 本次测验聚焦课件第 ${focusPage} 页《${focus.title}》的教学检测要求。每道题均须检验该页目标，sourcePageNumber 均填 ${focusPage}。` : '',
    '',
    '有本节已确认蓝图时，knowledgePoint 填本题实际检测的蓝图知识点原名。无法核实时留空。不得用选择题代替实操作品。',
    '输出格式（严格 JSON，不要任何 markdown 包装）：',
    '{',
    '  "questions": [',
    '    {',
    '      "id": "q1",',
    '      "sourcePageNumber": 1,',
    '      "type": "single",  // single | multiple | judge | fill | short_answer',
    '      "stem": "题干文本",',
    '      "options": [{"key":"A","text":"..."},{"key":"B","text":"..."}],  // 单选/多选必填，其他可省',
    '      "correctAnswer": "A",  // 多选用 "AC" 拼接 · 判断用 "对" / "错" · 填空写答案 · 简答给参考答案',
    '      "explanation": "本题答案来自 PPT 第 1 页的 XX 知识点",',
    '      "difficulty": 2,',
    '      "knowledgePoint": "服装产品传播的定义"',
    '    }',
    '  ]',
    '}',
  ].filter(Boolean).join('\n');

  // ══ 2026-08-07（B 项）：接教师备课空间。测验题目必须考真讲过/教材里有的知识点，素材是出题范围的边界。
  //   确定性检索（零 AI 筛选），逐段带出处；检索不到 → 不注入、不阻断（H14：不硬凑）。
  let _materialBlock = '';
  let supplied = [];
  try {
    const _retrieval = require('./textbook-retrieval.service');
    const _hit = await _retrieval.retrieveForLessonAsync(courseMaterials, {
      topic: String(lessonMeta.topic || ''),
      keyPoints: [], difficulties: [], phaseName: '',
      lessonNumber: Number(lessonMeta.lessonNumber) || 0,   // 2026-10-03 老师拍板 A：别节编号素材不参与
    }, { maxChars: 1800, purposes: ["content"] });
    if (_hit.ok && _hit.passages.length) {
      const NL = String.fromCharCode(10);
      _materialBlock = [
        '## 备课空间素材节选（本节相关，来自老师上传的资料）',
        ..._hit.passages.map((x) => '【' + x.source + ' · 第' + x.index + '段】' + x.text),
        '',
        '使用规则：具体数据/案例/知识点**优先从上面取**，用到即标注〔来源：文件名·第N段〕；',
        '上面没有的**不许自己补**——编出来的会带着"有依据"的假象混进产物。',
      ].join(NL);
      supplied = require('./product-lineage.service').suppliedPassages(courseMaterials, _hit.passages, { lessonNumber: Number(lessonMeta.lessonNumber) || 0 });
    }
  } catch (e) { if (require('./material-use-projection.service').isDecisionError(e)) throw e; console.warn('[quiz.service.js] 素材检索失败，按无素材继续：' + e.message); }

  const userPrompt = [
    _materialBlock,
    courseFactsText,   // 2026-08-21 INV8 课程级事实（平台/考核/身份只许引用）
    `【课程信息】`,
    `课程：${lessonMeta.topic || '未命名'} · 第 ${lessonMeta.lessonNumber || '?'} 节 · ${(lessonMeta.theoryHours || 0) + (lessonMeta.practiceHours || 0)} 学时`,
    lessonMeta.chapter ? `章节：${lessonMeta.chapter}` : '',
    '',
    `【出题要求】`,
    `整节课共 ${expectedQuestionCount} 道题（一次课精简题量，只考本节最核心知识点；不是每页都出题）`,
    '',
    buildQuizSourceContext(pptPages, lectureScript),
  ].filter(Boolean).join('\n');

  try {
    const raw = await aiClient.chatJson({
      systemPrompt,
      userPrompt,
      temperature: 0.4,
      maxTokens: 14000,
      responseFormat: true,
    });
    let parsed;
    try {
      parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
      // fallback: try to extract { ... } block
      const match = String(raw).match(/\{[\s\S]*\}/);
      if (!match) throw new Error('AI 返回不是有效 JSON');
      parsed = JSON.parse(match[0]);
    }
    const questions = Array.isArray(parsed?.questions) ? parsed.questions : [];
    if (questions.length === 0) {
      return { success: false, error: 'AI 返回 0 道题，请检查 PPT 是否有有效内容' };
    }
    // v4.3.3 Codex Round 10 P1.3：sourcePageNumber 必须有效（>=1 来自页 / =0 综合题）
    // 当前 prompt 已要求 AI 输出 sourcePageNumber，但 PPT artifact 现有确定性 pageNumber 后
    // 可在此校验，发现 AI 漏给时 warn（不阻断，因 0=综合题是合法值）
    const validPageNumbers = new Set(pptPages.map((p) => Number(p.pageNumber) || 0).filter((n) => n > 0));
    let invalidSourceCount = 0;
    questions.forEach((q) => {
      const n = Number(q.sourcePageNumber);
      if (n > 0 && validPageNumbers.size > 0 && !validPageNumbers.has(n)) {
        invalidSourceCount += 1;
      }
    });
    if (invalidSourceCount > 0) {
      console.warn(`[quiz.service] ⚠ ${invalidSourceCount} 道题的 sourcePageNumber 不在 PPT 页范围内（valid: ${[...validPageNumbers].join(',')}）`);
    }
    // 规范化每道题
    if (focus && questions.some(q => Number(q.sourcePageNumber) !== focusPage)) {
      return { success: false, code: 'QUIZ_FOCUS_PAGE_MISMATCH', error: `AI 返回的测验含非第 ${focusPage} 页题目，请重新生成后审阅。` };
    }
    const normalized = questions.map((q, idx) => ({
      id: String(q.id || `q${idx + 1}`),
      // G10（2026-07-06 差距引擎首跑抓到）：越界页码不再照单入库——降级为 0（跨页综合题的既有语义），
      //   杜绝老师端"来自第 X 页"死链；不编造有效页码。上面的 console.warn 保留（引擎收割用）。
      sourcePageNumber: (() => {
        const n = Number(q.sourcePageNumber) || 0;
        if (n > 0 && validPageNumbers.size > 0 && !validPageNumbers.has(n)) return 0;
        return n;
      })(),
      type: ['single', 'multiple', 'judge', 'fill', 'short_answer'].includes(q.type) ? q.type : 'single',
      stem: String(q.stem || '').trim(),
      options: Array.isArray(q.options) ? q.options.map((o) => ({
        key: String(o.key || '').trim(),
        text: String(o.text || '').trim(),
      })) : [],
      correctAnswer: String(q.correctAnswer || '').trim(),
      explanation: String(q.explanation || '').trim(),
      difficulty: Math.max(1, Math.min(5, Number(q.difficulty) || 2)),
      knowledgePoint: String(q.knowledgePoint || '').trim(),
    })).filter((q) => q.stem.length > 0);

    const quizSet = {
      metadata: {
        lessonNumber: lessonMeta.lessonNumber,
        topic: lessonMeta.topic,
        chapter: lessonMeta.chapter,
        totalQuestions: normalized.length,
        generatedAt: new Date().toISOString(),
      },
      questions: normalized,
    };
    // v4.3.3 Codex Round 10 P1.2：统一返回结构 { success, data: { product } }
    // 老 `result.quizSet` 字段保留作 legacy alias 兼容（v4.4.0 可删）
    return {
      success: true,
      data: { product: quizSet, quizSet, raw: '' },
      quizSet, supplied,
    };
  } catch (err) {
    return { success: false, error: `AI 出题失败：${err.message}` };
  }
}

/**
 * resolveQuizCount — 计算「整节课」测验题量（v4.3.3 老师反馈 2026-05-31）
 *
 * 背景：旧模型 "每页 1-2 题 × PPT 页数 + 2-3 综合题" 会让一次课出到 30 题，严重超量。
 *   老师明确：一次课 80 分钟(2 课时) 3~5 题足够。改为按「本节学时」定总量，不随 PPT 页数膨胀。
 *
 * 规则：
 *   - options.totalQuestions 显式给定 → 直接用（≥1，老师/调用方说了算）
 *   - 否则按学时折算：每 2 课时约 perTwoPeriods 题（兼容旧 questionsPerPage：折算成 ×2），
 *     默认每 2 课时 4 题；缺学时按一次课 2 课时兜底；最终夹在 [3, 5]，杜绝 30 题超量。
 *   - includeComprehensive：题量 ≥4 才允许最多 1 道跨页综合题。
 *
 * @param {{theoryHours?:number, practiceHours?:number}} lessonMeta
 * @param {{totalQuestions?:number, questionsPerPage?:number}} options
 * @returns {{totalQuestions:number, includeComprehensive:boolean}}
 */
function resolveQuizCount(lessonMeta = {}, options = {}) {
  const hours = (Number(lessonMeta.theoryHours) || 0) + (Number(lessonMeta.practiceHours) || 0);
  const periods = hours > 0 ? hours : 2;             // 缺学时按一次课 2 课时兜底
  const explicitTotal = Number(options.totalQuestions) > 0 ? Math.round(Number(options.totalQuestions)) : 0;
  const perTwoPeriods = Number(options.questionsPerPage) > 0 ? Math.round(Number(options.questionsPerPage) * 2) : 4;
  const totalQuestions = explicitTotal > 0
    ? Math.max(1, explicitTotal)
    : Math.max(3, Math.min(5, Math.round(periods / 2 * perTwoPeriods)));
  return { totalQuestions, includeComprehensive: totalQuestions >= 4 };
}

module.exports = {
  generateQuizFromPpt,
  buildQuizSourceContext,
  resolveQuizCount,
};
