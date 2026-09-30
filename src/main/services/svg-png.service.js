/**
 * svg-png.service.js — SVG → PNG 渲染（2026-08-08）
 *
 * 由来：老师反馈「课程骨架图，不能预览」。确认图此前只存 .svg——Windows 资源管理器
 * 没有 SVG 缩略图、照片查看器打不开，老师拿到文件却看不了，也没法贴进 Word 报告。
 * PNG 是老师电脑上"双击就能看"的格式，确认图从本次起 PNG 为主、SVG 留源。
 *
 * 实现：隐藏 BrowserWindow 装载 SVG 后整页截图。项目里已有 3 份 renderHtmlToPngBuffer
 * 副本（Phase-9 经验 1 的反面教材）——本文件是 SVG→PNG 的**唯一实现**，别再复制。
 */
const { BrowserWindow } = require('../host/electron');

/**
 * @param {string} svg 完整 <svg> 文本（需带 width/height 或 viewBox）
 * @returns {Promise<Buffer>} PNG buffer
 */
async function renderSvgToPngBuffer(svg) {
  const s = String(svg || '');
  if (!s.includes('<svg')) throw new Error('不是 SVG 内容');
  // 尺寸：优先 width/height 属性，退回 viewBox，再退默认
  const wm = s.match(/<svg[^>]*\bwidth="(\d+(?:\.\d+)?)/);
  const hm = s.match(/<svg[^>]*\bheight="(\d+(?:\.\d+)?)/);
  const vb = s.match(/viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"\s*/);
  const width = Math.min(4000, Math.ceil(Number(wm?.[1]) || Number(vb?.[1]) || 1200));
  const height = Math.min(8000, Math.ceil(Number(hm?.[1]) || Number(vb?.[2]) || 800));

  const win = new BrowserWindow({
    show: false,
    width,
    height,
    frame: false,
    webPreferences: { offscreen: true, sandbox: true },
  });
  try {
    const html = `<!doctype html><html><head><meta charset="utf-8"></head>`
      + `<body style="margin:0;background:#ffffff">${s}</body></html>`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    // 字体/布局落定再截（SVG 是静态的，300ms 足够）
    await new Promise((r) => setTimeout(r, 300));
    win.setContentSize(width, height);
    const image = await win.webContents.capturePage({ x: 0, y: 0, width, height });
    const png = image.toPNG();
    if (!png || png.length < 100) throw new Error('截图为空');
    return png;
  } finally {
    try { win.destroy(); } catch (_) { /* ignore */ }
  }
}

module.exports = { renderSvgToPngBuffer };
