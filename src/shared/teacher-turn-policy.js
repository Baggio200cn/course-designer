'use strict';
const segment=require('./teacher-edit-segment');
const fields=require('./teacher-edit-fields');
// A question can create a discussion record but never grants a draft, adoption or publication.
function generalRead(instruction){
  const raw=String(instruction||'').split('\n已确认的理解：')[0].replace(/[「“‘"][^」”’"\n]{1,300}[」”’"]/g,'引文').replace(/\s+/g,'');
  // A request for an opinion or a deferral carries no edit permission. Quoted text
  // and an explicit "do not defer" are content, not instructions to pause.
  const clauses=raw.split(/[，。！？；,;!?]/).filter(Boolean);
  const action='(?:修改|改稿|改写|重写|起草|生成|更新|调整|落笔|动笔|动手|写入|编辑|动原文|改动)';
  const delay='(?:暂缓|延后|暂停|放下|缓一缓|缓缓|搁置|推迟|先停|稍后|回头|等会儿|等下|暂且不|先不急(?:着)?|先别急(?:着)?)';
  const pause=new RegExp(delay+'.{0,6}'+action+'|'+action+'.{0,3}'+delay);
  const opinion=/(?:先|只|仅|暂且)(?:请你|帮我|给点|给出|给个|给|说说|谈谈|听听)?(?:评一评|评评|点评|意见|建议|看法|分析|评价一下)|想听.{0,8}(?:意见|看法|建议)|先看看.{0,10}(?:合适|如何|对不对)/;
  const actionable=new RegExp('(?:只|直接|马上|立即|请|现在|务必)'+action);
  if(clauses.some(c=>pause.test(c.replace(new RegExp('(?:不要|不必|无需|不再|不用|别)'+delay,'g'),''))))return true;
  if(clauses.some(c=>opinion.test(c))&&!clauses.some(c=>actionable.test(c)))return true;
  return /只做复核|只审不改|仅查|只问不改|仅(?:需)?(?:复核|查阅|查看|评审|审阅|点评)|只(?:帮我)?(?:复核|评审|点评|看看)|请勿(?:动笔|改稿|改写|修改正文)|不改稿|先不改(?:[。，！]|$)|只(?:做|进行|需要|需)?(?:读|审|核|检查|提问|讨论|咨询|看|回答|说|校对|分析|验算)|仅(?:做|进行|需|需要)?(?:审|核|检查|讨论|校对|回答|验算)|(?:不要|别|不得|禁止|先不|暂不|无需|不)(?:再|直接|擅自)?(?:修改|改动|更新|写入|动|改写|重写|改)(?:正文|稿件|原文|原稿|课稿|任何内容|[。！!，,；\s]|$)|只问不改|先核后改|(?:禁止|不要|不得|先不|无需)(?:直接|重新)?(?:改稿|起草|生成)(?:正文|草稿|新稿|课稿|[。！!，,；]|$)/.test(raw);
}
// Parse what may change separately from when a change is allowed. Only a
// positively identified editing target may override a *disjoint* hold.
// The result is an upper bound on a proposal; it never authorizes saving.
const editVerb=/(?:修改|修订|改写|改稿|重写|编辑|起草|生成|更新|调整|润色|优化|补写|补充|补全|补齐|补上|补足|增加|写入|新增|加入|完善|改进|统一|改动|换成|替换|精简|缩短|改|动笔|动手|(?<=[别不勿只仅准许用禁要需再])动(?!画|作|物|态))/;
const withhold=/(?:不必|无须|不用|不要|(?<!特|分|个|区|另|鉴|识)别|勿|禁止|不得|不许|不准|先不|暂不|暂时不|无需|不再|不)(?:再|直接|擅自|着急|急着|继续|进行|去)?$/;
const postponement=/(?:待|等(?:到)?|在).{0,14}(?:点头|批准|许可|确认|同意|审核|授权|回复|决定|说可以|通知)(?:后|之后|之前|再|才|时|[，。；,]|$)|(?:确认|批准|获批|获准|同意|授权|点头|回复)(?:之后|后|前|之前)(?:再|才|方|不要|不能)/;
const noChanges=/(?:不变|不动|保持原样|照旧|原封不动|保留(?:原样|现状)?|维持原状|不作改动|保持不变)/;
function requestedParts(clause) {
  // Citing another paragraph as evidence never authorizes changing it.
  const editingText=clause.replace(/(?:依据|参照|引用|参考|关联|对照|摘自|取自|源于|来自|根据|按照|按)(?:原始)?(?:资料|课本|教材|课文|素材|备课稿|原文)?(?:的)?第[０-９0-9一二三四五六七八九十两]+(?:自然)?段(?:[、和及与](?:第)?[０-９0-9一二三四五六七八九十两]+段)*(?:中的内容|的内容|内容)?/g,'依据');
  const parts=fields.parts(editingText);
  const positions=segment.targets(editingText);
  if(/第[０-９0-9一二三四五六七八九十两]+(?:[、到至和与及~-]第?[０-９0-9一二三四五六七八九十两]+)+(?:自然)?段/.test(editingText))
    positions.push('paragraph:0');
  if(!positions.length)return parts;
  // A generic container is not authority to replace that entire container.
  return [...positions,...parts.filter(k=>!['body','lecture','narration'].includes(k))];
}
// An interrogative or a request to analyse is not evidence of a mutation.
// Allow a separate, explicit edit after a review, still subject to adoption.
const enquiry=/(?:请问|能否|可否|是否|要不要|是不是|有没有必要|值不值得|哪些|哪儿|为什么|为何|如何|有无|你觉得|你认为|我想知道|只想知道|值得(?:修改|调整)|有何|有什么|怎么|对吗|合适吗|吗$)/;
const readTask=/(?:核对|核查|审核|查验|核实|审查|检查|评审|审阅|复核|复查|复算|验算|核算|检验|对照|评估|点评|解释|分析|讨论|谈谈|说说|讲讲|评价一下|给出理由|提供建议|提出建议|看看|比对|评价)/;
// A verb inside the subject of a requested lesson describes the learners'
// task. Limit this exception to one complete noun phrase. An additional
// instruction or a question still has its own independent read-only guard.
const lessonRequest=/^(?:请你?|麻烦你?)?(?:帮我|替我)?(?:(?:为|给|面向)[^，。！？；,;!?]{1,32}?)?(?:准备|备|设计|规划|编排|安排)[一二三四五六七八九十两\d]+[节堂份次门]/u;
function topicOfLesson(c,index){
  const start=lessonRequest.exec(c);
  if(!start||index<start[0].length)return false;
  const topic=c.slice(start[0].length);
  if(/(?:先|只需|仅需|再请|然后|接着|暂缓|等我|不要|请你|请帮|之前|之后|建议|是否|待确认)/.test(topic))return false;
  return /^.+的(?:[\u4e00-\u9fff]{0,8}课(?:程)?|教案|备课稿|教学设计|课件|教学方案)$/.test(topic);
}
function requestsAssessment(clauses){
  return clauses.some(c=>{
    const task=readTask.exec(c);
    if(!task)return false;
    if(topicOfLesson(c,task.index))return false;
    const after=c.slice(task.index+task[0].length);
    // A stage name followed by an allocation is a planning instruction.
    if(/^(?:环节|活动)?(?:预?留|用|安排|分配|占|为|设为|增加|减少)\d+(?:分钟|分|学时|课时)/.test(after))return false;
    const lead=c.slice(0,task.index);
    return !!after||!lead||/(?:请|请你|帮我|代我|需要|麻烦|重新|直接|先|仅|一下|逐一|逐项|进行|仔细|完整)$/.test(lead);
  });
}
// A single directive may juxtapose a positive and a negative verb without
// punctuation. Split at a change of polarity, not at the first field name.
// The object of a replacement and the source of an analogy are read-only.
function directives(raw){
  const boundaries=/[，。！？；,;!?\n]|(?:但(?:是)?|并且?|同时|而)(?=不|别|只|仅|请|保留|暂)/;
  const polarity=/(?:只|仅)(?=修改|调整|润色|改|动|替换|更新|补)|(?:先|暂时|暂)?(?:不要|不用|勿|别|不)(?=改|修改|调整|润色|动|替换|更新)|保留|保持原样/g;
  return raw.split(boundaries).filter(Boolean).flatMap(c=>{
    const parts=[];
    let from=0;
    for(const cut of c.matchAll(polarity)){
      const previous=c.slice(from,cut.index);
      if(!previous||!(editVerb.test(previous)||noChanges.test(previous)))continue;
      if(!requestedParts(previous).length&&!fields.destinations(previous).length)continue;
      parts.push(previous);
      from=cut.index;
    }
    parts.push(c.slice(from));return parts;
  });
}
function editingTarget(text){
  // Normalize both page notations before resolving a citation. Never infer
  // permission from the number mentioned inside the replacement sentence.
  const normalized=text.replace(/(?<![a-z0-9])p([0-9０-９]+)(?![a-z0-9])/gi,'第$1页');
  let target=normalized;
  const action=editVerb.exec(normalized);
  if(!action)return target;
  const lead=normalized.slice(0,action.index);
  const ref=/(?:依据|根据|按照|按|参考|参照|借鉴|引用|摘自|取自|来源|沿用|来自|对照)(?:原始)?(?:资料|课本|教材|课文|素材|备课稿|原文|附件|文档)?(?:的)?第[零一二三四五六七八九十两0-9０-９]+(?:个)?(?:分镜|镜头|镜|项作业|道题|题|页|自然段|段)/.exec(lead);
  if(ref){
    const trailing=lead.slice(ref.index+ref[0].length).match(/[把将].+$/)?.[0]||'';
    target=lead.slice(0,ref.index)+trailing+normalized.slice(action.index);
  }
  const change=/(?:改写|修改|替换|更换|调整|更新|换|写|改)(?:成|为|作)/.exec(target);
  if(change){
    const previous=target.slice(0,change.index);
    if(requestedParts(previous).length||fields.destinations(previous).length)target=previous+change[0];
  }
  return target;
}
function lessonScope(text){
  const editable=new Set(),held=new Set(),rest=[];
  for(const clause of text.split(/[，,。；;\n]/)){
    const ids=Array.from(clause.matchAll(/第([一二三四五六七八九十两0-9０-９]+)节/g),m=>segment.number(m[1]));
    const verb=editVerb.exec(clause);
    const protectedLesson=ids.length===1&&(/只供参考|仅作参考/.test(clause)&&!verb||
      verb&&withhold.test(clause.slice(0,verb.index))&&/^第.+节$/.test(clause.slice(verb.index+verb[0].length))||
      /^第.+节(?:保持原样|不变|不动|不改)$/.test(clause));
    if(protectedLesson)held.add(ids[0]);
    else{
      rest.push(clause);
      if(verb&&!withhold.test(clause.slice(0,verb.index))&&!noChanges.test(clause))for(const id of ids)editable.add(id);
    }
  }
  return {editable:[...editable],held:[...held],rest:rest.join('，')};
}
function matchesLesson(text,lesson){
  const {editable,held}=lessonScope(String(text||'').split('\n已确认的理解：')[0].replace(/[「“‘"][^」”’"\n]*[」”’"]/g,'引文').replace(/\s+/g,''));
  if(!held.length&&!editable.length)return true;
  return !!Number(lesson)&&!held.includes(Number(lesson))&&(!editable.length||editable.every(n=>n===Number(lesson)));
}
function resolveEdit(instruction){
  let raw=String(instruction||'').split('\n已确认的理解：')[0].replace(/[「“‘"][^」”’"\n]{1,500}[」”’"]/g,'引文').replace(/\s+/g,'');
  const edited=new Set(),kept=new Set(),units=[],except=[];
  const closed={readOnly:true,allowed:[],protected:[]};
  const scope=lessonScope(raw);
  if(scope.held.length){
    if(scope.editable.length!==1||scope.held.includes(scope.editable[0]))return closed;
    raw=scope.rest;
  }
  const gateText=raw.replace(/(?:不必|无需|不用|不要|别)(?:再)?等待?/g,'');
  if(postponement.test(gateText)&&editVerb.test(raw))return closed;
  if(/(?:还没|并没|没有|未曾|尚未|暂未|未)(?:有)?(?:明确)?(?:同意|批准|授权|允许|确认)(?:你|您|助手)?(?:进行|开始|动笔|直接)?(?:修|改|更|调整|起草|生成|编辑|重写|润色|写入)/.test(gateText))return closed;
  const clauses=directives(raw);
  let intentional=false,globalStop=false,localStop=false,exclusive=false;
  for(const clause of clauses){
    const action=editVerb.exec(clause);
    const target=editingTarget(clause);
    const parts=requestedParts(target);
    // A request to add both workings and an answer can be satisfied in a
    // prose field. This never grants edit rights over a quiz answer alone.
    if(parts.includes('answers')&&/(?:计算过程|推导过程|解题过程|演算过程|算式)/.test(target)&&/(?:补|增加|添加|加入|写入)/.test(target))
      parts.push('body');
    const before=action?clause.slice(0,action.index):'';
    const negative=action&&withhold.test(before);
    if(action&&!negative&&(enquiry.test(before)||/^(?:建议|意见|理由|的必要性|方案是否|思路)/.test(clause.slice(action.index+action[0].length))))return closed;
    const hold=negative||noChanges.test(clause);
    const targets=fields.destinations(target).map(u=>({...u,fields:parts}));
    if(hold){
      if(negative)localStop=true;
      if(!parts.length&&!targets.length&&negative&&!/其他|其余|别的/.test(clause))globalStop=true;
      if(targets.length)except.push(...targets);
      else if(!/其余内容|其他内容|其他部分/.test(clause))for(const name of parts)kept.add(name);
    }else if(action){
      if(/(?:要不要|是否|需不需要|应不应该|能否|可否|考虑一下|有没有必要|提议|讨论一下|如果|假如|打算|考虑|建议如何|如何|怎样|怎么)/.test(before)||
         /(?:吗|么|好吗|合适不合适|怎么样|怎么样呢|可行不|是否合适)$/.test(clause))return closed;
      intentional=true;
      units.push(...targets);
      if(/(?:只|仅|单独|限于|专门)/.test(before))exclusive=true;
      for(const name of parts)edited.add(name);
    }
  }
  if(globalStop||[...edited].some(k=>kept.has(k)))return closed;
  const position=[...edited].some(segment.positional);
  if(position&&kept.has('body'))return closed;
  if(!position&&[...kept].some(segment.positional)&&[...edited].some(k=>!['title','subtitle'].includes(k)))return closed;
  const named=edited.size>0&&![...edited].some(k=>k==='body');
  const mixedBody=edited.has('body')&&edited.has('answers')&&edited.size===2;
  const narrow=position||intentional&&(named||mixedBody)&&([...edited].every(fields.headings)||exclusive||kept.size>0||units.length>0||mixedBody);
  const independent=narrow&&(kept.size||except.length)&&[...kept].every(k=>!edited.has(k));
  const general=independent?clauses.filter(c=>!(requestedParts(c).some(k=>kept.has(k))||except.length&&fields.destinations(c).length&&(noChanges.test(c)||withhold.test(c.split(editVerb)[0])))).join('，'):raw;
  if(generalRead(general))return closed;
  // A preservation clause is a constraint on an explicitly requested action,
  // including a draft button. It is never itself an approval or a general veto.
  if(!intentional&&(localStop||requestsAssessment(clauses)||enquiry.test(raw)||/[?？]/.test(raw)))return closed;
  return {readOnly:false,allowed:narrow?[...edited]:null,protected:[...kept],
    ...(units.length?{units}:{}),...(except.length?{except}:{})};
}
const explicitRead=instruction=>resolveEdit(instruction).readOnly;
const fieldAllowed=fields.allowed;
const shortApproval=t=>/^(可以|确认|同意|好[的啊]?|行|没问题|就这样|按(?:此|这个|以上|原)方案(?:执行|做)|理解正确(?:，更新草稿)?)[！。!.\s]*$/.test(String(t).trim());


function discussionOnly(p){
  return p?.mode==='question'||p?.readOnly===true||explicitRead(p?.instruction??p?.message);
}
// Strip only unsupported action claims. Never treat an upstream status or a suggested change as a receipt.
function problem(text){
  const plain=String(text??'').replace(/[\s*_`]/g,'');
  if(/internal\.path|inClass[.›/]|(?:teacherActions|studentActions|sourceVersion|artifactId|lessonNumber|notebookId)(?:\b|[:.])|(?:\/opt\/yuke|[a-z]:[\\/]Users[\\/])/i.test(plain))return 'field_leak';
  const action=plain.replace(/(?:根据|查看|检查|核对|来自|对照|依据|引用)(?:您|老师)?已(?:保存|确认|生成|修改)的(?:原稿|课稿|教案|正文|内容|讲稿|版本|报告)/g,'');
  if(/(?:已(?:经)?(?:按(?:照)?(?:您的|你的)?(?:要求|建议|指示)|为您|帮您|替您|为你|帮你|在右(?:栏|侧))?(?:完成(?:了)?(?:修改|调整|更新|写入|保存)|改好|改完|保存|修改|写入|生成|导出|补齐|更新(?:到|至|了|完|草稿|正文|右侧|右栏|本节|[。，！]|$)|重新生成)|(?:我|助手)(?:刚才|刚刚)?(?:将|把).{0,22}(?:保存到|更新到|写入了)|(?:写入|保存|更新|修改|生成)(?:完成|成功)(?:[。，！]|$))/.test(action))return 'unfulfilled';
  return null;
}
module.exports={matchesLesson,segment,resolveEdit,fieldAllowed,explicitRead,shortApproval,discussionOnly,problem};
