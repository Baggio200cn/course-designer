'use strict';
const {version}=require('./artifact-revision.service');
const {isArtifactConfirmed}=require('../v2/contracts');
const {getArtifactLessonNumber}=require('../v2/artifact-lesson');
// Executed inside the persistence transaction; input is a server-generated scope,
// not a declaration that a teacher has approved the newly generated pages.
function assertPptBatchScope(artifacts,item,scope) {
  const fail=()=>{throw Error('课件候选的教学设计或目标版本已变化，未覆盖原稿；请刷新后审阅。');};
  if(!scope || !Number.isSafeInteger(scope.notebookId) || !Number.isSafeInteger(scope.lessonNumber) || scope.lessonNumber<1 ||
    Number(item.notebookId)!==scope.notebookId || item.type!=='ppt_outline' || item.stage!=='ppt' ||
    (item.confirmed===true)!==(scope.confirmOnly===true) ||
    getArtifactLessonNumber(item)!==scope.lessonNumber || typeof scope.designVersion!=='string')fail();
  const own=(artifacts||[]).filter(a=>a.status!=='deleted' && Number(a.notebookId)===scope.notebookId && getArtifactLessonNumber(a)===scope.lessonNumber);
  const design=own.filter(a=>a.type==='design_doc' && a.stage==='design').sort((a,b)=>{
    const ta=Date.parse(a.createdAt)||0,tb=Date.parse(b.createdAt)||0;
    return tb-ta || Number(b.id)-Number(a.id);
  })[0];
  if(!design || Number(design.id)!==scope.designId || !isArtifactConfirmed(design) || design.dirty || version(design)!==scope.designVersion)fail();
  const current=own.filter(a=>a.type==='ppt_outline' && a.stage==='ppt').sort((a,b)=>Number(b.id)-Number(a.id))[0] || null;
  if(scope.artifactId==null){if(current || scope.targetVersion!==null || scope.confirmOnly===true)fail();}
  else if(!current || Number(current.id)!==scope.artifactId || Number(item.id)!==scope.artifactId || version(current)!==scope.targetVersion)fail();
  if(scope.confirmOnly===true && (isArtifactConfirmed(current) ||
    Number(current.metadata?.designId || current.metadata?.lessonContext?.designId)!==scope.designId))fail();
}
module.exports={assertPptBatchScope};
