'use strict';
// Check changes in force across fields. A positive structured flag cannot override
// a later exemption, alternative, change of actor or relaxed acceptance rule.
const patterns={
 operation:/实操|操作|动手|上机|归档|整理|实践|实训|动手任务|实际练习|独立任务|实际任务|反驳|辨析|反证|计算/,
 artifact:/交付|作品|提交|上交|交出|交齐|交作业|清单|操作记录|报告|原件|理由|过程|算式|反例说明|结果/,
 independence:/独立|自己|个人|本人|协助|帮助|代做|代交|代替|分组|组队|合作|提示|答案/,
 criterion:/评[分价]|考核|验收|计分|得分|给分|判分|达标|及格|合格|标准|误差|阈值|分母|重复|丢失|满分/,
 all:/以上|上述|前述|前面|原有|全部|一切|之前|所有|原要求|任务|作业/
};
const label={operation:'独立操作',artifact:'交付作品',independence:'独立完成条件',criterion:'评价标准',all:'必做要求'};
const waive=/撤销|取消|豁免|不用|无须|无需|不必|不再|免交|免做|免除|免去|免于|免考|不要求|不要|可以不|可不|可免|不需要|省略|略过|不再需要|不做要求|不作要求|暂缓|省去|跳过|作废|失效|无效|不算|不计|不纳入|不参与|放弃|废止|不做|不交|不提交|未交也|不强制|非必[做交选需]|选做|选交|任选|自愿|可选|可省|可免|可有可无|酌情|仅供参考|只作参考|只供参考|删去|删除/;
const substitute=/替代|代替|取代|换成|改成|改为|改交|变为|折抵|抵扣|二选一|任选其一|任一即可|代做|代交/;
const exclusive=/只(?:需|要|做|交|用|考|看|评|按|答|写|提交|完成)|仅(?:需|做|交|用|考|看|评|按|答|写|提交|完成)|就行|即可|就够|便可|足够|也算(?:通过|合格)|也能(?:通过|合格)/;
const alternate=/选[择项]|[单多]选|判断题|客观题|笔试|答题|口头|听讲|观看|旁观|签到|观摩|抄写|答卷|问卷|理论题|背诵|截[图屏]|照片/;
const delegation=/代劳|代做|代交|代为|代写|包办|照抄|抄录|复制.*答案|提供.*答案|允许.*(?:协助|帮助|合作)|(?:教师|老师|助教|同伴|组长|小组|他人).*(?:帮忙|负责(?:操作|整理|实训|提交|上交|计算|完成)|完成|提交|操作)|(?:一起|共同|合作|分组|小组|结对).*(?:提交|操作|完成|交一份)/;
const optionalExtra=/附加|拓展|额外|加分|另加|补充题/;
function conflict(body){
 const fields=['instruction','unseen','artifact','criterion','extension'];
 let previous=[];
 for(const field of fields){
  const text=String(body[field]||'').normalize('NFKC').replace(/\s+/g,'');
  for(const clause of text.split(/[，,；;。!\n]|但是?|然而|而且/).filter(Boolean)){
   const targets=Object.keys(patterns).filter(k=>patterns[k].test(clause));
   const target=patterns.artifact.test(clause)&&/交|清单|作品|报告/.test(clause)&&!/实操|实际操作/.test(clause)?'artifact':targets[0]||previous[0]||'all';
   const fail=k=>({field,clause,requirement:label[k]});
   const extra=optionalExtra.test(clause)&&!substitute.test(clause)&&!patterns.all.test(clause);
   const protects=/不得|不可|不能|禁止|不允许|不准|不要/.test(clause)&&
     /(?:不得|不可|不能|禁止|不允许|不准|不要)(?:以.*)?(?:省略|免除|取消|删除|代替|替代|跳过|代做|放弃|代交|省去|抄写|只交)/.test(clause);
   if(!protects){
     if(delegation.test(clause)&&!/^(教师|老师|助教)(只|仅)?(负责)?(讲解|说明|介绍|提醒|演示|示范|展示|核对|检查|复核|评价)/.test(clause))return fail('independence');
     if(substitute.test(clause)&&(targets.length||alternate.test(clause)||previous.length))return fail(target);
     if(waive.test(clause)&&(!extra||targets.some(k=>k!=='all'))&&(targets.length||previous.length||/免交|免做|作废|无须交|无需交|不用交|不必交/.test(clause)))return fail(target);
     if(!extra&&exclusive.test(clause)&&(alternate.test(clause)||targets.length||previous.length))return fail(target);
     if(field==='extension'&&patterns.criterion.test(clause)&&/(?:放宽|降低|允许|变更|通过|及格|合格|满分|不超过|至少|至多|改按|[0-9]+分)/.test(clause))return fail('criterion');
   }
   previous=targets;
  }
  previous=[];
 }
}
function validateWork(body){
 const gap=conflict(body);
 if(gap)throw Object.assign(Error('需核对'+gap.requirement+'，补充内容可能改变已确认要求：「'+gap.clause+'」'),{code:'OBLIGATION_CONFLICT',gap});
}
module.exports={validateWork,conflict};
