function nonEmpty(value) {
  return String(value || '').trim();
}

function headingCount(text) {
  return String(text || '')
    .split(/\r?\n/)
    .filter((line) => /^##?\s+|^【.+】$/.test(String(line || '').trim()))
    .length;
}

function effectiveCharCount(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

function repeatedGreetingCount(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => String(line || '').trim())
    .filter((line) => /大家好|同学们好|欢迎来到今天的课堂/.test(line))
    .length;
}

// Phase-7.7 B9（2026-04-29）：行首"教师讲述/课堂动作"标记识别 helper
// 修复 AI 用 markdown 标题（### 教师讲述：）输出时 narrationCharCount=0 的根因。
// 兼容 4 种格式：
//   "教师讲述："              ← 老格式 / fallback 文本
//   "教师讲述:"                ← 半角冒号
//   "### 教师讲述"             ← AI 实际输出（H3 标题，无冒号）
//   "### 教师讲述："           ← AI 实际输出（H3 标题 + 全角冒号）
//   "## 教师讲述："            ← 也兼容 H2
function isSpokenLineMarker(line) {
  const t = String(line || '').trim();
  // 老格式：行首直接 + 必有冒号
  if (/^教师讲述[:：]/.test(t)) return true;
  // 新格式：markdown 标题（1-4 个 #）+ 教师讲述 + 冒号可选 + 独占一行
  if (/^#{1,4}\s+教师讲述\s*[:：]?\s*$/.test(t)) return true;
  // 2026-08-20 修「第4节当前约0字」误报：生产讲稿真实格式是 **教师讲述：**（粗体独占一行），
  //   三种标记都不认它 → 口播字数一直统计成 0。真实产物长什么样，统计器就得认什么样。
  if (/^\*{1,2}教师讲述\s*[:：]?\s*\*{0,2}$/.test(t)) return true;
  return false;
}
function isActionLineMarker(line) {
  const t = String(line || '').trim();
  if (/^课堂动作/.test(t)) return true;
  if (/^#{1,4}\s+课堂动作/.test(t)) return true;
  if (/^\*{1,2}课堂动作/.test(t)) return true;   // **课堂动作附栏：** 粗体格式
  return false;
}
// 章节标题判断（H1/H2，不含 H3——H3 留给"教师讲述/课堂动作"标记）
function isSectionLineMarker(line) {
  const t = String(line || '').trim();
  return /^#{1,2}\s+/.test(t) || /^【.+】$/.test(t);
}

function teacherNarrationCharCount(text) {
  // 2026-10-04 专题讲义（没有「教师讲述」标记）：整篇正文就是口播，按正文计（不含标题 / 文末出处）——格式判定唯一实现 shared/lecture-format
  const lf = require('../../shared/lecture-format');
  if (lf.isTopicLecture(text)) return lf.bodyCharCount(text);
  const lines = String(text || '').split(/\r?\n/);
  const parts = [];
  let mode = '';
  lines.forEach((line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    if (isSectionLineMarker(trimmed)) {
      mode = '';
      return;
    }
    if (isSpokenLineMarker(trimmed)) {
      mode = 'spoken';
      return;
    }
    if (isActionLineMarker(trimmed)) {
      mode = 'actions';
      return;
    }
    if (mode === 'spoken') parts.push(trimmed.replace(/^[-*•]\s*/, ''));
  });
  return parts.join('').replace(/\s+/g, '').length;
}

function hasLectureStructure(text) {
  const normalized = String(text || '');
  // B9 续：AI 用 `### 教师讲述`（无冒号）输出时，原 /教师讲述[:：]/ 要求冒号会误判为缺结构。
  // 改为：只要文本里出现"教师讲述"+"课堂动作"+"课堂练习"+"总结收束"四个关键词即可。
  return /^#\s+.+/m.test(normalized)
    && /教师讲述/.test(normalized)
    && /课堂动作/.test(normalized)
    && /课堂练习/.test(normalized)
    && /总结收束/.test(normalized);
}

function duplicateActionCount(text) {
  const lines = String(text || '').split(/\r?\n/);
  const actions = [];
  let mode = '';
  lines.forEach((line) => {
    const trimmed = String(line || '').trim();
    // B9：用统一的 helper（同时识别 markdown 标题前缀）
    if (isSpokenLineMarker(trimmed)) { mode = 'spoken'; return; }
    if (isActionLineMarker(trimmed)) { mode = 'action'; return; }
    if (isSectionLineMarker(trimmed)) { mode = ''; return; }
    if (mode === 'action' && trimmed) {
      actions.push(trimmed.replace(/^[-*•]\s*/, '').trim());
    }
  });
  const seen = new Map();
  let dupes = 0;
  actions.forEach((a) => {
    const key = a.replace(/\s+/g, '');
    if (seen.has(key)) dupes++;
    else seen.set(key, true);
  });
  return dupes;
}

function duplicateKnowledgePointCount(text) {
  const lines = String(text || '').split(/\r?\n/);
  const narrations = [];
  let mode = '';
  lines.forEach((line) => {
    const trimmed = String(line || '').trim();
    // B9：统一的标记识别 helper
    if (isSpokenLineMarker(trimmed)) { mode = 'spoken'; return; }
    if (isActionLineMarker(trimmed)) { mode = 'action'; return; }
    if (isSectionLineMarker(trimmed)) { mode = ''; return; }
    if (mode === 'spoken' && trimmed) narrations.push(trimmed);
  });
  const fullText = narrations.join(' ');
  const sentences = fullText.split(/[。！？]/).filter(Boolean);
  const seen = new Map();
  let dupes = 0;
  sentences.forEach((s) => {
    const key = s.replace(/\s+/g, '').substring(0, 20);
    if (key.length < 8) return;
    if (seen.has(key)) dupes++;
    else seen.set(key, true);
  });
  return dupes;
}

function transitionWordCoverage(text) {
  const required = ['首先', '接着', '因此', '最后'];
  const found = required.filter((w) => String(text || '').includes(w));
  return { total: required.length, found: found.length, missing: required.filter((w) => !found.includes(w)) };
}

function questionDensity(text) {
  const questions = String(text || '').match(/[？?]/g) || [];
  return questions.length;
}

function garbageSentenceCount(text) {
  const patterns = [
    /大家好，欢迎来到今天的课堂/g,
    /这一段先把.*讲透/g,
    /第\s*\d+\s*段必须/g,
  ];
  let count = 0;
  patterns.forEach((p) => { count += (String(text || '').match(p) || []).length; });
  return count;
}

/**
 * 返回触发垃圾模板句检测的详细信息，用于向用户展示具体问题和修改建议
 * @returns {{ text: string, fix: string }[]}
 */
function findGarbageSentenceDetails(text) {
  const PATTERNS = [
    {
      re: /大家好，欢迎来到今天的课堂/g,
      fix: '在"讲稿补充要求"中写：开场不要使用"大家好，欢迎来到今天的课堂"，请用具体情境或问题切入代替。'
    },
    {
      re: /这一段先把.*讲透/g,
      fix: '在"讲稿补充要求"中写：删除"这一段先把……讲透"类写作指令，直接呈现讲述内容。'
    },
    {
      re: /第\s*\d+\s*段必须/g,
      fix: '在"讲稿补充要求"中写：删除"第X段必须……"类段落编写指令，直接生成对应段落内容。'
    }
  ];
  const details = [];
  PATTERNS.forEach(({ re, fix }) => {
    const matches = String(text || '').match(re) || [];
    matches.forEach((m) => details.push({ text: m, fix }));
  });
  return details;
}

// ═══ 2026-08-18 第4节审计固化：三条确定性断言（时长账 / 数字锚点 / 专名唯一）═══
//   来源：真实翻车句审计——"损失几十万"素材无据、P13"课程实训平台"vs P9/P14"学习通"、
//   各页时长合计 109 分钟 > 2 学时额定 90 分钟。全部零 AI（H3）。

/** 从讲稿解析"（约 X 分钟）"页级时长账 */
function pageMinutesLedger(text) {
  const matches = [...String(text || '').matchAll(/（约\s*(\d+(?:\.\d+)?)\s*分钟）/g)];
  const mins = matches.map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n > 0);
  return { count: mins.length, sum: mins.reduce((s, n) => s + n, 0) };
}

/** 阿拉伯数字 → 常见中文数字写法（锚点比对用；素材写"两周"讲稿写"2周"要认账）*/
function chineseNumVariants(numStr) {
  const MAP = { 1: ['一'], 2: ['二', '两'], 3: ['三'], 4: ['四'], 5: ['五'], 6: ['六'], 7: ['七'], 8: ['八'], 9: ['九'], 10: ['十'] };
  return MAP[Number(numStr)] || [];
}

/**
 * 风险数字锚点检查：金额（万/亿/元）、百分比、时长（周/年）类数字，
 * 必须能在上游文本（素材池 + 设计文档）中找到同数字+同单位的出处，找不到=疑似编造。
 * 分钟/学时/分数/页码等课堂常规数字不在风险类，避免误报刷屏。
 */
function unanchoredRiskNumbers(script, anchorText) {
  const text = String(script || '');
  let anchor = String(anchorText || '');
  if (!anchor) return [];
  // 2026-08-25 F15②：比例展开锚——素材写「3:5:2」讲稿展开成 30%/50%/20% 是有据转述。
  //   锚文本中 a:b:c（半/全角冒号）：三数和=10 → 各×10 为百分比；和=100 → 原值即百分比。
  //   32节死循环误报实证（素材含 3:5:2，50%/20% 被判无据）。
  {
    const ratioAnchors = [];
    for (const m of anchor.matchAll(/(\d{1,3})\s*[:：]\s*(\d{1,3})\s*[:：]\s*(\d{1,3})/g)) {
      const nums = [Number(m[1]), Number(m[2]), Number(m[3])];
      const sum = nums[0] + nums[1] + nums[2];
      if (sum === 10) ratioAnchors.push(...nums.map((x) => `${x * 10}%`));
      else if (sum === 100) ratioAnchors.push(...nums.map((x) => `${x}%`));
    }
    if (ratioAnchors.length) anchor += '\n' + ratioAnchors.join(' ');
  }
  const found = [];
  const RISK = [
    /(\d+(?:\.\d+)?)\s*(万|亿|元|美元)/g,
    /(\d+(?:\.\d+)?)\s*(%|％)/g,
    /(\d+)\s*(周|年)/g,
  ];
  // "几十万/上百万"类模糊金额：无具体数字可锚，只要素材没有同词就算无据
  for (const vague of ['几十万', '上百万', '数百万', '几百万', '上千万']) {
    if (text.includes(vague) && !anchor.includes(vague)) found.push(vague);
  }
  for (const re of RISK) {
    for (const m of [...text.matchAll(re)]) {
      const [whole, num, unit] = m;
      const unitNorm = unit === '％' ? '%' : unit;
      const candidates = [
        `${num}${unitNorm}`, `${num} ${unitNorm}`,
        ...(unitNorm === '%' ? [`${num}％`, `${num} ％`] : []),
        ...chineseNumVariants(num).map((c) => `${c}${unitNorm}`),
      ];
      // 百分比特例：设计文档存结构化权重字段（"weight":30 / 权重 30）不带 % 号——
      //   2026-08-18 错判教训：30/45/25 被误报编造，实际在 design.assessment 里
      if (unitNorm === '%') candidates.push(`"weight":${num}`, `"weight": ${num}`, `权重 ${num}`, `weight: ${num}`);
      // "总权重100%"是各维度权重的合计口径——锚文本存在结构化权重字段即放行
      if (unitNorm === '%' && num === '100' && /"weight"\s*:|权重 \d/.test(anchor)) continue;
      // 年份特例：素材常写"（1999）"不带"年"字——4 位年份裸数字在锚文本出现即算有据
      if (unitNorm === '年' && /^(19|20)\d{2}$/.test(num) && anchor.includes(num)) continue;
      if (!candidates.some((c) => anchor.includes(c))) found.push(whole.trim());
    }
  }
  return [...new Set(found)];
}

/** 平台专名唯一性：同一份讲稿里出现两个以上不同的提交/学习平台名 = 跨页漂移 */
const PLATFORM_NAME_VOCAB = [
  '学习通', '超星', '职教云', '智慧职教', '雨课堂', '蓝墨云班课', '课堂派', '云课堂',
  '课程实训平台', '实训平台', '课程平台',
];
function distinctPlatformNames(text) {
  const s = String(text || '');
  let hits = PLATFORM_NAME_VOCAB.filter((name) => s.includes(name));
  // 子串去重：命中"课程实训平台"时不再单算"实训平台"
  hits = hits.filter((a) => !hits.some((b) => b !== a && b.includes(a)));
  return hits;
}

function validateLectureStage(lectureData = {}, options = {}) {
  const requireFinal = Boolean(options.requireFinal);
  const totalHours = Number(options.totalHours) || 1;
  // 2026-08-06：字数区间优先用**教学设计推导的预算**（口播分钟 × 语速），
  //   而不是 2200-3000 字/学时 这个全局常数——同样是 2 学时，
  //   纯理论课教师主讲近 60 分钟、实训课只有 20 分钟，用同一个区间必然两头都不对。
  //   options.designContent 由调用方传入；传不到时回落旧常数（向后兼容，不炸）。
  let minNarration = Math.round(2000 * totalHours);   // 2026-08-21 老师拍板放宽（原2200）
  let maxNarration = Math.round(3000 * totalHours);
  let narrationBudget = null;
  if (options.designContent) {
    try {
      const { computeNarrationBudget } = require('../services/lecture-budget.service');
      const b = computeNarrationBudget(options.designContent, { speakingRate: options.speakingRate });
      if (b.ok) { narrationBudget = b; minNarration = b.min; maxNarration = b.max; }
    } catch (_) { /* 预算算不出来就用旧常数，不阻断 */ }
  }
  // 2026-10-04 专题讲义（课后可当文章读）：没有「教师讲述 / 课堂动作」结构是格式本身，不是缺陷；
  //   篇幅按每学时 2000–4500 字（生成端目标 3000/学时，见 lecture-topic.service.charBudget），不按口播分钟预算卡
  const isTopicLecture = require('../../shared/lecture-format').isTopicLecture(lectureData && lectureData.finalScript);
  if (isTopicLecture) { minNarration = Math.round(2000 * totalHours); maxNarration = Math.round(4500 * totalHours); }
  const errors = [];
  const warnings = [];
  const reviewReasons = [];
  const drafts = lectureData && typeof lectureData.drafts === 'object' ? lectureData.drafts : {};
  const draftChecks = ['a', 'b', 'c'].reduce((acc, key) => {
    const text = nonEmpty(drafts[key]);
    acc[key] = {
      hasContent: Boolean(text),
      hasStructure: hasLectureStructure(text),
      narrationChars: teacherNarrationCharCount(text)
    };
    return acc;
  }, {});
  const draftCount = ['a', 'b', 'c'].filter((key) => nonEmpty(drafts[key])).length;
  const finalScript = nonEmpty(lectureData.finalScript);
  const finalCharCount = effectiveCharCount(finalScript);
  const finalNarrationCharCount = teacherNarrationCharCount(finalScript);
  const greetingCount = repeatedGreetingCount(finalScript);
  const dupActions = duplicateActionCount(finalScript);
  const dupKnowledge = duplicateKnowledgePointCount(finalScript);
  const transitions = transitionWordCoverage(finalScript);
  const questions = questionDensity(finalScript);
  const garbageCount = garbageSentenceCount(finalScript);
  const garbageDetails = garbageCount > 0 ? findGarbageSentenceDetails(finalScript) : [];
  const leakedMetaPatterns = [
    /这一段先把/,
    /第\s*\d+\s*段必须/,
    /写作要求/,
    /风格提醒/,
    /目标聚焦/,
    /任务起点/,
    /时间[:：]/,
    /教师示范/,
    /板书关键词/,
    /课堂检查重点/,
    /常用.+带课堂/,
    /经常用.+带课堂/,
    /开场必须包含/,
    /结尾必须/
  ].filter((pattern) => pattern.test(finalScript));

  if (isTopicLecture) { /* 专题讲义一步出稿，没有 A/B/C 候选稿，不报候选稿类提醒 */ } else if (draftCount === 0) warnings.push('讲稿 A/B/C 草稿尚未生成');
  else if (draftCount < 3) {
    warnings.push('讲稿 A/B/C 草稿未全部生成');
    reviewReasons.push('讲稿草稿未完整生成，建议补齐后再确认正式稿。');
  }
  ['a', 'b', 'c'].forEach((key) => {
    if (isTopicLecture || !draftChecks[key].hasContent) return;
    if (!draftChecks[key].hasStructure) {
      warnings.push(`${key.toUpperCase()} 稿缺少完整讲稿结构`);
      reviewReasons.push(`当前 ${key.toUpperCase()} 稿仍不像完整候选讲稿，建议重新生成后再选稿。`);
    }
    if (draftChecks[key].narrationChars > 0 && draftChecks[key].narrationChars < 1000) {
      warnings.push(`${key.toUpperCase()} 稿教师讲述字数偏少（当前约 ${draftChecks[key].narrationChars} 字）`);
      reviewReasons.push(`当前 ${key.toUpperCase()} 稿内容过少（不足1000字），建议重新生成。`);
    }
    if (draftChecks[key].narrationChars > 4000) {
      warnings.push(`${key.toUpperCase()} 稿教师讲述字数偏多（当前约 ${draftChecks[key].narrationChars} 字）`);
      reviewReasons.push(`当前 ${key.toUpperCase()} 稿字数较多，正式稿合成时会自动压缩到目标区间。`);
    }
  });
  if (!nonEmpty(lectureData.selectedDraft)) warnings.push('尚未选择基础稿');

  if (requireFinal && !finalScript) {
    errors.push('正式讲稿不能为空');
  } else if (!finalScript) {
    warnings.push('正式讲稿尚未生成');
  } else {
    // B9 续：AI 用 `### 教师讲述`（无冒号）输出时，原 /教师讲述[:：]/ 要求冒号会误判为缺结构。
    // 改为只检查关键词存在（"教师讲述" + "课堂动作"），冒号可选。
    if (!isTopicLecture && (!/教师讲述/.test(finalScript) || !/课堂动作/.test(finalScript))) {
      const message = '正式讲稿缺少”教师讲述 / 课堂动作”结构';
      if (requireFinal) errors.push(message);
      else warnings.push(message);
      reviewReasons.push('正式讲稿结构不完整，建议人工检查课堂执行表达。');
    }
    // 2026-05-16 v4.1.4：章节数阈值按学时动态调整
    //   Phase-9 引入"按节课讲稿"后，单节课 1-4 学时讲稿原本 6 章节门槛过严
    //   重新标定：1-2 学时 ≥ 3 章节；3 学时 ≥ 4 章节；4 学时 ≥ 5 章节；≥ 5 学时 ≥ 6 章节
    const minHeadings = totalHours <= 2 ? 3
      : totalHours <= 3 ? 4
      : totalHours <= 4 ? 5
      : 6;
    if (headingCount(finalScript) < minHeadings) {
      const message = `正式讲稿章节偏少（${totalHours}学时建议≥${minHeadings}章节），可能没有形成完整课堂流程`;
      if (requireFinal) errors.push(message);
      else warnings.push(message);
      reviewReasons.push(`正式讲稿章节结构偏弱（${totalHours}学时建议≥${minHeadings}章节），建议人工确认开场、模块、练习、总结是否齐全。`);
    }
    // 吕老师0609视频修复：多节聚合时不再报"28学时建议61600-84000字"这种老师看不懂的巨数。
    //   传入 perLessonBreakdown=[{lessonNumber, hours, narrationChars}] 时 → 按节校验、点名哪一节偏少；
    //   未传（单节生成/旧调用方）→ 维持原聚合口径，完全向后兼容。
    const perLesson = Array.isArray(options.perLessonBreakdown) ? options.perLessonBreakdown.filter((l) => l && Number(l.hours) > 0) : [];
    if (perLesson.length > 0) {
      const shortLessons = perLesson
        .map((l) => ({
          ln: Number(l.lessonNumber) || 0,
          hours: Number(l.hours),
          chars: Number(l.narrationChars) || 0,
          min: Math.round(2000 * Number(l.hours)),   // 2026-08-21 同步放宽
          max: Math.round(3000 * Number(l.hours))
        }))
        .filter((l) => l.chars < l.min);
      if (shortLessons.length) {
        const detail = shortLessons
          .map((l) => `第${l.ln}节(${l.hours}学时)当前约${l.chars}字、建议${l.min}-${l.max}字`)
          .join('；');
        warnings.push(`部分节次讲稿口播偏少：${detail}`);
        reviewReasons.push(`有 ${shortLessons.length} 节讲稿口播量偏少（${detail}），建议人工补充或重新生成对应节。`);
      }
    } else if (finalNarrationCharCount < minNarration) {
      // Phase-7.7 P0-A 修复（H10 / R6 精神）：字数严重不足升 error 触发 pauseAgent；轻微不足保持 warning
      // 严重阈值：< 70% minNarration（与 retry-loop.isAcceptable 同口径，保证两层校验一致）
      const severelyShort = finalNarrationCharCount < minNarration * 0.7;
      const message = `正式讲稿教师讲述字数${severelyShort ? '严重' : ''}偏少（当前约 ${finalNarrationCharCount} 字，${totalHours}学时建议≥${minNarration}字）`;
      if (severelyShort && requireFinal) {
        errors.push(message);   // confirm 阶段严重不足直接阻塞，让 Agent 走 pauseAgent
      } else {
        warnings.push(message);
      }
      reviewReasons.push(`正式讲稿教师口播量偏少（${totalHours}学时建议${minNarration}-${maxNarration}字），建议人工补充或重新生成。`);
    }
    if (finalNarrationCharCount > maxNarration) {
      // 字数超标：超标 30% 以上升 error，否则 warning
      const severelyLong = finalNarrationCharCount > maxNarration * 1.3;
      const message = `正式讲稿教师讲述字数${severelyLong ? '严重' : ''}偏多（当前约 ${finalNarrationCharCount} 字，${totalHours}学时建议≤${maxNarration}字）`;
      if (severelyLong && requireFinal) {
        errors.push(message);
      } else {
        warnings.push(message);
      }
      reviewReasons.push(`正式讲稿教师口播量超出建议范围，可适当精简。`);
    }
    if (/教师讲述[:：]\s*\n\s*-\s*/.test(finalScript)) {
      const message = '正式讲稿教师讲述仍是逐条短句，尚未整理为正文段落';
      if (requireFinal) errors.push(message);
      else warnings.push(message);
      reviewReasons.push('正式讲稿讲述区仍偏提词卡，建议整理为连续段落。');
    }
    if (leakedMetaPatterns.length) {
      const message = '正式讲稿仍包含元提示或执行说明，未完全清洗成教师口播';
      if (requireFinal) errors.push(message);
      else warnings.push(message);
      reviewReasons.push('正式讲稿混入了写作提示或执行元语句，建议人工复核。');
    }
    if (greetingCount > 1) {
      const message = `正式讲稿开场寒暄重复（检测到 ${greetingCount} 处问候语）`;
      if (requireFinal) errors.push(message);
      else warnings.push(message);
      reviewReasons.push('正式讲稿开场存在重复署名或寒暄，建议人工复核。');
    }
    if (dupActions > 2) {
      warnings.push(`正式讲稿课堂动作重复（${dupActions} 处重复动作）`);
      reviewReasons.push('正式讲稿课堂动作存在重复，建议人工精简。');
    }
    if (dupKnowledge > 3) {
      warnings.push(`正式讲稿知识点表述重复（${dupKnowledge} 处相似句子）`);
      reviewReasons.push('正式讲稿教师讲述中存在重复表述，建议人工精简。');
    }
    if (garbageCount > 0) {
      const firstDetail = garbageDetails[0];
      const sampleText = firstDetail ? `「${firstDetail.text.slice(0, 20)}」` : '';
      const message = `正式讲稿包含 ${garbageCount} 处垃圾模板句${sampleText ? '，检测到：' + sampleText : ''}`;
      if (requireFinal) errors.push(message);
      else warnings.push(message);
      const fixHint = firstDetail ? firstDetail.fix : '建议在补充要求中说明开场方式，避免通用模板句。';
      reviewReasons.push(`正式讲稿混入了垃圾模板句。修改建议：${fixHint}`);
    }
    if (transitions.found < 2) {
      warnings.push(`推进词覆盖不足（仅覆盖 ${transitions.found}/${transitions.total}：缺少${transitions.missing.join('、')}）`);
      reviewReasons.push('正式讲稿推进词密度偏低，课堂推进节奏可能不清晰。');
    }
    if (questions < 3) {
      warnings.push(`提问句偏少（当前 ${questions} 个提问，建议至少 5 个）`);
      reviewReasons.push('正式讲稿提问密度偏低，建议增加课堂互动环节。');
    }

    // ── 2026-08-18 审计固化① 时长账平衡：各页（约X分钟）合计 vs 学时额定 ±10% ──
    const ledger = pageMinutesLedger(finalScript);
    if (ledger.count >= 3) {
      const minutesPerHour = Number(options.minutesPerHour) || 45;
      // 聚合模式用按节明细的学时合计（与拼接稿同范围）；单节模式用 totalHours
      const ledgerHours = perLesson.length > 0
        ? perLesson.reduce((s, l) => s + Number(l.hours), 0)
        : totalHours;
      const expectedMin = ledgerHours * minutesPerHour;
      if (expectedMin > 0) {
        const dev = Math.abs(ledger.sum - expectedMin) / expectedMin;
        if (dev > 0.10) {
          warnings.push(`时长账不平：各页时长合计 ${ledger.sum} 分钟，与 ${ledgerHours} 学时额定 ${expectedMin} 分钟偏差 ${Math.round(dev * 100)}%（>10%）`);
          reviewReasons.push('各页"（约X分钟）"合计与本节额定课时不符，建议压缩或补充对应页的时长分配。');
        }
      }
    }

    // ── 审计固化② 数字锚点：金额/百分比/周年类数字必须有素材或设计出处（反编造）──
    const anchorText = [options.materialsText, typeof options.designContent === 'string'
      ? options.designContent
      : (options.designContent ? JSON.stringify(options.designContent) : '')].filter(Boolean).join('\n');
    if (anchorText.length > 200) {   // 上游文本太短说明没传全，跳过避免误报
      const unanchored = unanchoredRiskNumbers(finalScript, anchorText);
      if (unanchored.length) {
        warnings.push(`讲稿含 ${unanchored.length} 处素材/设计无据的风险数字：${unanchored.slice(0, 5).join('、')}${unanchored.length > 5 ? ' 等' : ''}——金额/百分比/时长类数字必须有上游锚点`);
        reviewReasons.push('讲稿出现上游查无实据的金额/比例数字（疑似编造），建议逐条核对素材原文后改写或删除。');
      }
    }

    // ── 审计固化③ 专名唯一：同一讲稿只允许一个提交/学习平台名 ──
    const platformNames = distinctPlatformNames(finalScript);
    if (platformNames.length > 1) {
      warnings.push(`讲稿同时出现 ${platformNames.length} 个平台名（${platformNames.join('、')}）——同一门课的提交平台应唯一`);
      reviewReasons.push('讲稿内平台名称前后不一致（如"学习通"与"课程实训平台"混用），建议统一为课程实际使用的平台。');
    }
  }

  // ── 2026-05-16 v4.2.0 Phase A'-7：PPT 页覆盖率校验 ──────────────────────
  // 仅当 options.pptPages 提供时启用（design-first / lecture-from-ppt 流程）
  // 老 v4.1.x lecture-only 流程 options 不带 pptPages，此段跳过保证向后兼容
  let pptCoverageResult = null;
  if (Array.isArray(options.pptPages) && options.pptPages.length > 0 && finalScript) {
    // 用 lecture-from-ppt-generator 暴露的 checkPptCoverage 做校验
    try {
      const { checkPptCoverage } = require('../script/lecture-from-ppt-generator');
      pptCoverageResult = checkPptCoverage(finalScript, options.pptPages);

      if (pptCoverageResult.missingSlides.length > 0) {
        const message = `讲稿缺失 ${pptCoverageResult.missingSlides.length} 张 PPT 页对应段落（缺：SLIDE-${pptCoverageResult.missingSlides.slice(0, 5).join(', SLIDE-')}${pptCoverageResult.missingSlides.length > 5 ? '...' : ''}）`;
        if (requireFinal) errors.push(message);
        else warnings.push(message);
        reviewReasons.push(`讲稿与 PPT 不对齐：${pptCoverageResult.missingSlides.length} 张 PPT 页没有对应口播段，建议重新生成或人工补齐。`);
      }
      if (pptCoverageResult.duplicateSlides.length > 0) {
        const message = `讲稿出现重复 SLIDE 编号：${pptCoverageResult.duplicateSlides.join(', ')}`;
        if (requireFinal) errors.push(message);
        else warnings.push(message);
        reviewReasons.push('讲稿出现重复 SLIDE 编号，可能造成讲述顺序混乱。');
      }
      if (pptCoverageResult.outOfRange.length > 0) {
        warnings.push(`讲稿存在超出 PPT 页数范围的 SLIDE 编号：${pptCoverageResult.outOfRange.join(', ')}`);
        reviewReasons.push('讲稿中存在超出 PPT 总页数的 SLIDE 编号，建议清理。');
      }
      if (pptCoverageResult.tooShort.length > 0) {
        warnings.push(`讲稿有 ${pptCoverageResult.tooShort.length} 张 SLIDE 段落过短（<30 字），可能是空话`);
        reviewReasons.push(`讲稿中部分 SLIDE 段落过短（SLIDE-${pptCoverageResult.tooShort.slice(0, 3).join(', SLIDE-')}），建议补充实质讲述内容。`);
      }
    } catch (_) {
      // 加载失败不影响主流程
    }
  }

  return {
    stage: 'lecture',
    valid: errors.length === 0,
    errors,
    warnings,
    reviewNeeded: reviewReasons.length > 0,
    reviewReasons,
    checks: {
      draftCount,
      draftChecks,
      hasFinalScript: Boolean(finalScript),
      finalCharCount,
      finalNarrationCharCount,
      leakedMetaCount: leakedMetaPatterns.length,
      greetingCount,
      duplicateActions: dupActions,
      duplicateKnowledge: dupKnowledge,
      garbageSentences: garbageCount,
      transitionCoverage: transitions,
      questionCount: questions,
      // v4.2.0 Phase A'-7：PPT 覆盖率（仅 design-first 流程注入 pptPages 时有值）
      pptCoverage: pptCoverageResult,
    }
  };
}

function validatePptStage(pptData = {}, options = {}) {
  const requirePages = Boolean(options.requirePages);
  // Phase-7.6 R6：confirm 阶段（requirePages=true）严格校验，save 阶段宽松
  const strict = requirePages || options.strictMode === true;
  // Phase-7.7 P1-C：传入 totalHours 时启用页数门槛校验
  const totalHours = Number(options.totalHours) || 0;

  const errors = [];
  const warnings = [];
  const reviewReasons = [];
  const pptPages = Array.isArray(pptData.pptPages) ? pptData.pptPages : [];
  const pagesMissingTitle = [];
  const pagesMissingSummary = [];
  const pagesMissingImagePrompt = [];
  const pagesMissingSourceSection = [];     // R5+R6：PPT 必须能对应到讲稿章节
  const needsManualReviewPages = [];         // R6：被 Vision 标记为人工审核的页面

  pptPages.forEach((page, index) => {
    const pageNumber = Number(page.pageNumber) || index + 1;
    if (!nonEmpty(page.title)) pagesMissingTitle.push(pageNumber);
    if (!nonEmpty(page.summary)) pagesMissingSummary.push(pageNumber);
    if (page.needImage && !nonEmpty(page.imagePrompt)) pagesMissingImagePrompt.push(pageNumber);
    if (page.needImage && !nonEmpty(page.sourceSection)) pagesMissingSourceSection.push(pageNumber);
    // R6：识别 manual_review 标记（M7.5.5 PPT 配图 vision 审核失败时由 pipeline 标记）
    if (page.qualityStatus === 'manual_review' || page.needsManualReview === true) {
      needsManualReviewPages.push(pageNumber);
    }
  });

  if (requirePages && pptPages.length === 0) errors.push('PPT 页级框架不能为空');
  else if (pptPages.length === 0) warnings.push('PPT 页级框架尚未生成');

  // Phase-7.7 P1-C：页数门槛校验
  // 2026-05-17 v4.2.0 加固：严重不足只 warning 不 error（不再阻塞老师确认）
  //   理由：节课模式下学时常被错误传成 72（整门课），导致 16 页 PPT vs "72 学时建议 30-40 页" 误报
  //         即使老师真按 4 学时生 22 页 PPT，也可能因学时计算 bug 被误判
  //         改成 warning 后，老师能看到建议但能确认通过
  // 2026-08-03 P1 双档化对齐：区间与 prompts/ppt-outline.md 广纺织标准表 + G5 交付门禁同源
  //   （1学时 8-10 / 2学时 10-14 含精讲档 / 4学时 16-18；rubric-ppt v0.3 · MOOC 35 份定稿实测）。
  //   >4 学时无校准样本（课程按"每节 ≤4 学时"拆分设计），不编造区间、跳过检查（H14）。
  if (totalHours > 0 && totalHours <= 4 && pptPages.length > 0) {
    // 2026-08-08 反模板化实验采纳后同步（同源约定：本区间与 prompts/ppt-outline.md
    //   "结果区间" + G5 交付门禁三处一致）：页数由内容预算得出，区间放宽为结果校验
    const expectedMin = totalHours <= 1 ? 7 : totalHours <= 2 ? 9 : 15;
    const expectedMax = totalHours <= 1 ? 10 : totalHours <= 2 ? 16 : 20;
    if (pptPages.length < expectedMin * 0.6) {
      // 严重不足：仅 warning + reviewReasons，**不再 error 阻塞**（v4.2.0 改）
      const msg = `PPT 页数偏少（实际 ${pptPages.length} 页，按 ${totalHours} 学时建议 ${expectedMin}-${expectedMax} 页 · 仅参考）`;
      warnings.push(msg);
      reviewReasons.push(`PPT 页数与学时建议有差距，请老师审核是否补充。页数由本节内容预算决定（见课件的来源账单）；内容本就少的节属正常，可忽略此提示。`);
    } else if (pptPages.length < expectedMin) {
      warnings.push(`PPT 页数偏少（实际 ${pptPages.length} 页，${totalHours} 学时建议 ${expectedMin}-${expectedMax} 页）`);
    }
  }

  if (pagesMissingTitle.length) {
    // R6：confirm 阶段标题缺失升 error（PPT 没标题不能用）
    const msg = `以下页面缺少标题：${pagesMissingTitle.join(', ')}`;
    if (strict) errors.push(msg);
    else warnings.push(msg);
    reviewReasons.push('部分 PPT 页面标题缺失，建议人工复核页级结构。');
  }
  if (pagesMissingSummary.length) {
    warnings.push(`以下页面缺少摘要：${pagesMissingSummary.join(', ')}`);
    reviewReasons.push('部分 PPT 页面摘要缺失，建议人工补齐讲解目标。');
  }
  if (pagesMissingImagePrompt.length) {
    // R6 关键：confirm 阶段配图缺失升 error（不能让"应该有图但没图"的 PPT 通过）
    const msg = `以下需配图页面缺少插图提示词：${pagesMissingImagePrompt.join(', ')}`;
    if (strict) errors.push(msg);
    else warnings.push(msg);
    reviewReasons.push('存在需配图页面未给出插图提示词，建议人工检查配图链路。');
  }
  if (pagesMissingSourceSection.length) {
    // Phase-7.7 G2（2026-04-30）：sourceSection 缺失从 error 降为 warning
    //   原 R6 设计：sourceSection 缺失 → confirm 阶段升 error 阻塞
    //   实测发现：AI 生成 ppt-plan 时大概率漏填 sourceSection（即使 prompt 强约束）
    //              老师手动编辑 PPT 后该字段更不会重新关联
    //              结果：12 页配图全好的 PPT，老师无法点【确认】，被卡死
    //   现在：仅 warning，让老师能 confirm；提示老师后续手动核对章节关联
    //   保留 R6 原意：reviewReasons 仍记录该问题供 UI 显示"建议核对"
    const msg = `以下需配图页面缺少 sourceSection（与讲稿章节关联缺失，建议手动核对）：${pagesMissingSourceSection.join(', ')}`;
    warnings.push(msg);
    // 不再走 strict → errors 路径
    reviewReasons.push('部分 PPT 页面未对应到讲稿章节，可能内容偏题。');
  }
  if (needsManualReviewPages.length > 0) {
    // R6：Vision 审核标 manual_review 的页面阻塞 confirm
    errors.push(`以下页面 Vision 审核未通过、需人工审核：${needsManualReviewPages.join(', ')}`);
    reviewReasons.push(`${needsManualReviewPages.length} 个页面被 Vision 审核标为人工审核，必须先处理。`);
  }

  return {
    stage: 'ppt',
    valid: errors.length === 0,
    errors,
    warnings,
    reviewNeeded: reviewReasons.length > 0,
    reviewReasons,
    checks: {
      pageCount: pptPages.length,
      pagesMissingTitle,
      pagesMissingSummary,
      pagesMissingImagePrompt,
      pagesMissingSourceSection,        // R5
      needsManualReviewCount: needsManualReviewPages.length,    // R6
    }
  };
}

function validateVideoStage(videoData = {}, options = {}) {
  const requirePrompt = Boolean(options.requirePrompt);
  const errors = [];
  const warnings = [];
  const reviewReasons = [];
  const promptText = nonEmpty(videoData.promptText);
  const style = nonEmpty(videoData.style);
  const engine = String(videoData.engine || 'jimeng');

  if (requirePrompt && !promptText) errors.push('视频提示词不能为空');
  else if (!promptText) warnings.push('视频提示词尚未生成');
  if (!style) warnings.push('视频风格未设置，将使用默认风格');
  if (!['jimeng', 'pexo'].includes(engine)) {
    warnings.push('视频引擎配置异常，已偏离默认桥接方案');
    reviewReasons.push('视频引擎配置异常，建议人工确认外部平台桥接设置。');
  }

  return {
    stage: 'video',
    valid: errors.length === 0,
    errors,
    warnings,
    reviewNeeded: reviewReasons.length > 0,
    reviewReasons,
    checks: {
      hasPromptText: Boolean(promptText),
      engine
    }
  };
}

module.exports = {
  validateLectureStage,
  validatePptStage,
  validateVideoStage,
  // 吕老师0609：供 buildLectureStageBundle 计算"每节口播字数"（按节校验明细用）
  teacherNarrationCharCount,
  // 2026-08-18 审计固化三断言（供 verify 行为测试与 checkup 复用）
  pageMinutesLedger,
  unanchoredRiskNumbers,
  distinctPlatformNames
};
