'use strict';
const assert=require('node:assert/strict');
const svc=require('../src/main/services/auto-archive.service');
const {afterConfirmation,afterBatch}=require('../src/main/services/confirmation-archive.service');
(async()=>{
 const original=svc.archiveConfirmedArtifact, warn=console.warn,events=[],seen=[];
 try{
  console.warn=msg=>events.push(msg);
  let pending=0;
  svc.archiveConfirmedArtifact=async({artifactId})=>{
   pending++;
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(pending--,1);
   seen.push(artifactId);
   if(artifactId===2)throw Error('internal.path');
   if(artifactId===3)return {ok:false,error:'/opt/yuke'};
   return {ok:true};
  };
  const stage='schedule';
  assert.deepEqual(await afterConfirmation({stage,artifactId:1}),{archived:true});
  const response=await afterBatch({},1,stage,[1,2,3,4].map(artifactId=>({artifactId})));
  assert.deepEqual(seen,[1,1,2,3,4]);
  assert.deepEqual(response.archiveFailures,[2,3]);
  assert.equal(response.archived,false);
  assert.match(response.warning,/重新归档/);
  assert.doesNotMatch(JSON.stringify(response),/opt|internal/);
  assert.deepEqual(events,['[course-check] archive_failure schedule','[course-check] archive_failure schedule']);
  console.log('PASS waited for archives, failures stay separate, batch completes, no path disclosure');
 }finally{console.warn=warn;svc.archiveConfirmedArtifact=original;}
})().catch(error=>{console.error(error);process.exitCode=1;});
