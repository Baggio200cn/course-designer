'use strict';
const fs=require('node:fs'),path=require('node:path'),a=require('node:assert/strict');
const {open}=require('./memory.cjs'),{delivery}=require('./delivery.cjs'),{pilot,setup,accept}=require('./pilot.cjs');
const {exportArtifact,sha}=require('./export.cjs');
async function run(dir,stats){
 fs.mkdirSync(dir,{recursive:true});
 const h=pilot(stats),file=path.join(dir,'course.sqlite');
 h.assets=new Map();
 // Test images encode distinct positions and data, never real student work.
 for(const [i,values] of (stats?[[2/3,4/10],[4/5,9/20]]:[[1,1],[1,0.5]]).entries()){
   const svg='<svg width="640" height="360" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="360" fill="#eaf4f5"/>'+
    values.map((v,k)=>'<rect x="40" y="'+(70+140*k)+'" width="'+(550*v)+'" height="70" fill="'+(k?'#bf662d':'#167570')+'"/>').join('')+'</svg>';
   const png=await require('sharp')(Buffer.from(svg)).png().toBuffer(),p=path.join(dir,'chart'+i+'.png');
   fs.writeFileSync(p,png);h.assets.set(sha(png),p);
 }
 h.source.knowledge[0].media=[...h.assets.keys()];
 let db=open(file);
 try{
   let f=setup(db,h);
   const stages=['design','ppt','lecture','quiz','homework','video','report'];
   for(const s of stages)accept(f,f.propose(s,{followSlides:s==='lecture'}));
   const prior=f.preview('homework'),keep=f.preview('lecture');
   accept(f,f.propose('homework',{base:prior.hash},[{path:['extension'],value:stats?'增加一条关于样本量的说明。':'说明每份异常来稿的处理理由。'}]));
   const v=f.preview('video'),changes=v.body.shots.map((_,i)=>({path:['shots',i,'artDirection'],value:'双色线描'}));
   ['visual','startFrame','endFrame'].forEach((field,i)=>changes.push({path:['shots',3,field],value:['聚焦关键差异','并排显示两个原始情形','突出需要核对的关键依据'][i]}));
   accept(f,f.propose('video',{base:v.hash},changes));
   const saved=stages.map(s=>f.preview(s));db.close();db=open(file);f=delivery(db,h);
   a.deepEqual(f.preview('lecture'),keep);a.notEqual(f.preview('homework').hash,prior.hash);
   const receipts=[];
   for(const item of saved){
     a.deepEqual(f.preview(item.stage),item);
     const receipt=await exportArtifact(f,h,item.stage,dir);a.equal(receipt.sourceHash,item.hash);receipts.push(receipt);
   }
   const original=h.assets;h.assets=new Map();
   await a.rejects(exportArtifact(f,h,'ppt',dir),/MEDIA_CHANGED/);
   h.assets=original;
   fs.writeFileSync(path.join(dir,'index.json'),JSON.stringify({saved,receipts},null,2));
   console.log(h.resource.course,receipts.length,'reopened and exported, missing media rejected');
 }finally{db.close()}
}
(async()=>{
 const root=fs.mkdtempSync(path.resolve(process.argv[2]||'../../output/h20-s2','pack-'));
 console.log(root);await run(path.join(root,'files'),false);await run(path.join(root,'ratios'),true);
})().catch(e=>{console.error(e);process.exitCode=1});
