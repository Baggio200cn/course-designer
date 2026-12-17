'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zip=require('jszip');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-media-proof-'));
const file=name=>path.join(tmp,name);
const media=require('../src/main/export/ppt-media-readback');
const {exportCoursePpt}=require('../src/main/export/ppt');
const theme=require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
(async()=>{
  const paint=async(name,color)=>require('sharp')({create:{width:250,height:120,channels:3,background:color}}).png().toFile(file(name));
  await paint('one.png','#006688');await paint('two.png','#ff4500');
  const pages=['one','two'].map((id,i)=>({id,pageType:'内容页',title:'比较不同的计算方法'+(i+1),_lessonNumber:1,pageNumber:i+1,
    keyContent:['用数据记录比较计算方法','说出各自的适用情形','解释分母选取的理由'],imagePath:file(id+'.png')}));
  const receipt=await media.snapshot(pages,1);
  const report={};
  const write=pp=>exportCoursePpt({notebook:{name:'教学课件'},courseTheme:theme,pptPages:pp,confirmedReceipts:[receipt],outputPath:file('proof.pptx'),renderReport:report});
  await write(pages);
  assert.equal(report.confirmedMedia[0].verified,true);
  assert.equal(report.verifiedImages,2);
  assert.equal((await media.checkSnapshot(pages,null)).verified,false);
  const old=fs.readFileSync(file('proof.pptx'));
  await assert.rejects(write([...pages].reverse()),/确认版/);
  await assert.rejects(write([pages[0]]),/确认版/);
  await assert.rejects(write([pages[0],{...pages[1],imagePath:''}]),/确认版/);
  await paint('two.png','#0088ff');
  await assert.rejects(write(pages),/第 2 页.*确认版/);
  assert(fs.readFileSync(file('proof.pptx')).equals(old));
  const log=receipt.rows.map(row=>({slideNo:row.page,images:row.images.map(pair=>pair[1])}));
  const ppt=await zip.loadAsync(old);
  const assets=Object.keys(ppt.files).filter(s=>/^ppt\/media\/.+\.png/.test(s));
  assert.equal(assets.length,2);
  const [first,second]=await Promise.all(assets.map(s=>ppt.file(s).async('nodebuffer')));
  async function corrupt(name){
    const target=file(name);
    fs.writeFileSync(target,await ppt.generateAsync({type:'nodebuffer'}));
    await assert.rejects(media.verify(target,log),/不一致/);
  }
  ppt.file(assets[0],second);ppt.file(assets[1],first);
  await corrupt('swapped.pptx');
  ppt.remove(assets[1]);await corrupt('missing.pptx');
  console.log('PASS real 2-page PPTX, joined bytes, missing/replaced/reordered images, broken zip links and hash mismatch, legacy unverified');
})().catch(e=>{console.error(e);process.exitCode=1;});
