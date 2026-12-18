const {workspace}=require('./blueprint.cjs'),lab=require('./lab.cjs'),{open}=require('./memory.cjs'),t=require('node:test'),a=require('node:assert/strict');
function init(ctx){
 const store=open(':memory:');ctx.after(()=>store.close());const host=lab(),api=workspace(store,host);
 const turn=text=>api('turn',{seq:api('read').seq,text});
 const submit=o=>api('confirmCandidate',{id:o.id,hash:o.hash,accept:true});
 return {store,api,turn,submit,host};
}
t('only reviewed candidate persists, read back and deduplicate',ctx=>{
 const {api,turn,submit,host,store}=init(ctx);
 a.match(turn('什么是诊断？').reply,/不计/);
 const o=turn('请直接起草先试蓝图').offer;
 a.equal(api('read').last,undefined);
 a.throws(()=>api('confirmCandidate',o));a.throws(()=>submit({...o,hash:'tamper'}));
 o.candidate.plan.totalMinutes=2;
 a.equal(submit(o).last.candidate.plan.totalMinutes,45);a.equal(submit(o).seq,3);
 a.equal(workspace(store,host)('read').last.hash,o.hash);
 a.throws(()=>turn('请直接起草先试蓝图'),/NO_CHANGE/);
 const other=turn('请直接起草示范方案').offer;
 a.deepEqual(other.changed,['plan']);a.equal(submit(other).last.base,o.hash);
 a.throws(()=>api('adopt'));a.throws(()=>api('charge'));
});
for(const reason of ['pause','switch','source','disabled','newer','expired','restart'])t(reason,ctx=>{
 const {store,api,turn,submit,host}=init(ctx),o=turn('请直接起草蓝图').offer;
 if(reason==='pause'){turn('暂停');api('resume',{seq:2})}
 if(reason==='switch')host.resource.lesson='2';
 if(reason==='source')host.source.version='v2';
 if(reason==='disabled')host.flags.proposalWrite=false;
 if(reason==='newer')turn('请直接起草先试蓝图');
 if(reason==='expired')host.principal.grants[0].until=0;
 if(reason==='restart')a.throws(()=>workspace(store,host)('confirmCandidate',{...o,accept:true}));
 else a.throws(()=>submit(o));
 a.equal(store.db.prepare("select count(*) n from journal where kind='snapshot'").get().n,0);
});
t('independent assignment mismatch blocks offer',ctx=>{
 const {host,turn}=init(ctx);
 host.source.assessment.kind='choice';a.throws(()=>turn('请直接起草蓝图'),/UNSUPPORTED_METHOD/);
 host.source.assessment.kind='practical';host.source.assessment.object='陶器';
 a.throws(()=>turn('请直接起草蓝图'),/INCOMPLETE_GRAPH/);
});
t('a prior veto remains effective even after compression',ctx=>{
 const {store,host,turn}=init(ctx);
 const s=store.session(host.principal,host.resource);
 s.record(0,'decision',{key:'resources',status:'rejected',text:'inquiry',source:'测试会话'});
 s.record(1,'checkpoint',{base:'v1',keep:['task'],pending:[],next:'核对',budget:0});
 a.throws(()=>turn('请直接起草先试蓝图'),/VETOED_METHOD/);
});
