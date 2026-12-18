const {open}=require('./memory.cjs'),t=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs');
const r={space:'s',domain:'course',course:'c',lesson:'1',purpose:'test'},p={id:'owner',grants:[{...r,actions:['read','pause','discuss'],until:Date.now()+60000}]};
t('100 turns, compaction, correction, veto and durable reopen',()=>{
 const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'yuke-memory-')),file=dir+'/events.db';
 let m=open(file),s=m.session(p,r),seq=0;
 for(let i=1;i<=100;i++){
  seq=s.record(seq,'turn',{text:'讨论'+i});
  if([1,10,20,30].includes(i))seq=s.record(seq,'decision',{key:i===1?'task':i===10?'resources':'audience',
    status:i===10?'rejected':'confirmed',source:'第'+i+'轮',text:({1:'独立作品',10:'品牌分节',20:'成人',30:'中职'})[i]});
  if(i%9===0)seq=s.record(seq,'checkpoint',{base:'v1',keep:['task'],pending:[],next:'核验',budget:0});
 }
 m.close();m=open(file);s=m.session(p,r);
 const state=s.read();
 a.equal(state.facts.task.source,'第1轮');a.equal(state.facts.audience.text,'中职');
 a.ok(state.facts.audience.supersedes);a.equal(state.facts.resources,undefined);a.equal(state.decisions.resources.status,'rejected');
 a.equal(state.working.length,1);a.throws(()=>s.record(1,'resume',{}),/STALE/);
 a.equal(m.session({...p,id:'other'},r).read().seq,0);
 a.throws(()=>m.session(p,{...r,course:'other'}).read());
 a.throws(()=>s.record(seq,'snapshot',{}));
 m.close();fs.unlinkSync(file);fs.rmdirSync(dir);
});
