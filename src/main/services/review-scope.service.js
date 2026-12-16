'use strict';
// Build the model projection and the verified original spans with the same scope.
// The current artifact (loaded by notebook, stage, lesson and version) is authoritative.
const {createHash}=require('node:crypto');
const tag=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
const positive=n=>Number.isSafeInteger(+n)&&+n>0?+n:undefined;
function ordinal(s){
  s=String(s??'').normalize('NFKC').replace(/两/g,'二');
  if(/^\d+$/.test(s))return positive(s);
  if(!/^[零〇一二三四五六七八九十百]+$/.test(s))return;
  let v=0,d=0;
  for(const c of s){
    const a=c==='十'?10:c==='百'?100:0;
    if(a){v+=(d||1)*a;d=0;}else d=Math.max(0,'零一二三四五六七八九'.indexOf(c));
  }
  return positive(v+d);
}
const lesson=/第\s*([0-9０-９零〇一二两三四五六七八九十百]+)\s*(?:节(?:课)?|课时|课(?!程|堂|件))/g;
const activity=/(?:第\s*([0-9０-９一二两三四五六七八九十百]+)\s*(?:项活动|个活动|个任务)|(?:教学活动|活动|任务)\s*([0-9０-９一二两三四五六七八九十百]+|[甲乙丙丁戊己庚辛壬癸]|[A-Za-z](?![A-Za-z])))/g;
const unit=/第\s*([0-9０-９一二两三四五六七八九十百]+)\s*(?:单元|章)/g;
const common=/(?:全课通用|全课程通用|各课次通用|各节共用|所有课次|每节课都|整门课通用)/g;
const activityId=m=>ordinal(m[1]||m[2])||m[2].toUpperCase();
const signals=(text,re,parse=m=>ordinal(m[1]))=>Array.from(String(text||'').matchAll(re),parse).filter(Boolean);
const unique=l=>[...new Set(l.filter(Boolean))];
function numberOf(x){
  return ordinal(x?.lessonNumber??x?.session??x?.lessonNo);
}
function sourceMeta(root,path){
  // Never assume array order equals a lesson number. Inspect the saved node.
  const meta={};
  let x=root;
  for(let i=0;x&&i<(path?.length||0);i++){
    const key=path[i];
    x=x[key];
    if(!x||typeof x!=='object')continue;
    const number=numberOf(x);
    if(number)meta.lessonNumber=number;
    if(Number.isInteger(key)&&['activities','phases'].includes(path[i-1])){
      meta.activity=ordinal(x.order)||key+1;
      if(x.id)meta.activityKey=tag([x.id,meta.lessonNumber]);
    }
    if(x.chapterNumber)meta.chapter=ordinal(x.chapterNumber);
  }
  return meta;
}
// Ranges are offsets into the original unmodified field, including Markdown line breaks.
function ranges(text,{lessonNumber,chapter,activity:act},filter,{allowUnmarked=true,carry={}}={}){
  const marks=[];
  for(const [re,key,read] of [[lesson,'lessonNumber',m=>ordinal(m[1])],[common,'lessonNumber',()=>'*'],
    [activity,'activity',activityId],[unit,'chapter',m=>ordinal(m[1])]]){
    for(const m of text.matchAll(re)){
      const n=read(m);
      if(n)marks.push({at:m.index,key,n});
    }
  }
  if(filter.lesson&&marks.some(m=>m.key==='lessonNumber')){
    for(const m of text.matchAll(/(?:^|[。！？；，,\n])\s*(?:本节课?|这节课|本课(?!程))/g)){
      marks.push({at:m.index,key:'lessonNumber',n:filter.lesson});
    }
  }
  if(lessonNumber&&filter.lesson&&lessonNumber!==filter.lesson)return [];
  if(chapter&&filter.chapter&&chapter!==filter.chapter)return [];
  if(act&&filter.activity&&filter.activity!==act)return [];
  const out=[];
  let state={...carry,lessonNumber:lessonNumber||carry.lessonNumber,chapter:chapter||carry.chapter,activity:act||carry.activity},start=0;
  const contextual=marks.some(m=>m.key==='lessonNumber');
  function emit(end){
    if(end<=start||!text.slice(start,end).trim())return;
    const L=state.lessonNumber;
    if(!filter.lesson&&!allowUnmarked&&L!=='*')return;
    if(filter.lesson&&L!=='*'&&(L?L!==filter.lesson:(!allowUnmarked||contextual)))return;
    if(filter.chapter&&filter.chapter!==state.chapter)return;
    if(filter.activity&&filter.activity!==state.activity)return;
    if(!filter.lesson&&filter.course&&L&&L!=='*')return;
    out.push({...state,start,end,text:text.slice(start,end)});
  }
  for(const m of marks.sort((a,b)=>a.at-b.at)){
    emit(m.at);start=m.at;
    if(m.key==='chapter'){state.lessonNumber=lessonNumber;state.activity=act;}
    if(m.key==='lessonNumber')state.activity=act;
    state[m.key]=m.n;
  }
  emit(text.length);
  return out;
}
function project({fields,blueprintEvidence:blue,prep,request,findings,notebookId}) {
  const query=String(request.instruction||'').replace(/[“「][^”」]*[”」]/g,'');
  const bound=positive(request.lessonNumber);
  const asked=unique(signals(query,lesson)),activities=unique(signals(query,activity,activityId)),chapters=unique(signals(query,unit));
  const labeled=unique(fields.flatMap(f=>[numberOf(f),...signals(f.label,lesson),...signals(f.text,lesson)]));
  const courseStages=['schedule','report'].includes(request.stage);
  const known=unique([...(blue.lessons||[]).map(numberOf),...(blue.activities||[]).map(numberOf),...labeled,...signals(prep.text,lesson),bound,...asked]);
  const multi=known.length>1||Number(blue.lessonCount)>1;
  const which=bound||asked[0]||(labeled.length===1?labeled[0]:undefined);
  const filter={lesson:which,chapter:chapters[0],activity:activities[0],course:!which&&(multi||known.length>0)};
  const blocked=!!(asked.length>1||chapters.length>1||activities.length>1||bound&&asked[0]&&bound!==asked[0]);
  const courseKey=notebookId!=null?tag(['audit-course',String(notebookId)]):undefined;
  const applies=x=>!x||!(x.notebookId!=null&&notebookId!=null&&String(x.notebookId)!==String(notebookId))&&
    (!numberOf(x)||!which||numberOf(x)===which);
  const meta={...filter,courseKey,blocked,excluded:0,uncertain:!!filter.course};
  function select(f,kind,allowUnmarked) {
    if(!applies(f)){meta.excluded++;return [];}
    const label=String(f.label||'');
    const owner=numberOf(f)||signals(label,lesson)[0];
    const scope={lessonNumber:owner,chapter:ordinal(f.chapter)||signals(label,unit)[0],
      activity:f.activity||signals(label,activity,activityId)[0]};
    const selected=ranges(f.text,scope,filter,{allowUnmarked});
    if(selected.map(x=>x.text).join('').trim()!==f.text.trim())meta.excluded++;
    return selected.map(({text,start,end,lessonNumber,activity,chapter})=>{
      const L=lessonNumber||(allowUnmarked?which:undefined);
      return {...f,text,offset:start,lessonNumber:L,chapter,activity,courseKey,
        origin:tag([courseKey,kind,f.version,f.path,label,f.text]),activityKey:f.activityKey||
          (activity?tag([courseKey,L,kind,activity,f.path?.slice(0,-1)]):undefined)};
    });
  }
  if(blocked)return {fields:[],meta};
  const body=fields.flatMap((f,i)=>select({...f,label:f.label||'第'+(i+1)+'项'},'current',!courseStages||!multi||!!numberOf(f)));
  const confirmed=prep.state==='已确认'&&typeof prep.text==='string'&&prep.text.trim()&&applies(prep);
  const pieces=confirmed?select(prep,'prep',(!multi&&!filter.course)||!!numberOf(prep)):[];
  const chosen=pieces.length?{...prep,text:pieces.map(x=>x.text).join('\n')}:
    {state:prep.state==='已确认'?'本节备课稿归属待核':prep.state,version:prep.version};
  // Preserve original array indexes when removing another lesson/activity.
  // Array holes are explicit nulls in JSON and excluded from numerical validation.
  const spans=new Map();
  function cut(node,path=[],owner,activityNo,chapter){
    if(node==null)return node;
    if(typeof node==='string'){
      const x=select({text:node,path,lessonNumber:owner,activity:activityNo,chapter,version:blue.version},
        'blueprint',!!owner||!multi||!!bound&&!courseStages);
      if(!x.length)return;
      spans.set(JSON.stringify(path),x);
      return x.map(r=>r.text).join('\n');
    }
    if(typeof node!=='object')return node;
    if(!applies(node)||filter.course&&numberOf(node)){meta.excluded++;return;}
    const no=numberOf(node)||owner;
    const ch=ordinal(node.chapterNumber)||chapter;
    if(filter.chapter&&ch&&filter.chapter!==ch){meta.excluded++;return;}
    if(Array.isArray(node)){
      return node.map((v,i)=>{
        const id=path.at(-1)==='activities'?(ordinal(v?.order)||i+1):activityNo;
        if(filter.activity&&id&&filter.activity!==id){meta.excluded++;return;}
        if(path.at(-1)==='lessons'&&which&&!numberOf(v)){meta.excluded++;return;}
        if(path.at(-1)==='cases'&&((!no&&multi&&(!bound||courseStages))||filter.activity&&!id||filter.chapter&&!ch)){
          meta.excluded++;return;
        }
        return cut(v,[...path,i],no,id,ch);
      });
    }
    return Object.fromEntries(Object.entries(node).map(([k,v])=>[k,cut(v,[...path,k],no,activityNo,ch)]).filter(([,v])=>v!==undefined));
  }
  const ref=applies(blue)&&['ready','已确认'].includes(blue.state)?{...blue}:{state:blue.state==='needs-review'?'needs-review':'legacy'};
  for(const key of ['goal','visualDirection','audience','boundaries','points','activities','lessons']){
    if(key in ref)ref[key]=cut(ref[key],[key],numberOf(blue));
  }
  const checks=findings?.filter(f=>applies(f)&&(!meta.excluded||numberOf(f)===which&&!!which)&&
    signals(JSON.stringify(f),lesson).every(n=>!which||n===which));
  return {fields:body,prep:chosen,blueprintEvidence:ref,findings:checks,meta,spans,pieces};
}
module.exports={project,sourceMeta,numberOf,ordinal,ranges};
