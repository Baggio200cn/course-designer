#!/usr/bin/env node
/**
 * verify-gz-l4-review.js — 广纺织第 4 节（服装历史传播）三件套核查的回归（2026-10-04）
 *
 *   老师用真实成品测：设计达标；讲稿 / 课件查出的问题全部转成断言（反馈处理铁律：已修反馈必转断言）。
 *   夹具 = 第 4 节真实讲稿 / 设计 / 课件页（scripts/e2e/fixtures/lecture-topic/gz-l4*）；误报对照 = FDE 第 1 节两轮讲稿 + 素材、FDE 第 1 节第 6 轮课件、广纺织旧课件样本。
 *
 *   讲稿（全部课程，讲稿格式是老师同意的铁律 6 例外）：
 *     ① 设计「三步法（挖掘文化内涵、匹配产品定位、提炼传播话术）」被改名丢步 → 步骤名必须原样出现；
 *     ② 主例子「关羽绿袍」素材 / 设计里没有 → 无据主例子；
 *     ③ 学情分析「形象思维能力强」写进讲稿 → 生成端整句删 + 体检报。
 *   课件（老师拍板「只加检查和确定性修正」，生成 prompt 一字不动）：
 *     ④ 致谢页下节预告与进度表矛盾 → 五段课程也走 alignNextLessonPreview；
 *     ⑤ 学习目标页只有知识目标 → 五段课程也走 ensureObjectivesPage；
 *     ⑥ 「上节课…服装历史传播」/「之前做的纹样解析作业」/ 标题「解析表意规律」配思政要点 → PPT-coherence；
 *     ⑦ 备注引「服装产品传播 - 第03课-….pptx」：节次写在文件名中间也认（检索与复核同一把尺）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FX = path.join(ROOT, 'scripts/e2e/fixtures/lecture-topic');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const fx = (f) => fs.readFileSync(path.join(FX, f), 'utf8');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const clone = (x) => JSON.parse(JSON.stringify(x));

const lf = require(path.join(ROOT, 'src/shared/lecture-format.js'));
const lt = require(path.join(ROOT, 'src/main/services/lecture-topic.service.js'));
const coh = require(path.join(ROOT, 'src/shared/ppt-lesson-coherence.js'));
const cc = require(path.join(ROOT, 'src/shared/ppt-closing-consistency.js'));
const al = require(path.join(ROOT, 'src/shared/ppt-design-alignment.js'));
const tr = require(path.join(ROOT, 'src/main/services/textbook-retrieval.service.js'));

const GZ = fx('gz-l4.md');
const DESIGN = JSON.parse(fx('gz-l4-design.json'));
const PAGES = JSON.parse(fx('gz-l4-ppt.json'));
const DESIGN_TEXT = lt.designTextOf(DESIGN);
const GZ_ANCHOR = [DESIGN_TEXT, fx('gz-l4-ref-ppt.txt'), JSON.stringify(PAGES)].join('\n');
const FDE = [fx('fde-l1-round1.md'), fx('fde-l1-round2.md')];
const FDE_ANCHOR = fx('fde-l1-material.md');

console.log('\n① 设计方法步骤名原样');
const methods = lf.namedMethodsOf(DESIGN_TEXT);
ok(methods.length === 1 && methods[0].name === '三步法' && methods[0].steps.join('|') === '挖掘文化内涵|匹配产品定位|提炼传播话术', `从设计里认出「三步法：${(methods[0] || { steps: [] }).steps.join(' → ')}」`);
const gaps = lf.missingMethodSteps(GZ, methods);
ok(gaps.length === 1 && gaps[0].missing.includes('匹配产品定位'), `第 4 节讲稿缺步骤名：${(gaps[0] || { missing: [] }).missing.join('、')}`);
const fixedSteps = GZ.replace('第一步：深挖文化内涵', '第一步：挖掘文化内涵').replace('第二步：三维拆解元素', '第二步：匹配产品定位').replace('第三步：对接市场需求', '第三步：提炼传播话术');
ok(lf.missingMethodSteps(fixedSteps, methods).length === 0, '三步都按设计原名写 → 不报');
ok(lt.designBackboneText(DESIGN).includes('三步法：挖掘文化内涵 → 匹配产品定位 → 提炼传播话术'), '生成输入的设计骨架单列「三步法」步骤名（要求一字不改）');
ok(lf.namedMethodsOf('{"x":"按三步走完成"}').length === 0 && lf.namedMethodsOf('').length === 0, '设计里没有带括号列步骤的方法 → 不判');

console.log('\n② 无据主例子');
const terms = lf.unanchoredExampleTerms(GZ, GZ_ANCHOR).map((x) => x.term).sort();
ok(terms.join('|') === '关羽|绿袍', `第 4 节讲稿：抓到「${terms.join('」「')}」（素材 / 设计 / 课件里 0 次，反复当例子）`);
FDE.forEach((t, i) => { const x = lf.unanchoredExampleTerms(t, FDE_ANCHOR); ok(x.length === 0, `FDE 第 1 节第 ${i + 1} 轮讲稿 × 本节素材：0 误报（${x.map((y) => y.term).join('、')}）`); });
ok(lf.unanchoredExampleTerms(GZ, '').length === 0, '没有核对依据 → 不判');

console.log('\n③ 学情分析不进讲稿');
ok(lf.learnerProfileSentences(GZ).length === 1, '第 4 节讲稿：「…形象思维能力强…」1 句');
const stripped = lf.stripLearnerProfileTalk(GZ);
ok(!/形象思维/.test(stripped) && /今天我们就当一次服装符号解码师/.test(stripped) && lf.splitRefs(stripped).refs === lf.splitRefs(GZ).refs, '整句删掉，同段其余句子和文末出处不动');
FDE.forEach((t, i) => ok(lf.learnerProfileSentences(t).length === 0 && lf.stripLearnerProfileTalk(t) === t, `FDE 第 ${i + 1} 轮讲稿不受影响`));

console.log('\n①②③ 接线：体检 / 定点改写 / 生成规则');
const fin = lt.finalize(GZ, { anchorText: GZ_ANCHOR, designText: DESIGN_TEXT });
ok(!/形象思维/.test(fin.script) && fin.audit.issues.some((x) => /三步法.*匹配产品定位/.test(x)) && fin.audit.issues.some((x) => /关羽/.test(x)) && lt.qualityMetaOf(fin.audit).reviewSkipped,
  `finalize：删学情句；体检报方法改名 + 无据主例子；确认前老师知情（${fin.audit.issues.length} 项）`);
const sus = lt.suspectsOf(GZ, GZ_ANCHOR, { designText: DESIGN_TEXT });
ok(sus.some((x) => !x.sentence && /匹配产品定位/.test(x.reason)) && sus.some((x) => !x.sentence && /关羽/.test(x.reason)), '定点改写的问题清单含两条整篇级问题');
(async () => {
  let repairCalls = 0;
  const pendingRepair = await lt.repairSuspects({ aiClient: { chatJson: async () => { repairCalls++; return GZ; } }, raw: GZ, suspects: sus, designBackbone: lt.designBackboneText(DESIGN) });
  ok(repairCalls === 0 && pendingRepair.raw === GZ && pendingRepair.repaired === false && pendingRepair.reviewRequired === true
    && pendingRepair.before === sus.length && JSON.stringify(pendingRepair.issues) === JSON.stringify(sus),
  '可疑项原样入待审：不通过缺少逐页证据的旧入口二次改稿，不伪报修复成功');
  FDE.forEach((t, i) => ok(lt.suspectsOf(t, FDE_ANCHOR, { designText: '' }).every((x) => x.sentence), `FDE 第 ${i + 1} 轮：不多出整篇级问题`));
  const sp = lt.systemPromptOf({ title: 'T', hours: 2, adultLearners: false });
  ok(/专业案例优先从素材中选/.test(sp) && /设计可提出教学假设，但不能证明真实项目事实/.test(sp) && /不能借类比添加专业知识或真实项目结论/.test(sp) && /步骤名\*\*一字不改\*\*/.test(sp) && /学情分析[\s\S]*不要写进讲稿/.test(sp), '生成规则：专业案例依素材、明确教学假设与生活类比不冒充事实；方法步骤名不改；学情分析不写进讲稿');
  const lh = read('src/main/ipc/v2/lesson.handlers.js');
  ok(/const designText = lt\.designTextOf\(designData\)/.test(lh)
    && /lt\.finalize\(raw, \{ adultLearners, anchorText, designText, pptPages:pptPagesArr \}\)/.test(lh)
    && /lt\.finalize\(text, \{ adultLearners: isAdultLearners\(notebook\), anchorText, designText: lt\.designTextOf\(_design\), pptPages:/.test(lh),
  '生成稿 / 老师改后稿两个入口都带设计原文与课件页序体检');
  const br = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));
  const lec = br.reviewLectureLesson({ metadata: { lessonNumber: 4, theoryHours: 1, practiceHours: 1 }, content: { finalScript: GZ } },
    { notebook: { name: '服装产品传播2026', school: '广州市纺织服装职业学校', courseMaterials: [{ fileName: '服装产品传播 - 第04课-四大名著的服装符号学智慧解析.pptx', text: fx('gz-l4-ref-ppt.txt') }] },
      allArtifacts: [{ type: 'design_doc', status: 'confirmed', metadata: { lessonNumber: 4 }, content: DESIGN }, { type: 'ppt_outline', metadata: { lessonNumber: 4 }, content: { pptPages: PAGES } }] });
  const lecD = lec.findings.filter((f) => f.code === 'LEC-topic-audit').map((f) => f.detail).join('；');
  ok(/匹配产品定位/.test(lecD) && /关羽/.test(lecD) && /学情/.test(lecD), '批量复核（讲稿）：三类问题都报');

  console.log('\n④⑤ 课件确定性修正（五段课程也走）');
  const p4 = clone(PAGES);
  const ch = cc.alignNextLessonPreview(p4, { nextLessonTopic: '服装文学传播', currentTopic: '服装历史传播' });
  ok(ch.length >= 2 && ch.every((c) => c.pageNumber === 14) && /服装文学传播/.test(p4[13].keyContent[1]) && /服装文学传播/.test(p4[13].speakerNotes) && JSON.stringify(p4[12]) === JSON.stringify(PAGES[12]),
    `致谢页「下节课学习服装传播核心要素」→「服装文学传播」（${ch.length} 处）；总结页本来就对，不动`);
  const p5 = clone(PAGES);
  const obj = al.ensureObjectivesPage(p5, DESIGN);
  ok(obj && obj._objectivesRewritten && ['知识目标', '技能目标', '素养目标'].every((k) => p5[1].keyContent.some((x) => x.startsWith(k))), '学习目标页只有知识目标 → 按设计改成知识 / 技能 / 素养三维');
  const pp = read('src/main/script/ppt-pipeline-v2.js');
  const elseAt = pp.indexOf('} else if (hasDesign) {');
  ok(elseAt > pp.indexOf('if (_flexDesign) {\n    const _cc') && /alignNextLessonPreview\(pages, \{ nextLessonTopic, currentTopic/.test(pp.slice(elseAt, elseAt + 1500)) && /ensureObjectivesPage\(pages, designContent\)/.test(pp.slice(elseAt, elseAt + 1500)),
    '课件生成端：五段课程分支只接这两条（其余对齐规则仍只对非五段）');

  console.log('\n⑥ 课件前后说法体检');
  const iss = coh.lessonCoherenceIssues(PAGES, { topic: '服装历史传播', prevHomework: ['建立个人学习档案并完成能力图谱1.0绘制'] });
  const sig = iss.map((x) => `P${x.pageNumber}:${x.code}`).sort().join(' ');
  ok(sig === 'P5:titleContentMismatch P7:phantomHomework P7:selfAsPrevious', `第 4 节课件：${sig}`);
  ok(!coh.lessonCoherenceIssues(PAGES, { topic: '服装历史传播', prevHomework: null }).some((x) => x.code === 'phantomHomework'), '拿不到上一节设计 → 不判「不存在的作业」');
  ok(!coh.lessonCoherenceIssues([{ pageNumber: 2, title: 'x', speakerNotes: '对照上节课做的纹样解析作业看看。' }], { topic: 't', prevHomework: ['完成3款纹样解析练习'] }).length, '上一节作业里确实有 → 不报');
  const fdeR6 = JSON.parse(read('scripts/e2e/fixtures/ppt-design-alignment/fde-l1-round6.json'));
  ok(coh.lessonCoherenceIssues(fdeR6.pages, { topic: '我们如何用 Claude Code：从访谈到可验证交付', prevHomework: null }).length === 0, 'FDE 第 1 节第 6 轮课件：0 误报');
  const gzOld = JSON.parse(read('scripts/e2e/fixtures/ppt-count-consistency/gz-samples.json'));
  const oldHits = gzOld.sources.flatMap((s) => coh.lessonCoherenceIssues(s.pages, { topic: '', prevHomework: null }));
  ok(oldHits.length === 0, `广纺织旧课件样本 ${gzOld.sources.length} 份：0 误报（${oldHits.map((x) => x.detail.slice(0, 20)).join('；')}）`);
  const ppt = br.reviewPptLesson({ metadata: { lessonNumber: 4, topic: '服装历史传播' }, content: { pptPages: PAGES } },
    { notebook: { name: '服装产品传播2026', school: '广州市纺织服装职业学校', courseMaterials: [] }, allArtifacts: [{ type: 'design_doc', status: 'confirmed', metadata: { lessonNumber: 3 }, content: { postClass: { homework: ['建立个人学习档案'] } } }] });
  const codes = ppt.findings.map((f) => f.code);
  ok(codes.filter((c) => c === 'PPT-coherence').length === 3 && codes.includes('SRC-cross-lesson'), '批量复核（课件）：PPT-coherence 3 条 + 引用别节（第 03 课）');

  console.log('\n⑦ 文件名中间的节次');
  ok(tr.lessonOfFileName('服装产品传播 - 第03课-服装产品传播起因与文化基因解读.pptx') === 3 && tr.lessonOfFileName('服装产品传播 - 第04课-四大名著的服装符号学智慧解析.pptx') === 4, '「课程名 - 第03课-…」认作第 3 节');
  ok(tr.lessonOfFileName('《服装产品传播》课程建设报告（文本还原）.md') === 0 && tr.lessonOfFileName('服装产品传播-行业报告与案例资源库.md') === 0 && tr.lessonOfFileName('服装产品传播 课程结构明细表.xlsx') === 0, '没写节次的仍是全课通用');
  ok(tr.lessonOfFileName('02-rightmodel.md') === 2 && tr.lessonOfFileName('第6课 xx.md') === 6 && tr.lessonOfFileName('教材第3版.pdf') === 0 && tr.lessonOfFileName('C:\\素材\\03-x.md') === 3, '原有写法不变（开头编号 / 开头第N课）；「第3版」不算');
  ok(tr.crossLessonCitations(PAGES[8].speakerNotes, 4).length === 1, '第 4 节课件 P9 备注引第 03 课 → 报引用别节');
  const mats = [{ fileName: '服装产品传播 - 第03课-a.pptx', text: 'a' }, { fileName: '服装产品传播 - 第04课-b.pptx', text: 'b' }, { fileName: '课程建设报告.md', text: 'c' }];
  ok(tr.materialsForLesson(mats, 4).map((m) => m.fileName).join('|') === '服装产品传播 - 第04课-b.pptx|课程建设报告.md', '第 4 节检索只用第 04 课 + 通用文件（检索与复核同一把尺）');

  console.log(`\nverify-gz-l4-review: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
