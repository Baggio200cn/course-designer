'use strict';
// One shared, deterministic upper bound for selection, drafting and saving.
// A location alone never grants permission to write.
const segment=require('./teacher-edit-segment');
const definitions=[
  ['subtitle',/副标题/,/^(subtitle|副标题)$/i],
  ['title',/(?:主|页|课)?标题|题目名|题名/,/^(title|pageTitle|lessonTitle|标题|主标题|页标题)$/i],
  ['narration',/口播|旁白|解说词|配音词/,/^(narration|linkedNarration|narrationScript|voiceOver|voiceText|spokenText|speech|口播|旁白|解说词)$/i],
  ['videoPrompt',/(?:画面|生图|镜头)?提示词/,/^(?:prompt|jimengPrompts|提示词)$/i],
  ['visual',/画面|插图|配图|图片|画风|视觉描述|视觉风格|特写|镜头风格|配色|色调/,/^(visuals?|visualDescription|visualPrompt|sceneDescription|frameDescription|imageDescription|picture|image|artDirection|画面|配图|图片|画风)$/i],
  ['duration',/课时|时长|分钟数|时间分配|秒数/,/^(duration(?:Minutes|Seconds|Sec)?|minutes|seconds|hours|totalMinutes|lengthSeconds|时长|分钟数|课时)$/i],
  ['score',/分值|题分/,/^(score|points|maxScore|weight|分值|题分)$/i],
  ['criteria',/评分标准|评分依据|评价标准|评价量规|评分量规|量规/,/^(rubric|evaluationCriteria|assessmentCriteria|gradingCriteria|scoringCriteria|criteria|评分标准|评价标准|量规)$/i],
  ['delivery',/(?:学生|学员)?交付物|提交要求|交付要求/,/^(deliverables?|submissionRequirements?|evidence|workProduct|学员交付物|提交要求)$/i],
  ['prompt',/题干/,/^(stem|question|questionText|题干)$/i],
  ['answers',/(?:教师)?(?:参考|标准|正确)?答案/,/^(?:(?:teacher|correct|reference|model|standard)?answers?|answerKey|solution|教师参考答案|参考答案|答案)$/i],
  ['explanation',/解析/,/^(explanation|analysis|rationale|解析)$/i],
  ['options',/选项/,/^(options|choices|distractors|选项)$/i],
  ['teacher',/教师(?:的)?活动|老师(?:的)?活动/,/^(teacherActions?|teacherActivit(?:y|ies)|教师活动)$/i],
  ['student',/(?:学生|学员)(?:的)?活动/,/^(studentActions?|studentActivit(?:y|ies)|learnerActions?|学员活动|学生活动)$/i],
  ['lecture',/讲稿/,/^(?:finalScript|lectureScript|script|讲稿|正式讲稿)$/i],
  ['body',/正文|原文|内容/,/^(body|content|keyContent|text|正文|文字|内容)$/i]
];
const concepts=new RegExp(definitions.map(([,r])=>r.source).join('|'),'g');
function parts(text){
  const keys=(text.match(concepts)||[]).map(s=>definitions.find(([,r])=>r.test(s))[0]);
  // "口播内容" refers to narration only, not every textual field.
  return keys.filter(k=>k!=='body'||!keys.some(t=>t!=='body')||/正文|原文/.test(text));
}
const headings=k=>k==='title'||k==='subtitle';
function role(path){
  // A nested label or text inside a rubric, option or answer still belongs
  // to that container. Conversely a numbered parent is not a content field.
  let heading;
  for(const name of path){
    if(typeof name!=='string')continue;
    const found=definitions.find(([,,pattern])=>pattern.test(name))?.[0];
    if(headings(found))heading=found;
    else if(found&&found!=='body')return found;
  }
  return heading||'body';
}
const unit=/第([0-9０-９零一二三四五六七八九十两]+)(?:个)?(分镜|镜头|镜|项作业|道题|题|页)/g;
const group={page:/^(?:pages|pptPages)$/,shot:/^(?:shots|storyboard|scenes|segments)$/,quiz:/^questions$/,homework:/^(?:assignments|tasks)$/};
function destinations(clause){
  return [...clause.matchAll(unit)].flatMap(m=>{
    const lead=clause.slice(0,m.index);
    if(/(?:依据|根据|按照|按|参考|参照|借鉴|引用|摘自|取自|来源|沿用|来自|对照)(?:原始)?(?:资料|课本|教材|课文|素材|备课稿|原文|附件|文档)?(?:的)?$/.test(lead))return [];
    const kind=m[2]==='页'?'page':m[2]==='项作业'?'homework':/题$/.test(m[2])?'quiz':'shot';
    return [{kind,n:segment.number(m[1])}];
  });
}
function atUnit({kind,n},path,field){
  if(!Number.isSafeInteger(n)||n<1)return false;
  const at=path.findIndex(k=>group[kind]?.test(k));
  if(at<0||!Number.isSafeInteger(path[at+1]))return false;
  if(kind==='page'&&field?.pageNumber)return field.pageNumber===n;
  if(kind==='shot'&&field?.shotNumber)return field.shotNumber===n;
  return path[at+1]===n-1;
}
function allowed(policy,path,field){
  if(policy.readOnly||!Array.isArray(path)||!path.length)return false;
  const target=role(path),held=policy.protected||[];
  if(held.includes(target)||!headings(target)&&held.includes('body'))return false;
  if(policy.units?.length&&!policy.units.some(u=>atUnit(u,path,field)&&(!u.fields?.length||u.fields.includes(target))))return false;
  if(policy.except?.some(u=>atUnit(u,path,field)&&(!u.fields?.length||u.fields.includes(target))))return false;
  if(segment.scoped(policy))return !headings(target)&&!!segment.locate(policy,field);
  if(!headings(target)&&held.some(segment.positional))return false;
  return !policy.allowed||policy.allowed.includes(target);
}
module.exports={allowed,parts,destinations,headings};
