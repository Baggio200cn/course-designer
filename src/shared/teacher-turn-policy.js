'use strict';
// A question can create a discussion record but never grants a draft, adoption or publication.
function explicitRead(instruction){
  const raw=String(instruction||'').split('\n已确认的理解：')[0].replace(/\s+/g,'');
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
