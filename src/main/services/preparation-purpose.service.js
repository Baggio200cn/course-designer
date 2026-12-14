'use strict';
const {deriveTags,PURPOSE_TAGS}=require('./material-library.service');
const {chunksOf}=require('./material-understanding.service');
const {evidenceKind,nonTextUrl}=require('../../shared/blueprint-evidence');
const {fingerprint}=require('./course-material-write.service');
const classification=require('./material-classification.service');
const allowed=new Set(PURPOSE_TAGS.map(t=>t.key));

function evidenceFor(material) {
  if(nonTextUrl(material.sourceUrl || material.webProvenance?.sourceUrl) ||
      material.materialIntakeReview?.excluded || material.webProvenance?.classification==='industry-context' ||
      !deriveTags(material).includes('content')) return [];
  const excluded=new Set((material.materialUnderstanding?.exclusions||[]).map(x=>x.chunkHash));
  return chunksOf(material).chunks.filter(source=>!excluded.has(source.chunkHash)&&evidenceKind(source)!=='video-page')
    .map(source=>({source:material.selection?.code?{...source,scopeOnly:true}:source,name:material.fileName}));
}
function usable(m) { return evidenceFor(m).some(x=>evidenceKind(x.source)==='excerpt'); }
function blocker(materials){
  const names=materials.filter(m=>!m.materialIntakeReview?.excluded).slice(0,3).map(m=>m.fileName).join('、');
  return '请先在备课助手中采用至少一份可核对的文字资料。'+(names?'请与备课助手核对「'+names+'」的用途，并确认最新交接。':'请上传有正文的资料。')+'目录、视频标题和版权信息只提供选题线索。';
}

// Permit refreshing an old signature only if restoring the signed tags recreates
// its exact fingerprint. Changed text, lesson scope and exclusions require review.
function tagsOnly(materials,handoff){
  if(!handoff?.fingerprint || handoff.plan) return false;
  const tags=new Map((handoff.sources||[]).map(s=>[String(s.id),s.tags]));
  return fingerprint(materials.map(m=>tags.has(String(m.id))?{...m,tags:tags.get(String(m.id))}:m))===handoff.fingerprint;
}
function inspect(c){
  const materials=c.notebook.courseMaterials||[];
  const item=c.turns.at(-1);
  const signed=c.prep?.content?.preparationHandoff;
  if(!materials.length || item?.content?.result?.work || signed?.plan) return null;
  const rows=materials.filter(m=>m.id!=null && !m.materialIntakeReview?.excluded && !m.generatedPrepKind).map(m=>{
    const tags=deriveTags(m);
    const canTeach=usable({...m,tags:['content']});
    const hint=deriveTags({...m,tags:undefined});
    const background=m.webProvenance?.classification==='industry-context';
    const advice=item?.content.stamp===c.stamp && !tags.length &&
      item.content.result?.purposeSuggestions?.find(x=>x.id===String(m.id));
    const proposed=advice ? [...new Set(advice.purposes.filter(t=>allowed.has(t)))] : hint;
    const suggestion=(tags.length?tags:proposed).filter(t=>(t!=='content'||canTeach)&&(!background||['style','example'].includes(t)));
    return {id:m.id,name:m.fileName,tags,canTeach,purposes:suggestion,background,
      reason:background?'仅作背景参考':!canTeach?'没有可用于排课的文字片段':tags.length?'沿用当前资料用途':advice?.reason || (hint.length?'根据资料类型初判':'有可核对的正文，需结合课程目标判断')};
  });
  const mismatch=!!signed && signed.fingerprint!==c.basis;
  const canRevise=!!(signed && item?.content.confirmedId && item.content.confirmedId===c.prep?.id &&
    item.content.status==='ready' && item.metadata?.confirmation?.handoff?.targetVersion===require('./artifact-revision.service').version(c.prep) &&
    (!mismatch || tagsOnly(materials,signed)));
  const renew=canRevise && (mismatch || !materials.some(usable));
  return {rows,basis:c.basis,canRevise,renew,mismatch,ready:materials.some(usable),
    scheduleFingerprint:classification.scheduleBasis(c.artifacts).scheduleFingerprint};
}
function apply(c,decision,review){
  if(!review || decision.basis!==c.basis || !Array.isArray(decision.rows) || decision.rows.length!==review.rows.length)
    throw Error('资料已更新，请重新核对用途。');
  classification.assertSchedule(c.artifacts,decision.scheduleFingerprint);
  const changes=new Map();
  for(const [i,row] of review.rows.entries()){
    const choice=decision.rows[i];
    const tags=choice?.purposes;
    if(choice?.id!==row.id || changes.has(row.id) || !Array.isArray(tags) || !tags.length ||
       new Set(tags).size!==tags.length || tags.some(t=>!allowed.has(t)) ||
       (tags.includes('content')&&!row.canTeach) || (row.background && tags.some(t=>!['style','example'].includes(t))))
      throw Error('请与备课助手明确「'+row.name+'」的用途，不能把背景或无正文的资料作为教学正文。');
    changes.set(row.id,tags);
  }
  const next=c.notebook.courseMaterials.map(m=>changes.has(m.id)?{...m,tags:changes.get(m.id)}:m);
  if ((c.turns.at(-1)?.content.result.points||[]).some(p=>changes.has(p.materialId)&&!changes.get(p.materialId).includes('content')))
    throw Error('已有知识点引用了这份正文，请先与助手调整相应知识点的依据。');
  if(!next.some(usable)) throw Error(blocker(next));
  return next;
}
module.exports={inspect,apply,evidenceFor,usable,blocker};
