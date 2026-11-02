'use strict';
const fs = require('fs');
const themeTools = require('../../shared/reference-theme');
const sp = require('../../shared/slide-point-plan');

// Only layout geometry lives here. Palette, fonts, margins and image placement are teacher-confirmed.
function addReferenceSlides(pptx, pages, theme, notesFor = () => '', log = []) {
  themeTools.requireTheme(theme);
  const style = themeTools.exportStyle(theme);
  const margin = 13.333 * theme.marginPercent / 100;
  const verticalMargin = 7.5 * theme.marginPercent / 100;
  for (const page of pages) {
    const path = String(page.cutoutImagePath || page.imagePath || '');
    const hasImage = path && fs.existsSync(path);
    const cover = /^(封面|封面页)$/.test(page.pageType || '');
    const diagram = hasImage && sp.isDiagramImagePage(page) && sp.diagramOwnsPage(page);
    const stacked = hasImage && (diagram || theme.contentLayout === 'stacked');
    const fullWidth = 13.333 - margin * 2;
    const width = hasImage && !stacked ? (fullWidth - .35) / 2 : fullWidth;
    const subtitle = String(page.subtitle || '');
    const summary = page.summary === subtitle ? '' : String(page.summary || '');
    const subtitleHeight = subtitle ? sp.estimateLines(subtitle, 18, fullWidth * 72) * 18 * 1.25 / 72 + .12 : 0;
    const summaryHeight = summary ? sp.estimateLines(summary, 16, width * 72) * 16 * 1.25 / 72 + .12 : 0;
    const titleHeight = Math.max(.6, sp.estimateLines(page.title, 28, fullWidth * 72) * 28 * 1.25 / 72);
    const bodyY = verticalMargin + titleHeight + .18 + subtitleHeight + summaryHeight;
    const bodyHeight = 7.5 - verticalMargin - bodyY - (stacked && !diagram ? 2.8 : 0);
    if (bodyHeight < .4) throw new Error('本页标题或摘要过长，请拆分后导出，不能裁掉正文。');
    const cfg = { w: width * 72, h: bodyHeight * 72, size: 22, minSize: 16, lineHeight: 1.25, gapRatio: .45, maxCols: 1 };
    const items = diagram ? [] : sp.pointItems(page.keyContent);
    const plan = sp.planPoints(items, cfg);
    if (plan.chunks?.some(c => c.overflow)) throw new Error(`第 ${page.pageNumber || '?'} 页单条内容过长，请拆分后导出，不能裁掉正文。`);
    const chunks = plan.chunks?.length ? plan.chunks : [{ items: [], start: 0, size: 22 }];
    chunks.forEach((chunk, index) => {
      const slide = pptx.addSlide();
      slide.background = { color: style.bg };
      const textOptions = { margin: 0, valign: 'top', breakLine: false, fit: 'shrink' };
      slide.addText(String(page.title || '') + (index ? '（续）' : ''), { ...textOptions, objectName: cover ? 'yk-cover-title' : 'yk-title', x: margin, y: verticalMargin, w: fullWidth, h: titleHeight, fontFace: style.titleFont, fontSize: 28, color: style.accent });
      if (subtitle) slide.addText(subtitle, { ...textOptions, objectName: cover ? 'yk-cover-subtitle' : 'yk-subtitle', x: margin, y: verticalMargin + titleHeight + .18, w: fullWidth, h: subtitleHeight, fontFace: style.bodyFont, fontSize: 18, color: style.title });
      if (summary) slide.addText(summary, { ...textOptions, objectName: cover ? 'yk-cover-meta' : 'yk-lead', x: margin, y: bodyY - summaryHeight, w: width, h: summaryHeight, fontFace: style.bodyFont, fontSize: 16, color: style.title });
      let cursor = bodyY;
      for (let i = 0; i < chunk.items.length; i++) {
        const item = chunk.items[i];
        const h = sp.itemHeight(item, chunk.size, width * 72, cfg) / 72;
        const runs = item.desc ? [{ text: item.head, options: { bold: true, breakLine: true } }, { text: item.desc, options: { fontSize: Math.max(16 * .85, chunk.size * .82) } }] : item.text;
        slide.addText(runs, { ...textOptions, objectName: `yk-item-${chunk.start + i + 1}`, x: margin, y: cursor, w: width, h, fontFace: style.bodyFont, fontSize: chunk.size, color: style.title });
        cursor += h + chunk.size * .45 / 72;
      }
      if (hasImage) {
        const box = diagram ? { x: margin, y: bodyY, w: fullWidth, h: bodyHeight } : stacked ? { x: margin, y: 7.5 - verticalMargin - 2.65, w: fullWidth, h: 2.65 } : { x: margin + width + .35, y: bodyY, w: width, h: bodyHeight };
        const caption = String(page.imageCaption || '').trim();
        const captionH = caption ? sp.estimateLines(caption, 14, box.w * 72) * 14 * 1.25 / 72 + .1 : 0;
        if (captionH > box.h * .5) throw new Error('配图图注过长，请精简或拆页后导出。');
        const imageBox = { ...box, h: box.h - captionH };
        slide.addImage({ path, ...imageBox, objectName: diagram ? 'yk-diagram' : 'yk-image', sizing: { type: 'contain', ...imageBox } });
        if (caption) slide.addText(caption, { ...textOptions, objectName: 'yk-image-caption', x: box.x, y: box.y + imageBox.h, w: box.w, h: captionH, fontFace: style.bodyFont, fontSize: 14, color: style.title });
      }
      slide.addNotes(notesFor(page));
      log.push({ slideNo: log.length + 1, srcIndex: page._srcIndex, title: page.title, route: cover ? 'cover' : diagram ? 'diagram' : 'bullet', chunk: { index, count: chunks.length }, themeFingerprint: theme.fingerprint });
    });
  }
}
module.exports = { addReferenceSlides };
