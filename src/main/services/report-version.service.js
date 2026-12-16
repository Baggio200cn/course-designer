'use strict';
const {version}=require('./artifact-revision.service');
const {isDeepStrictEqual:same}=require('node:util');
const normalized=data=>JSON.parse(JSON.stringify(data));
function reference(a){
  return a?{artifactId:a.id,version:version(a)}:{};
}
function check(a,p){
  if(!a||Number(a.notebookId)!==Number(p.notebookId)||a.type!=='implementation_report'||a.stage!=='report'||a.status==='deleted'||
    !p.expectedRevision||Number(a.id)!==Number(p.artifactId)||version(a)!==p.expectedRevision)
    throw Error('报告已变化或缺少版本，请重新读取当前报告后核对。');
}
async function readBack(db,notebookId,id,content,confirmed){
  const persisted=await db.getArtifactById(id);
  if(!persisted||persisted.status==='deleted'||persisted.type!=='implementation_report'||persisted.stage!=='report'||
     Number(persisted.notebookId)!==Number(notebookId)||Number(persisted.id)!==Number(id)||
     !!persisted.confirmed!==confirmed||!same(persisted.content,normalized(content)))
     throw Error('报告保存状态待核，未读回相同内容，请刷新当前报告。');
  return {...reference(persisted),verified:true,confirmed};
}
module.exports={reference,check,readBack};
