'use strict';
const fs = require('fs');
const { latest } = require('./lecture-preparation.service');
const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');

// A lecture cover must come from this lesson's first PPT page. Never borrow an
// unscoped legacy image from another lesson, or download a remote URL at export.
async function resolve(db, notebookId, lessonNumber) {
  if (!db || !Number(lessonNumber)) return '';
  const items = await db.listArtifacts({ notebookId: Number(notebookId) });
  const ppt = latest(items, 'ppt_outline', Number(lessonNumber));
  const pages = ppt?.content?.pptPages?.length ? ppt.content.pptPages : ppt?.content?.pages;
  if (!pages?.length) return '';
  const parents = new Set(items.filter(a => a.type === 'ppt_outline' && Number(a.metadata?.lessonNumber) === Number(lessonNumber)).map(a => Number(a.id)));
  const scoped = {
    listArtifacts: async ({ type }) => items.filter(a => a.type === type && a.status !== 'deleted' &&
      (type !== 'ppt_page_image' || Number(a.content?.lessonNumber) === Number(lessonNumber) || parents.has(Number(a.parentArtifactId))))
  };
  const [cover] = await attachPptPageImages(scoped, Number(notebookId), [{ ...pages[0], pageNumber: Number(pages[0].pageNumber) || 1, id: pages[0].id || 'ppt-page-1' }], Number(lessonNumber));
  const imagePath = String(cover?.imagePath || '');
  return imagePath && fs.existsSync(imagePath) ? imagePath : '';
}
async function durationMinutes(db, notebookId, lessonNumber) {
  if (!db || !Number(lessonNumber)) return null;
  const context = require('./lecture-context.service');
  const schedule = context.latest(await db.listArtifacts({ notebookId: Number(notebookId) }), 'schedule_table');
  const rows = schedule?.content?.schedule;
  if (!context.valid(schedule) || !Array.isArray(rows)) return null;
  const minutes = rows.find(row => Number(row.session) === Number(lessonNumber))?.durationMinutes;
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null;
}
module.exports = { resolve, durationMinutes };
