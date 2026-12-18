'use strict';
const {digest,check}=require('./boundary.cjs');
const string=v=>typeof v==='string'&&v.trim().length>0;
function inputKey(rows){
 check(Array.isArray(rows)&&rows.length>=2&&rows.length<=100&&rows.every(r=>r&&string(r.id)&&string(r.name)&&string(r.hash)&&typeof r.date==='string')&&
   new Set(rows.map(r=>r.id)).size===rows.length,'BAD_INPUT');
 return digest(rows.map(({hash,name,date})=>[hash,name,date]).sort());
}
function assess(task,work){
 if(!work||!Array.isArray(work.manifest)||!Array.isArray(work.exceptions)||!Array.isArray(work.log)||
   !work.log.length||work.run!==task.id||work.input!==task.input||!work.log.every(x=>x?.run===task.id&&string(x.id)&&string(x.action)))
   return {status:'insufficient',reason:'缺同次运行的清单或记录'};
 if(task.requirements?.selfCheck&&!string(work.selfCheck))return {status:'insufficient',reason:'缺自查记录'};
 const ids=task.files.map(f=>f.id);
 if(work.log.length!==ids.length||!ids.every(id=>work.log.some(x=>x.id===id))||work.log.some(x=>!ids.includes(x.id)||!['保留原件','未保留','单独留存'].includes(x.action)))
   return {status:'insufficient',reason:'过程记录与本批输入不一致'};
 const missing=task.files.filter(f=>!work.manifest.some(m=>m?.id===f.id&&m.hash===f.hash)).map(f=>f.id);
 if(work.log.some(row=>(row.action==='未保留')!==missing.includes(row.id)))return {status:'insufficient',reason:'操作记录和原件清单冲突'};
 const duplicates=work.manifest.length-new Set(work.manifest.map(m=>m?.id)).size;
 const extra=work.manifest.some(m=>!ids.includes(m?.id));
 const required=task.files.flatMap(f=>[
   ...(!f.date.trim()?[[f.id,'date']]:[]),
   ...(task.files.some(v=>v.id!==f.id&&v.name===f.name)?[[f.id,'name']]:[])
 ]);
 const uncovered=required.filter(([id,type])=>!work.exceptions.some(x=>x?.id===id&&x.type===type&&string(x.reason)));
 const spurious=work.exceptions.some(x=>!required.some(([id,type])=>x?.id===id&&x.type===type));
 const valid=!missing.length&&!duplicates&&!extra&&!uncovered.length&&!spurious&&work.exceptions.length===required.length;
 return {status:valid?'review':'failed',missing,duplicates,extra,uncovered,spurious};
}
function outcome(t){
 const s=t.submission;
 if(!s)return {status:'unobserved'};
 if(!t.work||s.hash!==digest(t.work))return {status:'lost'};
 const result=assess(t,t.work);
 const assisted=t.hints.length>0||t.observed==='assisted';
 if(t.appeal)return {status:'disputed',result};
 if(result.status==='insufficient'||!t.observed)return {status:'insufficient',result};
 if(assisted)return {status:'assisted',result};
 if(t.mode==='practice')return {status:'practice',result};
 if(result.status==='failed')return {status:'failed',result};
 if(!t.review)return {status:'review',result};
 return {status:t.review.pass?'passed':'failed',result};
}
function report(tasks){
 const sorted=tasks.filter(x=>x.mode!=='practice');
 const latest=new Map(sorted.map(t=>[t.student,t]));
 const counts={};
 for(const t of latest.values()){
   const {status}=outcome(t);counts[status]=(counts[status]||0)+1;
 }
 const assigned=latest.size,passed=counts.passed||0,independent=passed+(counts.failed||0);
 const summary={assigned,submitted:[...latest.values()].filter(t=>t.submission).length,counts,independent,passed,
   perIndependent:independent?passed/independent:null,perAssigned:assigned?passed/assigned:null};
 const losses=[...latest.values()].filter(t=>outcome(t).status==='failed'&&outcome(t).result.missing.length>0).length;
 return {...summary,observedLosses:losses,suggestion:losses?'独立尝试中发现原件缺失，建议练习保留异常来稿后换批复测。':'暂无独立证据支持增加原件保留训练。'};
}
module.exports={assess,inputKey,outcome,report};
