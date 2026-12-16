'use strict';
// Local, zero-cost repair. Rebuild only unsupported slots from verified raw spans.
// A missing suggestion never authorizes a new model request or a course write.
const {tech,hash,visible,names}=require('./review-index.service');

function runBounded(tasks,solve,limits={}) {
  const clock=limits.clock||Date.now;
  const stop=clock()+(limits.ms??2000);
  const locked=new Map(), failed=new Map();
  const maxRounds=Math.min(2,limits.rounds??2);
  const available=limits.cost??0;
  let used=0;
  for(let n=0;n<maxRounds;n++){
    let progress=false;
    for(const t of tasks){
      if(locked.has(t.id))continue;
      if(clock()>=stop||used+(t.cost||0)>available)break;
      used+=t.cost||0;
      const x=solve(t,n);
      const fingerprint=hash(JSON.stringify(x));
      if(x.verified && clock()<stop){locked.set(t.id,x);progress=true;}
      else if(failed.get(t.id)!==fingerprint){failed.set(t.id,fingerprint);progress=true;}
    }
    if(!progress||clock()>=stop||locked.size===tasks.length)break;
  }
  const pending=tasks.filter(t=>!locked.has(t.id)).map(t=>t.id);
  return {locked,pending,used};
}

function literal(index,requirement){
  const m=requirement.match(/(?:原句|原话|字面|原文|逐字|确切|字样|是否写入|是否包含)[^「“]{0,12}[「“]([^」”\n]{1,160})[」”]/);
  if(!m||tech.test(m[1]))return;
  const hits=index.rows.filter(r=>r.text.includes(m[1]));
  const current=hits.filter(r=>r.source==='current');
  const upstream=hits.filter(r=>r.source!=='current');
  const status=current.length?'已写入':index.partial?'仅选中位置，证据不足':
    upstream.length?'仅上游有该原句':index.ready?'已核实所读字段缺少该原句':'已读正文无该原句，上游证据不足';
  return {status,line:'逐字检索「'+visible(m[1])+'」 · '+status+'。'+hits.slice(0,5).map(r=>names[r.source]+' · '+r.location).join('、')+
    '（限已读取字段，不推断同义表达）',source:[...new Set(hits.map(r=>r.source))],topic:'原句',refs:hits.map(r=>{
      const start=r.offset+r.text.indexOf(m[1]);
      return {source:r.source,location:r.location,origin:r.origin,activity:r.activity,activityKey:r.activityKey,chapter:r.chapter,lessonNumber:r.lessonNumber,courseKey:r.courseKey,key:r.key,version:index.versions[r.source],start,end:start+m[1].length,digest:hash(m[1])};
    })};
}

// Model extracts must be traceable to the same numbered question and source. They do not prove adequacy.
function evidenceFor(r,index,reply){
  const lines=reply.split(/\n/).filter(s=>new RegExp('^\\s*'+r.id+'[.、．)]').test(s));
  for(const line of lines){
    const m=line.match(/(正文|蓝图|备课稿)[^「“\n]{0,30}[「“]([^」”\n]{4,150})[」”]/);
    if(!m||tech.test(m[2]))continue;
    const row=index.fragments.find(f=>names[f.source]===m[1]&&f.quote.includes(m[2])&&index.verify(f));
    if(row)return '可定位的相关原句：'+index.citation(row)+'。专业判断待核。';
  }
  return null;
}
module.exports={runBounded,literal,evidenceFor};
