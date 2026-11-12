'use strict';

// Select the current revision before checking confirmation: an older confirmed
// design must never hide a newer draft or a design invalidated by upstream edits.
function lessonOf(a) {
  return Number(a?.metadata?.lessonNumber || a?.content?.lessonMeta?.lessonNumber) || 0;
}
function currentDesigns(items = []) {
  const byLesson = new Map();
  for (const a of items) {
    if (!a || a.type !== 'design_doc' || a.status === 'deleted' || (a.stage && a.stage !== 'design')) continue;
    const key = lessonOf(a) || `id:${a.id}`;
    const previous = byLesson.get(key);
    // Artifact ids encode creation order. Editing an older artifact doesn't make
    // it the current revision of a lesson.
    if (!previous || Number(a.id) > Number(previous.id)) byLesson.set(key, a);
  }
  return [...byLesson.values()];
}
function isUsableDesign(a) {
  return !!a && a.confirmed === true && !a.dirty && a.status !== 'deleted';
}
function selectDesign(items, { designId, lessonNumber, sessionDesignId } = {}) {
  const current = currentDesigns(items);
  const usable = current.filter(isUsableDesign);
  let target = null;
  if (designId) {
    target = current.find(a => Number(a.id) === Number(designId));
    if (!target || !isUsableDesign(target)) throw new Error('指定的教学设计已过期、未确认或上游已变化，请回到本节教学设计复核确认；不会改用其他课次。');
    if (lessonNumber && lessonOf(target) !== Number(lessonNumber)) throw new Error('指定教学设计与目标课次不一致，请重新选择本节教学设计。');
    return target;
  }
  if (lessonNumber) {
    target = current.find(a => lessonOf(a) === Number(lessonNumber));
    if (!isUsableDesign(target)) throw new Error(`第 ${lessonNumber} 节当前教学设计未确认或上游已变化，请先复核确认；不会改用其他课次。`);
    return target;
  }
  if (sessionDesignId) {
    target = current.find(a => Number(a.id) === Number(sessionDesignId));
    if (!isUsableDesign(target)) throw new Error('当前会话教学设计已过期或待复核，请重新选择并确认目标节课。');
    return target;
  }
  if (usable.length === 1 && current.length === 1) return usable[0];
  if (current.length) throw new Error('请指定目标节课，并确认该节最新教学设计后再生成课件。');
  return null; // Only notebooks with no design artifacts may use legacy lecture input.
}

module.exports = { lessonOf, currentDesigns, isUsableDesign, selectDesign };
