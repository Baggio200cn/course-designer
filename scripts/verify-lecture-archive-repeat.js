'use strict';
// Local-only PGlite and two actual Word documents, written to the same course library slot.
process.env.YUKE_PG_URL='pglite://memory';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-lecture-pair-'));
require('../src/main/host/electron').__setHost({app:{getPath:()=>dir,isPackaged:false}});
const pg=require('../src/main/database/pg/client');
const Pg=require('../src/main/database/db-pg');
const {version}=require('../src/main/services/artifact-revision.service');
const {afterConfirmation}=require('../src/main/services/confirmation-archive.service');
const ws=require('../src/main/services/workspace-dir.service');
const {listCourseLibrary}=require('../src/main/services/auto-archive.service');
const db=Pg.fromTenant('archive-repeat-fixture');
const docx=require('jszip');
async function run(){
  const nb=await db.createNotebook({name:'归档复核合成课程',minutesPerHour:45});
  await ws.setRoot(db,dir);
  assert.equal(await ws.getRoot(db),dir);
  const markers=['甲稿只讲面料','乙稿补充针法对照'];
  const results=[];
  for(const [i,marker] of markers.entries()){
    const script=marker+'。今天用两块没有标签的样布做比较。先摸一摸布料，再沿两个方向轻轻拉伸，记录回弹和边缘变化。请同桌交换样布，按相同的步骤再试一次。两个人的判断一致吗？如果结果不同，先比较用力大小和取样方向，再把选择的理由写进记录表。下课前提交样片、观察表和一次修正说明。';
    const item=await db.createArtifact({notebookId:nb.id,stage:'lecture',type:'lecture_final',title:'课堂讲稿',
      confirmed:true,status:'confirmed',version:i+1,metadata:{lessonNumber:1},content:{topic:'材料对照',finalScript:script}});
    const before=version(await db.getArtifactById(item.id));
    const result=await afterConfirmation({db,stage:'lecture',notebookId:nb.id,artifactId:item.id});
    assert.equal(result.archived,true);
    const {rows}=await pg.query('SELECT artifact_id,storage_path FROM course_archive_files WHERE tenant=$1 AND notebook_id=$2',[db.tenant,nb.id]);
    assert.equal(rows.length,1);
    const row=rows[0];assert.equal(Number(row.artifact_id),Number(item.id));
    assert(row.storage_path.startsWith(dir+path.sep));
    const file=fs.readFileSync(row.storage_path);
    const zip=await docx.loadAsync(file,{checkCRC32:true});
    const xml=await zip.file('word/document.xml').async('string');
    assert(xml.includes(marker)&&!xml.includes(markers[1-i]));
    const fresh=await db.getArtifactById(Number(row.artifact_id));
    assert.equal(fresh.content.finalScript,script);assert.equal(fresh.version,i+1);
    assert.equal(version(fresh),before);
    const stage=(await listCourseLibrary({db,notebookId:nb.id})).stages.find(s=>s.stage==='lecture');
    const entry=stage.files.find(f=>f.path===row.storage_path);
    assert.equal(entry?.archived,true);
    assert.equal(Number(entry?.artifactId),Number(item.id),'library must point at registered revision');
    results.push({round:i+1,file:path.basename(row.storage_path),bytes:file.length,sha256:hash(file),
      version:fresh.version,artifactHash:before,registered:true,libraryMatches:true,readBack:true,previousAbsent:true});
  }
  assert.equal(results[0].file,results[1].file);
  assert.notEqual(results[0].artifactHash,results[1].artifactHash);
  assert.notEqual(results[0].sha256,results[1].sha256);
  // Outdated ownership or ambiguous pre-registry history must never appear verified.
  const bind=[db.tenant,nb.id];
  for(const statement of [
    'UPDATE course_archive_files SET artifact_id=0 WHERE tenant=$1 AND notebook_id=$2',
    'DELETE FROM course_archive_files WHERE tenant=$1 AND notebook_id=$2'
  ]){
    await pg.query(statement,bind);
    const lesson=(await listCourseLibrary({db,notebookId:nb.id})).stages.find(s=>s.stage==='lecture');
    assert.equal(lesson.files.length,1);
    const [slot]=lesson.files;
    assert(slot.versionPending&&!slot.archived&&!slot.external&&!slot.artifactId);
    assert(lesson.missing[0].versionPending);
  }
  console.log(JSON.stringify({mismatchProtected:true,legacyDuplicateProtected:true,local:'PGlite',providerCalls:0,results},null,2));
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  await pg.closeAll();
  if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-lecture-pair-'))fs.rmSync(dir,{recursive:true,force:true});
});
