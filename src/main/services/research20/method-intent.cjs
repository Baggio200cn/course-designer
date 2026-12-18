'use strict';
// Keep the predicate attached to its own object. A topic is never a vote.
const aliases={
 critique:['互评','作品讲评','相互评价','同伴评价'],
 inquiry:['先试','诊断','先尝试','先做后讲'],
 demonstration:['示范','先演示']
};
const tokens=new RegExp(Object.values(aliases).flat().join('|'),'g');
const boundary=/但是?|不过|然而|转而|而(?=改|用|采|选)|(?=而非|改用|换成|改为|而是)/;
const tentative=/不能不用|不得不|不避开|不排除|不反对|不拒绝|不否决|不是不|不能不|不一定|未定|没定|考虑|可能|或许|也许|如果|假如|要是|或者|二选一|待定|不确定|不希望放弃|不要避免/;
const mention=/举例|例子|提到|提及|资料里|曾经|听说|说过|介绍过|仅供参考|讨论过|了解过|上轮|上一版|例如/;
const veto=/避开|避免|不希望|不想|不准|不选|不考虑|不采|不使用|不允许|去掉|反对|否决|否定|排除|禁止|拒绝|放弃|别用|别选|别采|不用|不可|不要|不得|不能|不许|无需|不再|取消|而非|不是|舍弃|跳过|不做/;
const select=/(?:采用|选用|选定|选择|改用|换成|改为|改成|而是|使用|保留|优先|坚持|必须|安排|希望|起草|代拟|生成|实施|启用|用|选)(?:一个|一份|以|以先|以做|先|做|为|的|让学生|学生|教师|老师|由教师|课堂|同伴|小组|一轮|进行|安排|先做|先进行){0,4}$/;
const undo=/重新允许|解除|撤销|撤回|取消.*(?:否决|禁令|限制)/;
const local=/这次|这轮|本次|本轮|此次|这回|当前这版|暂时|先别/;
const course=/本课程|整门课|全课|以后|始终|长期|永久|今后|全程/;
function classify(left,right,prior){
 const context=left+right;
 if(undo.test(context))return 'withdrawn';
 if(tentative.test(context)||/或/.test(context))return 'unclear';
 if(mention.test(context))return 'mention';
 if(/不要删|不得删|不许删/.test(context))return 'select';
 if(veto.test(context))return 'exclude';
 if(select.test(left)||/^(?:优先|必须保留|必须采用|作为首选|为主)/.test(right))return 'select';
 if(prior&&/^(?:和|与|及|、|以及|也)$/.test(left))return prior;
 return 'unclear';
}
function subjectOf(token){
 return Object.keys(aliases).find(k=>aliases[k].includes(token));
}
// Resolve the operands before splitting on contrast or change verbs.
function relationOf(clause,imperative){
 const matches=[...clause.matchAll(tokens)];
 if(!matches.length||mention.test(clause))return;
 const [first,second]=matches;
 const subject=subjectOf(first[0]);
 const left=clause.slice(0,first.index);
 const tail=clause.slice(first.index+first[0].length);
 const uncertain=[{subject,action:'unclear',durable:false,text:clause}];
 if(second){
   const link=clause.slice(first.index+first[0].length,second.index);
   if(/而改用|但改用|而是/.test(link)||!/改成|改为|替换为|替换成|换成|换为|改用/.test(link))return;
   // A negated change does not imply selecting either endpoint.
   if(matches.length!==2||tentative.test(clause)||veto.test(left)||/不|别|勿|禁止/.test(left)||
      !/^(?:不用了?|不再使用|先放一放|取消)?(?:改成|改为|替换为|替换成|换成|换为|改用)(?:先|用)?$/.test(link)||
      !/^(?:法|方案|模式|教学法)?$/.test(clause.slice(second.index+second[0].length)))return uncertain;
   const target=subjectOf(second[0]);
   if(subject===target)return uncertain;
   const common={relation:'replacement',text:clause,durable:course.test(clause)&&!local.test(clause)};
   return [{...common,subject,action:'exclude'},{...common,subject:target,action:'select'}];
 }
 if(!imperative||tentative.test(clause)||veto.test(left))return;
 const prefix=left.replace(/^(?:请)?(?:直接)?(?:起草|代拟|生成)?(?:方案|蓝图)?/,'');
 if(/^(?:请)?(?:先|首先)(?:由)?(?:教师|老师)?(?:做|进行)?$/.test(prefix)&&
    /^(?:(?:再|然后|之后)(?:让)?(?:学员|学生)?(?:独立)?(?:练习|实操|操作|复做))?$/.test(tail)){
   return [{subject,action:'select',relation:'sequence',text:clause,durable:false}];
 }
}
function interpret(raw){
 const rules=[];
 let once=local.test(raw)&&!course.test(raw);
 const imperative=/(?:起草|代拟|生成)/.test(raw);
 for(const clause of raw.split(/[，,。；;！\n]/).filter(Boolean)){
   const relation=relationOf(clause,imperative);
   if(relation){rules.push(...relation);continue;}
   for(const part of clause.split(boundary).filter(Boolean)){
   if(local.test(part))once=true;
   if(course.test(part))once=false;
   const matches=[...part.matchAll(tokens)];
   let prior;
   for(const [i,m] of matches.entries()){
     const previous=matches[i-1];
     const left=part.slice(previous?previous.index+previous[0].length:0,m.index);
     const right=matches[i+1]?'':part.slice(m.index+m[0].length);
     const subject=subjectOf(m[0]);
     const action=classify(left,right,prior);
     const durable=!once&&(action==='withdrawn'||action==='exclude'||(action==='select'&&
       (course.test(part)||/必须|保留|坚持|务必|要求/.test(part))));
     rules.push({subject,action,durable,text:part});
     prior=action;
   }
   }
 }
 const required=rules.filter(r=>r.action==='select').map(r=>r.subject);
 const ambiguous=rules.some(r=>r.action==='unclear')||new Set(required).size>1||
   rules.some(r=>r.action==='exclude'&&required.includes(r.subject));
 return {rules,ambiguous};
}
function fits(method,rules){
 return rules.every(r=>r.action!=='unclear'&&(r.action!=='select'||method===r.subject)&&
   (r.action!=='exclude'||method!==r.subject));
}
module.exports={interpret,fits,aliases};
