'use strict';
const visual=require('./visual-world.service');
const {isBatchImageTarget}=require('../../shared/ppt-visual-review');
const { version }=require('./artifact-revision.service');
const { isDeepStrictEqual }=require('node:util');
const {draftDigest,makeMachineReceipt,hasMachineReceipt}=require('./visual-review-receipt');
const {supportedException}=require('./course-visual-route.service');
const {buildLessonVisualPlan}=require('../../shared/lesson-visual-plan');

const fields = ['teachingUnderstanding','teachingUse','imagePrompt'];
const limits = {teachingUnderstanding:1800,teachingUse:1800,imagePrompt:6000};
function matchesStored(input, before) {
  return fields.every(f=>typeof input[f]==='string' && input[f].length<=limits[f] && input[f].trim()===before[f]);
}
function parseResponse(raw) {
  const response=typeof raw==='string'?JSON.parse(raw.replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```$/,'')):raw;
  if(!Array.isArray(response?.reviews))throw Error('机器复核没有返回逐页结果');
  return response.reviews;
}
function checkedSuggestion(raw,input,context,isPlaceholder) {
  const ids=raw?.evidenceIds, note=raw?.reviewNote;
  if(!Array.isArray(ids) || !ids.length || ids.some(id=>!input.evidence.some(e=>e.id===id && e.excerpt)) ||
    typeof note!=='string' || !note.trim() || note.length>1800)
    throw Error('机器复核缺少本页依据或复核说明');
  const policy=input.routePolicy;
  const exceptional=['none','diagram'].includes(raw.route) && supportedException(raw.exception,raw.route,input.evidence.filter(e=>ids.includes(e.id)),input.title+' '+input.content);
  const suggestionRoute=policy.locked ? policy.route : exceptional ? raw.route : 'ai';
  const routeReason=policy.locked || !exceptional ? policy.reason : raw.exception.risk.trim();
  const suggestion={};
  for(const f of fields){
    const value=raw[f];
    if(typeof value!=='string' || value.length>limits[f] || (!value.trim() && (f!=='imagePrompt' || suggestionRoute==='ai')))
      throw Error('机器复核没有返回完整的本页教学理解、用途及画面');
    suggestion[f]=value.trim();
  }
  if(suggestionRoute!=='ai' && suggestion.imagePrompt)throw Error('结构图或不配图页不能建议生图提示词');
  if(suggestion.imagePrompt && isPlaceholder(suggestion.imagePrompt,context.book.name,input))throw Error('机器复核返回了通用占位词');
  return {suggestion,suggestionRoute,routeReason,reviewNote:note.trim(),evidenceIds:[...new Set(ids)]};
}
async function reviewSelectedDrafts({db,payload,makeClient,onProgress=async()=>{},lessonContext,reviewInput,asClient,isSystemPlaceholder}) {
  const bookId=Number(payload.notebookId),ln=Number(payload.lessonNumber),inputs=payload.reviewPages;
  if(!Number.isSafeInteger(bookId) || bookId<1 || !Number.isSafeInteger(ln) || ln<1 || !Array.isArray(inputs) || !inputs.length || inputs.length>400)
    throw Error('请选择同一节课中已经保存的修改页');
  const ids=inputs.map(i=>String(i?.pageId??''));
  if(ids.some(id=>!id || id.length>160) || new Set(ids).size!==ids.length)throw Error('复核页号无效或重复');
  let c=await lessonContext(db,bookId,ln,true);
  const results=new Map(),todo=[];
  const planRows=new Map(buildLessonVisualPlan({lessonNumber:ln,pages:c.pages}).rows.map(r=>[String(r.id),r]));
  const fail=(pageId,issue)=>results.set(pageId,{pageId,issue});
  for(const input of inputs){
    const id=String(input.pageId);
    const page=c.pages.find(p=>String(p.id)===id),shown=c.display.find(p=>String(p.id)===id);
    if(!page || !shown || !isBatchImageTarget(page) || shown.imagePath || shown.imageUrl || shown.cutoutImagePath || shown.compositeImagePath ||
       ['pending','unknown'].includes(page.visualReview?.generationOrder?.status)){
      fail(id,'页面不存在、已有图片或尚有在途订单');continue;
    }
    if(payload.repairExceptions!==true && !page.visualReview?.teacherEdited && !page.visualReview?.manualEdit){fail(id,'本页没有已保存的老师修改，无需机器复核');continue;}
    const row=reviewInput(c,page,ln);
    row.reviewIssues=planRows.get(id)?.issues || [];
    if(row.revision!==input.revision || !matchesStored(input,row.before)){fail(id,'本页已变化，请保存最新三项草稿后复核');continue;}
    const previous=page.visualReview.machineReview;
    const ctx={notebookId:bookId,lessonNumber:ln,pageId:id,sourceFingerprint:row.sourceFingerprint};
    if(previous?.suggestionRoute && previous.before && previous.suggestion && previous.originalHash===draftDigest(previous.before) &&
       previous.suggestionHash===draftDigest(previous.suggestion) && hasMachineReceipt(previous,ctx,row.before)) {
      results.set(id,{pageId:id,revision:row.revision,sourceFingerprint:row.sourceFingerprint,before:previous.before,suggestion:previous.suggestion,
        suggestionRoute:previous.suggestionRoute,routeReason:previous.routeReason,reviewNote:previous.reviewNote,
        changes:previous.changes,machineReview:previous,page:asClient(c,page,ln),reused:true});
      continue;
    }
    todo.push(row);
  }
  let warning='';
  if(todo.length){
    const client=await makeClient();
    if(!client)throw Error('视觉编排文字模型未配置');
    const systemPrompt=visual.assembleVisualPrompt('ppt-teaching-page-review');
    for(let i=0;i<todo.length;i+=4){
      const group=todo.slice(i,i+4);
      await onProgress({lessonNumber:ln,group:i/4+1,totalGroups:Math.ceil(todo.length/4)});
      try{
        const requested=new Set(group.map(p=>p.pageId));
        const siblings=c.pages.filter(p=>!requested.has(String(p.id)) && p.imagePrompt).slice(0,40)
          .map(p=>({pageNumber:p.pageNumber,title:p.title,scene:String(p.imagePrompt).slice(0,350)}));
        const raw=await client.chatJson({systemPrompt,userPrompt:JSON.stringify({course:c.book.name,lesson:ln,topic:c.topic,
          sourceStatus:c.planningReadiness.ready?'ready':'pending',pages:group,siblingScenes:siblings,otherLessons:c.other}),maxTokens:6000});
        if(client.lastMeta?.finishReason==='length')throw Error('机器复核输出被截断');
        const answers=parseResponse(raw);
        const fresh=await lessonContext(db,bookId,ln,true),updates=new Map();
        for(const row of group){
          const id=row.pageId, page=fresh.pages.find(p=>String(p.id)===id);
          const now=page && reviewInput(fresh,page,ln);
          const shown=fresh.display.find(p=>String(p.id)===id);
          if(!now || !shown || shown.imagePath || shown.imageUrl || shown.cutoutImagePath || shown.compositeImagePath ||
            now.revision!==row.revision || now.sourceFingerprint!==row.sourceFingerprint){
            fail(id,'本页或来源在模型复核期间变化，请重新核对');continue;
          }
          const matching=answers.filter(a=>String(a?.pageId)===id);
          if(matching.length!==1){fail(id,'模型漏报本页或重复返回本页');continue;}
          try{
            const checked=checkedSuggestion(matching[0],row,fresh,isSystemPlaceholder);
            const changes=fields.filter(f=>row.before[f]!==checked.suggestion[f]).map(f=>({field:f,before:row.before[f],after:checked.suggestion[f]}));
            const machineReview={...makeMachineReceipt({notebookId:bookId,lessonNumber:ln,pageId:id,sourceFingerprint:row.sourceFingerprint,
              original:row.before,suggestion:checked.suggestion}),before:row.before,...checked,changes};
            const next={...page,visualReview:{...page.visualReview,machineReview}};
            const result={pageId:id,before:row.before,sourceFingerprint:row.sourceFingerprint,changes,machineReview,...checked};
            updates.set(id,{page:next,result});
          }catch(e){fail(id,e.message);}
        }
        if(updates.size){
          const art=fresh.outline,key=Array.isArray(art.content.pptPages)?'pptPages':'pages';
          await db.updateArtifact(art.id,{content:{...art.content,[key]:fresh.pages.map(p=>updates.get(String(p.id))?.page||p)}},{expectedRevision:version(art)});
        }
        c=await lessonContext(db,bookId,ln,true);
        for(const [id,entry] of updates){
          const stored=c.pages.find(p=>String(p.id)===id),row=stored && reviewInput(c,stored,ln);
          if(!row || row.sourceFingerprint!==entry.result.sourceFingerprint ||
             !isDeepStrictEqual(stored.visualReview?.machineReview,entry.result.machineReview)){
            fail(id,'机器复核后页面已更新，请重新载入');continue;
          }
          results.set(id,{...entry.result,revision:row.revision,page:asClient(c,stored,ln)});
        }
      }catch(e){
        if(e?.code==='GENERATION_CANCELLED')throw e;
        warning=String(e.message||e);
        for(const item of todo.slice(i))if(!results.has(item.pageId))fail(item.pageId,warning);
        break;
      }
    }
  }
  return {reviews:ids.map(id=>results.get(id)),warning};
}
module.exports={reviewSelectedDrafts};
