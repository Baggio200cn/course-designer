'use strict';
// Only the auxiliary file can fail here. Never undo a teacher's successful confirmation.
const {signal}=require('./quality-signal.service');
const warning='课程内容已确认，文件归档未完成。请在课程库中重新归档，无需再次确认。';
async function afterConfirmation(options){
  try {
    const result=await require('./auto-archive.service').archiveConfirmedArtifact(options);
    if(result?.ok===true) return {archived:true};
  } catch {
    // Keep internal paths, credentials and database details out of the response.
  }
  signal('archive_failure',options.stage);
  return {archived:false,warning};
}
async function afterBatch(db,notebookId,stage,items){
  const archiveFailures=[];
  for(const item of items){
    const artifactId=Number(item.artifactId);
    const receipt=await afterConfirmation({db,notebookId,stage,artifactId});
    if(!receipt.archived)archiveFailures.push(artifactId);
  }
  return {archived:archiveFailures.length===0,archiveFailures,
    ...(archiveFailures.length?{warning:archiveFailures.length+' 份文件归档未完成。请在课程库重新归档，已确认的内容不受影响。'}:{})};
}
module.exports={afterConfirmation,afterBatch};
