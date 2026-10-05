#!/usr/bin/env node
/**
 * verify-eval-graders.js — 评测判据的已知答案校准（零 AI；2026-10-05 Evals 重审）
 *
 *   评测自己也会出错（文章：「评分失败是评测配置错误最常见的方式」）。这里用老师和 Claude 逐条核查过的真实成品当标准答案：
 *     · 已知有问题的成品，程序判据必须判出对应的硬伤；
 *     · 已知合格的成品，必须判合格（不许误伤）；
 *   并锁住评测体系的几条纪律：考题清单与分组、留出题不出明细、判据都有事故出处、夹具与当前解析器一致。
 *
 *   标准答案来源：
 *     广纺织第 4 节三件套（2026-10-04 核查，fixtures/lecture-topic/gz-l4*）
 *     FDE 第 1 节讲稿首轮（编造亲历与数字）/ 第三轮经系统收口（逐条对过素材，合格）
 *     FDE 第 1 节第 6 轮课件（复述页 3 张、合规 5 页、称同学、12 分钟、无目标页、作业不符）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FX = path.join(ROOT, 'scripts/e2e/fixtures/lecture-topic');
const fx = (f) => fs.readFileSync(path.join(FX, f), 'utf8');
const strip = (t) => t.replace(/^<!--[\s\S]*?-->\r?\n/, '');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const quiet = console.log; const mute = () => { console.warn = () => {}; };
mute();

const graders = require(path.join(ROOT, 'scripts/evals/graders.js'));
const cases = require(path.join(ROOT, 'scripts/evals/cases.js'));
const { gradeCtxOf, repairsOf } = require(path.join(ROOT, 'scripts/evals/context.js'));
const lt = require(path.join(ROOT, 'src/main/services/lecture-topic.service.js'));
const has = (g, ids) => ids.every((id) => g.hardFails.includes(id));
const show = (g) => g.hardFails.join('、') || '无';

console.log('\n① 考题清单与分组');
const all = cases.allCases();
ok(all.length === 69 && cases.casesFor({ split: 'train' }).length === 45 && cases.casesFor({ split: 'heldout' }).length === 24 && cases.casesFor({ suite: 'smoke' }).length === 9, `69 题：训练 45 / 留出 24；冒烟卷 9 题（${all.length}/${cases.casesFor({ split: 'train' }).length}/${cases.casesFor({ split: 'heldout' }).length}/${cases.casesFor({ suite: 'smoke' }).length}）`);
const seen = ['fde-L1', 'gz-L1', 'gz-L2', 'gz-L4'];
ok(seen.every((p) => all.filter((c) => c.id.startsWith(p + '-')).every((c) => c.split === 'train')), '已被反复核查、据此改过系统的节（FDE 第 1 节、广纺织第 1 / 2 / 4 节）都是训练题，不进留出题');
ok(cases.casesFor({ suite: 'smoke' }).every((c) => c.split === 'train'), '冒烟卷只用训练题（每晚都看得到明细，不能消耗留出题）');
for (const id of Object.keys(cases.COURSES)) {
  const c = cases.courseFixture(id);
  ok(Array.isArray(c.schedule) && cases.COURSES[id].lessons.every((n) => c.schedule.some((r) => Number(r.session) === n && Number(r.hours) > 0)) && c.materials.length > 0 && c.materials.every((m) => m.text && m.fileName), `夹具 ${id}：考到的每一节在进度表里有学时，素材 ${c.materials.length} 份都有文字`);
}

console.log('\n② 判据目录');
const cat = graders.catalog();
ok(cat.length >= 38 && cat.every((g) => g.id && g.title && g.from && typeof g.hard === 'boolean') && new Set(cat.map((g) => g.id)).size === cat.length, `${cat.length} 条程序判据，每条有编号、说明、事故出处、硬 / 软标记，编号不重复`);
const judge = require(path.join(ROOT, 'scripts/evals/judge.js'));
ok(Object.values(judge.JUDGE_ITEMS).every((v) => v.from && v.ask && v.shape && typeof v.decide === 'function') && judge.itemsFor('ppt').length === 4 && judge.itemsFor('lecture').some((x) => x.id === 'J-readable' && x.hard === false), '评判模型判据：每条有事故出处、核对任务、输出结构、程序化结论；主观项（可读性）不计入合格率');

console.log('\n③ 已知答案：广纺织第 4 节');
const gzDesign = JSON.parse(fx('gz-l4-design.json'));
const gzPages = JSON.parse(fx('gz-l4-ppt.json'));
const mkGz = (product, artifact) => gradeCtxOf({ case: { course: 'gz', lesson: 4, product }, artifact, inputs: { design: gzDesign, pages: gzPages, prevHomework: ['建立个人学习档案并完成能力图谱1.0绘制'] } });
const gzD = graders.grade('design', mkGz('design', { content: gzDesign }));
ok(gzD.deliverable, `设计（核查结论：达标）→ 合格（硬伤：${show(gzD)}）`);
const gzP = graders.grade('ppt', mkGz('ppt', { content: { pptPages: gzPages } }));
ok(has(gzP, ['P-objectives-3d', 'P-next-preview', 'P-no-cross-lesson', 'P-coherence']) && !gzP.hardFails.includes('P-numbers') && !gzP.hardFails.includes('P-gate'), `课件 → 判出：目标页缺三类、下节预告写错、引用第 03 课、把本节说成上节课；考核权重 30 / 40 / 30 不误报为无据数字（硬伤：${show(gzP)}）`);
const gzL = graders.grade('lecture', mkGz('lecture', { content: { finalScript: fx('gz-l4.md') } }));
ok(has(gzL, ['L-examples', 'L-method-steps', 'L-no-learner-profile']) && !['L-endnotes', 'L-numbers', 'L-format', 'L-next-preview', 'L-no-anecdote'].some((x) => gzL.hardFails.includes(x)), `讲稿 → 判出：关羽绿袍、三步法改名、学情入稿；出处 / 55 倍 / 格式 / 下节预告不误报（硬伤：${show(gzL)}）`);

console.log('\n④ 已知答案：FDE 第 1 节');
const r6 = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/e2e/fixtures/ppt-design-alignment/fde-l1-round6.json'), 'utf8'));
const mkFde = (product, artifact) => gradeCtxOf({ case: { course: 'fde', lesson: 1, product }, artifact, inputs: { design: r6.design, pages: r6.pages } });
const fP = graders.grade('ppt', mkFde('ppt', { content: { pptPages: r6.pages } }));
ok(has(fP, ['P-objectives-3d', 'P-homework', 'P-numbers', 'P-adult-address', 'P-reminders', 'P-recap']) && /12分钟/.test(fP.results.find((x) => x.id === 'P-numbers').detail), `第 6 轮课件 → 判出：无目标页、作业不符、12 分钟、称同学、合规 5 页、复述页 3 张（硬伤：${show(fP)}）`);
const r1 = graders.grade('lecture', mkFde('lecture', { content: { finalScript: strip(fx('fde-l1-round1.md')) } }));
ok(has(r1, ['L-no-anecdote', 'L-numbers', 'L-adult-address', 'L-reminders']), `讲稿首轮 → 判出：编造亲历、无据数字、称同学、合规多次（硬伤：${show(r1)}）`);
const raw2 = strip(fx('fde-l1-round2.md'));
const good = lt.finalize(raw2, { adultLearners: true }).script;
const r2 = graders.grade('lecture', mkFde('lecture', { content: { finalScript: good } }));
ok(r2.deliverable, `讲稿第三轮经系统收口（逐条对过素材）→ 合格，不误伤（硬伤：${show(r2)}）`);
const rep = repairsOf('lecture', { content: { finalScript: good, citedScript: raw2 }, metadata: { sourceReceipt: { repair: { found: 2, left: 0 } } } }, mkFde('lecture', { content: { finalScript: good } }));
ok(rep.count >= 3 && rep.rawHardFails.includes('L-reminders'), `原稿修复数：AI 定点改写 2 处 + 原稿硬伤（合规 5 次）→ ${rep.count}（成品合格也看得出原稿写得怎么样）`);

console.log('\n⑤ 留出题保护与成绩单');
const reportSrc = fs.readFileSync(path.join(ROOT, 'scripts/evals/report.js'), 'utf8');
const runSrc = fs.readFileSync(path.join(ROOT, 'scripts/evals/run.js'), 'utf8');
ok(/const train = scored\.filter\(\(r\) => r\.split === 'train'\)/.test(reportSrc) && /REVEAL \|\| r\.split === 'train'/.test(reportSrc) && /留出题，不显示判定/.test(runSrc), '成绩单的判据失败榜与逐题明细只含训练题（--reveal-heldout 才出）；运行日志不显示留出题判定');
ok(/gradeCtxOf\(r\)/.test(reportSrc) && /graders\.grade\(c\.product, gctx\)/.test(reportSrc), '成绩单按当前判据对存档产物重判（判据修了 bug 不用重新生成）');
ok(/errorKind === 'infra'/.test(reportSrc) && /INFRA_RE/.test(runSrc), '基础设施失败（网络 / 限流）不计分，续跑会重做');
ok(fs.existsSync(path.join(ROOT, 'scripts/evals/build-fixtures.js')) && /--check/.test(fs.readFileSync(path.join(ROOT, 'scripts/evals/build-fixtures.js'), 'utf8')), '夹具由脚本从素材原件生成，带 --check（解析器升级会让考题变样时能发现）');

console.log = quiet;
console.log(`\nverify-eval-graders: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
