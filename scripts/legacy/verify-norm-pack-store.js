#!/usr/bin/env node
'use strict';
/**
 * verify-norm-pack-store.js — 课程会话重构 C2 + C3 门禁（2026-09-30）
 *
 * C2 调用点接包：
 *   ① 静态扫描：src/ 里每一处 isFivePhaseCourse / teachingModeOf / defaultPptStyleMode / resolvePptStyleMode /
 *      lessonInfographicLayout / resolveExportStyle / exportThemeOf / normExtraRulesOf 的课程实参都能到达 normPack
 *      （对象字面量必须带 normPack；否则必须是库里取出的课程对象；参数透传的例外逐条列出理由）。
 *   ② 捕获比对：广纺织学校 + 广纺织课程名、但老师显式选了 cmri-fde（flexible）包的课程，用金样捕获器真 boot + 真 handler 跑全链——
 *      每条链加载的 prompt 变体、五段标志词计数与金样 fde 例逐一相同；设计 / 导入产物 phaseMode=flexible；导出主题不强制广纺织；
 *      信息图本节版式 = flex；六条生成链的 prompt 带 cmri-fde 追加规范。
 * C3 包入库 + 开课选包 + 管理接口：
 *   ③ 存取层（pglite 内存库）：新建 / 新版本不可变、内置 id 拒收、库内包 match 恒 null、选包写引用 + 快照、units 只填空项、
 *      编辑后已绑课程快照不变直到 upgrade、未选包课程零新字段（两个数据后端）、注入块为空不输出。
 *   ④ HTTP 端到端（真起 server.js，pglite，fetch 替身预加载，零真实 AI）：管理员 POST /api/admin/norm-packs 新建「测试校规范包」
 *      （src 零改动）→ 老师 v2:normPackList 看得到 → v2:normPackApply 绑定 → v2:generateDesign 发给模型的 prompt 含它的追加规范；
 *      非平台管理员 GET / POST 都 403。
 *   ⑤ 接线：通道注册 / preload / EXCLUDE / 管理路由在鉴权之后 / H5 规则文字在 prompts/ / gate 接线。
 * 广纺织金样逐字不变由 verify-norm-golden 负责（gate 里紧挨着本脚本之前）。
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lf = (s) => String(s).replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

// ════════════════════════════════════════════════════════════════════════
// ① 静态扫描：调用点实参可达 normPack
// ════════════════════════════════════════════════════════════════════════
// Export appearance now comes exclusively from a confirmed courseTheme, not a school norm pack.
const FUNCS = ['isFivePhaseCourse', 'teachingModeOf', 'defaultPptStyleMode', 'resolvePptStyleMode', 'lessonInfographicLayout', 'exportThemeOf', 'normExtraRulesOf'];
const CTX_ARG = { resolvePptStyleMode: 1 };   // 其余取第 0 个实参
const NOTEBOOK_IDS = ['notebook', 'nb', 'base.notebook', '_nbForMode'];
// 参数透传的例外（实参是函数形参，来源在调用方）：逐条写理由，门禁同时核对理由成立
const PARAM_EXCEPTIONS = {
  // 2026-10-04 批量复核：设计 / 课件的新增素材核对（别节专有名词、无据数字）只对非五段课程
  'src/main/services/batch-review.service.js|isFivePhaseCourse': 'flexOnlyMaterials 的形参 notebook；来自 reviewStage({ notebook })，其调用方 review.handlers 两处都传 db.getNotebookById 取的课程（nbForReview / await db.getNotebookById），report-dossier 传 buildCourseDossier 里 db 取的课程',
  'src/main/export/ppt.js|exportThemeOf': 'resolveExportStyle 的形参 notebook；exportCoursePpt 三个调用方都传库里的课程对象（export.handlers publication.notebook / workbench notebook / auto-archive nb），下面单独核对',
  'src/main/v2/course-flow-segments.js|resolvePptStyleMode': 'pptPayloadFromDb 的形参 notebook；唯一调用方传 sx.notebook（段上下文里 db.getNotebookById 取的课程）',
  'src/main/services/knowledge-graph.service.js|normExtraRulesOf': 'contextInjectionText / normRulesBlock 的形参 notebook；生成链调用方都传库里的课程（design / homework / lesson / micro-video / ppt×2 / quiz），下面单独核对',
};
function stripComments(src) {
  return lf(src).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}
function argsAt(src, openIdx) {
  let depth = 0; let i = openIdx; let q = null; const parts = []; let cur = '';
  for (; i < src.length; i++) {
    const ch = src[i];
    if (q) { cur += ch; if (ch === '\\') { cur += src[++i]; continue; } if (ch === q) q = null; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') { q = ch; cur += ch; continue; }
    if (ch === '(' || ch === '{' || ch === '[') { depth++; if (depth === 1 && ch === '(') continue; }
    if (ch === ')' || ch === '}' || ch === ']') { depth--; if (depth === 0) { parts.push(cur.trim()); break; } }
    if (ch === ',' && depth === 1) { parts.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  return parts;
}
function scanFiles() {
  const out = [];
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((e) => {
    const rel = `${d}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'renderer') walk(rel); } else if (/\.js$/.test(e.name)) out.push(rel);
  });
  walk('src');
  return out.filter((f) => f !== 'src/shared/teaching-mode.js' && f !== 'src/shared/norm-pack.js');
}
function classify(file, fn, arg, src) {
  const a = String(arg || '').replace(/\s+/g, ' ').trim();
  if (a.startsWith('{')) {
    if (/\bnormPack\b/.test(a)) return { ok: true, kind: '对象字面量带 normPack' };
    if (fn === 'resolveExportStyle' && /\bnotebook\b/.test(a)) return { ok: true, kind: '传整个课程对象（notebook）' };
    return { ok: false, kind: '对象字面量丢了 normPack' };
  }
  const m = a.match(/^([\w.]+)(\s*\|\|\s*(\{\}|\{[^]*\}))?$/);
  if (m && NOTEBOOK_IDS.includes(m[1])) {
    const ex = PARAM_EXCEPTIONS[`${file}|${fn}`];
    if (ex) return { ok: true, kind: '例外：' + ex };
    if (/getNotebookById/.test(src)) return { ok: true, kind: `库里取的课程对象（${m[1]}）` };
    return { ok: false, kind: `${m[1]} 来源不明（文件内无 getNotebookById，也不在例外表）` };
  }
  return { ok: false, kind: `实参「${a.slice(0, 60)}」到不了 normPack` };
}
function partStatic() {
  console.log('\n① C2 静态扫描：调用点实参可达 normPack');
  const sites = [];
  for (const f of scanFiles()) {
    const src = stripComments(read(f));
    const re = new RegExp(`\\b(${FUNCS.join('|')})\\s*\\(`, 'g');
    let m;
    while ((m = re.exec(src))) {
      const before = src.slice(Math.max(0, m.index - 12), m.index);
      if (/function\s+$/.test(before)) continue;   // 定义处
      const args = argsAt(src, m.index + m[0].length - 1);
      const arg = args[CTX_ARG[m[1]] || 0];
      const line = src.slice(0, m.index).split('\n').length;
      sites.push({ file: f, line, fn: m[1], arg, ...classify(f, m[1], arg, src) });
    }
  }
  const bad = sites.filter((s) => !s.ok);
  for (const s of sites) console.log(`     ${s.ok ? '·' : '✗'} ${s.file}:${s.line} ${s.fn}(${String(s.arg).replace(/\s+/g, ' ').slice(0, 70)}) → ${s.kind}`);
  // 讲稿已改为继承确认设计的实际环节，不再额外判定五段；其继承行为由 teaching-mode 门禁覆盖。
  ok(sites.length >= 17 && bad.length === 0, `${sites.length} 处调用全部可达 normPack（对象字面量带 normPack / 库里的课程对象 / ${Object.keys(PARAM_EXCEPTIONS).length} 处形参透传例外）${bad.length ? ' ← 不可达 ' + bad.map((b) => `${b.file}:${b.line}`).join(', ') : ''}`);
  // 例外理由成立：exportCoursePpt 调用方都带 notebook 键；pptPayloadFromDb 调用方传 sx.notebook 且段上下文从库取课程
  const callers = ['src/main/ipc/export.handlers.js', 'src/main/ipc/workbench.handlers.js', 'src/main/services/auto-archive.service.js'];
  const exportCalls = callers.flatMap((f) => { const s = stripComments(read(f)); const out = []; const re = /exportCoursePpt\(\{/g; let m; while ((m = re.exec(s))) out.push(argsAt(s, m.index + 'exportCoursePpt'.length)[0]); return out; });
  ok(exportCalls.length === 3 && exportCalls.every((a) => /\bnotebook\b/.test(a)), `例外① exportCoursePpt 的 ${exportCalls.length} 个调用方都传 notebook（库里的课程对象）`);
  const kgCallers = ['design', 'homework', 'lesson', 'micro-video', 'ppt', 'quiz'].map((x) => `src/main/ipc/v2/${x}.handlers.js`);
  const kgArgs = kgCallers.flatMap((f) => { const s = stripComments(read(f)); const out = []; const re = /contextInjectionText\(/g; let m; while ((m = re.exec(s))) out.push({ f, a: argsAt(s, m.index + 'contextInjectionText'.length)[0], db: /getNotebookById/.test(s) }); return out; });
  ok(kgArgs.length >= 6 && kgArgs.every((x) => ['notebook', 'nb'].includes(x.a) && x.db), `例外③ contextInjectionText 的 ${kgArgs.length} 处生成链调用都传库里的课程对象（notebook / nb）`);
  const lectureContext = stripComments(read('src/main/services/lecture-context.service.js'));
  const lectureHandler = stripComments(read('src/main/ipc/v2/lesson.handlers.js'));
  ok(/normRulesBlock\(notebook\)/.test(lectureContext) && /lecture-context\.service'\)\.build\(\{ notebook:nb/.test(lectureHandler)
    && /getNotebookById/.test(lectureHandler), '讲稿独立上下文仍从课程对象注入学校规则；不恢复旧全课知识缓存');
  const seg = stripComments(read('src/main/v2/course-flow-segments.js'));
  ok(/pptPayloadFromDb\(\{[^}]*notebook: sx\.notebook/.test(seg) && /getNotebookById/.test(seg), '例外② pptPayloadFromDb 唯一调用方传 sx.notebook（段上下文 db.getNotebookById）');
  {
    const rh = read('src/main/ipc/v2/review.handlers.js'); const rd = read('src/main/services/report-dossier.service.js');
    ok(/const nbForReview = await db\.getNotebookById\(notebookId\)/.test(rh) && /reviewStage\(\{ stage, artifacts, scheduleRows, notebook: nbForReview, includeCourseContrast: payload\.includeCourseContrast === true \}\)/.test(rh)
      && /reviewStage\(\{ stage, artifacts, scheduleRows, notebook: await db\.getNotebookById\(notebookId\) \}\)/.test(rh) && /getNotebookById/.test(rd),
      '例外④ batch-review.flexOnlyMaterials 的 notebook：review.handlers 两处都传 db.getNotebookById 取的课程，report-dossier 从 db 取');
  }
  // 设计 / 报告的 courseContext 真带上 normPack（service 从 courseContext 取）
  const dh = read('src/main/ipc/v2/design.handlers.js'); const rh = read('src/main/ipc/v2/report.handlers.js'); const ds = read('src/main/services/design.service.js');
  ok((dh.match(/normPack: notebook\.normPack \|\| null/g) || []).length === 2 && /normPack: notebook\.normPack \|\| null/.test(rh) && /'normPack',/.test(ds),
    '设计生成 / 设计导入 / 报告的 courseContext 带 normPack；resolveCourseContext FIELDS 含 normPack（传 notebook 的调用方也能兜到）');
  // 运行时：广纺织学校 + flexible 快照 → 每个门面函数都给 flexible 结论
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  const pptExport = require(path.join(ROOT, 'src/main/export/ppt.js'));
  const snap = { id: 'cmri-fde', version: 1, teachingMode: 'flexible', ppt: { defaultStyleMode: 'reference', exportTheme: null }, extraRules: [{ id: 'x', text: '规则甲' }] };
  const gzBound = { school: '广州市纺织服装职业学校', name: '服装产品传播', normPack: snap };
  const gzPlain = { school: '广州市纺织服装职业学校', name: '服装产品传播' };
  const courseTheme = require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
  const expectedStyle = require('../src/shared/reference-theme').exportStyle(courseTheme);
  const matchesTheme = result => !result.forced && JSON.stringify(result.style) === JSON.stringify(expectedStyle);
  const e = pptExport.resolveExportStyle({ notebook: gzBound, templateKey: 'magazine_editorial', courseTheme });
  const e0 = pptExport.resolveExportStyle({ notebook: gzPlain, templateKey: 'gft_standard', courseTheme });
  ok(tm.isFivePhaseCourse(gzBound) === false && tm.teachingModeOf(gzBound) === 'flexible' && tm.defaultPptStyleMode(gzBound) === 'reference'
    && tm.resolvePptStyleMode({ pptStyleMode: 'gnfz' }, gzBound) === 'reference' && tm.lessonInfographicLayout(gzBound) === 'design_lesson_flex'
    && tm.exportThemeOf(gzBound) === null && matchesTheme(e)
    && tm.normExtraRulesOf(gzBound).join() === '规则甲',
  '运行时：广纺织学校 + flexible 快照 → 教学结构与追加规则沿用快照，导出使用确认主题');
  ok(tm.isFivePhaseCourse(gzPlain) === true && matchesTheme(e0) && tm.exportThemeOf(gzPlain) === null
    && tm.lessonInfographicLayout(gzPlain) === 'design_lesson_v5' && tm.lessonInfographicLayout(true) === 'design_lesson_v5' && tm.lessonInfographicLayout(false) === 'design_lesson_flex' && tm.normExtraRulesOf(gzPlain).length === 0,
  '对照：同一门课没选包 → 仍五段 / 导出使用确认主题 / v5 信息图 / 零追加规则；布尔旧签名结论不变');
  // 学校包内的旧主题名不得覆盖老师确认的视觉主题。
  const other = pptExport.resolveExportStyle({ notebook: { school: 'X', name: 'Y', normPack: { ...snap, ppt: { defaultStyleMode: 'reference', exportTheme: 'pro_minimalist' } } }, templateKey: '', courseTheme });
  const bogus = pptExport.resolveExportStyle({ notebook: { school: 'X', name: 'Y', normPack: { ...snap, ppt: { defaultStyleMode: 'reference', exportTheme: 'no_such' } } }, templateKey: '', courseTheme });
  ok(matchesTheme(other) && matchesTheme(bogus),
    '学校包旧主题名或无效主题名均不覆盖老师确认主题');
}

// ════════════════════════════════════════════════════════════════════════
// ② 捕获比对：显式绑定 flexible 快照的广纺织课 = 金样 fde 例的 prompt 变体
// ════════════════════════════════════════════════════════════════════════
function partCapture() {
  console.log('\n② C2 捕获比对：广纺织学校 + 显式选 cmri-fde（flexible）→ 全链走 flexible');
  const G = require(path.join(ROOT, 'scripts/e2e/capture-gz-golden.js'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-norm-bound-'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/e2e/capture-gz-golden.js'), '--cases', 'bound', '--out', out], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  ok(r.status === 0 && /violations=0 unknownPrompts=0/.test(r.stdout || ''), `对照用例捕获成功（真 boot + 真 handler + 假 fetch，零嵌入、零未识别 prompt）${r.status ? ' ← ' + String(r.stderr || '').slice(-300) : ''}`);
  if (r.status !== 0) return;
  const bound = G.loadGolden(out).cases['gz-bound-fde'];
  const gold = G.loadGolden(G.FIXTURE_DIR).cases;
  const f = gold.fde; const g = gold['gz-full'];
  // Lecture generation now uses lecture-policy.md and current-artifact context.
  // Compare that rewritten chain with a fresh unbound FDE control, without
  // rewriting frozen fixtures or exempting it from the mode comparison.
  const controlDir = path.join(out, 'current-control');
  const controlRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts/e2e/capture-gz-golden.js'), '--out', controlDir], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  ok(controlRun.status === 0 && /violations=0 unknownPrompts=0/.test(controlRun.stdout || ''), '当前讲稿对照捕获成功，零真实模型调用、零未知提示词');
  if (controlRun.status !== 0) return;
  const lectureControl = G.loadGolden(controlDir).cases.fde['lecture-L1'];
  const files = fs.readdirSync(path.join(ROOT, 'prompts')).filter((x) => x.endsWith('.md'));
  const txt = Object.fromEntries(files.map((x) => [x, lf(read(`prompts/${x}`)).trim()]));
  const used = (calls) => [...new Set((calls || []).flatMap((c) => files.filter((x) => c.system.includes(txt[x]) || c.user.includes(txt[x]))))].sort().join(',');
  const MARK = ['五段', '启·导入', '互查反馈', '总结升华', '5 段', '启授创展拓', 'phases.启'];
  const marks = (calls) => MARK.map((m) => (calls || []).reduce((a, c) => a + (c.system + c.user).split(m).length - 1, 0)).join('/');
  const chains = Object.keys(f).filter((ch) => (f[ch].calls || []).length);
  const diffVar = chains.filter((ch) => !bound[ch] || used(bound[ch].calls) !== used((ch === 'lecture-L1' ? lectureControl : f[ch]).calls));
  const gzDiffers = chains.filter((ch) => g[ch] && used(g[ch].calls) !== used(f[ch].calls));
  ok(chains.length >= 11 && diffVar.length === 0 && gzDiffers.length >= 6, `${chains.length} 条链的 prompt 变体与 FDE 对照相同（讲稿用当前对照，其余用冻结金样；广纺织有 ${gzDiffers.length} 条不同）${diffVar.length ? ' ← 不同：' + diffVar.join(', ') : ''}`);
  ok(used(lectureControl.calls).split(',').includes('lecture-policy.md') && used(bound['lecture-L1'].calls).split(',').includes('lecture-policy.md'), '绑定包与未绑定包的讲稿都执行正式讲稿政策');
  const diffMark = chains.filter((ch) => !bound[ch] || marks(bound[ch].calls) !== marks(f[ch].calls));
  ok(diffMark.length === 0, `五段标志词（${MARK.join(' / ')}）在每条链的出现次数与 fde 例相同（覆盖讲稿 / 测验 / 作业 / 微课等代码内联 prompt）${diffMark.length ? ' ← 不同：' + diffMark.join(', ') : ''}`);
  const ap = bound['norm-pack-apply'] && bound['norm-pack-apply'].result;
  ok(ap && ap.success === true && ap.data.normPackRef.id === 'cmri-fde' && ap.data.normPackRef.version === 1 && ap.data.unitsApplied.length === 0 && ap.data.unitsKept.join() === 'hoursPerSession,minutesPerHour',
    '选包（服务层 applyToNotebook = 平台侧绑定；老师通道按可见性拦，见 ⑥）：引用 cmri-fde@1；老师已填的每次课学时 / 每学时分钟数（40）不被包的 2 / 60 覆盖');
  const tmr = bound['teaching-mode'].result;
  ok(tmr.isFivePhaseCourse === false && tmr.isFivePhaseByCtx === true && tmr.teachingModeOf === 'flexible' && tmr.defaultPptStyleMode === 'reference' && tmr.lessonInfographicLayout === 'design_lesson_flex',
    '判定：带快照 → 非五段 / flexible / reference / flex 版式；只传 {school, courseName}（丢快照）→ 五段——静态扫描要拦的正是这种丢法');
  const pm = (ch) => { const a = bound[ch] && bound[ch].result && bound[ch].result.artifact; return a && a.content && a.content.inClass && a.content.inClass.phaseMode; };
  ok(pm('design-L1') === 'flexible' && pm('design-L2') === 'flexible' && pm('design-import') === 'flexible', '设计 L1 / L2 / 导入产物 inClass.phaseMode = flexible（下游课件 / 讲稿 / 判官据此选文案）');
  const ex = bound['export-style'].result;
  ok(Array.isArray(ex) && ex.length === 20 && ex.every((x) => x.forced === false) && JSON.stringify(ex) === JSON.stringify(f['export-style'].result), '导出主题 20 组与 fde 例逐字相同（全部不强制 gft_standard）');
  const ig = bound.infographic.result;
  ok(ig.layout === 'design_lesson_flex' && ig.options.data.lessonLayout === 'design_lesson_flex' && ig.options.data.teachingMode === 'flexible', '信息图：后端 v2:getInfographicOptions 回 flexible + design_lesson_flex');
  const RULE = lf(read('prompts/norm-packs/cmri-fde/01-acceptance-first.md')).trim();
  const HEAD = lf(read('prompts/norm-packs/extra-rules-block.md')).trim();
  const withRules = ['design-L1', 'design-L2', 'ppt-L1', 'lecture-L1', 'quiz-L1', 'homework-L1', 'video-L1'].filter((ch) => (bound[ch].calls || []).some((c) => c.user.includes(HEAD) && c.user.includes(RULE)));
  ok(withRules.length === 7, `追加规范（标题 + cmri-fde 规则原文）进了 ${withRules.length}/7 条经 contextInjectionText 的链：${withRules.join(' / ')}`);
  const goldHasHead = Object.values(gold).some((cs) => Object.values(cs).some((ch) => (ch.calls || []).some((c) => c.user.includes(HEAD))));
  ok(!goldHasHead, '金样 4 例（没选包）任何请求都不含「学校教学规范」块（为空不输出）');
  try { fs.rmSync(out, { recursive: true, force: true }); } catch (_) { /* 留给系统 */ }
}

// ════════════════════════════════════════════════════════════════════════
// ③ 存取层（进程内 pglite）
// ════════════════════════════════════════════════════════════════════════
async function partStore() {
  console.log('\n③ C3 存取层：新建 / 版本不可变 / 选包 / 升级 / units 只填空项');
  const store = require(path.join(ROOT, 'src/main/services/norm-pack-store.service.js'));
  const Pg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
  const pg = require(path.join(ROOT, 'src/main/database/pg/client.js'));
  const kg = require(path.join(ROOT, 'src/main/services/knowledge-graph.service.js'));
  const np = require(path.join(ROOT, 'src/shared/norm-pack.js'));
  const DOC = { id: 'test-school', name: '测试校规范包', description: '门禁用', teachingMode: 'flexible', units: { minutesPerHour: 40, hoursPerSession: 2, weeksPerTerm: 18 }, extraRules: ['测试校规范：每节课前五分钟复述上节验收标准。'], match: { schoolPattern: '.*' } };
  const v1 = await store.createPack(DOC, { createdBy: 'YK-ADMIN' });
  ok(v1.id === 'test-school' && v1.version === 1 && v1.extraRulesCount === 1, '管理员新建测试校包 → 第 1 版');
  const row1 = (await pg.query('SELECT doc FROM norm_packs WHERE id = $1 AND version = 1', ['test-school'])).rows[0].doc;
  ok(row1.match === null && row1.extraRules[0].text === DOC.extraRules[0], '库内包 match 恒为 null（传了 schoolPattern 也丢弃：只经显式选包生效，不改没选包课程的判定）');
  let e1 = null; try { await store.createPack({ ...DOC, id: 'gztextile' }); } catch (e) { e1 = e; }
  let e2 = null; try { await store.createPack({ ...DOC, id: 'x-school', teachingMode: 'seven_phase' }); } catch (e) { e2 = e; }
  let e3 = null; try { await store.createPack({ ...DOC, id: 'y-school', ppt: { exportTheme: 'no_such' } }); } catch (e) { e3 = e; }
  ok(e1 && e1.code === 'BAD_PACK' && /内置包/.test(e1.message) && e2 && /变体族/.test(e2.message) && e3 && /exportTheme/.test(e3.message), '拒收：内置 id（gztextile）/ 不在现有变体族的 teachingMode / 不存在的导出主题');
  // 课程：老师已填每学时 45 分钟，每次课学时没填
  const db = Pg.fromTenant('verify-norm-store');
  const nb = await db.createNotebook({ name: '服装产品传播', school: '广州市纺织服装职业学校', totalHours: 8, minutesPerHour: 45 });
  const plain = await db.createNotebook({ name: '服装产品传播', school: '广州市纺织服装职业学校', totalHours: 8, minutesPerHour: 45 });
  ok(!('normPackRef' in plain) && !('normPack' in plain) && !('normPackRef' in (await db.getNotebookById(plain.id))), '未显式选包：建课 / 读回都没有 normPackRef / normPack 键（notebook 字段零变化）');
  const ap = await store.applyToNotebook(db, nb.id, { id: 'test-school' });
  const nb1 = await db.getNotebookById(nb.id);
  ok(nb1.normPackRef.id === 'test-school' && nb1.normPackRef.version === 1 && nb1.normPack.extraRules[0].text === DOC.extraRules[0] && nb1.normPack.teachingMode === 'flexible',
    '选包：写 normPackRef={test-school,1} + normPack 快照（追加规则落成文字）');
  ok(Number(nb1.minutesPerHour) === 45 && Number(nb1.hoursPerSession) === 2 && Number(nb1.weeksPerTerm) === 18 && ap.unitsKept.join() === 'minutesPerHour' && ap.unitsApplied.sort().join() === 'hoursPerSession,weeksPerTerm',
    'units 只填老师没填的：每学时 45 分钟（老师填的）不动；每次课学时 2 / 每学期 18 周补上');
  const inj = kg.contextInjectionText(nb1, 1);
  ok(inj.includes('## 学校教学规范（本校规定，与课程事实冲突时以课程事实为准）') && inj.includes(DOC.extraRules[0]) && kg.contextInjectionText(plain, 1) === '',
    'contextInjectionText：选包课程追加「学校教学规范」块；没选包的课程为空（不输出）');
  ok(np.resolveNormPack(nb1).id === 'test-school' && np.resolveNormPack(plain).id === 'gztextile', '快照压过校名判定（广纺织学校 + 测试校包 → test-school）；同校没选包仍是 gztextile');
  // 编辑 = 新版本；已绑课程快照不变直到 upgrade
  const v2 = await store.createPack({ ...DOC, units: { minutesPerHour: 50, hoursPerSession: 4 }, extraRules: ['测试校规范（第二版）：下课前留三分钟做出门条。'] }, { createdBy: 'YK-ADMIN' });
  const row1b = (await pg.query('SELECT doc FROM norm_packs WHERE id = $1 AND version = 1', ['test-school'])).rows[0].doc;
  const nb2 = await db.getNotebookById(nb.id);
  ok(v2.version === 2 && JSON.stringify(row1b) === JSON.stringify(row1) && nb2.normPackRef.version === 1 && nb2.normPack.extraRules[0].text === DOC.extraRules[0],
    '编辑 = 插入第 2 版：第 1 版库行逐字不变；已绑课程仍是第 1 版快照');
  const list = await store.listSelectable();
  ok(list.filter((p) => p.id === 'test-school').length === 1 && list.find((p) => p.id === 'test-school').version === 2 && ['gztextile', 'generic-flexible', 'cmri-fde'].every((id) => list.some((p) => p.id === id && p.builtin)),
    '可选列表：内置 3 个（广纺织 / 通用 / cmri-fde）+ 库内每 id 只列最新版');
  const up = await store.upgradeNotebook(db, nb.id);
  const nb3 = await db.getNotebookById(nb.id);
  ok(up.upgraded && up.from.version === 1 && up.to.version === 2 && nb3.normPack.extraRules[0].text.includes('第二版') && Number(nb3.minutesPerHour) === 45 && Number(nb3.hoursPerSession) === 2,
    'upgrade：快照换成第 2 版；units 不动（升级不替老师改学时）');
  const again = await store.upgradeNotebook(db, nb.id);
  let e4 = null; try { await store.upgradeNotebook(db, plain.id); } catch (e) { e4 = e; }
  ok(again.upgraded === false && e4 && e4.code === 'NO_PACK_BOUND', '已是最新版 → upgraded:false；没选包的课升级 → NO_PACK_BOUND');
  const fdeApply = await store.applyToNotebook(db, plain.id, { id: 'cmri-fde' });
  const fdeNb = await db.getNotebookById(plain.id);
  ok(fdeApply.normPackRef.id === 'cmri-fde' && fdeNb.normPack.extraRules.length === 2 && fdeNb.normPack.extraRules.every((r) => r.text && !r.file) && fdeNb.normPack.extraRules[0].text === lf(read('prompts/norm-packs/cmri-fde/01-acceptance-first.md')).trim(),
    '内置 cmri-fde：规则文件（prompts/norm-packs/cmri-fde/*.md，H5）在选包时落成快照文字');
  // JSON 账本：只有内置包，新建回 NO_PACK_STORE
  const saved = process.env.YUKE_PG_URL; delete process.env.YUKE_PG_URL;
  let e5 = null; let lj = null;
  try { lj = await store.listSelectable(); await store.createPack(DOC); } catch (e) { e5 = e; } finally { process.env.YUKE_PG_URL = saved; }
  ok(lj && lj.length === 3 && lj.every((p) => p.builtin) && e5 && e5.code === 'NO_PACK_STORE', 'JSON 账本：只列 3 个内置包；新建库内包回 NO_PACK_STORE');
  // JSON 后端（db-simple）同样持久化 normPack；没选包零新字段
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-norm-json-'));
  require(path.join(ROOT, 'src/main/host/electron.js')).__setHost({ app: { getPath: () => tmpRoot, isPackaged: false } });
  const Json = require(path.join(ROOT, 'src/main/database/db-simple.js'));
  const dj = new Json();
  const j0 = await dj.createNotebook({ name: 'J', totalHours: 4 });
  const j1 = await dj.createNotebook({ name: 'J2', totalHours: 4, normPackRef: { id: 'cmri-fde', version: 1 }, normPack: { id: 'cmri-fde', version: 1, teachingMode: 'flexible' } });
  await store.applyToNotebook(dj, j0.id, { id: 'cmri-fde' });
  const j0b = await dj.getNotebookById(j0.id); const j1b = await dj.getNotebookById(j1.id);
  ok(j1b.normPackRef.id === 'cmri-fde' && j1b.normPack.teachingMode === 'flexible' && j0b.normPackRef.id === 'cmri-fde' && j0b.normPack.extraRules.length === 2 && Number(j0b.minutesPerHour) === 60,
    'JSON 后端：建课带快照不再被白名单丢；选包写引用 + 快照 + 只填空项（每学时 60）');
  const par = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-db-pg-parity.js')], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  const parOut = String(par.stdout || '');
  ok(par.status === 0 && /✓ \[\d+\] createNotebook nb3（显式选包/.test(parOut) && /✓ \[\d+\] updateNotebook nb3 升级快照/.test(parOut) && /✓ \[\d+\] nb2 没选包/.test(parOut),
    'verify-db-pg-parity：两个数据后端建课带快照 / 读回 / 没选包无键 / 升级快照逐项一致');
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}

// ════════════════════════════════════════════════════════════════════════
// ④ HTTP 端到端：管理接口新建 → 老师选包 → 生成 prompt 含追加规范
// ════════════════════════════════════════════════════════════════════════
function req(base, method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const r = http.request(`${base}${p}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(t.replace(/^\s+/, '')); } catch (_) { /* raw */ } resolve({ status: res.statusCode, headers: res.headers, json, text: t }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cookieOf = (res) => (res.headers['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');

async function partHttp() {
  console.log('\n④ C3 HTTP 端到端（真起 server.js · pglite · fetch 替身）');
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-norm-http-'));
  const LOG = path.join(DATA, 'ai-calls.jsonl');
  const PRE = path.join(DATA, 'fake-fetch.js');
  // fetch 替身：记录发给模型的请求体，按金样捕获器同一套假答作答（零真实 AI、零花费）
  fs.writeFileSync(PRE, `
const fs = require('fs');
const G = require(${JSON.stringify(path.join(ROOT, 'scripts/e2e/capture-gz-golden.js'))});
global.fetch = async (url, init = {}) => {
  const u = String(url); let body = {}; try { body = JSON.parse(init.body || '{}'); } catch (_) {}
  if (!/\\/chat\\/completions/.test(u)) return { ok: false, status: 404, json: async () => ({}), text: async () => 'blocked' };
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const call = { system: G.lf(String((msgs.find((m) => m.role === 'system') || {}).content || '')), user: G.lf(msgs.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\\n\\n')) };
  fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(call) + '\\n');
  const content = String(G.defaultResponder(call));
  const payload = { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) };
};
`);
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({
    'YK-NP-ADMIN': { name: '平台管理员', quotaCNY: 100, createdAt: now, disabled: false },
    'YK-NP-T1': { name: '测试校老师', quotaCNY: 100, createdAt: now, disabled: false },
    'YK-NP-T2': { name: '其他校老师', quotaCNY: 100, createdAt: now, disabled: false },
  }));
  const PORT = 9300 + Math.floor(Math.random() * 300);
  const base = `http://127.0.0.1:${PORT}/yuke`;
  const env = { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT), YUKE_ADMIN_CODES: 'YK-NP-ADMIN', YUKE_PG_URL: 'pglite://memory', YUKE_VECTOR_RETRIEVAL: '0' };
  delete env.YUKE_DEV_ACCOUNTING; delete env.YUKE_CREDIT_METER;
  const child = spawn(process.execPath, ['-r', PRE, path.join(ROOT, 'src/server/server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  try {
    const deadline = Date.now() + 90000; let up = false;
    while (Date.now() < deadline) { try { const r = await req(base, 'GET', '/healthz'); if (r.status === 200) { up = true; break; } } catch (_) { /* 未起 */ } await new Promise((r) => setTimeout(r, 400)); }
    ok(up, '服务起来了（fetch 替身预加载）');
    if (!up) { console.log(logs.slice(-2000)); return; }
    const admin = cookieOf(await req(base, 'POST', '/api/login', { body: { code: 'YK-NP-ADMIN' } }));
    const teacher = cookieOf(await req(base, 'POST', '/api/login', { body: { code: 'YK-NP-T1' } }));
    const outsiderCookie = cookieOf(await req(base, 'POST', '/api/login', { body: { code: 'YK-NP-T2' } }));
    for (const [id, name, tenant] of [['http-school-a', '广州市纺织服装职业学校', 'YK-NP-T1'], ['http-school-b', '中国移动人工智能研究室', 'YK-NP-T2']]) {
      const org = await req(base, 'POST', '/api/admin/teaching-organizations', { cookie: admin, body: { action: 'create', id, name } });
      const member = await req(base, 'POST', '/api/admin/teaching-organizations', { cookie: admin, body: { action: 'member', organizationId: id, tenant, role: 'teacher', active: true, expectedRevision: 0 } });
      ok(org.status === 200 && member.status === 200, '管理员显式建立学校和成员授权：' + id);
    }
    // D 前拍板②：管理员新建时指定 visibleTo（这里给广纺织学校看）；空 = 仅平台管理员可见
    const PACK = { id: 'test-school', name: '测试校规范包', description: '门禁：管理接口新建', teachingMode: 'flexible', units: { minutesPerHour: 40, hoursPerSession: 2 }, extraRules: ['测试校规范：每个环节结束前用一句话复述本环节验收标准。'], visibleTo: '广州市纺织服装职业学校，广州市纺织服装职业学校' };
    const g403 = await req(base, 'GET', '/api/admin/norm-packs', { cookie: teacher });
    const p403 = await req(base, 'POST', '/api/admin/norm-packs', { cookie: teacher, body: PACK });
    ok(g403.status === 403 && p403.status === 403, `非平台管理员 GET / POST /api/admin/norm-packs → 403 / 403（实得 ${g403.status} / ${p403.status}）`);
    const c1 = await req(base, 'POST', '/api/admin/norm-packs', { cookie: admin, body: PACK });
    const cBad = await req(base, 'POST', '/api/admin/norm-packs', { cookie: admin, body: { ...PACK, id: 'gztextile' } });
    ok(c1.status === 200 && c1.json.pack.id === 'test-school' && c1.json.pack.version === 1 && JSON.stringify(c1.json.pack.visibleTo) === JSON.stringify(['广州市纺织服装职业学校']) && cBad.status === 400 && /内置包/.test(cBad.json.__error),
      '管理员 POST 新建测试校包 → 第 1 版；visibleTo 接受逗号分隔字符串（去重）；用内置 id → 400');
    const ipc = async (ch, arg, extra = '') => { const r = await req(base, 'POST', `/api/ipc/${encodeURIComponent(ch)}${extra}`, { cookie: teacher, body: { args: [arg] } }); return (r.json && r.json.__result) || r.json; };
    const nb = await ipc('notebook:create', { name: '服装产品传播', school: '广州市纺织服装职业学校', totalHours: 4, minutesPerHour: 45, teacher: '测试老师', className: '测试班' });
    const nbId = nb.data.id;
    const lst = await ipc('v2:normPackList', { notebookId: nbId });
    const tp = lst && lst.success && lst.data.packs.find((p) => p.id === 'test-school');
    ok(tp && tp.version === 1 && tp.extraRulesCount === 1 && tp.teachingMode === 'flexible' && !tp.builtin && !('visibleTo' in tp), '老师 v2:normPackList{notebookId} 看得到新包（visibleTo 命中管理员授权学校成员关系；src 零改动：包是数据；老师侧不回 visibleTo 名单）');
    const foreignIpc = async (ch, arg) => { const r = await req(base, 'POST', `/api/ipc/${encodeURIComponent(ch)}`, { cookie: outsiderCookie, body: { args: [arg] } }); return r.json?.__result || r.json; };
    const other = await foreignIpc('notebook:create', { name: 'FDE 培训', school: '中国移动人工智能研究室', totalHours: 4 });
    const lo = await foreignIpc('v2:normPackList', { notebookId: other.data.id });
    const ids = (lo && lo.success ? lo.data.packs : []).map((p) => p.id);
    const loText = JSON.stringify(lo);
    ok(ids.includes('cmri-fde') && ids.includes('generic-flexible') && !ids.includes('test-school') && !ids.includes('gztextile') && !loText.includes('测试校规范包') && !loText.includes('广州市纺织服装职业学校'),
      `A 校（中国移动）老师看不到 B 校包名：列表 ${ids.join(' / ')}，回包里不出现「测试校规范包」「广州市纺织服装职业学校」`);
    const steal = await foreignIpc('v2:normPackApply', { notebookId: other.data.id, id: 'test-school' });
    const ghost = await foreignIpc('v2:normPackApply', { notebookId: other.data.id, id: 'no-such-pack' });
    ok(steal && steal.success === false && steal.code === 'PACK_NOT_FOUND' && ghost.code === 'PACK_NOT_FOUND' && steal.error.replace('test-school', 'X') === ghost.error.replace('no-such-pack', 'X') && !/测试校规范包/.test(steal.error),
      '按 id 硬选看不到的包 → PACK_NOT_FOUND，回答与"不存在"同一句（不泄露包名）');
    const blockedApply = await ipc('v2:normPackApply', { notebookId: nbId, id: 'test-school', version: 1 });
    ok(blockedApply.code === 'RULE_REVIEW_REQUIRED' && !(await ipc('notebook:getById', nbId)).data.normPackRef,
      '旧客户端未提供审阅凭据：不采用规则，提示查看差异');
    const applyPreview = await ipc('v2:normPackPreview', { notebookId: nbId, id: 'test-school', version: 1, mode: 'apply' });
    const ap = await ipc('v2:normPackAdoptReviewed', { notebookId: nbId, ...applyPreview.data.to, receipt: applyPreview.data.receipt, mode: 'apply' });
    ok(ap && ap.success && ap.data.normPackRef.id === 'test-school' && ap.data.notebook.normPack.extraRules[0].text === PACK.extraRules[0] && Number(ap.data.notebook.minutesPerHour) === 45 && Number(ap.data.notebook.hoursPerSession) === 2,
      '老师 v2:normPackApply：引用 + 快照写进课程；每学时 45（老师填的）不动，每次课学时补 2');
    await ipc('settings:saveApiKey', { provider: 'ark', apiKey: 'fake-key-for-verify' });
    await ipc('settings:saveApiKey', { provider: 'ark_endpoint_text', apiKey: 'ep-verify' });
    const gd = await ipc('v2:generateDesign', { notebookId: nbId, courseName: '服装产品传播', lessonMeta: { lessonNumber: 1, topic: '服装产品传播起源', theoryHours: 1, practiceHours: 1 } }, '?inline=1');
    const calls = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((x) => JSON.parse(x)) : [];
    const dcall = calls.find((c) => c.system.includes(lf(read('prompts/design-flexible.md')).trim()));
    ok(gd && gd.success && dcall && dcall.user.includes('## 学校教学规范（本校规定，与课程事实冲突时以课程事实为准）') && dcall.user.includes(PACK.extraRules[0]),
      `v2:generateDesign 发给模型的 prompt：system = design-flexible（广纺织学校但包是 flexible）且 user 含测试校追加规范${gd && !gd.success ? ' ← ' + gd.error : ''}`);
    ok(gd && gd.success && gd.data && gd.data.design && gd.data.design.inClass && gd.data.design.inClass.phaseMode === 'flexible', '设计产物 phaseMode = flexible');
    // 编辑 = 新版本；已绑课程快照不变 → 升级
    const c2 = await req(base, 'POST', '/api/admin/norm-packs', { cookie: admin, body: { ...PACK, extraRules: ['测试校规范（第二版）：下课前三分钟出门条。'] } });
    const nbAfter = await ipc('notebook:getById', nbId);
    ok(c2.json && c2.json.pack.version === 2 && nbAfter.data.normPackRef.version === 1 && nbAfter.data.normPack.extraRules[0].text === PACK.extraRules[0], '管理员再 POST 同 id → 第 2 版；已绑课程快照仍是第 1 版');
    const ga = await req(base, 'GET', '/api/admin/norm-packs', { cookie: admin });
    ok(ga.status === 200 && ga.json.packs.filter((p) => p.id === 'test-school').map((p) => p.version).join() === '1,2' && ga.json.storeOn === true, '管理员 GET：两个版本都在（不可变，旧版不被覆盖）');
    const upgradePreview = await ipc('v2:normPackPreview', { notebookId: nbId, mode: 'upgrade' });
    const upg = await ipc('v2:normPackAdoptReviewed', { notebookId: nbId, ...upgradePreview.data.to, receipt: upgradePreview.data.receipt, mode: 'upgrade' });
    ok(upg && upg.success && upg.data.upgraded && upg.data.to.version === 2 && upg.data.notebook.normPack.extraRules[0].text.includes('第二版'), '老师 v2:normPackUpgrade → 快照换第 2 版');
    const lsel = await ipc('v2:normPackList', { notebookId: nbId });
    ok(lsel.success && lsel.data.packs.filter((p) => p.id === 'test-school').map((p) => p.version).join() === '2', '已绑课程的列表里该包显示最新版（第 2 版，可升级）');
    const plain = await ipc('notebook:create', { name: '没选包的课', school: '中国移动人工智能研究室', totalHours: 4 });
    ok(plain.success && !('normPackRef' in plain.data) && !('normPack' in plain.data), '经 HTTP 建课不选包：notebook 无 normPackRef / normPack');
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* Windows 上子进程刚退可能还占着 */ }
  }
}

// ════════════════════════════════════════════════════════════════════════
// ⑤ 接线
// ════════════════════════════════════════════════════════════════════════
function partWiring() {
  console.log('\n⑤ 接线（通道 / preload / EXCLUDE / 管理路由 / H5 / gate）');
  const reg = read('src/main/ipc/_registry.js');
  const h = read('src/main/ipc/v2/norm-pack.handlers.js');
  ok(/require\('\.\/v2\/norm-pack\.handlers'\)/.test(reg) && /v2NormPackHandlers\.register\(ipcMain, getDeps\)/.test(reg) && ['v2:normPackList', 'v2:normPackApply', 'v2:normPackUpgrade'].every((c) => h.includes(`ipcMain.handle('${c}'`)) && !/v2:normPack/.test(read('src/main/index.js')),
    '3 个通道在 v2/norm-pack.handlers.js，经 _registry 注册（H2：index.js 不加 handler）');
  const pre = read('src/preload/index.js');
  ok(['normPackListV2', 'normPackApplyV2', 'normPackUpgradeV2'].every((m) => pre.includes(m + ':')), 'preload 暴露 normPackListV2 / normPackApplyV2 / normPackUpgradeV2');
  const jc = JSON.parse(read('src/main/jobs/job-channels.json'));
  const gj = read('scripts/gen-job-channels.js');
  ok(['v2:normPackList', 'v2:normPackApply', 'v2:normPackUpgrade'].every((c) => gj.includes(`'${c}'`) && !jc.channels.includes(c)), 'gen-job-channels EXCLUDE 3 个秒级通道，job-channels.json 不含它们');
  const srv = read('src/server/server.js');
  const iAuth = srv.indexOf("if (!ADMIN_CODES.has(sess.userId)) { json(res, 403, { __error: '需要管理员邀请码' }); return; }");
  const iRoute = srv.indexOf("if (p === '/api/admin/norm-packs')");
  ok(iAuth > 0 && iRoute > iAuth && /nps\.createPack\(body, \{ createdBy: sess\.userId \}\)/.test(srv), '/api/admin/norm-packs 在 /api/admin/* 平台管理员鉴权之后（沿用同一道 403），created_by = 管理员码');
  const schema = read('src/main/database/pg/schema.sql');
  const ddl = read('src/main/database/pg/schema-norm-packs.sql');
  ok(!/norm_packs/.test(schema) && /CREATE TABLE IF NOT EXISTS norm_packs/.test(ddl) && /PRIMARY KEY \(id, version\)/.test(ddl) && /schema-norm-packs\.sql/.test(read('src/main/services/norm-pack-store.service.js')),
    'norm_packs(id, version, doc, status, created_by, created_at, PK(id,version)) 按需建表（schema.sql 一字不动：多一张表会让金样假钟偏移，见 DDL 文件头）');
  const kgSrc = read('src/main/services/knowledge-graph.service.js');
  const fde = JSON.parse(read('src/main/norm-packs/cmri-fde.json'));
  ok(fde.match === null && fde.teachingMode === 'flexible' && fde.ppt.defaultStyleMode === 'reference' && fde.ppt.exportTheme === null && fde.intake.pptReferences === 'required'
    && fde.units.minutesPerHour === 60 && fde.units.hoursPerSession === 2 && ['termsPerYear', 'weeksPerTerm', 'sessionsPerWeek'].every((k) => !fde.units[k])
    && fde.extraRules.length === 2 && fde.extraRules.every((r) => r.file && fs.existsSync(path.join(ROOT, 'prompts', r.file))),
  'cmri-fde.json：flexible / reference / 导出主题空 / 参考必传 / units 只有 60 分钟与 2 学时 / 2 条规则在 prompts/norm-packs/cmri-fde/*.md（H5）');
  const np = require(path.join(ROOT, 'src/shared/norm-pack.js'));
  ok(np.listBuiltinPacks().every((p) => p.id !== 'cmri-fde') && np.resolveNormPack({ school: '中国移动人工智能研究室', name: 'FDE 培训课' }).id === 'generic-flexible',
    'cmri-fde 不参与兼容判定：没选包的 FDE 课仍按 C1 判成 generic-flexible（判定结论零变化）');
  ok(!/学校教学规范（本校规定/.test(kgSrc) && /extra-rules-block\.md/.test(kgSrc) && /normExtraRulesOf/.test(kgSrc), '注入块标题在 prompts/norm-packs/extra-rules-block.md（H5），knowledge-graph 只经 teaching-mode.normExtraRulesOf 取规则');
  const picker = stripComments(read('src/renderer/src/v2/flow/NormPackPicker.jsx'));
  ok(/normPackListV2/.test(picker) && /normPackPreviewV2/.test(picker) && /normPackAdoptReviewedV2/.test(picker) && !/normPackApplyV2|normPackUpgradeV2|createPortal|v2-modal/.test(picker) && /NormPackPicker/.test(read('src/renderer/src/v2/flow/IntakeChecklist.jsx')) && /NormPackPicker/.test(read('src/renderer/src/v2/BasicInfoPanel.jsx')) && !/NormPackPicker/.test(read('src/renderer/src/v2/V2App.jsx')),
    'NormPackPicker：接开课向导清单 + 高级模式课程基本信息；行内无弹窗；V2App 不碰（F101）');
  const gate = JSON.parse(read('package.json')).scripts['verify:gate'];
  ok(gate.indexOf('verify-norm-pack-store.js') > gate.indexOf('verify-norm-pack.js') && gate.indexOf('verify-norm-pack.js') > gate.indexOf('verify-norm-golden.js'), 'verify:gate：norm-golden → norm-pack → norm-pack-store');
}

// ════════════════════════════════════════════════════════════════════════
// ⑥ 规范包可见性（2026-09-30 D 前拍板②）：老师侧只列 / 只许选「看得到」的包
// ════════════════════════════════════════════════════════════════════════
async function partVisibility() {
  console.log('\n⑥ D 前拍板② 规范包可见性（pglite · 存取层 + 真通道）');
  const store = require(path.join(ROOT, 'src/main/services/norm-pack-store.service.js'));
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  const Pg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
  const builtin = Object.fromEntries(['gztextile', 'generic-flexible', 'cmri-fde'].map((id) => [id, JSON.parse(read(`src/main/norm-packs/${id}.json`))]));
  ok(JSON.stringify(builtin.gztextile.visibleTo) === '["广州市纺织服装职业学校"]' && JSON.stringify(builtin['generic-flexible'].visibleTo) === '["*"]' && JSON.stringify(builtin['cmri-fde'].visibleTo) === '["中国移动人工智能研究室"]'
    && Object.values(builtin).every((p) => p.version === 1), '内置包补 visibleTo：广纺织 = 本校 / 通用 = * / cmri-fde = 中国移动人工智能研究室（版本号不涨：可见性不改课程行为）');
  await store.createPack({ id: 'vis-a', name: '甲校专用包', teachingMode: 'flexible', visibleTo: ['甲校'] }, { createdBy: 'YK-ADMIN' });
  await store.createPack({ id: 'vis-t', name: '租户专用包', teachingMode: 'flexible', visibleTo: ['YK-TENANT-9'] }, { createdBy: 'YK-ADMIN' });
  await store.createPack({ id: 'vis-none', name: '未开放包', teachingMode: 'flexible' }, { createdBy: 'YK-ADMIN' });
  const ids = async (viewer) => (await store.listVisibleFor(viewer)).map((p) => p.id).filter((id) => ['gztextile', 'generic-flexible', 'cmri-fde', 'vis-a', 'vis-t', 'vis-none'].includes(id)).join(',');
  const cases = [
    [{ school: '甲校' }, 'generic-flexible,vis-a', '甲校：通用 + 本校包'],
    [{ school: '乙校' }, 'generic-flexible', '乙校：只有通用包（看不到甲校包名）'],
    [{ school: '广州市纺织服装职业学校' }, 'gztextile,generic-flexible', '广纺织：广纺织包 + 通用'],
    [{ school: '广州纺校' }, 'gztextile,generic-flexible', '广纺织存量别名「广州纺校」：命中本包学校正则也可见'],
    [{ school: '', tenant: '' }, 'generic-flexible', '学校空（课程名是服装课也不看）：只有通用'],
    [{ school: '中国移动人工智能研究室' }, 'generic-flexible,cmri-fde', '中国移动：通用 + cmri-fde'],
    [{ school: '乙校', tenant: 'YK-TENANT-9' }, 'generic-flexible,vis-t', '租户 id 在 visibleTo 里：可见'],
    [{ school: '乙校', selectedId: 'cmri-fde' }, 'generic-flexible,cmri-fde', '已选用 cmri-fde（不在 visibleTo 里）：一律可见（便于升级）'],
    [{ school: '乙校', selectedId: 'vis-none' }, 'generic-flexible,vis-none', '已选用「未开放包」：可见'],
  ];
  for (const [viewer, want, label] of cases) { const got = await ids(viewer); ok(got === want, `${label} → ${got}`); }
  const all = await store.listAll();
  ok(all.find((p) => p.id === 'vis-none').visibleTo.length === 0 && all.find((p) => p.id === 'vis-a').visibleTo[0] === '甲校' && all.find((p) => p.id === 'cmri-fde').visibleTo[0] === '中国移动人工智能研究室',
    'visibleTo 空 = 仅平台管理员可见：管理员 listAll 列得到并带 visibleTo；老师列表（上面各例）一个都没有');
  const sel = await store.listVisibleFor({ school: '乙校' });
  ok(sel.every((p) => !('visibleTo' in p)), '老师侧列表不回 visibleTo 名单');
  const errs = store.validateDoc({ id: 'vis-b', name: 'x', teachingMode: 'flexible', visibleTo: ['a'.repeat(81)] });
  const ok2 = store.validateDoc({ id: 'vis-b', name: 'x', teachingMode: 'flexible', visibleTo: '甲校、乙校，甲校\nYK-1' });
  ok(!errs.ok && /超过 80 字/.test(errs.errors.join()) && ok2.ok && JSON.stringify(ok2.doc.visibleTo) === '["甲校","乙校","YK-1"]', 'visibleTo 校验：数组或逗号 / 顿号 / 换行分隔都收，去空去重；单项超 80 字拒收');
  // 真通道：老师侧 v2:normPackList / v2:normPackApply（经 _registry 注册的 handler，按当前租户 + 课程学校判）
  const reg = new Map();
  require(path.join(ROOT, 'src/main/ipc/v2/norm-pack.handlers.js')).register({ handle: (ch, fn) => reg.set(ch, fn) }, () => ({ db: Pg.fromTenant('vis-tenant') }));
  const db = Pg.fromTenant('vis-tenant');
  const nbA = await db.createNotebook({ name: '甲校课', school: '甲校', totalHours: 4 });
  const nbB = await db.createNotebook({ name: '乙校课', school: '乙校', totalHours: 4 });
  const L = async (nbId) => { const r = await reg.get('v2:normPackList')({}, { notebookId: nbId }); return r.success ? r.data.packs.map((p) => p.id) : ['ERR:' + r.error]; };
  const schools = require('../src/main/services/school-assets.service');
  const before = await L(nbA.id);
  ok(!before.includes('vis-a'), '自行填写学校名不构成服务器规则访问授权');
  await schools.provisionOrganization('platform-admin', { id: 'vis-school-a', name: '甲校' });
  await schools.provisionMember('platform-admin', { organizationId: 'vis-school-a', tenant: db.tenant, role: 'teacher', active: true, expectedRevision: 0 });
  const foreignDb = Pg.fromTenant('vis-outsider');
  const foreignNb = await foreignDb.createNotebook({ name: '冒用甲校名称的课', school: '甲校' });
  const foreignReg = new Map();
  require('../src/main/ipc/v2/norm-pack.handlers').register({ handle: (ch, fn) => foreignReg.set(ch, fn) }, () => ({ db: foreignDb }));
  const la = await L(nbA.id); const lb = (await foreignReg.get('v2:normPackList')({}, { notebookId: foreignNb.id })).data.packs.map(p => p.id);
  ok(la.includes('vis-a') && !lb.includes('vis-a') && !JSON.stringify(lb).includes('甲校'), `v2:normPackList：甲校课看得到「甲校专用包」、乙校课看不到（${lb.join(' / ')}）`);
  const steal = await foreignReg.get('v2:normPackApply')({}, { notebookId: foreignNb.id, id: 'vis-a' });
  ok(steal.success === false && steal.code === 'PACK_NOT_FOUND' && !/甲校/.test(steal.error), '乙校课按 id 硬选甲校包 → PACK_NOT_FOUND（与不存在同一句，不带包名）');
  const minePreview = await reg.get('v2:normPackPreview')({}, { notebookId: nbA.id, id: 'vis-a', mode: 'apply' });
  const mine = await reg.get('v2:normPackApply')({}, { notebookId: nbA.id, ...minePreview.data.to, receipt: minePreview.data.receipt });
  const nbA2 = await db.getNotebookById(nbA.id);
  ok(mine.success && nbA2.normPackRef.id === 'vis-a' && !('visibleTo' in nbA2.normPack), '甲校课选甲校包 → 成功；课程快照里不留 visibleTo 名单');
  // Bound history is preserved, but it does not grant access to a restricted new version.
  await store.createPack({ id: 'vis-a', name: '甲校专用包', teachingMode: 'flexible', visibleTo: ['丙校'] }, { createdBy: 'YK-ADMIN' });
  const la2 = (await reg.get('v2:normPackList')({}, { notebookId: nbA.id })).data.packs.find((p) => p.id === 'vis-a');
  const upPreview = await reg.get('v2:normPackPreview')({}, { notebookId: nbA.id, mode: 'upgrade' });
  ok(!la2 && upPreview.code === 'PACK_NOT_FOUND' && (await db.getNotebookById(nbA.id)).normPackRef.version === 1,
    '新版收窄授权：不列出、不允许升级；课程保留原规则快照');
  const noNb = await reg.get('v2:normPackList')({}, {});
  ok(noNb.success && noNb.data.packs.map((p) => p.id).join() === 'generic-flexible', '不带 notebookId（没有课程上下文、租户不在任何 visibleTo 里）→ 只有通用包');
  ok(tm.normPackVisibility === require(path.join(ROOT, 'src/shared/norm-pack.js')).packVisibility && !/new RegExp|schoolPattern/.test(read('src/main/services/norm-pack-store.service.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')),
    '单一判定入口：可见性只在 shared/norm-pack.packVisibility（经 teaching-mode 门面）；存取层不自写学校正则');
}

(async () => {
  console.log('═══ verify-norm-pack-store · 课程会话重构 C2 + C3 ═══');
  partStatic();
  partCapture();
  await partStore();
  await partHttp();
  await partVisibility();
  partWiring();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { await require(path.join(ROOT, 'src/main/database/db-pg.js')).closeAll(); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
