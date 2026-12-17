'use strict';
const path=require('node:path').posix;
const fs=require('node:fs');
const crypto=require('node:crypto');
const zip=require('jszip');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function expected(input) {
  return digest(input.data ? Buffer.from(input.data.split(',')[1],'base64') : fs.readFileSync(input.path));
}
async function verify(file,log) {
  const required=log.filter(row=>row.images?.length);
  if(!required.length)return 0;
  const archive=await zip.loadAsync(await fs.promises.readFile(file));
  let count=0;
  for(const {slideNo:n,images} of required) {
    const slide=await archive.file('ppt/slides/slide'+n+'.xml')?.async('string');
    const rels=await archive.file('ppt/slides/_rels/slide'+n+'.xml.rels')?.async('string');
    const targets=new Map();
    for(const [tag] of (rels||'').matchAll(/<Relationship\s[^>]+>/g)) {
      const id=tag.match(/\bId="([^"]+)"/)?.[1],target=tag.match(/\bTarget="([^"]+)"/)?.[1];
      if(id&&target&&tag.includes('/image"'))targets.set(id,path.join('ppt/slides',target));
    }
    const hashes=[];
    for(const [,id] of (slide||'').matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"/g)) {
      const key=targets.get(id);
      if(!key?.startsWith('ppt/media/'))continue;
      const bytes=await archive.file(key)?.async('nodebuffer');
      if(bytes?.length)hashes.push(digest(bytes));
    }
    if(hashes.length!==images.length){
      console.warn('[course-check] media_missing ppt');
      throw Error('第 '+n+' 页导出配图数量与制作时的图片不一致，请核对后重新导出。');
    }
    for(const hash of images) {
      const index=hashes.indexOf(hash);
      if(index<0)console.warn('[course-check] media_missing ppt');
      if(index<0)throw Error('第 '+n+' 页导出配图与制作时的图片不一致，请核对后重新导出。');
      hashes.splice(index,1); count++;
    }
  }
  return count;
}

// Compare selected local assets by byte content and position, not by filename.
// Old confirmations without receipts remain exportable but have no confirmation proof.
async function snapshot(pages,lessonNumber) {
  const rows=[];
  for(const [i,p] of pages.entries()){
    const fields=[['main',p.cutoutImagePath||p.imagePath,p.imageUrl],['extra',p.extraIllustration?.imagePath,p.extraIllustration?.imageUrl]];
    const images=[];
    for(const [slot,file,url] of fields){
      if(!file&&!url)continue;
      if(!file||typeof file!=='string'||/^https?:/i.test(file))throw Error('第 '+(i+1)+' 页有尚未保存到本地的配图，请先核对资源。');
      try {
        const resolved=await fs.promises.realpath(file);
        global.__yukeFileReadGuard?.(resolved);
        const stat=await fs.promises.stat(resolved);
        if(!stat.isFile()||!stat.size)throw Error('empty');
        const hash=crypto.createHash('sha256');
        for await(const chunk of fs.createReadStream(resolved))hash.update(chunk);
        images.push([slot,hash.digest('hex')]);
      }catch{
        console.warn('[course-check] media_missing ppt');
        throw Error('第 '+(i+1)+' 页配图丢失或无法读取，请恢复后重新核对。');
      }
    }
    rows.push({page:i+1,id:p.id?digest(String(p.id)):null,images});
  }
  return {format:1,lesson:Number(lessonNumber)||0,rows};
}
async function checkSnapshot(pages,receipt){
  if(!receipt)return {state:'legacy',verified:false};
  const copy=await snapshot(pages,receipt.lesson);
  if(receipt.format!==1||!Array.isArray(receipt.rows)||copy.rows.length!==receipt.rows.length)
    throw Error('课件页数与确认版不同，请刷新课件后核对。');
  for(const [i,row] of copy.rows.entries()){
    const old=receipt.rows[i];
    if(!old||row.page!==old.page||row.id!==old.id||JSON.stringify(row.images)!==JSON.stringify(old.images)){
      console.warn('[course-check] media_missing ppt');
      throw Error('第 '+(i+1)+' 页导出配图与确认版不一致，请重新核对本节。');
    }
  }
  return {state:'matched',verified:true,lesson:receipt.lesson,pages:copy.rows.length};
}
function confirmed(artifact){
  return artifact?.confirmed ? artifact.metadata?.confirmedMedia || null : null;
}
async function receiptsFor(db,notebookId,pages,lessonNumber){
  if(!db.listArtifacts)return [];
  const lessons=[...new Set(pages.map(p=>Number(p._lessonNumber||lessonNumber)).filter(x=>Number.isSafeInteger(x)&&x>0))];
  if(!lessons.length)return [];
  const rows=await db.listArtifacts({notebookId,type:'ppt_outline',stage:'ppt'});
  const active=require('../services/course-scene-plan.service').activeOutlines(rows);
  return lessons.flatMap(n=>{
    const receipt=confirmed(active.get(n));
    return receipt?[receipt]:[];
  });
}
async function checkAll(pages,receipts,lesson){
  const result=[];
  for(const receipt of receipts){
    const selected=pages.filter(p=>Number(p._lessonNumber||lesson)===receipt.lesson);
    result.push(await checkSnapshot(selected,receipt));
  }
  return result;
}
module.exports={expected,verify,snapshot,confirmed,checkSnapshot,receiptsFor,checkAll};
