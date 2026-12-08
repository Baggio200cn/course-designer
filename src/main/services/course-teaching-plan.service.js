'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const scenes=require('./course-scene-plan.service');
const visual=require('./visual-world.service');
const review=require('../../shared/ppt-visual-review');
const { version }=require('./artifact-revision.service');
const { retrieveForLesson, materialsForLesson }=require('./textbook-retrieval.service');
const {selectForPurpose}=require('./material-library.service');
const { mergeCourseMaterials }=require('./source-contract.service');
const { attachPptPageImages }=require('../v2/ppt-page-image-resolver');
const { generateStoryboardAudited }=require('../script/ppt-pipeline-v2');
const {resolveReferenceTheme}=require('../../shared/reference-theme');
const {sanitizeImageStyle}=require('../../shared/image-prompt-sanitize');
const {pageRoutePolicy,supportedException}=require('./course-visual-route.service');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const idOf=p=>String(p.id??p.pageId??'');
const pageNo=p=>Number(p.pageNumber);
const stamp=p=>hash([p.imagePrompt||'',p.visualReview?.teachingUse||'',...(p.visualReview?.teachingUnderstanding?[p.visualReview.teachingUnderstanding]:[])]);
const hasPicture=p=>!!(p.imagePath||p.imageUrl||p.compositeImagePath||p.cutoutImagePath);
const clip=(v,n)=>typeof v==='string'? v.slice(0,n) : '';
function isSystemPlaceholder(prompt,course,page) {
  const t=String(prompt||'').trim();
  if(!t || !/扁平插画\s*[，,、]\s*无文字[。.]?$/.test(t))return false;
  const compact=s=>String(s||'').replace(/\s/g,'');
  const body=compact(t);
  return !!page.title && body.includes(compact(page.title)) && (!!course && body.startsWith(compact(course)) ||
    !!review.pageContent(page) && body.includes(compact(review.pageContent(page)).slice(0,18)));
}
function protectedReason(p,stale=false) {
  const r=p.visualReview||{}, prev=r.teachingPlan;
  if(hasPicture(p)) return '已有配图';
  if(r.generationOrder) return '已有订单记录';
  if(r.manualEdit || r.teacherEdited || r.omitFromBatch || r.reuseReason || ['reuse','omit'].includes(r.lessonDecision?.action)) return '老师已编辑或作出决定';
  if(prev && (prev.planFingerprint!==stamp(p) || prev.authoredBy==='teacher')) return '规划后已手动修改';
  // An approval of an unchanged model draft is attached to its sources; a stale one can be replanned.
  if(!stale && (r.confirmed || r.lessonDecision || r.lessonApproval)) return '老师已核对';
  if(!prev && r.teachingUse) return '已有教学用途';
  return '';
}
function designText(art,page) {
  const d=art.content || {};
  const groups=[
    ['目标',['teachingObjectives','objective','objectives','learningObjectives'],560],['重点',['keyPoints','teachingKeyPoints'],380],
    ['难点',['difficulties','teachingDifficulties'],320],['教学方法',['teachingMethods','methods'],400],
    ['课堂活动',['inClass','activities','teachingProcess','teachingSteps'],780],['评价',['assessment','evaluation','assessmentMethods'],450],
  ];
  const q=(page.title+' '+review.pageContent(page)).replace(/\s/g,'');
  const terms=new Set(Array.from({length:Math.max(0,q.length-1)},(_,i)=>q.slice(i,i+2)));
  const lines=[];
  for(const [label,names,budget] of groups) {
    const items=[];
    function flatten(val,at,depth=0) {
      if(val==null || depth>6 || items.length>=400)return;
      if(['number','string'].includes(typeof val) && String(val).trim()){
        const text=String(val).trim(),score=[...terms].reduce((n,term)=>n+Number(text.includes(term)),0);
        items.push({at,text,score}); return;
      }
      if(typeof val==='object') for(const [key,v] of Object.entries(val))flatten(v,at+'.'+key,depth+1);
    }
    for(const name of names)flatten(d[name],name);
    const best=items.sort((a,b)=>b.score-a.score).slice(0,4);
    if(best.length) lines.push(label+'：'+best.map(x=>x.at+' '+x.text.slice(0,Math.floor(budget/best.length))).join('；').slice(0,budget));
  }
  return lines.join('\n');
}
function styleForPage(c,p) {
  // Match runtime's per-page image selection, then the confirmed course directive and theme.
  // A reference image contributes style only. Its subjects must not become evidence about this page.
  const theme=c.theme;
  const sanitize=directive=>sanitizeImageStyle(String(directive||'').trim(),{school:c.book.school,courseName:c.book.name,courseNames:[c.book.name]}).text||'';
  if (review.routePage(p)==='diagram') {
    const flow = require('./diagram-renderer.service').NORMALIZE_TYPE[String(p.diagram?.diagramType || '').toLowerCase()] === 'flowchart' && c.flowRef;
    const directive = flow ? require('../../shared/image-reference').describeFlow(flow.flowStyle) : '';
    return {scope:flow?'course':'none',sourceName:flow?.filename || '',directive,flowStyle:flow?.flowStyle || null,fingerprint:hash([flow?._rid,directive,theme?.fingerprint]),usesReferenceImage:false};
  }
  const pagePath=String(p.referenceImagePath||'').trim();
  let stat=null;
  if(pagePath && !p.disableRefImage){try{stat=fs.statSync(pagePath);}catch{/* Runtime falls back to the course directive when the file is absent. */}}
  if(stat?.isFile()) {
    const directive=sanitize(p.referenceImageDirective);
    return {scope:'page',sourceName:String(p.referenceImageName||path.basename(pagePath)),directive:directive || theme?.imageStyle || '',
      fingerprint:hash(['page',pagePath,stat.size,stat.mtimeMs,directive,theme?.fingerprint||'']),usesReferenceImage:true};
  }
  const ref=c.imageStyleRef,directive=sanitize(ref?.imageStyleDirective);
  if(directive)return {scope:'course',sourceName:String(ref.filename||ref.name||'已采纳配图风格'),directive,
    fingerprint:hash(['course',ref._rid,ref.filename,ref.digest,directive,theme?.fingerprint||'']),usesReferenceImage:false};
  if(theme)return {scope:'theme',sourceName:theme.sourceName,directive:theme.imageStyle || '',fingerprint:theme.fingerprint,usesReferenceImage:false};
  return {scope:'none',sourceName:'尚无可用的已采纳配图风格',directive:'',fingerprint:'',usesReferenceImage:false};
}
async function lessonContext(db,notebookId,ln,allowDraft=false) {
  const book=await db.getNotebookById(notebookId);
  const arts=await db.listArtifacts({notebookId});
  const wf=await db.getWorkflowState(notebookId);
  if(!book) throw Error('课程不存在或无权访问');
  const {outline,design,planningReadiness}=scenes.lessonPlanningInputs(arts,ln);
  if(!planningReadiness.ready && (!allowDraft || !design || !outline)) throw Error(planningReadiness.message);
  const pages=scenes.pagesOf(outline);
  if(!planningReadiness.ready && allowDraft && (!pages.length || !pages.some(p=>p.title && review.pageContent(p)) || !designText(design,pages[0]||{})))
    throw Error('本节缺少可用于起草的教学设计正文或课件页面，请先补齐上游内容。');
  const display=await attachPptPageImages({listArtifacts:async ({type})=>arts.filter(a=>a.type===type)},notebookId,pages,ln);
  const world=visual.worldForLesson(wf?.visualWorld||{},ln);
  const scopedMaterials=mergeCourseMaterials(book.courseMaterials,wf)
    .filter(m=>{const scope=visual.explicitLessons(m.lessonScope,m.text);return !scope.length||scope.includes(ln);});
  const materials=materialsForLesson(selectForPurpose(scopedMaterials,['content','example'],{strict:true}),ln);
  const refs=wf?.pptExternalReferences||[];
  const blueprint = require('./teaching-plan-contract.service').readLessonBlueprint(arts, book.courseMaterials || [], ln);
  const audience = blueprint?.lesson.audience || book.learnerProfile || '';
  const boundaries = blueprint?.lesson.boundaries || '';
  return {book,outline,design,pages,display,audience,boundaries,world,worldHash:visual.worldFingerprint(wf?.visualWorld||{}),planningReadiness,
    flowRef:refs.find(r=>r?.purpose==='imageStyle' && r.imageUse==='flowchart' && r.confirmed===true),imageStyleRef:refs.find(r=>r?.purpose==='imageStyle' && r.imageUse!=='flowchart' && r.confirmed===true),theme:resolveReferenceTheme(refs),
    sourceSetHash:hash([audience,boundaries,design.id,version(design),design.content,design.confirmed,design.dirty,design.status,outline.id,outline.dirty,
      planningReadiness.issues.map(i=>[i.stage,i.code]),materials.map(m=>[m.id,m.fileName,m.text,m.tags,m.lessonScope])]),materials,
    topic:outline.metadata?.topic || outline.content?.lessonContext?.topic || design.content?.lessonMeta?.topic || '',
    other:scenes.otherLessons(scenes.sceneMap(arts),ln)};
}
function evidenceFor(c,page,ln) {
  const designSource={id:'D',name:c.design.confirmed && !c.design.dirty?'已确认教学设计':'待教师复核的教学设计草稿',locator:'第'+ln+'节 · '+c.design.id,kind:'design',excerpt:designText(c.design,page)};
  const passages=retrieveForLesson(c.materials,{lessonNumber:ln,topic:page.title||c.topic,
    keyPoints:[review.pageContent(page)],difficulties:[]},{maxChars:1300,purposes:['content','example'],strict:true}).passages||[];
  const evidence=[designSource,...passages.slice(0,4).map((p,i)=>({id:'M'+(i+1),name:p.source,locator:'第'+p.index+'段',kind:'material',excerpt:clip(p.text,380)}))];
  const pageText=(page.title+' '+review.pageContent(page)).toLowerCase();
  const passageText=passages.map(p=>p.text).join(' ').toLowerCase();
  const tokens=new Set(Array.from({length:Math.max(0,pageText.length-1)},(_,i)=>pageText.slice(i,i+2)).filter(t=>!/[\s,，。]/.test(t)));
  const ranked=visual.activeAnchors(c.world).filter(a=>a.sourceId && a.evidence).map(a=>{
    const term=a.term.toLowerCase(), grounding=(a.term+' '+a.evidence).toLowerCase();
    return {a, local:a.lessonNumbers?.includes(ln)?1:0, direct:pageText.includes(term)?2:passageText.includes(term)?1:0,
      match:[...tokens].reduce((n,t)=>n+Number(grounding.includes(t)),0), tie:hash([page.title,page.pageNumber,a.term])};
  }).sort((a,b)=>b.local-a.local || b.direct-a.direct || b.match-a.match || a.tie.localeCompare(b.tie));
  ranked.slice(0,12).forEach(({a},i)=>{
    evidence.push({id:'A'+(i+1),name:a.term,locator:[a.sourceId,a.sourceName].filter(Boolean).join(' · '),kind:'anchor',
      excerpt:clip(a.evidence,220),lessonNumbers:a.lessonNumbers||[],grounding:a.grounding||''});
  });
  return evidence;
}
function contextFingerprint(c,p,evidence) {
  return hash([2,c.sourceSetHash,c.book.name,c.topic,p.title,p.subtitle,p.summary,p.keyContent,p.speakerNotes,
    review.pageContent(p),p.pageType,p.layoutType,p.diagram,c.worldHash,styleForPage(c,p),evidence]);
}
function parseUses(raw,pages) {
  if(typeof raw==='string')raw=JSON.parse(raw.replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,''));
  const results=new Map(), seen=new Set();
  for(const proposed of Array.isArray(raw?.uses)?raw.uses:[]) {
    const n=Number(proposed.pageNumber), target=pages.find(p=>pageNo(p.p)===n);
    if(!target || seen.has(n)){if(target)results.delete(n);continue;} seen.add(n);
    const text=clip(proposed.teachingUse,1200).trim();
    const understanding=clip(proposed.teachingUnderstanding,1800).trim();
    if(!text || !understanding || !Array.isArray(proposed.evidenceIds) || !proposed.evidenceIds.length)continue;
    const available=new Map(target.evidence.map(e=>[e.id,e]));
    if(proposed.evidenceIds.some(id=>!available.get(id)?.excerpt))continue;
    const evidence=[...new Set(proposed.evidenceIds)].map(id=>available.get(id));
    const policy=pageRoutePolicy(target.p);
    if(!['ai','diagram','none'].includes(proposed.route)) continue;
    const exemption=proposed.route!=='ai' && supportedException(proposed.exception,proposed.route,evidence,target.p.title+' '+review.pageContent(target.p));
    const route=policy.locked ? policy.route : exemption ? proposed.route : 'ai';
    const needsDrawablePurpose=route==='ai' && proposed.route!=='ai';
    const reason=policy.locked && proposed.route===policy.route && proposed.reason?.trim() ? clip(proposed.reason,400) : policy.locked || needsDrawablePurpose ? policy.reason : exemption ? proposed.exception.risk.trim() : clip(proposed.reason,400);
    const suggested=proposed.alternative;
    const alternative=route==='none' && ['ai','diagram'].includes(suggested?.route) && evidence.some(e=>e.id===suggested.evidenceId) && suggested.scene?.trim?.() && suggested.learningCheck?.trim?.() ? {route:suggested.route,evidenceId:suggested.evidenceId,scene:clip(suggested.scene,900),learningCheck:clip(suggested.learningCheck,400)} : null;
    results.set(n,{route,alternative,teachingUnderstanding:understanding,teachingUse:text,evidence,needsDrawablePurpose,
      needsTeacher:proposed.needsTeacher===true||!evidence.some(e=>e.kind!=='design'),reason});
  }
  return results;
}
function selectKeys(input) {
  if(!Array.isArray(input) || !input.length || input.length>600) throw Error('请选择本次需要规划的页');
  const groups=new Map();
  for(const row of input) {
    const n=Number(row?.lessonNumber), id=row?.pageId;
    if(!Number.isSafeInteger(n) || n<1 || !['number','string'].includes(typeof id) || !String(id).trim() || String(id).length>160) throw Error('规划页的课次或页标识无效');
    if(!groups.has(n))groups.set(n,new Set()); groups.get(n).add(String(id));
  }
  return groups;
}
function asClient(context,page,ln) {
  const r=scenes.pageRevision(context.outline,page,context.worldHash);
  const view=context.display.find(p=>idOf(p)===idOf(page))||page;
  return {...review.makeReview(view,{world:context.world,lessonNumber:ln,fingerprint:context.worldHash}),_lessonNumber:ln,revision:r,_planRevision:r};
}
async function runLesson(db,bookId,ln,ids,makeClient,progress,boardFn,allowDraft) {
  let c=await lessonContext(db,bookId,ln,allowDraft);
  const summary={lessonNumber:ln,status:'complete',planned:0,protectedPages:0,pending:0,reason:'',issues:[]};
  const issue=(id,reason)=>{summary.pending++;summary.issues.push({pageId:id,reason});};
  const targets=[];
  for(const id of ids) {
    const matches=c.pages.filter(p=>idOf(p)===id),p=matches[0];
    if(matches.length!==1){issue(id,'页不存在或标识重复');continue;}
    const shown=c.display.find(x=>idOf(x)===id)||p;
    // A text page still needs a reviewable teaching rationale. Generation eligibility is checked separately.
    const evidence=evidenceFor(c,p,ln), fingerprint=contextFingerprint(c,p,evidence);
    const prior=p.visualReview?.teachingPlan, stale=!!prior && prior.sourceFingerprint!==fingerprint;
    if(protectedReason(shown,stale)){
      if(stale) issue(id,'原依据已变化，原稿已保留；请在整课配图总览核对并重新绑定来源。');
      else summary.protectedPages++;
      continue;
    }
    if(!p.title || !review.pageContent(p)){issue(id,'本页缺少教学内容');continue;}
    const revisit=prior && prior.routePolicy!==2 && !pageRoutePolicy(p).locked && ['none','diagram'].includes(prior.route);
    if(prior?.sourceFingerprint===fingerprint && !revisit){summary.protectedPages++;continue;}
    targets.push({p,evidence,fingerprint,revision:scenes.pageRevision(c.outline,p,c.worldHash)});
  }
  if(targets.length) {
    const client=await makeClient();
    if(!client)throw Error('视觉编排文字模型未配置');
    const systemPrompt=visual.assembleVisualPrompt('ppt-teaching-use-plan');
    for(let i=0;i<targets.length;i+=4) {
      const group=targets.slice(i,i+4);
      await progress({lessonNumber:ln,group:i/4+1,totalGroups:Math.ceil(targets.length/4),planned:summary.planned});
      try {
        const raw=await client.chatJson({systemPrompt,userPrompt:JSON.stringify({course:c.book.name,lesson:ln,topic:c.topic,audience:c.audience,boundaries:c.boundaries,sourceStatus:c.planningReadiness.ready?'ready':'pending',
          pages:group.map(({p,evidence})=>({pageNumber:p.pageNumber,title:p.title,content:review.pageContent(p).slice(0,1200),
            route:pageRoutePolicy(p).route,routePolicy:pageRoutePolicy(p),style:styleForPage(c,p),evidence}))}),maxTokens:6000});
        if(client.lastMeta?.finishReason==='length')throw Error('教学理解输出被截断，请只重试未完成页');
        const uses=parseUses(raw,group);
        const forBoard=group.filter(({p})=>uses.get(pageNo(p))?.route==='ai' && review.routePage(p)!=='diagram');
        const intents=Object.fromEntries([...uses].map(([n,u])=>[n,{teachingUnderstanding:u.teachingUnderstanding,teachingUse:u.teachingUse,needsDrawablePurpose:u.needsDrawablePurpose,
          style:styleForPage(c,group.find(i=>pageNo(i.p)===n).p),evidence:u.evidence,needsTeacher:u.needsTeacher}]));
        const overview=c.pages.map(p=>isSystemPlaceholder(p.imagePrompt,c.book.name,p)?{...p,imagePrompt:''}:p);
        const result=forBoard.length?await boardFn({aiClient:client,pages:forBoard.map(x=>x.p),overviewPages:overview,
          courseName:c.book.name,lessonTopic:c.topic,courseContext:{audience:c.audience,boundaries:c.boundaries,pageTeachingUses:intents},courseScenes:c.other,
          visualWorld:c.world,allowPartial:true}):{board:new Map()};
        const fresh=await lessonContext(db,bookId,ln,allowDraft), changes=new Map();
        for(const item of group) {
          const p=fresh.pages.find(p=>idOf(p)===idOf(item.p)), n=pageNo(item.p),use=uses.get(n),b=result.board.get(n);
          const shown=fresh.display.find(x=>idOf(x)===idOf(item.p));
          const stale=!!p?.visualReview?.teachingPlan && p.visualReview.teachingPlan.sourceFingerprint!==item.fingerprint;
          if(!p || fresh.outline.id!==c.outline.id || protectedReason(shown||p,stale) || scenes.pageRevision(fresh.outline,p,fresh.worldHash)!==item.revision ||
              contextFingerprint(fresh,p,evidenceFor(fresh,p,ln))!==item.fingerprint){issue(idOf(item.p),'来源或本页在规划期间发生变化；请刷新');continue;}
          const actual=review.routePage(p);
          const route=actual==='diagram'?'diagram':use?.route;
          if(!use || (route==='ai' && (!b?.visual || /代码渲染页/.test(b.visual)))){issue(idOf(p),use?'未返回可画的新描述':'本页教学用途或来源未能核实');continue;}
          const oldPrompt=String(p.imagePrompt||'').trim();
          const inherited=oldPrompt && (!p.visualReview?.teachingPlan || p.visualReview.teachingPlan.retainedPriorPrompt) && !isSystemPlaceholder(oldPrompt,c.book.name,p);
          const visualPrompt=route==='ai'?(inherited?oldPrompt:b.visual):'';
          if(route==='ai' && isSystemPlaceholder(visualPrompt,c.book.name,p)){issue(idOf(p),'模型返回了通用占位词');continue;}
          const next=review.makeReview(p,{world:fresh.world,lessonNumber:ln,fingerprint:fresh.worldHash,board:route==='ai'?{...b,visual:visualPrompt}:undefined,reordering:actual!=='diagram' && actual!=='none'});
          if(use.needsDrawablePurpose && !b?.teachingUse?.trim()){
            issue(idOf(p),'模型未解释图片如何帮助学习本页内容，请重新规划该页');continue;
          }
          next.visualReview.teachingUse=use.needsDrawablePurpose?b.teachingUse.trim():use.teachingUse;
          next.visualReview.teachingUnderstanding=use.teachingUnderstanding;
          if(route==='none')next.visualReview.issues=['建议本页不配图，需由老师决定是否采纳。'];
          if(route==='diagram' && actual!=='diagram')next.visualReview.issues=['本页适合结构图，尚缺可渲染的结构数据；请先修订课件。'];
          next.visualReview.confirmed=false; next.visualReview.reviewedSnapshot='';
          next.visualReview.lessonApproval=null;next.visualReview.lessonDecision=null;next.visualReview.omitFromBatch=false;
          next.visualReview.teachingPlan={version:2,routePolicy:2,sourceFingerprint:item.fingerprint,lessonNumber:ln,designId:fresh.design.id,
            style:styleForPage(fresh,p),draftOnly:!fresh.planningReadiness.ready,sourceStatus:fresh.planningReadiness.ready?'ready':'pending',
            evidence:use.evidence,route,alternative:use.alternative,reason:use.reason,authoredBy:'model',planFingerprint:stamp(next),needsTeacher:use.needsTeacher||route!=='ai',
            ...(inherited&&route==='ai'?{retainedPriorPrompt:true,proposedVisual:b.visual}:{}),...(inherited&&route!=='ai'?{priorPrompt:oldPrompt}:{})};
          changes.set(idOf(p),next);
        }
        if(changes.size){
          const art=fresh.outline,key=Array.isArray(art.content.pptPages)?'pptPages':'pages';
          await db.updateArtifact(art.id,{content:{...art.content,[key]:fresh.pages.map(p=>changes.get(idOf(p))||p)}},{expectedRevision:version(art)});
          summary.planned+=changes.size;
        }
        c=await lessonContext(db,bookId,ln,allowDraft);
        if(result.receipt?.failure) throw Error(result.receipt.failure.message);
      }catch(e){
        if(e?.code==='GENERATION_CANCELLED')throw e;
        summary.reason=String(e.message||e);break;
      }
    }
  }
  summary.pending=Math.max(summary.pending,ids.size-summary.protectedPages-summary.planned);
  if(summary.pending)summary.status=summary.planned?'partial':'pending';
  if(summary.reason) summary.status='paused';
  c=await lessonContext(db,bookId,ln,allowDraft);
  const issues=new Map(summary.issues.map(x=>[x.pageId,x.reason]));
  const pages=[...ids].map(id=>{
    const p=c.pages.find(page=>idOf(page)===id);
    if(!p)return {id,_lessonNumber:ln,_planIssue:issues.get(id)||'页不存在',_planRevision:null};
    const curr=asClient(c,p,ln);
    const done=curr.visualReview?.teachingPlan?.sourceFingerprint===contextFingerprint(c,p,evidenceFor(c,p,ln));
    const stillWaiting=targets.some(t=>idOf(t.p)===id) && !done;
    return {...curr,_planIssue:issues.get(id) || (stillWaiting ? summary.reason || '尚未取得完整的教学用途及画面方案' : '')};
  });
  return {summary,pages};
}
async function blockedRows(db,bookId,ln,ids,reason) {
  const gallery=await scenes.gallery(db,bookId);
  const available=gallery.lessons.find(l=>l.lessonNumber===ln)?.pages || [];
  return [...ids].map(id=>{
    const p=available.find(row=>idOf(row)===id);
    return {...(p||{id,_lessonNumber:ln}),_planRevision:p?.revision||null,_planIssue:reason};
  });
}

async function bindingContext(db,payload) {
  const ln=Number(payload.lessonNumber), bookId=Number(payload.notebookId);
  const c=await lessonContext(db,bookId,ln);
  const p=c.pages.find(row=>idOf(row)===String(payload.pageId));
  if(!p || !p.visualReview?.teachingPlan)throw Error('本页没有可重新绑定的规划来源');
  const revision=scenes.pageRevision(c.outline,p,c.worldHash);
  if(revision!==payload.revision)throw Error('本页已变化，请重新读取再核对来源');
  const evidence=evidenceFor(c,p,ln);
  const sourceFingerprint=contextFingerprint(c,p,evidence);
  return {c,p,revision,evidence,sourceFingerprint,ln};
}
async function inspectBinding(db,payload) {
  const {p,revision,evidence,sourceFingerprint}=await bindingContext(db,payload);
  return {revision,sourceFingerprint,evidence,stale:p.visualReview.teachingPlan.sourceFingerprint!==sourceFingerprint};
}
async function rebind(db,payload) {
  const {c,p,revision,evidence,sourceFingerprint,ln}=await bindingContext(db,payload);
  if(payload.acceptSourceReview!==true || payload.sourceFingerprint!==sourceFingerprint)
    throw Error('来源已更新或尚未明确核实，请先查看最新依据');
  const ids=payload.evidenceIds;
  if(!Array.isArray(ids) || !ids.length || ids.length>20 || ids.some(id=>!evidence.some(e=>e.id===id)))
    throw Error('请勾选当前可核实的依据');
  if(['pending','unknown'].includes(p.visualReview.generationOrder?.status))throw Error('本页仍有待核对订单，不能改动本页');
  const text=payload.teachingUse, prompt=payload.imagePrompt;
  if(typeof text!=='string' || !text.trim() || text.length>1500 || typeof prompt!=='string' || prompt.length>6000)
    throw Error('请填写本页教学用途，并核对画面描述');
  const diagram=review.routePage(p)==='diagram';
  const proposedRoute=diagram?'diagram':p.visualReview.teachingPlan.route;
  const isImage=proposedRoute==='ai';
  if(isImage && (!prompt.trim() || isSystemPlaceholder(prompt,c.book.name,p))) throw Error('请把通用占位词改为本页可画的具体场景');
  const selected=evidence.filter(e=>ids.includes(e.id));
  const next=review.makeReview({...p,imagePrompt:isImage?prompt.trim():'',visualReview:{...p.visualReview,route:isImage?'ai':diagram?'diagram':'pending'}}, {world:c.world,lessonNumber:ln,fingerprint:c.worldHash});
  Object.assign(next.visualReview,{teachingUse:text.trim(),teacherEdited:true,manualEdit:true,confirmed:false,
    reviewedSnapshot:'',semanticStatus:'pending_teacher',lessonDecision:null,lessonApproval:null,omitFromBatch:false});
  next.visualReview.teachingPlan={version:2,sourceFingerprint,lessonNumber:ln,designId:c.design.id,evidence:selected,style:styleForPage(c,p),sourceStatus:'ready',draftOnly:false,
    route:proposedRoute,authoredBy:'teacher',planFingerprint:stamp(next),needsTeacher:!selected.some(e=>e.kind!=='design'),reason:'教师已逐项重新核实来源，画面仍待核对'};
  const key=Array.isArray(c.outline.content.pptPages)?'pptPages':'pages';
  await db.updateArtifact(c.outline.id,{content:{...c.outline.content,[key]:c.pages.map(old=>old===p?next:old)}},{expectedRevision:version(c.outline)});
  const latest=await lessonContext(db,Number(payload.notebookId),ln);
  const updated=latest.pages.find(item=>idOf(item)===idOf(next));
  if(!updated || !revision || updated.visualReview?.teachingPlan?.sourceFingerprint!==contextFingerprint(latest,updated,evidenceFor(latest,updated,ln)))
    throw Error('重新绑定后来源再次发生变化，请刷新核对');
  return {page:asClient(latest,updated,ln)};
}
async function assertTeachingPlanSources(db,notebookId,lessonNumber,pageIds) {
  const ln=Number(lessonNumber), id=Number(notebookId);
  const keys=new Set(pageIds.map(String));
  if(!keys.size)return;
  const outlines=await db.listArtifacts({notebookId:id,type:'ppt_outline',stage:'ppt'});
  const stored=scenes.pagesOf(scenes.activeOutlines(outlines).get(ln)).filter(p=>keys.has(idOf(p)) && p.visualReview?.teachingPlan);
  if(!stored.length)return;
  const c=await lessonContext(db,id,ln);
  for(const old of stored){
    const p=c.pages.find(row=>idOf(row)===idOf(old));
    if(!p || p.visualReview?.teachingPlan?.sourceFingerprint!==contextFingerprint(c,p,evidenceFor(c,p,ln)))
      throw Error('第'+ln+'节 P'+old.pageNumber+' 的教学设计、素材或页面内容已经变化；请重新规划或人工按最新依据修订。');
  }
}
async function currentReviewSourceFingerprint(db, notebookId, lessonNumber, pageId) {
  const ln=Number(lessonNumber), c=await lessonContext(db,Number(notebookId),ln);
  const page=c.pages.find(p=>idOf(p)===String(pageId));
  if(!page)throw Error('找不到需要复核的页面');
  return contextFingerprint(c,page,evidenceFor(c,page,ln));
}
function reviewInput(c,p,ln) {
  const evidence=evidenceFor(c,p,ln), plan=p.visualReview?.teachingPlan;
  const routePolicy=pageRoutePolicy(p);
  return {pageId:idOf(p),pageNumber:pageNo(p),title:p.title,content:review.pageContent(p),route:routePolicy.route,routePolicy,
    priorSuggestion:plan?.route||'',evidence,style:styleForPage(c,p),
    sourceFingerprint:contextFingerprint(c,p,evidence),revision:scenes.pageRevision(c.outline,p,c.worldHash),
    before:{teachingUnderstanding:String(p.visualReview?.teachingUnderstanding||'').trim(),teachingUse:String(p.visualReview?.teachingUse||'').trim(),
      imagePrompt:String(p.imagePrompt||'').trim()}};
}
async function machineReview({db,payload,makeClient,onProgress}) {
  const {reviewSelectedDrafts}=require('./course-teaching-page-review.service');
  return reviewSelectedDrafts({db,payload,makeClient,onProgress,lessonContext,reviewInput,asClient,isSystemPlaceholder});
}

async function planCourse({db,payload,makeClient,onProgress=async()=>{},boardFn=generateStoryboardAudited}) {
  const bookId=Number(payload.notebookId),groups=selectKeys(payload.pageKeys);
  const declared=new Set((payload.lessons||[]).map(Number));
  if(!Number.isSafeInteger(bookId) || bookId<1 || !declared.size || [...groups.keys()].some(n=>!declared.has(n))) throw Error('规划范围与所选课次不一致');
  if(payload.draftOnly===true && (declared.size!==1 || groups.size!==1))throw Error('待复核资料只允许老师逐课起草');
  const lessons=[],pages=[];let warning='';
  for(const [ln,ids] of groups) {
    if(warning){
      const why='本次已有课次异常，等待恢复';
      lessons.push({lessonNumber:ln,status:'paused',planned:0,protectedPages:0,pending:ids.size,reason:why});
      pages.push(...await blockedRows(db,bookId,ln,ids,why)); continue;
    }
    try {
      const r=await runLesson(db,bookId,ln,ids,makeClient,onProgress,boardFn,payload.draftOnly===true);
      lessons.push(r.summary);pages.push(...r.pages);warning=r.summary.reason;
    }catch(e){
      if(e?.code==='GENERATION_CANCELLED')throw e;
      warning=String(e.message||e);lessons.push({lessonNumber:ln,status:'paused',planned:0,protectedPages:0,pending:ids.size,reason:warning});
      pages.push(...await blockedRows(db,bookId,ln,ids,warning));
    }
  }
  return {lessons,pages,warning};
}
module.exports={planCourse,isSystemPlaceholder,styleForPage,assertTeachingPlanSources,inspectBinding,rebind,currentReviewSourceFingerprint,machineReview};
