const {workspace}=require('./blueprint.cjs'),lab=require('./lab.cjs'),{open}=require('./memory.cjs'),t=require('node:test'),a=require('node:assert/strict');
function setup(ctx){
 const store=open(':memory:');ctx.after(()=>store.close());const h=lab();let api=workspace(store,h);
 return {h,store,reopen:()=>api=workspace(store,h),read:()=>api('read'),turn:text=>api('turn',{seq:api('read').seq,text}),
 save:o=>api('confirmCandidate',{id:o.id,hash:o.hash,accept:true})};
}
t('veto through 100 actual turns',ctx=>{
 const x=setup(ctx);x.turn('我明确否决按品牌分节');for(let i=1;i<100;i++)x.turn('练习'+i);
 x.reopen();const s=x.store.session(x.h.principal,x.h.resource).read();
 a.ok(s.checkpoint);a.match(x.turn('之前否决了什么？').reply,/品牌分节/);
 a.ok(!x.turn('请直接起草按品牌分节的方案').offer);
});
t('negative method',ctx=>{
 const x=setup(ctx),r=x.turn('请直接起草方案，不要采用互评');
 a.ok(r.offer);a.notEqual(r.offer.candidate.plan.method,'critique@1');
});
t('minutes cannot be silently preserved',ctx=>{
 const x=setup(ctx);x.h.source.minutes=50;const o=x.turn('请直接起草先试方案').offer;x.save(o);
 x.h.source.minutes=45;
 const reply=x.turn('请直接起草先试方案');
 a.ok(!reply.offer);a.match(reply.reply,/50.*45/);
});
t('paused question invalidates offer',ctx=>{
 const x=setup(ctx),o=x.turn('请直接起草方案').offer;x.turn('暂停');
 const r=x.turn('我只问一下，为什么要诊断？');a.match(r.reply,/起点/);a.ok(r.paused);a.throws(()=>x.save(o));
});
t('compare before asking',ctx=>{
 const x=setup(ctx);a.match(x.turn('请比较两种开场，我再决定').reply,/示范.*诊断|诊断.*示范/);
});
for(const k of ['course','space','version','lesson'])t('wrong source '+k,ctx=>{
 const x=setup(ctx);x.h.source[k]='other';a.throws(()=>x.turn('请直接起草先试方案'));
});
for(const k of ['revokeEndpoint','revokePropose'])t(k,ctx=>{
 const x=setup(ctx);const o=x.turn('请直接起草方案').offer;
 if(k==='revokeEndpoint')x.h.task.approved=[];else x.h.principal.grants[0].actions=['read','saveCandidate'];
 a.throws(()=>x.save(o));a.ok(!x.read().last);
});
t('two decisions, partial revocation, later re-open',ctx=>{
 const x=setup(ctx);
 x.turn('我否决互评，必须保留异常清单');
 x.turn('请比较两种开场');x.reopen();
 const r=x.turn('请直接起草互评方案');a.ok(!r.offer);a.match(r.reply,/冲突/);
 x.turn('撤销对互评的否决');x.turn('现在讨论分组');
 const active=x.read().understanding;a.equal(active.length,1);a.match(active[0].text,/异常清单/);
 const o=x.turn('请直接起草互评方案').offer;
 a.equal(o.candidate.plan.method,'critique@1');a.match(x.save(o).last.candidate.map.tasks[0].artifact,/异常清单/);
});
t('duration dispute and correction supersede prior value',ctx=>{
 const x=setup(ctx);
 x.turn('总时长必须保留40分钟');x.turn('总时长必须保留45分钟');
 a.ok(!x.turn('请直接起草方案').offer);
 x.turn('总时长更正为45分钟');x.reopen();
 const r=x.turn('请直接起草方案');a.equal(r.offer.candidate.plan.totalMinutes,45);
 a.equal(r.understanding.filter(d=>d.status==='confirmed').length,1);
});
t('old offer cannot survive a new veto',ctx=>{
 const x=setup(ctx),o=x.turn('请直接起草示范方案').offer;
 x.turn('我明确否决示范');a.throws(()=>x.save(o));a.ok(!x.read().last);
});
t('replaced or missing context',ctx=>{
 const x=setup(ctx),o=x.turn('请直接起草示范方案').offer;
 x.h.source={...x.h.source};a.throws(()=>x.save(o));a.throws(()=>x.turn('请直接起草方案'));
 x.h.source=null;a.throws(()=>x.turn('请直接起草方案'));
});
t('paused drafting never grants resume',ctx=>{
 const x=setup(ctx);x.turn('暂停');const r=x.turn('请直接起草方案');a.ok(r.paused);a.ok(!r.offer);
});
