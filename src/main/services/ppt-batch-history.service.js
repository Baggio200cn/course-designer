'use strict';
const fs=require('fs');
const path=require('path');
const crypto=require('crypto');
const {version}=require('./artifact-revision.service');

// A recovery copy, never a new current PPT artifact. Keep all page fields,
// source identity and image paths, not merely the visible outline text.
async function preservePptBatchHistory({db,notebook,artifact,scope}) {
  if (!scope?.artifactId) return null;
  if (!artifact || Number(artifact.id)!==scope.artifactId || Number(artifact.notebookId)!==scope.notebookId || version(artifact)!==scope.targetVersion)
    throw Error('课件候选的目标版本已变化，无法留存一致旧稿；未覆盖原稿。');
  const source=JSON.stringify(artifact);
  const sha256=crypto.createHash('sha256').update(source).digest('hex');
  const stageDir=await require('./workspace-dir.service').ensureStageDir({db,courseName:notebook.name,stage:'ppt'});
  const dir=path.join(stageDir,'.history',String(scope.notebookId));
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,`lesson-${scope.lessonNumber}-artifact-${artifact.id}-${sha256}.json`);
  const snapshot={schemaVersion:1,kind:'ppt-batch-history',notebookId:scope.notebookId,lessonNumber:scope.lessonNumber,
    artifactId:artifact.id,revision:scope.targetVersion,sha256,savedAt:new Date().toISOString(),artifact:JSON.parse(source)};
  let fd;
  try {
    fd=fs.openSync(file,'wx',0o600);
    fs.writeFileSync(fd,JSON.stringify(snapshot,null,2),'utf8');
    fs.fsyncSync(fd);
  } catch(e) {if(e.code!=='EEXIST')throw Error(`旧课件快照未成功保存，未覆盖原稿：${e.message}`);}
  finally {if(fd!==undefined)fs.closeSync(fd);}
  const stored=JSON.parse(fs.readFileSync(file,'utf8'));
  if(stored.kind!=='ppt-batch-history' || stored.revision!==scope.targetVersion ||
    crypto.createHash('sha256').update(JSON.stringify(stored.artifact)).digest('hex')!==sha256)
    throw Error('旧课件快照读回校验失败，未覆盖原稿。');
  return {path:file,sha256,revision:scope.targetVersion,artifactId:artifact.id};
}
module.exports={preservePptBatchHistory};
