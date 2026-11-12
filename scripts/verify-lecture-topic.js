#!/usr/bin/env node
/**
 * verify-lecture-topic.js — 课堂讲稿「专题讲义」+ 讲稿阶段 3 步（2026-10-04 老师拍板）
 *
 *   老师：讲稿不是对着课件逐页解释，是围绕一节核心内容的口播式专题报告，课后师生能流畅阅读；
 *         来源统一放文末按板块归集，正文零标记；参考极客时间文稿；全部课程（含广纺织）。
 *         讲稿阶段从 7 块收成 3 步：①生成 ②审阅修改 ③确认与导出；删除「补充教学素材」。
 *
 *   ① 格式（shared/lecture-format 唯一实现）：读者版整理 / 幂等 / 文末出处解析 / 体检
 *   ② 生成端（services/lecture-topic.service + prompts/lecture-topic.md）
 *   ③ 下游认格式：字数 / 确认校验 / 批量复核 / 引用核验 / 课件导出备注 / 开场句 / 自动修复
 *   ④ 接线：生成入口一步出稿、正式稿不再 9 维审改、批量不代确认、对话改稿归文末、安全阀
 *   ⑤ 界面 3 步
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const lf = require(path.join(ROOT, 'src/shared/lecture-format.js'));

const RAW = [
  '# cwc · 第 1 节 · 我们如何用 Claude Code · 课堂讲稿', '', '> 这一讲走通一条链路。', '',
  '## 一、开场：当客户说"AI 做的系统我不放心"', '', '你好，我们从一个场景开始〔来源：01-how-we-claude-code.md·第1段〕。问题落在三处〔来源：01-how-we-claude-code.md·第5-7段；课程级事实〕。', '',
  '## 二、probe-based 验证', '', '验证不等于测试〔来源：01-how-we-claude-code.md·第44、45段〕。', '', '```ts', 'verdictOf(x) // 〔来源：不该被处理〕', '```', '',
  '## 三、搬进政企项目', '', '先找一个小场景试点〔来源：01-how-we-claude-code.md·第630段〕。', '',
  '## 小结', '', '1. 先访谈出规格。', '',
  '## 思考题', '', '1. 网络不通时验收报告怎么写？', '',
  '## 参考与出处', '', '- AI 自己乱写的一行',
].join('\n');

console.log('① 格式');
const R = lf.toReaderVersion(RAW);
const body = lf.splitRefs(R).body;
ok(!/〔来源：01-/.test(body.replace(/```[\s\S]*?```/g, '')) && /verdictOf\(x\) \/\/ 〔来源：不该被处理〕/.test(body), '读者版：正文出处标注全部移走；代码块原样不动');
ok(/^## 参考与出处$/m.test(R) && /- 一、开场：当客户说"AI 做的系统我不放心" —— 01-how-we-claude-code\.md 第1、5–7段；课程级事实/.test(R)
  && /- 二、probe-based 验证 —— 01-how-we-claude-code\.md 第44、45段/.test(R) && !/AI 自己乱写/.test(R), '文末按板块归集（连续段号压成 5–7；AI 自写的出处节丢弃重建）');
ok(lf.toReaderVersion(R) === R && lf.toReaderVersion(lf.toReaderVersion(R)) === R, '幂等：老师改过再整理一遍，出处不丢、不重复');
const notes = lf.parseEndnotes(R);
ok(notes.filter((e) => e.file === '01-how-we-claude-code.md').map((e) => e.paragraph).join() === '1,5,6,7,44,45,630' && notes.find((e) => e.section === '二、probe-based 验证'), '文末出处解析：段号展开、板块标题带连字符也不切错');
const OLD = '# 课 · 第 1 节 · x · 课堂讲稿\n## 第 1 页 · 《封面》（约 5 分钟）\n**教师讲述：**\n同学们好〔来源：a.md·第1段〕\n**课堂动作附栏：**\n- 教师：板书';
ok(lf.isTopicLecture(R) && !lf.isTopicLecture(OLD) && !lf.isTopicLecture(''), '格式判定：专题讲义 是；旧逐页稿 否（下游据此分流，旧数据行为不变）');
ok(lf.openingLine(R) === '你好，我们从一个场景开始', '开场句取正文第一句（不是标题 / 导语）');
const bad = lf.auditTopicLecture('# t\n\n## 一、开场\n\n同学们，看这一页。一会请两位同学分享，给大家 3 分钟。〔来源：a.md·第1段〕\n\n## 小结\n\n1. x', { adultLearners: true });
ok(bad.issues.length >= 3 && bad.inlineCites === 1 && bad.studentAddress === 2 && bad.classroom.some((c) => /页码/.test(c)) && bad.classroom.some((c) => /互动/.test(c)), `体检抓得到：正文残留出处 / 页码 / 课堂指令 / 成人称「同学 / 同学们」/ 板块过少（${bad.issues.length} 项）`);
ok(lf.auditTopicLecture(R).issues.length === 0, '合格稿体检零问题（代码块里的标注不算）');

console.log('② 生成端');
const lt = require(path.join(ROOT, 'src/main/services/lecture-topic.service.js'));
const spA = lt.systemPromptOf({ title: 'T · 第 1 节 · 主题 · 课堂讲稿', hours: 2, adultLearners: true, speechBudget:{status:'ready',totalMinutes:120,speakingMinutes:40,rateCharsPerMinute:160,targetChars:6400,assumptions:['语速是假设']} });
const spS = lt.systemPromptOf({ title: 'T', hours: 2, adultLearners: false });
ok(/# T · 第 1 节 · 主题 · 课堂讲稿/.test(spA) && /6400/.test(spA) && /不用"同学们""同学"/.test(spA) && /"同学们"都可以/.test(spS) && !/\{\{/.test(spA), '提示词：标题 / 讲述预算（40分钟×160字，非120分钟全口播）/ 成人与学生两种称呼规则都填好，无残留占位符');
const pm = read('prompts/lecture-topic.md');
ok(/极客时间/.test(pm) && /按.*课件.*顺序|逐页框架/.test(pm) && /你不要自己写「参考与出处」/.test(pm) && /页码/.test(pm) && /课堂动作/.test(pm) && /小结/.test(pm) && /思考题/.test(pm), '提示词规则：极客时间文风 / PPT页序 / 出处就地标由系统归文末 / 禁页码与课堂指令 / 小结 + 思考题');
const bb = lt.designBackboneText({ teachingObjectives: { knowledge: ['k1'], skill: ['s1'], emotion: ['e1'] }, keyPoints: ['重点甲'], difficulties: ['难点乙'], postClass: { homework: ['作业丙'] } });
ok(/知识目标：k1/.test(bb) && /技能目标：s1/.test(bb) && /素养目标：e1/.test(bb) && /重点甲/.test(bb) && /难点乙/.test(bb) && /作业丙/.test(bb), '教学设计骨架：三维目标 + 重点 + 难点 + 作业');
const dg = lt.pptDigestText([{ pageType: '封面', title: '封面X' }, { pageType: '知识讲解', title: '契约规则', keyContent: ['a', 'b'] }]);
ok(/契约规则/.test(dg) && /封面X/.test(dg) && /按课件顺序/.test(dg), '课件提纲保留封面和全部页序');
ok(lt.qualityMetaOf({ issues: [] }).reviewSkipped === true && lt.qualityMetaOf({ issues: ['x'] }).reviewSkipped === true
  && require(path.join(ROOT, 'src/main/services/review.service.js')).reviewGate(lt.qualityMetaOf({ issues: [] })).gate === 'acknowledge', '程序体检不冒充语义审核：零问题仍需教师知情确认');

ok(/讲述时间待补/.test(spS) && !/正文约 6000/.test(spS), '缺少讲授时间不再按总学时推字数');
ok(/环节共 30 分钟，其中讲授 10 分钟/.test(lt.speechBudgetText({status:'ready',speakingMinutes:10,rateCharsPerMinute:200,targetChars:2000,allocation:[{name:'实操',minutes:30,speakingMinutes:10}]})), '预算提示明确区分混合环节总时间和其中讲授时间');
ok(/lecture-policy/.test(spA) && /因果归因/.test(spA) && /逐项解释/.test(spA) && /模型自检不是独立验证/.test(spA), '生成加载共同策略：类比映射、归因边界与独立验收');
// Verify that general factual boundaries reach the assembled generation prompt.
// These are policy delivery checks, not evidence that a model obeyed them.
for (const [name, clauses] of [
  ['可并存陈述不误判矛盾', ['同一主体、对象、时间、范围和条件', '需求存在与覆盖证据不足可以同时成立']],
  ['证据状态不跨维度互斥', ['互斥状态必须属于同一判定维度', '正文不完整、待责任人确认可以并存']],
  ['有输入不等于有答案', ['输入有内容不等于足以支持答案', '不能把有文件时的所有拒答都判漏读']],
  ['比较统一统计规则而非结果', ['计数规则及分母定义一致', '不要求两组结果或错误数量相同']],
  ['除零与排序占位分开', ['C/P与T/P不可计算', '排序占位约定，不是除零的数学结果']],
  ['名称不证明实体或内容', ['不能证明文件实体存在或正文支持某项主张']],
]) ok(clauses.every((clause) => spA.includes(clause)), `共同策略覆盖：${name}`);
ok(/teacherActions/.test(read('src/main/services/lecture-topic.service.js')) && /讲清机制/.test(lt.designBackboneText({inClass:{phases:[{phase:'理论',teacherActions:'讲清机制',studentActions:'复述'}]}})), '设计骨架兼容teacherActions和studentActions字段');
console.log('③ 下游认格式');
const longR = R.replace('先找一个小场景试点', '先找一个小场景试点。' + '把方法讲透。'.repeat(800));
const q = require(path.join(ROOT, 'src/main/v2/quality.js'));
ok(q.teacherNarrationCharCount(longR) === lf.bodyCharCount(longR) && q.teacherNarrationCharCount(longR) > 4000, '字数：专题讲义按正文计（旧算法认「教师讲述」标记，会算成 0）');
const vq = q.validateLectureStage({ finalScript: longR, drafts: { a: longR }, selectedDraft: 'a' }, { requireFinal: true, totalHours: 2 });
ok(vq.errors.length === 0 && !vq.warnings.some((w) => /教师讲述 \/ 课堂动作|A\/B\/C|A 稿/.test(w)), '确认校验：不再因缺「教师讲述 / 课堂动作」结构拦确认，也不报候选稿提醒');
const br = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));
const art = (s) => ({ type: 'lecture_final', metadata: { lessonNumber: 1, theoryHours: 1, practiceHours: 1 }, content: { finalScript: s } });
const nb = { school: '中国移动人工智能研究室', courseMaterials: [{ fileName: '01-how-we-claude-code.md', text: Array.from({ length: 700 }, (_, i) => `第${i + 1}行：你好，我们从一个场景开始；问题落在三处；验证不等于测试；先找一个小场景试点`).join('\n') }] };
const rv = br.reviewLectureLesson(art(longR), { notebook: nb, allArtifacts: [] });
ok(!rv.findings.some((f) => /no-page-structure|minutes-ledger/.test(f.code)) && !rv.findings.some((f) => /^CIT/.test(f.code)), `批量复核：不报「无页级骨架」；文末出处核验通过（${rv.findings.map((f) => f.code).join(',') || '无问题'}）`);
const rvBad = br.reviewLectureLesson(art(longR.replace('验证不等于测试', '这一页先板书，验证不等于测试').replace('第630段', '第999段')), { notebook: nb, allArtifacts: [] });
ok(rvBad.findings.some((f) => f.code === 'LEC-topic-audit') && rvBad.findings.some((f) => f.code === 'CIT2'), '批量复核：正文课堂指令 → LEC-topic-audit；文末出处假段号 → CIT2');
const ppt = require(path.join(ROOT, 'src/main/export/ppt.js'));
ok(ppt._internals.buildLectureIndex(longR) === null && ppt._internals.buildLectureIndex(OLD) !== null, '导出课件：专题讲义不再按关键词硬切塞进讲者备注（用页上自己的备注）；旧逐页稿照旧');
const kg = require(path.join(ROOT, 'src/main/services/knowledge-graph.service.js'));
ok(kg.usedOpenings([art(R)], 2).map((x) => x.opening).join() === '你好，我们从一个场景开始', '开场雷同检查（INV11）取正文第一句');
const af = require(path.join(ROOT, 'src/main/services/lecture-autofix.service.js'));
for (const topic of [false, true]) {
  const missing = af.buildFixInstruction({ code: 'narration-short', detail: 'short' }, { hours: 120, topic });
  ok(missing.includes('讲述时间待补') && missing.includes('不得按总学时强行凑字') && !/300000|480000|240000|360000/.test(missing), `autofix ${topic ? 'topic' : 'legacy'}: missing speaking budget never derives word count from course hours`);
  const budgeted = af.buildFixInstruction({ code: 'narration-too-short', detail: 'short' }, { hours: 120, topic, speechBudget: { status: 'ready', speakingMinutes: 30, rateCharsPerMinute: 180, targetChars: 5400, totalMinutes: 120 } });
  ok(budgeted.includes('5400') && budgeted.includes('30') && !/300000|480000|240000|360000/.test(budgeted), `autofix ${topic ? 'topic' : 'legacy'}: uses explicit speaking budget`);
  const invalid = af.buildFixInstruction({ code: 'narration-short' }, { topic, speechBudget: { status: 'ready', speakingMinutes: 0, targetChars: -1 } });
  ok(invalid.includes('讲述时间待补'), `autofix ${topic ? 'topic' : 'legacy'}: invalid budget stays unbudgeted`);
}
const ins = af.buildCombinedInstruction([{ code: 'LEC-topic-audit', detail: 'x' }, { code: 'narration-short', detail: 'y' }, { code: 'minutes-ledger', detail: 'z' }], { hours: 2, topic: true });
ok(ins.fixableCount === 2 && /按课件顺序的通俗讲稿/.test(ins.instruction) && !/页级结构/.test(ins.instruction) && /板块/.test(ins.instruction), '自动修复：专题讲义换一套指令（按板块，不提页级结构；时长账这类页专属问题不修）');
ok(!af.validatePatchedScript(longR, longR.replace(/## 三、搬进政企项目[\s\S]*?(?=## 小结)/, '')).ok, '自动修复拒收：板块变少');

console.log('④ 接线');
const lh = read('src/main/ipc/v2/lesson.handlers.js');
ok(/const lt = require\('\.\.\/\.\.\/services\/lecture-topic\.service'\);[\s\S]{0,400}还没有教学设计/.test(lh) && /lt\.finalize\(raw, \{ adultLearners, anchorText, designText, pptPages:\s*pptPagesArr \}\)/.test(lh) && /lectureFormat: 'topic'/.test(lh), '生成入口：专题讲义一步出稿（按教学设计，不要求逐页骨架）→ 整理成读者版 → 体检 → 落库');
// 2026-10-04 老师「现在就删」：逐页讲稿形式取消，旧链路与应急开关不许再出现
const leftovers = [
  [/serializePptPagesForLecture|buildLectureEvidencePacks|injectEvidenceIntoSkeleton|reworkLectureScript|auditLectureScript|lecture-draft-parallel|reviewAndRevise|YUKE_LECTURE_FORMAT|lectureFormatOf/, lh, 'lesson.handlers'],
  [/YUKE_LECTURE_FORMAT|lectureFormatOf/, read('src/main/services/lecture-topic.service.js'), 'lecture-topic.service'],
  [/buildLectureEvidencePacks|injectEvidenceIntoSkeleton|reworkLectureScript|auditLectureScript/, read('src/main/services/source-contract.service.js'), 'source-contract'],
  [/generateLectureFromPpt/, read('src/preload/index.js') + read('src/server/credit.js') + read('src/main/api/ai-routing.json') + read('src/renderer/src/v2/workbench/lesson-matrix.js'), '登记表'],
  [/onGenerateFormal|lessonGenerateFormalV2/, read('src/renderer/src/v2/LectureStage.jsx'), 'LectureStage'],
].filter(([re, src]) => re.test(src)).map((x) => x[2]);
const goneFiles = ['src/main/script/lecture-from-ppt-generator.js', 'src/main/services/lecture-draft-parallel.service.js', 'prompts/lecture-from-ppt.md', 'prompts/lecture-full-script.md', 'prompts/lecture-phase.md'].filter((p) => fs.existsSync(path.join(ROOT, p)));
ok(!leftovers.length && !goneFiles.length, `逐页讲稿链路已删干净：无应急开关 / 逐页骨架 / 按页证据包 / 返工 / 并行 / 9 维审改 / 旧通道与生成器（残留：${[...leftovers, ...goneFiles].join('、') || '无'}）`);
const formalHandler = lh.slice(lh.indexOf("ipcMain.handle('v2:lessonGenerateFormal'"), lh.indexOf("ipcMain.handle('v2:lessonSave'"));
ok(/lt\.finalize\(text, \{ adultLearners: isAdultLearners\(notebook\), anchorText, designText: lt\.designTextOf\(_design\), pptPages:[^\r\n]+\}\)/.test(formalHandler)
  && /LECTURE_SOURCE_CHANGED/.test(formalHandler) && !/chatJson\s*\(|reviewAndRevise\s*\(/.test(formalHandler),
  '正式稿校验来源后只做清洗 + 读者版整理 + 体检，不另调模型审改');
ok(/if \(lfx\.isTopicLecture\(currentScript\)\) newScript = lfx\.toReaderVersion\(newScript\)/.test(lh) && /if \(topicLecture\) patched = lfx\.toReaderVersion\(patched\)/.test(lh), '对话改稿 / 自动修复：新标注归到文末');
{
  const bs = read('src/main/ipc/v2/batch-step.handlers.js');
  const lec = bs.slice(bs.indexOf("ipcMain.handle('v2:lectureLessonBatchStep'"), bs.indexOf('// ── 测验 / 作业'));
  ok(/if \(payload\.autoConfirm !== true\) \{[\s\S]{0,200}awaitingConfirm: true/.test(lec) && !/v2:lessonGenerateFormal|v2:lessonSave/.test(lec)
    && /lessonMeta: meta, autoConfirm: true/.test(read('src/main/v2/course-flow-segments.js')) && !/autoConfirm/.test(read('src/renderer/src/v2/LectureStage.jsx')),
  '批量：页面手动批量一次生成后停在待确认；只有课程会话托管带 autoConfirm 才确认（体检未过留草稿）；不再走正式稿 / 另存');
}

console.log('⑤ 界面 3 步');
const ls = read('src/renderer/src/v2/LectureStage.jsx');
const steps = [...ls.matchAll(/step=\{(\d)\}[^>]*\stitle="([^"]+)"/g)].map((m) => `${m[1]}${m[2]}`);
ok(steps.join('|') === '1生成|2审阅修改|3确认与导出', `讲稿阶段 3 步：${steps.join(' → ')}`);
ok(!/补充教学素材/.test(ls) && !/fetchUrl|onUploadFile/.test(ls) && /data-testid="lecture-topic-audit"/.test(ls) && /用自己的稿替换/.test(ls) && /💬 AI 对话修改/.test(ls) && /周老师朗读/.test(ls),
  '删「补充教学素材」；正文上方显示自动核查；保留 AI 对话修改 / 用自己的稿替换 / 朗读');

// ═══ ⑥ 禁编造（2026-10-04 部署 3150994 后第 1 节讲稿实测原文 fixtures/lecture-topic/fde-l1-round1.md，老师拍板 1–5 全修）═══
(async () => {
  console.log('⑥ 禁编造 / 元说明 / 出处规范 / 只讲本节');
  const real = read('scripts/e2e/fixtures/lecture-topic/fde-l1-round1.md').replace(/^<!--[\s\S]*?-->\r?\n/, '');
  const mat = '1. 我们的工作流分三个阶段。\n阶段 3 是 Vite + React 待办应用，开发服务固定在 5199 端口。\n四种判定 PASS | FAIL | BLOCKED | SKIP。\n';
  const anchor = lt.anchorTextOf({ notebook: { courseMaterials: [{ fileName: '01-how-we-claude-code.md', text: mat }] }, lessonNumber: 1 });
  const au = lf.auditTopicLecture(real, { adultLearners: true });
  ok(au.anecdotes.length === 3 && au.anecdotes.some((s) => /我上个月碰到一个中国移动的FDE兄弟/.test(s)) && au.anecdotes.some((s) => /我自己试过/.test(s)) && au.anecdotes.some((s) => /某运营商的智慧客服项目/.test(s)),
    '①亲历 / 虚构案例：实测 3 处全抓到（"上个月 FDE 兄弟""我自己试过""某运营商项目"）');
  const nums = lt.unsupportedNumbers(real, anchor).map((x) => x.token);
  ok(['12分钟', '15分钟', '3天', '5分钟', '100%'].every((t) => nums.includes(t)) && !nums.includes('5199'), `①无据数字：12 分钟 / 15 分钟 / 3 天 / 5 分钟 / 100% 全抓到，端口号不误报（${nums.join(' ')}）`);
  ok(lt.unsupportedNumbers('## 一、开场\n\n假设你的项目验收要 3 天，用这套方法可以缩短。\n\n## 二\n\nx\n## 三\n\ny\n## 小结\n\nz', anchor).length === 0, '①明确写成「假设」的场景放行');
  ok(au.reminders > 1 && au.studentAddress === 2 && au.issues.some((x) => /合规 \/ 脱敏提醒出现/.test(x)) && au.issues.some((x) => /称「同学」/.test(x)), `④合规提醒 ${au.reminders} 次（>1 报）；成人课称「同学」2 处（单字也算）`);
  const fixed = lf.toReaderVersion(real);
  ok(!/系统将自动归集|引用标注已按要求/.test(fixed), '②给系统的话「（注：…系统将自动归集…）」整行删掉');
  const refs = lf.splitRefs(fixed).refs;
  ok(!/·第\d+段、课程级事实|课件·|教学设计难点/.test(refs) && /本节教学设计/.test(refs) && /本节课件/.test(refs) && /01-how-we-claude-code\.md 第2、5、266段；课程级事实/.test(refs),
    '③文末出处规范化：混写拆开、课件 / 教学设计归为「本节课件 / 本节教学设计」、同一文件合并一行');
  ok(lf.toReaderVersion(fixed) === fixed, '③规范化后再整理一遍不变（幂等）');
  // 无完整逐页证据的旧二次重写停用：保留原文、明确待审、零额外调用。
  const sus = lt.suspectsOf(real, anchor);
  let repairCalls = 0;
  const repairAi = { chatJson: async () => { repairCalls++; return '不应调用'; } };
  const r1 = await lt.repairSuspects({ aiClient: repairAi, raw: real, suspects: sus });
  ok(repairCalls === 0 && !r1.repaired && r1.raw === real, '①发现可疑句仍保留逐字原稿，不触发额外付费重写');
  ok(r1.reviewRequired && r1.before === sus.length && r1.issues.length === sus.length && /未自动二次改写/.test(r1.reason), '①可疑句和原因完整留待审，不把未修订当通过');
  const r2 = await lt.repairSuspects({ aiClient: repairAi, raw: real, suspects: [] });
  ok(repairCalls === 0 && !r2.repaired && !r2.reviewRequired && r2.raw === real && r2.reason === '', '①无可疑项不额外调用、不伪造修复成功');
  const fin = lt.finalize(real, { adultLearners: true, anchorText: anchor });
  ok(fin.audit.issues.some((x) => /无据数字/.test(x)) && lt.qualityMetaOf(fin.audit).reviewSkipped === true, '①仍有残留 → 体检标出、确认前老师知情（reviewSkipped）');
  // 提示词与接线
  const sp = lt.systemPromptOf({ title: 'T', hours: 2, adultLearners: true });
  ok(/不编亲历/.test(sp) && /不编案例/.test(sp) && /不编数字/.test(sp) && /只讲本节/.test(sp) && /不要标「课件·××」「教学设计××」/.test(sp) && /不要在正文里写任何给系统看的说明/.test(sp),
    '提示词：不编亲历 / 案例 / 数字；只讲本节工具；出处只认素材与课程级事实；不写给系统的话');
  ok(/const suspects = lt\.suspectsOf\(raw, anchorText, \{ designText \}\)/.test(lh) && /lt\.repairSuspects\(/.test(lh), '生成入口保留可疑项核查与待审回执');
  const brv = br.reviewLectureLesson(art(real), { notebook: { school: '中国移动人工智能研究室', courseMaterials: [{ fileName: '01-how-we-claude-code.md', text: mat }] }, allArtifacts: [] });
  ok(brv.findings.some((f) => f.code === 'LEC-unsupported-numbers') && brv.findings.some((f) => f.code === 'LEC-topic-audit' && /编造/.test(f.detail)) && af.isFixable('LEC-unsupported-numbers'),
    '批量复核报「无据数字」「疑似编造」，AI 先修可修');
  const ds = read('src/main/services/design.service.js');
  ok(/不要把整张清单都抄进本节/.test(ds) && /fivePhase\s*\n?\s*\? `软件工具（\*\*只能用这些，禁止出现清单外的工具名\*\*）：\$\{courseContext\.softwareTools\}`/.test(ds),
    '⑤设计端：非五段课程「整门课工具清单只选本节用到的」；广纺织原句一字不动');

  // ═══ ⑦ 第三轮验收遗留（2026-10-04：别节专有名词 / 合规只留一处 / 培训学校成人 / 课件无据数字）═══
  console.log('⑦ 第三轮验收遗留');
  const tr = require(path.join(ROOT, 'src/main/services/textbook-retrieval.service.js'));
  const mats7 = [
    { fileName: '01-how.md', text: 'phase-3-verify data-verify 契约' },
    { fileName: '02-rightmodel.md', text: 'tau2-bench 扫描 tau2-bench 选型 tau2-bench 报告 eval-audit-and-sweep x3 eval-audit-and-sweep eval-audit-and-sweep session_id session_id session_id' },
    { fileName: '07-research.md', text: 'research-desk research-desk research-desk' },
    { fileName: '08-production.md', text: '多智能体协作 人工确认 流式事件' },
    { fileName: '09-battle.md', text: '擂台赛 探针 token' },
  ];
  const ft8 = tr.foreignTermsOf(mats7, 8);
  ok(ft8.includes('tau2-bench') && ft8.includes('eval-audit-and-sweep') && !ft8.includes('research-desk') && !ft8.includes('session_id'),
    `别节专有名词：第 8 节禁 tau2-bench（第 2 节）；相邻第 7 节的 research-desk 放行（回顾 / 预告）；代码标识 session_id 不收（${ft8.join('、')}）`);
  ok(tr.crossLessonTerms('掌握tau2-bench框架下模型选型扫描', mats7, 8).join() === 'tau2-bench' && tr.crossLessonTerms('x', mats7, 8).length === 0 && tr.foreignTermsOf([{ fileName: '通用.md', text: 'tau2-bench tau2-bench tau2-bench' }], 8).length === 0,
    '实测第 8 节设计写 tau2-bench → 抓到；没有本节编号素材 → 不判（无据可判）');
  const d8 = br.reviewDesignLesson({ lessonMeta: { lessonNumber: 8 }, teachingObjectives: { knowledge: ['掌握tau2-bench框架下模型选型扫描'] }, ideologicalElements: ['y'] }, null, { notebook: { courseMaterials: mats7 } });
  ok(d8.findings.some((f) => f.code === 'SRC-cross-lesson-term' && /tau2-bench/.test(f.detail)), '批量复核：设计出现别节专有名词 → SRC-cross-lesson-term');
  ok(/以下是本课程其他节素材专有的工具 \/ 项目名，本节素材里没有，\*\*不要写进本节\*\*/.test(read('src/main/services/design.service.js')) && /if \(fivePhase\) return '';/.test(read('src/main/services/design.service.js'))
    , '设计（非五段）保留邻课工具审查；广纺织设计 prompt 不加');
  ok(!/lt\.foreignTermsText\(/.test(lh) && /lecture-context\.service.*evidenceText/.test(lh), '讲稿使用逐页已选素材证据，不再用旧文件名跨课禁词误拦合法依赖');
  // 合规只留一处（第 1 节第二轮实测原文：5 处）
  const real2 = read('scripts/e2e/fixtures/lecture-topic/fde-l1-round2.md').replace(/^<!--[\s\S]*?-->\r?\n/, '');
  const fin2 = lt.finalize(real2, { adultLearners: true });
  ok(lf.auditTopicLecture(real2, { adultLearners: true }).reminders === 5 && fin2.audit.reminders === 1 && fin2.audit.issues.length === 0, `合规提醒：实测 5 处 → 生成时自动只留第一处（体检零问题）`);
  ok(!/涉。|之前。|注意：如果[^。]*。$/m.test(fin2.script) && /生成可评审的spec。/.test(fin2.script), '只删提醒那一小句、不留半截话（「涉及」不被当连接词切开；只剩引导语的整句删）');
  const { stripReminder } = require(path.join(ROOT, 'src/shared/ppt-design-alignment.js'));
  ok(stripReminder('课堂表现：考核考勤、课堂参与度及合规遵守情况') === '课堂表现：考核考勤、课堂参与度' && stripReminder('如果访谈内容涉及客户真实信息，输入前必须做脱敏处理') === '', '课件同一函数：并列项照删；「涉及」不切');
  // 成人学员
  const tmx = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  ok(tmx.isAdultLearners({ school: '移动智能体培训学校', name: 'x' }) && tmx.isAdultLearners({ school: '', learnerProfile: '面向在职 AI 前置部署工程师', name: 'x' })
    && !tmx.isAdultLearners({ school: '某某职业技术学院', name: 'x' }) && !tmx.isAdultLearners({ school: '', learnerProfile: '中职二年级学生', name: 'x' })
    && !tmx.isAdultLearners({ school: '广州市纺织服装职业学校', name: '服装产品传播' }),
    '成人学员：进度表实填「移动智能体培训学校」→ 成人（培训机构）；学情写在职工程师 → 成人；职业学院 / 中职学生 / 广纺织 → 否');
  // 课件无据数字
  const pp = read('src/main/script/ppt-pipeline-v2.js');
  ok(/副标题删去无据数字/.test(pp) && /lt\.unsupportedNumbers\(s, anchor\)/.test(pp) && pp.indexOf('副标题删去无据数字') > pp.indexOf('if (_flexDesign) {\n    const _cc'),
    '课件：副标题带无据数字的那一段删掉（只对非五段课程）');
  const segs = 'Claude Code 3步访谈法 · 12分钟产出可评审spec初稿'.split(/\s*[·｜|]\s*/).filter((s) => !lt.unsupportedNumbers(s, lt.anchorTextOf({ notebook: { courseMaterials: [{ fileName: '01-a.md', text: '三步访谈' }] }, lessonNumber: 1 })).length);
  ok(segs.join(' · ') === 'Claude Code 3步访谈法', '实测第 1 节 S4「12 分钟产出可评审 spec 初稿」→ 删掉这一段');
  const pr8 = br.reviewPptLesson({ metadata: { lessonNumber: 1 }, content: { pptPages: [{ pageNumber: 4, title: 't', keyContent: ['12分钟产出spec'] }] } },
    { notebook: { courseMaterials: [{ fileName: '01-a.md', text: '三步访谈' }] }, allArtifacts: [{ type: 'design_doc', status: 'confirmed', metadata: { lessonNumber: 1 }, content: { x: '30分钟' } }] });
  ok(pr8.findings.some((f) => f.code === 'PPT-unsupported-numbers' && /12分钟/.test(f.detail)), '批量复核：课件要点里的无据数字 → PPT-unsupported-numbers');
  console.log(`\nverify-lecture-topic: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
