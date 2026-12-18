'use strict';
// Test-only recovery rehearsal. Open a copy in a fresh PGlite instance, never a configured database.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const rev=cwd=>execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8'}).trim();
async function snapshot(pg,dir,label,build){
 const bytes=Buffer.from(await (await pg.getPool().dumpDataDir()).arrayBuffer());
 const file=path.join(dir,label+'.dump');fs.writeFileSync(file,bytes,{flag:'wx'});
 return {file,build,digest:sha(bytes)};
}
async function openCopy(record,app,expected){
 assert.equal(record.build,expected,'WRONG_PAIR');
 assert.equal(rev(app),expected,'WRONG_BUILD');
 const bytes=fs.readFileSync(record.file);assert.equal(sha(bytes),record.digest);
 const {PGlite}=require('@electric-sql/pglite');
 const db=new PGlite({loadDataDir:new Blob([bytes])});
 await db.waitReady;
 await db.exec('SET default_transaction_read_only = on');
 return db;
}
async function verify(previous,recent,oldApp,homework,version,root){
 const modern=path.resolve(__dirname,'..');
 await assert.rejects(openCopy(recent,oldApp,previous.build),/WRONG_PAIR/);
 await assert.rejects(openCopy({...recent,digest:'bad'},modern,recent.build));
 const old=await openCopy(previous,oldApp,previous.build);
 let beforeHash;
 try{
  const rows=(await old.query("SELECT doc FROM artifacts WHERE type='homework_set'")).rows;
  beforeHash=require(path.join(oldApp,'src/main/services/artifact-revision.service.js')).version(rows.find(r=>r.doc.id===homework.id).doc);
  assert.equal(beforeHash,version(homework));
  assert.equal((await old.query("SELECT to_regclass('h20_attempts') AS t")).rows[0].t,null);
  await assert.rejects(old.exec('CREATE TABLE forbidden_write(id int)'));
 }finally{await old.close()}
 const copy=await openCopy(recent,modern,recent.build);
 try{
  const attempts=(await copy.query('SELECT doc FROM h20_attempts ORDER BY round')).rows.map(x=>x.doc);
  assert.deepEqual(attempts.map(x=>x.state),['passed','assisted']);
  assert.equal(attempts[0].events.at(-1).action,'resolve');
  assert.equal(attempts[0].events.at(-2).appeal.id,attempts[0].events.at(-1).appealId);
  assert.equal((await copy.query('SELECT state FROM h20_signals')).rows[0].state,'investigate');
  const report={before:previous.build,current:recent.build,beforeHash,oldReadOnly:true,mismatchDenied:true,corruptDenied:true,
    snapshotHashes:[previous.digest,recent.digest],events:attempts.map(t=>t.events.map(e=>e.action)),states:attempts.map(t=>t.state)};
  fs.writeFileSync(path.join(root,'restore.json'),JSON.stringify(report,null,2));console.log('RESTORED',JSON.stringify(report));
 }finally{await copy.close()}
}
module.exports={snapshot,verify,rev};
