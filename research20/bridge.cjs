'use strict';
const {delivery}=require('./delivery.cjs'),{exportArtifact,sha}=require('./export.cjs');
const {check}=require('./boundary.cjs'),fs=require('node:fs'),path=require('node:path');
function bridge(db,h,out){
 const f=delivery(db,h);
 return async function call(command,p={}){
   switch(command){
   case 'board':return f.board();
   case 'confirmBlueprint':return f.confirmBlueprint(p);
   case 'propose':{
     try{return f.propose(p.stage,{followSlides:p.followSlides===true,base:p.base},p.changes)}
     catch(e){if(e.code==='OBLIGATION_CONFLICT')return {gap:e.message};throw e}
   }
   case 'save':return f.save(p);
   case 'adopt':return f.adopt(p);
   case 'cancel':return f.cancel(p.id);
   case 'preview':return f.preview(p.stage);
   case 'download':{
     const item=f.preview(p.stage);
     check(item.id===p.id&&item.hash===p.hash,'STALE');
     const dir=fs.mkdtempSync(path.join(out,'download-'));
     const receipt=await exportArtifact(f,h,p.stage,dir);
     check(receipt.revision===p.id&&f.preview(p.stage).id===p.id,'STALE');
     return receipt.files.map(({name,sha256})=>{
       const bytes=fs.readFileSync(path.join(dir,p.id,name));
       check(sha(bytes)===sha256,'READBACK');
       return {name,sha256,data:bytes.toString('base64')};
     });
   }
   default: throw Error('UNSUPPORTED_COMMAND');
   }
 };
}
module.exports={bridge};
