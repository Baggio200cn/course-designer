'use strict';
const sp = require('./slide-point-plan');
const WIDTH = 13.333, HEIGHT = 7.5;

// The browser and PPT writer consume the same inch-based frames and point sizes.
function buildTeacherSlide(page, theme) {
  const opts = page.teacherLayout || {};
  const scale = Math.min(1.5, Math.max(.85, Number(opts.fontScale) || 1));
  const inset = WIDTH * theme.marginPercent / 100;
  const contentWidth = WIDTH - inset * 2;
  const gap = .18;
  let y = HEIGHT * theme.marginPercent / 100;
  const headings = [];
  for (const [value, size, role] of [[page.title,28,'title'],[page.subtitle,17,'subtitle'],[page.summary !== page.subtitle && page.summary,16,'summary']]) {
    if (!value) continue;
    const font = size * scale;
    const h = sp.estimateLines(String(value),font,contentWidth*72)*font*1.25/72;
    headings.push({role,text:String(value),font,x:inset,y,w:contentWidth,h});
    y += h + gap;
  }
  const body = {x:inset,y,w:contentWidth,h:HEIGHT-HEIGHT*theme.marginPercent/100-y};
  const main = page.cutoutImagePath || page.imagePath || page.imageUrl;
  const extra = page.extraIllustration?.imagePath || page.extraIllustration?.imageUrl;
  const pics = [];
  if (main) pics.push({src:main,role:'main',caption:page.imageCaption || ''});
  if (extra) pics.push({src:extra,role:'extra'});
  else if (opts.imagePlaceholder) pics.push({role:'placeholder'});
  const points = sp.pointItems(page.keyContent);
  const pos = opts.imagePlacement || (theme.contentLayout==='stacked'?'bottom':'right');
  const textBox = {...body}, imageBox = {...body};
  if (pics.length && points.length) {
    if (pos === 'bottom') {
      textBox.h = body.h*.54; imageBox.y += textBox.h+gap; imageBox.h -= textBox.h+gap;
    } else {
      textBox.w = (body.w-gap)*.51; imageBox.w = body.w-textBox.w-gap;
      if (pos==='left') textBox.x += imageBox.w+gap;
      else imageBox.x += textBox.w+gap;
    }
  }
  // A second visual gets its own column (or row). Keep the original with the text.
  const originalBox = {...textBox};
  if (pics.length===2 && points.length) {
    textBox.h=originalBox.h*.60;
    originalBox.y+=textBox.h+gap;
    originalBox.h-=textBox.h+gap;
  } else if (pics.length===2) {
    if(pos==='bottom') {
      originalBox.h=(body.h-gap)/2; imageBox.h=originalBox.h; imageBox.y+=originalBox.h+gap;
    } else {
      originalBox.w=(body.w-gap)/2; imageBox.w=originalBox.w;
      if(pos==='left') originalBox.x+=imageBox.w+gap;
      else imageBox.x+=originalBox.w+gap;
    }
  }
  const frames = pics.map((p,i)=>{
    const frame={...(pics.length===2 && i===0 ? originalBox : imageBox)};
    const d = p.role==='main' && page.imageSource==='diagram' && page.diagram;
    const rows = d && (d.diagramType==='table' && Array.isArray(d.headers) && Array.isArray(d.rows)
      ? [d.headers,...d.rows] : ['checklist','checkbox','list'].includes(d.diagramType) && Array.isArray(d.items)
      ? d.items.map(item=>['□',String(item)]) : null);
    const captionH=p.caption ? (sp.estimateLines(p.caption,12,frame.w*72)*15/72+.05) : 0;
    return {...p,...frame,h:frame.h-captionH,captionH,rows:rows?.length ? rows : null,cellFont:Math.min(16*scale,(frame.h-captionH)*72/Math.max(1,rows?.length || 1)*.58)};
  });
  const cfg={w:textBox.w*72,h:textBox.h*72,size:22*scale,minSize:16*scale,lineHeight:1.25,gapRatio:.45,maxCols:1};
  const chunks=sp.planPoints(points,cfg).chunks;
  if (body.h<.5 || frames.some(f=>f.h<.2) || chunks.some(c=>c.overflow)) return {error:'本页文字超出版面，请缩小字号或拆页后再采用。'};
  return {headings,frames,textBox,chunks:chunks.length?chunks:[{items:[],size:cfg.size}],cfg};
}
module.exports={buildTeacherSlide,WIDTH,HEIGHT};
