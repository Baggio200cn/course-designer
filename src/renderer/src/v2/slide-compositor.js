/**
 * slide-compositor.js — 课件页合成（AI 配图 + 标题 / 要点 / 版式 → 1920×1080 PNG）
 *
 * 2026-09-27 服务端托管化第二块：这 ~590 行原来在 V2App.jsx 里，只能在老师的浏览器里跑（Canvas）。
 *   现在抽成一个**零 import、纯函数**的模块：
 *     · 页面端 import 它（单页配图 / 重新合成 / 桌面版批量）；
 *     · 服务器端读它的源码、去掉 export 关键字，注入无头 Chrome（browser-shim）执行同一份代码——
 *       配图批量搬到服务器后，合成与页面端逐字同源，不存在两份实现。
 *   约束：本文件不许 import 任何东西、不许用 React / 页面状态；落盘 I/O 只在 compositePageSlide 外壳里。
 *   字体：页面端用老师电脑的微软雅黑 / 宋体；服务器端经 fontconfig 同名映射到思源（Noto CJK），换行可能细微不同（老师 2026-09-27 拍板接受）。
 *
 * 2026-10-01 成品保真（老师拍板 A / E / F）：
 *   · 要点不切、不丢、不截：拆条与容量规则用共享规则 src/shared/slide-point-plan.js（与导出 ppt.js 同一份），
 *     由 scripts/gen-compositor-shared.js 生成进下方标记区（零 import 约束不变；`--check` 漂移即挂）。
 *     放不下 → 缩字号（有下限）→ 两栏 → 合成图画第一块并标「续 →」（导出会把其余条目放到「（续）」页）。标题 / 副标题 / lead 也不再加「…」。
 *   · 流程图页（配图是 diagram 代码渲染的流程图）：顶部标题条 + 整块流程图，不叠要点。
 *   · 合成图只给预览用；导出仍是「底图 + 可编辑文字」。
 */
/* ─────────────────────────────────────────────────────────────────
   Canvas Slide 合成工具（纯本地，无网络，使用系统字体）
   将 AI 背景图 + 文字覆层合成为 1920×1080 PNG
───────────────────────────────────────────────────────────────── */

/* <generated:slide-point-plan> 由 scripts/gen-compositor-shared.js 从 src/shared/slide-point-plan.js（plan-core 段）生成，勿手改 */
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
/* </generated:slide-point-plan> */

/** 十六进制颜色转 CSS rgb() 字符串 */
function hexToCssRgb(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return null;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgb(${r},${g},${b})`;
}

/** 加载 Image 元素（接受 base64 data URL 或任何 src） */
function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload  = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

/** RGB: #RRGGBB → [r, g, b] */
function hexToRgbArr(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return [0, 0, 0];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** 背景图全幅居中裁剪平铺（cover） */
function drawBgCover(ctx, img, W = 1920, H = 1080) {
  const bw = img.naturalWidth || img.width;
  const bh = img.naturalHeight || img.height;
  const sc = Math.max(W / bw, H / bh);
  ctx.drawImage(img, (W - bw * sc) / 2, (H - bh * sc) / 2, bw * sc, bh * sc);
}

/** 按宽度折行（中文友好，逐字符测量） */
function wrapByWidth(ctx, text, maxW) {
  const chars = String(text || '').split('');
  const lines = [];
  let cur = '';
  for (const ch of chars) {
    const t = cur + ch;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = ch; }
    else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * 画一段文字，不截断（2026-10-01）：先在 maxLines 行内按 size→min 缩字号；到下限仍放不下 → 用下限字号全文折行照画。
 * @returns {number} 实际占用高度（px）
 */
function drawFitText(ctx, text, x, y, maxW, o = {}) {
  const t = String(text || '').trim();
  if (!t) return 0;
  const weight = o.weight || 400;
  const family = o.family || '"Microsoft YaHei","PingFang SC",sans-serif';
  const maxLines = o.maxLines || 1;
  const lh = o.lineHeight || 1.22;
  let size = o.size || 24;
  const min = o.min || Math.min(size, 16);
  let lines;
  for (;;) {
    ctx.font = `${weight} ${size}px ${family}`;
    lines = wrapByWidth(ctx, t, maxW);
    if (lines.length <= maxLines || size <= min) break;
    size = Math.max(min, size - 2);
  }
  ctx.font = `${weight} ${size}px ${family}`;
  lines.forEach((l, i) => ctx.fillText(l, x, y + i * size * lh));
  return lines.length * size * lh;
}

/**
 * 画一块要点（共享规则规划：缩字号 → 两栏 → 放不下的标「续 →」，导出会拆「（续）」页）。条目不截断。
 * @param area { x, y, w, h, size, minSize, indent, colGap }（px）
 * @param o { color, descColor, badge(i) → { text, bg } | null, family }
 */
function drawPlannedPoints(ctx, page, area, o = {}) {
  const items = spPointItems(page.keyContent != null ? page.keyContent : page.keyPoints);
  if (!items.length) return;
  const family = o.family || '"Microsoft YaHei","PingFang SC",sans-serif';
  const cfg = { w: area.w, h: area.h, size: area.size, minSize: area.minSize, indent: area.indent || 0, colGap: area.colGap || 36, lineHeight: 1.3, descScale: 0.82, gapRatio: 0.45, maxCols: 1 };
  const plan = spPlanPoints(items, cfg);
  const chunk = plan.chunks[0];
  if (!chunk) return;
  const size = chunk.size; const cols = chunk.cols;
  const colW = (area.w - cfg.colGap * (cols - 1)) / cols;
  const descSize = Math.max(area.minSize * 0.85, Math.round(size * 0.82));
  let y = area.y;
  for (let r = 0; r < chunk.items.length; r += cols) {
    const row = chunk.items.slice(r, r + cols);
    let rowH = 0;
    row.forEach((it, k) => {
      const x = area.x + k * (colW + cfg.colGap);
      const badge = typeof o.badge === 'function' ? o.badge(r + k) : null;
      if (badge) {
        ctx.fillStyle = badge.bg || o.color || '#FFFFFF';
        ctx.beginPath(); ctx.arc(x + (badge.dot ? 10 : 14), y + size * 0.55, badge.dot ? 6 : 14, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFFFFF'; ctx.font = `700 16px ${family}`; ctx.textAlign = 'center';
        ctx.fillText(badge.text, x + 14, y + size * 0.55 + 6); ctx.textAlign = 'left';
      }
      const tx = x + (cfg.indent || 0); const tw = colW - (cfg.indent || 0);
      ctx.fillStyle = o.color || '#FFFFFF';
      ctx.font = `${it.desc ? 700 : 400} ${size}px ${family}`;
      const hl = wrapByWidth(ctx, it.head, tw);
      hl.forEach((l, i) => ctx.fillText(l, tx, y + size + i * size * 1.3));
      let h = hl.length * size * 1.3;
      if (it.desc) {
        ctx.fillStyle = o.descColor || o.color || '#FFFFFF';
        ctx.font = `400 ${descSize}px ${family}`;
        const dl = wrapByWidth(ctx, it.desc, tw);
        dl.forEach((l, i) => ctx.fillText(l, tx, y + h + descSize + i * descSize * 1.3));
        h += dl.length * descSize * 1.3;
      }
      rowH = Math.max(rowH, h);
    });
    y += rowH + 0.45 * size;
  }
  if (plan.chunks.length > 1) {
    const rest = plan.total - chunk.items.length;
    ctx.fillStyle = o.descColor || o.color || '#FFFFFF';
    ctx.font = `700 ${Math.max(16, Math.round(area.minSize))}px ${family}`;
    ctx.textAlign = 'right';
    ctx.fillText(`续 → 另 ${rest} 条在下一页`, area.x + area.w, area.y + area.h);
    ctx.textAlign = 'left';
  }
}

// Reference-driven composition. No built-in palettes or school templates.
function _drawCompositeCanvas(page, template, bgImg) {
  const t = template?.courseTheme;
  if (!t?.confirmed) throw new Error('请先确认课程视觉主题');
  const canvas = document.createElement('canvas');
  canvas.width = 1920; canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  const m = 1920 * t.marginPercent / 100, my = 1080 * t.marginPercent / 100;
  ctx.fillStyle = t.background; ctx.fillRect(0, 0, 1920, 1080);
  ctx.fillStyle = t.accentColor; ctx.textBaseline = 'top';
  const titleH = drawFitText(ctx, page.title, m, my, 1920 - m * 2, { family: t.titleFont, size: 56, min: 32, maxLines: 2 });
  const y = my + titleH + 30;
  const diagram = spIsDiagramImagePage(page) && spDiagramOwnsPage(page);
  const stacked = diagram || t.contentLayout === 'stacked';
  const iw = bgImg.naturalWidth || bgImg.width, ih = bgImg.naturalHeight || bgImg.height;
  const points = diagram ? [] : [page.subtitle, page.summary, ...spPointItems(page.keyContent)].filter(Boolean).filter((v,i,a) => a.indexOf(v) === i);
  const textHeight = points.reduce((sum, value, i) => sum + spItemHeight({ ...spSplitHeadDesc(value), text: value }, 36, 1920 - m * 2, { lineHeight: 1.3, minSize: 26 }) + (i ? 36 * .45 : 0), 0);
  const boxes = spImageTextBoxes({ x: m, y, w: 1920 - m * 2, h: 1080 - y - my }, { stacked, diagram, imageAspect: iw / ih, textHeight, gap: 36 });
  ctx.textBaseline = 'alphabetic';
  drawPlannedPoints(ctx, { ...page, keyContent: points }, { ...boxes.text, size: 36, minSize: 26 }, { family: t.bodyFont, color: t.textColor });
  const box = boxes.image;
  const captionH = page.imageCaption ? Math.min(box.h * .35, 110) : 0;
  const fitted = spContainImage({ width: iw, height: ih }, { ...box, h: box.h - captionH });
  ctx.drawImage(bgImg, fitted.x, fitted.y, fitted.w, fitted.h);
  if (captionH) {
    ctx.fillStyle = t.textColor;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';
    drawFitText(ctx, page.imageCaption, box.x + box.w / 2, fitted.y + fitted.h + 12, box.w, { family: t.bodyFont, size: 26, min: 18, maxLines: 3 });
    ctx.textAlign = 'left';
  }
  return canvas.toDataURL('image/png');
}

/** 纯合成：背景图 data URL → 合成后 PNG data URL（失败返回 ''）。服务器端在无头 Chrome 里调的就是它。 */
export async function compositeFromDataUrl(page, template, bgDataUrl) {
  if (!page || !bgDataUrl) return '';
  try {
    const bgImg = await loadImg(bgDataUrl);
    return _drawCompositeCanvas(page, template, bgImg) || '';
  } catch (err) {
    console.warn('[composite] P' + (page && page.pageNumber) + ' 合成失败:', err.message);
    return '';
  }
}

/**
 * 页面端外壳：读背景图（IPC，避免 Canvas taint）→ 合成 → 存盘，返回合成图路径（失败 ''）。
 * 行为与搬出 V2App 前逐字一致。
 */
export async function compositePageSlide(page, template, notebookId, api) {
  const imgSrc = page?.cutoutImagePath || page?.imagePath || page?.imageUrl;
  if (!page || !page.needImage || !imgSrc || /^https?:\/\//i.test(imgSrc)) return '';
  try {
    const b64Res = await api.readFileAsBase64V2(imgSrc);
    if (!b64Res?.success || !b64Res?.data) return '';
    const dataUrl = await compositeFromDataUrl(page, template, b64Res.data);
    if (!dataUrl) return '';
    const pngBase64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const saveRes = await api.saveCompositeSlideV2({ notebookId, pageId: page.id, imageBase64: pngBase64 });
    return saveRes?.success ? (saveRes.data?.compositePath || '') : '';
  } catch (err) {
    console.warn('[composite] P' + page.pageNumber + ' 合成失败:', err.message);
    return '';
  }
}
