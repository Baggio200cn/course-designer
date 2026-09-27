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
 */
/* ─────────────────────────────────────────────────────────────────
   Canvas Slide 合成工具（纯本地，无网络，使用系统字体）
   将 AI 背景图 + 文字覆层合成为 1920×1080 PNG
───────────────────────────────────────────────────────────────── */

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

/** 中文字符串截断 */
function cTrunc(text, max) {
  const t = String(text || '').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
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

  // 7. 衬线大标题
  const title     = cTrunc(page.title || '', 24);
  const titleSize = title.length > 16 ? 58 : (title.length > 10 ? 70 : 82);
  ctx.font        = `700 ${titleSize}px ${SERIF}`;
  ctx.fillStyle   = '#FFFFFF';
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur  = 16;
  ctx.fillText(title, 80, kickerY + 80);
  ctx.shadowBlur  = 0;

  // 8. Lead 文字（摘要/副标题，26px sans，白色 58%）
  const lead = cTrunc(page.summary || page.subtitle || '', 50);
  if (lead) {
    ctx.font      = `400 26px ${SANS}`;
    ctx.fillStyle = 'rgba(255,255,255,0.58)';
    ctx.fillText(lead, 80, kickerY + 80 + titleSize + 24);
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

  // 8. 衬线标题
  const title     = cTrunc(page.title || '', 20);
  const titleSize = title.length > 14 ? 46 : (title.length > 8 ? 56 : 68);
  ctx.font        = `700 ${titleSize}px ${SERIF}`;
  ctx.fillStyle   = inkColor;
  ctx.shadowColor = isDarkPanel ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.1)';
  ctx.shadowBlur  = 8;
  ctx.fillText(title, 48, 148 + titleSize);
  ctx.shadowBlur  = 0;

  // 9. 副标题
  if (page.subtitle) {
    ctx.font      = `400 22px ${SANS}`;
    ctx.fillStyle = inkFaded;
    ctx.fillText(cTrunc(page.subtitle, 36), 48, 148 + titleSize + 36);
  }

  // 10. 要点列表（最多 5 条，accent 圆点 + 文字）
  const keyPoints = String(page.keyContent || '')
    .split('\n')
    .map((s) => s.replace(/^[-\d.•·▸]+\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 5);
  if (keyPoints.length > 0) {
    const listStartY = 148 + titleSize + (page.subtitle ? 72 : 48);
    const lineH      = 48;
    ctx.font         = `400 22px ${SANS}`;
    keyPoints.forEach((pt, i) => {
      const y = listStartY + i * lineH;
      if (y + 32 > H - 48) return;
      ctx.fillStyle = `rgb(${ar},${ag},${ab})`;
      ctx.beginPath();
      ctx.arc(60, y - 6, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = inkFaded;
      ctx.fillText(cTrunc(pt, 26), 76, y);
    });
  }

  // 11.（2026-08-11 方案A）原右缘 110px 软化补丁已并入面板三段渐变，此处不再叠加

  // 12. 配图底部中文图注（吕老师需求：真实字体叠加右侧照片底部，零乱码）
  if (page.imageCaption) {
    _drawImageCaptionBar(ctx, page.imageCaption, PANEL_W, 0, W - PANEL_W, H, template?.accentColor || '#E91E8C');
  }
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
 */
function _drawImageCaptionBar(ctx, text, x, y, w, h, accent) {
  const cap = String(text || '').trim();
  if (!cap) return;
  const SANS = '"PingFang SC","Microsoft YaHei","SimHei",sans-serif';
  const barH = 78;
  const by = y + h - barH;
  const g = ctx.createLinearGradient(0, by, 0, y + h);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.82)');
  ctx.fillStyle = g; ctx.fillRect(x, by, w, barH);
  const [ar, ag, ab] = hexToRgbArr(accent || '#C0392B');
  ctx.fillStyle = `rgb(${ar},${ag},${ab})`;
  ctx.fillRect(x + 18, y + h - 50, 5, 30);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 26px ${SANS}`;
  ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 4;
  let t = cap;
  while (ctx.measureText(t).width > w - 56 && t.length > 1) t = t.slice(0, -1);
  if (t !== cap) t = t.slice(0, -1) + '…';
  ctx.fillText(t, x + 34, y + h - 28);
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

  // 4. 粗衬线大标题（最多2行）
  const title = String(page.title || '').trim();
  let tSize = isHero ? 92 : 74;
  ctx.fillStyle = ink; ctx.font = `900 ${tSize}px ${SERIF}`;
  let tLines = wrapByWidth(ctx, title, colW);
  while (tLines.length > 2 && tSize > 52) { tSize -= 6; ctx.font = `900 ${tSize}px ${SERIF}`; tLines = wrapByWidth(ctx, title, colW); }
  tLines = tLines.slice(0, 2);
  let ty = M + (isHero ? 150 : 120);
  ctx.font = `900 ${tSize}px ${SERIF}`; ctx.fillStyle = ink;
  tLines.forEach((l) => { ctx.fillText(l, M, ty); ty += tSize * 1.12; });

  // 5. lead 摘要
  const lead = String(page.summary || page.subtitle || '').trim();
  if (lead) { ctx.font = `400 26px ${SANS}`; ctx.fillStyle = ink2; const ll = wrapByWidth(ctx, lead, colW).slice(0, 3); ty += 8; ll.forEach((l) => { ctx.fillText(l, M, ty); ty += 40; }); }

  // 6. 黑色粗分隔
  ty += 18; ctx.fillStyle = '#111'; ctx.fillRect(M, ty, colW, 5); ty += 40;

  // 7. keyContent → 编号卡片
  const pts = (Array.isArray(page.keyContent) ? page.keyContent : String(page.keyContent || '').split('\n'))
    .map((s) => String(s).replace(/^[-\d.、。)\]】\s]+/, '').trim()).filter(Boolean).slice(0, isHero ? 3 : 4);
  const cardGap = 18;
  const availH = H - M - ty;
  const cardH = Math.min(150, Math.floor((availH - cardGap * (pts.length - 1)) / Math.max(pts.length, 1)));
  pts.forEach((pt, i) => {
    const cy = ty + i * (cardH + cardGap);
    ctx.fillStyle = '#EDE5D8'; ctx.fillRect(M, cy, colW, cardH);
    ctx.fillStyle = accent; ctx.fillRect(M, cy, 6, cardH);
    ctx.fillStyle = accent; ctx.font = `900 40px ${MONO}`; ctx.fillText(String(i + 1).padStart(2, '0'), M + 26, cy + 54);
    const seg = pt.split(/[:：]/);
    const head = seg.length > 1 ? seg[0].trim() : pt;
    const desc = seg.length > 1 ? seg.slice(1).join('：').trim() : '';
    ctx.fillStyle = ink; ctx.font = `700 28px ${SANS}`; ctx.fillText(cTrunc(head, 18), M + 96, cy + 44);
    if (desc) { ctx.fillStyle = ink2; ctx.font = `400 20px ${SANS}`; wrapByWidth(ctx, desc, colW - 130).slice(0, 2).forEach((l, k) => ctx.fillText(l, M + 96, cy + 78 + k * 28)); }
  });

  // 8. 底部角色/页脚条
  ctx.fillStyle = '#111'; ctx.fillRect(M, H - M + 30, W - 2 * M, 3);
  ctx.fillStyle = '#111'; ctx.font = `700 18px ${MONO}`;
  ctx.fillText(String(template?._footerLeft || page.kicker || '驭课').toUpperCase().slice(0, 46), M, H - M + 58);
  if (page.pageNumber != null) { ctx.textAlign = 'right'; ctx.fillStyle = accent; ctx.font = `900 22px ${MONO}`; ctx.fillText(String(page.pageNumber).padStart(2, '0'), W - M, H - M + 58); ctx.textAlign = 'left'; }
}

/**
 * 合成单张 Slide 为 1920×1080 PNG
 * magazine 模板走杂志编排渲染；Guizang 模板走 Hero/Content 分支；其余保持原底部渐变卡片布局（向后兼容）。
 */

function _drawCompositeCanvas(page, template, bgImg) {
  try {

    // 2. 创建 1920×1080 Canvas
    const canvas = document.createElement('canvas');
    canvas.width  = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');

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

    // 4. 非 Guizang：原底部渐变卡片布局（向后兼容）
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

      const coverTitle = cTrunc(page.title || '', 18);
      const coverTSize = coverTitle.length > 12 ? 60 : (coverTitle.length > 8 ? 70 : 80);
      ctx.fillStyle    = '#FFFFFF';
      ctx.font         = `bold ${coverTSize}px ${FONT}`;
      ctx.textAlign    = 'center';
      ctx.shadowColor  = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur   = 12;
      ctx.fillText(coverTitle, 960, 990);
      if (page.subtitle) {
        ctx.font      = `28px ${FONT}`;
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.shadowBlur = 6;
        ctx.fillText(cTrunc(page.subtitle, 40), 960, 1048);
      }
      ctx.textAlign  = 'left';
      ctx.shadowBlur = 0;
      ctx.fillStyle  = accentCss;
      ctx.fillRect(0, 0, 6, 1080);
    } else {
      const keyPoints = String(page.keyContent || '').split('\n')
        .map((s) => s.replace(/^[-\d.•·]+\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 4);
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

      const gradStart = keyPoints.length > 0 ? 540 : 680;
      const grad = ctx.createLinearGradient(0, gradStart, 0, 1080);
      grad.addColorStop(0,    'rgba(0,0,0,0)');
      grad.addColorStop(0.28, 'rgba(0,0,0,0.42)');
      grad.addColorStop(0.6,  'rgba(0,0,0,0.72)');
      grad.addColorStop(1,    'rgba(0,0,0,0.88)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, gradStart, 1920, 1080 - gradStart);

      const titleY    = keyPoints.length > 0 ? 718 : 820;
      ctx.fillStyle   = accentCss;
      ctx.fillRect(60, titleY - 10, 60, 5);

      const title     = cTrunc(page.title || '', 22);
      const titleSize = title.length > 16 ? 44 : (title.length > 10 ? 52 : 60);
      ctx.fillStyle   = '#FFFFFF';
      ctx.font        = `bold ${titleSize}px ${FONT}`;
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur  = 8;
      ctx.fillText(title, 60, titleY + titleSize);
      ctx.shadowBlur  = 0;

      if (page.subtitle) {
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.font      = `24px ${FONT}`;
        ctx.fillText(cTrunc(page.subtitle, 38), 62, titleY + titleSize + 38);
      }

      if (keyPoints.length > 0) {
        const chipY    = titleY + titleSize + (page.subtitle ? 80 : 52);
        const chipH    = 42;
        const chipPadX = 20;
        const chipGap  = 16;
        ctx.font       = `22px ${FONT}`;
        let chipX      = 60;
        keyPoints.forEach((pt, i) => {
          const label   = cTrunc(String(pt), 20);
          const badge   = isCheck ? '✓' : (isSteps ? String(i + 1) : '▸');
          const fullTxt = `${badge}  ${label}`;
          const chipW   = Math.min(ctx.measureText(fullTxt).width + chipPadX * 2, 420);
          if (chipX + chipW > 1860 && i > 0) chipX = 60;
          ctx.fillStyle   = accentCss;
          ctx.globalAlpha = 0.22;
          const cr = 8;
          ctx.beginPath();
          ctx.moveTo(chipX + cr, chipY);
          ctx.lineTo(chipX + chipW - cr, chipY);
          ctx.quadraticCurveTo(chipX + chipW, chipY, chipX + chipW, chipY + cr);
          ctx.lineTo(chipX + chipW, chipY + chipH - cr);
          ctx.quadraticCurveTo(chipX + chipW, chipY + chipH, chipX + chipW - cr, chipY + chipH);
          ctx.lineTo(chipX + cr, chipY + chipH);
          ctx.quadraticCurveTo(chipX, chipY + chipH, chipX, chipY + chipH - cr);
          ctx.lineTo(chipX, chipY + cr);
          ctx.quadraticCurveTo(chipX, chipY, chipX + cr, chipY);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle   = accentCss;
          ctx.fillRect(chipX, chipY, 3, chipH);
          ctx.fillStyle   = '#FFFFFF';
          ctx.shadowColor = 'rgba(0,0,0,0.4)';
          ctx.shadowBlur  = 4;
          ctx.fillText(fullTxt, chipX + chipPadX, chipY + 28);
          ctx.shadowBlur  = 0;
          chipX += chipW + chipGap;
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
