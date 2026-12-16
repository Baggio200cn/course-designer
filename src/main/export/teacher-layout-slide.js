'use strict';
const sharp = require('sharp');
const {buildTeacherSlide} = require('../../shared/teacher-slide-layout');
const sp = require('../../shared/slide-point-plan');

async function addTeacherLayoutSlides(pptx,page,theme,style,log){
  const plan=buildTeacherSlide(page,theme);
  if(plan.error)throw Error(plan.error);
  const images=[];
  for(const f of plan.frames){
    if(!f.src || /^https?:/i.test(f.src))throw Error('本页图片尚未保存到课程资源库，请重新核对图片。');
    if(f.rows){images.push({frame:f});continue;}
    const meta=await sharp(f.src).metadata();
    if(!meta.width || !meta.height)throw Error('本页配图无法读取');
    images.push({frame:f,fit:sp.containImage(meta,f)});
  }
  const hashes=images.filter(({frame})=>!frame.rows).map(({frame})=>require('./ppt-media-readback').expected({path:frame.src}));
  plan.chunks.forEach((chunk,index)=>{
    const slide=pptx.addSlide();
    slide.background={color:style.bg};
    const base={margin:0,valign:'top',fontFace:style.bodyFont,color:style.title,fit:'shrink'};
    for(const h of plan.headings){
      const title=h.role==='title';
      slide.addText(h.text+(title && index?'（续）':''),{...base,x:h.x,y:h.y,w:h.w,h:h.h,fontFace:title?style.titleFont:style.bodyFont,fontSize:h.font,color:title?style.accent:style.title,objectName:'yk-'+h.role});
    }
    const box=plan.textBox;
    let y=box.y;
    for(const item of chunk.items){
      const height=sp.itemHeight(item,chunk.size,box.w*72,plan.cfg)/72;
      const text=item.desc?[{text:item.head,options:{bold:true,breakLine:true}},{text:item.desc,options:{fontSize:chunk.size*.82}}]:item.text;
      slide.addText(text,{...base,x:box.x,y,w:box.w,h:height,fontSize:chunk.size});
      y+=height+chunk.size*.45/72;
    }
    for(const {frame:f,fit} of images){
      if(f.rows) slide.addTable(f.rows,{x:f.x,y:f.y,w:f.w,h:f.h,autoPage:false,fontSize:f.cellFont,fontFace:style.bodyFont,color:style.title,margin:2,border:{pt:.6,color:style.accent}});
      else slide.addImage({path:f.src,...fit,objectName:'yk-'+f.role+'-image'});
      if(f.caption)slide.addText(f.caption,{...base,x:f.x,y:f.y+f.h,w:f.w,h:f.captionH,fontSize:12,align:'center'});
    }
    log.push({images:hashes,slideNo:log.length+1,srcIndex:page._srcIndex,title:page.title,route:'teacher-layout',themeFingerprint:theme.fingerprint});
  });
}
module.exports={addTeacherLayoutSlides};
