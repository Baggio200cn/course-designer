'use strict';
const {DatabaseSync}=require('node:sqlite');
const {check,authorize,digest}=require('./boundary.cjs');
const {dimensions}=require('./decision.cjs');
function open(file){
 const db=new DatabaseSync(file);
 const existing=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
 if(existing.some(x=>!["journal","delivery_history"].includes(x.name))){
   db.close();check(false,'SEPARATE_STORE');
 }
 db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS journal(scope TEXT,seq INTEGER,kind TEXT,data TEXT,stamp INTEGER,
 PRIMARY KEY(scope,seq));`);
 function read(scope){
   const state={seq:0,facts:{},decisions:{},snapshots:[],checkpoint:null,working:[],paused:false};
   for(const row of require("./sqlite-rows.cjs")(db.prepare('SELECT * FROM journal WHERE scope=? ORDER BY seq'),scope)){
     const v=JSON.parse(row.data); state.seq=row.seq;
     if(row.kind==='turn'){
       for(const event of v.events||[]){
         const d={...event,seq:row.seq,at:row.stamp};
         state.decisions[d.key]=d;
         if(Object.hasOwn(dimensions,d.key)){
           if(['withdrawn','rejected'].includes(d.status))delete state.facts[d.key];
           else state.facts[d.key]=d;
         }
       }
       if(v.checkpoint){state.checkpoint=v.checkpoint;state.working=[]}
     }
     if(row.kind==='decision'){
       state.decisions[v.key]={...v,seq:row.seq,at:row.stamp};
       if(['withdrawn','rejected'].includes(v.status))delete state.facts[v.key];
       else state.facts[v.key]=state.decisions[v.key];
     }
     if(row.kind==='turn')state.working=state.working.concat(v).slice(-6);
     if(row.kind==='checkpoint'){state.checkpoint=v;state.working=[];}
     if(row.kind==='snapshot')state.snapshots.push(v);
     if(row.kind==='pause')state.paused=true;
     if(row.kind==='resume')state.paused=false;
   }
   if(state.checkpoint)state.checkpoint.effective=Object.values(state.decisions).filter(d=>['confirmed','tentative'].includes(d.status));
   return state;
 }
 function append(scope,seq,kind,value){
   db.prepare('INSERT INTO journal VALUES(?,?,?,?,?)').run(scope,seq+1,kind,JSON.stringify(value),Date.now());
 }
 function transaction(fn){
   db.exec('BEGIN IMMEDIATE');
   try{const value=fn(); db.exec('COMMIT');return value}
   catch(e){db.exec('ROLLBACK');throw e}
 }
 function session(principal,resource){
   const scope=action=>authorize(principal,resource,action);
   return {
    read:()=>read(scope('read')),
    record:(seq,kind,data)=>transaction(()=>{
      const id=scope(kind==='pause'?'pause':'discuss'),previous=read(id);
      check(seq===previous.seq,'STALE');
      check(['turn','decision','checkpoint','pause','resume'].includes(kind),'INVALID_EVENT');
      let value={};
      if(kind==='turn'){
        const text=String(data.text);
        value={text};
        if(data.context&&!previous.paused){
          const {base,budget}=data.context;
          const {events}=require('./commitments.cjs').parse(text,previous);
          value.events=events.map(d=>({...d,scope:id,base}));
          if(events.length||(seq+1)%10===0){
            const current={...previous.decisions};
            for(const d of value.events)current[d.key]=d;
            const active=Object.values(current).filter(d=>d.status!=='withdrawn');
            value.checkpoint={base,budget,seq:seq+1,keep:active.map(d=>d.key),pending:active.filter(d=>d.status==='disputed').map(d=>d.key),
              next:active.some(d=>d.status==='disputed')?'澄清冲突':'核对提案',decisionHash:digest(current)};
          }
        }
      }
      if(kind==='decision'){
        const {key,status,text,source}=data;
        check(Object.hasOwn(dimensions,key)&&['confirmed','tentative','disputed','irrelevant','rejected','withdrawn'].includes(status)
          &&typeof text==='string'&&text.trim()&&typeof source==='string'&&source.trim(),'INVALID_DECISION');
        value={key,status,text,source,supersedes:previous.decisions[key]?.seq??null};
      }
      if(kind==='checkpoint'){
        const {base,keep,pending,next,budget}=data;
        check(base&&Array.isArray(keep)&&Array.isArray(pending)&&next&&Number.isFinite(budget)&&budget>=0,'BAD_CHECKPOINT');
        value={base,keep,pending,next,budget,decisionHash:digest(previous.decisions)};
      }
      append(id,seq,kind,value);
      return seq+1;
    })
   };
 }
 return {session,close:()=>db.close(),db,transaction,append,read};
}
module.exports={open};
