#!/usr/bin/env node
'use strict';
/**
 * verify-teaching-mode.js — 「五段法只属于广纺织」门禁（2026-09-28 老师反馈缺陷）
 *
 * 老师原话：「除了广纺织模块外，在教学设计中不采用五段法，包括后面的教学板块内容逻辑，请删除这个教学手段。」
 * 现象：中国移动 AI 研究室 FDE 培训课的教学设计被 normalizeDesign 强制重排成
 *       导入新课/知识讲授/实操练习/互查反馈/总结升华（AI 自拟的环节全部被丢掉）。
 *
 *   ① 判定函数 shared/teaching-mode：广纺织 school / 广纺织课程名 / course-profile 服装类 / 普通学校
 *   ② 广纺织上下文 normalizeDesign 仍严格 5 段、顺序固定（原 selfCheck 语义）
 *   ③ 非广纺织 normalizeDesign 保留 AI 自拟环节原名原序、时长守恒 = totalMin、无「启·」前缀注入
 *   ④ 非广纺织 design 生成 / 导入的 prompt 不含五段强制句（mock aiClient 捕获）
 *   ⑤ 广纺织 design 生成 / 导入的 prompt 仍是原五段版（design.md / design-import.md + 五段约束句）
 *   ⑥ batch-review：非广纺织 4 环节不报 phases-incomplete；广纺织 4 段仍报
 *   ⑦ 下游分支：讲稿时长块 / 报告 / 信息图版式 / 课件切片
 *   ⑧ 防漂移：flexible prompt 副本与原件只差「环节」相关行；各处不自写判定正则；前端接线
 *   ⑨ 课件及下游去五段（同日下午立项）：按设计 N 环节切片 / 大纲·单页·判官 flexible 分支 / 广纺织 prompt 逐字 / 门禁概览门槛 / 防漂移 / 死文件纪律
 * 不调真 AI、不碰库。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const FIVE_NAMES_RE = /导入新课|知识讲授|实操练习|互查反馈|总结升华/;
const FORCED_FIVE_RE = /必须 5 段|严格 5 段|必须\*\*严格 5 段|5 段法总时长|必须按 5 段法/;

(async () => {
  console.log('\n═══ verify-teaching-mode · 五段法只属于广纺织 ═══\n');
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));

  // ── ① 判定函数 ───────────────────────────────────────────────
  console.log('① 判定函数');
  ok(tm.isFivePhaseCourse({ school: '广州市纺织服装职业学校', courseName: '任意课程' }) === true, '① 广纺织 school → 五段');
  ok(tm.isFivePhaseCourse({ school: '广州纺校', courseName: '开学安全教育' }) === true, '① 存量写法 school「广州纺校」+ 非服装课程名 → 仍五段（回归红线：本机 4 门存量课就是这么写的）');
  ok(tm.isFivePhaseCourse({ school: '', courseName: '广纺织·新媒体实务' }) === true
    && tm.isFivePhaseCourse({ courseName: '广纺校 陈列课' }) === true, '① 课程名含「广纺织/广纺校」→ 五段');
  ok(tm.isFivePhaseCourse({ school: '', courseName: '服装产品传播' }) === true
    && tm.isFivePhaseCourse({ school: '', courseName: 'X', domain: 'gztextile_fashion' }) === true, '① course-profile 识别为服装类（gztextile_fashion）→ 五段（自动识别 + 显式 domain）');
  ok(tm.isFivePhaseCourse({ school: '中国移动人工智能研究室', courseName: '中国移动 AI 研究室 FDE 培训课' }) === false, '① 普通学校（中国移动人工智能研究室 · FDE 培训课）→ 非五段');
  ok(tm.isFivePhaseCourse({ school: '某职校', courseName: '直播营销' }) === false
    && tm.isFivePhaseCourse({ school: '某职校', courseName: '服装产品传播' }) === false,
    '① 收紧（老师拍板 2026-09-28）：填了非广纺学校 → 课程名撞 course-profile 关键词也不判五段（实测「直播营销」曾被误判）');
  ok(tm.isFivePhaseCourse({}) === false && tm.isFivePhaseCourse(null) === false, '① 取不到课程上下文 → 非五段（不把五段法强加给别的学校）');
  ok(tm.isFivePhaseCourse({ school: '广州市纺织服装职业学校', name: '整洁代码之道' }) === true
    && tm.isFivePhaseCourse({ school: '某职校', name: '整洁代码之道' }) === false, '① notebook 对象（school + name）可直接传入');
  ok(tm.designUsesFivePhase({ inClass: { phases: [] } }) === true && tm.designUsesFivePhase({ inClass: { phaseMode: 'flexible' } }) === false,
    '① 产物标记：无 phaseMode（存量/广纺织）= 五段；flexible = 非五段');

  // ── ② / ③ normalizeDesign ─────────────────────────────────────
  console.log('\n② ③ normalizeDesign');
  const ds = require(path.join(ROOT, 'src/main/services/design.service.js'));
  const nd = ds._internal.normalizeDesign;
  {
    const r = nd({ inClass: { phases: [{ phase: '总结升华', duration: '5' }, { phase: '导入新课', duration: '10' }] } }, { fivePhase: true });
    ok(r.inClass.phases.length === 5 && r.inClass.phases[0].phase === '导入新课' && r.inClass.phases[4].phase === '总结升华', '② 广纺织：严格 5 段、按固定顺序重排');
    ok(r.inClass.phaseMode === undefined, '② 广纺织产物不带 phaseMode 字段（与改动前逐字一致）');
    const r2 = nd({ inClass: { phases: [{ phase: '导入新课', duration: '10' }] } }, { fivePhase: true, totalMin: 80 });
    ok(r2.inClass.phases.length === 5 && r2.inClass.phases[1].phase === '授·知识讲授' && r2.inClass.phases[4].phase === '拓·总结升华', '② 广纺织：缺段补「启授创展拓」前缀名（原行为）');
  }
  const AI4 = { inClass: { phases: [
    { phase: '需求澄清', duration: '20', teacherActions: 'T1' },
    { phase: '方案演示', duration: '30', teacherActions: 'T2' },
    { phase: '动手实操', duration: '30', teacherActions: 'T3' },
    { phase: '复盘', duration: '10', teacherActions: 'T4' },
  ] } };
  {
    const r = nd(AI4, { totalMin: 90 });
    const ps = r.inClass.phases;
    ok(ps.map((p) => p.phase).join('/') === '需求澄清/方案演示/动手实操/复盘', '③ 非广纺织：保留 AI 4 个自拟环节原名原序');
    ok(ps.reduce((s, p) => s + parseInt(p.duration, 10), 0) === 90, '③ 非广纺织：时长加总 = totalMin（90）');
    ok(!ps.some((p) => /^[启授创展拓]\s*[·．.]/.test(p.phase)) && !ps.some((p) => FIVE_NAMES_RE.test(p.phase)), '③ 非广纺织：无「启·」前缀注入、无五段固定名');
    ok(ps.map((p) => p.teacherActions).join('') === 'T1T2T3T4' && r.inClass.phaseMode === 'flexible', '③ 非广纺织：环节内容不丢 + 打 phaseMode=flexible');
    const eq = nd({ inClass: { phases: [{ phase: 'A' }, { phase: 'B' }, { phase: 'C' }] } }, { totalMin: 90 });
    ok(eq.inClass.phases.map((p) => p.duration).join('|') === '30 分钟|30 分钟|30 分钟', '③ 非广纺织：AI 无有效时长 → 按环节数均分（守恒重分配）');
    const many = nd({ inClass: { phases: Array.from({ length: 11 }, (_, i) => ({ phase: `E${i}` })).concat([{}, { phase: '' }]) } }, {});
    ok(many.inClass.phases.length === 8, '③ 非广纺织：清洗空项 + 上限 8');
    const alias = nd({ inClass: { phases: [{ phase: '原文环节', teacherActivity: 'TA', studentActivity: 'SA', intent: 'IN' }] } }, {});
    ok(alias.inClass.phases[0].teacherActions === 'TA' && alias.inClass.phases[0].designIntent === 'IN', '③ 非广纺织：导入原文的 teacherActivity/intent 别名被接住');
  }
  const sc = ds.selfCheck();
  ok(sc.passed === sc.total && sc.checks.some((c) => /严格 5 段（广纺织五段模式）/.test(c.name)), `② design.service selfCheck ${sc.passed}/${sc.total}（「严格 5 段」用例显式带广纺织上下文）`);

  // ── ④ ⑤ prompt 捕获 ───────────────────────────────────────────
  console.log('\n④ ⑤ 生成 / 导入 prompt');
  const capture = async (fn, args) => {
    let cap = null;
    const aiClient = { chatJson: async (o) => { cap = o; return JSON.stringify(AI4); } };
    const r = await fn({ aiClient, ...args });
    return { cap, r };
  };
  const lessonMeta = { lessonNumber: 1, topic: '需求澄清与方案设计', theoryHours: 1, practiceHours: 1 };
  const cm = await capture(ds.generate, { courseName: '中国移动 AI 研究室 FDE 培训课', lessonMeta, courseContext: { school: '中国移动人工智能研究室', minutesPerHour: 45 } });
  ok(cm.cap && !FORCED_FIVE_RE.test(cm.cap.userPrompt) && !FIVE_NAMES_RE.test(cm.cap.userPrompt), '④ 非广纺织 userPrompt 无「必须 5 段」与五段固定名');
  ok(cm.cap && !FORCED_FIVE_RE.test(cm.cap.systemPrompt) && !FIVE_NAMES_RE.test(cm.cap.systemPrompt) && !/[启授创展拓]·/.test(cm.cap.systemPrompt), '④ 非广纺织 systemPrompt（design-flexible.md）无五段强制句 / 固定名 / 启授创展拓前缀');
  ok(/自拟 3-6 个教学环节/.test(cm.cap.userPrompt) && /单段时长 ≤ 30 分钟/.test(cm.cap.userPrompt) && /各环节时长加起来 = 90 分钟/.test(cm.cap.userPrompt), '④ 非广纺织：要求自拟 3-6 环节 + 单段 ≤30 + 时长守恒');
  ok(cm.r.success && cm.r.data.design.inClass.phases.map((p) => p.phase).join('/') === '需求澄清/方案演示/动手实操/复盘', '④ 非广纺织端到端（mock）：产物保留 AI 环节');
  const gz = await capture(ds.generate, { courseName: '服装产品传播', lessonMeta, courseContext: { school: '广州市纺织服装职业学校', minutesPerHour: 40 } });
  ok(gz.cap.systemPrompt === ds._internal.loadPrompt('design') && /inClass\.phases 必须\*\*严格 5 段\*\*/.test(gz.cap.systemPrompt), '⑤ 广纺织 systemPrompt = design.md 原件（含「严格 5 段」）');
  ok(gz.cap.userPrompt.includes('- inClass.phases 必须 5 段（导入新课/知识讲授/实操练习/互查反馈/总结升华）') && gz.cap.userPrompt.includes('- 5 段法总时长约等于 80 分钟'), '⑤ 广纺织 userPrompt 仍含五段约束句（逐字）');
  ok(gz.r.data.design.inClass.phases.length === 5 && gz.r.data.design.inClass.phases[0].phase === '启·导入新课', '⑤ 广纺织端到端（mock）：AI 给 4 个自拟环节仍被重排成 5 段（原行为）');
  const rawText = '本节教学过程：一、需求澄清 20 分钟 教师……学生……；二、方案演示 30 分钟……（原文足够长）'.repeat(2);
  const imCm = await capture(ds.structureFromText, { courseName: 'FDE 培训课', rawText, lessonMeta: { lessonNumber: 1 }, courseContext: { school: '中国移动人工智能研究室' } });
  ok(imCm.cap.systemPrompt === ds._internal.loadPrompt('design-import-flexible') && !/5 段|五段|导入新课/.test(imCm.cap.systemPrompt)
    && imCm.r.data.design.inClass.phases.length === 4, '④ 非广纺织导入：design-import-flexible.md，忠实保留原文 4 个环节');
  const imGz = await capture(ds.structureFromText, { courseName: '服装产品传播', rawText, lessonMeta: { lessonNumber: 1 }, courseContext: { school: '广州市纺织服装职业学校' } });
  ok(imGz.cap.systemPrompt === ds._internal.loadPrompt('design-import') && /5 段对齐/.test(imGz.cap.systemPrompt) && imGz.r.data.design.inClass.phases.length === 5, '⑤ 广纺织导入：design-import.md 原件，仍对齐 5 段');

  // ── ⑥ batch-review ───────────────────────────────────────────
  console.log('\n⑥ 批量复核');
  const br = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));
  const d4 = { lessonMeta: { lessonNumber: 1, totalHours: 2 }, teachingObjectives: { knowledge: ['k'] }, ideologicalElements: ['x'],
    inClass: { phaseMode: 'flexible', phases: AI4.inClass.phases.map((p) => ({ ...p, studentActions: 'S', duration: `${p.duration} 分钟` })) } };
  const nbCm = { school: '中国移动人工智能研究室', name: 'FDE 培训课' };
  const nbGz = { school: '广州市纺织服装职业学校', name: '服装产品传播' };
  const rCm = br.reviewDesignLesson(d4, null, { notebook: nbCm });
  ok(!rCm.findings.some((f) => f.code === 'phases-incomplete'), '⑥ 非广纺织 4 环节：不报 phases-incomplete');
  const rGz = br.reviewDesignLesson(d4, null, { notebook: nbGz });
  ok(rGz.findings.some((f) => f.code === 'phases-incomplete' && /应为 5 段/.test(f.detail)), '⑥ 广纺织 4 段：仍报「应为 5 段」（原口径不变）');
  const rEmpty = br.reviewDesignLesson({ ...d4, inClass: { phases: [] } }, null, { notebook: nbCm });
  ok(rEmpty.findings.some((f) => f.code === 'missing-phases' && f.detail === '教学环节为空'), '⑥ 非广纺织空环节：文案「教学环节为空」（不提五段）');
  const rs = br.reviewStage({ stage: 'design', artifacts: [{ id: 1, type: 'design_doc', stage: 'design', content: d4, metadata: { lessonNumber: 1 } }], scheduleRows: [], notebook: nbCm });
  ok(!JSON.stringify(rs).includes('phases-incomplete'), '⑥ reviewStage 把 notebook 传到设计复核（接线）');

  // ── ⑦ 下游分支 ───────────────────────────────────────────────
  console.log('\n⑦ 下游分支');
  const lh = require(path.join(ROOT, 'src/main/ipc/v2/lesson.handlers.js'));
  const ctxArgs = { lessonMeta: { lessonNumber: 1, topic: 't', theoryHours: 1, practiceHours: 1 }, designData: d4, courseName: 'c', minutesPerHour: 45 };
  const lf = lh._internal.buildLessonContextText({ ...ctxArgs, fivePhase: true });
  const lx = lh._internal.buildLessonContextText({ ...ctxArgs, fivePhase: false });
  ok(/必须按 5 段法拆分/.test(lf) && /互查反馈：15 分钟/.test(lf), '⑦ 讲稿时长块：广纺织仍列五段时长建议');
  ok(!/5 段法|导入新课|互查反馈|总结升华/.test(lx) && /按教学设计里的各环节时长展开/.test(lx) && /需求澄清：20 分钟/.test(lx), '⑦ 讲稿时长块：非广纺织按设计各环节时长展开，不列五段');
  // 讲稿现在消费已经按学校规范确认的设计，不再在下游重分五段时长。
  const prep = require(path.join(ROOT, 'src/main/services/lecture-preparation.service.js'));
  const gzDesign = nd({ inClass: { phases: ['导入新课', '知识讲授', '实操练习', '互查反馈', '总结升华'].map((phase, i) => ({ phase, duration: `${10 + i} 分钟` })) } }, { fivePhase: true, totalMin: 60 });
  for (const [label, design] of [['广纺织', gzDesign], ['非广纺织', d4]]) {
    const p = prep.prepare({ notebook: {}, lessonNumber: 1, artifacts: [{ id: 1, type: 'design_doc', content: { ...design, lessonMeta: { lessonNumber: 1 } } }] });
    const expected = design.inClass.phases.map(x => ({ name: x.phase || x.name, minutes: parseFloat(x.duration) }));
    ok(JSON.stringify(p.speechBudget.allocation.map(x => ({ name:x.name, minutes:x.minutes }))) === JSON.stringify(expected), `⑦ ${label}：讲稿预审保留已确认设计的实际环节名称、顺序和分钟数，不套默认五段`);
    ok(prep.render(p).includes(JSON.stringify(p.speechBudget)) && p.speechBudget.targetChars === null, `⑦ ${label}：实际环节预算进入讲稿上下文，未分配讲授时间不冒充口播时长达标`);
  }
  ok(/preparationService\.prepareAsync\(/.test(read('src/main/ipc/v2/lesson.handlers.js')) && /preparationService\.render\(preparation\)/.test(read('src/main/ipc/v2/lesson.handlers.js')), '⑦ 讲稿生成入口使用实际设计预审及预算上下文');

  const rsv = require(path.join(ROOT, 'src/main/services/report.service.js'));
  const capR = async (school, courseName) => {
    let cap = null;
    await rsv.generate({ aiClient: { chatJson: async (o) => { cap = o; return JSON.stringify({ preInClassPostFlow: { inClassPhases: [{ phase: '需求澄清' }, { phase: '复盘' }] } }); } },
      courseName, designData: d4, courseContext: { school } });
    return cap;
  };
  const rpCm = await capR('中国移动人工智能研究室', 'FDE 培训课');
  const rpGz = await capR('广州市纺织服装职业学校', '服装产品传播');
  ok(rpGz.systemPrompt === rsv._internal.loadPrompt('report') && rpGz.userPrompt.includes('- inClassPhases 严格 5 段（导入新课/知识讲授/实操练习/互查反馈/总结升华）'), '⑦ 报告：广纺织仍用 report.md + 严格 5 段');
  ok(rpCm.systemPrompt === rsv._internal.loadPrompt('report-flexible') && !FORCED_FIVE_RE.test(rpCm.systemPrompt + rpCm.userPrompt) && !FIVE_NAMES_RE.test(rpCm.systemPrompt + rpCm.userPrompt)
    && /需求澄清\(20 分钟\) → 方案演示/.test(rpCm.userPrompt), '⑦ 报告：非广纺织用 report-flexible.md，按设计实际环节输出');
  ok(/国赛五段式/.test(rsv._internal.loadPrompt('report-flexible')), '⑦ 报告：「国赛五段式 PART1-5」是报告篇章结构（DECISIONS 2026-08-07），两版都保留');
  const nr = rsv._internal.normalizeReport({ preInClassPostFlow: { inClassPhases: [{ phase: '需求澄清' }, { phase: '复盘' }] } }, {});
  ok(nr.preInClassPostFlow.inClassPhases.length === 2 && nr.preInClassPostFlow.phaseMode === 'flexible'
    && rsv._internal.normalizeReport({}, { fivePhase: true }).preInClassPostFlow.phaseMode === undefined, '⑦ 报告 normalize：非五段保留实际环节并打标；广纺织不带标记');
  ok(/normalizeFn\(parsed, \{ fivePhase: _fivePhase, confirmedPlatform \}\)/.test(read('src/main/ipc/v2/report.handlers.js')), '⑦ 报告 AI 改稿（reportChatPatch）规整也按课程判定');

  const ig = require(path.join(ROOT, 'src/main/services/infographic-card.service.js'));
  const I = ig._internal;
  ok(tm.lessonInfographicLayout(true) === 'design_lesson_v5' && tm.lessonInfographicLayout(false) === 'design_lesson_flex', '⑦ 信息图：本节版式 广纺织 = design_lesson_v5，其它 = design_lesson_flex');
  ok(ig.InfographicCardService.getLayouts().map((x) => x.key).join() === 'design_lesson_v5,design_overview'
    && ig.InfographicCardService.getLayouts({ fivePhase: false }).map((x) => x.key).join() === 'design_lesson_flex,design_overview', '⑦ 信息图：可选版式按课程切换（不传参 = 原列表）');
  ok(I.LAYOUT_SPECS.design_lesson_flex && !/5段|5 段|五段|导入新课|互查反馈/.test(I.LAYOUT_SPECS.design_lesson_flex.spec + I.LAYOUT_SPECS.design_lesson_flex.label), '⑦ 信息图：design_lesson_flex 无五段法（按实际 N 个环节渲染）');
  ok(I.resolveLayoutSpec('design_lesson_v5', true) === I.LAYOUT_SPECS.design_lesson_v5 && I.resolveLayoutSpec('design_overview') === I.LAYOUT_SPECS.design_overview, '⑦ 信息图：广纺织 / 未传判定时 spec 原样（逐字不变）');
  const flexOv = I.resolveLayoutSpec('design_overview', false).spec + I.resolveStyleSpec('design_overview', false).spec;
  ok(!/5 段法|5 圆环|导入新课|互查反馈|总结升华/.test(flexOv), '⑦ 信息图：非广纺织整门课版 spec 去掉五段链');
  const allFromsHit = Object.entries(I.FLEX_SPEC_REPLACEMENTS).every(([k, pairs]) => {
    const src = k.startsWith('layout_') ? I.LAYOUT_SPECS.design_overview.spec : I.STYLE_SPECS.design_overview.spec;
    return pairs.every(([from]) => src.includes(from));
  });
  ok(allFromsHit, '⑦ 信息图：去五段替换表每一条都命中原 spec（原 spec 改了没同步会在这里挂）');
  ok(ig.sanitizeInfographicHtml('<p>phase1</p>') === '<p>启·导入</p>' && ig.sanitizeInfographicHtml('<p>phase1</p>', { fivePhase: false }) === '<p>环节1</p>', '⑦ 信息图：非五段课程漏出 phaseN 译「环节N」，广纺织仍译「启·导入」');
  const mh = read('src/main/ipc/media.handlers.js');
  ok(/lessonInfographicLayout\(notebook\)/.test(mh) && /Object\.values\(LESSON_LAYOUT\)\.includes\(_reqLayout\)/.test(mh) && /lessonLayout: lessonInfographicLayout\(notebook\)/.test(mh), '⑦ 信息图：后端按课程收口本节版式 + options 带回 lessonLayout / teachingMode（C2 改口：实参由 fivePhase 布尔改为课程对象，规范包快照可达）');

  const pp = require(path.join(ROOT, 'src/main/script/ppt-pipeline-v2.js'));
  const sl = pp._internal._sliceDesignBySection;
  const sFlex = sl({ inClass: { phaseMode: 'flexible', phases: [{ phase: '需求澄清', teacherActions: 'A' }, { phase: '方案演示', teacherActions: 'B' }, { phase: '复盘', teacherActions: 'C' }] } });
  const flexText = Object.entries(sFlex).filter(([k]) => k.startsWith('phases.')).map(([, v]) => v).join('\n');
  ok(/需求澄清/.test(flexText) && /方案演示/.test(flexText) && /复盘/.test(flexText), '⑦ 课件切片：非五段自拟环节不再被丢弃（2026-09-28 下午起按设计 N 个环节切，见 ⑨）');
  const sFive = sl({ inClass: { phases: [{ phase: '启·导入新课', teacherActions: 'A' }, { phase: '需求澄清', teacherActions: 'B' }] } });
  ok(!Object.values(sFive).join('\n').includes('需求澄清') && /启·导入新课/.test(sFive['phases.启-导入'] || ''), '⑦ 课件切片：广纺织/存量设计行为不变（对不上关键词仍跳过）');
  ok(!/五段法教学环节|缺五段法环节|是否有五段法环节/.test(read('src/main/script/ppt-pipeline-v2.js')), '⑦ 课件管线错误/提示文案已中性化（教学环节）');

  // ── ⑧ 防漂移 / 接线 ──────────────────────────────────────────
  console.log('\n⑧ 防漂移与接线');
  const PHASE_LINE_RE = /5 段|五段|导入新课|知识讲授|实操练习|互查反馈|总结升华|启·|授·|创·|展·|拓·|phase|duration|teacherAction|studentAction|designIntent|intent|inClass|环节|^\s*[{}[\],]*\s*$|^# |^<!--/;
  const onlyPhaseDiff = (orig, flex) => {
    const fl = new Set(read(flex).replace(/\r/g, '').split('\n'));
    const extra = read(orig).replace(/\r/g, '').split('\n').filter((l) => !fl.has(l) && !PHASE_LINE_RE.test(l));
    return extra;
  };
  [['prompts/design.md', 'prompts/design-flexible.md'], ['prompts/design-import.md', 'prompts/design-import-flexible.md'], ['prompts/report.md', 'prompts/report-flexible.md']].forEach(([o, f]) => {
    const extra = onlyPhaseDiff(o, f);
    ok(extra.length === 0, `⑧ ${f} 与 ${o} 只差「环节」相关行（其余规则同步）${extra.length ? ' ← 漂移：' + extra.slice(0, 2).join(' | ') : ''}`);
  });
  const srcFiles = [];
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((e) => {
    const rel = path.join(d, e.name);
    if (e.isDirectory()) walk(rel); else if (/\.(js|jsx)$/.test(e.name)) srcFiles.push(rel.replace(/\\/g, '/'));
  });
  walk('src');
  const selfRegex = srcFiles.filter((f) => f !== 'src/shared/teaching-mode.js' && /广纺织\|广纺校|广纺校\|广纺织/.test(read(f)));
  ok(selfRegex.length === 0, `⑧ 除 shared/teaching-mode 外没有自写「广纺织|广纺校」判定正则${selfRegex.length ? ' ← ' + selfRegex.join(', ') : ''}`);
  const consumers = ['src/main/services/design.service.js', 'src/main/services/batch-review.service.js', 'src/main/services/report.service.js', 'src/main/ipc/media.handlers.js'];
  ok(consumers.every((f) => /require\('(\.\.\/)+shared\/teaching-mode'\)/.test(read(f)) && /isFivePhaseCourse\(/.test(read(f))), '⑧ 设计 / 复核 / 报告 / 信息图共用判定函数；讲稿保留设计实际环节（⑦行为验证）');
  const dsx = read('src/renderer/src/v2/DesignStage.jsx');
  ok(!/REQUIRED_PHASES/.test(dsx) && /getInfographicOptionsV2\?\.\(\{ notebookId: selectedNotebookId \}\)/.test(dsx) && /onChangeBatchInfographicLayout\?\.\(lessonLayout\)/.test(dsx)
    && !/📖 本节 · 五段法标准版/.test(dsx), '⑧ 前端：DesignStage 按后端判定切本节版式 + 同步批量默认，按钮不再写死「五段法标准版」');
  ok(/getInfographicOptionsV2: \(payload\) => ipcRenderer\.invoke\('v2:getInfographicOptions', payload \|\| \{\}\)/.test(read('src/preload/index.js')), '⑧ preload：getInfographicOptionsV2 透传 notebookId（Web 版同源桥接）');
  ok(!/五段式教学设计/.test(read('src/renderer/src/v2/HelpPanel.jsx')) && !/五段式教学设计/.test(read('src/renderer/src/v2/shell/StageHeader.jsx')), '⑧ 文案：帮助面板 / 阶段头不再写死五段式');

  // ── ⑨ 课件及下游去五段（2026-09-28 立项：「后面的教学板块内容逻辑也不采用五段法」）──────
  console.log('\n⑨ 课件（PPT）及下游去五段');
  const P = pp._internal;
  const FLEX4 = { lessonMeta: { lessonNumber: 3, topic: '交付托管智能体', theoryHours: 1, practiceHours: 1 },
    teachingObjectives: { knowledge: ['理解托管智能体'] }, keyPoints: ['三件套'],
    inClass: { phaseMode: 'flexible', phases: [
      { phase: '需求澄清', duration: '20 分钟', teacherActions: 'T1' }, { phase: '方案演示', duration: '30 分钟', teacherActions: 'T2' },
      { phase: '动手部署', duration: '50 分钟', teacherActions: 'T3' }, { phase: '复盘交付', duration: '20 分钟', teacherActions: 'T4' }] } };
  const GZ5 = { lessonMeta: { lessonNumber: 3, topic: '橱窗配色', theoryHours: 1, practiceHours: 1 }, teachingObjectives: { knowledge: ['色彩三要素'] }, keyPoints: ['主辅色'],
    inClass: { phases: ['启·导入新课', '授·知识讲授', '创·实操练习', '展·互查反馈', '拓·总结升华'].map((phase, i) => ({ phase, duration: `${10 + i} 分钟`, teacherActions: `G${i}` })) } };
  {
    const s4 = sl(FLEX4);
    const pk = Object.keys(s4).filter((k) => k.startsWith('phases.'));
    ok(pk.join() === 'phases.环节1,phases.环节2,phases.环节3,phases.环节4', `⑨ 切片：4 环节设计 → 恰好 4 组 phases.环节1..4，无第 5 个空槽、无五槽 key（实得 ${pk.join('/')}）`);
    ok(/【需求澄清】（20 分钟）/.test(s4['phases.环节1']) && /T3/.test(s4['phases.环节3']) && /【复盘交付】/.test(s4['phases.环节4']), '⑨ 切片：每组 = 该环节原名 + 时长 + 师生动作（顺序与设计一致）');
    const s5 = sl(GZ5);
    const slot5 = ['phases.启-导入', 'phases.授-讲授', 'phases.创-实操', 'phases.展-反馈', 'phases.拓-总结'];
    ok(slot5.every((k, i) => new RegExp(`G${i}`).test(s5[k] || '')) && !Object.keys(s5).some((k) => /环节\d/.test(k)), '⑨ 切片：广纺织/存量 5 段设计仍归 5 槽（原行为）');
    const dg = P._buildDesignDigestForOutline(FLEX4);
    const at = (k) => dg.indexOf(`### sourceDesignSection: ${k}`);
    ok(at('phases.环节1') > at('keyPoints') && at('phases.环节4') > at('phases.环节3') && !/phases\.[启授创展拓]-/.test(dg), '⑨ 大纲素材摘要：环节按设计原序列出，不出现五槽 key');
    ok(P.normalizeFlexSectionKey('phases.2', 4) === 'phases.环节2' && P.normalizeFlexSectionKey('环节3', 4) === 'phases.环节3'
      && P.normalizeFlexSectionKey('phases.环节 4', 4) === 'phases.环节4' && P.normalizeFlexSectionKey('phases.环节5', 4) === 'phases.环节5'
      && P.normalizeFlexSectionKey('keyPoints', 4) === 'keyPoints', '⑨ AI 写法归一：phases.2 / 环节3 / phases.环节 4 → phases.环节N；越界与非环节 key 原样');
  }
  // mock 全管线：捕获大纲 / 单页 prompt
  const capturePpt = async (design) => {
    const log = [];
    const outlinePages = design.inClass.phaseMode
      ? [{ pageType: '封面', title: '封面', sourceDesignSection: 'lessonMeta' }, { pageType: '路线图', title: '路线', sourceDesignSection: 'lessonMeta' },
        { pageType: '知识讲解', title: '澄清', sourceDesignSection: 'phases.1' }, { pageType: '操作步骤', title: '部署', sourceDesignSection: 'phases.环节3' }]
      : [{ pageType: '封面', title: '封面', sourceDesignSection: 'lessonMeta' }, { pageType: '路线图', title: '路线', sourceDesignSection: 'lessonMeta' }];
    const aiClient = { chatJson: async (o) => {
      log.push(o);
      if (/大纲生成器/.test(o.systemPrompt.slice(0, 60))) return JSON.stringify({ pages: outlinePages });
      if (/ppt-visual-storyboard/.test(o.systemPrompt)) return JSON.stringify({ board: o.userPrompt.match(/本次仅输出页号：([^\n]+)/)[1].split('、').map(page => ({page:Number(page),visual:'教学实训场景示意'})) });
      return JSON.stringify({ title: 'T', keyContent: ['具体内容一二三四五六七八九十', '具体内容甲乙丙丁戊己庚辛壬癸', '具体内容子丑寅卯辰巳午未申酉'], layoutType: 'bullet-list' });
    } };
    const r = await pp.generatePptPlanV2({ courseTheme: require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json')), designContent: design, lessonMeta: design.lessonMeta, courseName: 'C', totalHours: 2, aiClient, concurrency: 1 });
    return { log, r };
  };
  const _logs = console.log; const _warns = console.warn; console.log = () => {}; console.warn = () => {};
  let fx; let gzx;
  try { fx = await capturePpt(FLEX4); gzx = await capturePpt(GZ5); } finally { console.log = _logs; console.warn = _warns; }
  const sysOf = (x, re) => x.log.filter((o) => re.test(o.systemPrompt.slice(0, 60)));
  const loadP = P.loadPrompt;
  {
    const oF = sysOf(fx, /大纲生成器/)[0]; const oG = sysOf(gzx, /大纲生成器/)[0];
    ok(oF.systemPrompt === loadP('ppt-outline-flexible') && oG.systemPrompt === loadP('ppt-outline'), '⑨ 大纲：非五段设计加载 ppt-outline-flexible.md；广纺织加载 ppt-outline.md 原件（逐字）');
    ok(/## 本节教学环节（共 4 个/.test(oF.userPrompt) && /4\. `phases\.环节4` = 复盘交付（20 分钟）/.test(oF.userPrompt) && !/phases\.环节5/.test(oF.userPrompt),
      '⑨ 大纲 userPrompt：非五段显式列出 4 个环节清单（无第 5 项）');
    ok(!/本节教学环节（共/.test(oG.userPrompt) && !/phases\.环节/.test(oG.userPrompt), '⑨ 大纲 userPrompt：广纺织不出现环节清单 / phases.环节 key（原样）');
    const scv = require(path.join(ROOT, 'src/main/services/source-contract.service.js'));
    if (scv.enabled()) {
      ok(/（导入 1–2 \/ 讲授 \d+ \/ 实操 \d+ \/ 互评 1 \/ 总结 1）/.test(oG.userPrompt) && !/互评 1|导入 1–2/.test(oF.userPrompt) && /按本节 4 个教学环节分配/.test(oF.userPrompt),
        '⑨ 页数预算行：广纺织仍列五段配比；非五段改「按本节 4 个教学环节分配」');
    } else ok(true, '⑨ 页数预算行（来源契约开关关闭，跳过）');
    ok(scv.contentPageBudget(GZ5, {}).line === scv.contentPageBudget(GZ5, { fivePhase: true }).line && /互评 1/.test(scv.contentPageBudget(GZ5, {}).line), '⑨ contentPageBudget 不传 fivePhase = 原行为（五段配比文案）');
    const dF = sysOf(fx, /单页详情生成器/); const dG = sysOf(gzx, /单页详情生成器/);
    ok(dF.length && dF.every((o) => o.systemPrompt === loadP('ppt-page-detail-flexible') + '\n' + loadP('ppt-reference-theme')) && dG.length && dG.every((o) => o.systemPrompt === loadP('ppt-page-detail') + '\n' + loadP('ppt-reference-theme')),
      '⑨ 单页详情：非五段全部页加载 ppt-page-detail-flexible.md；广纺织全部页加载原件');
    const roadF = dF.find((o) => /pageType：路线图/.test(o.userPrompt)); const roadG = dG.find((o) => /pageType：路线图/.test(o.userPrompt));
    ok(roadF && /【需求澄清】（20 分钟）[\s\S]*【复盘交付】/.test(roadF.userPrompt) && !/【启-导入】|≥4 条/.test(roadF.userPrompt) && !/【需求澄清】【需求澄清】/.test(roadF.userPrompt),
      '⑨ 路线图页素材：非五段按设计 4 个环节给摘要（不凑 ≥4、无五槽标签）');
    ok(roadG && /【启-导入】[\s\S]*【拓-总结】/.test(roadG.userPrompt) && /≥4 条并带时间/.test(roadG.userPrompt), '⑨ 路线图页素材：广纺织仍是五槽摘要（原行为）');
    const p3 = dF.find((o) => /title：澄清/.test(o.userPrompt));
    ok(p3 && /sourceDesignSection：phases\.环节1/.test(p3.userPrompt) && /【需求澄清】/.test(p3.userPrompt), '⑨ AI 写成 phases.1 的页被归一到 phases.环节1，并拿到该环节素材（不是空切片）');
    ok(fx.r.phaseCoverage && fx.r.phaseCoverage.covered.join() === '需求澄清,动手部署' && fx.r.phaseCoverage.missing.join() === '方案演示,复盘交付'
      && fx.r.rawPlan.phaseCoverage && gzx.r.phaseCoverage === undefined && gzx.r.rawPlan.phaseCoverage === undefined,
      '⑨ 环节覆盖回执：非五段列出有页 / 缺页的设计环节；广纺织产物不带该字段');
    const cov = P.summarizeFlexPhaseCoverage(['lessonMeta', 'phases.环节1', 'keyPoints', 'difficulties', 'phases.环节3', 'phases.环节4'].map((s, i) => ({ pageNumber: i + 1, sourceDesignSection: s })), P.flexPhaseList(FLEX4));
    ok(cov.coveredByPosition.join() === '方案演示' && !cov.missing.length, '⑨ 环节覆盖回执：讲授型环节的知识点页锚 keyPoints 且夹在前后环节之间 → 记「按位置承载」，不误报缺页（真 API 实测形态）');
  }
  // 提示词副本：不含五段硬约束 + 防漂移
  {
    const oFx = read('prompts/ppt-outline-flexible.md'); const dFx = read('prompts/ppt-page-detail-flexible.md'); const jFx = read('prompts/l3-judge-ppt-flexible.md');
    ok(!/五环节（导入\/讲授\/实操\/互评\/总结）缺一不可|pageType=互查反馈|展示互评 1 页|phases\.[启授创展拓]-|5 段法第/.test(oFx) && /按本节教学环节顺序排页/.test(oFx) && /phases\.环节1/.test(oFx),
      '⑨ ppt-outline-flexible.md：无「五环节缺一不可 / 互查反馈页 / 五槽 key」，改为按本节环节顺序排页');
    ok(/五环节（导入\/讲授\/实操\/互评\/总结）缺一不可/.test(read('prompts/ppt-outline.md')) && /pageType=互查反馈/.test(read('prompts/ppt-outline.md')), '⑨ ppt-outline.md 原件（广纺织）仍含五环节约束（未被改动）');
    ok(!/四类齐|教学设计五段法 phases|phases\.[启授创展拓]-|\/ 互查反馈 \//.test(dFx) && /按顺序列出本节教学设计里的全部教学环节/.test(dFx), '⑨ ppt-page-detail-flexible.md：路线图按设计环节列、无「四类齐 / 五段法 phases / 互查反馈页型」');
    ok(!/\*\*四类环节齐备\*\*|判"\*\*四类齐\*\*"/.test(jFx) && /按\*\*设计环节判齐\*\*/.test(jFx), '⑨ l3-judge-ppt-flexible.md：J-P1 按设计环节判齐，不判「四类齐」');
    const ALLOW = /五段|5 段|五环节|互评|互查|导入|环节|实操|phases\.|启|拓|四类|样例|课型|总结|^# |^<!--|^\s*$/;
    [['prompts/ppt-outline.md', 'prompts/ppt-outline-flexible.md'], ['prompts/ppt-page-detail.md', 'prompts/ppt-page-detail-flexible.md'], ['prompts/l3-judge-ppt.md', 'prompts/l3-judge-ppt-flexible.md']].forEach(([o, f]) => {
      const fl = new Set(read(f).replace(/\r/g, '').split('\n'));
      // 2026-10-01 老师拍板 B（步骤页版式迁进学校规范包）：单页详情 flexible 副本另允许「操作步骤」相关行不同（全幅配图 + 步骤叠字），广纺织原件不动
      const allowExtra = f === 'prompts/ppt-page-detail-flexible.md' ? /操作步骤/ : null;
      const extra = read(o).replace(/\r/g, '').split('\n').filter((l) => !fl.has(l) && !ALLOW.test(l) && !(allowExtra && allowExtra.test(l)));
      const note = /<!-- 维护注记（2026-09-28）：非五段课程（非广纺织）专用。本文件与 /.test(read(f));
      ok(extra.length === 0 && note, `⑨ 防漂移：${f} 与原件只差「环节/页面结构」相关行 + 带维护注记${extra.length ? ' ← 漂移：' + extra.slice(0, 2).join(' | ') : ''}`);
    });
  }
  // 评审端 + 门禁分支
  {
    const l3 = require(path.join(ROOT, 'src/main/services/l3-judge.service.js'));
    ok(l3.judgePromptFile(FLEX4) === 'l3-judge-ppt-flexible.md' && l3.judgePromptFile(GZ5) === 'l3-judge-ppt.md' && l3.judgePromptFile({}) === 'l3-judge-ppt.md', '⑨ L3 判官：非五段设计 → flexible 版；广纺织 / 无标记存量 → 原件（校准集不受影响）');
    const jcap = async (d) => { let c = null; try { await l3.judgePptLesson({ aiClient: { chatJson: async (o) => { c = o; return '{"items":[]}'; } }, designContent: d, pages: [{ title: 'x' }], lessonMeta: {} }); } catch (_) { /* 仅取 prompt */ } return c; };
    const jF = await jcap(FLEX4); const jG = await jcap(GZ5);
    ok(jF.systemPrompt === read('prompts/l3-judge-ppt-flexible.md') && jG.systemPrompt === read('prompts/l3-judge-ppt.md'), '⑨ L3 判官：实际发出的 system prompt 按设计分支（广纺织逐字 = 原件）');
    const g = require(path.join(ROOT, 'scripts/verify-delivery-gate.js'));
    const ov = { pageType: '路线图', title: '本节概览', keyContent: ['需求澄清 · 20 分钟', '方案演示 · 30 分钟', '动手部署 · 50 分钟'] };
    ok(g.checkOverviewSections([ov]).some((f) => f.code === 'overview-too-few')
      && !g.checkOverviewSections([ov, { sourceDesignSection: 'phases.环节3' }]).length
      && g.checkOverviewSections([ov, { sourceDesignSection: 'phases.环节5' }]).some((f) => f.code === 'overview-too-few'),
      '⑨ 交付门禁：概览页门槛 = min(4, 设计环节数)（3 环节设计列 3 条不再误拦）；无环节锚点（广纺织 / 存量）仍是 4');
  }
  // 接线 / 死文件
  {
    const ppSrc = read('src/main/script/ppt-pipeline-v2.js');
    ok(/loadPrompt\(flexPhases \? 'ppt-outline-flexible' : 'ppt-outline'\)/.test(ppSrc) && /loadPrompt\(fivePhase \? 'ppt-page-detail' : 'ppt-page-detail-flexible'\)/.test(ppSrc)
      && (ppSrc.match(/fivePhase: !_flexDesign,/g) || []).length === 2, '⑨ 接线：大纲 / 单页（首轮 + 空心重试两处）都按设计分支加载');
    const rendererCallers = [];
    const walkR = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((e) => {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) walkR(rel); else if (/\.(js|jsx)$/.test(e.name) && /generateLectureFromPptV2\s*\?*\.?\(/.test(read(rel))) rendererCallers.push(rel);
    });
    walkR('src/renderer');
    ok(rendererCallers.length === 0 && !fs.existsSync(path.join(ROOT, 'prompts/lecture-full-script-flexible.md')),
      `⑨ 死文件纪律：v2:generateLectureFromPpt 无前端调用方 → lecture-full-script.md / lecture-from-ppt.md 不做 flexible 副本（日后接线此条会挂，提醒补非五段分支）${rendererCallers.length ? ' ← ' + rendererCallers.join(', ') : ''}`);
  }

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
