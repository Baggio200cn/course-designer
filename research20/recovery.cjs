'use strict';
// Offline operator tools. Caller owns the paths, trusted build definitions and manifest.
const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),{createHash}=require('node:crypto');
const {check}=require('./boundary.cjs');
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const tables=['works','learning_events','learn_outbox'];
function database(file,readOnly,fn){
 check(fs.existsSync(file),'NO_STORE');
 const db=new DatabaseSync(file,{readOnly});
 try{
  check(db.prepare('PRAGMA quick_check').get().quick_check==='ok','DAMAGED');
  for(const name of tables)check(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name),'STORE');
  return fn(db);
 }finally{db.close()}
}
function inspect(db){
 const kinds=db.prepare('SELECT DISTINCT kind FROM learning_events').all().map(r=>r.kind);
 check(kinds.every(k=>['assign','hint','submit','observe','review','appeal','incident','resolve'].includes(k)),'UNKNOWN_EVENT');
 const version=db.prepare('PRAGMA user_version').get().user_version;
 check([0,2].includes(version),'UNKNOWN_SCHEMA');
 const modern=version===2||kinds.includes('resolve')||!!db.prepare("SELECT 1 FROM learning_events WHERE (kind='review' AND json_type(value,'$.key') IS NOT NULL) OR (kind='appeal' AND json_type(value,'$.id') IS NOT NULL)").get();
 const events=db.prepare('SELECT count(*) AS n FROM learning_events').get().n;
 const works=db.prepare('SELECT count(*) AS n FROM works').get().n;
 return {format:modern?2:1,events,works};
}
function migrate(file){
 return database(file,false,db=>{
  db.exec('BEGIN IMMEDIATE');
  inspect(db);
  db.exec('PRAGMA user_version=2;CREATE TABLE IF NOT EXISTS attempt_index(scope TEXT,id TEXT,revision TEXT,PRIMARY KEY(scope,id))');
  const added=db.prepare("INSERT OR IGNORE INTO attempt_index SELECT scope,id,json_extract(value,'$.revision') FROM learning_events WHERE kind='assign'").run().changes;
  db.exec('COMMIT');return {added,...inspect(db)};
 });
}
// Freeze at database level, including pre-existing writers. Restores are always to a fresh copy.
function seal(file,dest,build){
 return database(file,false,db=>{
  db.exec('BEGIN IMMEDIATE');
  check(!fs.existsSync(dest),'DEST_EXISTS');
  const meta=inspect(db);
  check(meta.format===build.format,'INCOMPATIBLE');
  for(const table of tables)for(const op of ['INSERT','UPDATE','DELETE']){
   db.exec(`CREATE TRIGGER IF NOT EXISTS seal_${table}_${op} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT,'FROZEN'); END;`);
  }
  db.exec('COMMIT');
  db.prepare('VACUUM INTO ?').run(dest);
  return Object.freeze({...meta,version:build.version,sha256:sha(dest)});
 });
}
function restore(snapshot,dest,manifest,build){
 check(build.version===manifest.version&&build.format===manifest.format,'WRONG_PAIR');
 check(sha(snapshot)===manifest.sha256,'CORRUPT');
 function verify(db){
  const state=inspect(db);
  check(state.format===build.format&&state.events===manifest.events&&state.works===manifest.works,'INCOMPATIBLE');
  for(const table of tables)for(const op of ['INSERT','UPDATE','DELETE']){
   const name='seal_'+table+'_'+op;
   const lock=db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name);
   check(lock?.sql==="CREATE TRIGGER "+name+" BEFORE "+op+" ON "+table+" BEGIN SELECT RAISE(ABORT,'FROZEN'); END",'UNSEALED');
  }
  return state;
 }
 database(snapshot,true,verify);
 fs.copyFileSync(snapshot,dest,fs.constants.COPYFILE_EXCL);
 check(sha(dest)===manifest.sha256,'CORRUPT');
 return database(dest,true,verify);
}
module.exports={migrate,seal,restore};
