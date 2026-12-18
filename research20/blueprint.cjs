'use strict';
const {authorize,check,digest}=require('./boundary.cjs');
const {decide}=require('./decision.cjs');
const {compose}=require('./methods.cjs');
const {trace}=require('./maps.cjs');
const {rank}=require('./route.cjs');
const {randomUUID}=require('node:crypto');
// Trusted host adapter. The browser supplies only a turn, or the ID of a reviewed offer.
function workspace(store,host){
 const {principal,resource}=host;
 const session=store.session(principal,resource),scope=action=>authorize(principal,resource,action);
 const offers=new Map();
 const commitments=require('./commitments.cjs');
 const bound=structuredClone(host.binding);
 const keyAtOpen=scope('read');
 function verifySource(){
   const v=host.source;
   check(bound&&v&&host.isLoaded?.(v)&&principal===host.principal&&resource===host.resource&&scope('read')===keyAtOpen&&
    ['space','course','lesson'].every(k=>bound[k]===resource[k]&&bound[k]===String(v[k]))&&
    typeof v.version==='string'&&v.version.trim()&&bound.version===v.version,'SOURCE_SCOPE');
 }
 function routeNow(){
   gate('routerTrial');scope('discuss');scope('propose');
   check(host.task.scope===resource.space,'TASK_SCOPE');
   return rank(host.catalog,host.task,true)[0];
 }
 function gate(key){
   check(host.flags?.[key]===true&&host.flags.space===resource.space&&host.flags.version===host.version,'DISABLED');
 }
 function read(){
   gate('memoryRead');
   const s=session.read(),last=s.snapshots.at(-1);
   return {seq:s.seq,paused:s.paused,last,understanding:commitments.describe(s),
     stale:last?(!host.source||last.source!==digest(host.source)):false};
 }
 function turn({seq,text,override}){
   gate('decisionShadow');gate('memoryRead');scope('discuss');
   const s=session.read();
   check(s.seq===seq,'STALE');
   const decision=decide(text,s.facts,override);
   if(decision.action==='pause'){
     session.record(seq,'pause',{});offers.clear();return {decision,...read()};
   }
   verifySource();
   const raw=commitments.unquote(text);
   if(s.paused){
     const reply=decision.action==='answer'?(commitments.advice(raw,s,host.source)||host.answer(raw,host.source)):'当前已暂停写入，可以继续提问。';
     return {decision:{action:'answer',write:false},reply,...read()};
   }
   const parsed=commitments.parse(text,s);
   const next=session.record(seq,'turn',{text,context:{base:host.source.version,budget:host.task.budget}});
   const current=session.read();
   if(parsed.ambiguous&&decision.action!=='answer'){
     return {decision:{action:'clarify',write:false},reply:'请说明本轮要采用或排除哪种方法。',...read()};
   }
   if(decision.action!=='outline'){
     const reply=['answer','answerThenDiscuss'].includes(decision.action)?(commitments.advice(raw,current,host.source)||host.answer(raw,host.source)):
       parsed.events.length?'已记录本轮决定，未修改蓝图。':decision.reason;
     return {decision,reply,...read()};
   }
   gate('routerTrial');
   scope('propose');
   const source=host.source;
   check(String(source.lesson)===resource.lesson,'LESSON_MISMATCH');
   const route=routeNow();
   const choice=commitments.choose(parsed,current,raw);
   const target=current.decisions.minutes;
   const previous=s.snapshots.at(-1);
   const priorMinutes=previous?.candidate.plan.totalMinutes;
   const mismatch=target?.status==='confirmed'&&target.subject!==source.minutes;
   const conflict=choice.conflict||(mismatch?'已约定 '+target.subject+' 分钟，当前来源为 '+source.minutes+' 分钟。':
     priorMinutes&&priorMinutes!==source.minutes?'上次为 '+priorMinutes+' 分钟，当前来源为 '+source.minutes+' 分钟，请先核实来源版本。':null);
   if(conflict)return {reply:conflict,decision:{action:'clarify',write:false},...read()};
   const {method}=choice;
   check(!Object.values(s.decisions).some(d=>d.status==='rejected'&&d.text===method),'VETOED_METHOD');
   const evaluation=require('./professional.cjs').assess({independentTask:source.work,
     assessment:source.assessment,prior:source.prior,requested:method,school:source.school,
     risk:source.risk,safety:source.safetyVerified,work:source.submission});
   check(!evaluation.issues.some(i=>['practice','school','safety'].includes(i.key)),'UNSUPPORTED_METHOD');
   const plan=compose(source,method);
   const w=source.work;
   const map={knowledge:source.knowledge,abilities:[w],tasks:[]};
   const basis=trace(map).edges[0].basis;
   const planned=source.assessment;
   map.tasks.push({id:'task-1',version:'1',object:planned.object,operation:planned.operation,skill:w.id,skillVersion:w.version,
    kind:planned.kind,actor:planned.actor,independent:planned.independent,artifact:planned.artifact,criterion:planned.criterion,basis});
   const graph=trace(map);
   check(!graph.gaps.length,'INCOMPLETE_GRAPH');
   const candidate=structuredClone({plan,map,graph,methodRules:parsed.rules});
   const unmet=commitments.review(candidate,current);
   if(unmet)return {reply:unmet,decision:{action:'clarify',write:false},...read()};
   const keep=[];
   if(previous){
     const base=previous.candidate;
     if(base.plan.totalMinutes===plan.totalMinutes)keep.push('总时长');
     if(base.map.tasks[0].criterion===planned.criterion)keep.push('评分标准');
     if(base.map.tasks[0].artifact===planned.artifact)keep.push('交付物');
   }
   const changed=['plan','map','graph'].filter(k=>!previous||digest(previous.candidate[k])!==digest(candidate[k]));
   check(changed.length,'NO_CHANGE');
   const offer={id:randomUUID(),scope:scope('propose'),seq:next,base:previous?.hash||null,source:digest(source),
      expires:Date.now()+300000,version:host.version,route,evaluation,request:digest({text,override}),changed,
      keep,constraints:digest(current.decisions),hash:digest(candidate),candidate};
   offers.clear();offers.set(offer.id,offer);
   return {decision,offer:structuredClone(offer),...read()};
 }
 function confirm({id,hash,accept}){
   gate('proposalWrite');gate('memoryRead');
   const key=scope('saveCandidate');scope('read');
   check(accept===true&&typeof id==='string'&&typeof hash==='string','UNCONFIRMED');
   store.transaction(()=>{
     const state=store.read(key);
     const done=state.snapshots.find(v=>v.id===id);
     if(done){check(done.hash===hash,'CONFLICT');return;}
     const o=offers.get(id);
     verifySource();gate('decisionShadow');
     const route=routeNow();
     check(!o||(digest(route)===digest(o.route)&&o.constraints===digest(state.decisions)),'AUTH_CHANGED');
     check(!state.paused&&o&&o.seq===state.seq&&o.scope===key&&o.version===host.version&&
       o.expires>Date.now()&&o.source===digest(host.source)&&o.hash===hash&&hash===digest(o.candidate)&&
       (state.snapshots.at(-1)?.hash||null)===o.base,'STALE');
     check(!commitments.review(o.candidate,state),'CONSTRAINT_MISMATCH');
     store.append(key,state.seq,'snapshot',{...o,acceptedAt:Date.now(),state:'candidate'});
   });
   const stored=session.read().snapshots.find(v=>v.id===id);
   check(stored&&stored.hash===hash&&digest(stored.candidate)===hash,'READBACK_FAILED');
   offers.delete(id);
   return {...read(),receipt:{id,hash}};
 }
 return function dispatch(command,payload={}){
   if(command==='read')return read();
   if(command==='turn')return turn(payload);
   if(command==='confirmCandidate')return confirm(payload);
   if(command==='resume'){scope('pause');check(read().paused,'NOT_PAUSED');session.record(payload.seq,'resume',{});return read()}
   throw Error('UNKNOWN_COMMAND');
 };
}
module.exports={workspace};
