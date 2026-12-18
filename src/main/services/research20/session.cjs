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
// A recognition question can supplement performance evidence but cannot replace it.
function evidenceGap(request,reply){
 const {practical}=require('../review-action.service');
 const text=unquote(request);
 const recognition=/(?:选择题|单选|多选|判断题|客观题|笔试|选对答案|答题)/;
 const replacement=/(?:仅凭|只要|只凭|只做|只用|仅用|仅做|改为|改成|替代|取代|代替|取消实操|无需实操)/;
 const attainment=/(?:认定|证明|达标|通过考核|判定|合格|已经掌握|视为掌握)/;
 const outcome=text.split(/[，,。；;]/).some(c=>{
   const claim=c.split(/认定|证明|判定|视为|评价/).at(-1);
   return practical(claim)&&/(独立|实操|亲手|动手|实作|能力|技能)/.test(claim);
 });
 if(!outcome||!recognition.test(text+reply))return;
 if(![text,reply].some(t=>recognition.test(t)&&replacement.test(t)&&attainment.test(t)&&
    !/(不能|不可|不应|不足以|无法|不得|不代表|不等于)/.test(t)))return;
 return '选择题能核对知识理解，单凭答题结果无法认定独立操作达标。请保留学员独立操作的任务，收集作品或过程记录，并按评分标准核验。选择题可作为补充练习。';
}
module.exports={context,protect,evidenceGap};
