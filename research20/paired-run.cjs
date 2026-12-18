'use strict';
const {snapshot,historical}=require('./history-snapshot.cjs');
const {digest,check}=require('./boundary.cjs');
const {sample,answer,library,catalog}=require('../scripts/evals/review-learning');
const {execFileSync}=require('node:child_process');
const build=()=>execFileSync('git',['rev-parse','HEAD'],{cwd:__dirname,encoding:'utf8'}).trim();
function references(){
 const {candidates,approved,computed}=catalog();
 return {computed,approved:approved.length,templates:[...candidates,...approved].map(p=>({
   id:p.id,origin:p.origin,lineage:p.lineage,split:p.split,scope:'复审原文判断',valid:p.text,invalid:p.falseQuote,
   evidence:p.reason,allowed:'保留对应原文及经核实的订正理由，排版可变',reject:'引用与原文不一致',
   permission:'仅本机回归',expiresOnChange:p.digest||p.receipt.digest,review:p.review
 }))};
}
async function evaluate(audit,pairs){
 const rows=[];
 for(const p of pairs){
  const input=sample(p),key=digest(input);
  async function run(value){
   const result=await audit({chatJson:async()=>value},input);
   check(key===digest(input),'MUTATED');
   return {pending:result.pending,reply:result.reply};
  }
  const raw=quote=>{const v=answer(p,{quote});return [v.prior,v.source,v.quote,v.status,v.reason].join('｜')};
  const good=await run(raw(p.text)),bad=await run(raw(p.falseQuote)),empty=await run('我无法判断。');
  const checks={
   kept:good.reply.includes(p.reason)&&good.reply.includes(p.text)&&good.pending===0,
   rejected:bad.pending>0&&!bad.reply.includes(p.falseQuote)&&!bad.reply.includes(p.reason),
   distinguished:good.reply!==empty.reply&&empty.pending>0,
   format:!/哈希值 ·|不展示程序字段 ·|找出可能存在的误判 ·|漏判 ·/.test(good.reply)};
  rows.push({id:p.id,key,checks,pass:Object.values(checks).every(Boolean),good,bad,empty});
 }
 return {rows,passed:rows.filter(r=>r.pass).length,total:rows.length};
}
async function execute(kind){
 const candidate=build();
 if(kind==='STORAGE_LOSS'){
  const {outcome,report}=require('./assessment.cjs');
  const batch=[{student:'synthetic',mode:'independent',submission:{hash:'test'},work:null}];
  const status=outcome(batch[0]).status,summary=report(batch);
  return {candidate,kind,status,summary,verdict:status==='lost'&&summary.independent===0?'engineering-only':'reject'};
 }
 check(kind==='RECHECK_MISMATCH','UNKNOWN');
 const pairs=library.pairs.filter(p=>p.split==='regression');
 check(pairs.length===5&&new Set(pairs.map(p=>p.id)).size===5,'SUITE_CHANGED');
 const old=require(snapshot(historical)+'/src/main/services/revision-audit.service').audit;
 const current=require('../src/main/services/revision-audit.service').audit;
 const before=await evaluate(old,pairs),after=await evaluate(current,pairs);
 // Negative control runs the real candidate but suppresses evidence at its output boundary.
 const mutant=await evaluate(async(...args)=>({...await current(...args),reply:'我无法判断。',pending:0}),pairs);
 const qualified=r=>r.total===5&&r.passed===r.total;
 const reproduced=before.rows.some((r,i)=>!r.pass&&pairs[i].origin==='manual-redacted');
 return {candidate,historical,kind,suite:digest(library),references:references(),before,after,mutant,
  verdict:reproduced&&qualified(after)&&!qualified(mutant)?'engineering-only':'reject'};
}
module.exports={execute};
