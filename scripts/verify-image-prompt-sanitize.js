#!/usr/bin/env node
'use strict';
/**
 * verify-image-prompt-sanitize.js — 出图前提示词消毒 + 锚点保存校验门禁（2026-10-01 老师线上缺陷 · 老师拍板）
 *
 * 缺陷：课件封面配图画出了中文「驭课」（对话气泡里）和巨大的英文「cwc workshops」。
 *   ① 老师这条原提示词走生产拼装（buildPptLockedPrompt → enforceNoTextInImage）：品牌 / 英文 / 「字样」/ 否定句全删，画面词保留，末尾仍是零文字硬约束；
 *   ② 规则逐条：引号 / 书名号、否定句（「分别」不误伤）、英文串（白名单 3D / VR / AR 保留）、课程名、学校名、要求画字、风格里的文字排版、删空兜底；
 *   ③ 锚点：「驭课方块吉祥物」「cwc 工作台」「"标题"卡片」被拒且原因可读，「深蓝方块小机器人」「3D节点网络」通过；
 *      保存通道：新条目被拒不落库、存量不合格条目保留并标黄（不静默删除）、checkOnly 只查不写；
 *   ④ 广纺织回归：153 条真实 / 金样配图提示词（fixtures/image-prompt-sanitize/gz-samples.json，改动前 HEAD df4ec98 冻结整段出图 prompt）——
 *      不含引号 / 英文串 / 否定句 / 课程名的主体逐字不变；主题按2026-11-02老师批准改为参考主题；有删的逐条与预期清单相等；风格指令真样本不变；
 *   ⑤ 单一实现 + 接线（runtime 两处拼装都带课程信息）；
 *   ⑥ 变异自测：把消毒规则逐条改坏，上面的断言必须挂。
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SAN_PATH = path.join(ROOT, 'src/shared/image-prompt-sanitize.js');

const TEACHER_PROMPT = '米白点阵画布中央，驭课方块吉祥物站在悬浮提示词卡片前举手讲解，身后是发光虚线连接的3D节点网络与代码文件图标，图片背景上不要出现"驭课"的中文文本字样，请用cwc workshops英文字样替代';
const FDE = { courseName: '中国移动 AI 研究室 FDE 培训课', school: '中国移动人工智能研究室' };

/** ① 老师原提示词：返回 [条件, 说明] 列表（变异自测复用） */
function teacherChecks(san) {
  const r = san.sanitizeImageSubject(TEACHER_PROMPT, FDE);
  const t = r.text;
  return [
    [!/驭课/.test(t), `消毒后不含「驭课」（实际：${t}）`],
    [!/cwc/i.test(t) && !/workshops/i.test(t), '消毒后不含「cwc」「workshops」'],
    [!/字样/.test(t) && !/不要出现/.test(t), '消毒后不含「字样」「不要出现」'],
    [/米白点阵画布/.test(t) && /3D节点网络/.test(t) && /发光虚线/.test(t) && /代码文件图标/.test(t), '画面词保留：米白点阵画布 / 发光虚线 / 3D节点网络 / 代码文件图标'],
  ];
}
/** ② 规则逐条 */
function ruleChecks(san) {
  const S = (t, ctx = {}) => san.sanitizeImageSubject(t, ctx).text;
  const out = [];
  out.push([S('实训台上摆着写有“欢迎光临”的立牌，暖光') === '实训台上摆着，暖光' || !/欢迎光临/.test(S('实训台上摆着写有“欢迎光临”的立牌，暖光')), '要求画字：「写有“欢迎光临”的立牌」整句删']);
  out.push([S('一张「学习目标」卡片悬浮在工作台上方，柔光') === '一张卡片悬浮在工作台上方，柔光', `引号：「学习目标」片段删掉、其余保留（实际：${S('一张「学习目标」卡片悬浮在工作台上方，柔光')}）`]);
  out.push([S('桌上放着《服装产品传播》教材与布料小样') === '桌上放着教材与布料小样', `书名号：《…》连内容删（本仓库里它只包书名 / 教材名）（实际：${S('桌上放着《服装产品传播》教材与布料小样')}）`]);
  out.push([S('机房全景，屏幕上不要有任何文字，冷光') === '机房全景，冷光', `否定句：整句删（实际：${S('机房全景，屏幕上不要有任何文字，冷光')}）`]);
  out.push([S('左右两侧分别播放正反案例的手机，暖光') === '左右两侧分别播放正反案例的手机，暖光' && S('左右两侧分别有一台显示器，暖光') === '左右两侧分别有一台显示器，暖光' && S('区别显示两类面料的纹理') === '区别显示两类面料的纹理', '否定句不误伤：「分别 / 区别」里的「别」不算否定（广纺织真样本「分别播放」）']);
  out.push([S('工位上的显示器打开 Visual Studio Code 编辑器，冷光') === '工位上的显示器打开编辑器，冷光', `英文串：「Visual Studio Code」删（实际：${S('工位上的显示器打开 Visual Studio Code 编辑器，冷光')}）`]);
  out.push([S('3D Studio Max建模界面特写，暖光') === '3D建模界面特写，暖光', `白名单：英文串里的 3D 保留（实际：${S('3D Studio Max建模界面特写，暖光')}）`]);
  out.push([S('戴着VR AR头显的学员在实训室') === '戴着VR AR头显的学员在实训室' && S('XMind软件界面特写') === 'XMind软件界面特写' && S('白色T台尽头的聚光灯') === '白色T台尽头的聚光灯', '白名单 VR / AR 保留；单个拉丁词（XMind / T台）不在提示词消毒范围（只删 ≥2 个连续词）']);
  out.push([S('电厂化学岗位认知课程封面，化验室全景', { courseName: '电厂化学岗位认知' }) === '课程封面，化验室全景', `课程名（课程信息 notebook.name）删（实际：${S('电厂化学岗位认知课程封面，化验室全景', { courseName: '电厂化学岗位认知' })}）`]);
  out.push([S('真点测试校实训楼外景，晴天', { school: '真点测试校' }) === '实训楼外景，晴天', '学校名（课程信息 notebook.school）删']);
  out.push([S('Yuke 吉祥物在讲台旁，暖光') === '吉祥物在讲台旁，暖光' && S('驭课机器人', {}) !== '驭课机器人', '产品名「驭课 / Yuke」删（不区分大小写）']);
  const e = san.sanitizeImageSubject('不要出现文字，禁止logo，"驭课"', {});
  out.push([e.emptied && e.text === san.FALLBACK_SUBJECT && san.FALLBACK_SUBJECT === '页面主题相关的教学场景插画', '主体删空：回落「页面主题相关的教学场景插画」，不报错']);
  const st = san.sanitizeImageStyle('粗衬线大标题海报风，暖黄低饱和胶片质感，无任何文字，大字报排版，“NEW”字样点缀，柔和自然光', {});
  out.push([st.text === '暖黄低饱和胶片质感，无任何文字，柔和自然光', `风格指令：「粗衬线大标题 / 大字报排版 / NEW 字样」删，「无任何文字」与画面质感保留（实际：${st.text}）`]);
  out.push([san.sanitizeImageStyle('粗体无衬线大字标题', {}).text === '', '风格指令全是文字排版 → 删成空（调用方遵循已确认参考主题）']);
  return out;
}
/** ③ 锚点 */
function anchorChecks(san) {
  const ctx = { courseName: '中国移动 AI 研究室 FDE 培训课', school: '中国移动人工智能研究室' };
  const r1 = san.anchorTermIssue('驭课方块吉祥物', ctx); const r2 = san.anchorTermIssue('cwc 工作台', ctx); const r3 = san.anchorTermIssue('"标题"卡片', ctx);
  const HINT = '锚点只写画面里的东西，名字/文字不要写进去';
  return [
    [r1.includes(HINT) && /驭课/.test(r1), `「驭课方块吉祥物」被拒：${r1}`],
    [r2.includes(HINT) && /cwc/.test(r2), `「cwc 工作台」被拒：${r2}`],
    [r3.includes(HINT) && /引号/.test(r3), `「"标题"卡片」被拒：${r3}`],
    [san.anchorTermIssue('深蓝方块小机器人', ctx) === '' && san.anchorTermIssue('3D节点网络', ctx) === '' && san.anchorTermIssue('AI 助手屏幕', ctx) === '', '「深蓝方块小机器人」「3D节点网络」「AI 助手屏幕」通过'],
    [/中国移动人工智能研究室/.test(san.anchorTermIssue('中国移动人工智能研究室展厅', ctx)) && san.anchorTermIssue('服装产品传播实训室', { courseName: '服装产品传播' }) !== '', '含学校名 / 课程名（取自课程信息）的锚点被拒'],
  ];
}
/** ④ 广纺织样本 */
const GZ = JSON.parse(read('scripts/e2e/fixtures/image-prompt-sanitize/gz-samples.json'));
// 广纺织 153 条里会被删的地方（逐条人工核过，见 DECISIONS 2026-10-01）：只有这些
const EXPECTED_GZ_REMOVED = {
  '品牌 / 课程 / 学校名': new Set(['服装产品传播', '品牌视觉营销', '服装陈列与展示设计']),
  '引号 / 书名号片段': new Set(['「我的时尚圈」']),
  '英文单词串': new Set(['Adobe AE']),
};
function gzChecks(san, vsh) {
  let unchanged = 0; let changed = 0; const bad = []; let lockedSame = 0; let lockedBad = [];
  const themeTools = require('../src/shared/reference-theme');
  const theme = themeTools.resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
  const T = themeTools.templateFromTheme({ ...theme, background: '#121110', accentColor: '#B87939', imageStyle: '黑金色细腻纸张质感' });
  for (const [i, s] of GZ.samples.entries()) {
    const r = san.sanitizeImageSubject(s.imagePrompt, { courseName: s.courseName, school: s.school });
    if (!r.changed) {
      unchanged += 1;
      if (r.text !== s.imagePrompt) bad.push(`#${i} 未命中规则却不等`);
    } else {
      changed += 1;
      for (const x of r.removed) if (!(EXPECTED_GZ_REMOVED[x.rule] && EXPECTED_GZ_REMOVED[x.rule].has(x.text))) bad.push(`#${i} 意外删除 ${x.rule}：${x.text}`);
    }
    // 冻结主体及安全约束保持；主题改为老师确认参考，冻结文件不修改。
    for (const tk of GZ.templates) {
      const style = tk === 'pro_minimalist' ? GZ.styleDirectives[0].directive : '';
      const now = vsh.buildPptLockedPrompt({ courseName: s.courseName, page: { pageType: s.pageType || '内容页' }, template: T, aspect: '16:9', quality: 'low', customRequirements: s.imagePrompt, globalImageStyle: style, textContext: { school: s.school } });
      const before = s.lockedBefore[tk];
      const want = r.changed ? before.split(s.imagePrompt.trim().slice(0, 600)).join(r.text.slice(0, 600)) : before;
      const oldLines = want.split('\n');
      const required = oldLines.filter(line => /^(【场景描述|场景：|专业领域|横版全幅|【人物构图|【零文字|- 画面内禁止|- 高清)/.test(line));
      const styleOk = style ? now.includes(`视觉风格（老师指定借鉴参考图）：${style}。`) : now.includes('视觉风格：黑金色细腻纸张质感。') && now.includes('课程色彩：背景 #121110，强调色 #B87939。');
      if (required.every(line => now.includes(line)) && styleOk && !/色彩方向：|天蓝色为强调色|时尚玫红色为强调色/.test(now) && now.includes('禁止虚构专业细节')) lockedSame += 1; else lockedBad.push(`#${i}/${tk}`);
    }
  }
  const styleSame = GZ.styleDirectives.every((d) => !san.sanitizeImageStyle(d.directive, d).changed);
  return [
    [GZ.samples.length === 153 && unchanged === 124 && changed === 29 && bad.length === 0, `广纺织 153 条配图提示词：124 条逐字不变，29 条只删了预期清单里的东西（课程名 27 处〔其中 24 条是批量补提示词模板的「课程名·」前缀〕/「我的时尚圈」引号 1 /「Adobe AE」1）${bad.length ? ' ← ' + bad.slice(0, 3).join('；') : ''}`],
    [lockedSame === GZ.samples.length * GZ.templates.length, `参考主题两种风格路径 × 153 条：冻结主体/安全约束不变，参考风格生效，无旧蓝色及玫红模板${lockedBad.length ? ' ← 不等：' + lockedBad.slice(0, 5).join('、') : ''}`],
    [styleSame, '广纺织配图风格参考真解读（低饱和莫兰迪暖调…）消毒后逐字不变'],
  ];
}

/** 变异自测：把源码改坏后加载一份沙盒模块 */
function loadMutant(replacements) {
  let src = fs.readFileSync(SAN_PATH, 'utf8');
  for (const [a, b] of replacements) { if (!src.includes(a)) throw new Error('变异锚点不存在：' + a.slice(0, 60)); src = src.split(a).join(b); }
  const m = new Module(SAN_PATH + '.mutant', module);
  m.filename = SAN_PATH; m.paths = Module._nodeModulePaths(path.dirname(SAN_PATH));
  m._compile(src, SAN_PATH);
  return m.exports;
}
const allPass = (list) => list.every(([c]) => c);

(async () => {
  console.log('\n═══ verify-image-prompt-sanitize · 出图前消毒 + 锚点校验 ═══\n');
  const san = require(SAN_PATH);
  const vsh = require(path.join(ROOT, 'src/shared/v2-stage-helpers.js'));
  const ig = require(path.join(ROOT, 'src/main/services/image-generator.service.js'));

  // ① 老师原提示词
  console.log('① 老师原提示词（FDE 课封面）');
  for (const [c, m] of teacherChecks(san)) ok(c, m);
  const _log = console.log; let logged = ''; console.log = (...a) => { logged += a.join(' ') + '\n'; };
  const locked = vsh.buildPptLockedPrompt({ courseName: FDE.courseName, page: { pageType: '封面', pageNumber: 1 }, template: vsh.PPT_TEMPLATE_PRESETS.pro_minimalist, aspect: '16:9', quality: 'low', customRequirements: TEACHER_PROMPT, globalImageStyle: '', textContext: { school: FDE.school } });
  console.log = _log;
  const final = ig.enforceNoTextInImage(`${locked}\n【候选A】构图变体：左侧主体 + 右侧留白。`);
  ok(!/驭课/.test(final) && !/cwc/i.test(final) && !/workshops/i.test(final) && !/字样/.test(final) && !/不要出现/.test(final), '生产拼装后的整段出图 prompt（buildPptLockedPrompt → enforceNoTextInImage）不含 驭课 / cwc / workshops / 字样 / 不要出现');
  ok(/米白点阵画布/.test(final) && /3D节点网络/.test(final) && final.endsWith(ig.NO_TEXT_DIRECTIVE), '整段 prompt 仍含画面词，且末尾是 NO_TEXT_DIRECTIVE（零文字硬约束）');
  ok(/\[image-prompt-sanitize\] P1 消毒：.*驭课.*否定句.*要求画字/.test(logged), '消毒前后差异写进日志（不进图）：删了什么、按哪条规则');

  console.log('\n② 规则逐条');
  for (const [c, m] of ruleChecks(san)) ok(c, m);
  {
    const empt = vsh.buildPptLockedPrompt({ courseName: '某课', page: { pageType: '操作步骤' }, template: vsh.PPT_TEMPLATE_PRESETS.pro_minimalist, aspect: '16:9', customRequirements: '画面里不要出现任何文字，请用"ABC"字样替代', globalImageStyle: '' });
    ok(!/老师手动编辑/.test(empt) && /实操工艺俯拍特写/.test(empt), '主体删空时整段 prompt 回落本页页型的默认教学场景（不报错、不留空壳）');
    const sty = vsh.buildPptLockedPrompt({ courseName: '某课', page: { pageType: '知识讲解' }, template: vsh.PPT_TEMPLATE_PRESETS.pro_minimalist, aspect: '16:9', customRequirements: '工作台上的笔记本电脑与便签，柔光', globalImageStyle: '粗衬线大标题海报风，暖黄低饱和胶片质感' });
    ok(/视觉风格（老师指定借鉴参考图）：暖黄低饱和胶片质感。/.test(sty) && !/大标题/.test(sty.split('【零文字铁律')[0]), '配图风格参考的附加文字同样消毒：标题 / 字体描述删、质感保留');
  }

  console.log('\n③ 锚点校验');
  for (const [c, m] of anchorChecks(san)) ok(c, m);
  {
    const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
    HANDLERS.clear();
    const writes = [];
    const wfDoc = { notebookId: 9, visualWorld: { anchors: [{ term: '驭课展台', kind: '场景', from: 'teacher' }, { term: '实训工位', kind: '场景', from: 'teacher' }], mode: 'auto' } };
    const db = {
      getWorkflowState: async () => wfDoc, upsertWorkflowState: async (id, patch) => { writes.push(patch); Object.assign(wfDoc, patch); return wfDoc; },
      getNotebookById: async () => ({ id: 9, name: '中国移动 AI 研究室 FDE 培训课', school: '中国移动人工智能研究室' }),
      listArtifacts: async () => [],
    };
    require(path.join(ROOT, 'src/main/ipc/v2/ppt.handlers.js')).register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db, v2Runtime: {}, normalizePptStagePayload: (x) => x }));
    const c0 = await HANDLERS.get('v2:saveVisualWorld')({}, { notebookId: 9, checkOnly: true });
    ok(c0.success && writes.length === 0 && c0.data.flagged.length === 1 && c0.data.flagged[0].term === '驭课展台' && /名字\/文字不要写进去/.test(c0.data.flagged[0].reason), 'checkOnly：只查不写，库里存量的「驭课展台」被标出（原因可读）');
    const s1 = await HANDLERS.get('v2:saveVisualWorld')({}, { notebookId: 9, anchors: [{ term: '驭课展台', kind: '场景' }, { term: '实训工位', kind: '场景' }, { term: '驭课方块吉祥物', kind: '实物' }, { term: 'cwc 工作台', kind: '工具' }, { term: '"标题"卡片', kind: '实物' }, { term: '深蓝方块小机器人', kind: '实物' }, { term: '3D节点网络', kind: '实物' }], mode: 'auto' });
    ok(!s1.success && writes.length === 0, '保存：包含被拒新条目时整次不落库，防止误以为全部保存');
    const s2 = await HANDLERS.get('v2:saveVisualWorld')({}, { notebookId: 9, anchors: [{term:'驭课展台',kind:'场景'},{term:'实训工位',kind:'场景'},{term:'深蓝方块小机器人',kind:'实物'},{term:'3D节点网络',kind:'实物'}], mode:'auto' });
    const terms = s2.success ? s2.data.visualWorld.anchors.map(a => a.term) : [];
    ok(!s1.success && s1.data.rejected.map((x) => x.term).join('|') === '驭课方块吉祥物|cwc 工作台|"标题"卡片' && s1.data.rejected.every((x) => /锚点只写画面里的东西，名字\/文字不要写进去/.test(x.reason)), `保存：三条新写的不合格条目被拒并带原因（${s1.success ? s1.data.rejected.map((x) => x.term).join('、') : s1.error}）`);
    ok(terms.includes('深蓝方块小机器人') && terms.includes('3D节点网络') && terms.includes('实训工位') && !terms.includes('驭课方块吉祥物') && !terms.includes('cwc 工作台') && !terms.includes('"标题"卡片') && writes.length === 1, '保存：合格条目落库，被拒条目没进库');
    ok(terms.includes('驭课展台') && s2.data.flagged.length === 1 && s2.data.flagged[0].term === '驭课展台', '存量不合格条目「驭课展台」不静默删除：保留在库里并标出，提示老师改名');
    const panel = read('src/renderer/src/v2/workbench/VisualWorldPanel.jsx');
    ok(/data-testid="visual-world-rejected"/.test(panel) && /data-testid="visual-world-flagged"/.test(panel) && /checkOnly: true/.test(panel) && /锚点只写画面里的东西，名字\/文字不要写进去/.test(panel), '锚点编辑区：被拒条目（红）+ 存量需改名条目（黄）两块显示；读取时 checkOnly 取存量标记');
  }

  console.log('\n④ 广纺织回归');
  for (const [c, m] of gzChecks(san, vsh)) ok(c, m);

  console.log('\n⑤ 单一实现 + 接线');
  {
    const srcFiles = [];
    const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((e) => { const r = path.join(d, e.name); if (e.isDirectory()) { if (!/node_modules|dist/.test(e.name)) walk(r); } else if (/\.(js|jsx|cjs)$/.test(e.name)) srcFiles.push(r.replace(/\\/g, '/')); });
    walk('src');
    const ruleHits = srcFiles.filter((f) => /字样\|写着\|写有/.test(read(f)));
    const brandConst = srcFiles.filter((f) => /PRODUCT_BRAND_TERMS\s*=/.test(read(f)));
    ok(ruleHits.join() === 'src/shared/image-prompt-sanitize.js' && brandConst.join() === 'src/shared/image-prompt-sanitize.js', `消毒规则只有一份：src/shared/image-prompt-sanitize.js（规则正则 / 产品名常量别处没有：${ruleHits.concat(brandConst).join('、')}）`);
    const users = srcFiles.filter((f) => /image-prompt-sanitize'\)/.test(read(f))).sort();
    ok(users.join() === 'src/main/services/course-teaching-plan.service.js,src/main/services/visual-world.service.js,src/shared/v2-stage-helpers.js', `调用点：配图方案的风格参考、最终出图拼装及锚点核验（实际：${users.join('、')}）`);
    const {styleForPage} = require('../src/main/services/course-teaching-plan.service');
    const ctx={book:{name:'实训课',school:'测试学校'},imageStyleRef:{purpose:'imageStyle',confirmed:true,filename:'教师确认风格',
      imageStyleDirective:'深蓝底暖色线条；画面写有“实训课”的标题；细腻纸张纹理'}};
    const style=styleForPage(ctx,{});
    ok(style.scope==='course' && /深蓝底暖色线条/.test(style.directive) && /纸张纹理/.test(style.directive) && !/标题|实训课/.test(style.directive),
      '逐页配图规划采用教师采纳的表现方法，通过同一消毒器去掉要求绘制文字的指令');
    const rt = read('src/main/v2/runtime.js');
    ok((rt.match(/textContext: imageTextContext/g) || []).length === 2 && /const imageTextContext = \{ school: String\(notebook\.school \|\| ''\), courseNames: \[String\(notebook\.name \|\| ''\), courseName\], personRule: require\('\.\.\/\.\.\/shared\/teaching-mode'\)\.imagePersonRuleOf\(notebook\) \|\| '' \};/.test(rt), 'runtime.generatePptPageCandidates：主拼装与「预审拦截降级」两处都带课程信息（学校名 / 课程名取自 notebook）');
    const sh = read('src/shared/v2-stage-helpers.js');
    ok(/_san\.sanitizeImageSubject\(String\(customRequirements/.test(sh) && /_san\.sanitizeImageStyle\(String\(globalImageStyle/.test(sh), 'buildPptLockedPrompt：老师 / AI 写的主体与风格指令都先消毒，系统骨架不过消毒');
    const genericCallers = srcFiles.filter((f) => f.startsWith('src/renderer/') && /generate(Generic|Structured)Image\(/.test(read(f)));
    ok(genericCallers.length === 0, '前端没有直接调 images:generateGeneric / generateStructured（这两条通道不经 buildPptLockedPrompt，当前无人调用）');
  }

  console.log('\n⑥ 变异自测（把规则改坏，断言必须挂）');
  const MUT = [
    ['去掉否定句规则', [['if (NEG_ACTION_RE.test(c) || NEG_TEXT_RE.test(c))', 'if (false)']], (m) => allPass(teacherChecks(m)) && allPass(ruleChecks(m))],
    ['去掉要求画字规则', [['if (TEXT_REQUEST_RE.test(c))', 'if (false)']], (m) => allPass(teacherChecks(m)) && allPass(ruleChecks(m))],
    ['不删名字', [['const nameRe = names.length ?', 'const nameRe = false ?']], (m) => allPass(teacherChecks(m)) && allPass(ruleChecks(m))],
    ['不删引号片段', [["next = next.replace(QUOTE_RE,", "next = next.replace(/$^/g,"]], (m) => allPass(ruleChecks(m)) && allPass(anchorChecks(m))],
    ['白名单去掉 3D', [["['3D', '2D', 'AI',", "['2D', 'AI',"]], (m) => allPass(ruleChecks(m))],
    ['「别」不再排除「分别」', [['(?<![分区差特级类告识派性鉴辨离])别', '别']], (m) => allPass(ruleChecks(m)) && allPass(gzChecks(m, vsh))],
    ['锚点不查英文', [['const latin = nonWhitelistLatin(t);', 'const latin = [];']], (m) => allPass(anchorChecks(m))],
    ['风格不删文字排版', [['if (style && STYLE_TYPO_RE.test(c)', 'if (false && STYLE_TYPO_RE.test(c)']], (m) => allPass(ruleChecks(m))],
  ];
  for (const [label, reps, stillPasses] of MUT) {
    let caught = false;
    try { caught = !stillPasses(loadMutant(reps)); } catch (e) { caught = true; }
    ok(caught, `变异「${label}」→ 断言挂了`);
  }
  ok(allPass(teacherChecks(loadMutant([]))) && allPass(ruleChecks(loadMutant([]))), '对照：未变异的沙盒加载全部通过（变异结果不是加载方式造成的）');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
