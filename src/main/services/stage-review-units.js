'use strict';

// Only these teaching fields are editable. Public field keys are looked up in this
// server-built map and are never interpreted as paths supplied by a client.
const designLabels={knowledge:'知识目标',skill:'技能目标',emotion:'素养目标',keyPoints:'教学重点',difficulties:'教学难点',
  teachingMethods:'教学方法',preClass:'课前安排',postClass:'课后安排',assessment:'考核评价',ideologicalElements:'育人要点',
  name:'名称',phase:'环节',topic:'主题',title:'标题',desc:'说明',applicable:'适用条件',example:'举例',content:'教学内容',
  keyContent:'重点内容',teacherActions:'教师活动',studentActions:'学生活动',teacherActivity:'教师活动',studentActivity:'学生活动',
  designIntent:'设计意图',evaluation:'评价',resources:'资源',method:'方式',approach:'考核办法',criteria:'评价标准',components:'评价项目',
  homework:'作业',tasks:'任务',activities:'活动',requirements:'要求',materials:'材料',preview:'预习',feedback:'反馈',
  objective:'目标',description:'任务说明',activity:'活动',instructions:'操作说明',item:'项目',points:'要点'};
const scalar=(key,label,obj,k)=>{
  if(typeof obj?.[k]!=='string')return null;
  return {key,label,value:obj[k],set:value=>{obj[k]=value;}};
};
function list(key,label,obj,k) {
  if(typeof obj?.[k]==='string')return scalar(key,label,obj,k);
  if(!Array.isArray(obj?.[k]) || obj[k].some(x=>typeof x!=='string'))return null;
  return {key,label,value:obj[k].join('\n'),set:v=>{obj[k]=v.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);}};
}
function designFields(section,label,holder,key) {
  const fields=[];
  function walk(obj,k,trail,name){
    const f=list(trail,name,obj,k);
    if(f){fields.push(f);return;}
    const value=obj?.[k];
    if(Array.isArray(value))value.forEach((_,i)=>walk(value,i,trail+'.'+(i+1),name+' '+(i+1)));
    else if(value && typeof value==='object')for(const child of Object.keys(value)){
      if(Object.hasOwn(designLabels,child))walk(value,child,trail+'.'+child,designLabels[child]);
    }
  }
  walk(holder,key,section,label);
  return fields;
}
function lectureChunks(text) {
  const source=String(text||'');
  const headings=[...source.matchAll(/^#{1,6}[^\S\r\n]+[^\r\n]+(?:\r\n|\n|$)/gm)];
  if(!headings.length){
    const parts=source.split(/(\r?\n\s*\r?\n)/);
    return parts.filter((_,i)=>i%2===0).map((body,i)=>({name:'段落 '+(i+1),prefix:'',body,tail:parts[i*2+1]||''}));
  }
  const parts=[];
  if(headings[0].index>0)parts.push({name:'开篇',prefix:'',body:source.slice(0,headings[0].index),tail:''});
  headings.forEach((h,i)=>{
    const start=h.index+h[0].length;
    const section=source.slice(start,headings[i+1]?.index??source.length);
    const tail=section.match(/(?:\r?\n)+$/)?.[0]||'';
    parts.push({name:h[0].replace(/^#+\s*/,'').trim(),prefix:h[0],body:tail?section.slice(0,-tail.length):section,tail});
  });
  return parts;
}
function stageUnitMap(stage,content) {
  const units=[];
  const add=(id,title,fields,sourcePageNumber)=>{fields=fields.filter(Boolean);if(fields.length)units.push({id,title,fields,sourcePageNumber});};
  let finish=()=>{};
  if(stage==='design'){
    if(content.teachingObjectives)add('objectives','教学目标',['knowledge','skill','emotion'].flatMap(k=>designFields(k,designLabels[k],content.teachingObjectives,k)));
    for(const k of ['keyPoints','difficulties','teachingMethods','preClass','postClass','assessment','ideologicalElements'])
      add(k,designLabels[k],designFields(k,designLabels[k],content,k));
    for(const [i,phase] of (Array.isArray(content.inClass?.phases)?content.inClass.phases:[]).entries()){
      add('phase-'+(i+1),'课堂环节 '+(i+1)+' · '+String(phase?.phase||phase?.name||''),
        designFields('activity','课堂活动',content.inClass.phases,i));
    }
  }else if(stage==='lecture'){
    const key=String(content.finalScript||'').trim()?'finalScript':'draftScript';
    const parts=lectureChunks(content[key]);
    parts.forEach((p,i)=>{if(p.body.trim())add('section-'+(i+1),p.name,[scalar('body','讲稿正文',p,'body')]);});
    finish=()=>{content[key]=parts.map(p=>p.prefix+p.body+p.tail).join('');};
  }else if(stage==='quiz'){
    for(const [i,q] of (Array.isArray(content.questions)?content.questions:[]).entries()){
      if(!q || typeof q!=='object')continue;
      const fs=[scalar('stem','题干',q,'stem')];
      for(const [j,o] of (Array.isArray(q.options)?q.options:[]).entries())
        fs.push(scalar('option-'+(j+1),'选项 '+String(o?.key||j+1),o,'text'));
      fs.push(scalar('correctAnswer','参考答案',q,'correctAnswer'),scalar('explanation','解析',q,'explanation'),
        scalar('knowledgePoint','考查知识点',q,'knowledgePoint'));
      add('question-'+(i+1),'第 '+(i+1)+' 题',fs,Number(q.sourcePageNumber)||null);
    }
  }else if(stage==='homework'){
    for(const [i,t] of (Array.isArray(content.tasks)?content.tasks:[]).entries()){
      if(!t || typeof t!=='object')continue;
      add('task-'+(i+1),'任务 '+(i+1)+(t.title?' · '+t.title:''),[
        scalar('title','任务名称',t,'title'),scalar('description','任务说明',t,'description'),
        scalar('deliverables','交付要求',t,'deliverables'),list('evaluationCriteria','评价标准',t,'evaluationCriteria'),
        list('knowledgePoints','知识要点',t,'knowledgePoints'),list('referenceMaterials','参考资料',t,'referenceMaterials')]);
    }
  }
  return {units,finish};
}
function valuesOf(u) { return Object.fromEntries(u.fields.map(f=>[f.key,f.value])); }
function validateValues(u,values) {
  if(!values || Array.isArray(values) || typeof values!=='object' || Object.keys(values).length!==u.fields.length ||
      u.fields.some(f=>typeof values[f.key]!=='string' || values[f.key].length>100000))
    throw Error('“'+u.title+'”的字段不完整或含有不可修改的字段');
}
function applyUnitValues(stage,content,inputs,{strict=false}={}) {
  const patched=structuredClone(content), map=stageUnitMap(stage,patched);
  for(const input of inputs){
    const u=map.units.find(u=>u.id===input.id);
    if(!u)throw Error('找不到这个单元，请刷新本节课');
    validateValues(u,input.values);
    if(stage==='lecture' && /(?:^|\n)#{1,6}\s/.test(input.values.body))throw Error('讲稿正文不能添加新的板块标题；请只修改所选段落');
    u.fields.forEach(f=>f.set(input.values[f.key]));
    if(!strict)continue;
    if(stage==='quiz') {
      const q=patched.questions[Number(u.id.slice(9))-1];
      if(!String(q.stem||'').trim() || !String(q.correctAnswer||'').trim() || !String(q.explanation||'').trim())throw Error(u.title+'缺少题干、答案或解析');
      if(['single','multiple'].includes(q.type) && q.options?.length){
        const keys=q.options.map(o=>String(o.key||'').trim().toUpperCase());
        if(q.options.some(o=>!String(o.text||'').trim()))throw Error(u.title+'有空选项');
        const answer=String(q.correctAnswer).toUpperCase().replace(/[\s,，、;；/]/g,'');
        if(keys.every(k=>/^[A-Z]$/.test(k)) && (!answer || [...answer].some(k=>!keys.includes(k)) ||
          (q.type==='single' && answer.length!==1)))throw Error(u.title+'参考答案与选项不匹配');
      }
    }
    if(stage==='homework' && ['title','description','deliverables','evaluationCriteria'].some(k=>Object.hasOwn(input.values,k) && !input.values[k].trim()))
      throw Error(u.title+'缺少任务说明、交付要求或评价标准');
  }
  map.finish();
  return patched;
}
module.exports={stageUnitMap,valuesOf,validateValues,applyUnitValues};
