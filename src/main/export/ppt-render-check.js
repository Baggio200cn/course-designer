'use strict';
/**
 * ppt-render-check.js — 导出成品回读体检（2026-10-01 老师拍板 B；零 AI、确定性；只报不拦）
 *
 * 起因：老师导出的 FDE 第 1 节 PPTX 回读，库里的页数据是好的，成品却出现：副标题「3类」下面 4 条、半句残片成独立要点、
 *   「…」截断、整条要点丢失、封面塞满软件工具清单。导出前门禁（verify-delivery-gate）只看页 JSON，看不到渲染层造成的问题。
 *
 * 做法：导出写完 .pptx 后**读回成品本身**（jszip 解包 slideN.xml），按渲染时打的形状名认字：
 *   yk-title / yk-subtitle / yk-lead / yk-item-<n>（要点；路线图说明为 yk-item-<n>-d）/ yk-cover-title / yk-cover-subtitle / yk-cover-meta / yk-diagram。
 *   renderLog（ppt.js 渲染时记的「第几张幻灯片 ← 原始第几页、第几块续页、走哪条排版路」）把成品与库里的页对上。
 *
 * 检查（全部 warn，结果并入导出完成提示「第 N 页：…」）：
 *   ① render-count-mismatch：成品标题 / 副标题里「N项 / N个 / N大…」与该页可见条目数不一致（规则复用 ppt-count-consistency.inspectPage，
 *      拿不准不判的口径相同；流程图页按 diagram 节点数）；
 *   ② render-ellipsis：成品文字里有「…」而库里原文没有（= 渲染层截断）；
 *   ③ render-fragment：疑似残片条目（以 是/并/且/减少/无需/一律/仅需/从而/同时 开头，或不足 8 字且以 的/了/和/与/及/或 开头）——
 *      规则保守，宁漏勿误；校准（verify-ppt-render-fidelity 守着）：广纺织真 AI 课件 137 页 + FDE 真 AI 页 + 金样课件页 551 条要点零误报；
 *      老师第 1 节旧成品 5 个残片抓到 4 个（漏「为后续方案输出…」）。老师给的词表里「为」去掉了：36 份老师手做课件 4988 段文字里
 *      「为X搭建 / 为X撰写…」这类正常任务句占 19 条，留着就是误报；「仅」收窄为「仅需」（「仅展示衣服外观…」是正常描述）。
 *   ④ render-missing-point：库里有、成品里没有的要点（流程图页的要点在图里、全屏插图页不画字，这两类不查）；
 *   ⑤ cover-meta-long：封面元信息超过 40 字。
 */
const fs = require('fs');
const JSZip = require('jszip');
const sp = require('../../shared/slide-point-plan');
const cc = require('../../shared/ppt-count-consistency');

const decodeXml = (s) => String(s || '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');

function paragraphsOf(xml) {
  const paras = [];
  const pre = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  let m;
  while ((m = pre.exec(xml))) {
    let text = '';
    const tre = /<a:t>([^<]*)<\/a:t>|<a:br\/>/g;
    let t;
    while ((t = tre.exec(m[1]))) text += t[1] != null ? decodeXml(t[1]) : '\n';
    paras.push(text);
  }
  return paras;
}

const slideNo = (name) => Number((/(\d+)\.xml$/.exec(name) || [])[1]) || 0;

/** 读回 PPTX：[{ no, shapes:[{ name, text }], pics:[name], notes }] */
async function readPptxSlides(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => slideNo(a) - slideNo(b));
  const slides = [];
  for (const n of names) {
    const xml = await zip.file(n).async('string');
    const shapes = [];
    const re = /<p:sp>([\s\S]*?)<\/p:sp>/g;
    let m;
    while ((m = re.exec(xml))) {
      const name = decodeXml((/<p:cNvPr\b[^>]*\bname="([^"]*)"/.exec(m[1]) || [])[1] || '');
      const text = paragraphsOf(m[1]).join('\n').trim();
      shapes.push({ name, text });
    }
    const pics = [];
    const pr = /<p:pic>[\s\S]*?<p:cNvPr\b[^>]*\bname="([^"]*)"/g;
    while ((m = pr.exec(xml))) pics.push(decodeXml(m[1]));
    let notes = '';
    const relFile = zip.file(n.replace('slides/slide', 'slides/_rels/slide') + '.rels');
    if (relFile) {
      const rels = await relFile.async('string');
      const target = (/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/.exec(rels) || [])[1];
      const nf = target && zip.file(`ppt/notesSlides/${target}`);
      if (nf) {
        const nxml = await nf.async('string');
        // 备注页的正文占位（type="body"）；没有就取全部文字
        const body = (/<p:sp>(?:(?!<\/p:sp>)[\s\S])*?type="body"[\s\S]*?<\/p:sp>/.exec(nxml) || [])[0] || nxml;
        notes = paragraphsOf(body).join('\n').trim();
      }
    }
    slides.push({ no: slideNo(n), shapes, pics, notes });
  }
  return slides;
}

/** 疑似残片（保守）：被标点切开后的后半句常以连接词 / 副词开头 */
const FRAGMENT_HEAD = /^(是(?!否)|并(?![发行列购网])|且|减少|无需|一律|仅需|从而|同时)/;
const SHORT_FRAGMENT_HEAD = /^(的|了|和|与|或|及(?![时格早]))/;
function looksLikeFragment(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (FRAGMENT_HEAD.test(t)) return true;
  if (t.length < 8 && SHORT_FRAGMENT_HEAD.test(t)) return true;
  return false;
}

const normKey = (s) => String(s || '').replace(/[\s·•\-—|，,。.:：;；()（）《》「」"'“”、!！?？…]/g, '').toLowerCase();

function itemsOfSlides(slides) {
  const items = [];
  for (const s of slides) {
    const byIdx = new Map();
    for (const sh of s.shapes) {
      const m = /^yk-item-(\d+)(-d)?$/.exec(sh.name);
      if (!m) continue;
      const k = Number(m[1]);
      const cur = byIdx.get(k) || { head: '', desc: '' };
      if (m[2]) cur.desc = sh.text; else cur.head = sh.text;
      byIdx.set(k, cur);
    }
    [...byIdx.keys()].sort((a, b) => a - b).forEach((k) => {
      const it = byIdx.get(k);
      const lines = String(it.head || '').split('\n');
      items.push({ idx: k, head: lines[0] || '', text: [it.head, it.desc].filter(Boolean).join('\n') });
    });
  }
  return items;
}

/**
 * 体检（纯函数部分）：slides = readPptxSlides 结果；sourcePages = 交给导出器的原始页（与 renderLog.srcIndex 对齐）。
 * @returns {{ findings: Array<{level, code, where, detail}>, groups }}
 */
function inspectSlides(slides, { sourcePages = [], renderLog = [] } = {}) {
  const findings = [];
  const add = (code, where, detail) => findings.push({ level: 'warn', code, where, detail });
  const bySlide = new Map(slides.map((s) => [s.no, s]));

  // ⑤ 封面
  const cover = renderLog.find((r) => r.route === 'cover');
  if (cover && bySlide.get(cover.slideNo)) {
    const cs = bySlide.get(cover.slideNo);
    const meta = (cs.shapes.find((x) => x.name === 'yk-cover-meta') || {}).text || '';
    if (meta.length > 40) add('cover-meta-long', `第 ${cover.slideNo} 页（封面）`, `封面元信息 ${meta.length} 字，超过 40 字（长字段不该进封面）`);
    for (const sh of cs.shapes) if (/^yk-cover-/.test(sh.name) && /…|\.\.\./.test(sh.text)) add('render-ellipsis', `第 ${cover.slideNo} 页（封面）`, `封面文字被截断：「${sh.text}」`);
  }

  // 按原始页分组（续页归到同一原始页）
  const groups = new Map();
  renderLog.filter((r) => r.route !== 'cover').forEach((r) => {
    const key = Number(r.srcIndex);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  for (const [srcIndex, entries] of groups) {
    entries.sort((a, b) => a.slideNo - b.slideNo);
    const gSlides = entries.map((e) => bySlide.get(e.slideNo)).filter(Boolean);
    if (!gSlides.length) continue;
    const src = sourcePages[srcIndex] || {};
    const route = entries[0].route;
    const first = gSlides[0];
    const where = entries.length > 1 ? `第 ${entries[0].slideNo}–${entries[entries.length - 1].slideNo} 页` : `第 ${entries[0].slideNo} 页`;
    const title = (first.shapes.find((x) => x.name === 'yk-title') || {}).text || '';
    const subtitle = (first.shapes.find((x) => x.name === 'yk-subtitle') || {}).text || '';
    const items = itemsOfSlides(gSlides);
    const srcText = normKey([src.title, src.subtitle, src.summary, ...sp.pointItems(src.keyContent)].join(' '));
    // 截断判定要保留「…」本身比对：库里原文就写着「…」才算不是渲染层截的
    const srcRaw = [src.title, src.subtitle, src.summary, ...sp.pointItems(src.keyContent)].join('\n').replace(/\s/g, '');

    // ② 「…」截断：成品文字有「…」而库里原文没有
    for (const s of gSlides) {
      for (const sh of s.shapes) {
        if (!/^yk-/.test(sh.name) || !/…|\.\.\./.test(sh.text)) continue;
        if (sh.text.split('\n').every((ln) => !/…|\.\.\./.test(ln) || srcRaw.includes(ln.replace(/\s/g, '')))) continue;
        add('render-ellipsis', where, `文字被截断：「${sh.text}」`);
      }
    }

    const pointRoute = ['fullbleed', 'bullet', 'closing'].includes(route) || (route === 'route' && entries[0].routeFromKeyContent);
    // ① 标题 / 副标题数字 vs 可见条数
    let pseudo = null;
    if (pointRoute) pseudo = { title, subtitle, pageType: src.pageType || '', keyContent: items.map((it) => it.text) };
    else if (route === 'diagram') pseudo = { title, subtitle, pageType: src.pageType || '', layoutType: 'diagram-center', keyContent: [], diagram: src.diagram };
    if (pseudo) {
      for (const hit of cc.inspectPage(pseudo)) {
        const label = hit.field === 'title' ? '标题' : '副标题';
        add('render-count-mismatch', where, `${label}写「${hit.from}${hit.counter}」，成品可见 ${hit.count} ${route === 'diagram' ? '个流程节点' : '条'}`);
      }
    }
    if (!pointRoute) continue;
    // ③ 疑似残片
    for (const it of items) if (looksLikeFragment(it.head)) add('render-fragment', where, `疑似被切碎的半句成了独立要点：「${it.head}」`);
    // ④ 库里有、成品里没有
    const rendered = normKey(gSlides.map((s) => s.shapes.filter((x) => /^yk-/.test(x.name)).map((x) => x.text).join(' ')).join(' '));
    sp.pointItems(src.keyContent).forEach((pt, k) => {
      const key = normKey(pt);
      if (key && !rendered.includes(key)) add('render-missing-point', where, `库里第 ${k + 1} 条要点在成品里没有：「${pt}」`);
    });
  }
  return { findings, groups };
}

/** 读回 + 体检：exportCoursePpt 写完文件后调用 */
async function checkRenderedPptx(file, { sourcePages = [], renderLog = [] } = {}) {
  const slides = await readPptxSlides(file);
  const { findings } = inspectSlides(slides, { sourcePages, renderLog });
  return { findings, slideCount: slides.length, slides };
}

/** 导出完成提示用：「第 N 页：…」逐条 */
function describeFindings(findings, max = 12) {
  const list = (Array.isArray(findings) ? findings : []).map((f) => `${f.where}：${f.detail}`);
  if (list.length > max) return [...list.slice(0, max), `另有 ${list.length - max} 条（见导出日志）`];
  return list;
}

module.exports = { checkRenderedPptx, readPptxSlides, inspectSlides, looksLikeFragment, describeFindings, FRAGMENT_HEAD };
