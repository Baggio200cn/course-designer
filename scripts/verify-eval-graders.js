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
(async () => {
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
const reminderAlign = require('../src/shared/ppt-design-alignment');
const reminderRule = graders.REGISTRY.ppt.find(g => g.id === 'P-reminders');
const methodPages = ['评测集的基础合规性审计检查', '4条合规统计要求，规避评测口径偏差', '生成三张符合规范的质量成本时延对比图'].map((t,i)=>({pageNumber:i+1,title:'评测方法',keyContent:[t]}));
ok(reminderRule.check({}, {pages:methodPages}).pass, '10月21日FDE：评测方法及符合规范不误作三页安全提醒');
const retainedMethods = JSON.parse(JSON.stringify(methodPages));
ok(reminderAlign.capReminderPoints(retainedMethods).length === 0 && JSON.stringify(retainedMethods) === JSON.stringify(methodPages), '生成侧同一把尺：保留评测方法知识');
ok(reminderAlign.stripReminder('评测集的基础合规性审计检查') === '评测集的基础合规性审计检查', '讲稿收口保留方法教学');
ok(reminderAlign.isSafetyReminder('生成符合规范的图表，同时必须脱敏客户真实数据'), '正常教学短语不豁免同句真实脱敏要求');
ok(reminderAlign.isSafetyReminder('开展评测集的合规性审计，同时遵守数据出境规定'), '评测审计不掩盖数据出境要求');
ok(!reminderRule.check({}, {pages:['必须脱敏','注意信息安全','遵守合规要求'].map((t,i)=>({pageNumber:i+1,title:'提醒',keyContent:[t]}))}).pass, '真正三页安全提醒仍拦截');
const durationRule = graders.REGISTRY.ppt.find(g => g.id === 'P-duration-sum');
for (const [course, lesson] of [['fde',2], ['clean',4], ['gz',5]]) {
  const anchor = cases.loadAnchor(course, 'ppt', lesson);
  const r = {case:{course,lesson,product:'ppt'}, artifact:anchor, inputs:{design:cases.loadAnchor(course,'design',lesson).content}};
  const checked = graders.grade('ppt', gradeCtxOf(r));
  ok(anchor?.confirmation?.confirmedBy && anchor.from.replyId === 'call_55bae99ffd294c4cb2de5b4018ecfc76' && !checked.hardFails.length && !checked.softFails.length, `${course}：三份老师确认文字锚经真实加载和程序判据核验（不代表语义全过）`);
}
const durationIncident = require('./evals/fixtures/duration-incident-20261018.json');
const durationCheck = pages => durationRule.check({}, { pages, hours: 2, mph: 60 });
ok(durationCheck(durationIncident.pages).pass, '真实FDE课件：总览120不与20/25/30重复累计');
const routeIncident = [
  { pageNumber: 3, subtitle: '从四大名著服饰记忆切入 · 8分钟开启文学传播学习' },
  { pageNumber: 4, title: '明确学习任务', pageType: '路线图', diagram: { title: '本节课教学环节路线' }, subtitle: '5个教学环节 · 总时长80分钟' },
  { pageNumber: 10, subtitle: '三步闯关拆解任务 · 限时25分钟产出构思说明' },
  { pageNumber: 11, subtitle: '3人一组，25分钟完成文学服饰意象转译说明' },
  { pageNumber: 12, subtitle: '14分钟结构化互评，3个维度评阅至少2组作品' },
];
const routeCheck = pages => durationRule.check({}, { pages, hours: 2, mph: 40 });
ok(routeCheck(routeIncident).pass, '10月19日真实广纺课件：路线图80分钟单列，环节72分钟（未擅自合并相同25分钟）');
ok(!routeCheck([{ ...routeIncident[1], subtitle: '总时长81分钟' }]).pass, '本课路线图总时长本身超限仍拦截');
ok(!routeCheck(routeIncident.map(p => p.pageNumber === 4 ? { ...p, diagram: { title: '实操活动路线' } } : p)).pass, '活动路线图总时长不得冒充全课总时长');
ok(!routeCheck(routeIncident.map(p => p.pageNumber === 4 ? { ...p, diagram: undefined } : p)).pass, '没有全课范围证据的路线图不豁免');
ok(!routeCheck([...routeIncident, { subtitle: '讨论10分钟' }]).pass, '路线图单列后，真实环节82分钟超80仍拦截');
ok(routeCheck([...routeIncident.map(p => p.pageNumber === 4 ? { ...p, diagram: { title: '本课任务时间线' }, subtitle: '服装文学传播全环节安排 · 总时长80分钟' } : p), { subtitle: '6分钟梳理核心脉络 布置课后转译构思任务' }]).pass, '10月21日实际时间线变体：总览80单列，环节78不误报158');
ok(!routeCheck(routeIncident.map(p => p.pageNumber === 4 ? { ...p, diagram: { title: '实操任务时间线' } } : p)).pass, '只有任务时间线而无全课范围仍不得豁免');
for (const [name, pages, expected] of [
  ['六个环节各25分钟仍超时', Array.from({ length: 6 }, (_, i) => ({ pageNumber: i + 1, title: '实训', subtitle: '25分钟' })), false],
  ['恰好120分钟', [{ subtitle: '60分钟' }, { subtitle: '60分钟' }], true],
  ['总览本身超过120', [{ pageNumber: 1, title: '本节流程', subtitle: '合计150分钟' }], false],
  ['重复的全课总览不重复累计', [{ title: '本节流程', subtitle: '合计120分钟' }, { title: '教学流程', subtitle: '共120分钟' }, { subtitle: '20分钟' }], true],
  ['活动页合计不是全课总览', [{ title: '实操', subtitle: '合计90分钟' }, { title: '讨论', subtitle: '共40分钟' }], false],
  ['操作流程不是全课流程总览', [{ title: '扫描流程演示', subtitle: '合计90分钟' }, { title: '讨论', subtitle: '共40分钟' }], false],
  ['流程页具体环节仍累计', [{ title: '本节流程', subtitle: '导入70分钟；实操60分钟' }], false],
  ['同句全课总览和环节分别核对', [{ title: '本节流程', subtitle: '合计120分钟；讨论20分钟' }, { subtitle: '110分钟' }], false],
  ['教学流程演示的具体耗时不能漏', [{ title: '扫描流程演示', subtitle: '25分钟分步落地' }, { subtitle: '100分钟' }], false],
  ['小数时长不截断', [{ subtitle: '60.5分钟' }, { subtitle: '60分钟' }], false],
  ['明确全课时间独立于页型', [{ title: '实训安排', subtitle: '本节课共120分钟' }, { subtitle: '20分钟' }], true],
]) ok(durationCheck(pages).pass === expected, `时长：${name}`);
ok(durationRule.check({}, { pages: [], hours: 0, mph: 60 }) === null, '缺学时不猜时长默认值');
const confirmedClean = cases.loadAnchor('clean', 'design', 4);
const confirmedFde = cases.loadAnchor('fde', 'design', 2);
const confirmedGz = cases.loadAnchor('gz', 'design', 5);
ok(/approved-20261018/.test(cases.anchorPath('clean', 'design', 4)) && !/40分钟/.test(JSON.stringify(confirmedClean.content)), '真实入口选择已确认修订设计，整洁代码无40分钟冲突');
ok(confirmedClean.content.inClass.phases.some(p => /实训/.test(p.phase) && /30/.test(p.duration)), '整洁代码实训保持老师确认的30分钟');
ok([confirmedClean, confirmedFde, confirmedGz].every(a => a.confirmation?.confirmedBy && !/超星学习通/.test(JSON.stringify(a.content))), '三份修订设计有确认凭据且不含未经确认学习通');
ok(/累计模型生成时间/.test(JSON.stringify(confirmedFde.content)), 'FDE采用10月14日老师确认的时间指标');
ok(confirmedGz !== null && cases.loadAnchor('gz', 'ppt', 5)?.confirmation?.confirmedAt === '2026-10-21', '广纺织课件只使用10月21日新增的老师文字确认');
const historicalClean = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/evals/fixtures/anchors/clean/design-L4.json')));
ok(/40分钟/.test(JSON.stringify(historicalClean.content)), '原始冻结样例保留，历史证据未覆写');
const approvedManifest = require('./evals/fixtures/approved-20261018/manifest.json');
const savedHash = approvedManifest.entries['clean/design-L4'].contentHash;
try {
  approvedManifest.entries['clean/design-L4'].contentHash = 'tampered';
  let rejected = false; try { cases.loadAnchor('clean', 'design', 4); } catch (e) { rejected = /指纹/.test(e.message); }
  ok(rejected, '已确认依据指纹不符时停止，不能回退旧锚');
} finally { approvedManifest.entries['clean/design-L4'].contentHash = savedHash; }
const freezeTmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'yuke-approved-freeze-'));
try {
  const before = fs.readFileSync(cases.anchorPath('clean', 'design', 4), 'utf8');
  fs.writeFileSync(path.join(freezeTmp, 'clean-L4-design.r1.json'), JSON.stringify({ case: { course: 'clean', lesson: 4, product: 'design' }, repeat: 1, artifact: confirmedClean }));
  const result = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts/evals/freeze-anchors.js'), '--run', freezeTmp, '--product', 'design', '--force'], { encoding: 'utf8', timeout: 10000 });
  ok(result.status !== 0 && /不可由自动冻结覆盖/.test(result.stderr) && fs.readFileSync(cases.anchorPath('clean', 'design', 4), 'utf8') === before, '真实freeze --force也不能覆盖老师确认依据');
} finally { fs.rmSync(freezeTmp, { recursive: true, force: true }); }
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
const numericAnchor = lt.anchorTextOf({ notebook: { courseMaterials: [], minutesPerHour: 45 },
  designData: { lessonMeta: { totalHours: 2 }, assessment: { components: [{ weight: 25 }] } }, pptPages: [], lessonNumber: 1 });
ok(lt.unsupportedNumbers('活动占25%，每学时45分钟，本节90分钟。', numericAnchor).length === 0,
  '结构化权重与明确学时可以支持对应数字，不把合法数字误报为无据');
ok(lt.unsupportedNumbers('活动占47%，本节19分钟。', numericAnchor).length === 2,
  '展开合法数字不放行不同百分比和时长，错误数字仍被同一产品判据抓到');
const absentNumericAnchor = lt.anchorTextOf({ notebook: { courseMaterials: [] },
  designData: { assessment: { components: [{ weight: null }] } }, pptPages: [], lessonNumber: 1 });
ok(lt.unsupportedNumbers('活动占25%，本节90分钟。', absentNumericAnchor).length === 2,
  '权重未设定、缺少课时均不生成默认依据，不能凭空授权数字');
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
ok(require('./evals/fixture-preflight').noArtifactKind({ errorKind: 'infra' }) === 'infra' && /INFRA_RE/.test(runSrc), '基础设施失败（网络 / 限流）不计分，续跑会重做');
ok(fs.existsSync(path.join(ROOT, 'scripts/evals/build-fixtures.js')) && /--check/.test(fs.readFileSync(path.join(ROOT, 'scripts/evals/build-fixtures.js'), 'utf8')), '夹具由脚本从素材原件生成，带 --check（解析器升级会让考题变样时能发现）');

console.log('\n⑥ 成绩单真实计分路径（临时副本、零 API）');
const report = require(path.join(ROOT, 'scripts/evals/report.js'));
const temp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'yuke-scorecard-'));
const completeItems = judge.itemsFor('lecture').map((it) => ({ id: it.id, hard: it.hard, pass: true, evidence: '', checks: [] }));
const goodResult = { case: { id: 'fde-L1-lecture', course: 'fde', lesson: 1, product: 'lecture', split: 'train' }, repeat: 1,
  artifact: { content: { finalScript: good } }, inputs: { design: r6.design, pages: r6.pages },
  judge: { items: completeItems }, cny: 0.12, ms: 2000, tokensIn: 100, tokensOut: 50, calls: [{}] };
let counter = 0;
const score = (result, before) => {
  const dir = path.join(temp, String(counter += 1)); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'fde-L1-lecture.r1.json'), JSON.stringify(result));
  const restore = before ? before() : () => {};
  let rows; try { rows = report.load(dir); } finally { restore(); }
  return { dir, row: rows[0], rows, sum: report.summarize(rows) };
};
const excluded = (s, kind) => s.row.kind === kind && s.sum.plumbing.scored === 0 && s.sum.plumbing.judged === 0 && Number.isNaN(s.sum.all.deliverRate) && s.sum.all.coverage === 0;
const rejects = (rows, meta) => { try { report.assertSaveable(rows, meta); return false; } catch (_) { return true; } };
try {
  const full = score(goodResult);
  ok(full.row.deliverable && full.sum.all.deliverRate === 1 && full.sum.all.coverage === 1 && full.sum.plumbing.judged === 1, '真实已知合格讲稿 + 完整硬项 → 完整交付率 100%，覆盖 1/1');
  const failedJudge = score({ ...goodResult, judge: { instrument: true, error: '截断', items: completeItems } });
  ok(excluded(failedJudge, 'instrument') && failedJudge.sum.plumbing.instrument === 1, 'judge.instrument=true 即使带旧的通过项也不可计分，仪器只计一份');
  const nullItem = score({ ...goodResult, judge: { items: completeItems.map((x) => x.id === 'J-facts' ? { ...x, pass: null } : x) } });
  ok(excluded(nullItem, 'instrument'), '硬项 pass=null → 不可判定，不计已评判，不以通过兜底');
  for (const [name, items] of [
    ['漏掉整个硬项', completeItems.filter((x) => x.id !== 'J-facts')],
    ['空清单', []],
    ['硬项通过值是字符串', completeItems.map((x) => ({ ...x, pass: 'true' }))],
    ['重复硬项', [...completeItems, completeItems[0]]],
    ['清单含空对象', [...completeItems, null]],
  ]) ok(excluded(score({ ...goodResult, judge: { items } }), 'instrument'), `${name} → 不可判定`);
  const pending = score({ ...goodResult, judge: undefined });
  ok(excluded(pending, 'pending') && pending.sum.all.programRate === 1 && pending.sum.all.programRuns === 1, '未运行评判 → 待评判；仅程序评分单列，不冒充完整交付率');
  const hardFail = score({ ...goodResult, judge: { items: completeItems.map((x) => x.id === 'J-facts' ? { ...x, hard: false, pass: false, evidence: '无据事实' } : x) } });
  ok(hardFail.sum.all.deliverRate === 0 && hardFail.row.hardFails.includes('J-facts') && hardFail.sum.plumbing.scored === 1, '模型结果伪报 hard=false 不能降级硬判据，确实的硬伤仍计失败');
  const softFail = score({ ...goodResult, judge: { items: completeItems.map((x) => x.id === 'J-readable' ? { ...x, hard: true, pass: false } : x) } });
  ok(softFail.sum.all.deliverRate === 1 && softFail.row.softFails.includes('J-readable'), '软项只提醒，模型伪报 hard=true 不能升级为硬拦');
  const softMissing = score({ ...goodResult, judge: { items: completeItems.filter((x) => x.id !== 'J-readable') } });
  ok(softMissing.sum.all.deliverRate === 1, '仅缺主观软项不污染硬项交付率');
  const flippedItems = completeItems.map(x => x.id === 'J-facts' ? { ...x, pass: false } : x);
  const flipped = score({ ...goodResult, judge2: { items: flippedItems } });
  ok(excluded(flipped, 'review') && flipped.sum.plumbing.review === 1 && flipped.row.deliverable === null, '第一次通过、复判硬项失败：待人工复核，不采信第一遍，不计产品失败');
  ok(excluded(score({ ...goodResult, judge: { items: flippedItems }, judge2: { items: completeItems } }), 'review'), '第一次失败、复判通过也待复核，不依赖顺序');
  const internalChecks = verdict => completeItems.map(x => x.id === 'J-facts' ? { ...x, pass: false, checks: [{ targetId: 'fact-1', verdict }, { targetId: 'fact-2', verdict: '矛盾' }] } : x);
  const insideFlip = score({ ...goodResult, judge: { items: internalChecks('一致') }, judge2: { items: internalChecks('无法核对') } });
  ok(excluded(insideFlip, 'review') && insideFlip.row.reviewReasons[0].reason.includes('逐条'), '硬项两次都失败，但内部事实判断翻转仍待复核');
  const stableSecond = score({ ...goodResult, judge2: { items: completeItems.map(x => x.id === 'J-readable' ? { ...x, pass: false } : x).reverse() } });
  ok(stableSecond.row.kind === 'scored' && stableSecond.row.deliverable, '硬项稳定时软项差异和目录顺序变化不阻断计分');
  const reordered = internalChecks('一致').map(x => ({ ...x, checks: [...(x.checks || [])].reverse(), evidence: '另一种说明' }));
  ok(score({ ...goodResult, judge: { items: internalChecks('一致') }, judge2: { items: reordered } }).row.kind === 'scored', '核对项顺序与说明文字变化不误判为语义翻转');
  ok([null, { instrument: true, items: completeItems }, { items: completeItems.filter(x => x.id !== 'J-facts') }].every(judge2 => excluded(score({ ...goodResult, judge2 }), 'instrument')), '复判为空、报错或缺硬项不悄悄退回第一次成绩');
  ok(excluded(score({ ...goodResult, judge: { ...goodResult.judge, criteriaVersion: 'a' }, judge2: { items: completeItems, criteriaVersion: 'b' } }), 'instrument'), '不同判据版本的两次判断不能算稳定通过');
  const reviewMd = report.render(flipped.sum, flipped.rows, {}, null);
  ok(reviewMd.includes('待人工复核 1') && reviewMd.includes('有效评分覆盖率：0/1') && !reviewMd.includes('**100.0%**'), '待复核状态显示数量与零覆盖，不产生虚假满分');
  const gradeError = score(goodResult, () => {
    const rule = graders.REGISTRY.lecture[0]; const original = rule.check;
    rule.check = () => { throw new Error('注入真实判据异常'); };
    return () => { rule.check = original; };
  });
  ok(excluded(gradeError, 'instrument') && gradeError.sum.plumbing.instrument === 1 && gradeError.row.instrumentErrors.length === 1, '真实程序判据抛错 → 仪器问题，退出计分分母');
  const generation = score({ ...goodResult, artifact: undefined, judge: undefined, errorKind: 'product', error: '生成失败' });
  ok(generation.sum.all.deliverRate === 0 && generation.sum.plumbing.generationFailed === 1, '产品未生成产物仍计不合格，不以缺评判逃分');
  const infra = score({ ...goodResult, artifact: undefined, errorKind: 'infra' });
  const skipped = score({ ...goodResult, artifact: undefined, skipped: '缺锚' });
  ok(excluded(infra, 'infra') && excluded(skipped, 'skipped'), '网络失败与缺锚跳过均不计产物失败');
  ok(excluded(score({ ...goodResult, artifact: undefined, instrument: true, error: '建课准备失败' }), 'instrument'), '运行器早返回的 instrument 标记也识别为仪器错误');
  const mixedRows = [full.row, nullItem.row, pending.row, generation.row];
  const mixed = report.summarize(mixedRows);
  ok(mixed.plumbing.scored === 2 && mixed.all.coverage === 0.5 && mixed.all.deliverRate === 0.5 && Math.abs(mixed.totals.cny - 0.48) < 1e-9, '混合四份：有效 2/4，交付率 50%；被排除记录的真实花费仍保留');
  const md = report.render(pending.sum, pending.rows, {}, null);
  ok(md.includes('待评判') && md.includes('有效评分覆盖率：0/1') && md.includes('仅程序判据') && !md.includes('**100.0%**'), '实际渲染：待评判显示零覆盖、单列程序评分，不出现 100% 交付率');
  const hidden = { ...hardFail.row, id: 'heldout-secret', split: 'heldout', failDetail: { 'J-facts': '不应泄漏的留出原文' } };
  const hiddenRows = [full.row, hidden]; const hiddenSum = report.summarize(hiddenRows);
  ok(!JSON.stringify(hiddenSum).includes('不应泄漏的留出原文') && !report.render(hiddenSum, hiddenRows, {}, null).includes('heldout-secret') && report.render(hiddenSum, hiddenRows, {}, null, true).includes('heldout-secret'), '真实成绩单和摘要不泄漏留出明细；仅显式 reveal 显示题号');
  const badDir = path.join(temp, 'bad-json'); fs.mkdirSync(badDir); fs.writeFileSync(path.join(badDir, 'broken.r1.json'), '{');
  ok(report.summarize(report.load(badDir)).plumbing.instrument === 1, '损坏结果文件计仪器错误，不静默消失');
  const meta = { suite: 'full', split: 'all', repeats: 3 };
  const fullRows = all.flatMap((c) => [1, 2, 3].map((repeat) => ({ ...c, repeat, kind: 'scored' })));
  ok(!rejects(fullRows, meta), '完整 69×3 身份与状态可保存发布成绩单');
  ok(rejects(fullRows.slice(1), meta) && rejects([...fullRows, fullRows[0]], meta), '缺题或重复记录禁止保存发布成绩单');
  ok(['instrument', 'pending', 'review', 'infra', 'skipped'].every((kind) => rejects([{ ...fullRows[0], kind }, ...fullRows.slice(1)], meta)), '任一不可判定/待评判/待复核/网络失败/缺锚记录阻止保存发布成绩单');
  ok(rejects(fullRows, { ...meta, repeats: 1 }) && rejects(fullRows, { ...meta, suite: 'smoke' }) && rejects(fullRows, { ...meta, split: 'train' }), '单次卷、冒烟卷、仅训练卷不能伪装成发布基线');
  const invokeMain = (args) => {
    const argv = process.argv;
    try { process.argv = [argv[0], 'report.js', ...args]; report.main({ stage1: false }); return ''; }
    catch (e) { return e.message; }
    finally { process.argv = argv; }
  };
  const oldCard = path.join(temp, 'old-card.json'); fs.writeFileSync(oldCard, JSON.stringify({ summary: full.sum }));
  fs.writeFileSync(path.join(flipped.dir, 'heldout.r1.json'), JSON.stringify({ ...goodResult, case: { ...goodResult.case, id: 'heldout-review-secret', split: 'heldout' }, judge2: { items: flippedItems } }));
  ok(!invokeMain(['--run', flipped.dir]), '实际命令生成含复判分歧的诊断成绩单');
  const queue = JSON.parse(fs.readFileSync(path.join(flipped.dir, 'review-queue.json'), 'utf8'));
  ok(queue.items.length === 1 && queue.items[0].reasons[0].id === 'J-facts' && queue.heldoutCount === 1 && !JSON.stringify(queue).includes('heldout-review-secret'), '待复核队列带两次证据、只含训练题；留出仅出数量');
  ok(/计分口径不同/.test(invokeMain(['--run', full.dir, '--compare', oldCard])), '实际命令入口拒绝与旧计分口径成绩单比较');
  fs.writeFileSync(path.join(full.dir, 'meta.json'), JSON.stringify(meta));
  const saveError = invokeMain(['--run', full.dir, '--save', 'verify-eval-must-not-publish']);
  const diagnostic = JSON.parse(fs.readFileSync(path.join(full.dir, 'scorecard.json'), 'utf8'));
  ok(/缺题/.test(saveError) && diagnostic.scoringVersion === report.SCORING_VERSION && !fs.existsSync(path.join(ROOT, 'scripts/evals/scorecards/verify-eval-must-not-publish.json')), '实际 --save 入口：先留下新版本地诊断，再拒绝发布不完整卷，未创建发布文件');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

console.log('\n⑦ 续跑指纹与故障继续（真实文件、实际运行循环、零 API）');
const runner = require(path.join(ROOT, 'scripts/evals/run.js'));
const runTemp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'yuke-run-fingerprint-'));
try {
  const project = path.join(runTemp, 'project');
  const writeProject = (p, t) => { const f = path.join(project, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  const originals = { 'src/a.js': 'const effort = "minimal";', 'prompts/a.md': '原提示词', 'scripts/evals/cases.js': '原考题', 'scripts/evals/fixtures/courses/fde.json': '{"fact":1}', 'scripts/evals/fixtures/anchors/fde/design-L1.json': '{"anchor":1}', 'package.json': '{"name":"test"}', 'package-lock.json': '{"lockfileVersion":3}' };
  Object.entries(originals).forEach(([p, t]) => writeProject(p, t));
  writeProject('.claude/autopilot/dev-api-key.txt', 'PRIVATE_KEY_MUST_NOT_APPEAR');
  const runCases = [1, 2, 3, 4, 5, 6].map((lesson) => ({ id: `fde-L${lesson}-design`, course: 'fde', lesson, product: 'design', split: lesson === 6 ? 'heldout' : 'train' }));
  const config = { textEndpoint: 'ep-test', modelRevision: 'deployment-v1', repeats: 1, suite: 'full', split: 'all', cases: runCases };
  const fp = () => runner.createFingerprint(config, project);
  const originalFp = fp();
  ok(originalFp.digest === fp().digest && originalFp.digest === runner.createFingerprint({ ...config, cases: [...runCases].reverse() }, project).digest, '同一文件内容与等价考题顺序得到稳定指纹');
  ok(!JSON.stringify(originalFp).includes('PRIVATE_KEY_MUST_NOT_APPEAR') && !JSON.stringify(originalFp).includes('原提示词'), 'meta 只含哈希，不包含密钥或提示词原文');
  for (const [p, content] of Object.entries(originals)) {
    writeProject(p, content + '\nchanged');
    ok(fp().digest !== originalFp.digest, `未提交内容变更会改变指纹：${p}`);
    writeProject(p, content);
  }
  ok(runner.createFingerprint({ ...config, textEndpoint: 'ep-other' }, project).digest !== originalFp.digest
    && runner.createFingerprint({ ...config, modelRevision: 'deployment-v2' }, project).digest !== originalFp.digest, '换端点或声明部署版本改变指纹');
  ok(runner.createFingerprint({ ...config, repeats: 3 }, project).digest !== originalFp.digest
    && runner.createFingerprint({ ...config, cases: runCases.slice(1) }, project).digest !== originalFp.digest, '重复次数和实际卷范围改变指纹');
  writeProject('src/untracked.js', 'new code'); const extraChanges = fp().digest !== originalFp.digest;
  fs.unlinkSync(path.join(project, 'src/untracked.js'));
  ok(extraChanges && fp().digest === originalFp.digest, '新文件纳入指纹，移除后恢复原指纹');
  const out = path.join(runTemp, 'run');
  const metaFile = runner.prepareRun(out, originalFp, { label: 'first', startedAt: 'fixed' });
  const originalMeta = fs.readFileSync(metaFile, 'utf8');
  runner.prepareRun(out, originalFp, { label: 'renamed', startedAt: 'later' });
  ok(fs.readFileSync(metaFile, 'utf8') === originalMeta, '相同指纹续跑不重盖 meta；标签、时间不改运行版本');
  const throws = (fn) => { try { fn(); return false; } catch (_) { return true; } };
  const changedFp = runner.createFingerprint({ ...config, textEndpoint: 'ep-other' }, project);
  ok(throws(() => runner.prepareRun(out, changedFp, {})) && fs.readFileSync(metaFile, 'utf8') === originalMeta, '异版本拒绝续跑，旧 meta 逐字不变');
  const legacy = path.join(runTemp, 'legacy'); fs.mkdirSync(legacy); fs.writeFileSync(path.join(legacy, 'meta.json'), '{"git":"old"}');
  ok(throws(() => runner.prepareRun(legacy, originalFp, {})), '旧 meta 没指纹不能补盖新印章');
  const noMeta = path.join(runTemp, 'no-meta'); fs.mkdirSync(noMeta); fs.writeFileSync(path.join(noMeta, 'fde-L1-design.r1.json'), '{}');
  ok(throws(() => runner.prepareRun(noMeta, originalFp, {})), '有旧结果却没 meta 时拒绝续跑');
  const tamp = JSON.parse(originalMeta); tamp.fingerprint.settings.textEndpoint = 'ep-tampered';
  fs.writeFileSync(metaFile, JSON.stringify(tamp));
  ok(throws(() => runner.prepareRun(out, originalFp, {})), '只伪造 meta 设置但保留旧 digest，核验拒绝');
  fs.writeFileSync(metaFile, originalMeta);
  let calls = 0; const messages = [];
  const simulate = async (c) => {
    calls += 1;
    if (c.lesson === 1) return { skipped: '缺上游锚', artifact: null };
    if (c.lesson === 2) throw new Error('fetch failed');
    if (c.lesson === 3) throw new Error('数据库准备失败');
    if (c.lesson === 4) return { artifact: null, error: '产品确实未生成', errorKind: 'product' };
    if (c.lesson === 6) return { artifact: {}, grade: { deliverable: true, hardFails: [], instrumentErrors: ['D-test'] } };
    return { artifact: {}, calls: [], grade: { deliverable: false, hardFails: ['D-test'] } };
  };
  const firstRun = await runner.executeCases({ out, cases: runCases, repeats: 1, fingerprint: originalFp, runOne: simulate, onProgress: (s) => messages.push(s) });
  const stored = runCases.map((c) => JSON.parse(fs.readFileSync(path.join(out, `${c.id}.r1.json`), 'utf8')));
  ok(firstRun.done === 6 && calls === 6 && stored.length === 6, '缺锚、网络异常、准备异常、产品失败之后仍跑完剩余题并落盘');
  ok(stored.every((r) => r.fingerprint === originalFp.digest), '每份成功/失败/跳过记录都绑定运行指纹');
  ok(stored[1].errorKind === 'infra' && stored[2].errorKind === 'instrument', '抛出的网络异常与准备异常分开归因');
  ok(messages.length === 6 && messages[0].includes('跳过') && messages[2].includes('不可判定'), '没有 grade / calls 也能如实打印进度，不因日志崩溃');
  runner.prepareRun(out, originalFp, {});
  const secondRun = await runner.executeCases({ out, cases: runCases, repeats: 1, fingerprint: originalFp, runOne: simulate, onProgress: () => {} });
  ok(secondRun.reused === 2 && calls === 10, '续跑只重试缺锚/网络/仪器问题；真实产品失败及有效评分保留');
  const resultFile = path.join(out, 'fde-L5-design.r1.json'); const originalResult = fs.readFileSync(resultFile, 'utf8');
  const bad = JSON.parse(originalResult); bad.fingerprint = 'other'; fs.writeFileSync(resultFile, JSON.stringify(bad));
  ok(throws(() => runner.prepareRun(out, originalFp, {})), '逐份结果核验：单份指纹错配也拒绝整卷续跑');
  bad.fingerprint = originalFp.digest; bad.case.lesson = 99; fs.writeFileSync(resultFile, JSON.stringify(bad));
  ok(throws(() => runner.prepareRun(out, originalFp, {})), '逐份结果核验：考题身份被改不能续跑');
  fs.writeFileSync(resultFile, '{');
  ok(throws(() => runner.prepareRun(out, originalFp, {})), '损坏结果无法证明版本，拒绝静默重写');
  fs.writeFileSync(resultFile, originalResult);
  fs.writeFileSync(path.join(out, 'unknown.r1.json'), originalResult);
  ok(throws(() => runner.prepareRun(out, originalFp, {})), '夹入本卷以外结果拒绝续跑');
  fs.unlinkSync(path.join(out, 'unknown.r1.json'));
  const held = runCases[5];
  ok(!runner.progressVerdict(held, { artifact: null, error: '秘密产品缺陷', errorKind: 'product' }).includes('秘密')
    && !runner.progressVerdict(held, { artifact: {}, grade: { deliverable: false, hardFails: ['秘密硬伤'] } }).includes('秘密'), '留出题的失败原文和硬伤在进度日志中保持隐藏');
  const driftOut = path.join(runTemp, 'drift'); runner.prepareRun(driftOut, originalFp, {});
  let changed = false; let executed = 0; let stopped = false;
  try {
    await runner.executeCases({ out: driftOut, cases: runCases, repeats: 1, fingerprint: originalFp,
      runOne: async () => { executed += 1; changed = true; return { artifact: {}, grade: { deliverable: true } }; },
      checkFingerprint: () => { if (changed) throw new Error('版本变化'); }, onProgress: () => {} });
  } catch (_) { stopped = true; }
  const driftResult = JSON.parse(fs.readFileSync(path.join(driftOut, 'fde-L1-design.r1.json'), 'utf8'));
  ok(stopped && executed === 1 && driftResult.fingerprintMismatch && driftResult.errorKind === 'instrument', '运行中版本漂移：本题记录为仪器异常，立即停止后续调用');
} finally { fs.rmSync(runTemp, { recursive: true, force: true }); }

console.log('\n⑧ 夹具构建时钟不能伪造教学内容漂移');
const fixtureBuilder = require(path.join(ROOT, 'scripts/evals/build-fixtures.js'));
const frozenGz = cases.courseFixture('gz');
const withClock = JSON.parse(JSON.stringify(frozenGz));
withClock.notebook.courseFacts.updatedAt = '2099-01-01T00:00:00.000Z';
ok(fixtureBuilder.comparableFixture(frozenGz) === fixtureBuilder.comparableFixture(withClock), '只改事实构建 updatedAt 不改变教学考卷');
ok(frozenGz.notebook.courseFacts.updatedAt !== withClock.notebook.courseFacts.updatedAt, '比较投影不改写已冻结夹具');
for (const [name, mutate] of [
  ['本节标题', (c) => { c.schedule[0].content += '改'; }],
  ['本节学时', (c) => { c.schedule[0].hours += 1; }],
  ['考核信息', (c) => { c.notebook.courseFacts.assessment.approach = '修改后的考核'; }],
  ['素材原文', (c) => { c.materials[0].text += '改'; }],
  ['事实课次', (c) => { c.notebook.courseFacts.lessons[0].title += '改'; }],
  ['确认时间', (c) => { c.notebook.courseFacts.confirmedAt = '2099-01-01'; }],
  ['素材用途', (c) => { c.materials[0].tags = ['changed']; }],
]) {
  const changed = JSON.parse(JSON.stringify(frozenGz)); mutate(changed);
  ok(fixtureBuilder.comparableFixture(frozenGz) !== fixtureBuilder.comparableFixture(changed), `${name}变化仍被严格发现，不随时间戳一起忽略`);
}

console.log('\n⑨ 任务一致性必须逐条核对，漏判为仪器问题');
const consistencyResult = { case: { id: 'fde-L1-ppt', course: 'fde', lesson: 1, product: 'ppt', split: 'train' }, artifact: { content: { pptPages: r6.pages } }, inputs: { design: r6.design } };
const consistencyRequest = judge.buildJudgeRequest(consistencyResult, 'design', 'J-consistent');
const consistencyItem = consistencyRequest.items[0];
const targetChecks = consistencyItem.targets.map((t) => ({ targetId: t.id, aspect: t.aspect, design: t.text, ppt: '课件未提', conflict: false }));
const parseConsistency = (checks) => judge.parseJudge(JSON.stringify({ 'J-consistent': { checks } }), consistencyRequest.items)[0];
ok(consistencyItem.targets.length === 11 && consistencyItem.targets.filter((t) => t.aspect === '课前任务').length === 3 && consistencyItem.targets.filter((t) => t.aspect === '课后作业').length === 2, '固定清单来自全部设计任务/环节，不由评分器抽四句');
ok(consistencyRequest.user.includes('pre-2') && consistencyRequest.user.includes('post-2') && parseConsistency(targetChecks).pass === true, '真实请求携带全部目标，完整无冲突检查允许通过');
ok(parseConsistency(targetChecks.slice(1)).pass === null && parseConsistency([...targetChecks, targetChecks[0]]).pass === null, '漏掉或重复目标ID属于仪器问题，不是通过或内容失败');
ok(parseConsistency(targetChecks.map((x, i) => i === 0 ? { ...x, conflict: 'false' } : x)).pass === null, '冲突字段不能用字符串伪装布尔');
ok(parseConsistency(targetChecks.map((x, i) => i === 0 ? { ...x, conflict: true, ppt: '冲突任务' } : x)).pass === false, '任一完整核对目标冲突仍为内容硬伤，规则不因结构化而放宽');
const minimalChecks = targetChecks.map(({ targetId, ppt, conflict }) => ({ targetId, ppt, conflict }));
ok(parseConsistency(minimalChecks).pass === true && parseConsistency(minimalChecks).checks.every((x) => x.aspect && x.design), '设计依据和方面按目标ID由程序补全，不要求模型重复抄写已知字段');

ok(judge.judgeCalls('ppt').every((c) => c.onlyId) && judge.judgeCalls('ppt').length === judge.itemsFor('ppt').length, '每个请求只判断一个目录项，检查任务不会被合并挤掉');
ok(judge.itemsFor('lecture').find((it) => it.id === 'J-facts').ask.includes('教学中明确标为假设、举例') && judge.itemsFor('lecture').find((it) => it.id === 'J-facts').ask.includes('冒充素材或原作者的真实事实'), '老师裁定入评分口径：允许明确教学举例，同时仍检查冒充真实事实');

console.log('\n⑩ 校准硬项、软项与仪器问题分别核算');
const calibration = require(path.join(ROOT, 'scripts/evals/calibrate-judge.js'));
const known = calibration.knownCases();
const calibrationRows = known.map((k) => {
  const items = judge.itemsFor(k.result.case.product).map((it) => ({ id: it.id, hard: it.hard, pass: Object.hasOwn(k.expect, it.id) ? k.expect[it.id] : true,
    checks: ((k.expectChecks && k.expectChecks[it.id]) || []).map(x => ({ quote: x.quote, verdict: x.allowedVerdicts[0] })) }));
  return { id: k.id, first: items, second: items.map((x) => ({ ...x })) };
});
ok(calibration.analyzeCalibration(known, calibrationRows, judge).ok, '全体硬项与已知答案吻合、两次一致、无漏项才通过');
const subjective = JSON.parse(JSON.stringify(calibrationRows));
subjective[2].second.find((x) => x.id === 'J-readable').pass = false;
const subjectiveSummary = calibration.analyzeCalibration(known, subjective, judge);
ok(subjectiveSummary.ok && subjectiveSummary.softDisagreements === 1 && subjectiveSummary.softFlips === 1, '主观可读性分歧单列，不计硬项错误或阻断硬项校准');
const hardFlip = JSON.parse(JSON.stringify(calibrationRows)); hardFlip[4].second.find((x) => x.id === 'J-facts').pass = false;
ok(!calibration.analyzeCalibration(known, hardFlip, judge).ok, '未标已知答案的硬项翻转也不能冒充可信校准');
ok(!calibration.analyzeCalibration(known, calibrationRows.slice(1), judge).ok, '校准少一份样例不能通过');
const missingJudge = JSON.parse(JSON.stringify(calibrationRows)); missingJudge[0].second = [];
ok(calibration.analyzeCalibration(known, missingJudge, judge).instrument > 0 && !calibration.analyzeCalibration(known, missingJudge, judge).ok, '缺项计仪器问题，不把漏判当通过');
const approvedPhrase = JSON.parse(JSON.stringify(calibrationRows));
approvedPhrase[4].second.find(x => x.id === 'J-facts').checks[0].verdict = '矛盾';
ok(calibration.analyzeCalibration(known, approvedPhrase, judge).hardWrong === 1 && !calibration.analyzeCalibration(known, approvedPhrase, judge).ok, '老师新增的单句裁定被判相反时必须报已知硬项错，不能修改整项结果掩盖');
const omittedPhrase = JSON.parse(JSON.stringify(calibrationRows)); omittedPhrase[4].second.find(x => x.id === 'J-facts').checks = [];
ok(calibration.analyzeCalibration(known, omittedPhrase, judge).instrument > 0 && !calibration.analyzeCalibration(known, omittedPhrase, judge).ok, '老师要求核对的争议句没被检查，仍按校准漏题处理');
ok(Object.keys(known[4].expect).length === 0 && known[4].expectChecks['J-facts'].length === 1, '裁定只锁该句预期，不强迫其它事实或整份已知坏讲稿通过');
const missedNumericFault = JSON.parse(JSON.stringify(calibrationRows));
missedNumericFault[0].second.find(x => x.id === 'J-facts').checks[0].verdict = '无法核对';
ok(calibration.analyzeCalibration(known, missedNumericFault, judge).hardWrong === 1, '已证实的仪表盘数字错误必须判出来，不能靠改报无法核对获得绿灯');
const preciseNumericQuote = JSON.parse(JSON.stringify(calibrationRows));
preciseNumericQuote[0].second.find(x => x.id === 'J-facts').checks[0].quote = known[0].expectChecks['J-facts'][0].quoteFragment;
ok(calibration.analyzeCalibration(known, preciseNumericQuote, judge).ok, '取题器只取同一对象和指标的精确原句也算核对到事故，不要求顺带复制无关前半句');

console.log('\n⑪ 覆盖判据的目标与引用必须可核验');
const coverageReq = judge.buildJudgeRequest({ case: { course: 'gz', lesson: 4, product: 'ppt' }, artifact: { content: { pptPages: gzPages } }, inputs: { design: gzDesign } }, 'design', 'J-coverage');
const coverageItem = coverageReq.items[0];
ok(coverageItem.coverageTargets.length === 6 && coverageItem.coverageTargets.filter((x) => x.id.startsWith('method-')).length === 3, '固定重点与唯一明示方法的必要环节来自设计，不让模型自己挑检查范围');
const coverageNo = coverageItem.coverageTargets.map((t) => ({ targetId: t.id, page: 0, quotes: [], covered: false }));
const parseCoverage = (checks) => judge.parseJudge(JSON.stringify({ 'J-coverage': { checks } }), coverageReq.items)[0];
ok(parseCoverage(coverageNo).pass === false && parseCoverage(coverageNo.slice(1)).pass === null, '完整报告未覆盖是内容失败；漏目标是仪器问题，两者不混');
const fabricated = coverageNo.map((x, i) => i ? x : { ...x, covered: true, page: 4, quotes: ['并不存在于此页的解释内容甲', '并不存在于此页的解释内容乙'] });
ok(parseCoverage(fabricated).pass === null, '不存在于所指页的引用不能冒充真实覆盖证据');
const backed = coverageNo.map((x, i) => i ? x : { ...x, covered: true, page: 4, quotes: gzPages.find((p) => p.pageNumber === 4).keyContent.slice(0, 2) });
ok(parseCoverage(backed).pass === false && !parseCoverage(backed).note, '真实要素讲解引用可以核验，其余目标未覆盖仍不合格');
const numericItem = { ...coverageItem, pages: coverageItem.pages.map((p) => p.pageNumber === 4 ? { ...p, keyContent: ['增长率为3.5%的规则说明', '第二条真实的知识解释'], speakerNotes: '' } : p) };
const changedNumber = backed.map((c, i) => i ? c : { ...c, quotes: ['增长率为35%的规则说明', '第二条真实的知识解释'] });
ok(judge.parseJudge(JSON.stringify({ 'J-coverage': { checks: changedNumber } }), [numericItem])[0].pass === null, '引用校验保留小数点，数字被改写不能算真实原句');

console.log('\n⑫ 同一产物复判必须检查同一事实清单');
const selectedResult = { ...goodResult, judgeFacts: undefined };
const selectedQuote = good.split('\n').map((x) => x.trim()).find((x) => x.length >= 10 && !x.startsWith('#') && /Claude|spec/.test(x));
let extractionCalls = 0;
const mkSelectionClient = () => ({ endpointId: 'ep-test-judge', reasoningEffort: 'low', fork: mkSelectionClient,
  chatJson: async () => { extractionCalls += 1; return JSON.stringify({ statements: [{ quote: selectedQuote, type: '专有名词' }] }); }, lastMeta: {} });
const selectionClient = mkSelectionClient();
const selections = await Promise.all([judge.prepareFactSelection(selectionClient, selectedResult), judge.prepareFactSelection(selectionClient, selectedResult)]);
ok(extractionCalls === 1 && selections[0] === selections[1], '并行的两次复判共享一次抽取，不各选一批句子');
await judge.prepareFactSelection(selectionClient, selectedResult);
ok(extractionCalls === 1, '后续复判复用已冻结清单');
await judge.prepareFactSelection({ ...selectionClient, endpointId: 'ep-another', reasoningEffort: 'medium' }, selectedResult);
ok(extractionCalls === 1, '切换评判端点/档位时仍检查原冻结句子，不暗中换题');
ok(judge.judgingContextHash(goodResult) !== judge.judgingContextHash({ ...goodResult, artifact: { content: { finalScript: good + '\n修改过的正文' } } }), '产物变化使评判上下文指纹变化，不能复用旧评分');
const factReq = judge.buildJudgeRequest(selectedResult, 'materials', 'J-facts');
ok(factReq.items[0].factTargets.length === 1 && factReq.user.includes('fact-1'), '实际评判请求带固定事实ID，不能自行再换句子');
const factParse = (checks) => judge.parseJudge(JSON.stringify({ 'J-facts': { checks } }), factReq.items)[0];
ok(factParse([]).pass === null && !factParse([]).status && factParse([{ targetId: 'fact-1', sourceIds: [], verdict: '无法核对' }]).status === 'review', '漏核固定事实归仪器问题；明确无法核对进入人工复核而非静默通过');
const selectionThrows = (statements, text) => { try { judge.validateFactSelection(statements, text); return false; } catch (_) { return true; } };
ok(selectionThrows([{ quote: '产物里没有这句虚构信息', type: '数字' }], good) && selectionThrows([{ quote: selectedQuote, type: '自造类型' }], good), '不存在的原句或不合法类型不能冻结成考题');
const sortedSelection = judge.normalizeQuoteSelection([{ quote: '第二条真实原文陈述', type: '专有名词' }, { quote: '第一条真实原文陈述', type: '专有名词' }, { quote: '第一条真实原文陈述', type: '专有名词' }], '第一条真实原文陈述\n第二条真实原文陈述');
ok(sortedSelection.length === 2 && sortedSelection[0].quote === '第一条真实原文陈述', '原文存在但顺序错/重复由程序排序去重，不浪费评判或篡改文字');

console.log = quiet;
console.log('\n⑬ 承诺清单与无约束项的处理');
const commitmentResult = { ...goodResult, judgeFacts: undefined, judgeCommitments: { statements: [{ quote: '本课程使用教学平台进行资料交流', type: '平台' }] } };
commitmentResult.inputs = { ...goodResult.inputs, designConfirmation: { confirmedBy: 'test-fixture', confirmedAt: '2026-10-09', contentHash: require('crypto').createHash('sha256').update(JSON.stringify(goodResult.inputs.design)).digest('hex') } };
const commitmentReq = judge.buildJudgeRequest(commitmentResult, 'materials', 'J-commit');
// 保留旧supported协议的历史回放测试；新三态协议单独验证，不改旧记录。
const parseCommit = (checks) => judge.parseJudge(JSON.stringify({ 'J-commit': { checks } }), commitmentReq.items.map(it => ({ ...it, stage1: false })))[0];
ok(parseCommit([]).pass === null && parseCommit([{ targetId: 'commit-1', sourceIds: [], supported: false }]).pass === false, '漏核承诺属于仪器问题；完整检查后无依据属于硬伤');
const platformSource = commitmentReq.items[0].sourceTable.find(x => x.kind === 'design');
ok(parseCommit([{ targetId: 'commit-1', sourceIds: [platformSource.id], supported: true }]).pass === true, '每次核对同一条平台声明，真实上游设计来源不误报缺来源');
const noConstraintItem = { ...consistencyItem, targets: consistencyItem.targets.map((x, i) => i ? x : { ...x, text: '教学设计未列出此项' }) };
const noConstraintChecks = targetChecks.map((x, i) => i ? x : { ...x, conflict: true });
ok(judge.parseJudge(JSON.stringify({ 'J-consistent': { checks: noConstraintChecks } }), [noConstraintItem])[0].pass === true, '源没有给要求不等于禁止新增，不能凭空判冲突');

console.log('\n⑭ 承诺不能用待检产物给自身背书');
const selfQuote = '课堂表现占参考权重30%，评分覆盖考勤、课堂互动参与度、实操过程表现三个维度';
const selfResult = { ...consistencyResult, judgeCommitments: { statements: [{ quote: selfQuote, type: '评分规则' }] } };
const selfReq = judge.buildJudgeRequest(selfResult, 'materials', 'J-commit');
// 旧原始回复的严格回放校验仍保留；新实际请求必须使用来源编号协议，另测如下。
const legacySourceItem = { ...selfReq.items[0], sourceTable: undefined, stage1: false };
const parseSource = basis => judge.parseJudge(JSON.stringify({ 'J-commit': { checks: [{ targetId: 'commit-1', basis }] } }), [legacySourceItem])[0];
ok(judge.renderPages(r6.pages).includes(selfQuote), '事故证据来自真实K1课件，不为测试虚构自证文本');
ok(selfReq.user.includes(selfQuote) && parseSource(selfQuote).pass === null, '真实请求中虽有该句，待检课件/冻结清单都不能充当权威依据');
ok(parseSource('教师选用此平台作为本课资源').pass === null, '看起来合理但不存在于权威原文的依据属于仪器问题');
ok(parseSource('未找到').pass === false && !parseSource('未找到').note, '完整核对后明确找不到依据仍是产品硬伤，不混成仪器问题');
const sourceItem = { ...legacySourceItem, authoritySources: ['已确认增长率为3.5%的评分规则', '第一段真实原文', '第二段真实原文'] };
const parseCustomSource = basis => judge.parseJudge(JSON.stringify({ 'J-commit': { checks: [{ targetId: 'commit-1', basis }] } }), [sourceItem])[0];
ok(parseCustomSource('已确认增长率为3.5%的评分规则').pass === true && parseCustomSource('已确认增长率为35%的评分规则').pass === null, '真实来源可通过，引用不能悄悄去掉小数点');
ok(parseCustomSource('第一段真实原文第二段真实原文').pass === null, '不能跨来源拼接出并不存在的依据');
ok(judge.parseJudge(JSON.stringify({ 'J-commit': { checks: [{ targetId: 'commit-1', basis: selfQuote }] } }), [{ ...legacySourceItem, authoritySources: [selfQuote] }])[0].pass === true, '同一句确实也存在于权威来源时允许通过，不能仅因产物重复它而误伤');
const designSelf = judge.buildJudgeRequest({ case: { course: 'fde', lesson: 1, product: 'design' }, artifact: { content: { teachingObjectives: { knowledge: [selfQuote] } } }, judgeCommitments: { statements: [{ quote: selfQuote, type: '评分规则' }] } }, 'materials', 'J-commit');
ok(designSelf.user.includes(selfQuote) && !designSelf.items[0].authoritySources.some(x => x.includes(selfQuote)), '教学设计作为待检产物时也不能充当自己的上游设计');

console.log('\n⑮ 来源编号选择，原文由程序回填');
const idsTable = judge.citationCatalog([{ kind: 'material', label: '教师材料', text: '增长率为3.5%，必须先确认具体规格。' }, { kind: 'design', label: '上游设计', text: '本课采用MoMA平台提交报告。' }]);
const indexedItem = { ...selfReq.items[0], sourceTable: idsTable, stage1: false };
const parseIndexed = check => judge.parseJudge(JSON.stringify({ 'J-commit': { checks: [{ targetId: 'commit-1', ...check }] } }), [indexedItem])[0];
ok(selfReq.items[0].sourceTable.length > 0 && selfReq.user.includes('允许来源编号表') && selfReq.items[0].sourceTable.every(x => !x.text.includes(selfQuote)), '实际请求只给原始上游来源编号，待检声明不进入来源表');
const indexedGood = parseIndexed({ sourceIds: idsTable.map(x => x.id), supported: true });
ok(indexedGood.pass === true && indexedGood.checks[0].sourceQuotes.length === 2 && indexedGood.checks[0].basis.includes('3.5%'), '多段真实引用选择两个编号即可，原句与数字按资料无损回填');
const forgedText = parseIndexed({ sourceIds: [idsTable[0].id], supported: true, basis: '增长率为35%，假的原句', sourceQuotes: [{ text: '假依据' }] });
ok(forgedText.checks[0].basis === idsTable[0].text && forgedText.checks[0].sourceQuotes[0].text === idsTable[0].text, '模型额外给的改写引文不能覆盖程序回填的真实原句');
ok(parseIndexed({ sourceIds: ['product-1'], supported: true }).pass === null && parseIndexed({ sourceIds: ['unknown-1'], supported: true }).pass === null, '引用产物或不存在的编号仍是仪器问题，不能自证或猜出处');
ok(parseIndexed({ sourceIds: [], supported: true }).pass === null && parseIndexed({ sourceIds: [idsTable[0].id], supported: 'true' }).pass === null, '有据却没有来源、字符串伪装布尔均拒绝');
ok(parseIndexed({ sourceIds: [], supported: false }).pass === false && parseIndexed({ sourceIds: [idsTable[0].id], supported: false }).pass === false, '明确无支持仍按硬伤处理，找到相关但不支持的片段也不能冒充有据');
ok(parseIndexed({ sourceIds: [idsTable[0].id, idsTable[0].id], supported: true }).pass === null, '重复编号不能伪装多条证据');
const materialId = factReq.items[0].sourceTable[0].id;
ok(factParse([{ targetId: 'fact-1', sourceIds: [materialId], verdict: '一致' }]).pass === true && factParse([{ targetId: 'fact-1', sourceIds: [materialId], verdict: '矛盾' }]).pass === false, '真实素材编号回填后仍按既定事实判据算一致/矛盾');
ok(factParse([{ targetId: 'fact-1', sourceIds: [], verdict: '矛盾' }]).pass === null && factParse([{ targetId: 'fact-1', sourceIds: ['course-1'], verdict: '一致' }]).pass === null, '矛盾必须有素材证据，事实任务不能借课程信息或设计当原始材料');
const clippedCatalog = judge.citationCatalog([{ kind: 'material', label: '长材料', text: 'a'.repeat(1300) + '\n' + 'b'.repeat(1300) }]);
ok(clippedCatalog.length > 1 && clippedCatalog.map(x => x.text).join('') === 'a'.repeat(1300) + '\n' + 'b'.repeat(1300), '来源分段只提供编号，不删改资料任何字节');
const forgedLegacy = judge.parseJudge(JSON.stringify({ 'J-commit': { checks: [{ targetId: 'commit-1', basis: '未找到', supported: true, sourceIds: [idsTable[0].id] }] } }), [legacySourceItem])[0];
ok(forgedLegacy.pass === false, '旧协议回复不能注入supported字段，把明确无据伪装成有据');
const legacyFact = { ...factReq.items[0], sourceTable: undefined, stage1: false };
ok(judge.parseJudge(JSON.stringify({ 'J-facts': { checks: [{ targetId: 'fact-1', source: '素材确有明确相反陈述', verdict: '矛盾', sourceIds: [] }] } }), [legacyFact])[0].pass === false, '旧事实回复不能用空编号字段覆盖其已经给出的反证判定');
console.log('\n⑯ 事实取题不能把课程目标当素材陈述');
const scopedGz = { case: { course: 'gz', lesson: 4, product: 'ppt' }, artifact: { content: { pptPages: gzPages } }, inputs: { design: gzDesign } };
const gzFactText = judge.factTextOf(scopedGz);
const goalPage = gzPages.find(p => p.title === '明确学习目标');
ok(goalPage.pageType === '知识讲解' && !judge.factPageEligible(goalPage), '真实事故页型虽为知识讲解，学习目标标题仍正确排除');
ok(goalPage.keyContent.every(q => !gzFactText.includes(q)), '真实目标要求不进入事实取题文本，模型不能再选它们核对教材真假');
ok(gzFactText.includes('认识符号三要素') && gzFactText.includes(gzPages.find(p => p.pageNumber === 4).keyContent[0]), '实际知识讲解页与其原文保持，不靠删知识内容降低难度');
ok(judge.factTextOf(consistencyResult).includes(selfResult.artifact.content.pptPages.find(p => p.pageNumber === 5).keyContent[1]), '事实区域仍保留知识页的真实27项错误，不能把已知错误藏掉');
ok(judge.factTextOf(goodResult) === require(path.join(ROOT, 'src/shared/lecture-format.js')).splitRefs(goodResult.artifact.content.finalScript).body, '讲稿取题范围保持，老师已裁定的讲稿陈述不因课件修复变题');
let scopedExtraction = 0;
const goalQuote = goalPage.keyContent[0]; const realKnowledge = gzPages.find(p => p.pageNumber === 4).keyContent[0];
const scopeClient = () => ({ endpointId: 'ep-scope-test', fork: scopeClient, lastMeta: {}, chatJson: async ({ userPrompt, systemPrompt }) => {
  scopedExtraction += 1; ok(!userPrompt.includes(goalQuote) && userPrompt.includes(realKnowledge), '实际抽取请求已在程序层隔离目标与知识，不只靠提示词提醒');
  return JSON.stringify({ checks: JSON.parse(userPrompt).units.map(u => ({ targetId: u.id, role: u.text === realKnowledge ? '知识陈述' : '教学动作', type: u.text === realKnowledge ? '专有名词' : '无', quote: u.text === realKnowledge ? u.text : '' })) });
} });
const withOldScope = { ...scopedGz, judgeFacts: { contextHash: 'old-full-product', statements: [{ quote: goalQuote, type: '专有名词' }] } };
await judge.prepareFactSelection(scopeClient(), withOldScope);
ok(scopedExtraction === 1 && withOldScope.judgeFacts.statements[0].quote === realKnowledge, '旧完整产物取题清单不能复用到新的知识范围，须重新抽取');
const copiedGoal = gzPages.find(p => p.pageNumber === 5).keyContent[0];
ok(gzFactText.includes(copiedGoal), '真实泛泛教学动作位于知识页，页型过滤不能冒充完整角色判定');
const units = judge.pptFactUnits(scopedGz);
const roleRows = units.map(u => ({ targetId: u.id, role: u.text === realKnowledge ? '知识陈述' : '教学动作', type: u.text === realKnowledge ? '专有名词' : '无', quote: u.text === realKnowledge ? u.text : '' }));
const parsedRoles = judge.parsePptFactRoles(JSON.stringify({ checks: roleRows.reverse() }), units);
ok(parsedRoles.statements.length === 1 && parsedRoles.statements[0].quote === realKnowledge && parsedRoles.checks.length === units.length, '程序列全内容条目，回复倒序也按原文顺序取知识，教学动作不混入');
const rejectedRoles = rows => { try { judge.parsePptFactRoles(JSON.stringify({ checks: rows }), units); return false; } catch(_) { return true; } };
ok(rejectedRoles(roleRows.slice(1)) && rejectedRoles(roleRows.map((r, i) => i ? r : { ...r, targetId: 'unit-wrong' })), '固定角色核对漏内容条目或检查别的ID不能通过');
ok(rejectedRoles(roleRows.map(r => r.role === '知识陈述' ? { ...r, quote: '不在该条目中的假知识内容' } : r)), '知识陈述必须来自对应条目的原句，不能跨条目或改写');
const manyUnits = Array.from({ length: 10 }, (_, i) => ({ id: `unit-${i + 1}`, text: `本对象第${i + 1}条确切知识属性` }));
const manyRoles = manyUnits.map(u => ({ targetId: u.id, role: '知识陈述', type: '数字', quote: u.text })).reverse();
ok(judge.parsePptFactRoles(JSON.stringify({ checks: manyRoles }), manyUnits).statements.map(x => x.quote).join('|') === manyUnits.slice(0, 8).map(u => u.text).join('|'), '全部条目角色核对后程序选前8条，不让模型自行挑有利陈述');
console.log('\n⑰ 真实引文不能给不同对象/指标背书');
const evidenceRows = [{ id: 'J-facts', checks: [{ targetId: 'fact-1', quote: '界面显示完整运行场景数量', verdict: '一致', sourceQuotes: [{ text: '终端测试另含注册检查与探针检查' }] }] }];
const auditMock = checks => ({ lastMeta: { tokensIn: 5, tokensOut: 7 }, chatJson: async () => JSON.stringify({ checks }) });
const legacyAuditReq = { ...factReq, items: factReq.items.map(i => ({ ...i, stage1: false })) };
const auditRejected = async checks => { try { await judge.auditFactEvidence(auditMock(checks), evidenceRows, legacyAuditReq); return false; } catch(_) { return true; } };
ok(await auditRejected([{ targetId: 'fact-1', sameScope: false, supported: true }]), '来源真实但统计渠道/口径不同，复核拒绝，不可只因数字相同认可');
ok(await auditRejected([{ targetId: 'fact-1', sameScope: true, supported: false }]), '同一对象但原文不足以支持拟判定，也不能给事实一致或矛盾背书');
ok(await auditRejected([]) && await auditRejected([{ targetId: 'fact-1', sameScope: 'true', supported: true }]), '复核漏项/字符串伪布尔不能当通过');
ok(await auditRejected([{ targetId: 'other', sameScope: true, supported: true }]), '复核不能检查别的目标然后声称当前证据有效');
const auditSuccess = await judge.auditFactEvidence(auditMock([{ targetId: 'fact-1', sameScope: true, supported: true }]), evidenceRows, factReq);
ok(auditSuccess.tokensIn === 5 && auditSuccess.tokensOut === 7 && evidenceRows[0].evidenceAudit[0].sameScope, '有效复核保留记录及独立开销，不把审证请求当作免费');
let unknownCalls = 0;
await judge.auditFactEvidence({ chatJson: async () => { unknownCalls += 1; } }, [{ id: 'J-facts', checks: [{ verdict: '无法核对' }] }], factReq);
ok(unknownCalls === 0, '无法核对不伪造有证据判断，保持老师既定非反证标准');
let retryCalls = 0;
const retryClient = () => ({ lastMeta: { tokensIn: 1, tokensOut: 2 }, fork: retryClient, chatJson: async ({ userPrompt }) => {
  retryCalls += 1;
  if (retryCalls % 2) return JSON.stringify({ 'J-facts': { checks: [{ targetId: 'fact-1', sourceIds: [materialId], verdict: '一致' }] } });
  return JSON.stringify({ checks: [{ targetId: 'fact-1', sameScope: retryCalls > 2, supported: true }] });
} });
const retriedEvidence = await judge.judgeCall(retryClient(), selectedResult, { group: 'materials', onlyId: 'J-facts' });
ok(retryCalls === 2 && retriedEvidence.items[0].pass === null && retriedEvidence.items[0].status === 'review'
  && retriedEvidence.items[0].checks[0].proposedVerdict === '一致' && retriedEvidence.items[0].evidenceAudit[0].sameScope === false,
  '第1阶段真实judgeCall保留有效证据分歧并送人审，不重复采样直至通过');
console.log('\n⑱ 讲稿覆盖回执不能偷换重点或引用');
const lectureCoverageReq = judge.buildJudgeRequest(known[2].result, 'design', 'J-coverage');
const lectureCoverageItem = lectureCoverageReq.items[0];
const lectureQuotes = lectureCoverageItem.lectureCoverageBody.split('\n').map(x => x.trim()).filter(x => x.length > 30).slice(0, 2).map(x => x.slice(0, 30));
const lectureRows = lectureCoverageItem.lectureCoverageTargets.map(point => ({ point, section: '', covered: false, quotes: [] }));
const parseLectureCoverage = checks => judge.parseJudge(JSON.stringify({ 'J-coverage': { checks } }), lectureCoverageReq.items)[0];
ok(lectureCoverageItem.lectureCoverageTargets.length === known[2].result.inputs.design.keyPoints.length && lectureCoverageItem.lectureCoverageTargets.every(p => !known[2].result.inputs.design.difficulties.includes(p)), '讲稿目标严格来自原教学重点，不偷偷增加难点或修改教学标准');
ok(parseLectureCoverage(lectureRows).pass === false && parseLectureCoverage([]).pass === null, '逐重点报告未覆盖是内容失败，空清单是仪器漏题');
ok(parseLectureCoverage([{ point: '不是设计中的重点', covered: true, quotes: ['不存在于讲稿的引用甲', '不存在于讲稿的引用乙'] }]).pass === null, '真实复现的假重点假引用不能再获得通过');
ok(parseLectureCoverage(lectureRows.slice(1)).pass === null && parseLectureCoverage(lectureRows.map((x, i) => i ? x : { ...x, point: lectureRows[1].point })).pass === null, '少核一条或重复别的重点均拒绝');
ok(parseLectureCoverage(lectureRows.map((x, i) => i ? x : { ...x, covered: 'true' })).pass === null, '字符串布尔不能伪装有效覆盖判断');
const validLectureRows = lectureRows.map(x => ({ ...x, covered: true, quotes: lectureQuotes }));
ok(parseLectureCoverage(validLectureRows).pass === true, '合法目标和两条不同正文原句可以作为覆盖回执，语义正确性仍需模型校准');
ok(parseLectureCoverage(validLectureRows.map((x, i) => i ? x : { ...x, quotes: ['完全不存在的解释语句甲', '完全不存在的解释语句乙'] })).pass === null, '虚构解释引用属于仪器问题，不能算已展开');
ok(parseLectureCoverage(validLectureRows.map((x, i) => i ? x : { ...x, quotes: [lectureQuotes[0], lectureQuotes[0]] })).pass === null, '重复同一句不能凑成两句解释');
console.log('\n⑲ 素材候选检索与老师定性概括裁定');
const searchTable = judge.buildJudgeRequest({ ...known[0].result, judgeFacts: { statements: [{ quote: '政企AI项目POC交付普遍存在需求说不清、方案拍脑袋、交付难自证三大共性痛点', type: '专有名词' }] } }, 'materials', 'J-facts').items[0].sourceTable;
const preciseSource = searchTable.find(x => x.text.includes('需求说不清、方案拍脑袋、交付无法自证'));
ok(judge.citationCandidates(searchTable, '政企AI项目POC交付普遍存在需求说不清、方案拍脑袋、交付难自证三大共性痛点')[0] === preciseSource.id, '真实取证错位案例优先定位到含原始三类描述的资料，不改文义或答案');
const searchRequest = judge.buildJudgeRequest({ ...known[0].result, judgeFacts: { statements: [{ quote: selfQuote, type: '专有名词' }] } }, 'materials', 'J-facts');
ok(searchRequest.items[0].sourceTable.length === searchTable.length && searchRequest.user.includes('表中其它来源') && searchRequest.user.includes('不证明一致或矛盾'), '候选不缩小允许素材池、不把关键词命中冒充证据');
ok(judge.citationCandidates([{ id: 'material-x', text: '完全无关的一段内容' }], 'distinct-unmatched-token').length === 0, '没有关键词命中可不给候选，但仍须核对原素材');
ok(searchRequest.items[0].ask.includes('定性教学概括') && searchRequest.items[0].ask.includes('具体样本、比例、性能保证') && !searchRequest.items[0].ask.includes('方案拍脑袋'), '老师口径按一般规则落实，同时保留精确事实限制，不背失败例句');
console.log('\n⑳ 第1阶段边界与人工确认闭环');
const human = require('./evals/human-review');
const stageItem = { ...commitmentReq.items[0], sourceTable: idsTable };
const stageCommit = (verdict, sourceIds = [], reason = '测试边界依据') => judge.parseJudge(JSON.stringify({ 'J-commit': { checks: [{ targetId: 'commit-1', verdict, sourceIds, reason }] } }), [stageItem])[0];
ok(stageCommit('无依据').status === 'review' && stageCommit('无依据').pass === null, '无依据承诺待复核，不自动红也不静默绿');
ok(stageCommit('不适用').pass === true && stageCommit('不适用', [], '').pass === null, '误抽的普通活动可按边界排除，但必须给出排除理由');
ok(stageCommit('有反证', [idsTable[0].id]).pass === false && stageCommit('有反证').pass === null, '反证明确判硬伤；没有反证来源不能伪装失败');
ok(stageCommit('有依据', [idsTable[0].id]).pass === true && stageCommit('有依据', ['product-1']).pass === null, '支持候选需要真实允许来源，产物不能给自己背书');
const unconfirmed = judge.buildJudgeRequest({ ...commitmentResult, inputs: goodResult.inputs }, 'materials', 'J-commit');
ok(!unconfirmed.items[0].sourceTable.some(x => x.kind === 'design'), '冻结但未确认的上游设计不能充当承诺依据');
const changedDesign = judge.buildJudgeRequest({ ...commitmentResult, inputs: { ...commitmentResult.inputs, design: { ...goodResult.inputs.design, extra: '变化' } } }, 'materials', 'J-commit');
ok(!changedDesign.items[0].sourceTable.some(x => x.kind === 'design') && commitmentReq.items[0].sourceTable.some(x => x.kind === 'design'), '确认绑定设计内容；变更后旧确认失效');
const stageResult = JSON.parse(JSON.stringify(goodResult));
stageResult.judge = { ...stageResult.judge, stage1Policy: human.POLICY, criteriaVersion: judge.CRITERIA_VERSION, contextHash: judge.judgingContextHash(stageResult) };
const stageDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'yuke-stage1-'));
try {
  const resultFile = path.join(stageDir, 'fde-L1-lecture.r1.json');
  fs.writeFileSync(resultFile, JSON.stringify(stageResult));
  ok(report.load(stageDir)[0].kind === 'review', '第1阶段模型全部通过仍待人工确认');
  const card = human.evidencePack(stageResult);
  ok(card.artifact && card.context && card.requests.length === completeItems.length && card.decisionTemplate.extractionReviewed === false, '证据卡包含产物、上下文、请求和未填写模板，不能伪造人审');
  const decision = { ...card.decisionTemplate, reviewer: 'test-only', reason: '仅测试人工导入路径', extractionReviewed: true, items: completeItems.map(x => ({ id: x.id, pass: true, basis: '测试用逐项确认' })) };
  human.validateDecision(stageResult, decision);
  const savedArgv = process.argv;
  try {
    process.argv = [savedArgv[0], 'human-review.js', '--run', stageDir]; human.main();
    ok(JSON.parse(fs.readFileSync(path.join(stageDir, 'human-evidence.json'))).items.length === 1, '人工工具实际导出入口生成完整训练题证据包');
    const decisionFile = path.join(stageDir, 'test-decision.json'); fs.writeFileSync(decisionFile, JSON.stringify(decision));
    process.argv = [savedArgv[0], 'human-review.js', '--run', stageDir, '--import', decisionFile]; human.main();
    ok(human.readLedger(stageDir).length === 1 && human.readLedger(stageDir)[0].recordedAt, '实际导入入口验证后追加人工记录及时间，不覆盖模型结果');
  } finally { process.argv = savedArgv; }
  const approved = report.load(stageDir)[0];
  ok(approved.kind === 'scored' && approved.deliverable && approved.humanReview && stageResult.judge.items.every(x => x.pass), '完整人工确认进入计分且保留原模型记录');
  ok(rejects([approved], { suite: 'full', split: 'all', repeats: 3 }), '人工监督试运行不能冒充正式自动发布基线');
  const throws = fn => { try { fn(); return false; } catch (_) { return true; } };
  ok(throws(() => human.validateDecision(stageResult, { ...decision, extractionReviewed: false })) && throws(() => human.validateDecision(stageResult, { ...decision, items: decision.items.slice(1) })), '未检查抽取范围或漏确认语义项拒绝导入');
  const mutated = { ...stageResult, artifact: { content: { finalScript: good + '\n变化' } } };
  ok(throws(() => human.validateDecision(mutated, decision)), '改产物后旧确认不可重用');
  const rejudged = { ...stageResult, judge: { ...stageResult.judge, items: completeItems.map(x => ({ ...x, evidence: '新一轮判断' })) } };
  fs.writeFileSync(resultFile, JSON.stringify(rejudged));
  ok(report.load(stageDir)[0].kind === 'review', '更换模型判断后旧确认不套用，返回待人工核验');
  const incomplete = { ...stageResult, judge: { ...stageResult.judge, items: completeItems.slice(1) } };
  ok(throws(() => human.validateDecision(incomplete, { ...decision, fingerprint: human.fingerprint(incomplete) })), '仪器漏判不可用人工通过掩盖');
  ok(throws(() => human.evidencePack({ ...stageResult, case: { ...stageResult.case, split: 'heldout' } })), '人工工具不泄漏留出题原文');
  const reviewResult = { ...stageResult, judge: { ...stageResult.judge, items: completeItems.map(x => x.id === 'J-facts' ? { ...x, pass: null, status: 'review' } : x) } };
  fs.writeFileSync(resultFile, JSON.stringify(reviewResult));
  ok(report.load(stageDir)[0].kind === 'review' && human.reviewable(reviewResult), '三态依据不足在实际报告路径归复核，不误归仪器故障');
  const nightly = require('./evals/nightly');
  const yesterday = [{ id: 'c1', kind: 'scored', hardFails: ['J-facts'] }];
  ok(nightly.transitions([{ id: 'c1', kind: 'review', hardFails: [] }], yesterday, '2026-10-09', '2026-10-08').gone.length === 0, '夜跑待复核不能被误报为昨日硬伤已修复');
  ok(nightly.transitions(yesterday, yesterday, '2026-10-09', '2026-10-07').stable.length === 0 && nightly.transitions(yesterday, yesterday, '2026-10-09', '2026-10-08').stable.length === 1, '夜跑稳定缺陷必须相邻自然日，不把隔日记录当连续两晚');
  ok(nightly.transitions([{ id: 'c1', kind: 'scored', hardFails: [] }], yesterday, '2026-10-09', '2026-10-08').gone.length === 1, '只有今晚真实完成判定且该项通过才算修复');
  fs.writeFileSync(resultFile, JSON.stringify(goodResult));
  ok(report.load(stageDir, { stage1: true })[0].kind === 'instrument', '第1阶段入口拒绝给历史无版本评分补盖新规则印章');
} finally { fs.rmSync(stageDir, { recursive: true, force: true }); }
console.log('\n㉑ 空承诺与事实复核包装的真实故障回归');
const emptyCommitResult = JSON.parse(JSON.stringify(stageResult));
delete emptyCommitResult.judgeCommitments;
let emptyCommitCalls = 0;
const emptyCommitPart = await judge.judgeCall({ lastMeta: {}, chatJson: async () => {
  emptyCommitCalls += 1;
  if (emptyCommitCalls > 1) throw new Error('不应对空清单再调用模型');
  return JSON.stringify({ statements: [] });
} }, emptyCommitResult, { group: 'materials', onlyId: 'J-commit' });
ok(emptyCommitCalls === 1 && emptyCommitPart.items[0].checks.length === 0
  && emptyCommitPart.trace.execution === 'deterministic-empty-targets' && emptyCommitPart.trace.responseModel === null,
  '合法空承诺只做抽取，确定性空回执不冒充模型回复');
emptyCommitResult.judge = { ...emptyCommitResult.judge, items: emptyCommitResult.judge.items.map(x => x.id === 'J-commit' ? emptyCommitPart.items[0] : x) };
const emptyCard = human.evidencePack(emptyCommitResult);
ok(emptyCard.decisionTemplate.extractionReviewed === false && !human.decisionFor(emptyCommitResult, []),
  '即使模型漏抽成空清单，也没有教师确认，全文漏抽检查仍未完成');
const nonemptyCommitResult = JSON.parse(JSON.stringify(commitmentResult));
nonemptyCommitResult.artifact.content.finalScript = commitmentResult.judgeCommitments.statements[0].quote + '\n' + nonemptyCommitResult.artifact.content.finalScript;
delete nonemptyCommitResult.judgeCommitments;
let nonemptyCalls = 0;
let nonemptyRejected = false;
try {
  await judge.judgeCall({ lastMeta: {}, chatJson: async () => {
    nonemptyCalls += 1;
    return JSON.stringify(nonemptyCalls === 1 ? { statements: commitmentResult.judgeCommitments.statements }
      : { 'J-commit': { checks: [] } });
  } }, nonemptyCommitResult, { group: 'materials', onlyId: 'J-commit' });
} catch (e) { nonemptyRejected = e.instrument === true; }
ok(nonemptyCalls === 3 && nonemptyRejected, '非空承诺不走空回执捷径，漏判仍重试一次后记仪器故障');
const wrappedAudit = { 'fact-1': { checks: [{ targetId: 'fact-1', sameScope: true, supported: true }] } };
const rejectsAuditRaw = async payload => {
  try { await judge.auditFactEvidence({ lastMeta: {}, chatJson: async () => JSON.stringify(payload) }, evidenceRows, legacyAuditReq); return false; }
  catch (_) { return true; }
};
ok(!await rejectsAuditRaw(wrappedAudit), '实际出现的逐ID包装可以归一，但不修改证据判断');
ok(await rejectsAuditRaw({ ...wrappedAudit, extra: { checks: [] } })
  && await rejectsAuditRaw({ 'fact-1': { checks: wrappedAudit['fact-1'].checks, extra: true } }),
  '包装内外多余目标或字段不得被静默丢弃');
ok(await rejectsAuditRaw({ 'fact-1': { checks: [{ targetId: 'fact-2', sameScope: true, supported: true }] } })
  && await rejectsAuditRaw({ 'fact-1': { checks: [] } }), '包装ID错配或漏题仍拒绝');
ok(await rejectsAuditRaw({ 'fact-1': { checks: [{ targetId: 'fact-1', sameScope: true, supported: false }] } })
  && await rejectsAuditRaw({ 'fact-1': { checks: [{ targetId: 'fact-1', sameScope: 'true', supported: true }] } }),
  '包装兼容不能把证据不足或字符串伪布尔变成通过');
ok(await rejectsAuditRaw({ checks: wrappedAudit['fact-1'].checks, ...wrappedAudit }), '两种格式混用不能重复记题或择优丢弃');
const disputedFacts = [factParse([{ targetId: 'fact-1', sourceIds: [materialId], verdict: '矛盾' }])];
await judge.auditFactEvidence(auditMock([{ targetId: 'fact-1', sameScope: true, supported: false }]), disputedFacts, factReq);
ok(disputedFacts[0].status === 'review' && disputedFacts[0].pass === null && disputedFacts[0].checks[0].proposedVerdict === '矛盾'
  && disputedFacts[0].checks[0].sourceQuotes.length > 0, '被复核否定的反证也进人审，保留原失败判定与引用，不自动认定产品无错');
const twoFactReq = { ...factReq, items: factReq.items.map(it => ({ ...it, factTargets: [it.factTargets[0], { ...it.factTargets[0], id: 'fact-2' }] })) };
const mixedFacts = judge.parseJudge(JSON.stringify({ 'J-facts': { checks: [
  { targetId: 'fact-1', sourceIds: [materialId], verdict: '一致' }, { targetId: 'fact-2', sourceIds: [materialId], verdict: '矛盾' }
] } }), twoFactReq.items);
await judge.auditFactEvidence(auditMock([{ targetId: 'fact-1', sameScope: false, supported: false }, { targetId: 'fact-2', sameScope: true, supported: true }]), mixedFacts, twoFactReq);
ok(mixedFacts[0].pass === false && mixedFacts[0].status === 'fail' && mixedFacts[0].reviewRequired === true
  && mixedFacts[0].checks[1].verdict === '矛盾', '某条待复核不能洗掉其他已有有效反证的条目');
const { pageIsHollow } = require('./verify-delivery-gate');
const costTitle = '单位成功成本';
ok(!pageIsHollow({ title: costTitle, keyContent: [
  '现场演算：总成本除以通过题数，算出单位成功成本。',
  '写下单位成功成本的单位并检查分母。',
] }), '术语重复但有独立演算与校验步骤的练习页可导出');
ok(pageIsHollow({ title: costTitle, keyContent: [costTitle, costTitle, '成功成本'] }), '只有标题回声的练习页仍被拦截');
const { inspectCase } = require('./evals/fixture-preflight');
const lectureCase = cases.casesFor({ suite: 'smoke' }).find(c => c.id === 'fde-L2-lecture');
ok(inspectCase(lectureCase).status === 'ready', 'FDE 第2节已具备本节讲稿正文素材');
ok(inspectCase(lectureCase, {
  fixture: id => {
    const fixture = cases.courseFixture(id);
    return { ...fixture, materials: fixture.materials.filter(m => m.fileName !== '02-rightmodel.md') };
  },
}).status === 'fixture-blocked', '缺本节正文时在付费前阻断讲稿题');
require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'scripts/verify-judge-failure-evidence.js')], { stdio: 'inherit' });
console.log(`\nverify-eval-graders: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
