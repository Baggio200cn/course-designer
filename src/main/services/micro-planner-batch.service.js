'use strict';
const crypto = require('crypto');
const planner = require('./micro-planner.service');
const { version } = require('./artifact-revision.service');
const freshCandidate = s => [s.session?.content?.proposal, s.session?.content?.draft?.plan ? null : s.session?.content?.draft].some(d =>
  d?.id && !d.appliedArtifactId && d.sourceVersion === s.sourceVersion && d.targetVersion === s.targetVersion);
const sampleReady = s => Boolean(!freshCandidate(s) && s.target?.confirmed && s.target.status === 'confirmed' && !s.target.dirty
  && s.target.content?._introPackage?.sourceVersion === s.sourceVersion);
async function course(db, p) {
  const rows = await require('../ipc/v2/autopath.handlers').scheduleRows(db, Number(p.notebookId));
  // read performs tenant/ownership validation even when there are no schedule rows.
  const snapshot = { notebook: await db.getNotebookById(Number(p.notebookId)), artifacts: await db.getArtifactsByNotebook(Number(p.notebookId)) };
  const first = await planner.read(db, { notebookId: p.notebookId, lessonNumber: 1 }, snapshot);
  const lessons = [], plans=new Map();
  for (const row of rows) {
    const s = await planner.read(db, { notebookId: p.notebookId, lessonNumber: Number(row.session) }, snapshot);
    const missing = s.sources.filter(x => ['ppt_outline', 'lecture_final'].includes(x.type) && !x.usable).map(x => x.label);
    const hasCandidate = Boolean(freshCandidate(s));
    const confirmed = sampleReady(s);
    const proposal=s.session?.content?.proposal;
    const plan=hasCandidate && proposal?.sourceVersion===s.sourceVersion && proposal.targetVersion===s.targetVersion && !proposal.appliedArtifactId ? proposal.plan : confirmed ? s.target?.content?._introPackage : null;
    if(plan) plans.set(s.lessonNumber,{content:{_introPackage:plan}});
    lessons.push({ lessonNumber: s.lessonNumber, topic: row.topic || row.content || row.chapterTitle || `第${s.lessonNumber}节`,
      missing, hasCandidate, confirmed, eligible: !missing.length && !hasCandidate && !confirmed,
      sourceVersion: s.sourceVersion, targetVersion: s.targetVersion, sessionVersion: s.session ? version(s.session) : null,
      durationSec: s.target?.content?._introPackage?.durationSec || null,
      reason: missing.length ? `待确认：${missing.join('、')}` : confirmed ? '已确认，保留' : hasCandidate ? '已有候选，待审阅' : '可以制作候选' });
  }
  const echoes=require('./course-lesson-contrast').crossLessonFindings('video',plans);
  return { courseName: first.notebook.name, lessons:lessons.map(l=>({...l,openingNotes:(echoes.get(l.lessonNumber)||[]).map(f=>f.detail)})) };
}
async function prepare(db, p) {
  const sample = await planner.read(db, { notebookId: p.notebookId, lessonNumber: p.sampleLessonNumber });
  if (!sampleReady(sample) || sample.targetVersion !== p.sampleVersion) throw new Error('请先确认一节样片方案；样片已变化时请刷新批量清单');
  if (typeof p.brief !== 'string' || !p.brief.trim() || p.brief.length > 2000) throw new Error('请填写整课共用的表达要求（最多2000字）');
  const overview = await course(db, p);
  const items = [], seen = new Set();
  for (const input of (Array.isArray(p.items) ? p.items : [])) {
    const ln = Number(input.lessonNumber), row = overview.lessons.find(x => x.lessonNumber === ln);
    if (seen.has(ln)) continue;
    seen.add(ln);
    if (!row?.eligible || ln === sample.lessonNumber) throw new Error(`第${ln}节不能加入：${row?.reason || '不在进度表内'}`);
    if (row.sourceVersion !== input.sourceVersion || row.targetVersion !== input.targetVersion || row.sessionVersion !== input.sessionVersion) throw new Error(`第${ln}节已变化，请刷新清单`);
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > 800) throw new Error('逐节要求最多800字');
    items.push({ lessonNumber: ln, payload: { mode: 'plan', durationSec: sample.target.content._introPackage.durationSec,
      message: [p.brief.trim(), note].filter(Boolean).join('\n'), sourceVersion: row.sourceVersion,
      sessionVersion: row.sessionVersion, targetVersion: row.targetVersion, sampleLessonNumber: sample.lessonNumber,
      sampleVersion: sample.targetVersion, batchRequestId: crypto.randomUUID() } });
  }
  if (!items.length || items.length > 100) throw new Error('请选择1–100节可制作的课次');
  return items;
}
async function runItem(db, p, clientFactory, runtime = {}) {
  const s = await planner.read(db, p), proposal = s.session?.content?.proposal;
  if (proposal?.batchRequestId === p.batchRequestId && p.batchRequestId) return { proposalId: proposal.id, reused: true };
  const sample = await planner.read(db, { notebookId: p.notebookId, lessonNumber: p.sampleLessonNumber });
  if (!sampleReady(sample) || sample.targetVersion !== p.sampleVersion) throw new Error('样片已变化，批量停止；请刷新并重新选择待制作课次');
  if (sampleReady(s) || freshCandidate(s)) throw new Error('本节已有确认方案或候选，保留已有内容');
  if (s.sourceVersion !== p.sourceVersion || s.targetVersion !== p.targetVersion || (s.session ? version(s.session) : null) !== p.sessionVersion) throw new Error('本节来源或方案已变化，请刷新清单');
  const sampleStyle = { durationSec: sample.target.content._introPackage.durationSec,
    methods: sample.target.content._introPackage.shots.map(s => ({ method: s.method, seconds: s.seconds })) };
  const result = await planner.chat(db, { ...p, sampleStyle }, await clientFactory(), runtime);
  return { proposalId: result.proposal.id, candidateOnly: true };
}
module.exports = { course, prepare, runItem };
