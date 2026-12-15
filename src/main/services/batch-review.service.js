/**
 * batch-review.service.js — 批量复核质检（2026-08-05 老师需求）
 *
 * 老师原话：「批量的每一个阶段的预览功能要加强，否则如何确认什么地方进行修改、
 *            哪些文件可以确认没问题」
 *
 * 设计取向（重要，改动前先读）：
 *   不是"让老师逐份读 23 份"，而是**让系统先告诉老师该看哪几份**。
 *   我们已有一整套质量信号（L2 交付门禁 / quality.js / 篇名溯源），
 *   但此前只用于夜跑内部仪表盘，老师看不到。这里把它们按节课汇总，
 *   标成 ok / warn / bad，老师只需精读被标记的那几份。
 *
 * 判定分级：
 *   bad  = 有 block 级问题（几乎肯定要改）
 *   warn = 有 warn 级问题或跨产物不一致（值得看一眼）
 *   ok   = 确定性检查全过（仍建议抽查——**机器过 ≠ 老师满意**，这是老师明确提出的顾虑，
 *          所以 UI 上对 ok 项同样提供「不满意」入口，见 reject-ledger）
 *
 * 纪律：能程序判的绝不用 AI 判（eval-cases.md 纪律②）——本服务全部是确定性检查，
 *   零 AI 调用、零成本、可在批量生成后立即出结果。
 */
const gate = require('../../../scripts/verify-delivery-gate');
// 2026-09-28：五段法只用于广纺织课程——复核口径按同一判定分支
const { isFivePhaseCourse } = require('../../shared/teaching-mode');

const STAGE_TYPE = {
  design: 'design_doc',
  ppt: 'ppt_outline',
  lecture: 'lecture_final',
  quiz: 'quiz_set',
  homework: 'homework_set',
  video: 'video_prompt',   // 2026-08-21 第3批：微课接入批量复核
};

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0; };

/**
 * 单节教学设计质检
 * @param {object} design       design_doc 内容
 * @param {object} scheduleRow  进度表对应行（跨产物一致性的锚）
 */
/**
 * 引用了别节编号素材（〔来源：03-xxx.md·…〕出现在第 2 节）→ warn。判定唯一实现 textbook-retrieval.crossLessonCitations
 *   （与检索的 materialsForLesson 同一个 lessonOfFileName）。多半是「素材按节限定」上线前生成的旧版，提示重新生成。
 */
/** 设计 / 课件的新增素材核对（别节专有名词、无据数字）只对非五段课程：广纺织返回空素材 = 不查（铁律 6，讲稿是老师同意的例外） */
function flexOnlyMaterials(notebook) {
  try { if (require('../../shared/teaching-mode').isFivePhaseCourse(notebook || {})) return []; } catch (_) { return []; }
  return Array.isArray(notebook && notebook.courseMaterials) ? notebook.courseMaterials : [];
}

function crossLessonFindings(text, lessonNumber, where, what, materials = []) {
  const tr = require('./textbook-retrieval.service');
  let files = [];
  try { files = tr.crossLessonCitations(text, lessonNumber); } catch (_) { files = []; }
  const out = [];
  if (files.length) out.push({ level: 'warn', code: 'SRC-cross-lesson', where, fixable: false, detail: `${what}引用了别节的素材：${files.slice(0, 4).join('、')}——多半是旧版生成的，建议用新版重新生成本节` });
  // 2026-10-04 第三轮验收：第 8、9 节设计写了第 2 节的 tau2-bench（本节素材没有）——别节专有名词混入（判定唯一实现 textbook-retrieval.foreignTermsOf）
  let terms = [];
  try { terms = tr.crossLessonTerms(text, materials, lessonNumber); } catch (_) { terms = []; }
  if (terms.length) out.push({ level: 'warn', code: 'SRC-cross-lesson-term', where, fixable: false, detail: `${what}出现了别节素材专有的工具 / 项目名：${terms.slice(0, 4).join('、')}（本节素材里没有）——请删掉或换成本节素材里的内容` });
  return out;
}

function reviewDesignLesson(design, scheduleRow, { notebook = null } = {}) {
  const findings = [];
  const where = `第${design?.lessonMeta?.lessonNumber || '?'}节`;

  // ── 复用交付门禁的确定性检查 ────────────────────────────────
  // 2026-09-29：按课程配置的每学时分钟数核对（FDE 课 60 分钟曾被 40/45 写死口径误报）
  try { findings.push(...gate.checkPhaseSum(design, where, { minutesPerHour: scheduleRow?.durationMinutes > 0 && scheduleRow.hours > 0
    ? scheduleRow.durationMinutes / scheduleRow.hours : notebook?.minutesPerHour })); } catch (_) { /* 非致命 */ }
  try { findings.push(...gate.checkEnglishKeyLeak(JSON.stringify(design || {}), where)); } catch (_) { /* 非致命 */ }

  // ── 必填字段（缺了老师一定要补，属 block）──────────────────
  const objs = design?.teachingObjectives || {};
  const hasObjective = ['knowledge', 'skill', 'emotion', 'quality'].some(
    (k) => Array.isArray(objs[k]) ? objs[k].length : String(objs[k] || '').trim()
  );
  if (!hasObjective) {
    findings.push({ level: 'block', code: 'missing-objectives', where, detail: '教学目标为空' });
  }
  // ⚠ 字段名以**真实产物**为准（2026-08-05 压测教训）：
  //   最初按想当然写成 name / teacherActivity / studentActivity，
  //   实际 schema 是 phase / teacherActions / studentActions ——
  //   结果 23/23 全被误报「师生活动均为空」，是检查器的 bug，不是产物问题。
  //   **写校验前必须先看一份真实产物**，否则质检本身会制造噪音、消耗老师信任。
  const phases = design?.inClass?.phases || [];
  // 2026-09-28：广纺织（五段法课程）口径不变；其它课程环节数由 AI 按内容自拟，不查"应为 5 段"
  //   拿不到课程（notebook 为空）→ 按非五段处理（宁可少报一条 warn，也不把五段法强加给别的学校）
  //   C2（2026-09-30）：带上课程规范包快照（notebook.normPack），老师显式选的包压过按校名判定
  const fivePhase = isFivePhaseCourse({ school: notebook?.school, courseName: notebook?.name, normPack: notebook?.normPack });
  if (!phases.length) {
    findings.push({ level: 'block', code: 'missing-phases', where, detail: fivePhase ? '五段教学法环节为空' : '教学环节为空' });
  } else {
    if (fivePhase && phases.length < 5) {
      findings.push({ level: 'warn', code: 'phases-incomplete', where, detail: `五段教学法只有 ${phases.length} 段（应为 5 段）` });
    }
    const emptyPhase = phases.find((p) =>
      !String(p?.teacherActions || '').trim() && !String(p?.studentActions || '').trim());
    if (emptyPhase) {
      findings.push({ level: 'warn', code: 'hollow-phase', where, detail: `环节「${emptyPhase.phase || '未命名'}」师生活动均为空` });
    }
    const noDuration = phases.find((p) => !String(p?.duration || '').trim());
    if (noDuration) {
      findings.push({ level: 'warn', code: 'phase-no-duration', where, detail: `环节「${noDuration.phase || '未命名'}」缺时长` });
    }
  }

  // ── 跨产物一致：与进度表对齐（这是 F6 同类问题的防线）────────
  if (scheduleRow) {
    const dTopic = String(design?.lessonMeta?.topic || '').trim();
    const sTopic = String(scheduleRow.content || '').trim();
    if (dTopic && sTopic && dTopic !== sTopic) {
      findings.push({ level: 'warn', code: 'topic-mismatch', where, detail: `主题与进度表不一致：设计「${dTopic}」vs 进度表「${sTopic}」` });
    }
    const dHours = num(design?.lessonMeta?.totalHours);
    const sHours = num(scheduleRow.hours);
    if (dHours && sHours && dHours !== sHours) {
      findings.push({ level: 'warn', code: 'hours-mismatch', where, detail: `学时与进度表不一致：设计 ${dHours} vs 进度表 ${sHours}` });
    }
    // 篇名一致性：进度表有 chapterTitle（老师课标里的篇名）时，设计里的 chapter 应与之相符
    const sChapter = String(scheduleRow.chapterTitle || '').trim();
    const dChapter = String(design?.lessonMeta?.chapter || '').trim();
    if (sChapter && dChapter && !dChapter.includes(sChapter.slice(0, 3)) && !sChapter.includes(dChapter.slice(0, 3))) {
      findings.push({ level: 'warn', code: 'chapter-mismatch', where, detail: `篇名与进度表不一致：设计「${dChapter}」vs 进度表「${sChapter}」` });
    }
  }

  // ── 思政/素养（老师成品必有，缺了提醒但不拦）─────────────────
  const ideo = design?.ideologicalElements;
  const hasIdeo = Array.isArray(ideo) ? ideo.length : String(ideo || '').trim();
  if (!hasIdeo) findings.push({ level: 'warn', code: 'missing-ideological', where, detail: '缺思政/素养元素' });

  // 2026-10-04 老师批量验收：第 2–9 节设计是 9-30 的旧版（素材按节限定之前生成），引用了别节素材，课件跟着继承
  findings.push(...crossLessonFindings(JSON.stringify(design || {}), design?.lessonMeta?.lessonNumber || scheduleRow?.session, where, '教学设计', flexOnlyMaterials(notebook)));

  const blocks = findings.filter((f) => f.level === 'block');
  const warns = findings.filter((f) => f.level === 'warn');
  return {
    status: blocks.length ? 'bad' : (warns.length ? 'warn' : 'ok'),
    blockCount: blocks.length,
    warnCount: warns.length,
    findings,
  };
}

/**
 * 本体 v2 一期（2026-08-21 老师拍板 6：全部先"提醒"不拦）：课程级事实一致性（INV8）+ 术语统一（INV13），info 级。
 *   - 平台名：产物里出现的平台名 ≠ courseFacts.platform → 提示
 *   - 考核权重：产物里出现"X% "且不在 courseFacts 权重集合 → 提示（只在老师已确定考核框架时查）
 *   - 术语：产物里出现术语表别名（非正式名）→ 提示归一
 */
function courseFactsChecks(text, notebook, where) {
  const out = [];
  const s = String(text || '');
  const facts = notebook?.courseFacts;
  // 2026-08-25 F13：平台冲突判定收归 course-facts.service（互为子串＝同一平台，不再假阳性）
  const cf = require('./course-facts.service');
  if (facts?.platform) {
    const others = cf.conflictingPlatforms(s, facts.platform);
    if (others.length) out.push({ level: 'info', code: 'INV8-platform', where, detail: `平台名「${others.join('、')}」与课程级事实「${facts.platform}」不一致（提示级）`, fixable: false });
  }
  const comps = facts?.assessment?.components || [];
  // F56（2026-08-27 老师实测误报"73%"实为内容数据）：改走 course-facts.service 唯一实现——
  //   只查考核语境 60 字窗口内的百分比；criteria 细分百分比算框架内；免责句放行。
  //   与 ppt-coverage-fix.factsIssues 同口径（F15/F22 元教训：质检层与修复层必须同一把尺）。
  //   2026-10-04：考核百分比两个分支（框架外 / 框架未定）统一走 cf.assessmentIssue，补漏修复端同调。
  const asmt = cf.assessmentIssue(s, facts);
  if (asmt && asmt.kind === 'assessment') {
    const weights = comps.map((c) => String(c.weight)).filter((w) => w && w !== 'null' && w !== 'undefined');
    out.push({ level: 'info', code: 'INV8-assessment', where, detail: `考核语境中出现框架之外的百分比 ${asmt.found.map((w) => w + '%').join('、')}（提示级；框架权重：${weights.join('/')}）`, fixable: false });
  }
  // F76（2026-08-27 老师实测）：权重语义错位——同一权重值套在两组不同维度名上
  //   （先正确引用"随堂实操占50%"，又自编"实操作品占50%"）。数字有据所以
  //   unanchoredRiskNumbers 和 outOfFrameworkPcts 都查不出，是两者之间的盲区。
  const dup = cf.duplicatedWeightDimensions(s, facts);
  if (dup && dup.length) {
    const brief = dup.slice(0, 3).map((d) => `${d.weight}% 同时用于「${d.dimensions.slice(0, 2).join('」「')}」`).join('；');
    out.push({ level: 'info', code: 'INV8-weight-dup', where, detail: `疑似考核权重维度错位：${brief}——同一权重被套到两组不同维度上，请核对是否重复表述（提示级）`, fixable: false });
  }
  // 2026-08-22 三期：课程级事实已确认但考核框架为空时，产物里却出现"考核/评价 + 百分比" → 提示（10 节课件 9 套权重的根因）
  //   2026-08-25 F15③ 的 60 字窗口共现 + 免责句放行，已收归 cf.unsetAssessmentPcts（经 cf.assessmentIssue 调用）
  if (asmt && asmt.kind === 'assessment-unset') {
    const pcts = asmt.found;
    out.push({ level: 'info', code: 'INV8-assessment-unset', where, detail: `课程级事实尚未确定考核权重，产物却写了 ${pcts.slice(0, 5).map((w) => w + '%').join('、')}（提示级：先在课程资料阶段填考核框架，或把百分比改为"权重以老师课堂公布为准"）`, fixable: false });
  }
  const items = notebook?.glossary?.items || [];
  const aliasHits = [];
  for (const g of items) {
    if (g.status !== 'confirmed') continue;
    for (const alt of g.altLabels || []) { if (alt && alt !== g.prefLabel && s.includes(alt)) aliasHits.push(`「${alt}」→「${g.prefLabel}」`); }
  }
  if (aliasHits.length) out.push({ level: 'info', code: 'INV13-term', where, detail: `术语别名出现 ${aliasHits.slice(0, 4).join('；')}${aliasHits.length > 4 ? ` 等${aliasHits.length}处` : ''}（提示级：建议归一为正式名）`, fixable: false });
  return out;
}

/**
 * 单节讲稿质检（2026-08-20 第3批·讲稿四段式：②批量复核接真检查，此前非 design 阶段全返回 ok 空壳）
 *   全部复用 quality.js / ontology.js 已有确定性资产（唯一实现，零 AI）：
 *   口播字数、页级骨架、时长账、数字锚点、人设漂移、占位话术、引用 CIT1-3、平台专名。
 */
function reviewLectureLesson(artifact, { scheduleRow, notebook, allArtifacts } = {}) {
  const q = require('../v2/quality');
  const onto = require('../v2/ontology');
  const findings = [];
  const meta = artifact?.metadata || {};
  const where = `第${meta.lessonNumber || '?'}节`;
  const script = String(artifact?.content?.finalScript || artifact?.content?.draftScript || '');

  if (script.trim().length < 100) {
    findings.push({ level: 'block', code: 'empty-script', where, detail: '讲稿正文为空或过短（<100字）——空壳' });
  } else {
    // ── 口播字数 vs 学时（2200-3000字/学时；不足一半=block）──
    const hours = (num(meta.theoryHours) + num(meta.practiceHours)) || num(meta.totalHours);
    const chars = q.teacherNarrationCharCount(script);
    if (hours > 0 && chars > 0) {
      const min = hours * 2000;   // 2026-08-21 老师拍板放宽（原2200）：差10%内不报
      if (chars < min * 0.5) {
        findings.push({ level: 'block', code: 'narration-too-short', where, detail: `口播仅 ${chars} 字，不足 ${hours} 学时额定下限（${min} 字）的一半` });
      } else if (chars < min) {
        findings.push({ level: 'warn', code: 'narration-short', where, detail: `口播 ${chars} 字偏少（${hours} 学时建议 ${min}-${hours * 3000} 字）` });
      }
    }
    // ── 2026-10-04 专题讲义（不按页）：不查页级骨架 / 时长账；改报确定性体检发现的问题（正文残留出处 / 课堂指令 / 成人称呼 / 板块过少）──
    const lfx = require('../../shared/lecture-format');
    if (lfx.isTopicLecture(script)) {
      let adult = false;
      try { adult = require('../../shared/teaching-mode').isAdultLearners(notebook || {}); } catch (_) { adult = false; }
      // 2026-10-04 核对依据与生成端同一份（lecture-topic.anchorTextOf：本节素材 + 设计 + 课件）；设计原文给方法步骤名核对
      let anchorText = ''; let designText = '';
      try {
        const lt = require('./lecture-topic.service');
        const ln = Number(meta.lessonNumber) || 0;
        const latest = (type) => (allArtifacts || []).filter((a) => a && a.type === type && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === ln)
          .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
        const design = latest('design_doc'); const ppt = latest('ppt_outline');
        designText = design ? lt.designTextOf(design.content) : '';
        anchorText = lt.anchorTextOf({ notebook: notebook || {}, designData: design && design.content, pptPages: (ppt && ppt.content && (ppt.content.pptPages || ppt.content.pages)) || [], lessonNumber: ln });
        // 无据数字（时长 / 天数 / 场景数 / 百分比…）
        const nums = lt.unsupportedNumbers(script, anchorText);
        if (nums.length) findings.push({ level: 'warn', code: 'LEC-unsupported-numbers', where, detail: `无据数字 ${nums.length} 处：${[...new Set(nums.map((x) => x.token))].slice(0, 6).join('、')}（本节素材 / 设计里找不到）` });
      } catch (_) { /* 核对失败不阻断复核 */ }
      lfx.auditTopicLecture(script, { adultLearners: adult, designText, anchorText }).issues.forEach((d) => findings.push({ level: 'warn', code: 'LEC-topic-audit', where, detail: d }));
      findings.push(...crossLessonFindings(script, meta.lessonNumber, where, '讲稿', notebook?.courseMaterials || []));
    } else
    // ── 页级骨架（讲稿必须逐页对齐课件）──
    if (!/第\s*\d+\s*页/.test(script)) {
      findings.push({ level: 'warn', code: 'no-page-structure', where, detail: '无「第N页」页级骨架标记——与课件的逐页对齐无法核对' });
    } else if (hours > 0) {
      // ── 时长账：各页（约X分钟）合计 vs 学时额定 ±15% ──
      const ledger = q.pageMinutesLedger(script);
      if (ledger.pages >= 3 && ledger.sum > 0) {
        const expected = hours * 45;
        const dev = Math.abs(ledger.sum - expected) / expected;
        if (dev > 0.15) {
          findings.push({ level: 'warn', code: 'minutes-ledger', where, detail: `时长账不平：各页合计 ${ledger.sum} 分钟 vs 额定 ${expected} 分钟（偏差 ${Math.round(dev * 100)}%）` });
        }
      }
    }
    // ── 人设漂移（真实翻车案例："各位老师大家好"说课稿化）──
    if (/各位老师|说课稿|我是AI/.test(script)) {
      findings.push({ level: 'warn', code: 'persona-drift', where, detail: '疑似说课稿人设漂移（出现"各位老师/说课"），讲稿应是教师对学生讲课' });
    }
    // ── 占位话术 ──
    // 2026-08-25 F15①：「待完善」只认独立括号占位（（待完善）/【待完善】）——
    //   "自查策划思路有哪些待完善的点"是正常教学话术，32节死循环误报实证
    if (/请补充|待填写|TODO/i.test(script) || /[（(【\[]\s*待完善\s*[）)】\]]/.test(script)) {
      findings.push({ level: 'warn', code: 'placeholder', where, detail: '含占位话术（请补充/待填写）——内容未写完' });
    }
    // ── 引用真实性 CIT1-3（素材池可得时）──
    try {
      onto.checkLectureCitations(artifact, notebook).forEach((c) => {
        findings.push({ level: 'warn', code: c.inv, where, detail: c.message });
      });
    } catch (_) { /* 引用检查失败不阻断复核 */ }
    // ── 数字锚点（金额/百分比/周天数须有据）──
    try {
      const mats = Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [];
      // F70（2026-08-27 老师验收实测）：锚点必须含**课程级事实**。F67 放行讲稿引用
      //   事实块权重后，质检层锚点仍只有"素材+设计"，把老师亲手填的 50/30/20 一并
      //   报成"疑似无据数字"——正确数据被标红＝噪音，老师会开始无视这条提示。
      //   （F15/F22 元教训第 N 次应验：生成层放行了什么，质检层就得认什么。）
      const factsAnchor = (() => {
        try { return JSON.stringify(notebook?.courseFacts || {}); } catch (_) { return ''; }
      })();
      const anchor = mats.map((m) => String(m.text || '')).join('\n') + JSON.stringify(meta) + factsAnchor;
      if (anchor.length > 50) {
        const un = q.unanchoredRiskNumbers(script, anchor);
        if (un.length) {
          findings.push({ level: 'warn', code: 'unanchored-numbers', where, detail: `疑似无据数字：${un.slice(0, 5).join('、')}${un.length > 5 ? ` 等${un.length}处` : ''}（素材/设计中未找到锚点）` });
        }
      }
    } catch (_) { /* 锚点检查失败不阻断复核 */ }
    // ── 平台专名唯一 ──
    try {
      const names = q.distinctPlatformNames(script);
      if (names.length > 1) {
        findings.push({ level: 'warn', code: 'platform-names', where, detail: `同一讲稿出现多个平台名：${names.join('、')}——应统一为一个` });
      }
    } catch (_) { /* ignore */ }
    // ── 跨产物：主题与进度表一致 ──
    if (scheduleRow) {
      const t = String(meta.topic || '').trim();
      const s = String(scheduleRow.content || '').trim();
      if (t && s && t !== s) {
        findings.push({ level: 'warn', code: 'topic-mismatch', where, detail: `主题与进度表不一致：讲稿「${t}」vs 进度表「${s}」` });
      }
    }
    // ── 本体 v2 一期：课程级事实 / 术语统一（info，不计入 warn/bad）──
    try { findings.push(...courseFactsChecks(script, notebook, where)); } catch (_) { /* ignore */ }
    // ── 本体 v2 二期：知识点覆盖（INV9）+ 衔接链（INV10），info 级 ──
    try { findings.push(...require('./knowledge-graph.service').knowledgeCoverageChecks('lecture', artifact, notebook, where, { artifacts: allArtifacts })); } catch (_) { /* ignore */ }   // opts.allArtifacts：INV11 跨节开场雷同需要其他节讲稿
  }

  const blocks = findings.filter((f) => f.level === 'block');
  const warns = findings.filter((f) => f.level === 'warn');
  // 2026-08-21「AI先修老师批」：每条问题标注可否自动修（分诊表唯一来源=lecture-autofix.service）
  const { isFixable } = require('./lecture-autofix.service');
  const tagged = findings.map((f) => ({ ...f, fixable: isFixable(f.code) }));
  return {
    status: blocks.length ? 'bad' : (warns.length ? 'warn' : 'ok'),
    blockCount: blocks.length,
    warnCount: warns.length,
    findings: tagged,
  };
}

/**
 * 单节测验质检（2026-08-21 第3批复制：schema 以真实产物为准——
 *   questions[{id,sourcePageNumber,type,stem,options[{key,text}],correctAnswer,explanation,difficulty,knowledgePoint}]）
 */
function reviewQuizLesson(artifact, { notebook } = {}) {
  const findings = [];
  const meta = artifact?.metadata || {};
  const where = `第${meta.lessonNumber || '?'}节`;
  const qs = Array.isArray(artifact?.content?.questions) ? artifact.content.questions : [];

  if (!qs.length) {
    findings.push({ level: 'block', code: 'empty-quiz', where, detail: '测验题为空——空壳' });
  } else {
    if (qs.length < 3) findings.push({ level: 'warn', code: 'too-few-questions', where, detail: `只有 ${qs.length} 道题（整节课建议 3-5 道核心题）` });
    // 2026-08-26 F31：阈值与生成设计对齐——出题设计是"每页 PPT 1-2 题 + 综合题"
    //   （12 页课件天然 >8），硬阈值 8 必然误报（F22 同族：质检与生成口径要一致）。
    //   改按学时挂钩：每学时 6 道封顶（2 学时 = 12），取不到学时按 2 学时算。
    const hoursQ = (Number(meta.theoryHours) || 0) + (Number(meta.practiceHours) || 0) || Number(meta.totalHours) || 2;
    const maxQ = Math.max(8, hoursQ * 6);
    if (qs.length > maxQ) findings.push({ level: 'warn', code: 'too-many-questions', where, detail: `${qs.length} 道题超过本节 ${hoursQ} 学时的建议上限 ${maxQ} 道（每学时约 6 道随堂题）` });
    qs.forEach((q, i) => {
      const tag = `第${i + 1}题`;
      if (!String(q?.stem || '').trim()) {
        findings.push({ level: 'block', code: 'missing-stem', where, detail: `${tag}缺题干` });
        return;
      }
      const isChoice = ['single', 'multiple'].includes(String(q?.type || ''));
      if (isChoice) {
        const keys = (Array.isArray(q.options) ? q.options : []).map((o) => String(o?.key || ''));
        if (keys.length < 2) {
          findings.push({ level: 'block', code: 'missing-options', where, detail: `${tag}选择题选项不足 2 个` });
        } else {
          // 2026-08-21 误报修正（真实产物第三课）：多选答案是**连写**格式（"ABC"=A+B+C），
          //   旧解析按逗号/空格切分把整串当一个 key → 9节批量实测 3 节被冤枉 answer-invalid。
          const ans = String(q?.correctAnswer || '').trim();
          const ansKeys = ans.split(/[,，\s]+/).filter(Boolean)
            .flatMap((s) => (s.length > 1 && s.split('').every((c) => keys.includes(c))) ? s.split('') : [s]);
          if (!ansKeys.length || ansKeys.some((k) => !keys.includes(k))) {
            findings.push({ level: 'block', code: 'answer-invalid', where, detail: `${tag}正确答案「${ans || '(空)'}」不在选项 ${keys.join('/')} 中` });
          }
        }
      } else if (!String(q?.correctAnswer || '').trim()) {
        findings.push({ level: 'warn', code: 'missing-answer', where, detail: `${tag}缺参考答案` });
      }
      if (!String(q?.explanation || '').trim()) {
        findings.push({ level: 'warn', code: 'missing-explanation', where, detail: `${tag}缺答案解析（学生错了看什么？）` });
      }
      // 2026-08-21 误报修正：跨页综合题溯源是字符串多页（"4,5,7"）——Number() 得 NaN 被冤枉。
      //   解析出任一有效页号即算有溯源。
      const srcPages = String(q?.sourcePageNumber ?? '').split(/[,，\s]+/).map((s) => Number(s)).filter((n) => n > 0);
      if (!srcPages.length) {
        findings.push({ level: 'warn', code: 'no-source-page', where, detail: `${tag}缺课件页溯源（sourcePageNumber）——题目与课件的对应关系断了` });
      }
    });
    // 题干重复（前15字相同）
    const heads = new Map();
    qs.forEach((q, i) => {
      const h = String(q?.stem || '').slice(0, 15);
      if (!h) return;
      if (heads.has(h)) findings.push({ level: 'warn', code: 'dup-stem', where, detail: `第${heads.get(h) + 1}题与第${i + 1}题题干雷同（前15字相同）` });
      else heads.set(h, i);
    });
  }

  // ── 本体 v2 二期：知识点覆盖（INV9，info 级）──
  try { findings.push(...require('./knowledge-graph.service').knowledgeCoverageChecks('quiz', artifact, notebook, where)); } catch (_) { /* ignore */ }

  const blocks = findings.filter((f) => f.level === 'block');
  const warns = findings.filter((f) => f.level === 'warn');
  const { isFixable } = require('./lecture-autofix.service');
  return {
    status: blocks.length ? 'bad' : (warns.length ? 'warn' : 'ok'),
    blockCount: blocks.length, warnCount: warns.length,
    findings: findings.map((f) => ({ ...f, fixable: isFixable(f.code) })),
  };
}

/**
 * 单节课后作业质检（schema：tasks[{id,type,title,description,deliverables,estimatedMinutes,knowledgePoints,evaluationCriteria}]）
 */
function reviewHomeworkLesson(artifact, { notebook } = {}) {
  const findings = [];
  const meta = artifact?.metadata || {};
  const where = `第${meta.lessonNumber || '?'}节`;
  const tasks = Array.isArray(artifact?.content?.tasks) ? artifact.content.tasks : [];
  const hours = (num(meta.theoryHours) + num(meta.practiceHours)) || num(meta.totalHours) || 2;

  if (!tasks.length) {
    findings.push({ level: 'block', code: 'empty-homework', where, detail: '课后作业为空——空壳' });
  } else {
    tasks.forEach((t, i) => {
      const tag = `任务${i + 1}`;
      if (!String(t?.title || '').trim() || !String(t?.description || '').trim()) {
        findings.push({ level: 'block', code: 'missing-task-body', where, detail: `${tag}缺标题或任务描述` });
        return;
      }
      if (!String(t?.deliverables || '').trim()) {
        findings.push({ level: 'warn', code: 'missing-deliverables', where, detail: `${tag}缺交付物要求（学生交什么？）` });
      }
      if (!String(t?.evaluationCriteria || '').trim()) {
        findings.push({ level: 'warn', code: 'missing-criteria', where, detail: `${tag}缺评价标准（怎么算合格？）` });
      }
      if (!(Number(t?.estimatedMinutes) > 0)) {
        findings.push({ level: 'warn', code: 'missing-minutes', where, detail: `${tag}缺预计用时` });
      }
    });
    // 总练习量 vs 学时（面板契约：每学时 30-60 分钟练习量）
    const totalMin = tasks.reduce((s, t) => s + (Number(t?.estimatedMinutes) || 0), 0);
    if (totalMin > 0) {
      const lo = hours * 30, hi = hours * 60;
      if (totalMin < lo || totalMin > hi) {
        findings.push({ level: 'warn', code: 'minutes-out-of-range', where, detail: `总练习量 ${totalMin} 分钟超出 ${hours} 学时建议区间（${lo}-${hi} 分钟）` });
      }
    }
    // 引用断链（description 里的〔来源〕文件名须在素材池）
    try {
      const { parseCitations } = require('../v2/ontology');
      const mats = Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [];
      const text = tasks.map((t) => String(t?.description || '')).join('\n');
      for (const c of parseCitations(text)) {
        const hit = mats.some((f) => String(f?.fileName || '').includes(c.file) || c.file.includes(String(f?.fileName || '').replace(/\.\w+$/, '')));
        if (!hit) findings.push({ level: 'warn', code: 'CIT1', where, detail: `引用的素材文件「${c.file}」不在本课素材池——引用断链` });
      }
    } catch (_) { /* 引用检查失败不阻断 */ }
  }

  // ── 本体 v2 二期：知识点覆盖（INV9，info 级）──
  try { findings.push(...require('./knowledge-graph.service').knowledgeCoverageChecks('homework', artifact, notebook, where)); } catch (_) { /* ignore */ }

  const blocks = findings.filter((f) => f.level === 'block');
  const warns = findings.filter((f) => f.level === 'warn');
  const { isFixable } = require('./lecture-autofix.service');
  return {
    status: blocks.length ? 'bad' : (warns.length ? 'warn' : 'ok'),
    blockCount: blocks.length, warnCount: warns.length,
    findings: findings.map((f) => ({ ...f, fixable: isFixable(f.code) })),
  };
}

/**
 * 单节微课方案质检（2026-08-21 第3批复制；schema 以真实产物为准：
 *   content.{videoTopic, narrationScript{intro,body[{section,narration,duration}],outro}, storyboard[], jimengPrompts[], _stats}）
 */
function reviewVideoLesson(artifact, { notebook } = {}) {
  const findings = [];
  const meta = artifact?.metadata || {};
  const where = `第${meta.lessonNumber || '?'}节`;
  const c = artifact?.content || {};
  const shots = Array.isArray(c.storyboard) ? c.storyboard : [];
  const prompts = Array.isArray(c.jimengPrompts) ? c.jimengPrompts : [];
  if (c._introPackage?.schemaVersion === 1) {
    try {
      require('./micro-planner.service').validatePlan(c._introPackage, { sources: c._introPackage.sources || [] }, c._introPackage.durationSec);
      const total = shots.reduce((n, s) => n + Number(s.duration || 0), 0);
      if (total !== c._introPackage.durationSec) throw new Error('展示分镜与制作包时长不一致');
    } catch (e) { findings.push({ level: 'block', code: 'intro-package-invalid', where, detail: e.message }); }
    findings.push({ level: 'info', code: 'intro-teacher-review', where, detail: '制作包需核对实际口播时长、专业内容及素材授权；视频尚未生成。' });
    return { status: findings.some(f => f.level === 'block') ? 'bad' : 'ok', blockCount: findings.filter(f => f.level === 'block').length, warnCount: 0, findings: findings.map(f => ({ ...f, fixable: false })) };
  }

  if (!shots.length) {
    findings.push({ level: 'block', code: 'empty-video', where, detail: '分镜为空——空壳' });
  } else {
    if (shots.length !== prompts.length) {
      findings.push({ level: 'block', code: 'shot-prompt-mismatch', where, detail: `分镜 ${shots.length} 个 vs 即梦提示词 ${prompts.length} 条——必须一一对应` });
    }
    const total = Number(c._stats?.totalDurationFromShots) || shots.reduce((s, x) => s + (Number(x?.duration) || 0), 0);
    if (total && (total < 90 || total > 150)) {
      findings.push({ level: 'warn', code: 'duration-out-of-range', where, detail: `总时长 ${total} 秒不在 90-150 秒区间（片头导入视频 1 分半-2 分半）` });
    }
    // F19：每镜 ≤15 秒（AI 视频单段生成上限）——超限说明没按可生成粒度拆镜
    const over15 = shots.filter((s2) => Number(s2?.duration) > 15);
    if (over15.length) {
      findings.push({ level: 'warn', code: 'shot-over-15s', fixable: true, where, detail: `${over15.length} 个镜头超过 15 秒单段上限（第 ${over15.map((s2) => s2.shotNumber).join('/')}镜）——需拆分成 ≤15 秒片段` });
    }
    const body = Array.isArray(c.narrationScript?.body) ? c.narrationScript.body : [];
    const narr = body.map((b) => String(b?.narration || '')).join('');
    if (!narr.trim() || /请补充本节核心讲解|请补充/.test(narr)) {
      findings.push({ level: 'warn', code: 'narration-placeholder', where, detail: '口播正文为空或含占位话术（请补充…）' });
    }
    const emptyP = prompts.findIndex((p) => !String(p?.prompt || '').trim());
    if (emptyP >= 0) {
      findings.push({ level: 'warn', code: 'prompt-empty', where, detail: `第 ${emptyP + 1} 镜即梦提示词为空` });
    }
  }
  if (!String(c.videoTopic || '').trim()) {
    findings.push({ level: 'warn', code: 'missing-topic', where, detail: '缺视频主题' });
  }
  if (!(Number(meta.lessonNumber) > 0)) {
    findings.push({ level: 'warn', code: 'no-lesson-tag', where, detail: '方案未挂节次（INV1）——请选目标节重新生成' });
  }

  // ── 本体 v2 二期：知识点覆盖（INV9，info 级）──
  try { findings.push(...require('./knowledge-graph.service').knowledgeCoverageChecks('video', artifact, notebook, where)); } catch (_) { /* ignore */ }

  const blocks = findings.filter((f) => f.level === 'block');
  const warns = findings.filter((f) => f.level === 'warn');
  const { isFixable } = require('./lecture-autofix.service');
  return {
    status: blocks.length ? 'bad' : (warns.length ? 'warn' : 'ok'),
    blockCount: blocks.length, warnCount: warns.length,
    findings: findings.map((f) => ({ ...f, fixable: isFixable(f.code) })),
  };
}

/**
 * 课件（2026-08-22 二期）：目前只接知识点覆盖 INV9（info 级，不改 ok/warn/bad）
 */
function reviewPptLesson(artifact, { notebook, allArtifacts } = {}) {
  const content = { ...artifact?.content };
  const noteFinding = /speaker\s*notes|逐页讲解备注|讲者备注|演讲者备注|讲稿备注/iu;
  for (const key of ['pages', 'pptPages']) {
    if (Array.isArray(content[key])) content[key] = content[key].map(page => {
      if (!page) return page;
      const { speakerNotes, notes, ...body } = page;
      for (const field of ['_designFix', '_designReview']) {
        if (Array.isArray(body[field])) body[field] = body[field].filter(item => !noteFinding.test(String(item)));
      }
      return body;
    });
  }
  artifact = { ...artifact, content };
  const findings = [];
  const meta = artifact?.metadata || {};
  const where = `第${meta.lessonNumber || '?'}节`;
  // 2026-08-23 老师复盘暴露（整洁代码之道 L1/4/5/7 整节与其他节共用同一批配图，历史数据 08-16 前按页号兜底越节）：
  //   INV12-image-shared（info）——本节页图文件同时被其他节引用 → 提示老师对本节重新配图
  try {
    const ln = Number(meta.lessonNumber) || 0;
    const imgs = (allArtifacts || []).filter((x) => x && x.type === 'ppt_page_image' && x.status !== 'deleted' && x.content && x.content.imagePath);
    const byLn = new Map();
    for (const x of imgs) { const l = Number(x.content.lessonNumber) || 0; const f = String(x.content.imagePath); if (!byLn.has(f)) byLn.set(f, new Set()); byLn.get(f).add(l); }
    const mine = imgs.filter((x) => Number(x.content.lessonNumber) === ln);
    const shared = mine.filter((x) => (byLn.get(String(x.content.imagePath)) || new Set()).size > 1);
    if (ln && mine.length && shared.length) {
      const others = [...new Set(shared.flatMap((x) => [...byLn.get(String(x.content.imagePath))].filter((l) => l !== ln)))].sort((p, q) => p - q);
      findings.push({ level: 'info', code: 'INV12-image-shared', where, fixable: false, detail: `本节 ${shared.length}/${mine.length} 页配图与第 ${others.join('、')} 节共用同一文件（历史串图数据）——建议对本节「重做配图」` });
    }
  } catch (_) { /* ignore */ }
  try { findings.push(...require('./knowledge-graph.service').knowledgeCoverageChecks('ppt', artifact, notebook, where)); } catch (_) { /* ignore */ }
  // 三期：课件也查课程级事实/术语（审计：10 节课件里考核权重 15/30/40、20/60、30/50/20… 各自为政，而课程级事实考核为空）
  try { const kgx = require('./knowledge-graph.service'); findings.push(...courseFactsChecks(kgx.unitsOf('ppt', artifact).map((u) => u.text).join('\n'), notebook, where)); } catch (_) { /* ignore */ }
  // 2026-10-01 标题 / 副标题数字与要点条数（老师实测「3项核心能力」下面 4 条）：生成时已自动改的报 warn 告诉老师改了什么；
  //   之后又不一致的（多半是老师手改）只报不改。规则唯一实现在 src/shared/ppt-count-consistency。
  try {
    const cc = require('../../shared/ppt-count-consistency');
    const pg = Array.isArray(artifact?.content?.pptPages) ? artifact.content.pptPages : (Array.isArray(artifact?.content?.pages) ? artifact.content.pages : []);
    for (const d of cc.describeAutoFixes(pg, where)) { findings.push({ level: 'info', code: 'PPT-count-autofixed', where, fixable: false, detail: d }); }
    for (const f of cc.checkPagesCountMismatch(pg, where)) { findings.push({ level: 'warn', code: 'PPT-count-mismatch', where: f.where, fixable: false, detail: f.detail }); }
    // 2026-10-03 课件对照教学设计：生成时已自动对齐的（_designFix）告诉老师改了什么；AI 审查出的不一致（_designReview）请老师确认
    for (const f of crossLessonFindings(JSON.stringify(pg), meta.lessonNumber, where, '课件', flexOnlyMaterials(notebook))) { findings.push(f); }
    // 2026-10-04 第三轮验收：课件要点 / 副标题里的无据数字（第 1 节「12 分钟」）——与讲稿同一判定（lecture-topic.unsupportedNumbers + anchorTextOf）
    if (flexOnlyMaterials(notebook).length) try {   // 只对非五段课程（铁律 6）
      const lt = require('./lecture-topic.service');
      const ln = Number(meta.lessonNumber) || 0;
      const design = (allArtifacts || []).filter((a) => a && a.type === 'design_doc' && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === ln)
        .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
      const anchor = lt.anchorTextOf({ notebook: notebook || {}, designData: design && design.content, lessonNumber: ln });
      const hits = [];
      pg.forEach((p) => { const t = [p && p.subtitle, ...((p && p.keyContent) || []).map((x) => (typeof x === 'string' ? x : (x && (x.text || x.main)) || ''))].filter(Boolean).join('。'); lt.unsupportedNumbers(t, anchor).forEach((x) => hits.push(`P${p.pageNumber}「${x.token}」`)); });
      if (hits.length && design) { findings.push({ level: 'warn', code: 'PPT-unsupported-numbers', where, fixable: false, detail: `课件里的无据数字 ${hits.length} 处：${[...new Set(hits)].slice(0, 6).join('、')}（本节素材 / 设计里找不到）——请删掉或改成不带数字的说法` }); }
    } catch (_) { /* 数字核对失败不阻断复核 */ }
    // 2026-10-04 广纺织第 4 节：把本节说成上节课 / 提到不存在的作业 / 标题和内容对不上（所有课程；只报不改，唯一实现 shared/ppt-lesson-coherence）
    try {
      const ln = Number(meta.lessonNumber) || 0;
      const prev = (allArtifacts || []).filter((a) => a && a.type === 'design_doc' && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === ln - 1)
        .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
      const prevHomework = prev ? require('../../shared/ppt-design-alignment').homeworkOf(prev.content) : null;
      for (const f of require('../../shared/ppt-lesson-coherence').lessonCoherenceIssues(pg, { topic: meta.topic || '', prevHomework })) {
        findings.push({ level: 'warn', code: 'PPT-coherence', where: `${where} P${f.pageNumber}`, fixable: false, detail: f.detail });
      }
    } catch (_) { /* 体检失败不阻断复核 */ }
    pg.forEach((p) => {
      (Array.isArray(p && p._designFix) ? p._designFix : []).forEach((d) => { findings.push({ level: 'info', code: 'PPT-design-autofixed', where: `${where} P${p.pageNumber}`, fixable: false, detail: String(d) }); });
      (Array.isArray(p && p._designReview) ? p._designReview : []).forEach((d) => { findings.push({ level: 'warn', code: 'PPT-design-review', where: `${where} P${p.pageNumber}`, fixable: false, detail: `与教学设计不一致：${String(d)}` }); });
    });
  } catch (_) { /* ignore */ }
  // 2026-10-04 老师：「补漏/对齐后按钮还是亮的，是什么意思？」——按钮此前看「有无 INV9/INV8 发现」，
  //   含修复端根本不处理的 INV8-weight-dup，修完照亮。改为直接问修复端此刻能修什么（同一对函数），按钮只在 total>0 时亮。
  let coverageFix = { missing: [], issues: [], total: 0 };
  try { coverageFix = require('./ppt-coverage-fix.service').fixableSummary(artifact, notebook); } catch (_) { /* ignore */ }
  const pending = findings.filter(f => f.level === 'warn' || f.level === 'block' ||
    /^INV(?:8|9)-/.test(f.code));
  return { status: pending.length ? 'warn' : 'ok', blockCount: 0, warnCount: pending.length, findings: findings.map((f) => ({ ...f, fixable: false })), coverageFix };
}

/**
 * 批量复核：给某阶段的所有节课算质检状态
 * @returns {{ items:Array, summary:{ok,warn,bad,total} }}
 */
function reviewStage({ stage, artifacts = [], scheduleRows = [], notebook = null, includeCourseContrast = false }) {
  const type = STAGE_TYPE[stage];
  if (!type) return { items: [], summary: { ok: 0, warn: 0, bad: 0, total: 0 } };

  const rowBySession = new Map(
    (Array.isArray(scheduleRows) ? scheduleRows : []).map((r) => [num(r.session), r])
  );

  // 同一节课可能有多份（草稿+确认），取最新
  const latestByLesson = new Map();
  for (const a of Array.isArray(artifacts) ? artifacts : []) {
    if (a?.type !== type || a.status === 'deleted') continue;
    const ln = num(a?.metadata?.lessonNumber) || num(a?.content?.lessonMeta?.lessonNumber);
    if (!ln) continue;
    const prev = latestByLesson.get(ln);
    if (!prev || new Date(a.updatedAt || a.createdAt) > new Date(prev.updatedAt || prev.createdAt)) {
      latestByLesson.set(ln, a);
    }
  }

  const contrasts = includeCourseContrast ? require('./course-lesson-contrast').crossLessonFindings(stage, latestByLesson) : new Map();
  const items = [...latestByLesson.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([lessonNumber, artifact]) => {
      const content = artifact.content || {};
      const r = stage === 'design'
        ? reviewDesignLesson(content, rowBySession.get(lessonNumber), { notebook })
        : stage === 'lecture'
          ? reviewLectureLesson(artifact, { scheduleRow: rowBySession.get(lessonNumber), notebook, allArtifacts: artifacts })
          : stage === 'quiz'
            ? reviewQuizLesson(artifact, { notebook })
            : stage === 'homework'
              ? reviewHomeworkLesson(artifact, { notebook })
              : stage === 'video'
                ? reviewVideoLesson(artifact, { notebook })
                : stage === 'ppt'
                  ? reviewPptLesson(artifact, { notebook, allArtifacts: artifacts })
                  : { status: 'ok', blockCount: 0, warnCount: 0, findings: [] };
      const overlaps = contrasts.get(lessonNumber) || [];
      // Repeating an exercise can be intentional. Show the teacher the pair
      // without changing the calibrated quality score or triggering AI repair.
      r.findings.push(...overlaps);
      return {
        lessonNumber,
        artifactId: artifact.id,
        topic: String(content?.lessonMeta?.topic || artifact.title || '').trim(),
        confirmed: Boolean(artifact.confirmed),
        updatedAt: artifact.updatedAt || artifact.createdAt,
        ...r,
      };
    });

  const summary = items.reduce((s, i) => { s[i.status] += 1; s.total += 1; return s; },
    { ok: 0, warn: 0, bad: 0, total: 0 });
  return { items, summary };
}

module.exports = { reviewStage, reviewDesignLesson, reviewLectureLesson, reviewQuizLesson, reviewHomeworkLesson, reviewVideoLesson, reviewPptLesson, STAGE_TYPE };
