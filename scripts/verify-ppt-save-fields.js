#!/usr/bin/env node
/**
 * verify-ppt-save-fields.js — 课件页保存白名单补漏（2026-10-01 老师拍板「修」）
 *
 * 缺陷：src/main/index.js · normalizePptPage（保存 / 确认 / 读回课件都经它）是白名单重建，生成端写的
 *   diagram（步骤页流程图结构化数据）/ imageCaption（图注）/ compositeImagePath（合成整页图）/
 *   sourceDesignSection / _coverageFix 一过就丢——步骤页的 diagram 没了，批量配图不再代码渲染流程图。
 *
 *   ① 纯规则（从源码切出真函数）：五个字段保留；没值不带键（旧页形状不变）；类型不对丢弃 + warn、不抛错；故意不收的字段仍不收
 *   ② 静态比对：从生成端源码扫出课件页会写的全部字段（管线页详情 / 兜底页 / 旧单阶段管线 / 出图回传 / 配图写回 /
 *      补漏 / 条数改写 / 单页重生 / 两份页详情 prompt 的输出 JSON / 前端精修与合成），每个字段必须「进白名单」或
 *      「在下方 DROPPED 台账里写明为什么不收」——以后新增生成字段没进白名单即挂
 *   ③ 真 boot（pglite 内存库 + 真 handler）：带五个字段的页 → v2:savePptStage → 库里在 → v2:getPptStageData 读回在 →
 *      v2:confirmPptStage（用读回的页，即页面真实发回的形状）→ 库里在 → ppt:exportCourse 交给导出器的页在；
 *      坏类型 diagram 保存成功、该字段丢弃、其余字段照留
 *   ④ 出图入口拿得到 diagram：批量配图（v2:generatePptPageCandidates，不带 respectImagePrompt）对 diagram 页进代码渲染分支
 *      （渲染器打桩）；出新图时回传的页把旧合成图置空；2026-10-01 接通后：真渲染器出代码渲染 PNG（本机无 chromium 则报原因回落文生图），
 *      详测见 verify-diagram-render
 *   ⑤ 单页重生：AI 没给 diagram / 合成图 → 置空（防「新文字配旧流程图」被条数检查当真）；提示词变了图注置空；AI 给了就用 AI 的
 *   ⑥ 单一实现：白名单只在 index.js 一处；别处不另写一套页规整
 *   ⑦ 变异自证：改动前（HEAD~ 冻结的旧函数体）→ ①③ 的核心断言必须复现老师现象；去掉任一字段 → ② 必挂
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ── 故意不收的字段（台账）：生成端会写、但不该落库。新增条目必须写理由。──
const DROPPED = {
  editDraft: '单页候选由图库操作写入，普通保存从服务器合并，禁止客户端凭旧页面改写候选',
  _lessonNumber: '读侧按产物 metadata.lessonNumber 现打的视图标签；保存 / 确认靠原始 payload 上的标签做反污染过滤与按节拆分，落库会把陈旧标签写进单节产物（2026-08 聚合污染同族）',
  _hollow: '管线内空心页标记，只在本次生成计 failedCount（批量判需重试）；落库后无人读',
  _lineageMaterials: '管线内素材输入，生成 handler 转成签名凭据后从响应中删除',
  _generateError: '管线内兜底页标记，同上（只计 failedCount）',
  imageDataUri: '旧版内联 base64 大字段（多 MB），image-batch-run 列为 HEAVY；配图以 imagePath / imageUrl 落库',
  _factsFix: 'AI 补漏 rewrite 的来源戳；复核 / 前端 / 知识图谱都不读（知识图谱只认 _coverageFix）',
};
const NEWLY_KEPT = ['diagram', 'imageCaption', 'compositeImagePath', 'sourceDesignSection', '_coverageFix'];

// ── 从源码切出真 normalizePptPage（与 verify-ppt-count-consistency 同法）──
function sliceNormalize(src) {
  const a = src.indexOf('function normalizePptPage('); const b = src.indexOf('function normalizePptStagePayload');
  if (a < 0 || b < 0) throw new Error('index.js 里找不到 normalizePptPage');
  // eslint-disable-next-line no-eval
  return eval(`(${src.slice(a, b).trim()})`);
}
const PPT_FIXED_IMAGE_MODEL = 'seedream';   // 被切出函数引用的模块常量（值不参与断言）
// 2026-10-01：被切出的 normalizePptPage 末尾调 applyDiagramNeedImage（老师拍板 D，判定唯一入口在 diagram-renderer）——eval 上下文里同名提供真函数
const { applyDiagramNeedImage } = require(path.join(ROOT, 'src/main/services/diagram-renderer.service.js')); // eslint-disable-line no-unused-vars
const normalizePptPage = sliceNormalize(read('src/main/index.js'));
// 改动前的函数体（变异自证用）：取合并基 main 上的 index.js；取不到就用内置的最小旧形状
let normalizeBefore = null;
try {
  const { execSync } = require('child_process');
  const base = execSync('git merge-base HEAD origin/main', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  const old = execSync(`git show ${base}:src/main/index.js`, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }).toString();
  if (!/\.\.\.extras/.test(old)) normalizeBefore = sliceNormalize(old);
} catch (_) { /* 无 git / 无 origin：跳过需要旧函数的变异项 */ }

const DIAGRAM = () => ({ diagramType: 'flowchart', title: '缝制四步', steps: [{ title: '裁片核对', desc: '' }, { title: '平缝合片', desc: '' }, { title: '锁边', desc: '' }, { title: '熨烫整理', desc: '' }] });
const COVFIX = () => ({ insertedAt: '2026-10-01T00:00:00.000Z', coversKp: ['平缝机安全操作'], afterPageNumber: 2 });
const FULL = (over = {}) => ({
  id: 'ppt-page-3', pageNumber: 3, pageType: '操作步骤', title: '平缝四步操作', subtitle: '实训任务', layoutType: 'diagram-center',
  keyContent: ['裁片核对：对照样板检查裁片数量', '平缝合片：针距 3mm 匀速送布', '锁边：防止毛边脱散', '熨烫整理：缝份分烫'],
  imagePrompt: '', needImage: true, sourceSection: 'phases.创-实操',
  diagram: DIAGRAM(), imageCaption: '平缝操作四步流程', compositeImagePath: '/srv/comp/p3.png', sourceDesignSection: 'phases.创-实操', _coverageFix: COVFIX(),
  ...over,
});

function captureWarn(fn) {
  const orig = console.warn; const msgs = [];
  console.warn = (...a) => msgs.push(a.join(' '));
  let out; let thrown = null;
  try { out = fn(); } catch (e) { thrown = e; } finally { console.warn = orig; }
  return { out, msgs, thrown };
}

function partRules() {
  console.log('\n① 纯规则（真 normalizePptPage）');
  const n = normalizePptPage(FULL(), 2);
  ok(JSON.stringify(n.diagram) === JSON.stringify(DIAGRAM()), 'diagram（步骤页流程图结构化数据）原样保留');
  ok(n.imageCaption === '平缝操作四步流程', 'imageCaption（图注）保留');
  ok(n.compositeImagePath === '/srv/comp/p3.png', 'compositeImagePath（合成整页图）保留');
  ok(n.sourceDesignSection === 'phases.创-实操', 'sourceDesignSection 保留');
  ok(JSON.stringify(n._coverageFix) === JSON.stringify(COVFIX()), '_coverageFix（补漏角标）保留');
  const bare = normalizePptPage({ id: 'p', title: 't' }, 0);
  ok(NEWLY_KEPT.every((k) => !(k in bare)), '没值的页不多出这五个键（旧页形状不变）');
  const empty = normalizePptPage({ id: 'p', title: 't', diagram: null, imageCaption: '', compositeImagePath: '   ', sourceDesignSection: '', _coverageFix: undefined }, 0);
  ok(NEWLY_KEPT.every((k) => !(k in empty)), 'null / 空串 / 纯空白 → 不带键（单页重生显式置空 = 清掉）');
  for (const [label, bad] of [['字符串', 'flowchart: a→b'], ['数组', [{ title: 'a' }]], ['数字', 3], ['布尔', true]]) {
    const r = captureWarn(() => normalizePptPage(FULL({ diagram: bad }), 2));
    ok(!r.thrown && r.out && !('diagram' in r.out) && r.out.imageCaption === '平缝操作四步流程' && r.msgs.some((m) => /diagram 类型不对/.test(m)), `坏类型 diagram（${label}）→ 丢弃 + warn、不抛错、其余字段照留`);
  }
  const r2 = captureWarn(() => normalizePptPage(FULL({ imageCaption: 42, compositeImagePath: { p: 1 }, _coverageFix: ['x'] }), 2));
  ok(!r2.thrown && !('imageCaption' in r2.out) && !('compositeImagePath' in r2.out) && !('_coverageFix' in r2.out) && r2.msgs.length === 3, '坏类型 图注 / 合成图 / 补漏角标 → 各自丢弃 + warn（3 条）、不抛错');
  const quiet = captureWarn(() => normalizePptPage({ id: 'p', diagram: null }, 0));
  ok(quiet.msgs.length === 0, 'diagram: null 是正常的「没有」，不 warn');
  const dropped = normalizePptPage(FULL({ _lessonNumber: 3, _hollow: true, _generateError: 'x', imageDataUri: 'data:image/png;base64,AAAA', _factsFix: { at: 'x' }, _regen: true }), 2);
  ok(Object.keys(DROPPED).every((k) => !(k in dropped)) && !('_regen' in dropped), '台账里故意不收的字段仍不收（视图标签 / 管线内标记 / base64 大字段 / 无人读的戳 / 前端面板状态）');
  ok(Array.isArray(dropped.keyContent) && dropped.keyContent.length === 4 && dropped.layoutType === 'diagram-center', '原有白名单字段不受影响');
}

// ── 静态：对象字面量顶层键（跳过字符串 / 模板 / 注释；展开 ... 不算）──
function literalKeysAt(src, i) {
  if (src[i] !== '{') throw new Error('literalKeysAt: 不是 {');
  const keys = []; let depth = 0; let j = i; let expectKey = false;
  const isId = (c) => /[A-Za-z0-9_$]/.test(c);
  while (j < src.length) {
    const c = src[j];
    if (c === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); if (j < 0) break; continue; }
    if (c === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j) + 2; continue; }
    if (c === '\'' || c === '"' || c === '`') {
      const q = c; j += 1;
      while (j < src.length && src[j] !== q) { if (src[j] === '\\') j += 1; j += 1; }
      j += 1; expectKey = false; continue;
    }
    if (c === '{' || c === '(' || c === '[') { depth += 1; if (depth === 1) expectKey = true; j += 1; continue; }
    if (c === '}' || c === ')' || c === ']') { depth -= 1; j += 1; if (depth === 0) break; continue; }
    if (depth === 1 && c === ',') { expectKey = true; j += 1; continue; }
    if (depth === 1 && expectKey && /\s/.test(c)) { j += 1; continue; }
    if (depth === 1 && expectKey) {
      expectKey = false;
      if (src.startsWith('...', j)) { j += 3; continue; }
      if (isId(c)) {
        let k = j; while (k < src.length && isId(src[k])) k += 1;
        const name = src.slice(j, k); let m = k; while (/\s/.test(src[m])) m += 1;
        if (src[m] === ':' || src[m] === ',' || src[m] === '}') keys.push(name);
        j = k; continue;
      }
    }
    j += 1;
  }
  return keys;
}
const after = (src, anchor, needle, from = 0) => {
  const a = src.indexOf(anchor, from); if (a < 0) throw new Error(`锚点没找到：${anchor}`);
  const b = src.indexOf(needle, a); if (b < 0) throw new Error(`锚点后没找到：${needle}`);
  return b + needle.length - 1;   // 指向 {
};
const promptOutputKeys = (rel) => [...read(rel).matchAll(/^ {2}"([A-Za-z_]\w*)":/gm)].map((m) => m[1]);

function generatorFields() {
  const out = new Map();   // field → [来源]
  const add = (src, keys) => keys.forEach((k) => { if (!out.has(k)) out.set(k, []); out.get(k).push(src); });
  const pipe = read('src/main/script/ppt-pipeline-v2.js');
  add('管线页详情 generateOnePageDetail', literalKeysAt(pipe, after(pipe, 'usedImageMotifs.add(', 'return {')));
  add('管线兜底页', literalKeysAt(pipe, after(pipe, 'const fallbackLayout = defaultLayoutTypeFor', 'return {')));
  add('管线就地标记', [...pipe.matchAll(/\bdetail\.(\w+)\s*=(?!=)/g)].map((m) => m[1]));
  add('管线 prevPages 合并 / 页号', [...pipe.matchAll(/\bp\.(\w+)\s*=(?!=)/g)].map((m) => m[1]));
  const v1 = read('src/main/script/ppt-plan-generator.js');
  add('旧单阶段管线', literalKeysAt(v1, v1.lastIndexOf('return {', v1.indexOf('id: resolvedId')) + 'return '.length));
  const rt = read('src/main/v2/runtime.js');
  const cand = rt.indexOf('    generatePptPageCandidates(payload = {}) {');
  add('出图回传页 generatePptPageCandidates', literalKeysAt(rt, after(rt, 'referenceUsed = { scope:', 'page: {', cand)));
  const wbSrc = read('src/main/services/ppt-page-writeback.service.js');
  add('配图写回 patchPptPage', [...(wbSrc.match(/const IMAGE_FIELDS = \[([^\]]*)\]/) || ['', ''])[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).concat(/\[\.\.\.IMAGE_FIELDS, 'imagePrompt'\]/.test(wbSrc) ? ['imagePrompt'] : []));
  const ibr = read('src/main/ipc/v2/image-batch-run.handlers.js');
  add('配图运行单写回补丁', literalKeysAt(ibr, after(ibr, 'writeback.patchPptPage(db,', 'patch: {')));
  const cov = read('src/main/services/ppt-coverage-fix.service.js');
  add('AI 补漏 applyOps', [...cov.matchAll(/\bp\.(\w+)\s*=(?!=)/g)].map((m) => m[1]));
  add('AI 补漏新页', literalKeysAt(cov, after(cov, 'const id = `ppt-kfix-', 'const page = {')));
  add('配图写回 / 合成图作废（就地改页）', [...wbSrc.matchAll(/\bp\.(\w+)\s*=(?!=)/g)].map((m) => m[1]));
  add('条数一致改写', [...read('src/shared/ppt-count-consistency.js').matchAll(/\bq\.(\w+)\s*=(?!=)/g)].map((m) => m[1]));
  const ph = read('src/main/ipc/v2/ppt.handlers.js');
  add('单页重生', [...ph.matchAll(/\bmerged\.(\w+)\s*=(?!=)/g)].map((m) => m[1]));
  add('页详情 prompt 输出（广纺织原件）', promptOutputKeys('prompts/ppt-page-detail.md'));
  add('页详情 prompt 输出（flexible 副本）', promptOutputKeys('prompts/ppt-page-detail-flexible.md'));
  add('单页重生 prompt 输出', promptOutputKeys('prompts/ppt-page-regenerate.md'));
  for (const f of ['src/main/ipc/v2/batch-step.handlers.js', 'src/main/ipc/v2/autopath.handlers.js']) {
    add(`批量/目标直达 ${path.basename(f)}`, [...read(f).matchAll(/\{\s*\.\.\.p,\s*(\w+)\s*:/g)].map((m) => m[1]));
  }
  const ps = read('src/renderer/src/v2/PptStage.jsx');
  add('前端精修 updateCurrentPage', [...ps.matchAll(/updateCurrentPage\(\{([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(?:^|,)\s*(\w+)\s*:/g)].map((x) => x[1])));
  const app = read('src/renderer/src/v2/V2App.jsx');
  // 只认 pptPages.map(x => … { ...x, 字段: … }) 里的页（同文件里别的 { ...item, state: } 是其它对象）
  add('前端合成 / 批量配图', [...app.matchAll(/pptPages\.map\(\s*\(?(\w+)\)?\s*=>[\s\S]{0,240}?\{\s*\.\.\.\1\s*,\s*(\w+)\s*:/g)].map((m) => m[2]));
  const sh = read('src/renderer/src/v2/stage-helpers.js');
  add('前端按讲稿建页 buildSectionPage', literalKeysAt(sh, after(sh, 'function buildSectionPage(', 'const page = {')));
  return out;
}

function inWhitelist(field) {
  const sample = { animationMetadata: { mode: 'steps', frames: 24 }, courseTheme: { confirmed: true }, referenceReceipt: { status: '待核对' }, diagram: DIAGRAM(), _coverageFix: COVFIX(), _compositeStale: { path: '/c.png', fields: ['title'] }, countFix: [{ field: 'subtitle', from: 3, to: 4 }], exercises: [], keyContent: ['a'],
    _designFix: ['x'], _designReview: ['x'],   // 2026-10-04 管线直接写 _designFix（副标题删无据数字）：白名单只收数组，探针用数组形态

    // 2026-10-01 成品保真 E / D：imageSource 只收 'diagram'（配图是代码渲染流程图）、_needImageAuto 只收 'diagram'（自动需要配图只判一次的标记）——探针用合法值
    imageSource: 'diagram', _needImageAuto: 'diagram' };
  const probe = { id: 'probe', [field]: Object.prototype.hasOwnProperty.call(sample, field) ? sample[field] : 'v' };
  const r = captureWarn(() => normalizePptPage(probe, 0));
  return Boolean(r.out) && Object.prototype.hasOwnProperty.call(r.out, field);
}

function partStatic(whitelistFn = inWhitelist, tag = '') {
  const gen = generatorFields();
  const fields = [...gen.keys()];
  const missing = fields.filter((f) => !whitelistFn(f) && !Object.prototype.hasOwnProperty.call(DROPPED, f));
  if (!tag) {
    console.log('\n② 静态比对：生成端字段 ⊆ 白名单 ∪ 故意不收台账');
    ok(fields.length >= 35 && NEWLY_KEPT.every((k) => gen.has(k)) && gen.has('_lessonNumber') && gen.has('countFix'), `从 ${new Set([...gen.values()].flat()).size} 处生成端扫出 ${fields.length} 个页字段（含本次补漏的五个 + 视图标签 + 条数记录，扫描器没在空转）`);
    ok(missing.length === 0, `每个生成字段都进了白名单或在台账里写明不收${missing.length ? '；未处理：' + missing.map((f) => `${f}（来自 ${gen.get(f).join(' / ')}）`).join('；') : ''}`);
    const stale = Object.keys(DROPPED).filter((k) => !gen.has(k));
    ok(stale.length === 0, `台账没有陈旧条目（每条都还有生成端在写）${stale.length ? '：' + stale.join('、') : ''}`);
    ok(Object.keys(DROPPED).every((k) => !inWhitelist(k)), '台账里的字段确实不在白名单（台账与白名单不打架）');
  }
  return missing;
}

// ── ③④⑤ 真 boot ──
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-savefields-data-'));
process.env.YUKE_DATA_ROOT = DATA;
process.env.YUKE_VECTOR_RETRIEVAL = '0';
process.env.YUKE_PG_URL = 'pglite://memory';
delete process.env.YUKE_DEV_ACCOUNTING; delete process.env.YUKE_CREDIT_METER;
const quietLog = { log: console.log, warn: console.warn, info: console.info, error: console.error };
const mute = () => { console.log = () => {}; console.warn = () => {}; console.info = () => {}; console.error = () => {}; };
const unmute = () => Object.assign(console, quietLog);

let shim; let ctx; const exported = []; const imgCalls = { render: 0, t2i: 0 };
let fakeAi = () => '{}';
let realRenderDiagram = null; let IGS = null;
function bootServer() {
  const exportMod = require(path.join(ROOT, 'src/main/export/ppt.js'));
  exportMod.exportCoursePpt = async (args) => { exported.push(args.pptPages); fs.writeFileSync(args.outputPath, 'stub'); return args.outputPath; };
  const { ImageGeneratorService } = require(path.join(ROOT, 'src/main/services/image-generator.service.js'));
  const fakeImg = (kind) => async function fake() {
    imgCalls[kind] += 1;
    const p = path.join(DATA, `${kind}-${imgCalls[kind]}.png`); fs.writeFileSync(p, 'png');
    return { taskId: 't', promptFinal: kind, model: kind === 'render' ? 'diagram-render' : 'seedream', sceneType: 'ppt', imagePath: p, imageUrl: '', resourceId: null };
  };
  realRenderDiagram = ImageGeneratorService.prototype.renderDiagram;
  IGS = ImageGeneratorService;
  ImageGeneratorService.prototype.renderDiagram = fakeImg('render');
  ImageGeneratorService.prototype.generateImage = fakeImg('t2i');
  global.fetch = async (url, init = {}) => {
    let body = {}; try { body = JSON.parse(init.body || '{}'); } catch (_) { body = {}; }
    if (!/\/chat\/completions/.test(String(url))) return { ok: false, status: 404, json: async () => ({}), text: async () => 'blocked' };
    const payload = { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: String(fakeAi(body)) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
  const boot = require(path.join(ROOT, 'src/server/boot.js'));
  shim = require(path.join(ROOT, 'src/server/electron-shim.js'));
  ctx = require(path.join(ROOT, 'src/server/context.js'));
  mute();
  try { boot.install({ adminCodes: new Set(['YK-SAVEFIELDS-ADMIN']) }); } finally { unmute(); }
}
const T = 'YK-SAVEFIELDS-T';
// Confirmation now reads actual bytes within the test tenant, never dummy absolute server paths.
function fixtureImage(name) {
  const folder=ctx.userPaths(T).root;
  fs.mkdirSync(folder,{recursive:true});
  const file=path.join(folder,name+'.png');
  if(!fs.existsSync(file))fs.writeFileSync(file,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRz8AAAAASUVORK5CYII=','base64'));
  return file;
}
const call = (ch, ...args) => ctx.runAs({ userId: T }, async () => {
  const h = shim.handlers.get(ch);
  if (!h) return { success: false, error: `通道不存在 ${ch}` };
  mute();
  try { return await h({ sender: {} }, ...args); } catch (e) { return { success: false, error: `throw: ${e && e.message}` }; } finally { unmute(); }
});
const dbq = (fn) => ctx.runAs({ userId: T }, () => fn(shim.dbFor(T)));
async function storedPages(nb, ln) {
  const wb = require(path.join(ROOT, 'src/main/services/ppt-page-writeback.service.js'));
  return dbq(async (db) => { const a = await wb.outlineFor(db, nb, ln); const c = a && a.content; return { art: a, pages: (c && (c.pptPages || c.pages)) || [] }; });
}
const LESSON = () => [
  { id: 'ppt-page-1', pageNumber: 1, pageType: '封面', title: '第1节 平缝基础', subtitle: '服装缝制', summary: '本节学平缝', keyContent: ['认识平缝机', '完成一条直线缝'], imagePrompt: '明亮的服装实训室里整齐摆放着工业平缝机', needImage: true, sourceSection: 'lessonMeta', imageCaption: '服装实训室一角', sourceDesignSection: 'lessonMeta' },
  { id: 'ppt-page-2', pageNumber: 2, pageType: '知识讲解', title: '平缝机结构', subtitle: '五大部件', summary: '认识结构', keyContent: ['机头', '台板', '电机', '压脚', '送布牙'], imagePrompt: '工作台上一台工业平缝机的侧面特写', needImage: true, sourceSection: 'keyPoints', compositeImagePath: '/srv/comp/p2.png', imagePath: fixtureImage('p2') },
  FULL({ summary: '四步操作', imagePrompt: '' }),
];
const same = (a, b) => require('util').isDeepStrictEqual(a, b);   // 库是 jsonb，键序会变：按值比
const has5 = (p) => Boolean(p) && same(p.diagram, DIAGRAM()) && p.imageCaption === '平缝操作四步流程' && p.compositeImagePath === '/srv/comp/p3.png' && p.sourceDesignSection === 'phases.创-实操' && same(p._coverageFix, COVFIX());

async function partRoundTrip() {
  console.log('\n③ 真 boot：保存 → 读回 → 确认 → 导出');
  const nb = Number((await dbq((db) => db.createNotebook({ name: '服装缝制基础', school: '某职业技术学院', totalHours: 4, minutesPerHour: 45 }))).id);
  const fixture = require('./deploy/fixtures/nightly-ppt-references.json');
  const referenceCourse = Number((await dbq(db => db.createNotebook({name:'多份参考回读测试'}))).id);
  const refs = [...Array.from({length: 27}, (_, i) => ({ _rid: 'body-'+i, purpose:'content', confirmed:true, content:'第'+i+'份参考正文' })), ...fixture];
  const saved = await call('v2:savePptReferences', { notebookId: referenceCourse, externalReferences: refs });
  const stored = await dbq(db => db.getWorkflowState(referenceCourse));
  ok(saved.success && saved.data.count === refs.length && stored.pptExternalReferences.length === refs.length, '超过20份参考仍全部持久保存');
  const gate = await dbq(db => require('../src/main/services/ppt-reference-gate.service').checkPptReferenceGate(db,referenceCourse));
  ok(gate.ok && gate.refs.some(r => r.purpose === 'imageStyle' && r.confirmed), '重新读取后仍识别列表末尾的已确认配图风格');
  await call('v2:savePptReferences', { notebookId: nb, externalReferences: fixture });
  const LC = { lessonNumber: 1, topic: '平缝基础', totalHours: 2 };
  let r = await call('v2:savePptStage', { notebookId: nb, pptPages: LESSON(), lessonContext: LC, templateKey: 'pro_minimalist' });
  let s = await storedPages(nb, 1);
  ok(r.success && s.pages.length === 3, `v2:savePptStage 落库 3 页${r.success ? '' : '：' + r.error}`);
  ok(has5(s.pages[2]), '保存后库里第 3 页 diagram / 图注 / 合成图 / sourceDesignSection / 补漏角标都在');
  ok(s.pages[0].imageCaption === '服装实训室一角' && s.pages[1].compositeImagePath === '/srv/comp/p2.png', '别的页各自带的图注 / 合成图也在');
  const g = await call('v2:getPptStageData', nb);
  const back = ((g && g.data && g.data.pptData && g.data.pptData.pptPages) || []);
  ok(back.length === 3 && has5(back[2]) && back[2]._lessonNumber === 1, '页面读回（v2:getPptStageData）的页带着五个字段（+ 读侧现打的节次标签）');
  r = await call('v2:confirmPptStage', { notebookId: nb, pptPages: back, lessonContext: LC, templateKey: 'pro_minimalist' });
  s = await storedPages(nb, 1);
  ok(r.success, `v2:confirmPptStage（用读回的页 = 页面真实发回的形状）成功${r.success ? '' : '：' + r.error}`);
  ok(s.art && s.art.confirmed === true && has5(s.pages[2]), '确认后库里仍在，产物已确认');
  ok(s.pages.every((p) => !('_lessonNumber' in p)), '视图标签 _lessonNumber 没被写进库（台账口径）');
  exported.length = 0;
  const g2 = await call('v2:getPptStageData', nb);
  const ex = await call('ppt:exportCourse', { notebookId: nb, templateKey: 'pro_minimalist', pptPages: g2.data.pptData.pptPages, exportLessonNumber: 1 });
  const got = exported[0] || [];
  ok(exported.length === 1, `导出走到写文件这一步${exported.length ? '' : '（实际：' + JSON.stringify(ex).slice(0, 160) + '）'}`);
  ok(got.length === 3 && has5(got[2]) && got[1].compositeImagePath === '/srv/comp/p2.png', '交给导出器的页带 diagram / 图注 / 合成图（导出优先嵌合成图）');

  // The page assistant writes independently while an older preview tab remains open.
  const layout = {fontScale:1.2,imagePlacement:'right',revision:'approved-image-2'};
  const extra = {imagePath:fixtureImage('extra-p2'),provider:'ark'};
  await dbq(async db => {
    const art=s.art;
    const updated=s.pages.map((p,i) => i===1 ? {...p,teacherLayout:layout,extraIllustration:extra,editDraft:{id:'candidate-next'}} : p);
    await db.updateArtifact(art.id,{content:{...art.content,pages:LESSON(),pptPages:updated}});
  });
  const readArt=await call('v2:getPptStageData',nb);
  ok(same(readArt.data.pptData.pptPages[1].extraIllustration,extra) && same(readArt.data.pptData.pptPages[1].teacherLayout,layout),'重新进入课件按当前 pptPages 回读已采用的附图和版式');
  const staleSave=await call('v2:savePptStage',{notebookId:nb,pptPages:back,lessonContext:LC});
  const afterSave=await storedPages(nb,1);
  ok(staleSave.success && same(afterSave.pages[1].extraIllustration,extra) && same(afterSave.pages[1].teacherLayout,layout) && afterSave.pages[1].editDraft?.id==='candidate-next','旧标签页再次保存保留服务器的正式版和待审候选');
  const staleConfirm=await call('v2:confirmPptStage',{notebookId:nb,pptPages:back,lessonContext:LC});
  const afterConfirm=await storedPages(nb,1);
  ok(!staleConfirm.success && same(afterConfirm.pages[1].extraIllustration,extra) && afterConfirm.pages[1].editDraft?.id==='candidate-next','旧页无法确认缺少版本和预览的候选，已采用插图和待处理记录都保留');
  console.log('\n③b 坏类型 diagram 走保存');
  const badPages = LESSON().map((p, i) => (i === 2 ? { ...p, diagram: 'flowchart: 裁片→平缝→锁边→熨烫' } : p));
  r = await call('v2:savePptStage', { notebookId: nb, pptPages: badPages, lessonContext: LC, templateKey: 'pro_minimalist' });
  s = await storedPages(nb, 1);
  ok(r.success && s.pages.length === 3 && !('diagram' in s.pages[2]), `坏类型 diagram：保存成功、该字段丢弃${r.success ? '' : '：' + r.error}`);
  ok(s.pages[2].imageCaption === '平缝操作四步流程' && s.pages[2].compositeImagePath === '/srv/comp/p3.png' && s.pages[2].keyContent.length === 4, '坏类型 diagram：同页其余字段照留');
  return nb;
}

async function partVisualReview(nb) {
  const vr=require('../src/shared/ppt-visual-review');
  await dbq(db=>db.upsertWorkflowState(nb,{visualWorld:{mode:'course',anchors:[{term:'平缝机',kind:'实物',enabled:true,sourceId:'M1',sourceName:'教材',evidence:'平缝机',why:'核对设备结构',grounding:'direct',lessonNumbers:[1]}]}}));
  fakeAi=()=>{throw new Error('只读预检不应调用AI');};
  const ps=LESSON().map(p=>({...p,_lessonNumber:1}));
  const read=await call('v2:pptStoryboardPrompts',{notebookId:nb,lessons:[1],pages:ps,checkOnly:true});
  ok(read.success && read.data.counts.ai===2 && read.data.counts.diagram===1,'只读预检走真实handler，2张AI配图与1张代码图分开，无AI调用');
  if (!read.success) return;
  const preview=read.data.pages;
  const pending=await call('v2:generatePptPageCandidates',{notebookId:nb,page:preview[0]});
  ok(!pending.success && /核对/.test(pending.error),'真实生成入口拒绝尚未人审的画面方案');
  for (const p of preview) Object.assign(p.visualReview,{teachingUse:'核对设备和教学步骤',confirmed:true,reviewedSnapshot:vr.snapshot(p)});
  await call('v2:savePptStage',{notebookId:nb,pptPages:preview,lessonContext:{lessonNumber:1,topic:'平缝基础',totalHours:2},templateKey:'pro_minimalist'});
  const back=await call('v2:getPptStageData',nb);
  const saved=back.data.pptData.pptPages;
  ok(saved.every(vr.isReviewed),'真实保存读回保留逐页核对凭据，JSONB键序不影响有效性');
  const original=IGS.prototype.renderDiagram;const previous=imgCalls.t2i;
  IGS.prototype.renderDiagram=async()=>{throw new Error('模拟代码渲染故障');};
  const failed=await call('v2:generatePptPageCandidates',{notebookId:nb,page:saved.find(p=>p.pageNumber===3)});
  IGS.prototype.renderDiagram=original;
  ok(!failed.success && /代码图渲染失败/.test(failed.error) && imgCalls.t2i===previous,'代码图渲染失败不回退付费文生图');
  fakeAi=()=>JSON.stringify({board:[{page:1,visual:'工作台上平缝机侧面特写',concept:'设备',anchors:['平缝机']}]});
  const reordered=await call('v2:pptStoryboardPrompts',{notebookId:nb,lessons:[1],pages:ps});
  ok(reordered.success && reordered.data.counts.ai===1 && reordered.data.counts.diagram===1 && reordered.data.counts.pending===1,'重排部分返回：1AI+1代码+1待修订，遗漏不报全成功');
  ok(reordered.data.pages.find(p=>p.pageNumber===2).imagePrompt==='','未返回页旧词被清除');
  const unchanged=await call('v2:getPptStageData',nb);
  ok(unchanged.data.pptData.pptPages.every(vr.isReviewed),'重排仅候选，不自动覆盖老师已保存稿');
  fakeAi=()=>'{}';
}

async function partConsumers(nb) {
  console.log('\n④ 出图入口拿得到 diagram（渲染器打桩：只验分支，不验离屏渲染本身）');
  const g = await call('v2:getPptStageData', nb);
  await call('v2:savePptStage', { notebookId: nb, pptPages: LESSON(), lessonContext: { lessonNumber: 1, topic: '平缝基础', totalHours: 2 }, templateKey: 'pro_minimalist' });
  const g2 = await call('v2:getPptStageData', nb);
  const stepPage = g2.data.pptData.pptPages[2];
  imgCalls.render = 0; imgCalls.t2i = 0;
  let r = await call('v2:generatePptPageCandidates', { notebookId: nb, templateKey: 'pro_minimalist', courseName: '服装缝制基础', page: stepPage });
  ok(r.success && imgCalls.render === 1 && imgCalls.t2i === 0, `步骤页（读回的页，带 diagram）批量出图 → 进代码渲染分支 1 次、文生图 0 次（补漏前 diagram 在入口就被洗掉，这条分支从未走到）${r.success ? '' : '：' + r.error}`);
  const gotPage = (r.data && r.data.page) || {};
  ok(gotPage.compositeImagePath === '' && /render-/.test(String(gotPage.imagePath)), '回传页：新图路径 + 旧合成图置空（防旧合成图跟着新图落库）');
  ok(same(gotPage.diagram, DIAGRAM()), '回传页仍带 diagram（下次重出图 / 条数检查还读得到）');
  imgCalls.render = 0; imgCalls.t2i = 0;
  r = await call('v2:generatePptPageCandidates', { notebookId: nb, templateKey: 'pro_minimalist', courseName: '服装缝制基础', page: g2.data.pptData.pptPages[1] });
  ok(r.success && imgCalls.render === 0 && imgCalls.t2i >= 1, '对照：没有 diagram 的页照常文生图');
  imgCalls.render = 0; imgCalls.t2i = 0;
  r = await call('v2:generatePptPageCandidates', { notebookId: nb, templateKey: 'pro_minimalist', courseName: '服装缝制基础', page: { ...stepPage, imagePrompt: '老师手写：车间里的平缝机特写' }, respectImagePrompt: true });
  ok(r.success && imgCalls.render === 0 && imgCalls.t2i >= 1, '老师单页按钮带 respectImagePrompt + 手写提示词 → 按老师意图文生图（既有例外不变）');
  // 2026-10-01 接通（老师拍板 A，verify-diagram-render 详测）：index.js 已向 createV2Runtime 注入 renderHtmlToPngBuffer →
  //   真 renderDiagram 经 browser-shim 无头 Chrome 出代码渲染 PNG；本机没有 chrome / chromium 时报「未找到 chromium」回落文生图（不出空页）。
  IGS.prototype.renderDiagram = realRenderDiagram;
  imgCalls.render = 0; imgCalls.t2i = 0;
  r = await call('v2:generatePptPageCandidates', { notebookId: nb, templateKey: 'pro_minimalist', courseName: '服装缝制基础', page: stepPage });
  const failedMsgs = ((r.data && r.data.failed) || []).join(' ');
  const hasChrome = Boolean(require(path.join(ROOT, 'src/server/browser-shim.js')).findChromium());
  if (hasChrome) {
    ok(r.success && imgCalls.t2i === 0 && /diagram-render/.test(String(r.data.page.imagePath)) && !failedMsgs, `接通后：真渲染器出代码渲染 PNG、文生图 0 次${failedMsgs ? '（failed：' + failedMsgs + '）' : ''}`);
  } else {
    ok(r.success && imgCalls.t2i >= 1 && /未找到 chromium/.test(failedMsgs) && /t2i-/.test(String(r.data.page.imagePath)), '本机没有 chromium：真渲染器报「未找到 chromium」→ 回落文生图，步骤页照样有图');
  }
  void g;
}

async function partRegenerate(nb) {
  console.log('\n⑤ 单页重生：旧 diagram / 合成图不沿用');
  await dbq(async (db) => { await db.saveApiKey('ark', 'savefields-fake-key'); await db.saveApiKey('ark_endpoint_text', 'ep-savefields'); });
  const page = FULL({ imagePrompt: '车间平缝机特写' });
  const aiOut = { pageType: '操作步骤', title: '平缝操作的5个步骤', keyContent: ['裁片核对：对照样板', '平缝合片：针距 3mm', '锁边：防脱散', '熨烫：分烫缝份', '自检：对照质量标准'], imagePrompt: '车间平缝机特写', layoutType: 'diagram-center' };
  fakeAi = () => JSON.stringify(aiOut);
  let r = await call('v2:regeneratePptPage', { notebookId: nb, page, instruction: '加一步自检' });
  let p = (r.data && r.data.page) || {};
  ok(r.success && p.diagram === null && p.compositeImagePath === '', `AI 没给 diagram / 合成图 → 显式置空（前端按字段合并，删键盖不掉）${r.success ? '' : '：' + r.error}`);
  ok(p.imageCaption === '平缝操作四步流程', '配图提示词没变 → 图注保留');
  const cc = require(path.join(ROOT, 'src/shared/ppt-count-consistency.js'));
  const staleFixed = cc.fixPagesCountMismatch([{ ...page, ...aiOut }]).pages[0];
  ok(/5个步骤/.test(String(p.title)) && !(p.countFix || []).length && /4个步骤/.test(String(staleFixed.title)), '新 5 条要点不被旧 diagram 的 4 步「改正」成 4（对照：沿用旧 diagram 时条数检查会把标题改成 4 个步骤）');
  fakeAi = () => JSON.stringify({ title: '平缝四步', keyContent: ['x', 'y'], imagePrompt: '换成教室全景', diagram: { diagramType: 'flowchart', steps: [{ title: 'n1' }, { title: 'n2' }] }, imageCaption: '新图注' });
  r = await call('v2:regeneratePptPage', { notebookId: nb, page, instruction: '换图' });
  p = (r.data && r.data.page) || {};
  ok(r.success && p.diagram && p.diagram.steps.length === 2 && p.imageCaption === '新图注', 'AI 自己给了 diagram / 图注 → 用 AI 的');
  fakeAi = () => JSON.stringify({ title: '平缝四步', imagePrompt: '换成教室全景' });
  r = await call('v2:regeneratePptPage', { notebookId: nb, page, instruction: '换图' });
  p = (r.data && r.data.page) || {};
  ok(r.success && p.imageCaption === '', '提示词变了、AI 没给图注 → 图注置空（旧图注描述的是旧图）');
}


// ── ⑧ 合成图随文字作废（2026-10-01 老师拍板，PR #16 合并前补）──
async function partCompositeStale() {
  console.log('\n⑧ 合成图随文字作废：改了标题 / 副标题 / 要点 / 版式 → 清合成图、留底图、打标记；库里的旧合成图不会被补回来');
  const wb = require(path.join(ROOT, 'src/main/services/ppt-page-writeback.service.js'));
  // 纯规则：哪些字段算「烤进合成图的文字」
  const base = { id: 'p', title: '平缝四步', subtitle: '实训', keyContent: ['a', 'b'], layoutType: 'bullet-list', themeMode: 'light', speakerNotes: 'x', imagePrompt: 'q' };
  const ch = (over) => wb.compositeTextChanges({ ...base, ...over }, base);
  const alt = { title: '改了', subtitle: '改了', keyContent: ['a', 'c'], layoutType: 'two-column', themeMode: 'dark' };
  ok(Object.keys(alt).every((k) => ch({ [k]: alt[k] }).join() === k), '标题 / 副标题 / 要点 / 版式 / 明暗 任一变了都算（逐个改逐个点名）');
  ok(ch({ speakerNotes: '新备注', imagePrompt: '新提示词', dataPoint: '9' }).length === 0, '讲者备注 / 配图提示词 / 数据点这类不在图上的字段不算');
  ok(ch({ keyContent: 'a\nb' }).length === 0 && ch({ layoutType: '' }).length === 0, '要点数组 / 换行字符串同内容不算变；版式一边没值不比（老数据没有 layoutType 不误清）');

  // 真 boot
  const nb = Number((await dbq((db) => db.createNotebook({ name: '服装缝制基础二', school: '某职业技术学院', totalHours: 4, minutesPerHour: 45 }))).id);
  const fixture = require('./deploy/fixtures/nightly-ppt-references.json');
  const referenceCourse = Number((await dbq(db => db.createNotebook({name:'多份参考回读测试'}))).id);
  const refs = [...Array.from({length: 27}, (_, i) => ({ _rid: 'body-'+i, purpose:'content', confirmed:true, content:'第'+i+'份参考正文' })), ...fixture];
  const saved = await call('v2:savePptReferences', { notebookId: referenceCourse, externalReferences: refs });
  const stored = await dbq(db => db.getWorkflowState(referenceCourse));
  ok(saved.success && saved.data.count === refs.length && stored.pptExternalReferences.length === refs.length, '超过20份参考仍全部持久保存');
  const gate = await dbq(db => require('../src/main/services/ppt-reference-gate.service').checkPptReferenceGate(db,referenceCourse));
  ok(gate.ok && gate.refs.some(r => r.purpose === 'imageStyle' && r.confirmed), '重新读取后仍识别列表末尾的已确认配图风格');
  const LC = { lessonNumber: 1, topic: '平缝基础', totalHours: 2 };
  const P = () => [
    { id: 'ppt-page-1', pageNumber: 1, pageType: '封面', title: '第1节 平缝基础', subtitle: '服装缝制', summary: 's', keyContent: ['认识平缝机', '完成直线缝'], imagePrompt: '服装实训室', needImage: true, sourceSection: 'lessonMeta', layoutType: 'hero' },
    { id: 'ppt-page-2', pageNumber: 2, pageType: '知识讲解', title: '平缝机结构', subtitle: '五大部件', summary: 's', keyContent: ['机头', '台板', '电机'], imagePrompt: '平缝机侧面特写', needImage: true, sourceSection: 'keyPoints', layoutType: 'two-column' },
  ];
  const save = (pages) => call('v2:savePptStage', { notebookId: nb, pptPages: pages, lessonContext: LC, templateKey: 'pro_minimalist' });
  let r = await save(P());
  // 服务器配图运行单写回两页的底图 + 合成图
  for (const i of [1, 2]) {
    await dbq((db) => wb.patchPptPage(db, { notebookId: nb, lessonNumber: 1, pageId: 'ppt-page-' + i, patch: { imagePath: fixtureImage('p'+i), imageUrl: '/files/p' + i + '.png', compositeImagePath: '/srv/comp/p' + i + '.png', imagePrompt: P()[i - 1].imagePrompt } }));
  }
  // 页面内存：已拿到服务器的图（刷新过），老师接着改字
  const mem = P().map((p, i) => ({ ...p, imagePath: fixtureImage('p'+(i+1)), imageUrl: '/files/p' + (i + 1) + '.png', compositeImagePath: '/srv/comp/p' + (i + 1) + '.png' }));
  // a. 浏览器旧页（没有任何配图字段、文字没变）保存 → 合成图照样补回（PR #15 的保护不被破坏）
  r = await save(P());
  let s = await storedPages(nb, 1);
  ok(r.success && s.pages[1].compositeImagePath === '/srv/comp/p2.png' && s.pages[1].imagePath === fixtureImage('p2') && !s.pages[1]._compositeStale, `服务器写回合成图后，浏览器旧页（文字没变）保存 → 底图与合成图都补回、无作废标记${r.success ? '' : '：' + r.error}`);
  // b. 改标题（来页还拿着旧合成图）→ 清合成图、留底图、打标记
  const edited = mem.map((p, i) => (i === 1 ? { ...p, title: '平缝机的五大部件' } : p));
  r = await save(edited);
  s = await storedPages(nb, 1);
  const st = s.pages[1]._compositeStale || {};
  ok(r.success && !s.pages[1].compositeImagePath && s.pages[1].imagePath === fixtureImage('p2') && s.pages[1].imageUrl === '/files/p2.png', '改标题后保存 → 库里合成图路径清空、底图 imagePath / imageUrl 保留');
  ok(st.path === '/srv/comp/p2.png' && (st.fields || []).join() === 'title' && Boolean(st.at), '页上记 _compositeStale { path: 作废的那张, fields: [title], at }');
  ok(s.pages[0].compositeImagePath === '/srv/comp/p1.png' && !s.pages[0]._compositeStale, '同节没改字的页合成图不动');
  // c. 页面内存没刷新、还拿着那张旧合成图再保存 → 照样清，不被「补回」
  r = await save(edited);
  s = await storedPages(nb, 1);
  ok(r.success && !s.pages[1].compositeImagePath && (s.pages[1]._compositeStale || {}).path === '/srv/comp/p2.png', '内存旧页（新标题 + 已作废的合成图）再保存 → 仍清空，标记延续');
  r = await save(P().map((p, i) => (i === 1 ? { ...p, title: '平缝机的五大部件' } : p)));
  s = await storedPages(nb, 1);
  ok(r.success && !s.pages[1].compositeImagePath && s.pages[1].imagePath === fixtureImage('p2'), '不带配图字段的新标题页保存 → 底图从库里补回、作废的合成图不补回（preserveServerImages 认作废）');
  // d. 读回 + 确认 + 导出
  const g = await call('v2:getPptStageData', nb);
  const back = g.data.pptData.pptPages;
  ok(back[1]._compositeStale && !back[1].compositeImagePath && back[1].imagePath === fixtureImage('p2'), '页面读回带作废标记（前端据此显示「文字已改，合成图将按新文字重画」）、无合成图、有底图');
  r = await call('v2:confirmPptStage', { notebookId: nb, pptPages: edited.map((p) => ({ ...p, _lessonNumber: 1 })), lessonContext: LC, templateKey: 'pro_minimalist' });
  s = await storedPages(nb, 1);
  ok(r.success && !s.pages[1].compositeImagePath && s.art.confirmed === true, `确认路径同一规则：内存旧合成图不落库${r.success ? '' : '：' + r.error}`);
  exported.length = 0;
  await call('ppt:exportCourse', { notebookId: nb, templateKey: 'pro_minimalist', pptPages: edited.map((p) => ({ ...p, _lessonNumber: 1 })), exportLessonNumber: 1 });
  const ex = exported[0] || [];
  ok(ex.length === 2 && !ex[1].compositeImagePath && ex[1].imagePath === fixtureImage('p2') && ex[0].compositeImagePath === '/srv/comp/p1.png', '导出：作废页不带合成图（走现有「底图 + 文字」排版）、底图在；没改字的页照用合成图');
  // e. 只改无关字段 → 合成图保留
  r = await save(mem.map((p, i) => (i === 0 ? { ...p, speakerNotes: '老师补了一段讲者备注' } : (i === 1 ? { ...p, title: '平缝机的五大部件', compositeImagePath: '' } : p))));
  s = await storedPages(nb, 1);
  ok(r.success && s.pages[0].compositeImagePath === '/srv/comp/p1.png' && !s.pages[0]._compositeStale && /讲者备注/.test(s.pages[0].speakerNotes), '只改讲者备注 → 合成图保留、不打标记');
  // f. 老师点「重新合成」（来页带一张新合成图）→ 收下、去标记
  r = await save(mem.map((p, i) => (i === 1 ? { ...p, title: '平缝机的五大部件', compositeImagePath: '/srv/comp/p2-v2.png' } : p)));
  s = await storedPages(nb, 1);
  ok(r.success && s.pages[1].compositeImagePath === '/srv/comp/p2-v2.png' && !s.pages[1]._compositeStale, '按新文字重新合成后保存 → 新合成图落库、作废标记去掉');
  // g. 改要点同样作废；服务器写回新合成图 → 标记解除
  r = await save(mem.map((p, i) => (i === 1 ? { ...p, title: '平缝机的五大部件', keyContent: ['机头', '台板', '电机', '压脚'], compositeImagePath: '/srv/comp/p2-v2.png' } : p)));
  s = await storedPages(nb, 1);
  ok(r.success && !s.pages[1].compositeImagePath && ((s.pages[1]._compositeStale || {}).fields || []).join() === 'keyContent', '改要点 → 同样作废（fields 点名 keyContent）');
  await dbq((db) => wb.patchPptPage(db, { notebookId: nb, lessonNumber: 1, pageId: 'ppt-page-2', patch: { imagePath: fixtureImage('p2'), compositeImagePath: '/srv/comp/p2-v3.png' } }));
  s = await storedPages(nb, 1);
  ok(s.pages[1].compositeImagePath === '/srv/comp/p2-v3.png' && !s.pages[1]._compositeStale, '服务器配图运行单写回新合成图 → 作废标记解除');
  // h. 变异自证：把「烤进合成图的字段」清空（= 改动前的行为）→ 改标题保存必须复现老师说的风险
  const kept = wb.COMPOSITE_TEXT_FIELDS.splice(0);
  try {
    r = await save(mem.map((p, i) => (i === 1 ? { ...p, title: '再改一次标题', keyContent: ['机头', '台板', '电机', '压脚'], compositeImagePath: '/srv/comp/p2-v3.png' } : p)));
    s = await storedPages(nb, 1);
    ok(s.pages[1].compositeImagePath === '/srv/comp/p2-v3.png', '变异：不比文字 → 改了标题旧合成图仍落库（风险复现，断言抓得到）');
  } finally { wb.COMPOSITE_TEXT_FIELDS.push(...kept); }
}

function partSingleImpl() {
  console.log('\n⑥ 单一实现');
  const files = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(js|jsx|mjs)$/.test(e.name)) files.push(p); } })(path.join(ROOT, 'src'));
  const defs = files.filter((f) => /function\s+normalizePptPage\s*\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));
  ok(defs.length === 1 && defs[0] === 'src/main/index.js', `课件页白名单只在 src/main/index.js 一处定义（实际：${defs.join('、')}）`);
  const rt = read('src/main/v2/runtime.js');
  const rebuilt = files.filter((f) => /imageCaption\s*:\s*String\(\s*(?:page|p)\.imageCaption/.test(fs.readFileSync(f, 'utf8')) && !/ppt-pipeline-v2\.js$/.test(f));
  ok(rebuilt.length === 0, '别处没有另写一套「按字段重建课件页」的白名单');
  ok(/normalizePptStagePayload\(payload\)[\s\S]{0,900}keepServerImagesOnSave\(payload, normalized, 'savePptStage'\)/.test(rt) && /const rawPage = normalizePptPage\(payload\.page/.test(rt), '保存 / 确认 / 出图三处入口仍经同一个 normalizePptPage');
}

function partMutation() {
  console.log('\n⑦ 变异自证');
  if (normalizeBefore) {
    const old = captureWarn(() => normalizePptPage === normalizeBefore ? null : normalizeBefore(FULL(), 2)).out;
    ok(old && !('diagram' in old) && !('imageCaption' in old) && !('compositeImagePath' in old), '改动前的白名单（合并基 main 版）：同一页 diagram / 图注 / 合成图全丢（复现老师现象）');
    const missOld = partStatic((f) => { const r = captureWarn(() => normalizeBefore({ id: 'probe', [f]: f === 'diagram' ? DIAGRAM() : f === '_coverageFix' ? COVFIX() : f === 'countFix' ? [{ to: 1 }] : f === 'exercises' || f === 'keyContent' ? [] : 'v' }, 0)); return Boolean(r.out) && f in r.out; }, 'mut');
    ok(NEWLY_KEPT.every((k) => missOld.includes(k)), `改动前的白名单过静态比对 → 挂，点名 ${missOld.join('、')}`);
  } else {
    ok(true, '（无 git 合并基，跳过「改动前函数」两项变异）');
  }
  for (const k of NEWLY_KEPT) {
    const miss = partStatic((f) => f !== k && inWhitelist(f), 'mut');
    ok(miss.length === 1 && miss[0] === k, `白名单去掉 ${k} → 静态比对必挂且只点名它`);
  }
  const saved = DROPPED._hollow; delete DROPPED._hollow;
  const miss2 = partStatic(inWhitelist, 'mut');
  DROPPED._hollow = saved;
  ok(miss2.length === 1 && miss2[0] === '_hollow', '台账删掉一条（_hollow）→ 静态比对必挂（新增生成字段没归处即挂）');
}

(async () => {
  console.log('═══ verify-ppt-save-fields · 课件页保存白名单补漏 ═══');
  partRules();
  partStatic();
  bootServer();
  const nb = await partRoundTrip();
  if (process.argv.includes('--artwork-roundtrip')) {
    console.log(`真实保存、读取、确认及导出处理器：${pass}/${pass+fail} 通过`);
    process.exit(fail ? 1 : 0);
  }
  await dbq(async db => {
    await db.saveApiKey('ai_provider','ark');
    await db.saveApiKey('ark','savefields-fake-key');
    await db.saveApiKey('ark_endpoint_text','ep-savefields');
  });
  await partVisualReview(nb);
  await partConsumers(nb);
  await partRegenerate(nb);
  await partCompositeStale();
  partSingleImpl();
  partMutation();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* 留给系统清 */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { unmute(); console.error('✗ 脚本异常：', e && e.stack || e); process.exit(1); });
