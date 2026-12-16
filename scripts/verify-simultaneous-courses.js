'use strict';
// Hold the clock still instead of sleeping between creates. No live database or model.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const lib=f=>require(path.join(root,'src/main',f));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-concurrent-lessons-'));
process.env.YUKE_PG_URL='pglite://memory';
process.env.ELECTRON_USER_DATA=temp;
lib('host/electron').__setHost({app:{getPath:()=>temp,isPackaged:false}});
const Json=lib('database/db-simple'),Pg=lib('database/db-pg');
async function exercise(open){
 const now=Date.now,books=[];
 try{
  Date.now=()=>1797217664123;
  for(let i=0;i<3;i++){
   const db=open();
   const course=await db.createNotebook({name:'测试课'+i});
   books.push(course);
   await db.createArtifact({notebookId:course.id,type:'design_doc',stage:'design',metadata:{lessonNumber:1},content:{text:'材料'+i}});
  }
 }finally{Date.now=now;}
 const db=open();
 const ids=new Set(books.map(r=>r.id));
 const result={unique:ids.size===books.length,isolated:true,reloaded:true};
 for(const [i,row] of books.entries()){
  const current=await db.getNotebookById(row.id);
  result.reloaded&&=current?.name==='测试课'+i;
  const list=await db.getArtifactsByNotebook(row.id);
  result.isolated&&=list.length===1&&list[0].content?.text==='材料'+i;
 }
 return result;
}
(async()=>{
 try{
  const file=await exercise(()=>new Json());
  const pg=await exercise(()=>Pg.fromTenant('id-replay'));
  console.log(JSON.stringify({file,pg}));
  if(![...Object.values(file),...Object.values(pg)].every(Boolean))process.exitCode=1;
 }finally{await Pg.closeAll();fs.rmSync(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=2;});
