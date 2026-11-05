'use strict';
const crypto = require('crypto');
const planner = require('./micro-planner.service');
const { version } = require('./artifact-revision.service');
const freshCandidate = s => [s.session?.content?.proposal, s.session?.content?.draft?.plan ? null : s.session?.content?.draft].some(d =>
  d?.id && !d.appliedArtifactId && d.sourceVersion === s.sourceVersion && d.targetVersion === s.targetVersion);
const hasExistingWork=s=>Boolean(s.target?.confirmed || s.target?.content?._introPackage || s.target?.content?.storyboard?.length ||
  s.target?.content?.narrationScript || s.session?.content?.proposal?.plan || s.session?.content?.draft?.id);
const sampleReady = s => Boolean(s.sources.every(x=>x.usable) && !freshCandidate(s) && s.target?.confirmed && s.target.status === 'confirmed' && !s.target.dirty
  && s.target.content?._introPackage?.sourceVersion === s.sourceVersion);
async function course(db, p) {
  const rows = await require('../ipc/v2/autopath.handlers').scheduleRows(db, Number(p.notebookId));
  // read performs tenant/ownership validation even when there are no schedule rows.
  const snapshot = { notebook: await db.getNotebookById(Number(p.notebookId)), artifacts: await db.getArtifactsByNotebook(Number(p.notebookId)) };
  const first = await planner.read(db, { notebookId: p.notebookId, lessonNumber: 1 }, snapshot);
  const lessons = [], plans=new Map();
  for (const row of rows) {
    const s = await planner.read(db, { notebookId: p.notebookId, lessonNumber: Number(row.session) }, snapshot);
    const sources=s.sources.map(({type,label,state,usable})=>({type,label,state,usable}));
    const missing = sources.filter(x=>!x.usable).map(x=>x.label);
    const hasCandidate = Boolean(freshCandidate(s));
    const confirmed = sampleReady(s);
    const proposal=s.session?.content?.proposal;
    const saved=s.target?.content?._introPackage;
    const currentSaved=Boolean(saved && saved.sourceVersion===s.sourceVersion && !s.target.dirty);
    const plan=hasCandidate && proposal?.sourceVersion===s.sourceVersion && proposal.targetVersion===s.targetVersion && !proposal.appliedArtifactId ? proposal.plan : currentSaved ? saved : null;
    if(plan) plans.set(s.lessonNumber,{content:{_introPackage:plan}});
    lessons.push({ lessonNumber: s.lessonNumber, topic: row.topic || row.content || row.chapterTitle || `第${s.lessonNumber}节`,
      missing,sources,hasCandidate,confirmed,eligible:!missing.length && !hasExistingWork(s),
      shots:(Array.isArray(plan?.shots)?plan.shots:[]).filter(Boolean).map(({id,seconds,method,narration,visual})=>({id,seconds,method,narration,visual})),
      sourceVersion: s.sourceVersion, targetVersion: s.targetVersion, sessionVersion: s.session ? version(s.session) : null,
      durationSec: s.target?.content?._introPackage?.durationSec || null,
      reason: missing.length ? `待确认：${missing.join('、')}` : confirmed ? '已确认，保留' : hasCandidate ? '已有候选，待审阅' : currentSaved ? '已保存草稿，待确认' :
        hasExistingWork(s) ? '已有片头稿，请在本节复核或修订' : '可以制作候选' });
  }
  const echoes=require('./course-lesson-contrast').crossLessonFindings('video',plans);
  return { courseName: first.notebook.name, lessons:lessons.map(l=>({...l,openingNotes:(echoes.get(l.lessonNumber)||[]).map(f=>f.detail)})) };
}
async function selectBatch(db, p) {
  const sample = await planner.read(db, { notebookId: p.notebookId, lessonNumber: p.sampleLessonNumber });
  if (!sampleReady(sample) || sample.targetVersion !== p.sampleVersion) throw new Error('请先确认一节样片方案；样片已变化时请刷新批量清单');
  planner.validatePlan(sample.target.content._introPackage,sample,sample.target.content._introPackage.durationSec);
  if (typeof p.brief !== 'string' || !p.brief.trim() || p.brief.length > 2000) throw new Error('请填写整课共用的表达要求（最多2000字）');
  const overview = await course(db, p);
  if (!Array.isArray(p.items) || !p.items.length || p.items.length>100) throw Error('请选择1–100节课次');
  const items=[],skipped=[],seen=new Set();
  for (const input of (Array.isArray(p.items) ? p.items : [])) {
    const ln = Number(input.lessonNumber), row = overview.lessons.find(x => x.lessonNumber === ln);
    if (seen.has(ln)) continue;
    seen.add(ln);
    if (!Number.isSafeInteger(ln) || ln<1) throw Error('课次编号无效');
    if (!row?.eligible || ln===sample.lessonNumber) {skipped.push({lessonNumber:ln,reason:row?.reason||'不在进度表内'});continue;}
    if (row.sourceVersion !== input.sourceVersion || row.targetVersion !== input.targetVersion || row.sessionVersion !== input.sessionVersion) {
      skipped.push({lessonNumber:ln,reason:'选择后本节已变化，请刷新'});continue;
    }
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > 800) throw new Error('逐节要求最多800字');
    items.push({ lessonNumber: ln, payload: { mode: 'plan', durationSec: sample.target.content._introPackage.durationSec,
      message: [p.brief.trim(), note].filter(Boolean).join('\n'), sourceVersion: row.sourceVersion,
      sessionVersion: row.sessionVersion, targetVersion: row.targetVersion, sampleLessonNumber: sample.lessonNumber,
      sampleVersion: sample.targetVersion, batchRequestId: crypto.randomUUID() } });
  }
  if (!items.length) throw Error(skipped.map(x=>'第'+x.lessonNumber+'节不能加入：'+x.reason).join('；'));
  return {items,skipped};
}
async function prepare(db,p) { return (await selectBatch(db,p)).items; }
async function selectedExport(db,p) {
  const id=Number(p.notebookId), inputs=p.exportLessons;
  if (!Number.isSafeInteger(id)||id<1 || !Array.isArray(inputs)||!inputs.length||inputs.length>100) throw Error('请选择1–100节已确认片头');
  const notebook=await db.getNotebookById(id);
  if (!notebook) throw Error('课程不存在或无权访问');
  const artifacts=await db.getArtifactsByNotebook(id);
  const rows=await require('../ipc/v2/autopath.handlers').scheduleRows(db,id);
  const snapshot={notebook,artifacts},seen=new Set(),states=[],skipped=[];
  for(const input of inputs) {
    const ln=Number(input?.lessonNumber);
    if(!Number.isSafeInteger(ln)||ln<1) throw Error('课次编号无效');
    if(seen.has(ln)) continue;
    seen.add(ln);
    const s=await planner.read(db,{notebookId:id,lessonNumber:ln},snapshot);
    if(!rows.some(r=>Number(r.session)===ln)||!sampleReady(s)||s.sourceVersion!==input.sourceVersion || s.targetVersion!==input.targetVersion) {
      skipped.push({lessonNumber:ln,reason:'选中后本节、上游或候选发生变化，请复核后重新勾选'});continue;
    }
    const plan=s.target.content._introPackage;
    try { planner.validatePlan(plan,s,plan.durationSec); }
    catch(e) { skipped.push({lessonNumber:ln,reason:'制作包待修订：'+e.message});continue; }
    const {courseName,slideCards,sources}=planner.publicState(s);
    states.push({notebookId:id,lessonNumber:ln,courseName,sourceVersion:s.sourceVersion,slideCards,
      sources:sources.map(({preview,previewTruncated,...source})=>source),
      currentPlan:{_introPackage:s.target.content._introPackage}});
  }
  return {states,skipped};
}
async function runItem(db, p, clientFactory, runtime = {}) {
  const s = await planner.read(db, p), proposal = s.session?.content?.proposal;
  if (proposal?.batchRequestId === p.batchRequestId && p.batchRequestId && proposal.sourceVersion===s.sourceVersion && proposal.targetVersion===s.targetVersion) return { proposalId: proposal.id, reused: true };
  const sample = await planner.read(db, { notebookId: p.notebookId, lessonNumber: p.sampleLessonNumber });
  if (!sampleReady(sample) || sample.targetVersion !== p.sampleVersion) throw new Error('样片已变化，批量停止；请刷新并重新选择待制作课次');
  if (s.sources.some(x=>!x.usable)) throw new Error('本节上游待确认：'+s.sources.filter(x=>!x.usable).map(x=>x.label).join('、'));
  if (s.sourceVersion !== p.sourceVersion || s.targetVersion !== p.targetVersion || (s.session ? version(s.session) : null) !== p.sessionVersion) throw new Error('本节来源或方案已变化，请刷新清单');
  if (hasExistingWork(s)) throw new Error('本节已有草稿、候选或确认方案，保留已有内容');
  const sampleStyle = { durationSec: sample.target.content._introPackage.durationSec,
    methods: sample.target.content._introPackage.shots.map(s => ({ method: s.method, seconds: s.seconds })) };
  const result = await planner.chat(db, { ...p, sampleStyle }, await clientFactory(), runtime);
  return { proposalId: result.proposal.id, candidateOnly: true };
}
module.exports = { course, prepare, selectBatch, selectedExport, runItem };
