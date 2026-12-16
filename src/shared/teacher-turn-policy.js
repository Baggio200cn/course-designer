'use strict';
// A question can create a discussion record but never grants a draft, adoption or publication.
function explicitRead(instruction){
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
module.exports={explicitRead,shortApproval,discussionOnly,problem};
