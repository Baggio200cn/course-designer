'use strict';
// Offline only. No production data, provider, user configuration or model calls.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const ledger=require('./fixtures/review-approvals-v1.json');
const library=require('./fixtures/review-learning-v1.json');
const {audit}=require('../../src/main/services/revision-audit.service');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function validate(data) {
  assert.equal(data.version,1);
  const seen=new Set(), splits=new Map();
  for(const row of data.incidents){
    assert(!seen.has(row.id)&&row.observed&&row.expected&&row.stage);
    seen.add(row.id);
    assert(/^[a-z-]+$/.test(row.check)&&fs.existsSync(path.join(__dirname,'../verify-'+row.check+'.js')));
  }
  for(const p of data.pairs){
    assert(!seen.has(p.id)&&p.lineage&&p.label&&p.previous&&p.reason&&p.focus&&p.falseQuote&&p.text);
    seen.add(p.id);
    assert(['manual-redacted','constructed','computed'].includes(p.origin));
    assert(['regression','development','heldout'].includes(p.split));
    assert.equal(splits.get(p.lineage)||p.split,p.split);
    splits.set(p.lineage,p.split);
    assert(!p.text.includes(p.falseQuote));
    assert.equal(p.review,'candidate');
  }
  assert(!/https?:\/\/|[A-Z]:\\|@|YK-[A-Z]|[0-9]{11,}/.test(JSON.stringify(data)));
}
function digest(pair,data=library){return hash([data.version,data.instruction,pair]);}
// Append-only decisions are reviewed in source control. A changed specimen loses its approval.
function catalog(data=library,decisions=ledger){
  validate(data);
  assert.equal(decisions.version,1);
  const receipts=new Map(),refs=new Set();
  for(const r of decisions.receipts){
    assert(['accepted','revoked'].includes(r.status)&&r.scope?.trim()&&r.reviewer?.trim());
    assert(/^[\w-]+$/.test(r.ref)&&!refs.has(r.ref)&&/^[a-f0-9]{64}$/.test(r.digest));
    assert(Number.isFinite(Date.parse(r.date))&&data.pairs.some(p=>p.id===r.id));
    refs.add(r.ref);
    receipts.set(r.id,r);
  }
  const candidates=[],approved=[];
  for(const p of data.pairs){
    const r=receipts.get(p.id), key=digest(p,data);
    if(r?.status==='accepted'&&r.digest===key)approved.push({...p,review:'approved',receipt:r});
    else candidates.push({...p,digest:key,decision:r?(r.digest===key?r.status:'changed'):'pending'});
  }
  return {instruction:data.instruction,incidents:data.incidents,candidates,approved,computed:require('./review-reference').references()};
}
function sample(p,overrides={}){
  return {instruction:library.instruction,stage:'design',lessonNumber:1,fields:[{label:p.label,text:p.text}],
    previousAnswer:p.previous,prep:{state:'已确认',version:'b',text:'本节为教学活动。'},
    blueprintEvidence:{state:'ready',version:'v1'},...overrides};
}
function answer(p,changes={}){
  return {prior:p.previous,source:'正文',quote:p.text,status:'已写入',reason:p.reason,...changes};
}
async function replay(input,raw){
  const before=hash(input);
  let calls=0;
  const result=await audit({chatJson:async()=>{calls++;return typeof raw==='string'?raw:raw.map(x=>[x.prior,x.source,x.quote,x.status,x.reason].join('｜')).join('\n');}},input);
  assert.equal(hash(input),before);
  assert.equal(calls,1);
  return result;
}
async function measure(){
  validate(library);
  const results=[];
  for(const p of library.pairs.filter(x=>x.split==='regression')){
    const input=sample(p);
    const good=await replay(input,[answer(p)]);
    const wrong=await replay(input,[answer(p,{quote:p.falseQuote})]);
    const empty=await replay(input,'我无法判断。');
    const bad=/哈希值 ·|不展示程序字段 ·|找出可能存在的误判 ·|漏判 ·/;
    results.push({id:p.id,keep:good.reply.includes(p.reason)&&good.reply.includes(p.text)&&good.pending===0,
      reject:wrong.pending>0&&!wrong.reply.includes(p.falseQuote)&&!wrong.reply.includes(p.reason),
      distinguish:good.reply!==empty.reply&&empty.pending>0,format:!bad.test(good.reply),
      hashes:[good,wrong,empty].map(x=>hash(x.reply))});
  }
  const counts=Object.fromEntries(['keep','reject','distinguish','format'].map(k=>[k,results.filter(r=>r[k]).length]));
  return {mode:'offline-mock',library:hash(library),incidentsIndexed:library.incidents.length,
    approved:catalog().approved.length,denominator:results.length,counts,results};
}
module.exports={library,validate,sample,answer,replay,measure,digest,catalog};
if(require.main===module&&process.argv.includes('--catalog'))console.log(JSON.stringify(catalog(),null,2));
else if(require.main===module)measure().then(r=>{
  console.log(JSON.stringify(r,null,2));
  if(!r.denominator||Object.values(r.counts).some(n=>n!==r.denominator))process.exitCode=1;
}).catch(e=>{console.error(e);process.exitCode=1;});
