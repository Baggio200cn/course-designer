'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zip=require('jszip');
const {Document,Paragraph,Packer}=require('docx');
const {check,authorize,digest}=require('./boundary.cjs');
const media=require('../src/main/export/ppt-media-readback');
const {exportCoursePpt}=require('../src/main/export/ppt');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function lines(stage,b){
 switch(stage){
 case 'design':return [b.goal,b.context,b.teacherPrompt,b.example,b.reason,b.reference,...b.steps.map(x=>x.name+' · '+x.minutes+' 分钟 · '+x.action),b.fade,b.artifact,b.criterion];
 case 'lecture':return [b.reference,'停顿和口播时长均为估计',...b.segments.map(s=>'第 '+s.page+' 页 · '+s.title+' · '+s.voice),b.pause];
 case 'homework':return [b.instruction,b.unseen,'独立交付 · '+b.artifact,'评价 · '+b.criterion,b.extension];
 case 'report':return [b.type,b.goal,b.expected,b.conclusion];
 }
}
async function exportArtifact(flow,host,stage,dir){
 const key=authorize(host.principal,host.resource,'exportDelivery');
 const item=flow.exportReady(stage,host),b=item.body;
 check(item.spaceRef===host.resource.space&&item.courseId===host.resource.course&&item.lessonId===host.resource.lesson,'SCOPE');
 const verify=()=>{check(authorize(host.principal,host.resource,'exportDelivery')===key&&flow.exportReady(stage,host).id===item.id,'STALE_EXPORT')};
 fs.mkdirSync(dir,{recursive:true});
 const work=fs.mkdtempSync(path.join(dir,'.writing-'));
 const receipt={stage,revision:item.id,sourceHash:item.hash,adoption:item.adoptionId,files:[]};
 const add=(name,bytes)=>{fs.writeFileSync(path.join(work,name),bytes);receipt.files.push({name,sha256:sha(bytes)})};
 try{
 if(stage==='ppt'){
   const pages=b.pages.map((p,i)=>{
     const file=host.assets?.get(p.media);
     check(file&&sha(fs.readFileSync(file))===p.media,'MEDIA_CHANGED');
     return {id:'page'+i,title:p.title,pageType:'内容页',pageNumber:i+1,_lessonNumber:1,keyContent:p.lines,imagePath:file};
   });
   const snap=await media.snapshot(pages,1),outputPath=path.join(work,'slides.pptx'),renderReport={};
   const courseTheme=require('../src/shared/reference-theme').resolveReferenceTheme(require('../scripts/deploy/fixtures/nightly-ppt-references.json'));
   await exportCoursePpt({notebook:{name:b.caption},courseTheme,pptPages:pages,confirmedReceipts:[snap],outputPath,renderReport});
   const bytes=fs.readFileSync(outputPath),z=await zip.loadAsync(bytes);
   const log=b.pages.map((p,i)=>({slideNo:i+1,images:[p.media]}));
   receipt.images=await media.verify(outputPath,log);
   for(const [i,p] of b.pages.entries()){
     const xml=await z.file('ppt/slides/slide'+(i+1)+'.xml').async('string');
     const text=xml.replace(/<[^>]+>/g,'');
     for(const line of [p.title,...p.lines])check(text.includes(escape(line)),'SLIDE_CONTENT '+line);
   }
   receipt.media=log;add('slides.pptx',bytes);
 }else if(stage==='quiz'){
   const student='<!doctype html><meta charset="utf-8"><h1>'+escape(b.scope)+'</h1><p>'+escape(b.question)+'</p><label>你的判断与理由<textarea></textarea></label>';
   check(!student.includes(b.rationale),'ANSWER_LEAK');
   add('student.html',Buffer.from(student));add('teacher.txt',Buffer.from([b.question,b.answer,b.rationale].join('\n')));
 }else if(stage==='video'){
   const file=new zip();file.file('storyboard.json',JSON.stringify(b,null,2));
   file.file('version.json',JSON.stringify({approved:item.hash,paid:false,scope:'offline-only',source:item.source}));
   const bytes=await file.generateAsync({type:'nodebuffer'});
   const z=await zip.loadAsync(bytes);
   check(digest(JSON.parse(await z.file('storyboard.json').async('string')))===item.hash,'STORYBOARD');
   add('video-task.zip',bytes);
 }else{
   const paragraphs=lines(stage,b);
   const bytes=await Packer.toBuffer(new Document({sections:[{children:paragraphs.map(line=>new Paragraph(line))}]}));
   const xml=await (await zip.loadAsync(bytes)).file('word/document.xml').async('string');
   for(const p of paragraphs)check(xml.includes(escape(p)),'DOCX_CONTENT');
   add(stage+'.docx',bytes);
 }
 for(const f of receipt.files)check(sha(fs.readFileSync(path.join(work,f.name)))===f.sha256,'BYTES');
 fs.writeFileSync(path.join(work,'receipt.json'),JSON.stringify(receipt,null,2));
 verify();
 fs.renameSync(work,path.join(dir,item.id));
 return receipt;
 }catch(e){
   // Only files inside this private staging directory are unpublished.
   for(const name of fs.readdirSync(work))fs.unlinkSync(path.join(work,name));
   fs.rmdirSync(work);throw e;
 }
}
module.exports={exportArtifact,sha};
