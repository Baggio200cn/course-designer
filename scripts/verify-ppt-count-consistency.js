#!/usr/bin/env node
/**
 * verify-ppt-count-consistency.js — 课件标题 / 副标题里的数字与本页要点条数一致（2026-10-01 老师拍板；零 AI）
 *
 * 老师实测：第 1 节「学习目标」副标题「3项核心能力 · 2学时当堂输出可验证POC原型」，keyContent 却是 4 条。
 *   ① 规则（老师给的断言 + 边界）
 *   ② 广纺织真 AI 课件 137 页回归（冻结 fixtures/ppt-count-consistency/gz-samples.json）：只改人工核过的 6 处，其余逐字不动
 *   ③ 生成落库前接入：真 v2:generatePptPlan（管线桩出页）→ 改数字 + 记 countFix；v2:regeneratePptPage 同样过
 *   ④ 批量复核 reviewPptLesson：「第N节 P页 副标题写 3 项，实际 4 条，已自动改为 4 项」+ 残留只报
 *   ⑤ 导出前门禁 checkPptPagesForExport：warn 只报不改、不拦
 *   ⑥ 落库白名单 normalizePptPage 保留 countFix（没改过的页不多出这个键）
 *   ⑦ 单一实现（静态扫描）+ 变异自证
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const cc = require(path.join(ROOT, 'src/shared/ppt-count-consistency.js'));
const fix1 = (page) => cc.fixPagesCountMismatch([page]).pages[0];
const K = (n) => Array.from({ length: n }, (_, i) => `第${i + 1}条要点：具体内容描述`);

function partRules() {
  console.log('\n① 规则');
  let p = fix1({ title: '学习目标', subtitle: '3项核心能力 · 2学时当堂输出可验证POC原型', keyContent: K(4) });
  ok(p.subtitle === '4项核心能力 · 2学时当堂输出可验证POC原型', '「3项核心能力」+ 4 条 → 改成「4项」，「2学时」不动，其它字一字不改');
  ok(Array.isArray(p.countFix) && p.countFix[0].from === 3 && p.countFix[0].to === 4 && p.countFix[0].before === '3项核心能力 · 2学时当堂输出可验证POC原型', '页上记 countFix（from / to / 改前原文）');
  p = fix1({ title: '学习目标', subtitle: '3项核心能力 · 2学时当堂输出可验证POC原型', keyContent: K(3) });
  ok(p.subtitle === '3项核心能力 · 2学时当堂输出可验证POC原型' && !p.countFix, '数字与条数一致 → 原样，不记 countFix');
  p = fix1({ title: '设备状态识别', subtitle: '认识设备', keyContent: ['设备有4种状态需要逐一区分', '待机与运行的切换条件', '故障态的报警信号'] });
  ok(p.subtitle === '认识设备' && p.keyContent[0] === '设备有4种状态需要逐一区分' && !p.countFix, '「4种状态」在要点正文里 → 不动（只处理 title / subtitle）');
  ok(cc.findCountClaims('本节2学时').length === 0 && cc.findCountClaims('45分钟完成').length === 0, '「2学时」「45分钟」不是数要点的量词 → 不碰');
  p = fix1({ title: '三大原则', keyContent: K(3) });
  ok(p.title === '三大原则' && !p.countFix, '中文数字「三大原则」+ 3 条 → 不动');
  p = fix1({ title: '三大原则', keyContent: K(2) });
  ok(p.title === '两大原则', '「三大原则」+ 2 条 → 改「两大原则」（2 写「两」）');
  p = fix1({ title: '相机标定操作步骤', subtitle: '5步完成相机标定', pageType: '操作步骤', layoutType: 'diagram-center', keyContent: K(2), diagram: { diagramType: 'flowchart', steps: [{ title: '一' }, { title: '二' }, { title: '三' }, { title: '四' }] } });
  ok(p.subtitle === '4步完成相机标定', '步骤页按 diagram.steps 计数（4 步），不按 keyContent（2 条）');
  ok(cc.pageItemCount({ pageType: '知识讲解', layoutType: 'image-bleed', keyContent: K(3), diagram: { diagramType: 'cards', cards: [1, 2, 3, 4, 5] } }).count === 3, '非图版式的普通页按 keyContent 计数');
  ok(cc.pageItemCount({ layoutType: 'diagram-center', keyContent: K(2), diagram: { diagramType: 'checklist', items: ['a', 'b', 'c'] } }).count === 3, 'diagram-center 版式按图上节点计数（checklist 数 items）');
  ok(cc.pageItemCount({ keyContent: '1. 回顾重点\n2. 布置作业\n3. 提示下节衔接' }).count === 3, '老格式字符串 keyContent 按行计数');
  const keep = (title, subtitle, n, why) => { const q = fix1({ title, subtitle, keyContent: K(n) }); ok(q.title === title && (q.subtitle || '') === (subtitle || '') && !q.countFix, `拿不准不改：${why}`); };
  keep('第3步 标定', '', 2, '「第3步」是序数');
  keep('一个案例看懂透镜', '', 3, 'N=1（「一个」是冠词）');
  keep('3大模块·12个要点', '', 2, '两个不同的数');
  keep('总结', '3大核心知识点复盘 · 1项作业 + 1个预习任务', 5, '「+」合计式（3+1+1=5 是对的）');
  keep('总结', '4类核心知识梳理，2项课后任务，思政价值引导', 4, '还有别的数量（4类）');
  keep('实训', '60分钟实训 · 2项任务 3阶段分步完成指引', 4, '还有别的数量（3阶段）');
  keep('答疑', '每30分钟集中演示1-2项典型错误修改方法', 4, '区间「1-2项」');
  keep('导入', '25分钟互动导入，3大国货服装广告案例解析', 4, '「3大」后面不是要点类名词（在数案例）');
  keep('概览', '3个以上典型场景', 5, '「以上」是约数');
  p = fix1({ title: '课程考核', subtitle: '4项考核维度 总权重100% 覆盖全学习流程', keyContent: K(3) });
  ok(p.subtitle === '3项考核维度 总权重100% 覆盖全学习流程', '百分比不算「别的数量」→「4项考核维度」+ 3 条照改');
  p = fix1({ title: '十二个要点', keyContent: K(3) });
  ok(p.title === '十二个要点', '中文数字只认 一~十（「十二」不在规则内）');
  p = fix1({ title: '要点', subtitle: '三项核心能力', keyContent: K(12) });
  ok(p.subtitle === '三项核心能力' && !p.countFix, '实际超过十而原文是中文数字 → 不改');

  // 2026-10-10老师裁定C5：真实整洁代码P15曾把3知识点误改为4条混合内容。
  const mixed = { pageNumber: 15, title: '总结与作业', subtitle: '参数收敛、副作用隔离、DRY重构 3项核心要点梳理',
    keyContent: ['串联参数少、无副作用、无重复三规则，压缩函数爆炸半径提升代码可靠性',
      '提交过往Python坏函数的重构前后代码对照，完成整洁度优化',
      '拓展了解纯函数概念，思考其在机器视觉并行检测场景的应用优势',
      '下节预告：注释与格式相关整洁代码规范内容'] };
  const beforeMixed = JSON.stringify(mixed);
  p = fix1(mixed);
  ok(p.subtitle === mixed.subtitle && !p.countFix && JSON.stringify(mixed) === beforeMixed,
    '真实C5：3个知识点与作业/预告混排，不再按4条改写，输入不变');
  ok(cc.checkPagesCountMismatch([mixed]).length === 0,
    '真实C5：复核/导出同尺，不把混合列表4条认定为4个知识点');
  p = fix1({ title: '两项知识要点', keyContent: ['理解事务原子性', '理解隔离性', '课后作业：画事务时序图'] });
  ok(p.title === '两项知识要点' && !p.countFix, '跨课程同类边界：知识与作业混排不自动计为三项');
  p = fix1({ title: '三项任务', keyContent: ['提交课堂练习', '上传课后作业'] });
  ok(p.title === '两项任务' && p.countFix, '正例：明确在数任务时，提交与上传仍是两个同类任务');
  p = fix1({ title: '三项知识要点', keyContent: ['理解事务原子性', '理解隔离性'] });
  ok(p.title === '两项知识要点' && p.countFix, '正例：同类知识要点仍正常修正');
}

function pagesOf(src) { return src.pages.map((p) => ({ ...p })); }
function partGz() {
  console.log('\n② 广纺织真 AI 课件回归（冻结样本）');
  const fx = JSON.parse(read('scripts/e2e/fixtures/ppt-count-consistency/gz-samples.json'));
  let total = 0; let same = 0; const changed = [];
  for (const src of fx.sources) {
    const before = pagesOf(src);
    const r = cc.fixPagesCountMismatch(before);
    r.pages.forEach((q, i) => {
      total += 1;
      const b = src.pages[i];
      if (q.title === b.title && q.subtitle === b.subtitle && JSON.stringify(q.keyContent) === JSON.stringify(b.keyContent)) same += 1;
      else changed.push({ source: src.source, pageNumber: b.pageNumber, field: q.title !== b.title ? 'title' : 'subtitle', after: q.title !== b.title ? q.title : q.subtitle, kcSame: JSON.stringify(q.keyContent) === JSON.stringify(b.keyContent) });
    });
  }
  const exp = fx.expectedFixes;
  ok(total === 137, `样本 ${total} 页（5 节整课实测 + c1 + r2）`);
  ok(changed.length === exp.length && exp.every((e) => changed.some((c) => c.source === e.source && c.pageNumber === e.pageNumber && c.field === e.field && c.after === e.after)), `只改人工核过的 ${exp.length} 处：${changed.map((c) => `${path.basename(c.source)} P${c.pageNumber}「${c.after}」`).join('；')}`);
  ok(same === total - exp.length && changed.every((c) => c.kcSame), `其余 ${same} 页 title / subtitle / keyContent 逐字不变；改动的页 keyContent 也不变`);
}

async function partGenerate() {
  console.log('\n③ 生成落库前接入（真 v2:generatePptPlan / v2:regeneratePptPage）');
  process.env.YUKE_VISUAL_WORLD = '0';
  const pc = require(path.join(ROOT, 'src/main/api/provider-config.js'));
  let regenReply = '{}';
  pc.resolveProviderConfig = async () => ({ provider: 'mock' });
  pc.createAiClientByConfig = () => ({ mock: true, chatJson: async () => regenReply });
  const pipe = require(path.join(ROOT, 'src/main/script/ppt-pipeline-v2.js'));
  let pipePages = [];
  pipe.generatePptPlanV2 = async () => ({ pages: pipePages.map((p) => ({ ...p })), rawPlan: {}, pageCount: pipePages.length, failedCount: 0 });
  const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  const design = { id: 42, type: 'design_doc', stage: 'design', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 1, topic: '光路搭建', theoryHours: 1, practiceHours: 1 }, content: { lessonMeta: { lessonNumber: 1, topic: '光路搭建', theoryHours: 1, practiceHours: 1 } } };
  const notebook = { id: 9, name: '服装产品传播', school: '广州市纺织服装职业学校' };
  const DB = {
    getNotebookById: async () => notebook, getModulesByNotebook: async () => [],
    listArtifacts: async (q = {}) => [design].filter((a) => (!q.type || a.type === q.type) && (!q.stage || a.stage === q.stage)),
    getSessionContext: async () => ({}), updateSessionContext: async () => {}, getLatestArtifact: async () => null,
    getWorkflowState: async () => null, upsertWorkflowState: async () => {}, getArtifactById: async (id) => (Number(id) === 42 ? design : null), updateArtifact: async () => {},
  };
  require(path.join(ROOT, 'src/main/ipc/v2/ppt.handlers.js')).register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db: DB, v2Runtime: {}, normalizePptStagePayload: () => ({ externalReferences: null }) }));
  const quiet = console.log; const quietW = console.warn;
  const plan = async () => { console.log = () => {}; console.warn = () => {}; try { return await HANDLERS.get('v2:generatePptPlan')({}, { notebookId: 9, designId: 42, courseName: '服装产品传播' }); } finally { console.log = quiet; console.warn = quietW; } };
  pipePages = [
    { pageNumber: 1, pageType: '封面', title: '光路搭建', subtitle: '', keyContent: [] },
    { pageNumber: 2, pageType: '学习目标', title: '学习目标', subtitle: '3项核心能力 · 2学时当堂输出可验证POC原型', keyContent: K(4) },
    { pageNumber: 3, pageType: '知识讲解', title: '设备状态', subtitle: '认识设备', keyContent: ['设备有4种状态', '切换条件', '报警信号'] },
  ];
  let r = await plan();
  const pg = r && r.success ? r.data.pages : [];
  ok(r.success && pg[1].subtitle === '4项核心能力 · 2学时当堂输出可验证POC原型' && pg[1].countFix && pg[1].countFix[0].to === 4, '真 v2:generatePptPlan：管线出「3项核心能力」+ 4 条 → 返回（即将落库）的页已改成 4 项并记 countFix');
  ok(pg[0].subtitle === '' && !pg[0].countFix && pg[2].subtitle === '认识设备' && !pg[2].countFix, '其它页原样（无 countFix 键）');
  // 变异自证：规则换成空操作 → 同一场景不再改
  const realFix = cc.fixPagesCountMismatch;
  cc.fixPagesCountMismatch = (pages) => ({ pages, fixes: [] });
  r = await plan();
  cc.fixPagesCountMismatch = realFix;
  ok(r.success && r.data.pages[1].subtitle.startsWith('3项'), '变异自证：把规则换成空操作 → 生成结果不再被改（证明改动确实经 generatePptPlan 这一处）');
  // 单页重生
  regenReply = JSON.stringify({ title: '三大原则', keyContent: K(2) });
  console.log = () => {}; console.warn = () => {};
  let rr;
  try { rr = await HANDLERS.get('v2:regeneratePptPage')({}, { notebookId: 9, page: { id: 'ppt-page-4', pageNumber: 4, title: '原则', keyContent: K(3) }, instruction: '改成原则页' }); } finally { console.log = quiet; console.warn = quietW; }
  ok(rr && rr.success && rr.data.page.title === '两大原则' && rr.data.page.countFix, `真 v2:regeneratePptPage：AI 回「三大原则」+ 2 条 → 改「两大原则」${rr && rr.success ? '' : '（' + (rr && rr.error) + '）'}`);
}

function partReview() {
  console.log('\n④ 批量复核 reviewPptLesson');
  const br = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));
  const fixed = fix1({ pageNumber: 2, title: '学习目标', subtitle: '3项核心能力 · 2学时当堂输出可验证POC原型', keyContent: K(4) });
  let r = br.reviewPptLesson({ metadata: { lessonNumber: 1 }, content: { pptPages: [{ pageNumber: 1, title: '封面', keyContent: [] }, fixed] } }, {});
  const f = r.findings.find((x) => x.code === 'PPT-count-autofixed');
  ok(f && f.level === 'warn' && f.detail === '第1节 P2 副标题写 3 项，实际 4 条，已自动改为 4 项', `已自动改的报 warn，原话：${f && f.detail}`);
  ok(r.status === 'warn' && r.warnCount === 1, '该节状态 warn、warnCount 1');
  r = br.reviewPptLesson({ metadata: { lessonNumber: 3 }, content: { pptPages: [{ pageNumber: 5, title: '三大原则', keyContent: K(2) }] } }, {});
  const g = r.findings.find((x) => x.code === 'PPT-count-mismatch');
  ok(g && g.level === 'warn' && /标题写 3 大，实际 2 条——只报不改/.test(g.detail) && /P5/.test(g.where), `库里仍不一致（如老师手改）→ 只报：${g && g.where} ${g && g.detail}`);
  r = br.reviewPptLesson({ metadata: { lessonNumber: 2 }, content: { pptPages: [{ pageNumber: 1, title: '三大原则', keyContent: K(3) }] } }, {});
  ok(r.status === 'ok' && r.warnCount === 0 && !r.findings.some((x) => /PPT-count/.test(x.code)), '一致的节照旧 ok');
}

function partGate() {
  console.log('\n⑤ 导出前门禁（只报不改）');
  const gate = require(path.join(ROOT, 'scripts/verify-delivery-gate.js'));
  const pages = [{ pageNumber: 1, pageType: '学习目标', title: '学习目标', subtitle: '3项核心能力', keyContent: K(4) }];
  const before = JSON.stringify(pages);
  const issues = gate.checkPptPagesForExport(pages, '第1节 PPT');
  const w = issues.filter((x) => x.code === 'count-mismatch');
  ok(w.length === 1 && w[0].level === 'warn' && /副标题写 3 项，实际 4 条/.test(w[0].detail), 'checkPptPagesForExport 报 warn 级 count-mismatch');
  ok(JSON.stringify(pages) === before, '门禁不改页（只报）');
  const ex = read('src/main/ipc/export.handlers.js');
  ok(/it\.code === 'count-mismatch'/.test(ex) && /\.filter\(\(it\) => it\.level === 'block'\)/.test(ex), 'ppt:exportCourse 把它打进日志，拦截仍只看 block（warn 不挡导出）');
}

function partNormalize() {
  console.log('\n⑥ 落库白名单');
  const s = read('src/main/index.js');
  const a = s.indexOf('function normalizePptPage('); const b = s.indexOf('function normalizePptStagePayload');
  const PPT_FIXED_IMAGE_MODEL = 'x'; // eslint-disable-line no-unused-vars
  // 2026-10-01：被切出的 normalizePptPage 末尾调 applyDiagramNeedImage（老师拍板 D，判定唯一入口在 diagram-renderer）——eval 上下文里同名提供真函数
  const { applyDiagramNeedImage } = require(path.join(ROOT, 'src/main/services/diagram-renderer.service.js')); // eslint-disable-line no-unused-vars
  // eslint-disable-next-line no-eval
  const normalizePptPage = eval(`(${s.slice(a, b).trim()})`);
  const withFix = normalizePptPage({ id: 'p', title: 't', countFix: [{ field: 'subtitle', from: 3, to: 4, counter: '项' }] }, 0);
  const without = normalizePptPage({ id: 'p', title: 't' }, 0);
  ok(Array.isArray(withFix.countFix) && withFix.countFix[0].to === 4, 'normalizePptPage 保留 countFix（复核才读得到）');
  ok(!Object.prototype.hasOwnProperty.call(without, 'countFix'), '没改过的页不多出 countFix 键（旧页形状不变）');
}

function partSingle() {
  console.log('\n⑦ 单一实现 + 接线');
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(js|jsx|mjs)$/.test(e.name) ? [path.join(d, e.name)] : []));
  const files = [...walk('src'), 'scripts/verify-delivery-gate.js'].filter((f) => !/ppt-count-consistency\.js$/.test(f));
  const dup = files.filter((f) => /\(项\|个\|条\|大\|种\|点\|步\)|项\|个\|条\|大\|种/.test(read(f)));
  ok(dup.length === 0, `「项|个|条|大|种|点|步」量词正则只在 src/shared/ppt-count-consistency.js 一处${dup.length ? '：' + dup.join('、') : ''}`);
  const h = read('src/main/ipc/v2/ppt.handlers.js');
  const g = h.slice(h.indexOf("ipcMain.handle('v2:generatePptPlan'"), h.indexOf("ipcMain.handle('v2:pptCoverageFix'"));
  const iFix = g.indexOf('fixPagesCountMismatch(pages)');
  ok(iFix > g.lastIndexOf('pages = r.pages;') && iFix < g.indexOf('lessonContext: (targetDesign || targetLesson)'), 'generatePptPlan：在 V1 / V2 两支都出页之后、返回之前改（单节 / 批量 / 目标直达都经这里）');
  const bs = read('src/main/ipc/v2/batch-step.handlers.js'); const ap = read('src/main/ipc/v2/autopath.handlers.js');
  ok(/invokeHandlerWithEvent\('v2:generatePptPlan'/.test(bs) && /invokeHandler\('v2:generatePptPlan'/.test(ap), '批量（v2:pptLessonBatchStep）与目标直达（autopath）确实走 v2:generatePptPlan');
  ok(/describeAutoFixes\(/.test(read('src/main/services/batch-review.service.js')) && /checkPagesCountMismatch\(/.test(read('scripts/verify-delivery-gate.js')), '复核与门禁调同一份实现');
}

(async () => {
  console.log('═══ verify-ppt-count-consistency · 标题数字与要点条数一致 ═══');
  partRules();
  partGz();
  await partGenerate();
  partReview();
  partGate();
  partNormalize();
  partSingle();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
