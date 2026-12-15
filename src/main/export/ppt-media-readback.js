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
    for(const hash of images) {
      const index=hashes.indexOf(hash);
      if(index<0)console.warn('[course-check] media_missing ppt');
      if(index<0)throw Error('第 '+n+' 页导出配图与制作时的图片不一致，请核对后重新导出。');
      hashes.splice(index,1); count++;
    }
  }
  return count;
}
module.exports={expected,verify};
