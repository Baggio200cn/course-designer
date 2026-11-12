#!/usr/bin/env node
/**
 * verify-ppt-render-fidelity.js — 课件成品保真（2026-10-01 老师拍板 A–F；零 AI）
 *
 * 证据：老师导出的 FDE 第 1 节 15 页 PPTX 回读（fixtures/ppt-render-fidelity/fde-l1-readback-before.txt）——
 *   半句残片成独立要点、整条要点丢失、「…」截断、封面塞软件清单、讲者备注全是模板。
 *
 *   ① 共享规则 slide-point-plan：一条要点 = 一个条目（不按逗号切、不限条数、不截断）；「要点：说明」同条目内拆主句 + 说明；
 *      放不下：缩字号 → 两栏 → 拆页，条目一条不少
 *   ② 老师第 1 节页数据 → 真导出 → 读回成品：S7 三类全在、S13 三个维度、S14 下节预告、无「…」、无残片、库里要点全在、
 *      封面主标题 = 本节标题 / 副标题 = 第 1 节 · 2 学时 / 无软件清单、讲者备注 = 讲稿对应段（含封面）、体检零提醒
 *   ③ 超长要点 → 「（续）」页（条目不丢、操作步骤编号接着排）
 *   ④ 成品回读体检：老师那份旧成品（回读样本）抓到「3项配4条」/ 丢条 / 截断 / 残片 / 封面超长；人为构造的「3项配4条」与残片照样抓到
 *   ⑤ 校准：残片规则在广纺织 137 页 + FDE 真 AI 页 + 金样课件页零误报；广纺织课件（数字已按生成端规则对齐）导出体检零提醒
 *   ⑥ 广纺织影响：5 条要点的页第 5 条不再丢；封面同规则（本节标题 / 第 N 节 · X 学时 / 不放软件清单）
 *   ⑦ ppt-count-consistency 条数 = 最终渲染的条目（同一份 pointItems），仍只改 title / subtitle 数字
 *   ⑧ D：带合法步骤类 diagram 的页自动 needImage=true（只经 diagramRenderDecision；table / image-bleed / cards 不变；老师关掉后不翻回）
 *   ⑨ E：流程图页导出 = 标题条 + 整块流程图、无底部要点面板；流程图不画自带标题；imageSource 进白名单 / 写回；老师换成照片后回到全幅 + 要点
 *   ⑩ F：v2:saveCompositeSlide 能落盘；导出不嵌合成图（仍是底图 + 可编辑文字）；getDeps 带 app
 *   ⑪ 合成图：生成区无漂移、零 import、要点用共享规则不截断；有 chromium 时真合成（超长要点页 / 流程图页）
 *   ⑫ 真 handler：ppt:exportCourse 按节导出——封面取本节上下文、备注取库里本节讲稿（不是页面传来的别节讲稿）、回体检结果
 *   ⑬ 变异自证（子进程改源码）：恢复按标点切 + 4 条上限 / 恢复截断 / 封面塞回软件清单 / 备注不取讲稿 / 流程图页不单独排版 → 对应判据必挂
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const Module = require('module');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const FX = path.join(ROOT, 'scripts/e2e/fixtures/ppt-render-fidelity');
const CHILD = process.argv[2] === '--child' ? process.argv[3] : '';

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const quiet = { log: console.log, warn: console.warn, info: console.info, error: console.error };
function mute() { console.log = () => {}; console.warn = () => {}; console.info = () => {}; console.error = () => {}; }
function unmute() { Object.assign(console, quiet); }

// ── 变异（子进程）：加载 ppt.js 时改它的源码再编译（相对 require 照常）──
const MUTATIONS = {
  // 恢复 2026-10-01 前的 compactPoints：>34 字且含 ，；, 按标点切、只留 4 条、截 38 字加「…」
  split: [[`      keyContent: sp.pointItems(item.keyContent),`, `      keyContent: sp.pointItems(item.keyContent).flatMap((l) => (/[,，；;]/.test(l) && l.length > 34 ? l.split(/[,，；;]/).map((x) => x.trim()).filter(Boolean) : [l])).map((t) => (t.length > 38 ? t.slice(0, 37) + '…' : t)).slice(0, 4),`]],
  truncate: [[`      subtitle: cleanText(item.subtitle),`, `      subtitle: (() => { const t = cleanText(item.subtitle); return t.length > 20 ? t.slice(0, 19) + '…' : t; })(),`]],
  cover: [[`  return { title, subtitle, meta: meta.join('  ·  ') };`, `  return { title: cleanText(coverPage && coverPage.title) || title, subtitle, meta: [...meta, cleanText(notebook && notebook.softwareTools)].filter(Boolean).join('  ·  ') };`]],
  notes: [[`  const fromLecture = lectureNoteForPage(index, page);`, `  const fromLecture = '';`]],
  diagram: [[`  if (pickFilePath(page.imagePath)) return sp.isDiagramImagePage(page) ? 'diagram' : 'fullbleed';`, `  if (pickFilePath(page.imagePath)) return 'fullbleed';`]],
};
if (CHILD && MUTATIONS[CHILD]) {
  const target = path.join(ROOT, 'src/main/export/ppt.js');
  const orig = Module._extensions['.js'];
  Module._extensions['.js'] = function (mod, filename) {
    if (path.resolve(filename) !== path.resolve(target)) return orig(mod, filename);
    let src = fs.readFileSync(filename, 'utf8').replace(/\r\n/g, '\n');
    for (const [a, b] of MUTATIONS[CHILD]) { if (!src.includes(a)) throw new Error(`变异锚点不在了（${CHILD}）：${a.slice(0, 60)}`); src = src.replace(a, () => b); }
    mod._compile(src, filename);
  };
}

const sp = require(path.join(ROOT, 'src/shared/slide-point-plan.js'));
const cc = require(path.join(ROOT, 'src/shared/ppt-count-consistency.js'));
const rc = require(path.join(ROOT, 'src/main/export/ppt-render-check.js'));
const pptMod = require(path.join(ROOT, 'src/main/export/ppt.js'));
const dr = require(path.join(ROOT, 'src/main/services/diagram-renderer.service.js'));

// ── 纯色 PNG（配图 / 流程图替身）──
function crc32(buf) { let c; let crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); }
function png(file, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = (rgb[1] + Math.round(60 * x / w)) % 256; raw[o + 2] = rgb[2]; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  return file;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-render-fidelity-'));
const OUT_DIR = process.env.YUKE_RENDER_FIDELITY_OUT || '';

const L1 = JSON.parse(fs.readFileSync(path.join(FX, 'fde-l1-pages.json'), 'utf8'));
const GZ = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/e2e/fixtures/ppt-count-consistency/gz-samples.json'), 'utf8'));
const FDE3 = JSON.parse(fs.readFileSync(path.join(FX, 'fde-l3-real-pages.json'), 'utf8'));
const normKey = (s) => String(s || '').replace(/[\s·•\-—|，,。.:：;；()（）《》「」"'“”、!！?？…]/g, '').toLowerCase();

function l1Pages() {
  return L1.pages.map((p, i) => ({ ...p, id: `ppt-page-${i + 1}`, needImage: true, _lessonNumber: 1, imagePath: png(path.join(TMP, `l1-bg-${i + 1}.png`), 64, 36, [20 + i * 9, 40, 90]) }));
}

async function exportAndRead(name, args) {
  const outputPath = path.join(TMP, `${name}.pptx`);
  const renderReport = {};
  mute();
  try { await pptMod.exportCoursePpt({ courseTheme: require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json')), ...args, outputPath, renderReport }); } finally { unmute(); }
  const slides = await rc.readPptxSlides(outputPath);
  if (OUT_DIR) { fs.mkdirSync(OUT_DIR, { recursive: true }); fs.copyFileSync(outputPath, path.join(OUT_DIR, `${name}.pptx`)); }
  return { outputPath, renderReport, slides };
}
const shapesText = (s) => s.shapes.filter((x) => /^yk-/.test(x.name)).map((x) => x.text).join('\n');
const shape = (s, name) => (s.shapes.find((x) => x.name === name) || {}).text || '';
const items = (s) => s.shapes.filter((x) => /^yk-item-\d+$/.test(x.name)).map((x) => x.text);

/** 第 1 节核心判据（⑬ 变异时同一函数必须判挂） */
function coreL1({ slides, renderReport }) {
  const lect = rc.inspectSlides ? null : null; void lect;
  const all = slides.map(shapesText).join('\n');
  const S = (n) => slides.find((s) => s.no === n) || { shapes: [], notes: '' };
  const has = (n, t) => normKey(shapesText(S(n))).includes(normKey(t));
  const srcItems = L1.pages.map((p) => sp.pointItems(p.keyContent));
  const missing = [];
  // 每个原始页 i（i=0 是封面）→ 成品第 i+1 张
  srcItems.forEach((list, i) => { if (i === 0) return; const txt = normKey(shapesText(S(i + 1))); list.forEach((t) => { if (!txt.includes(normKey(t))) missing.push(`S${i + 1}:${t}`); }); });
  const allItems = slides.flatMap((s) => items(s).map((t) => t.split('\n')[0]));
  const lectureSections = require(path.join(ROOT, 'src/main/services/source-contract.service.js')).splitLectureSections(L1.lecture);
  const notesOk = slides.length === 15 && slides.every((s, i) => { const sec = lectureSections.find((x) => x.n === i + 1); return sec && s.notes.includes(`[P${i + 1}讲稿]`) && !/围绕本页核心点展开讲解/.test(s.notes); });
  const cover = S(1);
  return {
    slideCount: slides.length,
    s7: has(7, 'AskUserQuestion工具适配客户访谈场景') && has(7, 'data-verify契约映射业务需求') && has(7, '合规风险适配') && items(S(7)).length === 3,
    s13: has(13, '课堂表现占30%权重') && has(13, '当堂实操成果占40%权重') && has(13, '课后作业占30%权重') && items(S(13)).length === 3,
    s14: has(14, '下节预告') && items(S(14)).length === 4,
    noEllipsis: !/…|\.\.\./.test(all),
    noFragment: !allItems.some((t) => rc.looksLikeFragment(t)),
    noMissing: missing.length === 0,
    missing,
    coverTitle: shape(cover, 'yk-cover-title') === L1.lessonContext.topic,
    coverSubtitle: shape(cover, 'yk-cover-subtitle') === '第 1 节 · 2 学时',
    coverNoTools: !/Docker|tau2-bench|Streamlit|WSL2/.test(shapesText(cover)) && shape(cover, 'yk-cover-meta').length <= 40,
    notesOk,
    checkClean: Array.isArray(renderReport.findings) && renderReport.findings.length === 0,
    findings: renderReport.findings || [],
  };
}

function partRules() {
  console.log('\n① 共享规则 slide-point-plan');
  const long = 'AskUserQuestion工具适配客户访谈场景：自动梳理需求分类，减少人工初筛工作量';
  ok(sp.pointItems([long, 'data-verify契约映射业务需求：新增验证器仅需注册即可生效，无需修改现有业务组件']).length === 2, '含逗号的 >34 字要点不按标点切（一条要点 = 一个条目）');
  ok(sp.pointItems(Array.from({ length: 7 }, (_, i) => `要点${i + 1}内容`)).length === 7, '不限条数（原来 slice(0,4)）');
  ok(sp.pointItems(['1. 回顾重点', '（2）布置作业', '2学时完成实操', '关键点：保持节奏', '要点A', '要点A']).join('|') === '回顾重点|布置作业|2学时完成实操|保持节奏|要点A', '只清行首编号 / 泛标签 / 完全重复；「2学时」开头的正文不吃掉');
  ok(sp.pointItems('第一行\n第二行，含逗号的长句也不切开来看看是不是还在同一条里面\n').length === 2, '换行串按行拆、不按逗号拆');
  const hd = sp.splitHeadDesc(long);
  ok(hd.head === 'AskUserQuestion工具适配客户访谈场景' && hd.desc === '自动梳理需求分类，减少人工初筛工作量', '「要点：说明」→ 主句 + 小字说明（同一条目）');
  ok(sp.splitHeadDesc('时间10:30开始').desc === '' && sp.splitHeadDesc('访问 http://x.com 的方法').desc === '' && sp.splitHeadDesc('课堂表现占30%权重，考察考勤：参与度').desc === '', '冒号在数字间 / 网址 / 主句带句读 → 不拆');
  const box = { w: 600, h: 200, size: 20, minSize: 12, indent: 20, colGap: 20, lineHeight: 1.3 };
  const one = sp.planPoints(['短句一', '短句二'], box);
  ok(one.chunks.length === 1 && one.chunks[0].size === 20 && one.chunks[0].cols === 1, '放得下 → 原字号单栏');
  const mid = sp.planPoints(Array.from({ length: 5 }, (_, i) => `第${i + 1}条比较长的叙事句要点，用来看缩字号之后是否还能单栏放下全部内容`), box);
  ok(mid.chunks.length === 1 && mid.chunks[0].size < 20 && mid.chunks[0].size >= 12, `放不下先缩字号（${mid.chunks[0] && mid.chunks[0].size}，下限 12）`);
  const many = sp.planPoints(Array.from({ length: 14 }, (_, i) => `第${i + 1}条：比较长的叙事句要点，用来看拆页之后每一条是否都还在、顺序是否不变`), box);
  const flat = many.chunks.flatMap((c) => c.items.map((it) => it.text));
  ok(many.chunks.length > 1 && flat.length === 14 && flat.every((t, i) => t.startsWith(`第${i + 1}条`)) && many.chunks.every((c, k) => c.start === many.chunks.slice(0, k).reduce((a, x) => a + x.items.length, 0)), `缩到下限 + 两栏仍放不下 → 拆 ${many.chunks.length} 块，14 条一条不少、顺序不变、续块起始号连续`);
  ok(many.chunks.some((c) => c.cols === 2) || many.chunks.every((c) => c.size === 12), '拆页前先用满两栏 / 下限字号（优先级：缩字号 → 两栏 → 拆页）');
  ok(!/require\(|\bmodule\b/.test(require(path.join(ROOT, 'scripts/gen-compositor-shared.js')).planCore()), 'plan-core 段零 require / module（可注入浏览器）');
}

async function partL1() {
  console.log('\n② 老师第 1 节页数据 → 真导出 → 读回成品');
  const r = await exportAndRead('第1节-修复后', { notebook: L1.notebook, pptPages: l1Pages(), lectureScript: L1.lecture, lessonContext: L1.lessonContext });
  const c = coreL1(r);
  ok(c.slideCount === 15, `15 页进 15 页出（${c.slideCount}）`);
  ok(c.s7, 'S7「3类核心适配要点」：访谈场景 / 契约映射 / 合规风险 三类全在，3 条');
  ok(c.s13, 'S13「3项考核维度」：课堂表现 / 当堂实操 / 课后作业 三个维度全在，3 条');
  ok(c.s14, 'S14 含「下节预告」（4 条全在）');
  ok(c.noEllipsis, '成品任何文字都没有「…」');
  ok(c.noFragment, '没有半句残片成独立要点');
  ok(c.noMissing, `库里每一条要点都在成品里${c.missing.length ? '；缺：' + c.missing.join('；') : ''}`);
  ok(c.coverTitle && c.coverSubtitle, '封面主标题 = 本节标题、副标题 = 「第 1 节 · 2 学时」（不再是「Claude开发课」）');
  ok(c.coverNoTools, '封面没有软件工具清单，元信息 ≤ 40 字');
  ok(c.notesOk, '15 页讲者备注都是讲稿对应页的段落（含封面），没有「围绕本页核心点展开讲解」');
  ok(c.checkClean, `成品回读体检零提醒${c.findings.length ? '：' + c.findings.map((f) => f.where + f.detail).join('；') : ''}`);
  const s7 = r.slides.find((s) => s.no === 7);
  const head = s7.shapes.find((x) => x.name === 'yk-item-3');
  ok(head && head.text.split('\n')[0] === '合规风险适配' && /访谈记录与spec/.test(head.text.split('\n')[1] || ''), '「合规风险适配：…」在同一条目里拆成主句 + 换行小字说明');
  return r;
}

async function partContinuation() {
  console.log('\n③ 超长要点 → 「（续）」页');
  const longItems = Array.from({ length: 9 }, (_, i) => `第${i + 1}步：按照可验证交付架构规则逐项检查本步骤的输入输出、契约字段与验收口径，并把结果写回验证仪表盘供客户复核确认`);
  const pages = [
    { id: 'c1', pageNumber: 1, pageType: '封面', title: '可验证交付实操课', keyContent: [] },
    { id: 'c2', pageNumber: 2, pageType: '操作步骤', title: '九步验收流程', subtitle: '9步完成验收', keyContent: longItems, imagePath: png(path.join(TMP, 'cont.png'), 64, 36, [30, 30, 30]) },
    { id: 'c3', pageNumber: 3, pageType: '知识讲解', title: '无图长页', subtitle: '', keyContent: longItems.slice(0, 8) },
  ];
  const r = await exportAndRead('续页', { notebook: { name: '续页测试' }, pptPages: pages });
  const titles = r.slides.map((s) => shape(s, 'yk-title'));
  const contIdx = titles.findIndex((t) => t === '九步验收流程（续）');
  ok(r.slides.length > 3 && contIdx > 0, `放不下 → 新增「九步验收流程（续）」页（共 ${r.slides.length} 张）`);
  const stepSlides = r.slides.filter((s) => /^九步验收流程/.test(shape(s, 'yk-title')));
  const got = stepSlides.flatMap((s) => items(s));
  ok(got.length === 9 && longItems.every((t) => got.some((g) => normKey(g) === normKey(t))), '9 条要点分在原页 + 续页，一条不少、不截断');
  const names = stepSlides.flatMap((s) => s.shapes.filter((x) => /^yk-item-\d+$/.test(x.name)).map((x) => Number(x.name.split('-')[2])));
  ok(names.join(',') === '1,2,3,4,5,6,7,8,9', '操作步骤编号在续页接着排（1…9）');
  ok(r.slides.some((s) => shape(s, 'yk-title') === '无图长页（续）') || items(r.slides.find((s) => shape(s, 'yk-title') === '无图长页') || { shapes: [] }).length === 8, '无图页同规则（放得下就一页、放不下拆续页），8 条都在');
  ok((r.renderReport.findings || []).length === 0, `续页导出体检零提醒${(r.renderReport.findings || []).length ? '：' + r.renderReport.findings.map((f) => f.detail).join('；') : ''}`);
}

/** 老师那份旧成品回读样本 → 体检用的 slides 结构（标题 / 副标题 / 要点 / 封面三行） */
function readbackSlides() {
  const txt = fs.readFileSync(path.join(FX, 'fde-l1-readback-before.txt'), 'utf8').replace(/\r\n/g, '\n');
  const blocks = txt.split(/^===== Slide (\d+) =====$/m).slice(1);
  const slides = [];
  for (let i = 0; i < blocks.length; i += 2) {
    const no = Number(blocks[i]);
    const lines = blocks[i + 1].split('\n');
    const shapes = [];
    let k = 0;
    for (const l of lines) {
      const m = /^\s+\[(\d+)%,(\d+)%\] (.+)$/.exec(l);
      if (!m) continue;
      const [, y, x, t] = m;
      if (no === 1) { shapes.push({ name: y === '62' ? 'yk-cover-title' : (y === '79' ? 'yk-cover-subtitle' : 'yk-cover-meta'), text: t }); continue; }
      if (y === '02' && x === '02') shapes.push({ name: 'yk-title', text: t });
      else if (y === '11' && x === '02') shapes.push({ name: 'yk-subtitle', text: t });
      else if ((x === '07' || x === '53') && !/^[•✓\d]$/.test(t)) { k += 1; shapes.push({ name: `yk-item-${k}`, text: t }); }
    }
    slides.push({ no, shapes, pics: [], notes: '' });
  }
  return slides;
}

function partCheck() {
  console.log('\n④ 成品回读体检：老师那份旧成品 + 人为构造');
  const slides = readbackSlides();
  const renderLog = slides.map((s) => ({ slideNo: s.no, srcIndex: s.no - 1, route: s.no === 1 ? 'cover' : 'fullbleed', chunk: { index: 0, count: 1 } }));
  const { findings } = rc.inspectSlides(slides, { sourcePages: L1.pages, renderLog });
  const by = (code) => findings.filter((f) => f.code === code);
  const where = (code) => by(code).map((f) => f.where.replace(/[^\d]/g, '')).join(',');
  ok(by('cover-meta-long').length === 1, '封面元信息超长（整串软件清单）→ 报 cover-meta-long');
  ok(['5', '11', '13'].every((n) => where('render-count-mismatch').split(',').includes(n)), `「3项」配 4 条可见 → 报 count-mismatch（第 ${where('render-count-mismatch')} 页）`);
  ok(['7', '13', '14'].every((n) => where('render-missing-point').split(',').includes(n)), `丢条 → 报 missing-point（第 ${[...new Set(where('render-missing-point').split(','))].join(',')} 页；S7 合规风险 / S13 课后作业 / S14 下节预告都在内）`);
  ok(['2', '5'].every((n) => where('render-ellipsis').split(',').includes(n)), `「…」截断 → 报 render-ellipsis（第 ${where('render-ellipsis')} 页）`);
  ok(by('render-fragment').length >= 4 && ['5', '7', '8'].every((n) => where('render-fragment').split(',').includes(n)), `残片 → 报 render-fragment ${by('render-fragment').length} 条（第 ${[...new Set(where('render-fragment').split(','))].join(',')} 页）`);
  const lines = rc.describeFindings(findings, 100);
  ok(lines.length === findings.length && lines.every((l) => /^第 \d+(–\d+)? 页/.test(l)), '导出完成提示逐条「第 N 页：…」');
  return findings.length;
}

async function partCheckConstructed() {
  const pages = [
    { id: 'k1', pageNumber: 1, pageType: '封面', title: '可验证交付实操课', keyContent: [] },
    { id: 'k2', pageNumber: 2, pageType: '知识讲解', title: '学习目标', subtitle: '3项核心能力 · 2学时当堂掌握', keyContent: ['掌握访谈方法', '理解契约规则', '熟悉原型生成', '会跑验证仪表盘'] },
    { id: 'k3', pageNumber: 3, pageType: '知识讲解', title: '适配要点', subtitle: '', keyContent: ['AskUserQuestion工具适配客户访谈场景', '减少人工初筛工作量'] },
  ];
  const r = await exportAndRead('体检构造', { notebook: { name: '体检构造' }, pptPages: pages });
  const f = r.renderReport.findings || [];
  ok(f.some((x) => x.code === 'render-count-mismatch' && /第 2 页/.test(x.where) && /3项/.test(x.detail) && /4 条/.test(x.detail)), '人为构造「3项配4条」→ 体检报「第 2 页：副标题写「3项」，成品可见 4 条」');
  ok(f.some((x) => x.code === 'render-fragment' && /第 3 页/.test(x.where) && /减少人工初筛工作量/.test(x.detail)), '人为构造残片「减少人工初筛工作量」→ 体检报 render-fragment');
  ok(f.every((x) => x.level === 'warn'), '体检全部 warn 级（不拦导出：文件照常写出）');
  ok(fs.existsSync(r.outputPath), '有提醒时导出文件照常写出');
}

function gzPagesFixed(g) { return cc.fixPagesCountMismatch(g.pages.map((p, i) => ({ ...p, id: `ppt-page-${i + 1}`, pageNumber: i + 1 }))).pages; }

async function partCalibration() {
  console.log('\n⑤ 校准：残片规则零误报 + 广纺织课件体检零提醒');
  const scan = [];
  GZ.sources.forEach((g) => g.pages.forEach((p) => sp.pointItems(p.keyContent).forEach((t) => scan.push(['广纺织', t]))));
  FDE3.pages.forEach((p) => sp.pointItems(p.keyContent).forEach((t) => scan.push(['FDE第3节', t])));
  for (const c of ['gz-full', 'gz-alias', 'gz-noschool', 'fde']) {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, `scripts/e2e/fixtures/norm-golden/${c}/ppt-L1.json`), 'utf8'));
    const find = (o, d = 0) => { if (!o || typeof o !== 'object' || d > 6) return null; if (Array.isArray(o.pptPages)) return o.pptPages; for (const k of Object.keys(o)) { const x = find(o[k], d + 1); if (x) return x; } return null; };
    (find(j.result) || []).forEach((p) => sp.pointItems(p.keyContent).forEach((t) => scan.push(['金样' + c, t])));
  }
  const fp = scan.filter(([, t]) => rc.looksLikeFragment(sp.splitHeadDesc(t).head));
  ok(scan.length >= 500 && fp.length === 0, `残片规则在 ${scan.length} 条真 AI 要点上零误报${fp.length ? '：' + fp.map((x) => x.join('·')).join('；') : ''}`);
  const old = readbackSlides().flatMap((s) => s.shapes.filter((x) => /^yk-item/.test(x.name)).map((x) => x.text));
  const caught = old.filter((t) => rc.looksLikeFragment(t));
  ok(caught.length >= 4, `老师旧成品里的残片抓到 ${caught.length} 个（${caught.join(' / ')}）`);
  let exported = 0; let clean = 0; const dirty = [];
  for (const g of GZ.sources) {
    const pages = gzPagesFixed(g);
    let r;
    try { r = await exportAndRead(`gz-${exported}`, { notebook: { name: '服装产品传播', school: '广州市纺织服装职业学校', softwareTools: 'Photoshop / Illustrator / 剪映 / XMind' }, pptPages: pages }); } catch (e) { if (e && e.code === 'DELIVERY_GATE_BLOCK') continue; throw e; }
    exported += 1;
    if (!(r.renderReport.findings || []).length) clean += 1; else dirty.push(`${g.source}：${r.renderReport.findings.map((f) => f.where + f.detail).join('；')}`);
  }
  ok(exported >= 4 && clean === exported, `广纺织真 AI 课件 ${exported} 节（数字已按生成端规则对齐；交付门禁拦下的跳过）导出体检零提醒${dirty.length ? '：' + dirty.join(' | ') : ''}`);
}

async function partGz() {
  console.log('\n⑥ 广纺织影响');
  const g = GZ.sources[0];
  const pages = gzPagesFixed(g);
  const five = pages.map((p, i) => ({ p, i })).filter(({ p }) => sp.pointItems(p.keyContent).length === 5 && p.pageType !== '封面' && p.pageType !== '路线图');
  const r = await exportAndRead('gz-L1', { notebook: { name: '服装产品传播', school: '广州市纺织服装职业学校', softwareTools: 'Photoshop / Illustrator / 剪映 / XMind / Canva可画 / 秀米 / 稿定设计' }, pptPages: pages, lessonContext: { lessonNumber: 2, topic: '服装传播的起源与发展', totalHours: 4 } });
  const allTxt = normKey(r.slides.map(shapesText).join('\n'));
  ok(five.length >= 2 && five.every(({ p }) => sp.pointItems(p.keyContent).every((t) => allTxt.includes(normKey(t)))), `5 条要点的页（${five.length} 页）第 5 条不再丢`);
  const cover = r.slides[0];
  ok(shape(cover, 'yk-cover-title') === '服装传播的起源与发展' && shape(cover, 'yk-cover-subtitle') === '第 2 节 · 4 学时' && !/Photoshop|剪映/.test(shapesText(cover)), '广纺织封面同规则：本节标题 / 第 2 节 · 4 学时 / 不放软件清单（同一导出路径 addCoverSlide）');
  const noCtx = await exportAndRead('gz-L1-noctx', { notebook: { name: '服装产品传播' }, pptPages: pages });
  ok(shape(noCtx.slides[0], 'yk-cover-title') === g.pages[0].title && shape(noCtx.slides[0], 'yk-cover-subtitle') === g.pages[0].subtitle, '没有本节上下文（整课合集 / 老脚本）→ 封面回落封面页自己的标题 / 副标题（与改动前同）');
}

function partCount() {
  console.log('\n⑦ ppt-count-consistency 按「最终渲染的条目」计数');
  const src = read('src/shared/ppt-count-consistency.js');
  ok(/require\('\.\/slide-point-plan'\)\.pointItems\(kc\)\.length/.test(src), 'keyContentCount 只调共享 pointItems（与导出 / 合成图同一份拆条）');
  ok(cc.pageItemCount({ keyContent: ['政企POC交付常遇客户需求边界模糊，多轮调整后仍偏离初始诉求的问题', '方案迭代效率低下'] }).count === 2, '含逗号长句算 1 条（与成品一致；改之前成品上被切成 3 条）');
  ok(cc.pageItemCount({ keyContent: ['a', 'b', 'c', 'd', 'e'] }).count === 5, '第 5 条照算（成品不再丢第 5 条）');
  const p = cc.fixPagesCountMismatch([{ title: '学习目标', subtitle: '3项核心能力 · 2学时', keyContent: ['一', '二', '三', '四'] }]).pages[0];
  ok(p.subtitle === '4项核心能力 · 2学时' && p.keyContent.join('') === '一二三四', '仍只改 title / subtitle 里的数字，keyContent 一字不动');
}

function partNeedImage() {
  console.log('\n⑧ D：带合法步骤类 diagram 的页自动 needImage=true');
  const step = { pageType: '操作步骤', layoutType: 'diagram-center', needImage: false, diagram: { diagramType: 'flowchart', steps: [{ title: '一' }, { title: '二' }] } };
  const route = { pageType: '路线图', layoutType: 'diagram-center', needImage: false, diagram: { diagramType: 'timeline', steps: [{ title: '导入' }, { title: '讲解' }] } };
  const a = dr.applyDiagramNeedImage(step);
  ok(a.needImage === true && a._needImageAuto === 'diagram', '广纺织步骤页（diagram-center + flowchart）→ needImage=true，记 _needImageAuto');
  ok(dr.applyDiagramNeedImage(route).needImage === true, '路线图页（timeline）→ needImage=true');
  ok(dr.applyDiagramNeedImage({ ...step, layoutType: 'image-bleed' }).needImage === false, 'FDE / 通用包操作步骤（image-bleed）→ 不变');
  ok(dr.applyDiagramNeedImage({ pageType: '验收标准', layoutType: 'table', needImage: false, diagram: { diagramType: 'compare', columns: [{ header: 'a', points: ['x'] }] } }).needImage === false, '验收标准表格页（table）→ 不变');
  ok(dr.applyDiagramNeedImage({ pageType: '知识讲解', layoutType: 'two-column', needImage: false, diagram: { diagramType: 'cards', cards: [{ title: 'a' }] } }).needImage === false, '知识讲解页的 cards 图 → 不在本条范围（不变）');
  ok(dr.applyDiagramNeedImage({ ...step, needImage: false, _needImageAuto: 'diagram' }).needImage === false, '判过一次后老师手动关掉「需要配图」→ 尊重老师，不翻回');
  ok(dr.applyDiagramNeedImage({ ...step, diagram: { diagramType: 'flowchart', steps: [] } }).needImage === false, '空 diagram → 不变');
  const src = read('src/main/services/diagram-renderer.service.js');
  const fn = src.slice(src.indexOf('function diagramAutoNeedImage'), src.indexOf('function applyDiagramNeedImage'));
  ok(/diagramRenderDecision\(p\)\.render === true/.test(fn) && !/isContentDiagram\(/.test(fn), '判定只经 diagramRenderDecision（不另写一套 isContentDiagram 判断）');
  const idx = read('src/main/index.js');
  const norm = idx.slice(idx.indexOf('function normalizePptPage('), idx.indexOf('function normalizePptStagePayload'));
  ok(/return applyDiagramNeedImage\(\{/.test(norm), '存量页：normalizePptPage（保存 / 确认 / 读回 / 出图四个入口）经 applyDiagramNeedImage——读回的步骤页被批量配图选上、出图入口不再拒绝');
  ok(/dr\.applyDiagramNeedImage\(p\)/.test(read('src/main/ipc/v2/ppt.handlers.js')), '生成端：v2:generatePptPlan 落库前过 applyDiagramNeedImage（单节 / 批量 / 目标直达都经这里）');
  const others = ['src/main/v2/runtime.js', 'src/main/ipc/v2/image-batch-run.handlers.js', 'src/main/ipc/v2/ppt.handlers.js', 'src/main/index.js'].filter((f) => /function\s+(diagramAutoNeedImage|applyDiagramNeedImage)/.test(read(f)));
  ok(others.length === 0, '自动需要配图的判定只有 diagram-renderer 一份实现');
  // FDE 课（image-bleed）整课不受影响
  const fdeChanged = FDE3.pages.filter((p) => dr.applyDiagramNeedImage({ ...p, needImage: false }).needImage === true).map((p) => `P${p.pageNumber}${p.pageType}/${p.layoutType}`);
  ok(fdeChanged.every((x) => /diagram-center/.test(x)), `FDE 第 3 节真 AI 页里只有 diagram-center 的步骤 / 路线图页被认需要配图，image-bleed 页一页不动（${fdeChanged.join('、') || '无'}）`);
}

async function partDiagram() {
  console.log('\n⑨ E：流程图页导出单独排版');
  const diagPng = png(path.join(TMP, 'ppt-diagram-render-1790000000000.png'), 128, 52, [250, 250, 250]);
  const photo = png(path.join(TMP, 'teacher-photo.png'), 64, 36, [90, 60, 30]);
  const steps = { diagramType: 'flowchart', title: '四步', steps: [{ title: '一' }, { title: '二' }, { title: '三' }, { title: '四' }] };
  const base = { pageType: '操作步骤', layoutType: 'diagram-center', title: '实操步骤指引', keyContent: ['梳理卖点', '匹配场景', '撰写话术', '搭建初稿'], diagram: steps, needImage: true };
  const pages = [
    { id: 'd1', pageNumber: 1, pageType: '封面', title: '可验证交付实操课', keyContent: [] },
    { ...base, id: 'd2', pageNumber: 2, subtitle: '4步完成服装传播方案初稿', imagePath: diagPng, imageSource: 'diagram' },
    { ...base, id: 'd3', pageNumber: 3, subtitle: '3步完成服装传播方案初稿', imagePath: diagPng, imageSource: 'diagram' },
    { ...base, id: 'd4', pageNumber: 4, subtitle: '4步完成', imagePath: photo, imageSource: 'diagram' },
  ];
  const r = await exportAndRead('流程图页', { notebook: { name: '服装产品传播' }, pptPages: pages });
  const s2 = r.slides[1]; const s4 = r.slides[3];
  ok(s2.pics.includes('yk-diagram') && items(s2).length === 0 && shape(s2, 'yk-title') === '实操步骤指引', '流程图页：标题条 + 整块流程图（yk-diagram），没有底部要点面板');
  ok(items(s4).length === 4 && !s4.pics.includes('yk-diagram'), '老师换成自己的照片（文件不是 diagram-render 产物）→ 回到全幅底图 + 要点面板，4 条要点照样看得见');
  const f = r.renderReport.findings || [];
  ok(!f.some((x) => /第 2 页/.test(x.where)) && f.some((x) => x.code === 'render-count-mismatch' && /第 3 页/.test(x.where) && /流程节点/.test(x.detail)), '流程图页体检按 diagram 节点数核对数字：「4步」配 4 节点不报、「3步」配 4 节点报');
  ok(!f.some((x) => x.code === 'render-missing-point' && /第 [23] 页/.test(x.where)), '流程图页的要点在图里，不按「丢条」报');
  const withTitle = dr.buildDiagramHtml(steps); const noTitle = dr.buildDiagramHtml(steps, { showTitle: false });
  ok(/class="dttl"/.test(withTitle) && !/class="dttl"/.test(noTitle), 'buildDiagramHtml(showTitle:false) 不画流程图自带标题');
  const ig = read('src/main/services/image-generator.service.js');
  ok(/buildDiagramHtml\(diagram, \{ showTitle: !isPpt, courseTheme \}\)/.test(ig) && /renderHtmlToPngBuffer\(html, 1280, isPpt \? 240 : 840\)/.test(ig), '课件页流程图：沿用确认主题、不画自带标题、按内容高度渲染（下限 240）');
  ok(/imageSource: selected\.isDiagram \? 'diagram' : ''/.test(read('src/main/v2/runtime.js')), '出图入口回传页记 imageSource（diagram / 文生图显式写空）');
  ok(require('../src/main/services/ppt-page-writeback.service.js').IMAGE_FIELDS.includes('imageSource') && /imageSource: got\.imageSource === 'diagram' \? 'diagram' : ''/.test(read('src/main/ipc/v2/image-batch-run.handlers.js')), '配图运行单写回 + 保存补图：imageSource 与图同组（不依赖字段排列末位）');
  ok(/if \(page\.imageSource === 'diagram'\) extras\.imageSource = 'diagram';/.test(read('src/main/index.js')), 'normalizePptPage 白名单收 imageSource（只收 diagram）');
  ok(/merged\.diagram == null && merged\.imageSource === 'diagram'\) merged\.imageSource = ''/.test(read('src/main/ipc/v2/ppt.handlers.js')), '单页重生没了 diagram → 来源标记作废（回到全幅 + 要点）');
  ok(sp.isDiagramImagePage({ imageSource: 'diagram', imagePath: 'C:/x/ppt-diagram-render-1.png' }) && !sp.isDiagramImagePage({ imageSource: 'diagram', imagePath: 'C:/x/photo.png' }) && !sp.isDiagramImagePage({ imagePath: 'C:/x/ppt-diagram-render-1.png' }), '流程图页认定：来源标记 + 代码渲染产物文件名，两者都要');
}

async function partComposite() {
  console.log('\n⑩ F：合成图落盘只给预览；导出仍是底图 + 可编辑文字');
  const idx = read('src/main/index.js');
  const depsSrc = (idx.match(/\nconst getDeps = \(\) => \(\{([\s\S]*?)\n\}\);/) || [])[1] || '';
  ok(/^\s*app,/m.test(depsSrc), 'index.js getDeps 带 app（v2:saveCompositeSlide / 配图运行单取 userData 目录）');
  const handlers = {};
  const userData = fs.mkdtempSync(path.join(TMP, 'ud-'));
  require(path.join(ROOT, 'src/main/ipc/v2/ppt.handlers.js')).register({ handle: (ch, fn) => { handlers[ch] = fn; } }, () => ({ app: { getPath: () => userData } }));
  const r = await handlers['v2:saveCompositeSlide']({}, { notebookId: 7, pageId: 'ppt-page-2', imageBase64: fs.readFileSync(png(path.join(TMP, 'comp-in.png'), 32, 18, [1, 2, 3])).toString('base64') });
  ok(r && r.success && fs.existsSync(r.data.compositePath) && r.data.compositePath.startsWith(path.join(userData, 'generated-composites', '7')), 'v2:saveCompositeSlide 落盘成功（userData/generated-composites/<课程>）');
  const comp = png(path.join(TMP, 'composite-unique.png'), 77, 41, [200, 10, 10]);
  const compBytes = fs.readFileSync(comp);
  const pages = [
    { id: 'f1', pageNumber: 1, pageType: '封面', title: '本节封面', keyContent: [], imagePath: png(path.join(TMP, 'f-bg1.png'), 64, 36, [10, 10, 60]), compositeImagePath: comp },
    { id: 'f2', pageNumber: 2, pageType: '知识讲解', title: '有合成图的页', subtitle: '副标题', keyContent: ['合成图只在页面预览里显示，导出时不嵌整页图', '导出仍按底图加可编辑文字排版，老师能直接改字'], imagePath: png(path.join(TMP, 'f-bg2.png'), 64, 36, [10, 60, 10]), compositeImagePath: comp },
  ];
  const ex = await exportAndRead('合成图页', { notebook: { name: '合成图测试' }, pptPages: pages });
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(ex.outputPath));
  const media = await Promise.all(Object.keys(zip.files).filter((n) => /^ppt\/media\//.test(n) && !zip.files[n].dir).map((n) => zip.file(n).async('nodebuffer')));
  ok(!media.some((b) => b.equals(compBytes)), '导出没有把合成图当整页图嵌进去');
  ok(shape(ex.slides[1], 'yk-title') === '有合成图的页' && items(ex.slides[1]).length === 2 && shape(ex.slides[0], 'yk-cover-title') === '本节封面', '有合成图的页照样是可编辑文字（标题 / 要点 / 封面标题都是文本框）');
  const pptSrc = read('src/main/export/ppt.js');
  ok(!/pickFilePath\(page\.compositeImagePath\)|pickFilePath\(coverPage\?\.compositeImagePath\)/.test(pptSrc), 'ppt.js 不再读 compositeImagePath 作整页图（封面 / 内容页两处分支已删）');
}

async function partCompositor() {
  console.log('\n⑪ 合成图：共享规则生成区 / 不截断 / 真合成');
  const gen = spawnSync(process.execPath, [path.join(ROOT, 'scripts/gen-compositor-shared.js'), '--check'], { encoding: 'utf8' });
  ok(gen.status === 0, `gen-compositor-shared --check 无漂移（合成器里的共享规则与 slide-point-plan.js 逐字一致）${gen.status ? '：' + (gen.stderr || gen.stdout) : ''}`);
  const comp = read('src/renderer/src/v2/slide-compositor.js');
  ok(!/^\s*import\s/m.test(comp) && !/\brequire\(/.test(comp), '合成器仍零 import（服务器端原样注入无头 Chrome）');
  ok(!/function cTrunc/.test(comp) && !/\.slice\(0, (4|5)\)/.test(comp.replace(/String\(page\.pageType \|\| ''\)\.slice\(0, 4\)/g, '')) && !/'…'/.test(comp), '合成器不再截断加「…」、不再 slice(0,4/5) 丢要点');
  ok(/drawPlannedPoints\(ctx, \{ \.\.\.page, keyContent: points \}/.test(comp) && /spPlanPoints\(items, cfg\)/.test(comp), '统一参考主题合成路径的要点走共享规则 spPlanPoints');
  ok(/spIsDiagramImagePage\(page\)/.test(comp) && /'imageSource', 'imagePath'/.test(read('src/main/services/slide-composite.service.js')), '合成图认流程图页（服务器端 slimPage 带 imageSource / imagePath）');
  let bs = null; let chrome = null;
  try { bs = require(path.join(ROOT, 'src/server/browser-shim.js')); chrome = bs.findChromium(); } catch (_) { chrome = null; }
  if (!chrome) { ok(true, '（本机没有 chromium：真合成跳过，服务器部署后补跑）'); return; }
  const sc = require(path.join(ROOT, 'src/main/services/slide-composite.service.js'));
  const bg = png(path.join(TMP, 'cmp-bg.png'), 320, 180, [40, 80, 120]);
  const longPage = { id: 'cmp-long', pageNumber: 4, pageType: '知识讲解', title: '工具场景适配', subtitle: '3类核心适配要点，覆盖业务逻辑与合规风险', keyContent: L1.pages[6].keyContent.concat(Array.from({ length: 6 }, (_, i) => `补充第${i + 1}条：比较长的叙事句要点，用来看合成图放不下时是不是标「续」而不是截断`)), needImage: true };
  const outDir = path.join(TMP, 'composite-out');
  mute();
  let a; let b; let c;
  const themeTools = require('../src/shared/reference-theme');
  const theme = themeTools.resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
  try {
    a = await sc.compositeOnServer({ page: longPage, template: themeTools.templateFromTheme({ ...theme, contentLayout: 'side-by-side', accentColor: '#BF803A', background: '#100F0D', textColor: '#F2EDE1' }), imagePath: bg, outDir, BrowserWindow: bs.PwBrowserWindow });
    b = await sc.compositeOnServer({ page: { ...longPage, id: 'cmp-stacked' }, template: themeTools.templateFromTheme({ ...theme, contentLayout: 'stacked' }), imagePath: bg, outDir, BrowserWindow: bs.PwBrowserWindow });
    const diag = png(path.join(TMP, 'ppt-diagram-render-cmp.png'), 640, 260, [250, 250, 250]);
    c = await sc.compositeOnServer({ page: { id: 'cmp-diag', pageNumber: 5, pageType: '操作步骤', title: '实操步骤指引', subtitle: '4步完成', keyContent: ['一', '二'], imageSource: 'diagram', imagePath: diag, needImage: true }, template: themeTools.templateFromTheme(theme), imagePath: diag, outDir, BrowserWindow: bs.PwBrowserWindow });
  } finally { unmute(); }
  ok([a, b, c].every((p) => p && fs.existsSync(p) && fs.statSync(p).size > 5000), '无头 Chrome 真合成：老师确认的左右 / 上下排版超长要点页、流程图页均出 PNG');
  if (OUT_DIR) [a, b, c].forEach((p, i) => p && fs.copyFileSync(p, path.join(OUT_DIR, `合成图预览-${['杂志风超长要点', '默认版式超长要点', '流程图页'][i]}.png`)));
}

async function partHandler() {
  console.log('\n⑫ 真 handler：ppt:exportCourse 按节导出');
  const DATA = fs.mkdtempSync(path.join(TMP, 'data-'));
  process.env.YUKE_DATA_ROOT = DATA; process.env.YUKE_VECTOR_RETRIEVAL = '0'; process.env.YUKE_PG_URL = 'pglite://memory';
  delete process.env.YUKE_DEV_ACCOUNTING; delete process.env.YUKE_CREDIT_METER;
  const boot = require(path.join(ROOT, 'src/server/boot.js'));
  const shim = require(path.join(ROOT, 'src/server/electron-shim.js'));
  const ctx = require(path.join(ROOT, 'src/server/context.js'));
  mute();
  try { boot.install({ adminCodes: new Set(['YK-RF-ADMIN']) }); } finally { unmute(); }
  const T = 'YK-RF-T';
  const call = (ch, payload) => ctx.runAs({ userId: T }, async () => { const h = shim.handlers.get(ch); if (!h) return { success: false, error: `通道不存在 ${ch}` }; mute(); try { return await h({ sender: {} }, payload); } catch (e) { return { success: false, error: 'throw: ' + e.message }; } finally { unmute(); } });
  const dbq = (fn) => ctx.runAs({ userId: T }, () => fn(shim.dbFor(T)));
  const nb = await dbq((db) => db.createNotebook({ ...L1.notebook }));
  const nbId = Number(nb.id);
  await dbq(db => db.upsertWorkflowState(nbId, { pptExternalReferences: require('./deploy/fixtures/nightly-ppt-references.json') }));
  const pages = l1Pages();
  let r = await call('v2:savePptStage', { notebookId: nbId, pptPages: pages, lessonContext: L1.lessonContext, templateKey: 'pro_minimalist' });
  ok(r && r.success, `保存第 1 节课件（v2:savePptStage）${r && r.success ? '' : '：' + (r && r.error)}`);
  await dbq((db) => db.createArtifact({ notebookId: nbId, type: 'lecture_final', stage: 'lecture', title: '第 1 节讲稿', content: { finalScript: L1.lecture, draftScript: L1.lecture }, confirmed: false, status: 'draft', metadata: { lessonNumber: 1, topic: L1.lessonContext.topic } }));
  const otherLecture = L1.lecture.replace(/\[P(\d+)讲稿\]/g, '[第2节P$1]');
  const exPages = pages.map((p) => ({ ...p }));
  r = await call('ppt:exportCourse', { notebookId: nbId, templateKey: 'pro_minimalist', lectureScript: otherLecture, pptPages: exPages, exportLessonNumber: 1 });
  const fp = r && r.data && r.data.filePath;
  ok(r && r.success && fp && fs.existsSync(fp), `ppt:exportCourse 真导出写出文件${r && r.success ? '' : '：' + (r && r.error)}`);
  if (!fp || !fs.existsSync(fp)) return;
  const slides = await rc.readPptxSlides(fp);
  ok(shape(slides[0], 'yk-cover-title') === L1.lessonContext.topic && shape(slides[0], 'yk-cover-subtitle') === '第 1 节 · 2 学时', '封面取课件绑定的本节上下文（topic / 节次 / 学时）');
  ok(slides.length === 15 && slides.every((s, i) => s.notes.includes(`[P${i + 1}讲稿]`)) && !slides.some((s) => /第2节P/.test(s.notes)), '讲者备注取库里本节讲稿（不是页面传来的别节讲稿）');
  ok(Array.isArray(r.data.renderCheck) && r.data.renderCheck.length === 0 && Array.isArray(r.data.renderCheckLines), '回传成品体检结果（renderCheck / renderCheckLines，本节零提醒）');
  const helper = read('src/renderer/src/v2/stage-helpers.js');
  ok(/export function pptExportDoneMessage/.test(helper) && /pptExportDoneMessage\(response\.data\)/.test(read('src/renderer/src/v2/V2App.jsx')), '页面导出完成提示列「第 N 页：…」（pptExportDoneMessage）');
  const aa = read('src/main/services/auto-archive.service.js'); const wbh = read('src/main/ipc/workbench.handlers.js');
  ok(/ectx\.lessonContextOf\(artifact\)/.test(aa) && /lessonLectureScript/.test(aa) && /lessonContext: ectx\.lessonContextOf\(artifact\)/.test(wbh), '课程库归档 / 教师日志下载两条出 PPTX 的路同样取本节上下文 + 本节讲稿（同一份 ppt-export-context）');
}

/** 子进程：在变异下跑第 1 节导出，回核心判据 */
async function child() {
  const r = await exportAndRead(`变异-${CHILD}`, { notebook: L1.notebook, pptPages: l1Pages(), lectureScript: L1.lecture, lessonContext: L1.lessonContext });
  const c = coreL1(r);
  let diagramOk = null;
  if (CHILD === 'diagram') {
    const diagPng = png(path.join(TMP, 'ppt-diagram-render-m.png'), 128, 52, [250, 250, 250]);
    const d = await exportAndRead('变异-流程图', { notebook: { name: 'x' }, pptPages: [{ id: 'a', pageNumber: 1, pageType: '封面', title: '可验证交付实操课', keyContent: [] }, { id: 'b', pageNumber: 2, pageType: '操作步骤', layoutType: 'diagram-center', title: '实操步骤指引', subtitle: '', keyContent: ['梳理服装产品核心卖点并归类', '匹配适配传播场景与目标受众'], imagePath: diagPng, imageSource: 'diagram' }] });
    diagramOk = d.slides[1].pics.includes('yk-diagram') && items(d.slides[1]).length === 0;
  }
  process.stdout.write('\n@@RESULT@@' + JSON.stringify({ ...c, diagramOk }) + '\n');
}

function partMutation() {
  console.log('\n⑬ 变异自证（子进程改 ppt.js 源码）');
  const run = (m) => {
    const p = spawnSync(process.execPath, [__filename, '--child', m], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180000 });
    const line = String(p.stdout || '').split('\n').find((l) => l.startsWith('@@RESULT@@'));
    if (!line) return { error: (p.stderr || p.stdout || '').slice(-400) };
    return JSON.parse(line.slice('@@RESULT@@'.length));
  };
  const s = run('split');
  ok(!s.error && !s.s7 && !s.s14 && !s.noMissing && !s.noFragment && !s.noEllipsis && !s.checkClean, `恢复「按标点切 + 4 条上限 + 截 38 字」→ S7 / S14 / 丢条 / 残片 / 截断判据全挂，体检有提醒${s.error ? '：' + s.error : `（${(s.findings || []).length} 条）`}`);
  const t = run('truncate');
  ok(!t.error && !t.noEllipsis && (t.findings || []).some((f) => f.code === 'render-ellipsis'), `恢复副标题截断加「…」→「无…」判据挂、体检报 render-ellipsis${t.error ? '：' + t.error : ''}`);
  const cv = run('cover');
  ok(!cv.error && !cv.coverTitle && !cv.coverNoTools && (cv.findings || []).some((f) => f.code === 'cover-meta-long'), `封面塞回软件清单 / 标题回到「Claude开发课」→ 封面判据挂、体检报 cover-meta-long${cv.error ? '：' + cv.error : ''}`);
  const n = run('notes');
  ok(!n.error && !n.notesOk, `备注不取讲稿 → 「备注 = 讲稿段」判据挂${n.error ? '：' + n.error : ''}`);
  const d = run('diagram');
  ok(!d.error && d.diagramOk === false, `流程图页不单独排版 → 「标题条 + 整块流程图、无要点面板」判据挂${d.error ? '：' + d.error : ''}`);
}

(async () => {
  if (CHILD) { await child(); process.exit(0); }
  console.log('═══ verify-ppt-render-fidelity · 课件成品保真（要点不切不丢不截 / 成品回读体检 / 封面与备注 / 流程图页 / 合成图） ═══');
  partRules();
  await partL1();
  await partContinuation();
  partCheck();
  await partCheckConstructed();
  await partCalibration();
  await partGz();
  partCount();
  partNeedImage();
  await partDiagram();
  await partComposite();
  await partCompositor();
  await partHandler();
  partMutation();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { unmute(); console.error('✗ 脚本异常：', e); process.exit(1); });
