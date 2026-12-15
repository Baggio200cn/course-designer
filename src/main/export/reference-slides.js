'use strict';
const fs = require('fs');
const themeTools = require('../../shared/reference-theme');
const sp = require('../../shared/slide-point-plan');
const sharp = require('sharp');
const { isContentDiagram } = require('../services/diagram-renderer.service');

// Only layout geometry lives here. Palette, fonts, margins and image placement are teacher-confirmed.
async function addReferenceSlides(pptx, pages, theme, log = []) {
  themeTools.requireTheme(theme);
  const style = themeTools.exportStyle(theme);
  const margin = 13.333 * theme.marginPercent / 100;
  const verticalMargin = 7.5 * theme.marginPercent / 100;
  for (const page of pages) {
    if (page.teacherLayout || page.extraIllustration) {
      await require('./teacher-layout-slide').addTeacherLayoutSlides(pptx,page,theme,style,log);
      continue;
    }
    const columnTable = require('../../shared/slide-table')(page);
    const animation = page.animatedImagePath === page.imagePath ? page.animatedImagePath : '';
    const path = String(animation || page.cutoutImagePath || page.imagePath || '');
    const hasImage = path && fs.existsSync(path);
    if(path && !hasImage) throw Error('第 '+(page.pageNumber || '?')+' 页配图丢失，请恢复或更换后再导出。');
    let imageSize, imageInput = { path };
    if (hasImage) {
      imageSize = await sharp(path).metadata();
      // Respect phone-camera orientation before measuring and embedding the same pixels.
      if (imageSize.format !== 'gif' && imageSize.orientation && imageSize.orientation !== 1) {
        const rotated = await sharp(path).rotate().png().toBuffer({ resolveWithObject: true });
        imageSize = rotated.info;
        imageInput = { data: `image/png;base64,${rotated.data.toString('base64')}` };
      }
      if (!(imageSize.width > 0 && imageSize.height > 0)) throw new Error('无法读取配图原始尺寸，请检查图片文件。');
    }
    const cover = /^(封面|封面页)$/.test(page.pageType || '');
    const diagram = hasImage && sp.isDiagramImagePage(page) && sp.diagramOwnsPage(page);
    const editableTable = diagram && page.diagram?.diagramType === 'table' && isContentDiagram(page.diagram);
    const images=hasImage && !editableTable ? [require('./ppt-media-readback').expected(imageInput)] : [];
    const stacked = hasImage && (diagram || theme.contentLayout === 'stacked');
    const fullWidth = 13.333 - margin * 2;
    const initialBody = { x: margin, y: 0, w: fullWidth, h: 7.5 - verticalMargin * 2 - 1.1 };
    const width = hasImage && !stacked ? sp.imageTextBoxes(initialBody, { imageAspect: imageSize.width / imageSize.height, gap: .35 }).text.w : fullWidth;
    const subtitle = String(page.subtitle || '');
    const summary = page.summary === subtitle ? '' : String(page.summary || '');
    const subtitleHeight = subtitle ? sp.estimateLines(subtitle, 18, fullWidth * 72) * 18 * 1.25 / 72 + .12 : 0;
    const summaryHeight = summary ? sp.estimateLines(summary, 16, width * 72) * 16 * 1.25 / 72 + .12 : 0;
    const titleHeight = Math.max(.6, sp.estimateLines(page.title, 28, fullWidth * 72) * 28 * 1.25 / 72);
    const bodyY = verticalMargin + titleHeight + .18 + subtitleHeight + summaryHeight;
    const items = diagram ? [] : sp.pointItems(page.keyContent);
    const naturalTextHeight = items.reduce((sum, item, i) => sum + sp.itemHeight({ ...sp.splitHeadDesc(item), text: item }, 22, width * 72, { lineHeight: 1.25, minSize: 16 }) / 72 + (i ? 22 * .45 / 72 : 0), 0);
    const area = { x: margin, y: bodyY, w: fullWidth, h: 7.5 - verticalMargin - bodyY };
    const boxes = hasImage ? sp.imageTextBoxes(area, { stacked, diagram, imageAspect: imageSize.width / imageSize.height, textHeight: naturalTextHeight, gap: .25 }) : { text: area };
    // Side columns keep the measured text width, including a deliberate gutter.
    if (hasImage && !stacked) { boxes.text.w = width; boxes.image.x = margin + width + .35; boxes.image.w = fullWidth - width - .35; }
    const tableHeight = columnTable ? Math.min(area.h * .52,(columnTable.rows.length+1)*.45) : 0;
    const bodyHeight = (diagram ? area.h : boxes.text.h) - tableHeight;
    if (bodyHeight < .4) throw new Error('本页标题或摘要过长，请拆分后导出，不能裁掉正文。');
    const cfg = { w: width * 72, h: bodyHeight * 72, size: 22, minSize: 16, lineHeight: 1.25, gapRatio: .45, maxCols: 1 };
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
      if (columnTable) {
        slide.addTable([columnTable.headers.map(text=>({text,options:{bold:true}})),...columnTable.rows],
          {x:margin,y:bodyY,w:fullWidth,h:tableHeight-.08,fontFace:style.bodyFont,fontSize:14,color:style.title,autoPage:false,margin:.03});
      }
      let cursor = bodyY + tableHeight;
      for (let i = 0; i < chunk.items.length; i++) {
        const item = chunk.items[i];
        const h = sp.itemHeight(item, chunk.size, width * 72, cfg) / 72;
        const runs = item.desc ? [{ text: item.head, options: { bold: true, breakLine: true } }, { text: item.desc, options: { fontSize: Math.max(16 * .85, chunk.size * .82) } }] : item.text;
        slide.addText(runs, { ...textOptions, objectName: `yk-item-${chunk.start + i + 1}`, x: margin, y: cursor, w: width, h, fontFace: style.bodyFont, fontSize: chunk.size, color: style.title });
        cursor += h + chunk.size * .45 / 72;
      }
      if (editableTable) {
        const { headers, rows } = page.diagram;
        const caption = String(page.imageCaption || '').trim();
        const captionHeight = caption ? sp.estimateLines(caption, 16, area.w * 72) * 16 * 1.25 / 72 + .12 : 0;
        const rowHeight = Math.min(.58, (area.h - captionHeight - .16) / (rows.length + 1));
        if (rowHeight < .24) throw new Error('复算表或说明过长，请拆页后导出。');
        const cellFont = Math.min(18, rowHeight * 45);
        slide.addTable([
          headers.map(text => ({ text, options: { bold: true, fill: { color: style.accent }, color: style.bg } })),
          ...rows
        ], {
          x: area.x, y: area.y, w: area.w, colW: headers.map(() => area.w / headers.length),
          rowH: rowHeight, autoPage: false, margin: 4, fontFace: style.bodyFont,
          fontSize: cellFont, color: style.title, fill: { color: style.bg },
          border: { pt: .7, color: style.accent }
        });
        if (caption) slide.addText(caption, { ...textOptions, objectName: 'yk-image-caption',
          x: area.x, y: area.y + rowHeight * (rows.length + 1) + .16, w: area.w, h: captionHeight,
          fontFace: style.bodyFont, fontSize: 16, color: style.title });
      } else if (hasImage) {
        const box = boxes.image;
        const caption = String(page.imageCaption || '').trim();
        const captionH = caption ? sp.estimateLines(caption, 14, box.w * 72) * 14 * 1.25 / 72 + .1 : 0;
        if (captionH > box.h * .5) throw new Error('配图图注过长，请精简或拆页后导出。');
        const imageBox = { ...box, h: box.h - captionH };
        const fitted = sp.containImage(imageSize, imageBox);
        slide.addImage({ ...imageInput, ...fitted, objectName: diagram ? 'yk-diagram' : 'yk-image' });
        if (caption) slide.addText(caption, { ...textOptions, objectName: 'yk-image-caption', x: box.x, y: fitted.y + fitted.h + .05, w: box.w, h: captionH - .05, align: 'center', fontFace: style.bodyFont, fontSize: 14, color: style.title });
      }
      log.push({ images, slideNo: log.length + 1, srcIndex: page._srcIndex, title: page.title, route: cover ? 'cover' : diagram ? 'diagram' : 'bullet', chunk: { index, count: chunks.length }, themeFingerprint: theme.fingerprint });
    });
  }
}
module.exports = { addReferenceSlides };
