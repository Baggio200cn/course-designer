'use strict';
const policy=require('../../../shared/teacher-turn-policy');
const dimensions={task:'希望学员独立交付什么？',audience:'谁要完成这项任务？',criteria:'怎样判断交付合格？',capacity:'需要独立完成什么操作？',motivation:'实际遇到了什么困难？',entry:'学习者已经会做什么？',resources:'有哪些资源限制？',source:'依据哪份资料？'};
function decide(text,facts={},override){
 const raw=String(text).replace(/[「“‘"《][^」”’"》]*[」”’"》]/g,'').trim();
 const status=Object.keys(dimensions).map(key=>[key,facts[key]?.status||'undecided']);
 const gap=status.find(([,s])=>s==='disputed')||status.find(([,s])=>!['confirmed','irrelevant'].includes(s));
 const answer=(action,reason)=>({action,reason,status,write:false});
 if(/暂停|先停|停下|暂缓|撤[消销](?:本次|当前)?(?:提案|操作|方案|写入|任务|$)|先别写|等我|不要写|先别改|先不写|先不改|暂不|取消/.test(raw))
   return answer('pause','保留当前版本，停止此前待执行方案。');
 const direct=/直接.{0,4}(?:起草|代拟|生成|写)/.test(raw);
 const edit=/(起草|代拟|生成|调整|改成|修改|改为|重写|更新)/.test(raw);
 const mixed=/(解释|分析|核查|说明).*(?:然后|再请|之后|再帮|再修改)/.test(raw)&&edit;
 if(/比较|对比|区别|利弊|之前|上次|记得|只问/.test(raw))return answer('answer','先回答当前问题。');
 if(override==='answer'||/直接回答|只回答/.test(raw))return answer('answer','本轮直接回答。');
 if(mixed&&!/不改|不要|禁止|不得/.test(raw))return answer('answerThenDiscuss','先答疑，再单独确认变更范围。');
 if(policy.discussionOnly({instruction:raw})||/什么是|如何|为何|为什么|讲讲|解释|[?？]/.test(raw))
   return answer('answer','仅答疑，保留当前稿。');
 if(override==='guide'||/带我梳理|引导我/.test(raw))return answer('guide',gap?dimensions[gap[0]]:'想先核对哪项证据？');
 if(!raw||policy.shortApproval(raw))return answer('clarify','请指明要处理的方案与范围。');
 if(gap?.[1]==='disputed')return answer('clarify',dimensions[gap[0]]);
 if(direct||override==='draft'||(edit&&!gap))return answer('outline',gap?'先列带假设的提案，缺项待确认。':'核对变更范围和保留项。');
 return gap?answer('guide',dimensions[gap[0]]):answer('clarify','请说明想核对或调整的部分。');
}
module.exports={decide,dimensions};
