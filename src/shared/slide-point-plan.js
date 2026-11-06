'use strict';
/**
 * slide-point-plan.js — 课件页「要点 → 版面」的唯一规则（2026-10-01 老师拍板：要点不切、不丢、不截；零 AI）
 *
 * 证据：老师导出的 FDE 第 1 节 15 页 PPTX 回读——
 *   ① 导出 ppt.js compactPoints 把 >34 字且含 ，；, 的要点按标点切碎、再 slice(0,4) 丢后面的
 *      → S3/S5/S10/S11 半句残片成独立要点；S7 丢「合规风险」类、S13 丢第三个考核维度、S14 丢「下节预告」；
 *   ② normalizePointText / truncateText 截到 38 字加「…」（S2 / S5）；
 *   ③ 合成图 slide-compositor 同样 slice(0,4) + cTrunc 加「…」。
 *
 * 规则（导出与合成图共用这一份；渲染层只排版，不改内容）：
 *   · 一条要点 = 一个条目：只按 keyContent 数组元素 / 换行拆分，绝不按逗号 / 分号切。
 *   · 「要点：说明」结构（冒号前 2–18 字、不含句读）→ 同一条目内拆成 主句 + 小字说明，不变成两条。
 *   · 放不下时依次：缩字号（不低于下限）→ 两栏 → 拆「（续）」页。绝不静默丢弃、不加「…」。
 *   · 字宽用确定性估算（中文 1em、拉丁约 0.56em）——导出（英寸 / 磅）与合成图（像素）喂同一套规则、各自的盒子。
 *
 * 唯一实现（铁律 6 式）：
 *   · 主进程：src/main/export/ppt.js、src/shared/ppt-count-consistency.js（条数以「最终渲染的条目」计）直接 require 本文件。
 *   · 合成图：src/renderer/src/v2/slide-compositor.js 必须零 import（服务器端把它原样注入无头 Chrome），
 *     所以 plan-core 段由 scripts/gen-compositor-shared.js **生成**进合成器的标记区；`--check` 漂移即挂（进 gate）。
 *     禁止手改合成器里的生成段。
 *   · plan-core 段里不许出现 require( / import / module（会被注入浏览器执行）。
 */

// <plan-core>
/** AI 文本里常混进的模板残渣（原 ppt.js sanitizePptText，逐条照搬）——只删残渣，不删内容 */
function spSanitizeText(value) {
  return String(value == null ? '' : value)
    .replace(/#[0-9A-Fa-f]{6}/g, '')
    .replace(/主体内容区?|页脚\/?活动提示区?|页脚提示区?/g, '')
    .replace(/大家好，欢迎来到今天的课堂/g, '')
    .replace(/这一段先把[^。]*讲透/g, '')
    .replace(/第\s*\d+\s*段必须[^。]*/g, '')
    .replace(/^单字标签[:：].*$/gm, '')
    .replace(/^\s*[路导模页结]\s*$/gm, '')
    .replace(/拓扑框线|编号盒子|UI面板/g, '')
    .replace(/帮助学生完成这一页的核心理解与动作[。.]?/g, '')
    .replace(/帮助学生[^。]{0,20}理解[^。]{0,20}动作[。.]?/g, '')
    .replace(/^\s*[-*]\s*/gm, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** 一条要点的清洗：残渣 + 行首编号 / 项目符号 + 泛标签前缀（「关键点：」这类标签不是内容）。不截断。 */
function spCleanPoint(value) {
  let t = spSanitizeText(value);
  // 行首编号：1. / 1、 / 1) / （1） / ① / • · ▸ —— 只认编号格式，不吃正文开头的数字（「2学时…」保留）
  t = t.replace(/^\s*(?:[（(]\s*\d{1,2}\s*[)）]|\d{1,2}\s*[.、．)）](?!\d)|[①-⑳]|[•·▸▪◦●○■□✓√])\s*/, '');
  t = t.replace(/^(关键点|课堂任务|成果提示|结论|重点)\s*[:：]\s*/i, '');
  return t.trim();
}

/** keyContent（数组或换行串）→ 条目文本数组。只按元素 / 换行拆；去空、去完全重复；不限条数、不截断。 */
function spPointItems(keyContent) {
  const raw = Array.isArray(keyContent)
    ? keyContent.map((x) => (x && typeof x === 'object' ? (x.text || x.title || '') : x))
    : String(keyContent == null ? '' : keyContent).split(/\r?\n/);
  const seen = {};
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    const t = spCleanPoint(raw[i]);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen[key]) continue;
    seen[key] = true;
    out.push(t);
  }
  return out;
}

/** 「要点：说明」→ { head, desc }；不符合结构 → { head: 原文, desc: '' }。
 *  冒号前 2–26 字且估算宽度 ≤ 20em、不含句读；说明 ≥ 2 字；冒号不在数字之间、不是网址（10:30 / http:// 不拆）。 */
function spSplitHeadDesc(text) {
  const t = String(text == null ? '' : text).trim();
  const m = /^([^:：]{2,26})(：|:(?![\/\d]))(.+)$/.exec(t);
  if (!m) return { head: t, desc: '' };
  const head = m[1].trim();
  const desc = m[3].trim();
  if (!desc || desc.length < 2 || spTextEm(head) > 20 || /[，。；;,!！?？]/.test(head)) return { head: t, desc: '' };
  return { head, desc };
}

/** 字宽估算（单位 em）：中文 / 全角 1、大写 0.68、小写与数字 0.56、空格 0.3、半角标点 0.4 */
function spTextEm(text) {
  const s = String(text == null ? '' : text);
  let em = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c >= 0x2e80) em += 1;
    else if (c === 32) em += 0.3;
    else if (c >= 65 && c <= 90) em += 0.68;
    else if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) em += 0.56;
    else em += 0.4;
  }
  return em;
}

/** 按宽度估算折行数（size 与 width 同一单位；乘 1.06 给逐字折行的行尾浪费留余量） */
function spLines(text, size, width) {
  if (!String(text == null ? '' : text).trim()) return 0;
  const w = spTextEm(text) * size * 1.06;
  return Math.max(1, Math.ceil(w / Math.max(1, width)));
}

/** 一段文字在 w × h 盒子里能用的最大字号（从 size 往下到 minSize，步长 0.5）；到下限仍放不下 → overflow:true（照常全文渲染，不截） */
function spFitText(text, box) {
  const b = box || {};
  const lh = b.lineHeight || 1.2;
  const maxLines = b.maxLines || 99;
  for (let s = b.size; s >= b.minSize - 1e-6; s -= 0.5) {
    const n = spLines(text, s, b.w);
    if (n <= maxLines && n * s * lh <= b.h) return { size: s, lines: n, overflow: false };
  }
  return { size: b.minSize, lines: spLines(text, b.minSize, b.w), overflow: true };
}

function spItemHeight(item, size, colW, cfg) {
  const textW = colW - (cfg.indent || 0);
  const lh = cfg.lineHeight || 1.22;
  const descSize = Math.max(cfg.minSize * 0.85, size * (cfg.descScale || 0.82));
  let h = spLines(item.head, size, textW) * size * lh;
  if (item.desc) h += spLines(item.desc, descSize, textW) * descSize * lh;
  return h;
}

function spBlockHeight(items, size, cols, cfg) {
  const colW = (cfg.w - (cfg.colGap || 0) * (cols - 1)) / cols;
  const gap = (cfg.gapRatio == null ? 0.45 : cfg.gapRatio) * size;
  let total = 0;
  let rows = 0;
  for (let i = 0; i < items.length; i += cols) {
    let rowH = 0;
    for (let k = i; k < Math.min(items.length, i + cols); k += 1) rowH = Math.max(rowH, spItemHeight(items[k], size, colW, cfg));
    total += rowH;
    rows += 1;
  }
  return total + gap * Math.max(0, rows - 1);
}

function spFitChunk(items, cfg) {
  const step = cfg.step || 0.5;
  for (let s = cfg.size; s >= cfg.minSize - 1e-6; s -= step) {
    if (spBlockHeight(items, s, 1, cfg) <= cfg.h) return { size: s, cols: 1 };
  }
  if (items.length >= 2 && (cfg.maxCols || 2) >= 2) {
    for (let s = cfg.size; s >= cfg.minSize - 1e-6; s -= step) {
      if (spBlockHeight(items, s, 2, cfg) <= cfg.h) return { size: s, cols: 2 };
    }
  }
  return null;
}

/**
 * 要点排版计划（唯一规则）。
 * @param {Array<string|{head,desc}>} points  条目（spPointItems 的结果）
 * @param {object} box  { w, h, size, minSize, lineHeight?, descScale?, gapRatio?, indent?, colGap?, maxCols?, step? }（同一单位）
 * @returns {{ chunks: Array<{ items:{head,desc,text}[], start:number, size:number, cols:number, overflow:boolean }>, total:number }}
 *   chunks.length > 1 = 需要「（续）」页；每条目只出现一次、顺序不变；overflow = 单条在下限字号仍放不下（照常全文渲染）。
 */
function spPlanPoints(points, box) {
  const cfg = box || {};
  const items = (Array.isArray(points) ? points : []).map((p) => {
    if (p && typeof p === 'object') return { head: String(p.head || ''), desc: String(p.desc || ''), text: String(p.text || ((p.head || '') + (p.desc ? '：' + p.desc : ''))) };
    const hd = spSplitHeadDesc(p);
    return { head: hd.head, desc: hd.desc, text: String(p) };
  }).filter((it) => it.head || it.desc);
  if (!items.length) return { chunks: [], total: 0 };
  const one = spFitChunk(items, cfg);
  if (one) return { chunks: [{ items, start: 0, size: one.size, cols: one.cols, overflow: false }], total: items.length };
  // 拆页：先按下限字号贪心数出需要几页，再按条数均分（避免「5 条 + 1 条」），均分放不下就用贪心结果
  const minCfg = { ...cfg, size: cfg.minSize };
  const greedy = [];
  let cur = [];
  for (let i = 0; i < items.length; i += 1) {
    const next = cur.concat([items[i]]);
    if (cur.length && !spFitChunk(next, minCfg)) { greedy.push(cur); cur = [items[i]]; } else cur = next;
  }
  if (cur.length) greedy.push(cur);
  const k = greedy.length;
  let groups = [];
  const per = Math.ceil(items.length / k);
  for (let i = 0; i < items.length; i += per) groups.push(items.slice(i, i + per));
  if (groups.length !== k || groups.some((g) => g.length > 1 && !spFitChunk(g, minCfg))) groups = greedy;
  const chunks = [];
  let start = 0;
  for (let g = 0; g < groups.length; g += 1) {
    const fit = spFitChunk(groups[g], cfg);
    chunks.push({ items: groups[g], start, size: fit ? fit.size : cfg.minSize, cols: fit ? fit.cols : 1, overflow: !fit });
    start += groups[g].length;
  }
  return { chunks, total: items.length };
}

/** 2026-10-03 老师拍板（FDE 第 1 节 S14 总结页只剩 4 张被截成「…」的卡片、要点全没了）：
 *  代码渲染的图「独占整页」（标题条 + 整块图、不显示要点）只给三类页——步骤类流程图（flowchart / flow / process / timeline）、清单（checklist，簇E 安全清单 / 考核表）与表格版式页（验收标准，老师定「不变」）。
 *  其余（总结 / 知识卡片 cards / 思维导图 mindmap / 非表格版式的对比 compare）照常显示要点：生成端不再代码渲染（走文生图），导出端遇到存量的这类代码图就不用它、显示要点。唯一判定。 */
const SP_DIAGRAM_OWN_RE = /^(flowchart|flow|process|timeline|checklist|checkbox)$/i;   // 清单（簇E 安全清单 / 考核表专属页）保留
function spDiagramOwnsPage(page) {
  const p = page || {};
  if (String(p.layoutType || '').trim().toLowerCase() === 'table') return true;
  return SP_DIAGRAM_OWN_RE.test(String((p.diagram && p.diagram.diagramType) || '').trim());
}
/** 这页的配图是不是 diagram 代码渲染的流程图（导出 / 合成图单独排版：顶部标题条 + 整块流程图，不叠要点面板）。
 *  双重认定：页上来源标记 imageSource==='diagram'（出图入口写）且图片文件确是代码渲染产物（*diagram-render*）——老师后来换成自己的照片时标记失效。 */
function spIsDiagramImagePage(page) {
  const p = page || {};
  if (p.imageSource !== 'diagram') return false;
  const file = String(p.imagePath || '').split(/[\\/]/).pop() || '';
  return /diagram-render/i.test(file);
}
/** Geometry only: keep the teacher's placement and palette; never crop or stretch evidence. */
function spContainImage(source, box) {
  if (![source.width, source.height, box.w, box.h].every(v => Number.isFinite(v) && v > 0)) throw new Error('配图尺寸无效，不能按猜测比例导出。');
  const scale = Math.min(box.w / source.width, box.h / source.height);
  const w = source.width * scale, h = source.height * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

function spImageTextBoxes(area, { stacked, diagram, imageAspect, textHeight, gap }) {
  if (![area.w, area.h].every(v => Number.isFinite(v) && v > 0)) throw new Error('页面可排版空间不足，请拆分文字后导出。');
  if (diagram) return { text: { ...area, h: 0 }, image: { ...area } };
  if (stacked) {
    // Short copy releases space to the image; dense copy continues on another slide.
    // Reserve a readable image, instead of squeezing it into the remainder after all text.
    const available = area.h - gap;
    if (!(available > 0)) throw new Error('页面可排版空间不足，请拆分文字后导出。');
    const h = Math.min(available * .52, Math.max(available * .25, textHeight));
    return { text: { ...area, h }, image: { x: area.x, y: area.y + h + gap, w: area.w, h: available - h } };
  }
  const available = area.w - gap;
  const imageW = Math.min(available * .55, Math.max(available * .38, area.h * imageAspect));
  return { text: { ...area, w: available - imageW }, image: { x: area.x + area.w - imageW, y: area.y, w: imageW, h: area.h } };
}
// </plan-core>

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    sanitizeText: spSanitizeText,
    cleanPoint: spCleanPoint,
    pointItems: spPointItems,
    splitHeadDesc: spSplitHeadDesc,
    textEm: spTextEm,
    estimateLines: spLines,
    fitText: spFitText,
    planPoints: spPlanPoints,
    itemHeight: spItemHeight,
    isDiagramImagePage: spIsDiagramImagePage,
    diagramOwnsPage: spDiagramOwnsPage,
    containImage: spContainImage,
    imageTextBoxes: spImageTextBoxes,
  };
}
