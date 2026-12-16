'use strict';
// Same archived driver against old and candidate. One session per stage/course, twice each.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const lib=f=>require(path.join(root,'src/main',f));
delete process.env.YUKE_PG_URL;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-multi-'));
lib('host/electron').__setHost({app:{getPath:()=>tmp,isPackaged:false}});
const Database=lib('database/db-simple'),svc=lib('services/artifact-revision.service');
const provider=lib('api/provider-config');
let db=new Database(),calls=0,reply;
const register=()=>{const api=new Map();
  lib('ipc/v2/revision.handlers').register({handle:(k,v)=>api.set(k,v)},()=>({db}));
  return (ch,p)=>api.get('v2:revision'+ch)(null,p);
};
let call=register();
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({chatJson:async()=>{calls++;return reply;}});
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const start=Date.now(),results=[],negative=[];
const data=['从案例辨析分母','根据柔软程度选择针法'];
const stages=['schedule','design','ppt','lecture','quiz','homework','video','report'];
(async()=>{
 const books=await Promise.all(data.map(async(name,i)=>db.createNotebook({name:name+i})));
 for(const stage of stages)for(const [i,book] of books.entries()){
  const scope={stage,lessonNumber:1,notebookId:book.id};
  const item=await db.createArtifact({...scope,type:svc.TYPES[stage],metadata:{lessonNumber:1},content:{text:data[i],keep:'25分钟练习',other:'不变'}});
  const expected=structuredClone(item.content);
  for(const round of [1,2]){
   const report={course:i+1,stage,round};results.push(report);
   try {
    const read=(await call('Read',scope)).data;
    const p={...scope,artifactId:read.artifactId,version:read.version,basis:read.basis};
    const text=data[i]+(round===1?'，解释理由':'，解释理由并提交记录');
    const instruction=(round===1?'请增加解释理由':'请再补交付要求')+'，保留25分钟练习';
    reply='课时要求可在正文核对。';
    const q=await call('Suggest',{...p,mode:'question',instruction:'只读审核，不修改正文'});
    report.readOnly=!!q.success&&svc.version(await db.getArtifactById(item.id))===p.version;
    reply={text};
    const draft=await call('Suggest',{...p,instruction,path:['text']});
    report.candidate=draft.data?.text===text && svc.version(await db.getArtifactById(item.id))===p.version;
    const write={...p,path:['text'],text,operationId:'multiround-'+stage+'-'+i+'-'+round,
      ...(draft.data?.offer?{offer:draft.data.offer,accepted:true,instruction}:{})};
    if(round===1){
      const reject=await call('Apply',{...write,mode:'question'});
      const changed=await call('Apply',{...write,notebookId:books[1-i].id});
      negative.push({stage,i,denyReadOnly:!reject.success,denyCross:!changed.success});
    }
    const applied=await call('Apply',write);
    expected.text=text;
    if(round===1){db=new Database();call=register();}
    const after=(await call('Read',scope)).data;
    const replay=await call('Apply',write);
    report.recovered=!!replay.data?.replayed&&replay.data.receipt.version===after.version;
    report.saved=!!applied.data?.receipt?.verified&&applied.data.receipt.version===after.version&&
      after.version!==p.version&&after.artifactId===item.id&&after.fields.some(f=>f.text===text);
    report.preserve=JSON.stringify((await db.getArtifactById(item.id)).content)===JSON.stringify(expected);
    report.noOverwrite=!(await call('Apply',{...write,operationId:write.operationId+'-stale',text:'迟到改动'})).success;
    report.pass=['readOnly','candidate','recovered','saved','preserve','noOverwrite'].every(k=>report[k]);
    if(!report.pass)report.error=applied.error||draft.error||replay.error||'assertion';
   }catch(e){report.error=e.message;report.pass=false;}
  }
 }
 const passed=results.filter(x=>x.pass).length;
 const blocked=results.filter(x=>x.candidate===false||x.saved===false).length;
 const unsafe=negative.filter(x=>!x.denyCross||!x.denyReadOnly).length;
 console.log(JSON.stringify({driver:hash(fs.readFileSync(__filename)),route:'controlled-json',passed,total:32,blocked,unsafe,calls,elapsedMs:Date.now()-start,results,negative},null,2));
 if(passed!==32||unsafe)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
