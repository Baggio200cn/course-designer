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
  const cfg = { w: area.w, h: area.h, size: area.size, minSize: area.minSize, indent: area.indent || 0, colGap: area.colGap || 36, lineHeight: 1.3, descScale: 0.82, gapRatio: 0.45 };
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

/** Guizang Hero 页类型集合（暗色全幅英雄布局） */
const _GUIZANG_HERO_SET = new Set(['封面', '模块页', '路线图', '课程导入']);

/**
 * Guizang Hero 渲染器：暗色全幅背景 + 放射光晕 + 幽灵字 + kicker + 衬线大标题
 */
function _renderGuizangHero(ctx, bgImg, page, template) {
  const W = 1920, H = 1080;
  const SERIF = '"SimSun","FangSong","STSong","Songti SC",serif';
  const SANS  = '"PingFang SC","Microsoft YaHei",sans-serif';
  const MONO  = '"Consolas","Courier New","IBM Plex Mono",monospace';

  // 1. 背景图全幅
  drawBgCover(ctx, bgImg, W, H);

  // 2. 2026-08-11 老师拍板方案A：整块 86% 压暗改三段渐变遮罩——
  //    左侧文字热区压暗保可读，右侧配图透出来（隔纱不隔墙）
  const [hr, hg, hb] = hexToRgbArr(template?.heroBackground || '#0A1F3D');
  const heroGrad = ctx.createLinearGradient(0, 0, W, 0);
  heroGrad.addColorStop(0, `rgba(${hr},${hg},${hb},0.86)`);
  heroGrad.addColorStop(0.45, `rgba(${hr},${hg},${hb},0.78)`);
  heroGrad.addColorStop(0.72, `rgba(${hr},${hg},${hb},0.42)`);
  heroGrad.addColorStop(1, `rgba(${hr},${hg},${hb},0.16)`);
  ctx.fillStyle = heroGrad;
  ctx.fillRect(0, 0, W, H);

  // 3. 放射光晕（左中，accentColor 微弱辉光）
  const [ar, ag, ab] = hexToRgbArr(template?.accentColor || '#F0A500');
  const glow = ctx.createRadialGradient(460, 420, 0, 460, 420, 700);
  glow.addColorStop(0, `rgba(${ar},${ag},${ab},0.20)`);
  glow.addColorStop(1, `rgba(${ar},${ag},${ab},0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // 4. 幽灵文字（页型，衬线超大字，右下角，7% 不透明）
  const ghostText = String(page.pageType || '').slice(0, 4);
  if (ghostText) {
    ctx.save();
    ctx.font      = `300 300px ${SERIF}`;
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.textAlign = 'right';
    ctx.fillText(ghostText, 1890, 1010);
    ctx.textAlign = 'left';
    ctx.restore();
  }

  // 5. Kicker（monospace，ruleColor，标题上方）
  const kicker  = page.kicker || page.pageType || '';
  const kickerY = 556;
  const [rr, rg, rb] = hexToRgbArr(template?.ruleColor || template?.accentColor || '#F0A500');
  if (kicker) {
    ctx.fillStyle = `rgb(${rr},${rg},${rb})`;
    ctx.font      = `500 22px ${MONO}`;
    ctx.fillText(String(kicker).toUpperCase(), 80, kickerY);
  }

  // 6. Kicker 下横线（ruleColor 88%，2px，900px 宽）
  ctx.strokeStyle = `rgba(${rr},${rg},${rb},0.88)`;
  ctx.lineWidth   = 2;
  ctx.beginPath();
  ctx.moveTo(80,  kickerY + 14);
  ctx.lineTo(980, kickerY + 14);
  ctx.stroke();

  // 7. 衬线大标题（不截断：缩字号，最多 2 行）
  const title     = String(page.title || '').trim();
  const titleSize = title.length > 16 ? 58 : (title.length > 10 ? 70 : 82);
  ctx.fillStyle   = '#FFFFFF';
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur  = 16;
  const titleH = drawFitText(ctx, title, 80, kickerY + 80, 1700, { size: titleSize, min: 40, weight: 700, family: SERIF, maxLines: 2, lineHeight: 1.12 });
  ctx.shadowBlur  = 0;

  // 8. Lead 文字（摘要/副标题，26px sans，白色 58%；不截断，最多 2 行内缩字号）
  const lead = String(page.summary || page.subtitle || '').trim();
  if (lead) {
    ctx.fillStyle = 'rgba(255,255,255,0.58)';
    drawFitText(ctx, lead, 80, kickerY + 80 + Math.max(titleSize, titleH) + 24, 1700, { size: 26, min: 18, family: SANS, maxLines: 2 });
  }

  // 9. 右下角页码（mono，白色 28%）
  if (page.pageNumber != null) {
    ctx.font      = `400 20px ${MONO}`;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.textAlign = 'right';
    ctx.fillText(String(page.pageNumber).padStart(2, '0'), 1860, 1055);
    ctx.textAlign = 'left';
  }
}

/**
 * Guizang Content 渲染器：左侧纸面板（45%）+ 右侧图片 + 衬线标题 + 要点列表
 */
function _renderGuizangContent(ctx, bgImg, page, template) {
  const W       = 1920, H = 1080;
  const PANEL_W = 864;
  const SERIF   = '"SimSun","FangSong","STSong","Songti SC",serif';
  const SANS    = '"PingFang SC","Microsoft YaHei",sans-serif';
  const MONO    = '"Consolas","Courier New","IBM Plex Mono",monospace';

  // 1. 背景图全幅（右侧可见）
  drawBgCover(ctx, bgImg, W, H);

  // 2. 左侧纸面板（2026-08-11 方案A：93% 实心改三段渐变——文字热区实、右缘融进配图）
  const [pr, pg, pb] = hexToRgbArr(template?.paperPanel || template?.background || '#F1F3F5');
  const panelGrad = ctx.createLinearGradient(0, 0, PANEL_W + 150, 0);
  panelGrad.addColorStop(0, `rgba(${pr},${pg},${pb},0.92)`);
  panelGrad.addColorStop(0.68, `rgba(${pr},${pg},${pb},0.86)`);
  panelGrad.addColorStop(0.9, `rgba(${pr},${pg},${pb},0.4)`);
  panelGrad.addColorStop(1, `rgba(${pr},${pg},${pb},0)`);
  ctx.fillStyle = panelGrad;
  ctx.fillRect(0, 0, PANEL_W + 150, H);

  // 3. 左侧 4px 强调色竖条
  const [ar, ag, ab] = hexToRgbArr(template?.accentColor || '#2E86DE');
  ctx.fillStyle = `rgb(${ar},${ag},${ab})`;
  ctx.fillRect(0, 0, 4, H);

  // 4. 面板深浅判断（深色面板用白字）
  const panelLuma   = pr * 0.299 + pg * 0.587 + pb * 0.114;
  const isDarkPanel = panelLuma < 128;
  const [ir, ig, ib] = hexToRgbArr(template?.textColor || '#0A1F3D');
  const inkColor    = isDarkPanel ? '#FFFFFF' : `rgb(${ir},${ig},${ib})`;
  const inkFaded    = isDarkPanel ? 'rgba(255,255,255,0.55)' : `rgba(${ir},${ig},${ib},0.55)`;

  // 5. 幽灵文字（页型前两字，超大衬线，面板左下，6% 不透明）
  const ghostText = String(page.pageType || '').slice(0, 2);
  if (ghostText) {
    ctx.save();
    ctx.font      = `300 260px ${SERIF}`;
    ctx.fillStyle = isDarkPanel ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.fillText(ghostText, 28, 1130);
    ctx.restore();
  }

  // 6. Kicker 标签
  const kicker  = page.kicker || page.pageType || '';
  const kickerY = 68;
  const [rr, rg, rb] = hexToRgbArr(template?.ruleColor || template?.accentColor || '#F0A500');
  if (kicker) {
    ctx.fillStyle = `rgb(${rr},${rg},${rb})`;
    ctx.font      = `500 20px ${MONO}`;
    ctx.fillText(String(kicker).toUpperCase(), 48, kickerY);
  }

  // 7. Kicker 下横线（accentColor 25%，1px）
  ctx.strokeStyle = `rgba(${ar},${ag},${ab},0.25)`;
  ctx.lineWidth   = 1;
  ctx.beginPath();
  ctx.moveTo(48, kickerY + 14);
  ctx.lineTo(PANEL_W - 32, kickerY + 14);
  ctx.stroke();

  // 8. 衬线标题（不截断：缩字号，最多 2 行）
  const title     = String(page.title || '').trim();
  const titleSize = title.length > 14 ? 46 : (title.length > 8 ? 56 : 68);
  ctx.fillStyle   = inkColor;
  ctx.shadowColor = isDarkPanel ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.1)';
  ctx.shadowBlur  = 8;
  const titleH = drawFitText(ctx, title, 48, 148 + titleSize, PANEL_W - 80, { size: titleSize, min: 34, weight: 700, family: SERIF, maxLines: 2, lineHeight: 1.12 });
  ctx.shadowBlur  = 0;
  let cursor = 148 + Math.max(titleSize, titleH);

  // 9. 副标题（不截断，最多 2 行内缩字号）
  if (page.subtitle) {
    ctx.fillStyle = inkFaded;
    cursor += drawFitText(ctx, page.subtitle, 48, cursor + 36, PANEL_W - 80, { size: 22, min: 16, family: SANS, maxLines: 2 }) + 12;
  }

  // 10. 要点列表（共享规则：缩字号 → 两栏 → 标「续 →」；不截断、不限 5 条）
  drawPlannedPoints(ctx, page, { x: 48, y: cursor + 28, w: PANEL_W - 96, h: H - 48 - (cursor + 28), size: 24, minSize: 17, indent: 28, colGap: 28 }, {
    color: inkFaded, descColor: inkFaded, family: SANS,
    badge: () => ({ text: '', dot: true, bg: `rgb(${ar},${ag},${ab})` }),
  });

  // 11.（2026-08-11 方案A）原右缘 110px 软化补丁已并入面板三段渐变，此处不再叠加

  // 12. 配图底部中文图注（吕老师需求：真实字体叠加右侧照片底部，零乱码）
  if (page.imageCaption) {
    _drawImageCaptionBar(ctx, page.imageCaption, PANEL_W, 0, W - PANEL_W, H, template?.accentColor || '#E91E8C');
  }
}

/** 把背景图 cover 进指定矩形（带裁剪），用于杂志风右侧配图框 */
function drawBgCoverRect(ctx, img, x, y, w, h) {
  const bw = img.naturalWidth || img.width;
  const bh = img.naturalHeight || img.height;
  const sc = Math.max(w / bw, h / bh);
  const dw = bw * sc, dh = bh * sc;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

/**
 * 配图底部中文图注条（2026-06 吕老师：配图里有中文概要又怕乱码）。
 *   在给定图片矩形底部叠加「半透明渐变 + 红竖条 + 真实字体白字」。
 *   文字 100% 由 Canvas 真实字体绘制 → 物理零乱码；图片本身仍守零文字铁律。
 *   2026-10-01：不再截断加「…」——先缩字号（26→18），仍放不下就折两行、图注条加高。
 */
function _drawImageCaptionBar(ctx, text, x, y, w, h, accent) {
  const cap = String(text || '').trim();
  if (!cap) return;
  const SANS = '"PingFang SC","Microsoft YaHei","SimHei",sans-serif';
  let size = 26;
  let lines;
  for (;;) {
    ctx.font = `700 ${size}px ${SANS}`;
    lines = wrapByWidth(ctx, cap, w - 56);
    if (lines.length <= 1 || size <= 18) break;
    size -= 2;
  }
  const barH = 52 + lines.length * size * 1.25;
  const by = y + h - barH;
  const g = ctx.createLinearGradient(0, by, 0, y + h);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.82)');
  ctx.fillStyle = g; ctx.fillRect(x, by, w, barH);
  const [ar, ag, ab] = hexToRgbArr(accent || '#C0392B');
  ctx.fillStyle = `rgb(${ar},${ag},${ab})`;
  ctx.fillRect(x + 18, y + h - 22 - lines.length * size * 1.25, 5, lines.length * size * 1.25);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${size}px ${SANS}`;
  ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 4;
  lines.forEach((l, i) => ctx.fillText(l, x + 34, y + h - 28 - (lines.length - 1 - i) * size * 1.25));
  ctx.shadowBlur = 0;
}

/**
 * 杂志编排风渲染器（2026-06 老师需求：课件长成杂志/编辑设计风）
 *   米底纸感 + 红黑撞色 + 粗衬线大标题 + 编号故事卡片 + 右侧框图 + 底部角色/页脚条。
 *   配图作为"框内插图"（配合配图借鉴的暖调），文字全部由 Canvas 真实字体绘制（零乱码）。
 */
function _renderMagazineSlide(ctx, bgImg, page, template) {
  const W = 1920, H = 1080;
  const SERIF = '"SimSun","FangSong","STSong","Songti SC",serif';
  const SANS  = '"PingFang SC","Microsoft YaHei","SimHei",sans-serif';
  const MONO  = '"Consolas","Courier New","IBM Plex Mono",monospace';
  const cream  = template?.background || '#F2ECE1';
  const ink    = template?.textColor || '#1A1A1A';
  const accent = template?.accentColor || '#C0392B';
  const ink2   = '#5b5b5b';
  const M = 96;
  const isHero = ['封面', '模块页', '路线图', '课程导入'].includes(page.pageType);

  // 1. 米底纸感 + 极淡斜纹
  ctx.fillStyle = cream; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalAlpha = 0.025; ctx.strokeStyle = ink; ctx.lineWidth = 1;
  for (let x = -H; x < W; x += 14) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke(); }
  ctx.restore();

  // 2. 顶部红线 + small-caps kicker
  const kicker = String(page.kicker || page.pageType || '');
  ctx.fillStyle = accent; ctx.fillRect(M, M - 26, 360, 4);
  if (kicker) { ctx.font = `700 18px ${MONO}`; ctx.fillStyle = accent; ctx.textBaseline = 'alphabetic'; ctx.fillText(kicker.toUpperCase().slice(0, 40), M, M - 36); }

  // 3. 右侧配图框（黑边 + 角标 VISUAL）
  const imgW = Math.round(W * 0.40), imgX = W - imgW - M, imgY = M + 8, imgH = isHero ? H - 2 * M - 8 : 560;
  if (bgImg) { drawBgCoverRect(ctx, bgImg, imgX, imgY, imgW, imgH);
    // 配图底部中文图注（吕老师需求：真实字体叠加，零乱码）
    _drawImageCaptionBar(ctx, page.imageCaption, imgX, imgY, imgW, imgH, accent);
    ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.strokeRect(imgX, imgY, imgW, imgH);
    ctx.fillStyle = '#111'; ctx.fillRect(imgX + imgW - 150, imgY, 150, 40); ctx.fillStyle = accent; ctx.font = `700 14px ${MONO}`; ctx.fillText('VISUAL', imgX + imgW - 134, imgY + 26); }
  const colW = (bgImg ? imgX : W - M) - M - 56;

  // 4. 粗衬线大标题（缩字号到 2 行；到下限仍放不下就全文折行，不丢行）
  const title = String(page.title || '').trim();
  let tSize = isHero ? 92 : 74;
  ctx.fillStyle = ink; ctx.font = `900 ${tSize}px ${SERIF}`;
  let tLines = wrapByWidth(ctx, title, colW);
  while (tLines.length > 2 && tSize > 52) { tSize -= 6; ctx.font = `900 ${tSize}px ${SERIF}`; tLines = wrapByWidth(ctx, title, colW); }
  let ty = M + (isHero ? 150 : 120);
  ctx.font = `900 ${tSize}px ${SERIF}`; ctx.fillStyle = ink;
  tLines.forEach((l) => { ctx.fillText(l, M, ty); ty += tSize * 1.12; });

  // 5. lead 摘要（不截断：3 行内缩字号）
  const lead = String(page.summary || page.subtitle || '').trim();
  if (lead) { ctx.fillStyle = ink2; ty += 8; ty += drawFitText(ctx, lead, M, ty, colW, { size: 26, min: 18, family: SANS, maxLines: 3, lineHeight: 1.5 }) - 26 * 0.5; }

  // 6. 黑色粗分隔
  ty += 18; ctx.fillStyle = '#111'; ctx.fillRect(M, ty, colW, 5); ty += 40;

  // 7. keyContent → 编号卡片（共享规则：缩字号 → 两栏 → 标「续 →」；「要点：说明」主句 + 小字说明；不截断）
  ctx.fillStyle = '#EDE5D8'; ctx.fillRect(M, ty - 18, colW, H - M - ty + 6);
  ctx.fillStyle = accent; ctx.fillRect(M, ty - 18, 6, H - M - ty + 6);
  drawPlannedPoints(ctx, page, { x: M + 26, y: ty - 6, w: colW - 52, h: H - M - ty - 6, size: 28, minSize: 18, indent: 46, colGap: 30 }, {
    color: ink, descColor: ink2, family: SANS,
    badge: (i) => ({ text: String(i + 1), bg: accent }),
  });

  // 8. 底部角色/页脚条
  ctx.fillStyle = '#111'; ctx.fillRect(M, H - M + 30, W - 2 * M, 3);
  ctx.fillStyle = '#111'; ctx.font = `700 18px ${MONO}`;
  ctx.fillText(String(template?._footerLeft || page.kicker || '驭课').toUpperCase().slice(0, 46), M, H - M + 58);
  if (page.pageNumber != null) { ctx.textAlign = 'right'; ctx.fillStyle = accent; ctx.font = `900 22px ${MONO}`; ctx.fillText(String(page.pageNumber).padStart(2, '0'), W - M, H - M + 58); ctx.textAlign = 'left'; }
}

/**
 * 流程图页（2026-10-01 老师拍板 E）：配图是 diagram 代码渲染的流程图 → 顶部标题条 + 下方整块放流程图（等比、顶对齐、白底卡），
 *   不叠要点（流程图里已含步骤）。与导出 ppt.js renderDiagramSlide 同一版式。
 */
function _renderDiagramSlide(ctx, bgImg, page, template) {
  const W = 1920, H = 1080;
  const FONT = '"Microsoft YaHei","PingFang SC","SimHei",sans-serif';
  const bg = template?.background || template?.heroBackground || '#0F2A44';
  const accentCss = hexToCssRgb(template?.accentColor) || 'rgb(59,180,229)';
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // 顶部标题条
  ctx.fillStyle = 'rgba(5,5,5,0.65)'; ctx.fillRect(0, 0, W, 187);
  ctx.fillStyle = accentCss; ctx.fillRect(0, 0, 14, 187);
  ctx.fillStyle = '#FFFFFF';
  drawFitText(ctx, page.title, 40, 92, 1500, { size: 52, min: 34, weight: 700, family: FONT, maxLines: 1 });
  if (page.subtitle) { ctx.fillStyle = accentCss; drawFitText(ctx, page.subtitle, 42, 152, 1500, { size: 26, min: 20, family: FONT, maxLines: 1 }); }
  if (page.pageType) { ctx.fillStyle = accentCss; ctx.font = `italic 22px ${FONT}`; ctx.textAlign = 'right'; ctx.fillText(String(page.pageType), 1880, 72); ctx.textAlign = 'left'; }
  // 白底卡 + 流程图（contain，顶对齐）
  const box = { x: 64, y: 214, w: W - 128, h: H - 214 - 40 };
  const bw = bgImg.naturalWidth || bgImg.width; const bh = bgImg.naturalHeight || bgImg.height;
  const sc = Math.min(box.w / bw, box.h / bh);
  const dx = box.x + (box.w - bw * sc) / 2;
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(dx - 12, box.y - 12, bw * sc + 24, bh * sc + 24);
  ctx.drawImage(bgImg, dx, box.y, bw * sc, bh * sc);
}

/**
 * 合成单张 Slide 为 1920×1080 PNG
 * 流程图页单独排版；magazine 模板走杂志编排渲染；Guizang 模板走 Hero/Content 分支；其余保持原底部渐变布局（向后兼容）。
 */

function _drawCompositeCanvas(page, template, bgImg) {
  try {

    // 2. 创建 1920×1080 Canvas
    const canvas = document.createElement('canvas');
    canvas.width  = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');

    // 3·0. 流程图页（E）：标题条 + 整块流程图，不叠要点
    if (spIsDiagramImagePage(page)) {
      _renderDiagramSlide(ctx, bgImg, page, template);
      return canvas.toDataURL('image/png');
    }

    // 3a. 杂志编排风：米底 + 红黑撞色 + 编号卡片 + 框图（2026-06 老师需求）
    if (template?.variant === 'magazine') {
      _renderMagazineSlide(ctx, bgImg, page, template);
      return canvas.toDataURL('image/png');
    }

    // 3. Guizang 模板：分 Hero / Content 两种布局
    if (template?.variant === 'guizang') {
      if (_GUIZANG_HERO_SET.has(page.pageType)) {
        _renderGuizangHero(ctx, bgImg, page, template);
      } else {
        _renderGuizangContent(ctx, bgImg, page, template);
      }
      return canvas.toDataURL('image/png');
    }

    // 4. 非 Guizang：原底部渐变布局（向后兼容）
    const bw = bgImg.naturalWidth  || bgImg.width;
    const bh = bgImg.naturalHeight || bgImg.height;
    const scale = Math.max(1920 / bw, 1080 / bh);
    ctx.drawImage(bgImg, (1920 - bw * scale) / 2, (1080 - bh * scale) / 2, bw * scale, bh * scale);

    const accentCss = hexToCssRgb(template?.accentColor) || 'rgb(233,30,140)';
    const isCover   = page.pageType === '封面';
    const isRoadmap = page.pageType === '路线图';
    const FONT      = '"Microsoft YaHei","PingFang SC","SimHei",sans-serif';

    if (isRoadmap) {
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, 0, 1920, 1080);
    } else if (isCover) {
      const coverGrad = ctx.createLinearGradient(0, 756, 0, 1080);
      coverGrad.addColorStop(0,   'rgba(0,0,0,0)');
      coverGrad.addColorStop(0.4, 'rgba(0,0,0,0.55)');
      coverGrad.addColorStop(1,   'rgba(0,0,0,0.82)');
      ctx.fillStyle = coverGrad;
      ctx.fillRect(0, 756, 1920, 324);

      const [ar, ag, ab] = (hexToCssRgb(template?.accentColor) || 'rgb(233,30,140)')
        .replace('rgb(', '').replace(')', '').split(',').map(Number);
      ctx.fillStyle = `rgba(${ar},${ag},${ab},1)`;
      ctx.fillRect(0, 1074, 1920, 6);

      const coverTitle = String(page.title || '').trim();
      const coverTSize = coverTitle.length > 12 ? 60 : (coverTitle.length > 8 ? 70 : 80);
      ctx.fillStyle    = '#FFFFFF';
      ctx.textAlign    = 'center';
      ctx.shadowColor  = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur   = 12;
      drawFitText(ctx, coverTitle, 960, 990, 1760, { size: coverTSize, min: 40, weight: 700, family: FONT, maxLines: 1 });
      if (page.subtitle) {
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.shadowBlur = 6;
        drawFitText(ctx, page.subtitle, 960, 1048, 1760, { size: 28, min: 18, family: FONT, maxLines: 1 });
      }
      ctx.textAlign  = 'left';
      ctx.shadowBlur = 0;
      ctx.fillStyle  = accentCss;
      ctx.fillRect(0, 0, 6, 1080);
    } else {
      const hasPoints = spPointItems(page.keyContent).length > 0;
      const isCheck = /验收|检查/.test(page.pageType || '');
      const isSteps = /操作步骤|步骤/.test(page.pageType || '');

      ctx.fillStyle = accentCss;
      ctx.fillRect(0, 0, 4, 1080);

      if (page.pageType) {
        const tagText = page.pageType;
        const tagPad  = 18;
        ctx.font      = `bold 20px ${FONT}`;
        const tagW    = ctx.measureText(tagText).width + tagPad * 2;
        const tagH    = 34;
        const tagX    = 28;
        const tagY    = 22;
        ctx.fillStyle   = accentCss;
        ctx.globalAlpha = 0.85;
        const r = 8;
        ctx.beginPath();
        ctx.moveTo(tagX + r, tagY);
        ctx.lineTo(tagX + tagW - r, tagY);
        ctx.quadraticCurveTo(tagX + tagW, tagY, tagX + tagW, tagY + r);
        ctx.lineTo(tagX + tagW, tagY + tagH - r);
        ctx.quadraticCurveTo(tagX + tagW, tagY + tagH, tagX + tagW - r, tagY + tagH);
        ctx.lineTo(tagX + r, tagY + tagH);
        ctx.quadraticCurveTo(tagX, tagY + tagH, tagX, tagY + tagH - r);
        ctx.lineTo(tagX, tagY + r);
        ctx.quadraticCurveTo(tagX, tagY, tagX + r, tagY);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle   = '#FFFFFF';
        ctx.fillText(tagText, tagX + tagPad, tagY + 23);
      }

      const gradStart = hasPoints ? 480 : 680;
      const grad = ctx.createLinearGradient(0, gradStart, 0, 1080);
      grad.addColorStop(0,    'rgba(0,0,0,0)');
      grad.addColorStop(0.22, 'rgba(0,0,0,0.5)');
      grad.addColorStop(0.5,  'rgba(0,0,0,0.78)');
      grad.addColorStop(1,    'rgba(0,0,0,0.9)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, gradStart, 1920, 1080 - gradStart);

      const titleY    = hasPoints ? 560 : 820;
      ctx.fillStyle   = accentCss;
      ctx.fillRect(60, titleY - 10, 60, 5);

      const title     = String(page.title || '').trim();
      const titleSize = title.length > 16 ? 44 : (title.length > 10 ? 52 : 60);
      ctx.fillStyle   = '#FFFFFF';
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur  = 8;
      drawFitText(ctx, title, 60, titleY + titleSize, 1800, { size: titleSize, min: 32, weight: 700, family: FONT, maxLines: 1 });
      ctx.shadowBlur  = 0;

      let pointsY = titleY + titleSize + 30;
      if (page.subtitle) {
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        pointsY += drawFitText(ctx, page.subtitle, 62, titleY + titleSize + 38, 1800, { size: 24, min: 18, family: FONT, maxLines: 1 }) + 10;
      }

      // 要点（2026-10-01：原来最多 4 个 20 字标签条，第 5 条起丢、长句截断加「…」——改共享规则排版）
      if (hasPoints) {
        drawPlannedPoints(ctx, page, { x: 60, y: pointsY, w: 1800, h: 1060 - pointsY, size: 26, minSize: 18, indent: 40, colGap: 40 }, {
          color: '#FFFFFF', descColor: 'rgba(255,255,255,0.78)', family: FONT,
          badge: (i) => ({ text: isCheck ? '✓' : (isSteps ? String(i + 1) : '▸'), bg: isCheck ? '#2E7D32' : accentCss }),
        });
      }
    }

    // 5. 导出 PNG（落盘由调用方负责：页面走 saveCompositeSlideV2，服务器端直接写文件）
    return canvas.toDataURL('image/png');

  } catch (err) {
    console.warn('[composite] P' + (page && page.pageNumber) + ' 合成失败:', err.message);
    return '';
  }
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
  const imgSrc = page?.imagePath || page?.imageUrl;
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
