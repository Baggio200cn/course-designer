'use strict';

const { chunksOf } = require('./material-understanding.service');
const { deriveTags } = require('./material-library.service');
const { evidenceKind } = require('../../shared/blueprint-evidence');
const { materialRevision } = require('./material-version.service');
const { version } = require('./artifact-revision.service');
const { fingerprint, withNotebookLock } = require('./course-material-write.service');
const contract = require('./teaching-plan-contract.service');

function indexMaterials(materials) {
  const counts = new Map();
  for (const m of materials) counts.set(String(m.id), (counts.get(String(m.id)) || 0) + 1);
  const index = [];
  for (const m of materials) {
    if (m.id == null || counts.get(String(m.id)) !== 1 || m.materialIntakeReview?.excluded || m.selection?.code) continue;
    const usage = deriveTags(m).includes('content') ? 'content' : 'background';
    const revision = materialRevision(m);
    for (const c of chunksOf(m).chunks) {
      if (evidenceKind({excerpt:c.excerpt, url:m.sourceUrl || m.webProvenance?.sourceUrl}) !== 'excerpt') continue;
      if (m.materialUnderstanding?.exclusions?.some(x => x.locator === c.locator && x.chunkHash === c.chunkHash)) continue;
      index.push({materialId:String(m.id),materialName:m.fileName || m.name || '',materialRevision:revision,usage,
        locator:c.locator,chunkHash:c.chunkHash,excerpt:c.excerpt});
    }
  }
  return index;
}

function inspect(point, index) {
  const previous = point.source || null;
  const base = {id:point.id,title:point.title,objective:point.objective,previous,sourceNote:point.sourceNote || '',options:[],suggested:null};
  if (point.sourceKind === 'teacher-design') return {...base,status:'teacher'};
  const candidates = index.filter(c => c.materialId === String(previous?.materialId) &&
    (point.disposition !== 'required' || c.usage === 'content'));
  const identical = candidates.filter(c => c.chunkHash === previous?.chunkHash && (!previous?.excerpt || c.excerpt === previous.excerpt));
  const located = candidates.filter(c => c.locator === previous?.locator);
  const exact = identical.find(c => c.locator === previous?.locator);
  const suggested = exact || (identical.length === 1 ? identical[0] : null);
  const options = [...new Set([...identical,...located])].slice(0,12);
  return {...base,status:exact?'unchanged':suggested?'moved':options.length?'changed':'missing',suggested,options};
}

function pointKey(p) {
  return require('node:crypto').createHash('sha256').update(JSON.stringify([p.id,p.title,p.objective,p.sourceKind,p.source?.materialId,p.source?.locator,p.source?.chunkHash])).digest('hex');
}

function contentKey(art) {
  return require('./material-version.service').revision([art.content,art.confirmed,art.confirmedAt || null]);
}

function lessonVersion(art, session) {
  const base = art.metadata?.sourceReviewBase;
  if (!base || base.contentKey !== contentKey(art)) return version(art);
  return art.metadata.lessonSourceReviews?.[session]?.bindingVersion || base.version;
}

function reviewedLesson(art, session) {
  const basis = contract.basisForLesson(art.content.teachingPlan,session);
  if (!basis) throw Error('蓝图中没有此课次。');
  const overrides = art.metadata?.lessonSourceReviews?.[session]?.sources || [];
  const points = basis.points.map(point => {
    const choice = overrides.find(r => r.pointKey === pointKey(point));
    return choice ? {...point,source:choice.source,...(choice.materialName ? {sourceName:choice.materialName} : {})} : point;
  });
  // A source override replaces a citation only. Keep the teacher's latest
  // lesson-level edits, including historical rows saved outside teachingPlan.
  const row=art.content.schedule?.find(r=>Number(r.session)===Number(session));
  const overridesByRow=Object.fromEntries(['goal','keyPoints','difficulties']
    .filter(k=>typeof row?.[k]==='string'&&row[k].trim()).map(k=>[k,row[k].trim()]));
  return {...basis,...overridesByRow,points};
}

function readVerifiedLesson(art, materials, session, index = indexMaterials(materials)) {
  const lesson = reviewedLesson(art,session);
  lesson.points = lesson.points.map(p => {
    for(const source of p.additionalSources||[]){
      if(inspect({...p,source},index).status!=='unchanged')
        throw Object.assign(Error('第 '+session+' 节补充依据已变化，请核对 '+p.title+' '+source.locator),{code:'STALE_SOURCES'});
    }
    const result = inspect(p,index);
    if (result.status === 'teacher') return p;
    if (result.status !== 'unchanged') throw Object.assign(Error('第 '+session+' 节的备课资料已变更，请在本节核对变更：'+p.title),{code:'STALE_SOURCES'});
    const { materialId, materialRevision, locator, chunkHash, excerpt, usage } = result.suggested;
    return {...p,source:{materialId,materialRevision,locator,chunkHash,excerpt,usage}};
  });
  const row = art.content.schedule.find(r => Number(r.session) === session);
  return {...lesson,...Object.fromEntries(['goal','keyPoints','difficulties'].filter(k=>row?.[k]).map(k=>[k,row[k]]))};
}

function validateCourse(art, materials) {
  const plan = art.content.teachingPlan;
  if (!art.metadata?.lessonSourceReviews && fingerprint(materials) === plan.sourceFingerprint) {
    return contract.bindToSchedule(materials,art.content,plan);
  }
  const index = indexMaterials(materials);
  const bySession = Object.fromEntries(plan.lessons.map(l => [l.session,readVerifiedLesson(art,materials,l.session,index).points]));
  const used = new Map(Object.values(bySession).flat().map(p=>[p.id,p]));
  const points = plan.points.map(p => {
    if (used.has(p.id)) return used.get(p.id);
    if (p.sourceKind === 'teacher-design') return p;
    const candidate = inspect(p,index);
    if (candidate.status !== 'unchanged') throw Object.assign(Error('请核对未排入课次的知识点依据：'+p.title),{code:'STALE_SOURCES'});
    return {...p,source:candidate.suggested};
  });
  const normalized = contract.bindToSchedule(materials,art.content,{...plan, sourceFingerprint:fingerprint(materials),points});
  return {...normalized,lessonSourcePoints:bySession};
}

async function reviewSources(db, { notebookId, artifactId, sourceReview }) {
  const { action, session } = sourceReview || {};
  if (!['preview','search','apply'].includes(action) || !Number.isSafeInteger(session) || session < 1) throw Error('资料核对操作或课次无效。');
  return withNotebookLock(db, notebookId, async () => {
    const notebook = await db.getNotebookById(notebookId);
    const art = contract.latestBlueprint(await db.listArtifacts({notebookId,type:'schedule_table'}));
    const plan = art?.content?.teachingPlan;
    if (!notebook || Number(art?.notebookId) !== notebookId || art?.id !== artifactId || !Array.isArray(plan?.points) || !plan.points.length) {
      throw Error('没有可核对的本课程蓝图，或蓝图已替换。');
    }
    const materials = notebook.courseMaterials || [];
    const current = {artifactId,version:version(art),sourceFingerprint:fingerprint(materials)};
    if (action !== 'preview' && (sourceReview.version !== current.version || sourceReview.sourceFingerprint !== current.sourceFingerprint)) throw Error('课程蓝图或资料已变化，请重新核对。');
    const index = indexMaterials(materials);
    const originals = reviewedLesson(art,session).points;
    const points = originals.map(p => inspect(p,index));
    const needsReview = points.some(p => !['unchanged','teacher'].includes(p.status));
    if (action === 'preview') return {...current,needsReview,points};
    if (action === 'search') {
      const point = originals.find(p => p.id === sourceReview.pointId);
      const query = sourceReview.query ?? '';
      const offset = sourceReview.offset ?? 0;
      if (!point || point.sourceKind === 'teacher-design' || typeof query !== 'string' || query.length > 300 || !Number.isSafeInteger(offset) || offset < 0) throw Error('检索参数无效。');
      const keywords = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
      const matches = index.filter(c => (point.disposition !== 'required' || c.usage === 'content') &&
        keywords.every(s => (c.materialName+' '+c.excerpt).toLocaleLowerCase().includes(s)));
      return {...current,options:matches.slice(offset,offset+20),total:matches.length};
    }
    const decisions = sourceReview.decisions;
    if (!Array.isArray(decisions) || decisions.length !== points.length) throw Error('请逐项核对全部知识点及出处。');
    const choices = new Map(decisions.map(d => [d?.pointId,d]));
    if (choices.size !== points.length) throw Error('核对记录包含重复知识点。');
    const updatedPoints = originals.map(p => {
      const d = choices.get(p.id);
      if (!d) throw Error('缺少知识点的核对记录。');
      if (p.sourceKind === 'teacher-design') {
        if (d.teacherDesign !== true || d.source) throw Error('请核对教师设计说明。');
        return p;
      }
      const s=d.source;
      const found = index.filter(c => c.materialId === String(s?.materialId) && c.locator === s?.locator && c.chunkHash === s?.chunkHash &&
        (p.disposition !== 'required' || c.usage === 'content'));
      if (d.teacherDesign || found.length !== 1) throw Error('该知识点的来源缺少有效正文或已发生变化，请重新选择。');
      const {materialId,materialRevision,locator,chunkHash,excerpt,usage}=found[0];
      return {...p,sourceName:found[0].materialName,source:{materialId,materialRevision,locator,chunkHash,excerpt,usage}};
    });
    const metadata = {...art.metadata};
    const oldVersion = lessonVersion(art, session);
    if (metadata.sourceReviewBase?.contentKey !== contentKey(art)) {
      metadata.sourceReviewBase = {contentKey:contentKey(art),version:current.version};
      // Preserve prior evidence choices but start their revision baselines from the current schedule.
      metadata.lessonSourceReviews = Object.fromEntries(Object.entries(metadata.lessonSourceReviews || {}).map(([n,r])=>[n,{...r,bindingVersion:null}]));
    }
    const changedIds = updatedPoints.filter((p,i)=>p.source?.materialId !== originals[i].source?.materialId ||
      p.source?.chunkHash !== originals[i].source?.chunkHash || p.source?.locator !== originals[i].source?.locator).map(p=>p.id);
    const changed=changedIds.length>0;
    const sourceRecord = {changedPointIds:changedIds,reviewedAt:new Date().toISOString(),fromVersion:current.version,sourceFingerprint:current.sourceFingerprint,
      bindingVersion:changed ? require('./material-version.service').revision([oldVersion,session,updatedPoints.map(p=>p.source)]) : oldVersion,
      sources:updatedPoints.filter(p => p.sourceKind === 'material').map(p=>({pointKey:pointKey(plan.points.find(base=>base.id===p.id)),materialName:p.sourceName,source:p.source}))};
    metadata.lessonSourceReviews = {...metadata.lessonSourceReviews,[session]:sourceRecord};
    readVerifiedLesson({...art,metadata}, materials, session,index);
    await db.updateArtifact(artifactId,{metadata},{expectedRevision:current.version});
    if (changed) {
      await db.markDownstreamDirty(notebookId,'schedule','lesson-source-reviewed',[session]);
    }
    const saved = await db.getArtifactById(artifactId);
    return {artifactId,version:version(saved),sourceFingerprint:current.sourceFingerprint,reviewed:updatedPoints.length};
  });
}
module.exports = { reviewSources, reviewedLesson, readVerifiedLesson, validateCourse, lessonVersion };
