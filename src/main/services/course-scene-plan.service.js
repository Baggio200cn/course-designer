'use strict';

const crypto = require('crypto');
const review = require('../../shared/ppt-visual-review');
const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');

function activeOutlines(artifacts) {
  const selected = new Map();
  for (const a of artifacts || []) {
    const n = Number(a.metadata?.lessonNumber || a.content?.lessonContext?.lessonNumber || a.content?.lessonMeta?.lessonNumber);
    if (a.type!=='ppt_outline' || a.status==='deleted' || !n) continue;
    const prev=selected.get(n);
    if (!prev || new Date(a.createdAt || a.updatedAt || 0)>new Date(prev.createdAt || prev.updatedAt || 0) ||
      (a.createdAt===prev.createdAt && a.updatedAt===prev.updatedAt && Number(a.id)>Number(prev.id))) selected.set(n,a);
  }
  return selected;
}

function pagesOf(outline) {
  return outline?.content?.pptPages || outline?.content?.pages || [];
}
function lessonPlanningInputs(artifacts, lessonNumber, outlines = activeOutlines(artifacts)) {
  const ln = Number(lessonNumber);
  // A newer draft/reopened design supersedes an old confirmation. Keep the same rule
  // in the read-only gallery and at the model call boundary.
  const design = artifacts.filter(a => a.stage === 'design' && a.type === 'design_doc' && a.status !== 'deleted' &&
    Number(a.metadata?.lessonNumber || a.content?.lessonMeta?.lessonNumber || a.content?.lessonContext?.lessonNumber) === ln)
    .sort((a,b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0) || Number(b.id) - Number(a.id))[0];
  const outline = outlines.get(ln);
  const issues = [];
  const add = (stage, code, message) => issues.push({stage, code, message});
  if (!design) add('design', 'missing', '请在「教学设计」生成并确认本节设计。');
  else if (design.dirty) add('design', 'dirty', '教学设计的上游已变，请在「教学设计」复核并重新确认。');
  else if (!design.confirmed) add('design', 'unconfirmed', '请在「教学设计」确认最新一版设计。');
  if (!outline) add('ppt', 'missing', '请在「课件」生成本节课件。');
  else if (outline.dirty) add('ppt', 'dirty', '课件的上游已变，请在「课件」复核并重新确认。');
  const planningReadiness = {ready: !issues.length, issues, nextStage: issues[0]?.stage || null,
    message: issues.length ? '第' + ln + '节：' + issues.map(i => i.message).join('') : ''};
  return {design, outline, planningReadiness};
}
function promptOf(p) { return String(p.imagePrompt || '').trim(); }
function sceneRow(p, lessonNumber) {
  const r = p.visualReview || {};
  return {
    lessonNumber, pageNumber: Number(p.pageNumber), title: String(p.title || ''),
    visual: promptOf(p).slice(0, 145), anchors: (r.sources || []).map(a => a.term).filter(Boolean).slice(0, 3),
    use: String(r.teachingUse || r.concept || review.pageContent(p)).slice(0, 85),
    reuseReason: String(r.reuseReason || '').slice(0, 100),
  };
}
function sceneMap(artifacts) {
  const result = new Map();
  for (const [ln, a] of activeOutlines(artifacts)) {
    result.set(ln, pagesOf(a).filter(p => promptOf(p) && review.routePage(p) === 'ai').map(p => sceneRow(p, ln)));
  }
  return result;
}
// Take examples from each lesson in rotation so a long first deck cannot consume the context budget.
function otherLessons(sceneByLesson, current) {
  const groups = [...sceneByLesson].filter(([ln]) => ln !== Number(current)).sort(([a], [b]) => a-b).map(([,rows]) => rows);
  const rows = [];
  for (let i=0; rows.length < 48 && groups.some(g => i < g.length); i++) {
    for (const g of groups) if (g[i] && rows.length < 48) rows.push(g[i]);
  }
  return rows;
}
function normalized(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); }
function grams(s) {
  const t = normalized(s), g = new Set();
  for (let i=0; i+2 < t.length; i++) g.add(t.slice(i,i+3));
  return g;
}
function overlap(a,b) {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const g of a) if (b.has(g)) common++;
  return (2 * common) / (a.size + b.size);
}
function sceneRepeats(row, ledger) {
  const result = [], mine = grams(row.visual);
  for (const [ln, others] of ledger) {
    if (ln === row.lessonNumber) continue;
    for (const other of others) {
      const both = row.anchors.filter(term => other.anchors.includes(term));
      const exact = normalized(row.visual) && normalized(row.visual) === normalized(other.visual);
      if (!exact && !both.length && (mine.size < 6 || overlap(mine, grams(other.visual)) < 0.55)) continue;
      result.push({ lessonNumber:ln, pageNumber:other.pageNumber, title:other.title, reason:exact ? '画面描述相同' : both.length ? '共同锚点：' + both.join('、') : '画面描述相近' });
    }
  }
  return result;
}
function pageRevision(outline, p, worldFingerprint) {
  const stable = (_, x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map(k => [k,x[k]])) : x;
  return crypto.createHash('sha256').update(JSON.stringify([outline.id,p,Boolean(outline.dirty),worldFingerprint],stable)).digest('hex');
}
async function gallery(db, notebookId) {
  const arts = await db.listArtifacts({ notebookId });
  const wf = await db.getWorkflowState(notebookId);
  const outlines = activeOutlines(arts), ledger = sceneMap(arts);
  const world = wf?.visualWorld || {}, fingerprint = require('./visual-world.service').worldFingerprint(world);
  // The resolver reads the same image/outline list for each lesson; use this request's single snapshot.
  const snapshotDb = { listArtifacts: async ({type}) => arts.filter(a => a.type === type) };
  const schedule = [...arts].filter(a => a.type === 'schedule_table' && a.confirmed && a.status !== 'deleted')
    .sort((a,b) => new Date(b.updatedAt || b.createdAt || 0)-new Date(a.updatedAt || a.createdAt || 0))[0]?.content?.schedule || [];
  const topics = new Map(schedule.map(r => [Number(r.session), r.topic || r.content || r.chapterTitle || '']));
  for (const [ln, outline] of outlines) if (!topics.has(ln)) topics.set(ln,outline.metadata?.topic || outline.content?.lessonContext?.topic || '');
  const lessons = [];
  for (const [ln, topic] of [...topics].filter(([n])=>n>0).sort(([a],[b])=>a-b)) {
    const {outline, planningReadiness} = lessonPlanningInputs(arts,ln,outlines), stored = pagesOf(outline);
    const withImages = await attachPptPageImages(snapshotDb, notebookId, stored, ln);
    const pages = withImages.map((p, i) => {
      const checked = review.makeReview(p, {world, lessonNumber:ln, fingerprint});
      return {...checked, _lessonNumber:ln, revision:pageRevision(outline,stored[i],fingerprint),
        sceneRepeats: review.routePage(checked)==='ai' ? sceneRepeats(sceneRow(checked,ln),ledger) : []};
    });
    lessons.push({lessonNumber:ln, topic, pages, planningReadiness});
  }
  return {lessons};
}
module.exports = {activeOutlines,pagesOf, lessonPlanningInputs, sceneRow, sceneMap, otherLessons, sceneRepeats, pageRevision, gallery};
