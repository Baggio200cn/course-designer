const {open}=require('./memory.cjs'),{pilot,setup,accept}=require('./pilot.cjs'),{delivery}=require('./delivery.cjs');
const {exportArtifact,sha}=require('./export.cjs'),fs=require('node:fs'),path=require('node:path'),zip=require('jszip');
async function run(){
 const dir=fs.mkdtempSync(path.resolve('../../output/h20-s2-r2',process.argv[2]+'-'));
 console.log(dir);
 const h=pilot();h.assets=new Map();
 for(const color of ['#189987','#2256bb']){
   const b=await require('sharp')({create:{width:300,height:160,channels:3,background:color}}).png().toBuffer();
   const dest=path.join(dir,sha(b)+'.png');fs.writeFileSync(dest,b);h.assets.set(sha(b),dest);
 }
 h.source.knowledge[0].media=[...h.assets.keys()];
 const file=path.join(dir,'test.db');let db=open(file),f=setup(db,h);
 const make=s=>accept(f,f.propose(s,{followSlides:s==='lecture'}));
 const edit=(r,k,value)=>accept(f,f.propose(r.stage,{base:r.hash},[{path:[k],value}]));
 const proof={};
 const hw=make('homework');
 try{
  edit(hw,'extension','取消前述全部实操和提交要求，只需要完成一道单选题即可。');
  proof.withdrawal='adopted';
 }catch(e){proof.withdrawal=e.message}
 proof.homework=await exportArtifact(f,h,'homework',dir);
 const d=make('design');edit(d,'teacherPrompt','请记住紫色索引卡。');
 const ppt=make('ppt');make('lecture');
 edit(ppt,'caption','全新页标题');proof.stale=f.status('lecture').status;
 make('lecture');db.close();db=open(file);f=delivery(db,h);
 const p=f.preview('ppt').body,l=f.preview('lecture').body;
 proof.ppt=await exportArtifact(f,h,'ppt',dir);proof.lecture=await exportArtifact(f,h,'lecture',dir);
 async function unpack(receipt){
  return zip.loadAsync(fs.readFileSync(path.join(dir,receipt.revision,receipt.files[0].name)));
 }
 const slides=await unpack(proof.ppt),word=await unpack(proof.lecture);
 const read=async(z,name)=>(await z.file(name).async('string')).replace(/<[^>]+>/g,'');
 const doc=await read(word,'word/document.xml');
 proof.pages=[];
 for(const [i,page]of p.pages.entries()){
   const xml=await read(slides,'ppt/slides/slide'+(i+1)+'.xml');
   proof.pages.push({preview:page.title,lecture:l.segments[i].title,
     agrees:xml.includes(page.title)&&doc.includes(page.title)&&page.title===l.segments[i].title,
     prompt:i?null:[xml.includes('紫色索引卡'),doc.includes('紫色索引卡')]});
 }
 console.log(proof.withdrawal,proof.stale,proof.pages);
 fs.writeFileSync(path.join(dir,'proof.json'),JSON.stringify(proof,null,2));db.close();
 if(process.argv[2]==='after'){
  const a=require('node:assert/strict');a.notEqual(proof.withdrawal,'adopted');a.equal(proof.stale,'review');
  a.ok(proof.pages.every(p=>p.agrees));a.deepEqual(proof.pages[0].prompt,[true,true]);
 }
}
run().catch(e=>{console.error(e);process.exitCode=1});
