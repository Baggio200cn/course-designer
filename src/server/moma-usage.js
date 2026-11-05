'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const crypto = require('node:crypto');
const ctx = require('./context');
const { authority, tenants } = require('./moma-policy');

function record(entry) {
  const who=ctx.currentUserId();
  if (!who) return;
  try {
    const scope=ctx.currentScope() || {};
    fs.appendFileSync(path.join(ctx.userRoot(who),'moma-events.jsonl'),JSON.stringify({
      at:new Date().toISOString(), eventId:crypto.randomUUID(), channel:scope.channel||'未标注环节', notebookId:scope.notebookId??null, lesson:scope.lessonNumber??null,
      jobId:scope.jobId ?? null, runId:scope.runId ?? null, policyVersion:scope.momaPolicyVersion??null, ...entry,
    })+'\n', {mode:0o600});
  } catch(e) { console.warn('[moma-usage] 用量回执写入失败',e.code || 'io'); }
}
const number = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
function observe(url, body, result, ms, error) {
  if (!String(url).startsWith('https://www.mobileopentokenaccess.com/maas/ai/')) return;
  const kind=url.endsWith('/videos') ? 'video' : url.endsWith('/images/generations') ? 'image' : 'text';
  const usage=result?.usage;
  record({ kind, model:String(body.model||'未知'), ms, status:error?'failed':'accepted',
    requestId:result?.request_id || error?.requestId || null, taskId:kind==='video' ? result?.id || null : null,
    tokensIn:number(usage?.prompt_tokens), tokensOut:number(usage?.completion_tokens),
    reasoningTokens:number(usage?.completion_tokens_details?.reasoning_tokens), imageCount:kind==='image' && !error ? (Array.isArray(result?.data)?result.data.length:null) : null,
    requestedSeconds:kind==='video'?number(body.duration):null, resolution:kind==='video'?body.resolution:null, audio:kind==='video'?body.generate_audio:null,
    code:error?String(error.status||error.code||'error'):null });
}
async function lines(root,name,since,consume) {
  const file=path.join(root,name);
  if (!fs.existsSync(file)) return;
  const input=fs.createReadStream(file,{encoding:'utf8'});
  const rows=createInterface({input,crlfDelay:Infinity});
  try { for await(const line of rows) { let r; try{r=JSON.parse(line);} catch{continue;} const ts=Date.parse(r.at); if (ts>=since && ts<=Date.now()) consume(r); } }
  finally { rows.close(); input.destroy(); }
}
async function report(session,{scope='account',days=7}={}) {
  const ids=tenants(authority(session),scope);
  days=Number(days);
  if (![7,30].includes(days)) throw Error('请选择最近7天或30天');
  const since=Date.now()-days*86400000;
  const groups=new Map();
  let unmatchedBillRows=0;
  for(const id of ids) {
    const root=ctx.userRoot(id);
    const events=new Set(), billed=new Map();
    await lines(root,'moma-billing.jsonl',since,r=>{
      if(typeof r.lineId==='string' && (number(r.chargedCny)!==null || number(r.voucherUnits)!==null)) billed.set(r.lineId,r);
    });
    const taskOutcomes=new Map();
    await lines(root,'moma-video-outcomes.jsonl',since,r=>{
      if(r.taskId) taskOutcomes.set(r.taskId,r);
    });
    // Match each invoice line at most once, even if a provider repeats an ID across events.
    const matched=new Set();
    const billByRef=new Map();
    for(const bill of billed.values()) {
      const ref=bill.taskId || bill.requestId; if(!ref)continue;
      const bucket=billByRef.get(ref)||[]; bucket.push(bill); billByRef.set(ref,bucket);
    }
    await lines(root,'moma-events.jsonl',since,r=>{
      if(!r.eventId || events.has(r.eventId)) return;
      events.add(r.eventId);
      const key=JSON.stringify([r.model,r.channel,r.kind,r.resolution,r.audio]);
      let row=groups.get(key);
      if(!row){row={model:r.model,channel:r.channel,kind:r.kind,attempts:0,failed:0,tokensIn:0,tokensOut:0,unknownTokens:0,images:0,unknownImages:0,videoSeconds:0,completedSeconds:0,completedVideos:0,
        resolution:r.resolution,audio:r.audio,jobs:new Set(),estimateCny:0,estimateRows:0,billedCny:0,voucherUnits:0,billRows:0,cnyBillRows:0,voucherBillRows:0,ms:0};groups.set(key,row);}
      if(r.jobId!=null)row.jobs.add(id+'/'+r.jobId);
      row.attempts++; if(r.status==='failed')row.failed++; row.ms+=Number(r.ms)||0;
      if (r.kind==='text') {
        row.tokensIn+=number(r.tokensIn)??0; row.tokensOut+=number(r.tokensOut)??0;
        if(number(r.tokensIn)===null || number(r.tokensOut)===null) row.unknownTokens++;
        else {row.estimateCny+=ctx.estimateCost(r);row.estimateRows++;}
      }
      if(r.kind==='image' && r.status!=='failed') {
        if(number(r.imageCount)===null)row.unknownImages++;
        else {row.images+=r.imageCount;row.estimateCny+=r.imageCount*ctx.estimateCost(r); row.estimateRows++;}
      }
      if(r.kind==='video') {
        row.videoSeconds+=Number(r.requestedSeconds)||0;
        if(taskOutcomes.get(r.taskId)?.status==='completed'){row.completedVideos++; row.completedSeconds+=taskOutcomes.get(r.taskId).seconds||0;}
      }
      for(const b of billByRef.get(r.taskId || r.requestId)||[]) {
        if(matched.has(b.lineId)) continue; matched.add(b.lineId); row.billRows++;
        if(number(b.chargedCny)!==null){row.billedCny+=b.chargedCny;row.cnyBillRows++;}
        if(number(b.voucherUnits)!==null){row.voucherUnits+=b.voucherUnits;row.voucherBillRows++;}
      }
    });
    unmatchedBillRows+=billed.size-matched.size;
  }
  return {days,accounts:ids.length,unmatchedBillRows,rows:[...groups.values()].map(({jobs,...r})=>({...r,jobCount:jobs.size,estimateCny:r.estimateRows?r.estimateCny:null,
    billedCny:r.cnyBillRows?r.billedCny:null,voucherUnits:r.voucherBillRows?r.voucherUnits:null})).sort((a,b)=>b.attempts-a.attempts)};
}
function videoOutcome(task) {
  const who=ctx.currentUserId(); if(!who || !task?.id) return;
  try { fs.appendFileSync(path.join(ctx.userRoot(who),'moma-video-outcomes.jsonl'),JSON.stringify({
    at:new Date().toISOString(), taskId:task.id, seconds:task.seconds, status:task.status,
  })+'\n',{mode:0o600}); } catch (e) {console.warn('[moma-usage] 视频回执写入失败',e.code||'io');}
}
module.exports={observe,report,videoOutcome};
