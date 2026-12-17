#!/usr/bin/env node
/**
 * verify-coverage-fix-ruler.js — 课件「AI 补漏/对齐」与复核同一把尺（2026-10-04 老师：补漏后按钮还亮是什么意思）
 *
 *   病根①：复核 INV8-assessment-unset 用「60 字窗口 + 免责句放行」，修复端 factsIssues 还是旧口径「整页 AND」
 *          → 第 8 节「不符页 1 → 1」，AI 写了"权重以老师课堂公布为准"仍判不符。
 *   病根②：按钮看「有无 INV9/INV8 发现」，含修复端不处理的 INV8-weight-dup → 修完照亮。
 *   病根③：rewrite 只换要点+口播，副标题/数据点里的旧百分比残留，改后校验又只查 AI 新给的那两段。
 *
 *   ① 同一把尺：一组样本页上，复核 INV8 考核两类 ⇔ 修复端 factsIssues 考核两类，逐页一致
 *   ② 老师实测复现：免责句 + 内容数据 80% → 两端都不判不符；rewrite 保留内容数据不再被拒
 *   ③ 改写范围：副标题残留 → 拒收且指出字段；fields.subtitle 改掉 → 通过、落到页上、复检归零
 *   ④ 按钮：只有 weight-dup → coverageFix.total=0（按钮不亮）；有不符页 → total>0 且 codes 对齐 finding.code
 *   ⑤ 接线：判定唯一实现在 course-facts.service；handler 无知识点清单仍做对齐；面板看 coverageFix；忽略台账扣减
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const cov = require(path.join(ROOT, 'src/main/services/ppt-coverage-fix.service.js'));
const br = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));

const UNSET = { confirmed: true, assessment: { components: [{ name: '实操', weight: '' }] } };
const FRAME = { confirmed: true, assessment: { components: [{ name: '随堂实操', weight: 50 }, { name: '值班卡', weight: 30 }, { name: '出勤', weight: 20 }] } };
const art = (pages, ln = 8) => ({ id: 1, type: 'ppt_outline', metadata: { lessonNumber: ln }, content: { pptPages: pages } });
const reviewCodes = (pages, facts) => br.reviewPptLesson(art(pages), { notebook: { courseFacts: facts }, allArtifacts: [] }).findings.map((f) => f.code);

console.log('① 复核与修复端同一把尺');
const samples = [
  { pageNumber: 1, title: '考核与评价', keyContent: ['考核维度：实操、报告、答辩', '权重以老师课堂公布为准'], speakerNotes: '本课程评价看三块。另外，工单系统里 80% 的请求是重复问题，这是上一节的数据。' },
  { pageNumber: 2, title: '考核方式', keyContent: ['课堂参与 30%', '实操 40%'] },
  { pageNumber: 3, title: '直播数据', keyContent: ['完播率 80%', '转化率 12%'], speakerNotes: '看数据复盘' },
  { pageNumber: 4, title: '本节小结', keyContent: ['评价标准见任务单'], speakerNotes: '……'.repeat(40) + '退货率 35% 的根因在描述不符' },
  { pageNumber: 5, title: '考核', subtitle: '成绩构成：实操 60%', keyContent: ['考核维度：实操、报告'] },
];
for (const facts of [UNSET, FRAME]) {
  for (const p of samples) {
    const rv = reviewCodes([p], facts).filter((c) => c === 'INV8-assessment' || c === 'INV8-assessment-unset');
    const fx = cov.factsIssues(art([p]), { courseFacts: facts }).filter((x) => /^assessment/.test(x.kind)).map((x) => `INV8-${x.kind}`);
    ok(rv.join() === fx.join(), `${facts === UNSET ? '权重未定' : '权重已定'} · P${p.pageNumber}「${p.title}」复核[${rv.join() || '无'}] = 修复端[${fx.join() || '无'}]`);
  }
}

console.log('② 老师实测复现（免责句 + 内容数据 80%）');
ok(cov.factsIssues(art([samples[0]]), { courseFacts: UNSET }).length === 0, '修复端不再把内容数据 80% 判成考核百分比（旧口径整页 AND 会判，第 8 节「1 → 1」）');
const p11 = [{ pageNumber: 11, title: '考核与评价', keyContent: ['实操 40%', '报告 60%'], speakerNotes: '本课程考核看两块。工单系统里 80% 的请求是重复问题。' }];
const iss11 = cov.factsIssues(art(p11), { courseFacts: UNSET });
ok(iss11.length === 1 && iss11[0].kind === 'assessment-unset', '原页（写了 40%/60% 考核权重）→ 1 条 assessment-unset');
const v11 = cov.validateOps({ ops: [{ op: 'rewrite', coversIssue: 'P11:assessment-unset', keyContent: ['考核维度：实操、报告', '权重以老师课堂公布为准'], speakerNotes: '本课程考核看两块，权重以老师课堂公布为准。工单系统里 80% 的请求是重复问题。' }] }, p11, [], { issues: iss11, facts: UNSET });
ok(v11.ok && v11.ops.length === 1, 'rewrite 去掉考核权重、保留内容数据 80% → 通过（旧校验整段有「权重」就拒 80%）');
const ap11 = v11.ok ? cov.applyOps(p11, v11.ops, { stamp: 1700000000000 }) : { pages: p11 };
ok(cov.factsIssues(art(ap11.pages), { courseFacts: UNSET }).length === 0
  && !reviewCodes(ap11.pages, UNSET).some((c) => /^INV8-assessment/.test(c)), '改后修复端与复核都归零（不再「1 → 1」）');

console.log('③ 改写范围：副标题残留');
const p5 = [samples[4]];
const iss5 = cov.factsIssues(art(p5), { courseFacts: UNSET });
ok(iss5.length === 1 && iss5[0].kind === 'assessment-unset', '副标题「成绩构成：实操 60%」→ 判不符');
const bad5 = cov.validateOps({ ops: [{ op: 'rewrite', coversIssue: 'P5:assessment-unset', keyContent: ['考核维度：实操、报告', '具体比例课上说明'] }] }, p5, [], { issues: iss5, facts: UNSET });
ok(!bad5.ok && /subtitle/.test(bad5.reason), `只改要点、副标题残留 → 拒收且指出字段（${bad5.reason}）`);
const good5 = cov.validateOps({ ops: [{ op: 'rewrite', coversIssue: 'P5:assessment-unset', keyContent: ['考核维度：实操、报告', '具体比例课上说明'], fields: { subtitle: '成绩构成：实操为主', title: '不许改标题' } }] }, p5, [], { issues: iss5, facts: UNSET });
ok(good5.ok && good5.ops[0].fields.subtitle === '成绩构成：实操为主' && !('title' in good5.ops[0].fields), 'fields.subtitle 改掉 → 通过；fields 只收白名单字段（标题不动）');
const ap5 = good5.ok ? cov.applyOps(p5, good5.ops, { stamp: 1700000000000 }) : { pages: p5 };
ok(ap5.pages[0].subtitle === '成绩构成：实操为主' && ap5.pages[0].title === '考核' && cov.factsIssues(art(ap5.pages), { courseFacts: UNSET }).length === 0, 'applyOps 落到副标题，标题不变，复检归零');
const prompt5 = cov.buildUserPrompt({ courseName: 'c', lessonMeta: { lessonNumber: 8 }, missing: [], pages: p5, issues: iss5 });
ok(/不符页全文/.test(prompt5) && /副标题\(subtitle\)：成绩构成：实操 60%/.test(prompt5), 'prompt 给不符页全文（AI 看得见副标题里的旧百分比）');

console.log('④ 按钮只在真有可修项时亮');
const dupPage = [{ pageNumber: 3, title: '考核说明', keyContent: ['随堂实操占50%、值班卡占30%、出勤占20%'], speakerNotes: '也就是说课堂表现占30%、实操作品占50%' }];
const dupCodes = reviewCodes(dupPage, FRAME);
const dupSum = br.reviewPptLesson(art(dupPage), { notebook: { courseFacts: FRAME }, allArtifacts: [] }).coverageFix;
ok(dupCodes.includes('INV8-weight-dup') && dupSum && dupSum.total === 0, `只有 INV8-weight-dup（修复端不处理）→ coverageFix.total=0，按钮不亮（复核码：${dupCodes.join(',')}）`);
const sum11 = br.reviewPptLesson(art(p11), { notebook: { courseFacts: UNSET }, allArtifacts: [] }).coverageFix;
ok(sum11.total === 1 && sum11.codes[0] === 'INV8-assessment-unset' && reviewCodes(p11, UNSET).includes(sum11.codes[0]), '有不符页 → total=1，codes 与复核 finding.code 一致（忽略台账靠它扣减）');

console.log('⑤ 接线');
const cfSrc = read('src/main/services/course-facts.service.js');
const inline = ['src/main/services/batch-review.service.js', 'src/main/services/ppt-coverage-fix.service.js'].filter((f) => /考核\|评价\|成绩/.test(read(f)));
ok(/function assessmentIssue/.test(cfSrc) && inline.length === 0, `考核百分比判定唯一实现在 course-facts.service（别处自写正则：${inline.join(',') || '无'}）`);
const brSrc = read('src/main/services/batch-review.service.js'); const fxSrc = read('src/main/services/ppt-coverage-fix.service.js');
ok(/cf\.assessmentIssue\(s, facts\)/.test(brSrc) && /cf\.assessmentIssue\(text, facts\)/.test(fxSrc), '复核与修复端都调 cf.assessmentIssue');
const ph = read('src/main/ipc/v2/ppt.handlers.js');
ok(/hasKg \? cov\.missingKnowledgePoints/.test(ph) && !/nodes\.length\)\) \{\s*\/\/ 2026-09-08/.test(ph), 'handler：没有知识点清单只跳过补漏，课程级事实对齐照做');
const panel = read('src/renderer/src/v2/BatchReviewPanel.jsx');
ok(/it\.coverageFix\?\.total/.test(panel) && !/f\.code === 'INV9-coverage' \|\| \/\^INV8-\//.test(panel) && /还剩 \$\{left\.length\} 处/.test(panel), '面板：按钮看 coverageFix.total；修完写明剩余项');
ok(/ign\('INV9-coverage'\)/.test(read('src/main/ipc/v2/review.handlers.js')), '复核 handler：老师忽略过的项从可修项里扣掉');
ok(/"fields"/.test(read('prompts/ppt-coverage-fix.md')), 'prompt 说明 rewrite 的 fields');

console.log(`\nverify-coverage-fix-ruler: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
