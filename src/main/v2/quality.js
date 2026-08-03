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
  return false;
}
function isActionLineMarker(line) {
  const t = String(line || '').trim();
  if (/^课堂动作/.test(t)) return true;
  if (/^#{1,4}\s+课堂动作/.test(t)) return true;
  return false;
}
// 章节标题判断（H1/H2，不含 H3——H3 留给"教师讲述/课堂动作"标记）
function isSectionLineMarker(line) {
  const t = String(line || '').trim();
  return /^#{1,2}\s+/.test(t) || /^【.+】$/.test(t);
}

function teacherNarrationCharCount(text) {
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

function validateLectureStage(lectureData = {}, options = {}) {
  const requireFinal = Boolean(options.requireFinal);
  const totalHours = Number(options.totalHours) || 1;
  const minNarration = Math.round(2200 * totalHours);
  const maxNarration = Math.round(3000 * totalHours);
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

  if (draftCount === 0) warnings.push('讲稿 A/B/C 草稿尚未生成');
  else if (draftCount < 3) {
    warnings.push('讲稿 A/B/C 草稿未全部生成');
    reviewReasons.push('讲稿草稿未完整生成，建议补齐后再确认正式稿。');
  }
  ['a', 'b', 'c'].forEach((key) => {
    if (!draftChecks[key].hasContent) return;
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
    if (!/教师讲述/.test(finalScript) || !/课堂动作/.test(finalScript)) {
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
          min: Math.round(2200 * Number(l.hours)),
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
    const expectedMin = totalHours <= 1 ? 8 : totalHours <= 2 ? 10 : 16;
    const expectedMax = totalHours <= 1 ? 10 : totalHours <= 2 ? 14 : 18;
    if (pptPages.length < expectedMin * 0.6) {
      // 严重不足：仅 warning + reviewReasons，**不再 error 阻塞**（v4.2.0 改）
      const msg = `PPT 页数偏少（实际 ${pptPages.length} 页，按 ${totalHours} 学时建议 ${expectedMin}-${expectedMax} 页 · 仅参考）`;
      warnings.push(msg);
      reviewReasons.push(`PPT 页数与学时建议有差距，请老师审核是否补充。如为 2 学时精讲档（10-12 页）属正常范围，可忽略此提示。`);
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
  teacherNarrationCharCount
};
