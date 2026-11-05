'use strict';
const { buildLessonVisualPlan } = require('./lesson-visual-plan');
const pageKey = p => Number(p._lessonNumber) + ':' + String(p.id);

// Use the same comparison set in the preview and on the server. Unsaved
// drafts in a different lesson cannot serve as evidence for this confirmation.
function buildBatchLessonPlan(items, referencePages, lessonNumber) {
  const ln = Number(lessonNumber);
  const pages = items.filter(p => Number(p._lessonNumber) === ln);
  const targets = new Set(pages.map(pageKey));
  const groups = new Map();
  for (const p of referencePages || []) {
    if (targets.has(pageKey(p))) continue;
    const lesson = Number(p._lessonNumber);
    if (!groups.has(lesson)) groups.set(lesson, []);
    groups.get(lesson).push(p);
  }
  return buildLessonVisualPlan({
    lessonNumber: ln, pages,
    referenceLessons: [...groups].map(([lessonNumber, pages]) => ({lessonNumber, pages})),
    worldFingerprint: pages[0]?.visualReview?.worldFingerprint || '',
    themeFingerprint: '',
  });
}
module.exports = { buildBatchLessonPlan, pageKey };
