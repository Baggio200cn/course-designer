#!/usr/bin/env node
'use strict';
/**
 * verify-ppt-layout-pack.js — 步骤页版式迁进学校规范包门禁（2026-10-01 老师拍板）
 *
 * 缺陷：ppt-pipeline-v2.defaultLayoutTypeFor 注释写「广纺织标准（2026-06-10）」却对所有学校生效（操作步骤 / 路线图 → diagram-center，
 *   验收标准 → table）；ppt-page-detail-flexible.md 也写「操作步骤 → diagram-center，必须用 diagram，imagePrompt 留空」——
 *   FDE 课（中国移动人工智能研究室）「访谈演示」「验证演示」两页因此没配图。
 * 拍板：规范包 ppt.layoutByPageType；广纺织 = 现状（逐字不变）；generic-flexible / cmri-fde = 老师选 B：操作步骤 → image-bleed（全幅配图 +
 *   步骤叠字）、needImage=true；路线图保持 diagram-center；验收标准所有学校 table。判定只经 teaching-mode 门面。
 *   ① 包数据 ② 门面（内置判定 / 课程快照 / 老快照缺字段）③ 广纺织逐字不变（fixtures/ppt-layout-pack/gz-layout-golden.json = 改动前 HEAD 冻结）
 *   ④ FDE：操作步骤 → image-bleed + needImage、验收标准 table、路线图 diagram-center；兜底页同规则 ⑤ AI 给了合法 layoutType 不覆盖
 *   ⑥ prompt：flexible 副本操作步骤改全幅配图，广纺织原件一字不动 ⑦ 静态：ppt-pipeline 不再有页型 → 版式硬编码；handler 按课程取包
 *   ⑧ 变异自测：把包数据改坏 / 把硬编码写回去，断言必须挂。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const quiet = async (fn) => { const l = console.log; const w = console.warn; console.log = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.log = l; console.warn = w; } };

const GZ = { school: '广州市纺织服装职业学校', name: '服装产品传播' };
const FDE = { school: '中国移动人工智能研究室', name: '中国移动 AI 研究室 FDE 培训课' };
const GOLD = JSON.parse(read('scripts/e2e/fixtures/ppt-layout-pack/gz-layout-golden.json'));
// 2026-11-02 user-approved removal of preset appearance; retain diagram/photo semantics.
for (const pt of Object.keys(GOLD.defaults)) if (!['路线图', '操作步骤', '验收标准'].includes(pt)) GOLD.defaults[pt] = 'bullet-list';
GOLD.details['知识讲解'] = { ...GOLD.details['知识讲解'], layoutType: 'bullet-list', themeMode: 'light' };
const THEME = require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
const AI_DETAIL = { subtitle: '副标题', keyContent: ['1. 第一步：打开工位终端并登录实训平台账号', '2. 第二步：按任务单逐项核对设备参数与记录表', '3. 第三步：完成操作后拍照上传并提交检查表', '4. 第四步：与同组互查并修正发现的问题'], speakerNotes: '讲解', imagePrompt: '实训台上整齐摆放的工具与材料，柔和自然光', imageCaption: '实训台' };

async function detailOf(pipe, pageType, { fivePhase, layoutByPageType, extra = {} }) {
  const aiClient = { chatJson: async () => JSON.stringify({ ...AI_DETAIL, ...extra }) };
  const d = await quiet(() => pipe.generateOnePageDetail({ aiClient, page: { pageType, title: pageType + '页', sourceDesignSection: 'phases.启-导入新课' }, sectionExcerpt: '素材', courseName: '服装产品传播', totalHours: 2, courseTheme: THEME, fivePhase, layoutByPageType }));
  return { layoutType: d.layoutType, needImage: d.needImage, themeMode: d.themeMode, imagePrompt: d.imagePrompt, diagram: d.diagram };
}

/** 广纺织逐字不变（变异自测复用）：返回失败说明列表 */
async function gzDiffs(pipe, tm) {
  const bad = [];
  const map = tm.pptLayoutByPageType(GZ);
  for (const [pt, want] of Object.entries(GOLD.defaults)) {
    if (pipe.defaultLayoutTypeFor(pt, 4, map) !== want) bad.push(`${pt || '(空)'}：按包 ${pipe.defaultLayoutTypeFor(pt, 4, map)} ≠ 金样 ${want}`);
    if (pipe.defaultLayoutTypeFor(pt, 4) !== want) bad.push(`${pt || '(空)'}：不传包 ${pipe.defaultLayoutTypeFor(pt, 4)} ≠ 金样 ${want}`);
  }
  for (const [pt, want] of Object.entries(GOLD.details)) {
    const got = await detailOf(pipe, pt, { fivePhase: true, layoutByPageType: map });
    if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`单页详情 ${pt}：${JSON.stringify(got)} ≠ 金样`);
    const got2 = await detailOf(pipe, pt, { fivePhase: true, layoutByPageType: null });
    if (JSON.stringify(got2) !== JSON.stringify(want)) bad.push(`单页详情 ${pt}（不传包，按设计标记）≠ 金样`);
  }
  return bad;
}
async function fdeFacts(pipe, tm, ctx = FDE) {
  const map = tm.pptLayoutByPageType(ctx);
  return {
    step: await detailOf(pipe, '操作步骤', { fivePhase: false, layoutByPageType: map }),
    check: await detailOf(pipe, '验收标准', { fivePhase: false, layoutByPageType: map }),
    road: await detailOf(pipe, '路线图', { fivePhase: false, layoutByPageType: map }),
  };
}
const fdeOk = (f) => f.step.layoutType === 'image-bleed' && f.step.needImage === true && /实训台/.test(f.step.imagePrompt) && f.check.layoutType === 'table' && f.road.layoutType === 'diagram-center';

(async () => {
  console.log('\n═══ verify-ppt-layout-pack · 步骤页版式按学校规范包 ═══\n');
  const pipe = require(path.join(ROOT, 'src/main/script/ppt-pipeline-v2.js'));
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  const np = require(path.join(ROOT, 'src/shared/norm-pack.js'));

  console.log('① 包数据');
  const pk = (id) => JSON.parse(read(`src/main/norm-packs/${id}.json`)).ppt.layoutByPageType;
  ok(JSON.stringify(pk('gztextile')) === JSON.stringify({ 验收标准: 'table', 路线图: 'diagram-center', 操作步骤: 'diagram-center' }), '广纺织包 = 原「广纺织标准」：验收标准 table / 路线图·操作步骤 diagram-center');
  ok(['generic-flexible', 'cmri-fde'].every((id) => JSON.stringify(pk(id)) === JSON.stringify({ 验收标准: 'table', 路线图: 'diagram-center', 操作步骤: 'image-bleed' })), '通用包 / cmri-fde 包 = 老师选 B：操作步骤 image-bleed；路线图 diagram-center、验收标准 table 不变');
  ok(Object.values(pk('gztextile')).concat(Object.values(pk('cmri-fde'))).every((v) => pipe.VALID_LAYOUT_TYPES.has(v)), '包里的版式都在 VALID_LAYOUT_TYPES 内');

  console.log('\n② 门面（只经 teaching-mode）');
  ok(tm.pptLayoutByPageType(GZ).操作步骤 === 'diagram-center' && tm.pptLayoutByPageType({ school: '广州纺校', name: '品牌视觉营销' }).操作步骤 === 'diagram-center' && tm.pptLayoutByPageType({ school: '', name: '服装陈列与展示设计' }).操作步骤 === 'diagram-center', '广纺织三种形态（全名 / 别名「广州纺校」/ 空学校靠课程画像）→ diagram-center');
  ok(tm.pptLayoutByPageType(FDE).操作步骤 === 'image-bleed' && tm.pptLayoutByPageType({ school: '某职校', name: '直播营销' }).操作步骤 === 'image-bleed', '非广纺织（FDE / 某职校·直播营销）→ image-bleed');
  const oldCmriSnap = { id: 'cmri-fde', version: 1, teachingMode: 'flexible', ppt: { defaultStyleMode: 'reference', exportTheme: null } };
  ok(tm.pptLayoutByPageType({ ...GZ, normPack: oldCmriSnap }).操作步骤 === 'image-bleed', '广纺织学校 + 显式选了 cmri-fde 包（老快照没有 layoutByPageType 字段）→ 按包走 image-bleed（缺字段从同模式底包补）');
  ok(tm.pptLayoutByPageType({ school: '', normPack: { id: 'new-school', teachingMode: 'five_phase', ppt: { defaultStyleMode: 'gnfz' } } }).操作步骤 === 'diagram-center', '库里新学校的五段包（没写版式）→ 从五段底包补 = diagram-center');
  ok(tm.pptLayoutByPageType(true).操作步骤 === 'diagram-center' && tm.pptLayoutByPageType(false).操作步骤 === 'image-bleed', '只拿到设计标记的调用方：五段 → 广纺织包、非五段 → 通用包');
  ok(Object.isFrozen(tm.pptLayoutByPageType(GZ)), '返回的映射是冻结的（消费方改不动包）');

  console.log('\n③ 学校内容结构不变；外观改用老师确认主题');
  const gzBad = await gzDiffs(pipe, tm);
  ok(gzBad.length === 0, `广纺织 ${Object.keys(GOLD.defaults).length} 个页型默认版式 + 4 类单页详情兜底（layoutType / needImage / themeMode / imagePrompt / diagram）与保留内容结构、删除默认外观后的预期相同（按包、不传包两种调用）${gzBad.length ? ' ← ' + gzBad.slice(0, 3).join('；') : ''}`);

  console.log('\n④ FDE（老师选 B）');
  const f = await fdeFacts(pipe, tm);
  ok(f.step.layoutType === 'image-bleed' && f.step.needImage === true && /实训台/.test(f.step.imagePrompt) && f.step.themeMode === 'light', `FDE 操作步骤页 → image-bleed、needImage=true、带配图提示词（${JSON.stringify(f.step)}）`);
  ok(f.check.layoutType === 'table' && f.road.layoutType === 'diagram-center', 'FDE 验收标准 → table、路线图 → diagram-center（不变）');
  {
    // 整节管线：AI 详情失败走兜底页——兜底页同样按包
    const FLEX = { lessonMeta: { lessonNumber: 1, topic: '访谈与验证', theoryHours: 1, practiceHours: 1 }, teachingObjectives: { knowledge: ['需求访谈'] }, keyPoints: ['访谈'],
      inClass: { phaseMode: 'flexible', phases: [{ phase: '访谈演示', duration: '40 分钟', teacherActions: 'T1' }, { phase: '验证演示', duration: '40 分钟', teacherActions: 'T2' }] } };
    const run = async (layoutMap, failDetail) => quiet(() => pipe.generatePptPlanV2({ designContent: FLEX, lessonMeta: FLEX.lessonMeta, courseName: FDE.name, totalHours: 2, courseTheme: THEME, concurrency: 1, pptLayoutByPageType: layoutMap,
      aiClient: { chatJson: async (o) => {
        if (/大纲生成器/.test(o.systemPrompt.slice(0, 60))) return JSON.stringify({ pages: [{ pageType: '封面', title: '封面', sourceDesignSection: 'lessonMeta' }, { pageType: '操作步骤', title: '访谈演示', sourceDesignSection: 'phases.环节1' }, { pageType: '操作步骤', title: '验证演示', sourceDesignSection: 'phases.环节2' }, { pageType: '验收标准', title: '验收', sourceDesignSection: 'assessment' }] });
        if (/ppt-visual-storyboard/.test(o.systemPrompt)) return JSON.stringify({ board: o.userPrompt.match(/本次仅输出页号：([^\n]+)/)[1].split('、').map(page => ({page:Number(page),visual:'实训台操作教学示意'})) });
        if (failDetail) throw new Error('mock：详情失败');
        return JSON.stringify(AI_DETAIL);
      } } }));
    const r1 = await run(tm.pptLayoutByPageType(FDE), false);
    const steps = (r1.pages || []).filter((p) => p.pageType === '操作步骤');
    ok(steps.length === 2 && steps.every((p) => p.layoutType === 'image-bleed' && p.needImage === true && p.imagePrompt), `整节管线（FDE 包）：「访谈演示」「验证演示」两页 → image-bleed + needImage + 配图提示词（${steps.map((p) => `${p.title}:${p.layoutType}`).join('、')}）`);
    ok((r1.pages || []).find((p) => p.pageType === '验收标准').layoutType === 'table', '整节管线（FDE 包）：验收标准页仍是 table');
    const r2 = await run(tm.pptLayoutByPageType(FDE), true);
    const fb = (r2.pages || []).filter((p) => p.pageType === '操作步骤');
    ok(fb.length === 2 && fb.every((p) => p._generateError && p.layoutType === 'image-bleed' && p.needImage === true), '详情失败走兜底页：兜底页同样按包（image-bleed + needImage）');
    const r3 = await run(null, false);
    ok((r3.pages || []).filter((p) => p.pageType === '操作步骤').every((p) => p.layoutType === 'image-bleed'), '不传包的直接调用：非五段设计按通用包（image-bleed）');
  }

  console.log('\n⑤ AI 给了合法 layoutType 不覆盖');
  {
    const map = tm.pptLayoutByPageType(FDE);
    const a = await detailOf(pipe, '操作步骤', { fivePhase: false, layoutByPageType: map, extra: { layoutType: 'two-column' } });
    const b = await detailOf(pipe, '操作步骤', { fivePhase: false, layoutByPageType: map, extra: { layoutType: 'nonsense' } });
    ok(a.layoutType === 'two-column' && b.layoutType === 'image-bleed', '包只在 AI 没给 / 给了非法 layoutType 时兜底：AI 选 two-column 照用；给 nonsense → 按包 image-bleed');
  }

  console.log('\n⑥ prompt：保留流程图与现场配图的专业区分');
  {
    const fx = read('prompts/ppt-page-detail-flexible.md'); const gz = read('prompts/ppt-page-detail.md');
    ok(/\*\*操作步骤页例外\*\*：layoutType=`image-bleed`、needImage=true/.test(fx) && /pageType ∈ \{路线图, 验收标准\} 的页，\*\*必须用 diagram/.test(fx) && !/只给学习目标 \/ 验收标准 \/ 操作步骤 \/ 密集数据/.test(fx), 'ppt-page-detail-flexible.md：版式表操作步骤 → image-bleed，铁律去掉操作步骤并写明例外');
    ok(/pageType ∈ \{路线图, 操作步骤, 验收标准\} 的页，\*\*必须用 diagram，imagePrompt 必须留空\*\*/.test(gz), 'ppt-page-detail.md（广纺织原件）仍是 操作步骤 → diagram-center + 原铁律（金样 norm-golden 逐字比对广纺织请求全文）');
    ok(!/操作步骤[^\n]{0,20}(diagram-center|流程图)/.test(read('prompts/ppt-outline-flexible.md')), 'ppt-outline-flexible.md 没有「操作步骤用流程图」措辞（无需改）');
  }

  console.log('\n⑦ 静态：不绕过规范包');
  {
    const pp = read('src/main/script/ppt-pipeline-v2.js');
    const fn = (pp.match(/function defaultLayoutTypeFor\([\s\S]*?\n\}/) || [''])[0];
    ok(fn && !/'(?:操作步骤|路线图|验收标准)'/.test(fn) && !/(?:diagram-center|'table')/.test(fn) && /pptLayoutByPageType\(true\)/.test(fn), 'defaultLayoutTypeFor 里不再有 操作步骤 / 路线图 / 验收标准 → 版式的硬编码（广纺织值只在包数据里）');
    ok(!/pt === '(?:操作步骤|路线图|验收标准)'[^\n]*return '(?:diagram-center|table|image-bleed)'/.test(pp) && !/pageType === '(?:操作步骤|路线图|验收标准)'[^\n]*(?:diagram-center|'table')/.test(pp), 'ppt-pipeline-v2 全文没有绕过规范包的 页型 → 版式 分支');
    ok((pp.match(/layoutByPageType: _layoutMap,/g) || []).length === 2 && /defaultLayoutTypeFor\(page\.pageType, 0, _layoutMap\)/.test(pp) && /const _layoutMap = layoutByPageTypeParam \|\| pptLayoutByPageType\(!_flexDesign\);/.test(pp), '管线：首轮 + 空心重试两处单页详情、兜底页都用同一份映射');
    ok(!/require\(['"][^'"]*norm-pack['"]\)/.test(pp) && /require\('\.\.\/\.\.\/shared\/teaching-mode'\)/.test(pp), '管线只经 teaching-mode 门面，不直接 require norm-pack（铁律 6）');
    const ph = read('src/main/ipc/v2/ppt.handlers.js');
    ok(/pptLayoutByPageType: pptLayoutByPageType\(notebook \|\| \{\}\),/.test(ph), 'v2:generatePptPlan（单节 / 批量 / 目标直达都经这里）按本课程取包：课程快照优先 → 内置判定');
  }

  console.log('\n⑧ 变异自测（内存里改包数据，不碰磁盘文件）');
  {
    const Module = require('module');
    const packPath = (id) => require.resolve(path.join(ROOT, `src/main/norm-packs/${id}.json`));
    const fresh = (overrides = {}) => {
      for (const k of Object.keys(require.cache)) if (/norm-pack|teaching-mode|norm-packs|ppt-pipeline-v2/.test(k)) delete require.cache[k];
      for (const [id, obj] of Object.entries(overrides)) { const m = new Module(packPath(id), module); m.filename = packPath(id); m.loaded = true; m.exports = obj; require.cache[packPath(id)] = m; }
      return { p: require(path.join(ROOT, 'src/main/script/ppt-pipeline-v2.js')), t: require(path.join(ROOT, 'src/shared/teaching-mode.js')) };
    };
    const pack = (id) => JSON.parse(read(`src/main/norm-packs/${id}.json`));
    const gzStep = pack('gztextile'); gzStep.ppt.layoutByPageType.操作步骤 = 'image-bleed';
    const gzNone = pack('gztextile'); delete gzNone.ppt.layoutByPageType;
    const genBack = pack('generic-flexible'); genBack.ppt.layoutByPageType.操作步骤 = 'diagram-center';
    let m = fresh({ gztextile: gzStep }); ok((await gzDiffs(m.p, m.t)).length > 0, '变异「广纺织包操作步骤改成 image-bleed」→ 广纺织逐字比对挂了');
    m = fresh({ gztextile: gzNone }); ok((await gzDiffs(m.p, m.t)).length > 0, '变异「广纺织包删掉 layoutByPageType」→ 广纺织逐字比对挂了');
    m = fresh({ 'generic-flexible': genBack }); ok(!fdeOk(await fdeFacts(m.p, m.t)), '变异「通用包操作步骤改回 diagram-center」→ FDE 断言挂了');
    m = fresh(); ok((await gzDiffs(m.p, m.t)).length === 0 && fdeOk(await fdeFacts(m.p, m.t)), '对照：不改包重新加载 → 全部通过');
  }

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
