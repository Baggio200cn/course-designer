'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const JSZip=require('jszip'),sharp=require('sharp');
const {parsePptxBuffer,formatForContentReference}=require('../src/main/services/pptx-parser.service');
const {sha256}=require('../src/main/services/office-extraction-evidence');
const {readOfficeVisualText}=require('../src/main/services/office-visual-text.service');
const handlers=new Map();require('../src/main/ipc/system.handlers').register({handle:(name,fn)=>handlers.set(name,fn)},()=>({}));
const api={readPptxContent:p=>handlers.get('system:readPptxContent')({},p),readDocxContent:p=>handlers.get('system:readDocxContent')({},p)};
let checks=0;function ok(condition,message){assert.ok(condition,message);checks++;}
async function fixture(){
 const z=new JSZip(),png=await sharp({create:{width:32,height:32,channels:3,background:'#fafafa'}}).png().toBuffer();
 const para=t=>`<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`;
 const img='<p:pic><p:nvPicPr><p:cNvPr id="9" descr="ALT_IS_NOT_OCR"/></p:nvPicPr><p:blipFill><a:blip r:embed="img"/></p:blipFill></p:pic>';
 const full='<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r">'+para('正文'.repeat(60)+'末尾必须读到')+'<a:tbl><a:tr><a:tc>'+para('CR01')+'</a:tc><a:tc>'+para('3/6=50%')+'</a:tc></a:tr></a:tbl>'+img+'</p:sld>';
 z.file('ppt/slides/slide1.xml',full);z.file('ppt/slides/slide7.xml','<p:sld xmlns:p="p" xmlns:a="a">'+para('实际第一页')+'</p:sld>');
 z.file('ppt/slides/slide8.xml','<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r">'+img+'</p:sld>');
 z.file('ppt/presentation.xml','<p:presentation><p:sldIdLst><p:sldId r:id="b"/><p:sldId r:id="a"/><p:sldId r:id="c"/></p:sldIdLst></p:presentation>');
 z.file('ppt/_rels/presentation.xml.rels','<Relationships><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="/ppt/slides/slide7.xml"/><Relationship Id="c" Target="slides/slide8.xml"/></Relationships>');
 for(const n of [1,8])z.file(`ppt/slides/_rels/slide${n}.xml.rels`,'<Relationships><Relationship Id="img" Target="../media/image.png"/></Relationships>');
 z.file('ppt/media/image.png',png);z.file('ppt/notesSlides/notesSlide1.xml',para('OLD_NOTES_MUST_NOT_BE_READ'));
 return z.generateAsync({type:'nodebuffer'});
}
async function main(){
 const fi=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../src/renderer/src/v2/file-ingest.js'),'utf8')).toString('base64'));
 const buffer=await fixture(),parsed=await parsePptxBuffer(buffer,{includeVisualPages:true});
 ok(parsed.slides[0]==='实际第一页','logical presentation order, not ZIP part order');
 ok(parsed.slides[1].includes('末尾必须读到'),'native text after first 80 chars retained');
 ok(parsed.extractionEvidence.pages[1].tables[0].rows[0][1]==='3/6=50%','native table row/cell retained');
 ok(!parsed.slides.join('').includes('OLD_NOTES'),'old speaker notes excluded');
 ok(!parsed.slides.join('').includes('ALT_IS_NOT_OCR'),'alt text not passed off as OCR');
 ok(parsed.extractionEvidence.pages[1].visuals[0].locator==='slide:2/image:1','stable image locator');
 ok(!JSON.stringify(parsed.extractionEvidence).includes('base64'),'evidence does not contain preview bytes');
 ok(parsed.visualPreviews.pages.length===2&&parsed.visualPreviews.pages[0].kind==='embedded-image-not-full-page','bounded previews explicitly embedded images');
 const normal=await fi.parseBase64ToText('renamed-anything.pptx',buffer.toString('base64'),api);
 ok(normal.text.includes('末尾必须读到')&&normal.extractionEvidence.pages.length===3,'normal upload dispatcher reaches full-content actual handler');
 const image=parsed.extractionEvidence.pages[1].visuals[0];
 const annotated=await parsePptxBuffer(buffer,{reviewerImageText:[{sourceSha256:sha256(buffer),imageSha256:image.sha256,locator:image.locator,text:'人工核对提供的图内标签'}]});
 ok(formatForContentReference(annotated).includes('人工补充图中文字 · 待核对')&&annotated.extractionEvidence.pages[1].imageText[0].origin==='reviewer-provided','reviewer text separate from native and unapproved');
 await assert.rejects(()=>parsePptxBuffer(buffer,{reviewerImageText:[{sourceSha256:'wrong',imageSha256:image.sha256,locator:image.locator,text:'伪匹配'}]}));checks++;
 const stable=await parsePptxBuffer(buffer);ok(stable.extractionEvidence.pages[1].paragraphs[0].locator===parsed.extractionEvidence.pages[1].paragraphs[0].locator,'stable paragraph locator across reads');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-office-ingest-'));const stored=path.join(dir,'source.pptx');fs.writeFileSync(stored,buffer);
 const oldWindow=global.window,oldFetch=global.fetch;
 global.window={__YUKE_WEB__:{base:'/yuke'}};let uploads=0;
 global.fetch=async(url,options)=>{uploads++;ok(options.body.name==='small.pptx','original upload uses exact selected File');return {ok:true,json:async()=>({path:stored})};};
 const ingested=await fi.ingestFiles([{name:'small.pptx',size:buffer.length}],api,{includeVisualPages:true});
 global.window=oldWindow;global.fetch=oldFetch;
 ok(uploads===1&&ingested.added[0].originalFileSha256===sha256(buffer)&&ingested.added[0].originalFilePath===stored,'small original preserved for later guarded vision');
 ok(!JSON.stringify(ingested.added).includes('base64'),'material persistence excludes preview bytes');
 let calls=0;const vision={chatVision:async p=>{calls++;ok(p.systemPrompt.includes('FRAGMENT')&&p.systemPrompt.includes('不要凭上下文补齐'),'vision goes through bounded prompt policy');return '可见文字：CR01\n图表关系：CR01 指向 K01\n无法辨认：未见';}};
 const result=await readOfficeVisualText({buffer,evidence:parsed.extractionEvidence,aiClient:vision});
 ok(calls===1&&result.paragraphs.length===2,'same verified image reused within draft without duplicate paid call');
 ok(result.paragraphs.every(p=>p.origin==='ocr-model'&&p.reviewed===false&&p.imageSha256===image.sha256),'AI origins and hashes explicit');
 const rich=JSON.parse(JSON.stringify(parsed.extractionEvidence));rich.pages.forEach(p=>p.nativeText='完整原生正文'.repeat(100));
 const noVision=await readOfficeVisualText({buffer,evidence:rich,aiClient:vision});ok(noVision.attemptedImages===0&&calls===1,'rich native pages do not trigger vision');
 const noNeed=await readOfficeVisualText({buffer,evidence:rich,aiClient:{}});ok(noNeed.coverage==='native-text-sufficient'&&!noNeed.warnings.length,'no missing-model warning when visual reading is unnecessary');
 const unavailable=await readOfficeVisualText({buffer,evidence:parsed.extractionEvidence,aiClient:{}});ok(unavailable.warnings[0].code==='VISION_UNAVAILABLE'&&!unavailable.paragraphs.length,'missing vision capability remains unread');
 let failures=0;const failed=await readOfficeVisualText({buffer,evidence:parsed.extractionEvidence,aiClient:{chatVision:async()=>{failures++;throw new Error('provider declined');}}});
 ok(failures===1&&!failed.paragraphs.length&&failed.warnings[0].code==='VISION_FAILED','failed image call not retried and no invented text');
 const distinctZip=await JSZip.loadAsync(buffer);
 distinctZip.file('ppt/slides/_rels/slide8.xml.rels','<Relationships><Relationship Id="img" Target="../media/second.png"/></Relationships>');
 distinctZip.file('ppt/media/second.png',await sharp({create:{width:32,height:32,channels:3,background:'#ffffff'}}).png().toBuffer());
 const distinct=await distinctZip.generateAsync({type:'nodebuffer'}),distinctParsed=await parsePptxBuffer(distinct);let rejected=0;
 const declined=await readOfficeVisualText({buffer:distinct,evidence:distinctParsed.extractionEvidence,aiClient:{chatVision:async()=>{rejected++;throw Object.assign(new Error('declined'),{status:403,retryable:false});}}});
 ok(rejected===1&&declined.warnings.some(w=>w.code==='VISION_STOPPED')&&declined.pendingImages===2,'known provider rejection stops remaining distinct images');
 distinctZip.file('ppt/media/second.png','this-is-not-a-raster-image');
 const corrupt=await distinctZip.generateAsync({type:'nodebuffer'}),corruptParsed=await parsePptxBuffer(corrupt);
 const degraded=await readOfficeVisualText({buffer:corrupt,evidence:corruptParsed.extractionEvidence,aiClient:vision});
 ok(degraded.paragraphs.length===1&&degraded.warnings.some(w=>w.code==='VISUAL_UNREADABLE'),'bad image does not discard the readable image result');
 const oversizedZip=new JSZip();oversizedZip.file('ppt/media/large.png',Buffer.alloc(4*1024*1024+1));
 const oversizedBytes=await oversizedZip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}),beforeOversized=calls;
 const oversized=await readOfficeVisualText({buffer:oversizedBytes,evidence:{format:'pptx',sourceSha256:sha256(oversizedBytes),pages:[{locator:'slide:1',text:'',visuals:[{locator:'slide:1/image:1',part:'ppt/media/large.png',sha256:'a'.repeat(64),mime:'image/png',textStatus:'pending-ocr'}]}]},aiClient:vision});
 ok(calls===beforeOversized&&oversized.warnings.some(w=>w.code==='VISUAL_LIMIT'),'oversized ZIP image is rejected before decompression and model invocation');
 await assert.rejects(()=>readOfficeVisualText({buffer:Buffer.from('wrong'),evidence:parsed.extractionEvidence,aiClient:vision}));checks++;
 const service=require('../src/main/services/material-understanding.service'),writes=require('../src/main/services/course-material-write.service');
 const materials=[{...ingested.added[0],id:'office-original',fileName:'第1节图文资料.pptx'}];
 const notebook={id:123,courseMaterials:materials};
 const buildContext=()=>service.prepare(notebook,{materialIds:['office-original'],request:'核对实际图表和正文',expectedFingerprint:writes.fingerprint(materials)},[]);
 const originalText=materials[0].text,originalEvidence=JSON.stringify(materials[0].extractionEvidence),savedGuard=global.__yukeFileReadGuard;let guarded=0;
 try{
  const comparable=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
  global.__yukeFileReadGuard=p=>{guarded++;assert.equal(comparable(p),comparable(stored));};
  const connected=await service.augmentVisual(buildContext(),vision);
  ok(guarded===2&&connected.selected[0].chunks.some(c=>c.origin==='ocr-model'&&c.imageSha256===image.sha256),'understanding pipeline uses guarded original and actual helper, preserving image provenance: '+JSON.stringify({guarded,warnings:connected.visualWarnings,coverage:connected.selected[0].coverage}));
  ok(materials[0].text===originalText&&JSON.stringify(materials[0].extractionEvidence)===originalEvidence,'visual draft overlay never rewrites teacher source text or extraction evidence');
  global.__yukeFileReadGuard=()=>{throw Error('outside tenant');};const beforeDenied=calls;
  const denied=await service.augmentVisual(buildContext(),vision);
  ok(calls===beforeDenied&&denied.visualWarnings.some(w=>w.code==='VISUAL_SOURCE_UNAVAILABLE'),'forbidden original path does not reach model');
 }finally{global.__yukeFileReadGuard=savedGuard;fs.unlinkSync(stored);fs.rmdirSync(dir);}
 if(process.argv.includes('--real18')){
  const base=path.resolve(__dirname,'../../../reports/cwc9-acceptance-20261117/teacher-import-bundle');const results=[];
  const lessons=['part-L01-L02-L04-L05-L08.json','part-L03-L06-L07-L09.json'].flatMap(name=>JSON.parse(fs.readFileSync(path.join(base,name),'utf8')).lessons);
  for(let lesson=1;lesson<=9;lesson++)for(const [type,suffix] of [['pptx','分镜候选.pptx'],['docx','完整讲稿.docx']]){
   const item=lessons.find(l=>l.lessonNumber===lesson);
   const filename=`CWC第${lesson}节-${suffix}`,p=path.join(base,type==='pptx'?item.pptx.path:item.lecture.docxPath),bytes=fs.readFileSync(p),before=sha256(bytes);
   ok(before===(type==='pptx'?item.pptx.sha256:item.lecture.docxSha256),'frozen manifest hash matches');
   const r=await fi.parseBase64ToText(filename,bytes.toString('base64'),api,{maxChars:200000,includeVisualPages:true});
   ok(r.ok&&r.extractionEvidence?.sourceSha256===before,filename+' actual handler parsed original');
   ok(sha256(fs.readFileSync(p))===before,filename+' unchanged');
   const ev=r.extractionEvidence;
   ok((type==='pptx'?ev.pages.some(p=>p.nativeText):ev.paragraphs.length>0),filename+' readable native content');
   results.push({lesson,type,sourceSha256:before,textChars:r.text.length,units:type==='pptx'?ev.pages.length:ev.paragraphs.length,coverage:ev.coverage,previewImages:r.visualPreviews?.pages?.length||0});
  }
  const report=path.resolve(__dirname,'../reports/office-extraction/real18.json');fs.mkdirSync(path.dirname(report),{recursive:true});fs.writeFileSync(report,JSON.stringify({results,realModelCalls:0,originalsUnchanged:true,limitation:'Embedded images are pending OCR; these native-extraction checks do not claim semantic image understanding.'},null,2));
  console.log('Real 18 original-file parser checks saved: '+report);
 }
 console.log(`office material extraction: ${checks} checks passed; no real model calls`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
