#!/usr/bin/env node
/**
 * verify-courseware-content-quality.js — 课件内容质量四项系统修复门禁（2026-10-02 老师「你现在就开始系统来修」；零 AI）
 *
 * 老师核查 FDE 第 1 节成品发现：
 *   E 封面画出两个小学生——配图人物规则写「中国学生/教师/职业人员」，出图模型把「学生 + 课程」画成中小学生
 *   A 致谢页下节预告「核心命令实操」与总结页「选对模型」矛盾——致谢页没拿到进度表里的下节标题
 *   B 六页副标题各写「25 分钟」合计 150 > 120——同一环节拆成几页，每页都抄环节时长
 *   F 副标题 10.5pt 强调色压深灰底、页型标签 10pt 斜体、要点 15.5pt——投影看不清
 *
 *   ① E 人物规则：唯一判定 teaching-mode.imagePersonRuleOf；广纺织 null（prompt 原件逐字不动）；其余成年人 + 禁儿童
 *   ② A/B 页间一致性：shared/ppt-closing-consistency 行为（用第 1 节真文字）；生成端只在非五段课程调用
 *   ③ 下节标题唯一实现 nextLessonTopicOf（生成端与导出端体检共用，ppt.handlers 不再自己查进度表）
 *   ④ F 导出版式字号 / 对比度
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };

const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
const helpers = require(path.join(ROOT, 'src/shared/v2-stage-helpers.js'));
const cc = require(path.join(ROOT, 'src/shared/ppt-closing-consistency.js'));

const GZ = { school: '广州市纺织服装职业学校', name: '服装产品传播' };
const FDE = { school: '中国移动人工智能研究室', name: 'cwc工作室智能体课程系列-anthropic团队提供' };
const ORIGINAL_RULE_HEAD = '【人物构图规则】①画面以环境/物品/场景为主体，人物面积不超过画面总面积的20%；②人物如出现，必须是东亚面孔（中国学生/教师/职业人员）';

function partPerson() {
  console.log('\n① E 配图人物规则按受众（广纺织原件不动）');
  ok(tm.imagePersonRuleOf(GZ) === null, '广纺织（五段法）→ null，走原人物规则');
  const fdeRule = tm.imagePersonRuleOf(FDE);
  ok(typeof fdeRule === 'string' && /成年人/.test(fdeRule) && /严禁儿童、中小学生、校服/.test(fdeRule) && !/中国学生/.test(fdeRule), 'FDE / 其他学校 → 成年人规则，明确禁儿童 / 中小学生 / 校服，不再出现「中国学生」');
  ok(tm.imagePersonRuleOf({ school: '', name: '' }) === tm.ADULT_PERSON_RULE, '学校空、课程名无领域特征 → 通用包 → 成年人规则');
  const page = { pageType: '封面', pageNumber: 1, title: 't', imagePrompt: '课程开场：学员围坐讨论\n' + ORIGINAL_RULE_HEAD + '，严禁欧美白人；' };
  const args = (personRule) => ({ courseName: '服装产品传播', page, template: {}, aspect: '16:9', quality: 'low', customRequirements: page.imagePrompt, globalImageStyle: '', textContext: { school: GZ.school, courseNames: [GZ.name], personRule } });
  const gzNo = helpers.buildPptLockedPrompt(args(undefined));
  const gzNull = helpers.buildPptLockedPrompt(args(tm.imagePersonRuleOf(GZ) || ''));
  ok(gzNo === gzNull && gzNull.includes(ORIGINAL_RULE_HEAD), '广纺织：传 null 与不传完全相同（逐字），原人物规则保留');
  const fdeP = helpers.buildPptLockedPrompt(args(fdeRule));
  ok(fdeP.includes('严禁儿童') && !fdeP.includes('中国学生'), 'FDE：系统人物规则换成成年人版，提示词里早先烤进去的旧人物规则也一并换掉');
  ok(/personRule: require\('\.\.\/\.\.\/shared\/teaching-mode'\)\.imagePersonRuleOf\(notebook\)/.test(read('src/main/v2/runtime.js')),
    '服务端出图唯一卡点（v2:generatePptPageCandidates → buildPptLockedPrompt）按课程取人物规则');
  const bad = ['src/main', 'src/shared', 'src/renderer/src'].flatMap((d) => walk(path.join(ROOT, d)))
    .filter((f) => /\.(js|mjs|jsx)$/.test(f) && !/teaching-mode\.js$/.test(f))
    .filter((f) => /严禁儿童、中小学生/.test(fs.readFileSync(f, 'utf8')));
  ok(bad.length === 0, `成年人人物规则只在 teaching-mode 一处定义（别处自写 ${bad.length} 处）`);
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}

function partClosing() {
  console.log('\n② A/B 页间一致性（第 1 节真文字）');
  const T = '选对模型：用评测做质量-成本-时延权衡';
  const pages = [
    { pageNumber: 12, pageType: '总结收束', subtitle: '回顾Claude Code全链路 · 完成POC需求spec初稿 · 下节讲评测权衡', keyContent: ['回顾Claude Code全链路三阶段', '下节主题：选对模型：用评测做质量-成本-时延权衡'], speakerNotes: '有疑问现在可以提，下节课讲大家关心的模型选型权衡。' },
    { pageNumber: 13, pageType: '谢谢', subtitle: '我们如何用 Claude Code · 第1节 · 2学时', keyContent: ['课后可登录平台下载素材', '下节课我们将学习Claude Code核心命令的实操应用'], speakerNotes: '本节课我们讲完了全流程。下节课我们带着问题做实操练习，有问题随时留言。' },
  ];
  const warn = cc.checkNextLessonPreview(pages, { nextLessonTopic: T });
  ok(warn.length === 2 && warn.every((w) => w.pageNumber === 13), '只报 S13 的两处错预告（要点 + 备注）；S12 写对的（含意译「模型选型权衡」「讲评测权衡」）不误报');
  const changes = cc.alignNextLessonPreview(pages, { nextLessonTopic: T });
  ok(changes.length === 2 && pages[1].keyContent[1] === `下节预告：${T}` && pages[1].speakerNotes === `本节课我们讲完了全流程。下节课我们学习「${T}」，有问题随时留言。`
    && pages[0].keyContent[1] === `下节主题：${T}` && pages[1].keyContent[0] === '课后可登录平台下载素材', '对齐：错的两处换成进度表真标题，备注只换说错下节的那一小句（2026-10-03 S15 备注被整句换掉只剩 29 字），其余一字不动');
  console.log('\n②b 代码图独占整页只给步骤类流程图 / 表格版式（2026-10-03 FDE 第 1 节 S14 总结页）');
  const spp = require(path.join(ROOT, 'src/shared/slide-point-plan.js'));
  const dr = require(path.join(ROOT, 'src/main/services/diagram-renderer.service.js'));
  const STEP = { pageType: '操作步骤', layoutType: 'diagram-center', diagram: { diagramType: 'flowchart', steps: [{ title: 'a' }, { title: 'b' }] } };
  const TBL = { pageType: '验收标准', layoutType: 'table', diagram: { diagramType: 'compare', columns: [{ title: 'a', items: ['1'] }, { title: 'b', items: ['2'] }] } };
  const SUM = { pageType: '总结收束', diagram: { diagramType: 'cards', cards: [{ title: 'A', desc: 'x' }, { title: 'B', desc: 'y' }] } };
  ok(dr.diagramRenderDecision(STEP).render && dr.diagramRenderDecision(TBL).render && dr.diagramRenderDecision({ ...STEP, diagram: { diagramType: 'timeline', steps: [{ title: 'a' }, { title: 'b' }] } }).render,
    '步骤类流程图 / 时间线、表格版式页 → 照旧代码渲染');
  ok(!dr.diagramRenderDecision(SUM).render && /改走文生图/.test(dr.diagramRenderDecision(SUM).reason), '总结页卡片图 → 不代码渲染，改走文生图（要点照常显示）');
  const ppt = require(path.join(ROOT, 'src/main/export/ppt.js'));
  const norm = ppt._internal && ppt._internal.normalizePageList ? ppt._internal.normalizePageList : null;
  const referenceRenderer = read('src/main/export/reference-slides.js');
  ok(referenceRenderer.includes('sp.isDiagramImagePage(page) && sp.diagramOwnsPage(page)') && referenceRenderer.includes('diagram ? [] : sp.pointItems(page.keyContent)'),
    '非步骤类图片保留为参考配图，不能占页挤掉正文；仅步骤图沿用独占页规则');
  ok(spp.diagramOwnsPage(STEP) && spp.diagramOwnsPage(TBL) && !spp.diagramOwnsPage(SUM) && /SP_DIAGRAM_OWN_RE/.test(read('src/renderer/src/v2/slide-compositor.js')), '唯一判定 diagramOwnsPage（合成图共享规则区已同步生成）');
  void norm;
  ok(cc.alignNextLessonPreview([{ pageNumber: 13, pageType: '谢谢', keyContent: ['下节课学习别的'] }], { nextLessonTopic: '' }).length === 0, '取不到下节标题（最后一节）→ 不动，不编造');
  ok(cc.checkNextLessonPreview([{ pageNumber: 5, pageType: '知识讲解', keyContent: ['下节课学习别的'] }], { nextLessonTopic: T }).length === 0, '只管收尾页（谢谢 / 总结收束 / 总结 / 封底），正文页不碰');
  const sp = [
    { pageNumber: 3, sourceDesignSection: 'A', subtitle: '政企POC交付共性痛点梳理 · 环节1 · 25分钟' },
    { pageNumber: 4, sourceDesignSection: 'A', subtitle: 'Claude Code全链路3阶段+合规要求 · 25分钟讲解' },
    { pageNumber: 5, sourceDesignSection: 'A', subtitle: 'Claude使用需严格遵守单位信息安全规定' },
    { pageNumber: 6, sourceDesignSection: 'B', subtitle: '3步核心动作 + 政企需求调研适配方案 · 25分钟教学' },
    { pageNumber: 7, sourceDesignSection: 'B', subtitle: '25分钟需求访谈方法演示，含3个核心动作+离线替代方案' },
  ];
  const d = cc.dedupeSectionDurations(sp);
  ok(d.map((x) => x.pageNumber).join() === '4,7' && sp[0].subtitle === '政企POC交付共性痛点梳理 · 环节1 · 25分钟' && sp[1].subtitle === 'Claude Code全链路3阶段+合规要求'
    && sp[3].subtitle.includes('25分钟') && sp[4].subtitle === '需求访谈方法演示，含3个核心动作+离线替代方案' && sp[2].subtitle === 'Claude使用需严格遵守单位信息安全规定',
    '同一环节多页只留第一页「25分钟」，后面页删时长（其余文字不动）；不同环节各自保留');
  const pipe = read('src/main/script/ppt-pipeline-v2.js');
  ok(/if \(_flexDesign\) \{\s*const _cc = require\('\.\.\/\.\.\/shared\/ppt-closing-consistency'\);\s*const _prev = _cc\.alignNextLessonPreview\(pages, \{ nextLessonTopic, currentTopic: \(lessonMeta && lessonMeta\.topic\) \|\| '' \}\);\s*const _dur = _cc\.dedupeSectionDurations\(pages\);/.test(pipe),
    '生成端：只对非五段课程收口（广纺织产物逐字不变，铁律 6）');
  ok(/if \(_flexDesign && \/谢谢\|感谢\/\.test\(String\(page\.pageType \|\| ''\)\)\) \{[\s\S]{0,200}【致谢页写作约束】/.test(pipe) && /不要编造平台名称、答疑时效、助教安排/.test(pipe),
    '生成端：非五段课程致谢页喂进度表真标题 + 不许编平台 / 答疑时效承诺');
}

function partNextTopic() {
  console.log('\n③ 下节标题唯一实现');
  const ph = read('src/main/ipc/v2/ppt.handlers.js');
  ok(/nextLessonTopicOf\(db, notebookId, lessonMeta\?\.lessonNumber\)/.test(ph) && !/schedule_table/.test(ph), 'v2:generatePptPlan 调 nextLessonTopicOf，不再自己查进度表');
  const eh = read('src/main/ipc/export.handlers.js');
  ok(/ectx\.nextLessonTopicOf\(db, notebookId, exportLessonNumber\)/.test(eh) && /checkNextLessonPreview\(publication\.pptPages/.test(eh), '导出端体检同一份：错预告列进导出完成提示（只报不改）');
}

async function partNextTopicBehavior() {
  const ectx = require(path.join(ROOT, 'src/main/services/ppt-export-context.service.js'));
  const db = {
    getLatestArtifact: async () => ({ content: { schedule: [{ session: 2, content: '选对模型：用评测做质量-成本-时延权衡' }] } }),
    listArtifacts: async () => [{ metadata: { lessonNumber: 3 }, content: { lessonMeta: { topic: '上线你的第一个托管智能体' } } }],
  };
  ok(await ectx.nextLessonTopicOf(db, 1, 1) === '选对模型：用评测做质量-成本-时延权衡' && await ectx.nextLessonTopicOf(db, 1, 2) === '上线你的第一个托管智能体' && await ectx.nextLessonTopicOf(db, 1, 9) === '',
    '行为：进度表优先、下一节设计兜底、都没有返回空');
}

function partLayout() {
  console.log('\n④ F 导出版式字号 / 对比度');
  const ppt = read('src/main/export/reference-slides.js');
  ok(ppt.includes('size: 22, minSize: 16') && ppt.includes('plan.chunks'), '正文22pt/最小16pt，长内容续页保留');
  ok(/fontSize: 18, color: style.title/.test(ppt), '副标题18pt，采用老师主题文字色');
  ok(!/yk-page-type|italic: true/.test(ppt), '取消旧小字号斜体页型标签，不强制旧视觉模板');
  ok(ppt.includes('slide.background = { color: style.bg }') && ppt.includes('margin + width + .35') && !ppt.includes('transparency'), '文字在主题底色上与图片分区，不再用固定蓝底/透明遮罩压字');
}

async function partReattach() {
  console.log('\n⑤ 重新生成后旧页图不贴到内容不同的新页（2026-10-03 FDE 第 1 节 S6 / S8 / S11）');
  const r = require(path.join(ROOT, 'src/main/v2/ppt-page-image-resolver.js'));
  const db = { listArtifacts: async ({ type }) => (type === 'ppt_page_image'
    ? [{ id: 1, parentArtifactId: 9, content: { pageId: 'ppt-page-6', pageNumber: 6, lessonNumber: 1, title: '访谈方法', imagePath: '/old6.png' } },
      { id: 2, parentArtifactId: 9, content: { pageId: 'ppt-page-2', pageNumber: 2, lessonNumber: 1, title: '学习目标', imagePath: '/old2.png', imageSource: 'diagram' } },
      { id: 3, parentArtifactId: 9, content: { pageId: 'ppt-page-3', pageNumber: 3, lessonNumber: 1, imagePath: '/old3.png' } }]
    : [{ id: 9, metadata: { lessonNumber: 1 } }]) };
  const out = await r.attachPptPageImages(db, 1, [
    { id: 'ppt-page-6', pageNumber: 6, title: '可验证架构' },
    { id: 'ppt-page-2', pageNumber: 2, title: '学习 目标' },
    { id: 'ppt-page-3', pageNumber: 3, title: '痛点引入' },
  ], 1);
  ok(!out[0].imagePath && out[1].imagePath === '/old2.png' && out[2].imagePath === '/old3.png',
    '页号相同、标题不同（重新生成）→ 不贴旧图（页面显示待配图，补缺会重画并查字）；同标题（忽略空白）照贴；图记录无标题的历史数据维持原匹配');
  ok(out[1].imageSource === 'diagram' && out[2].imageSource === '', '独立页图回贴保留代码图来源，历史图不推断来源');
  ok(r.samePageTitle({ title: '访谈方法' }, { title: '可验证架构' }) === false && r.samePageTitle({ title: '' }, { title: 'x' }) === true, 'samePageTitle：都有标题才比');
  ok(/title: page\.title \|\| '',/.test(read('src/main/v2/runtime.js')), '写侧：页图记录本来就存页标题（读侧据此判断）');
  ok(/attachPptPageImages\(db, notebookId, rawPages, lessonNumber\)/.test(read('src/main/ipc/v2/image-batch-run.handlers.js')), '配图查字体检读页图与课件读取同一份回贴（outline 里本身不存图路径）');
}

function partCapDedupe() {
  console.log('\n⑥ 要点不硬切 + 跨页去重（2026-10-03 FDE 第 1 节第 4 轮 S6 / S8）');
  const dd = require(path.join(ROOT, 'src/shared/ppt-page-dedupe.js'));
  const long = 'phase-1-exploration的PROMPT.MD包含三个核心动作：头脑风暴受众、用AskUserQuestion工具访谈、挖掘模糊点产出spec';
  ok(dd.capPoint(long) === long && long.length > 70, `${long.length} 字的要点原样保留（原来 70 字硬切成「……挖掘模糊」）`);
  const huge = '甲'.repeat(90) + '，' + '乙'.repeat(60);
  ok(dd.capPoint(huge) === '甲'.repeat(90) && dd.capPoint('丙'.repeat(150)).length === 120, '超过 120 字：在标点处断开；没有合适标点才硬切 120');
  const pipe = read('src/main/script/ppt-pipeline-v2.js');
  ok(/require\('\.\.\/\.\.\/shared\/ppt-page-dedupe'\)\.capPoint\(stripEnum\(x\)\)/.test(pipe) && !/stripEnum\(x\)\.slice\(0, 70\)/.test(pipe), '生成端页详情归一走 capPoint（不再 slice(0, 70)）');
  const pages = [
    { pageNumber: 6, pageType: '知识讲解', keyContent: ['phase-1-exploration的PROMPT.MD包含三个核心动作', '运行提示词后Claude Code会弹出选择题开展访谈', '无法访问Claude的学员可采用两两结对模拟访谈的替代方案，同样能完成需求梳理与规格输出', '该提示词设计方法可直接用于政企客户需求调研会前自我校验，提前排查需求漏项提升调研效率'] },
    { pageNumber: 7, pageType: '操作步骤', keyContent: ['拆解PROMPT.MD核心结构', '运行提示词演示自动访谈', '讲解无法访问Claude时的两两结对模拟访谈替代方案'] },
    { pageNumber: 8, pageType: '知识讲解', keyContent: ['这套Claude Code访谈方法可直接用于政企客户需求调研会前自我校验，提前排查需求漏项，大幅提升调研效率', '针对无法访问Claude的网络受限场景，可采用两两结对模拟访谈的替代方案落地实施', 'AI生成的访谈spec需经FDE与客户逐条确认，不得直接作为合同附件使用'] },
    { pageNumber: 9, pageType: '知识讲解', keyContent: ['组件输出带data-verify-*属性的机器可读契约', 'PASS/FAIL/BLOCKED/SKIP四类状态对应明确判定规则', '同一条runFixture()执行路径同时服务三类消费者'] },
  ];
  const ch = dd.dedupeAcrossPages(pages);
  ok(ch.length === 1 && ch[0].pageNumber === 8 && ch[0].like.pageNumber === 6 && pages[2].keyContent.length === 2 && /合同附件/.test(pages[2].keyContent[1]),
    'FDE 第 1 节真文字：S8「调研会前自我校验」与 S6 重复（0.82）→ 从 S8 删掉；S8 至少留 2 条');
  ok(pages[1].keyContent.length === 3 && pages[3].keyContent.length === 3, '操作步骤页不动（步骤要连贯）；讲同一主题但不重复的页（S9）不误删');
  ok(dd.dedupeAcrossPages([{ pageNumber: 1, pageType: '知识讲解', keyContent: ['甲乙丙丁戊己', 'x'] }, { pageNumber: 2, pageType: '总结收束', keyContent: ['甲乙丙丁戊己', 'y', 'z'] }]).length === 0, '总结页回顾前面内容是本分，不删');
  const goals = [
    { pageNumber: 1, pageType: '封面', keyContent: ['掌握Claude Code用AskUserQuestion工具做需求访谈、产出spec初稿的完整流程', '理解可验证交付的data-verify契约规则', '熟悉生成多套HTML原型方案'] },
    { pageNumber: 2, pageType: '知识讲解', title: '学习目标', keyContent: ['掌握Claude Code借助AskUserQuestion工具辅助需求访谈、产出可评审spec的核心流程', '理解可验证交付核心逻辑与data-verify契约规则，确保交付成果可量化核验', '熟悉Claude Code基于需求规范生成多套HTML原型方案的操作路径'] },
    { pageNumber: 8, pageType: '知识讲解', title: '可验证架构', keyContent: ['理解可验证交付核心逻辑与data-verify契约规则，确保交付成果可量化核验', '验证仪表盘含PASS/FAIL/BLOCKED/SKIP四种状态', '验证逻辑仅读取DOM契约字段不涉内部实现'] },
  ];
  ok(dd.dedupeAcrossPages(goals).length === 0 && goals[1].keyContent.length === 3 && goals[2].keyContent.length === 3,
    '2026-10-03 回归：封面隐藏要点 / 学习目标页预告了后面内容，不算「讲过」——S2 学习目标保住 3 条，后面展开的页也不被删');
  console.log('\n⑦ 素材按文件名编号对应节次（2026-10-03 老师拍板 A：第 1 节 S12 混进第 2 节的 tau2-bench）');
  const tr = require(path.join(ROOT, 'src/main/services/textbook-retrieval.service.js'));
  ok(tr.lessonOfFileName('01-how-we-claude-code.md') === 1 && tr.lessonOfFileName('02-rightmodel.md') === 2 && tr.lessonOfFileName('第06课_函数下.md') === 6
    && tr.lessonOfFileName('第 6 节 教案.docx') === 6 && tr.lessonOfFileName('10-agent.md') === 10 && tr.lessonOfFileName('2026年行业报告.pdf') === 0 && tr.lessonOfFileName('课程标准.pdf') === 0,
    '文件名开头的节次识别（01- / 第06课 / 第 6 节 / 10-）；「2026年…」「课程标准」这类不算编号');
  const mats = [
    { fileName: '01-how-we-claude-code.md', kind: '教材原文', purposes: ['content'], text: '本节考核：课堂表现占30%，当堂实操成果占40%，课后作业占30%。验收以 spec 产出质量为准。' },
    { fileName: '02-rightmodel.md', kind: '教材原文', purposes: ['content'], text: '考核与验收：没有自有评测集的学员，采用 tau2-bench 航空客服域作为评测替身。' },
    { fileName: '课程标准.pdf', kind: '教材原文', purposes: ['content'], text: '课程考核原则：过程性评价与结果性评价结合，验收标准公开。' },
  ];
  const hit = tr.retrieveForLesson(mats, { topic: '实操验收标准', keyPoints: ['考核', '验收'], lessonNumber: 1 }, { purposes: ['content'] });
  const srcs = new Set((hit.passages || []).map((p) => p.source));
  ok(hit.ok && srcs.has('01-how-we-claude-code.md') && srcs.has('课程标准.pdf') && !srcs.has('02-rightmodel.md') && !/tau2/.test(JSON.stringify(hit.passages)),
    '第 1 节检索：本节文件 + 通用文件入围，第 2 节编号文件（tau2-bench）不参与');
  const hit2 = tr.retrieveForLesson(mats, { topic: '实操验收标准', keyPoints: ['考核', '验收'], lessonNumber: 2 }, { purposes: ['content'] });
  ok(hit2.ok && !(hit2.passages || []).some((p) => p.source === '01-how-we-claude-code.md'), '第 2 节检索同理：不用第 1 节文件');
  const hit0 = tr.retrieveForLesson(mats, { topic: '实操验收标准', keyPoints: ['考核', '验收'] }, { purposes: ['content'] });
  ok(hit0.ok && new Set((hit0.passages || []).map((p) => p.source)).size === 3, '没有节次的检索（整门课层面）→ 三个文件都可用（原样）');
  console.log('\n⑧ 封面标题是占位词 → 用本节主题（2026-10-03 老师导出被拦「封面缺具体课程主题（当前="课程封面"）」）');
  const dg = require(path.join(ROOT, 'scripts/verify-delivery-gate.js'));
  const cv = [{ pageType: '封面', title: '课程封面' }, { pageType: '知识讲解', title: '学习目标' }];
  const r1 = dg.fillGenericCoverTitle(cv, '我们如何用 Claude Code：从访谈到可验证交付');
  ok(r1.changed && cv[0].title === '我们如何用 Claude Code：从访谈到可验证交付' && dg.checkCoverHasTopic(cv).length === 0, '占位词「课程封面」→ 本节主题，导出门禁随之放行');
  const cv2 = [{ pageType: '封面', title: '服装产品传播的起源' }];
  ok(!dg.fillGenericCoverTitle(cv2, '别的主题').changed && cv2[0].title === '服装产品传播的起源', '正常封面标题不动（广纺织等）');
  ok(!dg.fillGenericCoverTitle([{ pageType: '封面', title: '课程封面' }], '').changed, '没有本节主题 → 不动（门禁照常拦，提示老师）');
  ok(/deliveryGate\.fillGenericCoverTitle\(publication\.pptPages, _topic\)/.test(read('src/main/ipc/export.handlers.js')) && read('src/main/ipc/export.handlers.js').indexOf('fillGenericCoverTitle') < read('src/main/ipc/export.handlers.js').indexOf('let gateBlocks = [];')
    && /fillGenericCoverTitle\(pages, lessonMeta && lessonMeta\.topic\)/.test(read('src/main/script/ppt-pipeline-v2.js')), '导出端（门禁之前，存量课件不必重新生成）与生成端都调这一份');
  const callers = ['src/main/services/design.service.js', 'src/main/services/quiz.service.js', 'src/main/services/homework.service.js'];
  ok(callers.every((f) => /lessonNumber: Number\(lessonMeta\.lessonNumber\) \|\| 0,   \/\/ 2026-10-03 老师拍板 A/.test(read(f))),
    '教学设计 / 测验 / 作业的素材检索都带本节节次（课件、讲稿原来就带）——串节的上游（设计）一并堵住');
  ok(/const _dd = require\('\.\.\/\.\.\/shared\/ppt-page-dedupe'\)\.dedupeAcrossPages\(pages\);/.test(pipe) && pipe.indexOf('const _dd =') > pipe.indexOf('if (_flexDesign) {\n    const _cc') , '生成端：跨页去重只在非五段课程收口里调用（广纺织产物逐字不变）');
  ok(/页与页讲的内容不能重叠/.test(read('prompts/ppt-outline-flexible.md')) && /不顺带重复别页的提醒/.test(read('prompts/ppt-page-detail-flexible.md'))
    && !/页与页讲的内容不能重叠/.test(read('prompts/ppt-outline.md')) && !/不顺带重复别页的提醒/.test(read('prompts/ppt-page-detail.md')),
    'prompt：非五段副本加「页间不重叠 / 不顺带重复提醒」；广纺织原件不动');
}

async function partDesignAlignment() {
  console.log('\n⑨ 课件对齐教学设计（2026-10-03 FDE 第 1 节第 6 轮真实课件：重难点复述三页 / 路线图冒充学习目标 / 作业与设计不符）');
  const al = require(path.join(ROOT, 'src/shared/ppt-design-alignment.js'));
  const fx = JSON.parse(read('scripts/e2e/fixtures/ppt-design-alignment/fde-l1-round6.json'));
  const pages = JSON.parse(JSON.stringify(fx.pages));
  const r = al.alignPagesToDesign(pages, fx.design);
  const titles = r.pages.map((p) => p.title);
  ok(r.report.recapDropped.map((c) => c.title).join() === '架构落地,合规使用' && titles.includes('工具适配') && !titles.includes('架构落地') && !titles.includes('合规使用'),
    'S5 / S9 / S12 都是 3 条难点的复述 → 只留第一张 S5，S9「架构落地」S12「合规使用」删掉；其余页一张不少');
  const remind = r.pages.filter((p) => p.title !== '学习目标').flatMap((p) => (p.keyContent || []).filter((x) => al.REMINDER_RE.test(String(x))).map(() => p.title));   // 目标页的素养目标「合规交付意识」是设计原文，不算重复提醒
  ok(remind.length === 1 && remind[0] === '痛点导入', `合规 / 脱敏提醒只在第一次出现处（痛点导入）讲一次（原来 ${fx.pages.flatMap((p) => p.keyContent.filter((x) => al.REMINDER_RE.test(x))).length} 处）`);
  ok(r.pages[1].title === '学习目标' && r.pages[1].keyContent.length === 3 && /^知识目标：/.test(r.pages[1].keyContent[0]) && /^素养目标：/.test(r.pages[1].keyContent[2]) && r.pages[2].title === '本节流程',
    '路线图页标题「学习目标」→「本节流程」；封面后按设计补一页真正的学习目标（知识 / 技能 / 素养）');
  const sum = r.pages.find((p) => p.pageType === '总结收束');
  ok(sum && sum.keyContent.some((x) => /^课后作业：完成Claude Code访谈实操，产出1份政企场景POC需求spec；梳理1个智慧客服或运维场景的可验证交付改造方案/.test(x)) && !sum.keyContent.some((x) => /形成1页要点文档/.test(x)),
    '总结页作业换成教学设计课后作业原文（原来「形成 1 页要点文档」）');
  ok(r.pages.every((p, i) => p.pageNumber === i + 1) && r.pages.length === fx.pages.length - 2 + 1, '页号按顺序重排（删 2 补 1）');
  ok(r.pages.filter((p) => Array.isArray(p._designFix) && p._designFix.length).length >= 4, '每处自动改动记在页上 _designFix（批量复核据此告诉老师改了什么）');
  const gzLike = [{ pageNumber: 1, pageType: '封面', title: '服装传播', keyContent: [] }, { pageNumber: 2, pageType: '知识讲解', title: '学习目标', keyContent: ['a', 'b', 'c'] }];
  // 2026-10-04 老师验收「学习目标要知识 / 技能 / 素养三维」：已有目标页不再补新页，但没分三维 → 原页改写成设计三维目标
  const objR = al.ensureObjectivesPage(gzLike, fx.design);
  ok(gzLike.length === 2 && objR === gzLike[1] && /^知识目标：/.test(gzLike[1].keyContent[0]) && /^技能目标：/.test(gzLike[1].keyContent[1]) && /^素养目标：/.test(gzLike[1].keyContent[2]),
    '已经有学习目标页 → 不再补新页；但要点没分三维（a/b/c）→ 原页改写成知识 / 技能 / 素养三条');
  const labelled = [{ pageNumber: 1, pageType: '封面', title: 'x', keyContent: [] }, { pageNumber: 2, pageType: '知识讲解', title: '学习目标', keyContent: ['知识：a', '技能：b', '素养：c'] }];
  ok(al.ensureObjectivesPage(labelled, fx.design) === null && labelled[1].keyContent[0] === '知识：a', '目标页已分三维 → 一字不动');
  // ── 2026-10-04 老师批量验收第 1–9 节（真实页面原文）──
  const l3 = [
    { pageNumber: 4, pageType: '知识讲解', title: '核心运行逻辑', keyContent: ['托管智能体按会话运行', '落地需严格落实运维敏感数据脱敏、故障样本更新、时延控制要求，兼顾合规性与成本控制'] },
    { pageNumber: 8, pageType: '知识讲解', title: '数据脱敏要求', keyContent: ['上传至Anthropic云端的故障日志必须提前完成敏感数据脱敏处理', '访问海外API需走合规通道，严格评估数据出境要求'] },
    { pageNumber: 10, pageType: '验收标准', title: '验收标准', keyContent: ['课堂表现：考核考勤、课堂参与度及合规遵守情况', '实操成果：核查spec完成质量'] },
    { pageNumber: 12, pageType: '操作步骤', title: '部署操作指南', keyContent: ['启动会话', '输入测试告警信息验证定位效果，完成敏感数据脱敏后提交结果'] },
  ];
  al.capReminderPoints(l3);
  const remPts = l3.filter((p) => p.title !== '数据脱敏要求').flatMap((p) => p.keyContent).filter((x) => al.REMINDER_RE.test(x));
  ok(remPts.length === 0 && l3[1].keyContent.length === 2, '第 3 节：有专讲页「数据脱敏要求」→ 它就是讲一次的地方；讲解 / 验收 / 步骤页里的提醒全删（旧规则豁免步骤 / 验收页，8 处删不掉）');
  ok(l3[2].keyContent[0] === '课堂表现：考核考勤、课堂参与度' && l3[3].keyContent[1] === '输入测试告警信息验证定位效果' && l3[0].keyContent[1] === '故障样本更新、时延控制要求，成本控制',
    '只删提醒那一小句，要点其余内容保留（「课堂表现：…及合规遵守情况」→「课堂表现：考核考勤、课堂参与度」）');
  const l1 = [
    { pageNumber: 3, pageType: '课程导入', title: '痛点引入', keyContent: ['需求模糊', '提前核查本地测试数据，完成脱敏后签署线上合规确认书提交MoMA平台'] },
    { pageNumber: 9, pageType: '知识讲解', title: '实操任务', keyContent: ['完成需求访谈', '输入内容务必先脱敏'] },
  ];
  al.capReminderPoints(l1);
  ok(l1[0].keyContent[1].includes('脱敏') && l1[1].keyContent.length === 1, '没有专讲页 → 全课第一次出现处保留，之后删（删完不成句的整条去掉）');
  const hwDesign = { postClass: { homework: ['完成本次课实训报告，梳理调优过程、数据对比、经验总结', '调研政企智能体POC场景的方案比选需求，思考擂台赛工具适配思路'] } };
  const l9 = [{ pageNumber: 12, pageType: '总结收束', title: '总结与作业', keyContent: ['托管智能体调优核心三要点', '探针评测存在适用局限', '完成本次实训报告，梳理调优过程、数据对比及个人经验总结', '调研政企智能体POC方案比选需求，思考擂台赛工具适配思路', '所学量化评测方法可直接复用至政企项目POC'] }];
  const hw9 = al.alignHomework(l9, hwDesign);
  ok(hw9 && l9[0].keyContent.length === 4 && /^课后作业：完成本次课实训报告/.test(l9[0].keyContent[2]) && l9[0].keyContent.filter((x) => /调研政企/.test(x)).length === 1,
    '第 9 节：作业两条都没带「作业」二字 → 合成一条「课后作业：设计原文」（学生看得出是作业，验收也认得出）');
  const ad = [{ pageNumber: 1, keyContent: ['请同学们分享'], speakerNotes: '各位同学好，一会邀请2位同学分享，同学们先想一想' }];
  al.addressAdults(ad);
  ok(ad[0].speakerNotes === '各位好，一会邀请2位学员分享，大家先想一想' && ad[0].keyContent[0] === '请大家分享', '成人学员：「同学们 / 各位同学 / 同学」→「大家 / 各位 / 学员」');
  const tmx = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  ok(tmx.isAdultLearners({ school: '中国移动人工智能研究室', name: 'cwc工作室智能体课程系列' }) && !tmx.isAdultLearners({ school: '广州市纺织服装职业学校', name: '服装产品传播' })
    && !tmx.isAdultLearners({ school: '某某职业技术学院', name: '电子商务' }) && !tmx.isAdultLearners({ school: '', name: 'x' }),
    '成人学员唯一判定：填了单位且不是学校（中国移动研究室）→ 是；广纺织 / 职业技术学院 / 没填 → 否');
  const trx = require(path.join(ROOT, 'src/main/services/textbook-retrieval.service.js'));
  const brx = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));
  ok(trx.crossLessonCitations('风险〔来源：02-rightmodel.md·第520段〕；本节〔来源：03-ship.md·第9段；通用资料.md·第1段〕', 3).join() === '02-rightmodel.md',
    '别节引用判定：第 3 节引 02-rightmodel.md 第 520 段（验收实测）→ 报；本节编号文件 / 无编号通用文件 → 不报');
  const dRev = brx.reviewDesignLesson({ lessonMeta: { lessonNumber: 3 }, teachingObjectives: { knowledge: ['x'] }, ideologicalElements: ['y'], inClass: { phases: [{ content: 'a〔来源：02-rightmodel.md·第520段〕' }] } }, null, {});
  const pRev = brx.reviewPptLesson({ metadata: { lessonNumber: 3 }, content: { pptPages: [{ pageNumber: 1, title: 't', keyContent: ['k〔来源：02-rightmodel.md·第1段〕'] }] } }, { notebook: {}, allArtifacts: [] });
  ok(dRev.findings.some((f) => f.code === 'SRC-cross-lesson') && pRev.findings.some((f) => f.code === 'SRC-cross-lesson') && pRev.status === 'warn',
    '批量复核：设计 / 课件引用别节素材 → SRC-cross-lesson 提示「多半是旧版，建议重新生成」（这次 2–9 节设计是 9-30 旧版，没人看得出来）');
  const pipe = read('src/main/script/ppt-pipeline-v2.js');
  ok(/alignPagesToDesign\(pages, designContent, \{ adultLearners \}\)/.test(pipe) && pipe.indexOf('alignPagesToDesign(pages, designContent') > pipe.indexOf('if (_flexDesign) {\n    const _cc'), '生成端只在非五段收口里调用（广纺织不调）；成人学员开关随参数传入');
  ok(/【本节课后作业（教学设计原文，写作业只能照此写，不得另编）】/.test(pipe) && /if \(_flexDesign && \/总结\/\.test/.test(pipe), '总结页生成时带上设计课后作业原文（原来没切片，只能编）');
  ok(/教学重点 \/ 难点不单独做「复述页」/.test(read('prompts/ppt-outline-flexible.md')) && !/复述页/.test(read('prompts/ppt-outline.md')), 'prompt：非五段大纲副本「重难点不单独做复述页 / 路线图不冒充目标」；广纺织原件不动');
  ok(/_designFix: page\._designFix/.test(read('src/main/index.js')) && /_designReview: page\._designReview/.test(read('src/main/index.js'))
    && /PPT-design-autofixed/.test(read('src/main/services/batch-review.service.js')) && /PPT-design-review/.test(read('src/main/services/batch-review.service.js')), '落库白名单保留 _designFix / _designReview；批量复核列出');

  console.log('\n⑩ AI 审查：课件对照教学设计（只报不改）');
  const rv = require(path.join(ROOT, 'src/main/services/ppt-design-review.service.js'));
  const pp = JSON.parse(JSON.stringify(fx.pages));
  let seenPrompt = null;
  const ai = { chatJson: async (a) => { seenPrompt = a; return '{"issues":[{"page":14,"problem":"写「当堂完成环境部署」，设计把环境部署放在课前任务","suggestion":"改为课前完成环境部署"},{"page":99,"problem":"不存在的页","suggestion":"x"}]}'; } };
  const issues = await rv.reviewPagesAgainstDesign({ aiClient: ai, designContent: fx.design, pages: pp, lessonMeta: { lessonNumber: 1, topic: '我们如何用 Claude Code' }, learners: '中国移动人工智能研究室业务 FDE（在职工程师）' });
  ok(issues.length === 1 && issues[0].page === 14 && /课前任务/.test(pp.find((p) => p.pageNumber === 14)._designReview[0]), '问题记到对应页 _designReview；页号不存在的（AI 幻觉）丢掉');
  ok(/课前任务：.*环境校验/.test(seenPrompt.userPrompt) && /课后作业：/.test(seenPrompt.userPrompt) && /教学环节：情境导入与课程总览（15分钟）/.test(seenPrompt.userPrompt) && /学员：中国移动/.test(seenPrompt.userPrompt) && /只报这四类/.test(seenPrompt.systemPrompt),
    '审查输入带设计的环节时长 / 课前任务 / 课后作业 / 学员身份（审查依据齐全）');
  const formulaPage = { pageNumber: 4, title: '指标', keyContent: [], dataPoint: 'cost_per_success=总成本/通过率', speakerNotes: '前言'.repeat(100) + '分母应为通过题数', diagram: { formula: 'C/P' } };
  const digest = rv.pagesDigest([formulaPage]);
  ok(digest.includes(formulaPage.dataPoint) && digest.includes('分母应为通过题数') && digest.includes('C/P'), '真实错误所在 dataPoint、完整备注、图表进入审查输入，不再遗漏公式');
  const { pptPagesContentEqual } = require(path.join(ROOT, 'src/main/services/ppt-page-writeback.service.js'));
  ok(pptPagesContentEqual([formulaPage], [JSON.parse(JSON.stringify(formulaPage))]), '未修改的课件数据仍可保留原确认');
  for (const [field, value] of [['summary', '请先独立判断，再核对原文'], ['dataPoint', 'cost_per_success=总成本/成功任务数'], ['caseExample', '样例数据，不代表客户实测'], ['interactionPrompt', '请复算成功任务的成本']]) {
    ok(!pptPagesContentEqual([formulaPage], [{ ...formulaPage, [field]: value }]), `${field} 修改后不可沿用旧确认，避免修过知识内容仍显示已确认`);
  }
  for (const [label, client] of [
    ['调用失败', { chatJson: async () => { throw new Error('429'); } }],
    ['无结果字段', { chatJson: async () => ({}) }],
    ['非法 JSON', { chatJson: async () => '{bad' }],
    ['截断', { chatJson: async () => ({ issues: [] }), lastMeta: { finishReason: 'length' } }],
  ]) {
    const unchecked = [JSON.parse(JSON.stringify(formulaPage))];
    const result = await rv.reviewPagesAgainstDesign({ aiClient: client, designContent: fx.design, pages: unchecked });
    ok(result.length === 0 && unchecked[0]._designReview.some(x => /审查未完成/.test(x)), `${label}：保留草稿并显示未审查，不冒充语义通过`);
  }
  const clean = [{ pageNumber: 1, title: 't' }];
  await rv.reviewPagesAgainstDesign({ aiClient: { chatJson: async () => ({ issues: [] }) }, designContent: fx.design, pages: clean });
  ok(!clean[0]._designReview, '有效空问题列表不制造审查失败告警');
  const ph = read('src/main/ipc/v2/ppt.handlers.js');
  ok(/!require\('\.\.\/\.\.\/\.\.\/shared\/teaching-mode'\)\.designUsesFivePhase\(designContent\)/.test(ph) && /reviewPagesAgainstDesign\(\{ aiClient, designContent, pages, lessonMeta/.test(ph), '生成课件落库前调用一次；五段法（广纺织）不调');
}

(async () => {
  console.log('\n═══ verify-courseware-content-quality · 课件内容质量四项系统修复 ═══');
  partPerson();
  partClosing();
  partNextTopic();
  await partNextTopicBehavior();
  partLayout();
  await partReattach();
  partCapDedupe();
  await partDesignAlignment();
  ok(/verify-courseware-content-quality\.js/.test(read('package.json').split('"verify:gate"')[1] || ''), '本门禁已串进 verify:gate');
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
