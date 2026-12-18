'use strict';
const {decide}=require('./decision.cjs');
const {parse,describe,unquote}=require('./commitments.cjs');
// Rebuild from server-scoped teacher turns, never from the browser's free-form history.
function context(rows,request){
 const state={decisions:Object.create(null)};
 let seq=0;
 for(const row of rows){
  seq++;
  const raw=String(row.teacher||'').split('\n已确认的理解：')[0].slice(0,5000);
  if(!raw||row.decision==='pause')continue;
  if(!/(否决|排除|禁止|不得|不许|必须|务必|始终|坚持|撤回|更正|本课|整节课|全课|总课时|总时长|面向|受众|对象)/.test(raw))continue;
  for(const event of parse(raw,state).events)state.decisions[event.key]={...event,seq};
 }
 const raw=unquote(request);
 const choice=decide(request);
 // Excluding a method or cancelling an activity is not a general stop request.
 const pause=/^(?:请|本轮|现在|先|我们|这次|暂时|一下|[，,\s])*(?:暂停|停下|暂缓|先别改|先别写|先不写|先不改|撤销(?:当前|上次|本次)?(?:提案|写入|修改)|取消(?:当前|上次|本次)?(?:提案|写入|修改))/.test(raw)
  ||/(?:先别改|先别写|暂停写入|暂缓修改|等我确认后再改)/.test(raw);
 const action=pause?'pause':choice.action==='pause'?'clarify':choice.action;
 const records=describe(state);
 return {action,records:records.slice(-24).map(d=>({at:d.seq,decision:d.text.slice(0,180),status:d.status})),
  omitted:Math.max(0,records.length-24),write:false};
}
function protect(turn,data){
 if(['pause','answer','answerThenDiscuss'].includes(turn.action)&&['edit','approve'].includes(data.kind))
  return {kind:'clarify',reply:turn.action==='pause'?'已取消待确认的方案。本轮没有修改正文，可以继续提问。':'本轮仅答疑，未修改正文。请说明需要核对的依据。'};
 return data;
}
module.exports={context,protect};
