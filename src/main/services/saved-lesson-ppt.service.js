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
module.exports = {savedLessonPpt};
