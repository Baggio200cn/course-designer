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
    error:'请先审阅这些页面的配图修改：'+pages.map(p=>'第'+p.lessonNumber+'节 P'+p.pageNumber).join('、')+'。'};
}
module.exports = {savedLessonPpt,pendingPages,pendingReview,reviewRequired};
