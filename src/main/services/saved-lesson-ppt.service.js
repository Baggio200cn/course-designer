'use strict';
const { activeOutlines, pagesOf } = require('./course-scene-plan.service');
const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');

async function savedLessonPpt(db, notebookId, lessonNumber) {
  const ln = Number(lessonNumber);
  if (!Number.isSafeInteger(ln) || ln < 1) throw Error('请先选择要操作的课次。');
  const arts = await db.listArtifacts({notebookId, stage:'ppt', type:'ppt_outline'});
  const outline = activeOutlines(arts).get(ln);
  if (!outline || !pagesOf(outline).length) throw Error(`第 ${ln} 节尚无已保存的课件。`);
  const pages = await attachPptPageImages(db,notebookId,pagesOf(outline),ln);
  const lessonContext = {...outline.metadata, ...outline.metadata?.lessonContext, ...outline.content?.lessonContext, lessonNumber:ln};
  return {outline, lessonContext, pages: pages.map(page => ({...page,_lessonNumber:ln}))};
}
// Prepare every adopted page in memory; the existing outline CAS commits the entire lesson and its confirmation together.
async function prepareLessonConfirmation(db, notebookId, lessonNumber) {
  const saved=await savedLessonPpt(db,notebookId,lessonNumber);
  const rawPages=pagesOf(saved.outline);
  const changed=rawPages.filter(page=>page.editDraft);
  if(!changed.length) return saved;
  if(saved.outline.dirty) throw Error('本节教学依据已变更，请先复核课件后再确认。');
  const {worldFingerprint}=require('./visual-world.service');
  const {draftSourceVersion,adoptedPage}=require('./course-scene-editor.service');
  const wf=await db.getWorkflowState(notebookId);
  const refs=wf?.pptExternalReferences || [];
  const fingerprint=worldFingerprint(wf?.visualWorld || {});
  await require('./course-teaching-plan.service').assertTeachingPlanSources(db,notebookId,lessonNumber,changed.map(p=>p.id));
  const {cleanPage}=require('./page-illustration-assistant');
  const joinedPages=await attachPptPageImages(db,notebookId,rawPages.map(cleanPage),lessonNumber);
  for(const [i,page] of rawPages.entries()) {
    const draft=page.editDraft;
    if(!draft) continue;
    const prefix='P'+(page.pageNumber || i+1)+'：';
    const order=draft.order?.status;
    if(order==='pending' || order==='unknown') throw Error(prefix+'候选图仍在生成或等待核对，请稍后确认。');
    if(draft.clarification || (draft.requiresImage && !draft.imageReady))
      throw Error(prefix+(order==='rejected'?'候选图生成失败，请先处理此页。':'修改方案还未完成，请先处理此页。'));
    if(!draft.previewPage || draft.sourceVersion!==draftSourceVersion(saved.outline,joinedPages[i],refs,fingerprint))
      throw Error(prefix+'本页内容或视觉参考已变更，请核对本页候选。');
    try {
      const next=adoptedPage(draft,refs);
      if(draft.requiresImage) {
        const image=draft.imageTarget==='extra'?next.extraIllustration:next;
        if(!image?.imagePath) throw Error('候选图文件缺失。');
        global.__yukeFileReadGuard?.(await require('fs/promises').realpath(image.imagePath));
        await require('fs/promises').access(image.imagePath);
      }
      saved.pages[i]={...next,_lessonNumber:Number(lessonNumber)};
    } catch(error) { throw Error(prefix+error.message); }
  }
  return saved;
}
function pendingPages(outline, lessonNumber) {
  return pagesOf(outline).flatMap((page,index) => {
    const draft = page.editDraft;
    if (!draft) return [];
    const state = draft.imageReady ? '候选图待采用' : draft.order?.status === 'pending' ? '候选图生成中'
      : draft.clarification ? '修改方案待补充' : draft.requiresImage ? '配图方案待处理' : '排版方案待采用';
    return [{id:page.id ?? page.pageId, lessonNumber, pageNumber:page.pageNumber || index+1, title:page.title, state}];
  });
}
async function pendingReview(db, notebookId, lessonNumber) {
  const outlines=activeOutlines(await db.listArtifacts({notebookId, stage:'ppt', type:'ppt_outline'}));
  const listed=lessonNumber ? [[Number(lessonNumber),outlines.get(Number(lessonNumber))]] : [...outlines];
  return listed.flatMap(([ln,o])=>pendingPages(o,ln));
}
function reviewRequired(pages) {
  return {success:false,code:'PPT_REVIEW_PENDING',pendingPages:pages,
    error:'请先点击「确认课件」以保存这些页面的配图修改：'+pages.map(p=>'第'+p.lessonNumber+'节 P'+p.pageNumber).join('、')+'。'};
}
module.exports = {savedLessonPpt,prepareLessonConfirmation,pendingPages,pendingReview,reviewRequired};
