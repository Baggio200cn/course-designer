/**
 * diagram-renderer.service.js — 内容图"结构化数据 → 真实字体 HTML/SVG"渲染器
 *
 * 背景（吕老师视频0506 根治）：文生图（seedream）画"图里带中文"的内容图（思维导图/流程图/
 *   知识结构/信息图/对比表）必出乱码假字。根治方案：内容图不走文生图，改"结构化数据 → 代码渲染
 *   （真实字体）→ 图片"。本模块只产出【自包含 HTML】（思维导图/流程图用内联 SVG），
 *   再交给 app 的 renderHtmlToPngBuffer（Electron 离屏 Chromium 真实字体）渲成 PNG，中文 100% 清晰。
 *
 * 入口：buildDiagramHtml(diagram) -> string(完整 HTML 文档)
 *   diagram = {
 *     diagramType: 'mindmap' | 'flowchart' | 'hierarchy' | 'compare' | 'cards',
 *     title?: string,
 *     // mindmap / hierarchy：
 *     center?: string, branches?: [{ label, children?: string[] }],
 *     // flowchart：
 *     steps?: [{ title, desc? }],
 *     // compare：
 *     columns?: [{ header, points: string[] }],
 *     // cards：
 *     cards?: [{ title, points: string[] }],
 *     accentColor?: string
 *   }
 */
'use strict';

const FONT = '"Microsoft YaHei","PingFang SC","Source Han Sans SC",sans-serif';
const PALETTE = ['var(--diagram-accent)'];

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function clip(s, n) {
  const t = String(s == null ? '' : s).trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
function wrapText(s, perLine) {
  // 按字符宽度软折行（中文按 perLine 字一行）
  const t = String(s == null ? '' : s).trim();
  const lines = [];
  for (let i = 0; i < t.length; i += perLine) lines.push(t.slice(i, i + perLine));
  return lines.length ? lines : [''];
}

function htmlDoc(bodyInner, accent, theme) {
  const a = /^#[0-9a-fA-F]{6}$/.test(String(accent || '')) ? accent : 'var(--diagram-accent)';
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
  :root{--diagram-bg:${theme?.background || '#FFFFFF'};--diagram-text:${theme?.textColor || '#111111'};--diagram-accent:${theme?.accentColor || '#333333'};}
  *{box-sizing:border-box;margin:0;padding:0;}
  body{font-family:${theme ? esc(theme.bodyFont) : FONT};background:var(--diagram-bg);color:var(--diagram-text);width:1280px;padding:28px 32px;}
  .dttl{font-size:26px;font-weight:800;color:${a};margin-bottom:6px;}
  .dband{width:64px;height:4px;background:${a};border-radius:2px;margin-bottom:18px;}
  </style></head><body>${bodyInner}</body></html>`;
}

/* ── 思维导图（横向，中心→分支→子节点，SVG 真实字体）── */
function mindmapBody({ title, center, branches = [], accentColor }) {
  const list = (Array.isArray(branches) ? branches : []).slice(0, 7);
  const n = Math.max(1, list.length);
  const bandH = 132;
  const padTop = 24;
  const H = padTop * 2 + n * bandH;
  const W = 1216;
  const cx0 = 24, cxW = 240, ccy = H / 2;          // 中心节点
  const bx0 = 430, bxW = 240;                       // 分支节点
  const chx0 = 720, chW = 470;                      // 子节点区

  const parts = [];
  parts.push(`<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family='inherit'>`);
  // 中心节点
  const a = /^#[0-9a-fA-F]{6}$/.test(String(accentColor || '')) ? accentColor : PALETTE[0];
  parts.push(`<rect x="${cx0}" y="${ccy - 46}" width="${cxW}" height="92" rx="14" fill="${a}"/>`);
  wrapText(clip(center || title || '核心', 16), 8).slice(0, 2).forEach((ln, i, arr) => {
    const yy = ccy + (i - (arr.length - 1) / 2) * 26 + 7;
    parts.push(`<text x="${cx0 + cxW / 2}" y="${yy}" fill="var(--diagram-bg)" font-size="20" font-weight="700" text-anchor="middle">${esc(ln)}</text>`);
  });
  // 分支 + 连线 + 子节点
  list.forEach((b, i) => {
    const color = PALETTE[i % PALETTE.length];
    const by = padTop + i * bandH + bandH / 2;
    // 连线：中心右缘 → 分支左缘（三次贝塞尔）
    const x1 = cx0 + cxW, y1 = ccy, x2 = bx0, y2 = by;
    const mx = (x1 + x2) / 2;
    parts.push(`<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" stroke="${color}" stroke-width="2.5" fill="none" opacity="0.7"/>`);
    // 分支节点
    parts.push(`<rect x="${bx0}" y="${by - 28}" width="${bxW}" height="56" rx="10" fill="var(--diagram-bg)" stroke="${color}" stroke-width="2"/>`);
    parts.push(`<text x="${bx0 + 16}" y="${by + 7}" fill="${color}" font-size="18" font-weight="700">${esc(clip(b.label, 12))}</text>`);
    // 子节点（竖排小条）
    const kids = (Array.isArray(b.children) ? b.children : []).slice(0, 3);
    const kh = 30, gap = 8;
    const totalH = kids.length * kh + (kids.length - 1) * gap;
    kids.forEach((c, j) => {
      const ky = by - totalH / 2 + j * (kh + gap) + kh / 2;
      // 短连线 分支右缘 → 子条左缘
      parts.push(`<line x1="${bx0 + bxW}" y1="${by}" x2="${chx0}" y2="${ky}" stroke="${color}" stroke-width="1.5" opacity="0.5"/>`);
      parts.push(`<rect x="${chx0}" y="${ky - kh / 2}" width="${chW}" height="${kh}" rx="7" fill="var(--diagram-bg)" stroke="var(--diagram-accent)" stroke-width="1"/>`);
      parts.push(`<circle cx="${chx0 + 12}" cy="${ky}" r="3.5" fill="${color}"/>`);
      parts.push(`<text x="${chx0 + 24}" y="${ky + 5}" fill="var(--diagram-text)" font-size="14.5">${esc(clip(c, 30))}</text>`);
    });
  });
  parts.push(`</svg>`);
  const ttl = title ? `<div class="dttl">${esc(clip(title, 30))}</div><div class="dband"></div>` : '';
  return ttl + parts.join('');
}

/* ── 流程图（纵向步骤 + 箭头，SVG）── */
function flowchartBody({ title, steps = [], accentColor }, style) {
  const list = (Array.isArray(steps) ? steps : []).slice(0, 8);
  const a = /^#[0-9a-fA-F]{6}$/.test(String(accentColor || '')) ? accentColor : PALETTE[0];
  if (style?.direction === 'horizontal') {
    const cards = list.map((s,i) => '<div style="flex:1;min-width:0;border:2px solid '+a+';border-radius:'+(style.nodeShape==='square'?0:12)+'px;padding:12px;overflow-wrap:anywhere"><strong>'+ (i+1)+'. '+esc(s.title||s)+'</strong><p>'+esc(s.desc||'')+'</p></div>').join('<span style="align-self:center;border-top:2px '+(style.arrow==='dashed'?'dashed':'solid')+' '+a+'">▸</span>');
    return (title ? '<div class="dttl">'+esc(title)+'</div>':'')+'<div style="display:flex;align-items:stretch;gap:4px">'+cards+'</div>';
  }
  const boxW = 760, boxH = 76, gap = 34, x0 = (1216 - boxW) / 2;
  const H = 24 + list.length * (boxH + gap);
  const parts = [`<svg width="1216" height="${Math.max(120, H)}" viewBox="0 0 1216 ${Math.max(120, H)}" xmlns="http://www.w3.org/2000/svg" font-family='inherit'>`];
  list.forEach((s, i) => {
    const y = 12 + i * (boxH + gap);
    parts.push(`<rect x="${x0}" y="${y}" width="${boxW}" height="${boxH}" rx="${style?.nodeShape==='square'?0:12}" fill="var(--diagram-bg)" stroke="${a}" stroke-width="2"/>`);
    parts.push(`<circle cx="${x0 + 34}" cy="${y + boxH / 2}" r="20" fill="${a}"/>`);
    parts.push(`<text x="${x0 + 34}" y="${y + boxH / 2 + 7}" fill="var(--diagram-bg)" font-size="20" font-weight="800" text-anchor="middle">${i + 1}</text>`);
    parts.push(`<text x="${x0 + 70}" y="${y + (s.desc ? 30 : boxH / 2 + 7)}" fill="var(--diagram-text)" font-size="18" font-weight="700">${esc(clip(s.title || s, 26))}</text>`);
    if (s.desc) parts.push(`<text x="${x0 + 70}" y="${y + 54}" fill="var(--diagram-text)" font-size="14">${esc(clip(s.desc, 42))}</text>`);
    if (i < list.length - 1) {
      const ay = y + boxH, ay2 = y + boxH + gap;
      parts.push(`<line x1="608" y1="${ay}" x2="608" y2="${ay2 - 6}" stroke="${a}" stroke-width="2.5" ${style?.arrow==='dashed'?'stroke-dasharray="5 4"':''}/>`);
      parts.push(`<path d="M608,${ay2} l-6,-10 l12,0 z" fill="${a}"/>`);
    }
  });
  parts.push(`</svg>`);
  const ttl = title ? `<div class="dttl">${esc(clip(title, 30))}</div><div class="dband"></div>` : '';
  return ttl + parts.join('');
}

/* ── 对比表（2-3 列，HTML）── */
function compareBody({ title, columns = [], accentColor }) {
  const cols = (Array.isArray(columns) ? columns : []).slice(0, 3);
  const a = /^#[0-9a-fA-F]{6}$/.test(String(accentColor || '')) ? accentColor : PALETTE[0];
  const colHtml = cols.map((c, i) => {
    const color = PALETTE[i % PALETTE.length];
    const pts = (Array.isArray(c.points) ? c.points : []).slice(0, 6)
      .map((p) => `<li style="margin:7px 0;line-height:1.5;color:var(--diagram-text);font-size:15px;">${esc(clip(p, 40))}</li>`).join('');
    return `<div style="flex:1;border:2px solid ${color};border-radius:12px;overflow:hidden;">
      <div style="background:${color};color:var(--diagram-bg);font-size:18px;font-weight:700;padding:12px 16px;text-align:center;">${esc(clip(c.header, 18))}</div>
      <ul style="list-style:none;padding:14px 18px;">${pts}</ul></div>`;
  }).join('');
  const ttl = title ? `<div class="dttl">${esc(clip(title, 30))}</div><div class="dband"></div>` : '';
  return `${ttl}<div style="display:flex;gap:18px;">${colHtml}</div>`;
}

/* ── 卡片网格（信息图风格，HTML）── */
function cardsBody({ title, cards = [], accentColor }) {
  const list = (Array.isArray(cards) ? cards : []).slice(0, 6);
  const cardHtml = list.map((c, i) => {
    const color = PALETTE[i % PALETTE.length];
    const letter = String.fromCharCode(65 + i);
    const pts = (Array.isArray(c.points) ? c.points : []).slice(0, 4)
      .map((p) => `<li style="margin:5px 0;line-height:1.5;color:var(--diagram-text);font-size:14px;">${esc(clip(p, 34))}</li>`).join('');
    return `<div style="border:1px solid var(--diagram-accent);border-left:5px solid ${color};border-radius:10px;padding:14px 16px;background:var(--diagram-bg);">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
        <span style="font-size:26px;font-weight:800;color:${color};">${letter}</span>
        <span style="font-size:17px;font-weight:700;color:var(--diagram-text);">${esc(clip(c.title, 16))}</span></div>
      <ul style="list-style:none;padding-left:36px;">${pts}</ul></div>`;
  }).join('');
  const ttl = title ? `<div class="dttl">${esc(clip(title, 30))}</div><div class="dband"></div>` : '';
  return `${ttl}<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;">${cardHtml}</div>`;
}

/* ── 检查清单（第1节专属：安全检查清单 / 考核要点清单，真实字体勾选项）── */
function checklistBody({ title, items = [], accentColor }) {
  const acc = accentColor || PALETTE[0];
  const list = (Array.isArray(items) ? items : []).slice(0, 10).map((it) => {
    const seg = String(it).split(/[:：]/);
    const head = seg.length > 1 ? seg[0].trim() : String(it);
    const desc = seg.length > 1 ? seg.slice(1).join('：').trim() : '';
    return `<div style="display:flex;align-items:flex-start;gap:12px;padding:11px 14px;border:1px solid var(--diagram-accent);border-radius:8px;background:var(--diagram-bg);margin-bottom:9px;">
      <span style="flex:none;width:22px;height:22px;border:2px solid ${acc};border-radius:5px;display:inline-block;margin-top:2px;"></span>
      <div><div style="font-size:16px;font-weight:700;color:var(--diagram-text);line-height:1.4;">${esc(clip(head, 26))}</div>
      ${desc ? `<div style="font-size:13px;color:var(--diagram-text);margin-top:3px;line-height:1.5;">${esc(clip(desc, 44))}</div>` : ''}</div></div>`;
  }).join('');
  const ttl = title ? `<div class="dttl">${esc(clip(title, 30))}</div><div class="dband"></div>` : '';
  return `${ttl}<div>${list}</div>`;
}

const NORMALIZE_TYPE = { mindmap: 'mindmap', 'mind-map': 'mindmap', hierarchy: 'mindmap', tree: 'mindmap', flowchart: 'flowchart', flow: 'flowchart', process: 'flowchart', timeline: 'flowchart', compare: 'compare', comparison: 'compare', cards: 'cards', card: 'cards', infographic: 'cards', grid: 'cards', checklist: 'checklist', checkbox: 'checklist', list: 'checklist', table: 'table' };

function validTable({ headers, rows }) {
  const validCell = cell => typeof cell === 'string' && cell.trim().length > 0 && cell.length <= 80;
  return Array.isArray(headers) && headers.length >= 2 && headers.length <= 8 && headers.every(validCell)
    && Array.isArray(rows) && rows.length >= 1 && rows.length <= 8
    && rows.every(row => Array.isArray(row) && row.length === headers.length && row.every(validCell));
}

function tableBody(diagram) {
  if (!validTable(diagram)) throw new Error('表格结构无效：请检查列标题和每行的单元格。');
  const headers = diagram.headers.map(cell => `<th scope="col">${esc(cell)}</th>`).join('');
  const rows = diagram.rows.map(row => `<tr><th scope="row">${esc(row[0])}</th>${row.slice(1).map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('');
  const caption = diagram.title ? `<caption>${esc(diagram.title)}</caption>` : '';
  return `<style>
    table{width:100%;border-collapse:collapse;font-size:24px;line-height:1.4}
    caption{text-align:left;margin-bottom:16px}
    th,td{padding:16px 12px;border:1px solid var(--diagram-accent);text-align:left;overflow-wrap:anywhere}
    thead th{background:var(--diagram-accent);color:var(--diagram-bg)}
  </style><table>${caption}<thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * @param opts.showTitle 默认 true；课件页（sceneType 'ppt'）传 false——2026-10-01 老师拍板 E：
 *   导出 / 合成图的流程图页顶部已有标题条，流程图自带标题会被标题条压住、与页标题重复。
 */
function buildDiagramHtml(diagram, opts = {}) {
  const theme = opts.courseTheme ? require('../../shared/reference-theme').requireTheme(opts.courseTheme) : null;
  const d0 = diagram && typeof diagram === 'object' ? diagram : {};
  const d = { ...d0, ...(opts.showTitle === false ? { title: '' } : {}), ...(theme ? { accentColor: theme.accentColor } : {}) };
  const type = NORMALIZE_TYPE[String(d.diagramType || '').toLowerCase()] || 'cards';
  let body;
  if (type === 'mindmap') body = mindmapBody(d);
  else if (type === 'flowchart') body = flowchartBody(d, opts.flowStyle);
  else if (type === 'compare') body = compareBody(d);
  else if (type === 'checklist') body = checklistBody(d);
  else if (type === 'table') body = tableBody(d);
  else body = cardsBody(d);
  return htmlDoc(body, theme?.accentColor || d.accentColor, theme);
}

/** 判断一个 page/diagram 是否为"内容图"（应走渲染器而非文生图）*/
function isContentDiagram(diagram) {
  if (!diagram || typeof diagram !== 'object') return false;
  const t = NORMALIZE_TYPE[String(diagram.diagramType || '').toLowerCase()];
  if (!t) return false;
  if (t === 'table') return validTable(diagram);
  // 必须有实际结构化数据，否则不算
  return Boolean(
    (Array.isArray(diagram.branches) && diagram.branches.length) ||
    (Array.isArray(diagram.steps) && diagram.steps.length) ||
    (Array.isArray(diagram.columns) && diagram.columns.length) ||
    (Array.isArray(diagram.cards) && diagram.cards.length) ||
    (Array.isArray(diagram.items) && diagram.items.length)   // checklist 专属页型
  );
}

/**
 * 出图时这一页走不走「diagram 代码渲染」——唯一判定入口（2026-10-01 接通离屏渲染，老师拍板 A）。
 *   runtime 的出图入口（v2:generatePptPageCandidates：单页按钮 / 批量 / 服务器配图运行单都经它）只调这一个函数，
 *   不许别处另写一套「有 diagram 就代码渲染」的判断（verify-diagram-render 静态断言守着）。
 *
 * 规则：合法 diagram（isContentDiagram：认识的类型 + 有结构化数据）且版式不是全幅实景配图 → 代码渲染；
 *   image-bleed = 「全幅实景照片 + 文字叠在图上」（flexible / FDE 包的操作步骤页、各包的导入 / 知识讲解页），
 *   把流程图铺满全幅再叠字不成立 → 即使 AI 多写了 diagram 也走文生图（与接通前的结果相同）。
 *   版式由规范包 ppt.layoutByPageType 决定、落在页上的 layoutType 里；这里只看页上的版式，不认学校。
 *   老数据没有 layoutType → 按 diagram 判（与 2026-05 设计一致）。
 * @returns {{ render: boolean, reason: string }} reason：不渲染时为什么（有 diagram 才有，供日志）
 */
const PHOTO_LAYOUTS = new Set(['image-bleed']);
function diagramRenderDecision(page) {
  const p = page && typeof page === 'object' ? page : {};
  if (p.teacherLayout?.primaryImageReplacedDiagram) return {render:false,reason:'教师已采用替换结构图的插图'};
  const d = p.diagram;
  if (!isContentDiagram(d)) {
    if (d && typeof d === 'object' && d.diagramType) {
      return { render: false, reason: `diagram 不可渲染（类型「${String(d.diagramType)}」不认识或没有结构化数据）` };
    }
    return { render: false, reason: '' };
  }
  const lt = String(p.layoutType || '').trim().toLowerCase();
  if (PHOTO_LAYOUTS.has(lt)) return { render: false, reason: `版式 ${lt} 是全幅实景配图，diagram 不走代码渲染` };
  // 2026-10-03 老师拍板：代码图独占整页只给步骤类流程图、清单与表格版式页（唯一判定 slide-point-plan.diagramOwnsPage）；其余走文生图、照常显示要点
  if (!require('../../shared/slide-point-plan').diagramOwnsPage(p)) return { render: false, reason: `「${String(d.diagramType)}」不是步骤类流程图 / 清单、版式也不是表格——代码图会占满整页、要点不显示，改走文生图` };
  return { render: true, reason: '' };
}

/**
 * 2026-10-01 老师拍板 D：带合法 diagram 的步骤页 / 路线图页自动 needImage=true——判定只经 diagramRenderDecision（唯一入口）
 *   + 只认步骤类结构（flowchart / timeline / process，即 NORMALIZE_TYPE → flowchart；知识讲解页的 cards / mindmap 不在本条范围）
 *   + 排除验收标准表格页（layoutType table，老师定「不变」）；image-bleed（FDE / 通用包操作步骤）diagramRenderDecision 本就不渲染 → 不受影响。
 *   改之前：广纺织真 AI 课件 diagram 页 9/9 needImage=false，批量配图不选它、出图入口直接拒绝，代码流程图永远出不来。
 */
function diagramAutoNeedImage(page) {
  const p = page && typeof page === 'object' ? page : {};
  if (String(p.layoutType || '').trim().toLowerCase() === 'table') return false;
  const kind = NORMALIZE_TYPE[String((p.diagram && p.diagram.diagramType) || '').toLowerCase()];
  if (kind !== 'flowchart') return false;
  return diagramRenderDecision(p).render === true;
}

/**
 * 生成端落库前 / 存量页读回与出图入口（normalizePptPage）都调这一份：符合 D 的页 → needImage=true，并记 _needImageAuto:'diagram'。
 *   只判一次：页上有了标记，之后老师在精修区手动关掉「需要配图」就尊重老师，不再翻回 true。
 */
function applyDiagramNeedImage(page) {
  if (!page || typeof page !== 'object' || page._needImageAuto) return page;
  if (!diagramAutoNeedImage(page)) return page;
  return { ...page, needImage: true, _needImageAuto: 'diagram' };
}

module.exports = { buildDiagramHtml, isContentDiagram, diagramRenderDecision, diagramAutoNeedImage, applyDiagramNeedImage, PHOTO_LAYOUTS, NORMALIZE_TYPE };
