'use strict';
const {DatabaseSync}=require('node:sqlite');
const {authorize,digest,check}=require('./boundary.cjs');
// Host constructs each private store and grants each producer only its send capability.
function improvement(file,resource,now=Date.now){
 check(resource.domain==='improvement','DOMAIN');
 const scope=digest(resource);
 const db=new DatabaseSync(file);
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
 if(tables.some(x=>!['signals','evaluations'].includes(x.name))){db.close();check(false,'SEPARATE_STORE')}
 db.exec('CREATE TABLE IF NOT EXISTS signals(scope TEXT,event TEXT,kind TEXT,PRIMARY KEY(scope,event));CREATE TABLE IF NOT EXISTS evaluations(scope TEXT,event TEXT,proof TEXT,PRIMARY KEY(scope,event,proof))');
 function stable(){check(scope===digest(resource),'SCOPE_CHANGED')}
 function source(domain){
  const pair=domain==='learning'?['STORAGE_LOSS','homework']:['RECHECK_MISMATCH','design'];
  check(['course','learning'].includes(domain),'DOMAIN');
  return data=>{
   stable();
   check(data&&Object.getPrototypeOf(data)===Object.prototype&&Reflect.ownKeys(data).length===3&&
    ['eventId','failure','stage'].every(k=>Object.hasOwn(data,k)&&'value' in Object.getOwnPropertyDescriptor(data,k))&&
    typeof data.eventId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(data.eventId)&&
    data.failure===pair[0]&&data.stage===pair[1],'UNSAFE_SIGNAL');
   const token=digest([scope,domain,data.eventId]);
   db.prepare('INSERT OR IGNORE INTO signals VALUES(?,?,?)').run(scope,token,pair[0]);
  };
 }
 function connect(user){
  const identity=user.id;
  function gate(action){
   stable();check(user.id===identity,'IDENTITY');authorize(user,resource,action,now());
  }
  function list(){
   gate('readSignal');
   return db.prepare('SELECT kind,count(*) AS count FROM signals WHERE scope=? GROUP BY kind').all(scope);
  }
  async function replay(kind){
   gate('readSignal');gate('replay');
   check(typeof kind==='string'&&db.prepare('SELECT 1 FROM signals WHERE scope=? AND kind=?').get(scope,kind),'NO_EVENT');
   const result=await require('./paired-run.cjs').execute(kind);
   gate('readSignal');gate('replay');
   db.prepare('INSERT OR IGNORE INTO evaluations VALUES(?,?,?)').run(scope,kind,JSON.stringify(result));
   return result;
  }
  return {list,replay};
 }
 return {source,connect,close:()=>db.close()};
}
// Restricted adapter for importing a historical, already redacted defect.
function historicalSignal(host){
 const {library}=require('../scripts/evals/review-learning');
 check(library.incidents.some(i=>i.id==='recheck'&&i.origin==='manual-redacted'),'NOT_CURATED');
 authorize(host.principal,host.resource,'reportIncident');
 return {eventId:'3c39c42d-b62f-4b89-9be2-d217fe852683',failure:'RECHECK_MISMATCH',stage:'design'};
}
module.exports={improvement,historicalSignal};
