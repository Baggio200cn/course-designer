'use strict';
const constraints=require('./revision-constraints.service');
const guard = require('../../shared/teaching-preservation');
// One logical request. Do not retry transport errors (the provider may already have billed it).
// The ceiling is reserved up front for each attempt. No cost-sensitive retry without a firm quote.
function allowance({clock=Date.now,ms=120000,rounds=3,tokens=24000,feeLimit=null,quote=null}={}) {
  const end=clock()+Math.min(120000,ms);
  let left=Math.min(rounds,3),credit=Math.min(tokens,24000),funds=feeLimit;
  const stop=reason=>{throw Object.assign(Error(reason+'。原稿保留，请缩小范围后重新起草。'),{code:'REPAIR_LIMIT'});};
  return {
    start(cap){
      if(clock()>=end)stop('已超过本轮时间上限');
      if(--left<0||credit<cap)stop('已达到本轮尝试或用量上限');
      if(funds!=null){
        if(!Number.isFinite(funds)||!Number.isFinite(quote)||quote<0||quote>funds)stop('费用上限不足或单次费用未知');
        funds-=quote;
      }
      credit-=cap;
    },
    finish(){if(clock()>=end)stop('候选结果已超时');}
  };
}
async function request(client,systemPrompt,input,parse,assertBody,limits,paths=[]) {
  const original=JSON.parse(input);
  const locked=new Map(),unresolved=new Map(),pending=new Set();
  const budget=allowance(limits);
  let feedback='',last='',lastError;
  for(let attempt=0;attempt<3;attempt++){
    budget.start(8000);
    const subset=unresolved.size?original.fields.filter(f=>unresolved.has(f.id)):original.fields;
    const userPrompt=attempt?JSON.stringify({...original,fields:subset,
      verifiedIds:[...locked.keys()],retryOnly:subset.map(f=>f.id),issues:feedback}):input;
    const raw=await client.chatJson({
      systemPrompt:systemPrompt+(attempt?'\n只修复当前 fields 中未通过的条目，勿修改已核对位置。issues 只作核查线索。只返回含 changes 和 pending 数组的 JSON 对象。':''),
      userPrompt,maxTokens:8000
    });
    budget.finish();
    if(client.lastMeta?.finishReason==='length')throw Error('整节候选稿被截断，原稿已保留，请缩小范围');
    try{
      const draft=parse(raw);
      if(!Array.isArray(draft?.changes)||draft.changes.length>40||!Array.isArray(draft.pending)||
        draft.pending.some(s=>typeof s!=='string'))throw Error('助手未返回完整的修订建议');
      const ids=new Set();
      const safe=[];
      for(const row of draft.changes){
        const {id,text}=row||{};
        if(!Number.isSafeInteger(id)||!original.fields[id]||ids.has(id)||
          (unresolved.size&&!unresolved.has(id))||locked.has(id)||typeof text!=='string'||!text.trim())
          throw Error('助手返回了无效、已通过或重复的修改位置');
        ids.add(id);assertBody(text);
        safe.push(row);
      }
      const broken=new Map(unresolved);
      for(const row of safe){
        try{constraints.protect(original.fields[row.id].text,row.text,original.instruction,original.blueprintEvidence,paths[row.id]);broken.delete(row.id);}
        catch(e){if(e.code!=='CONTENT_LOSS')throw e;broken.set(row.id,e.message);}
      }
      if(broken.size){
        for(const row of safe)if(!broken.has(row.id))locked.set(row.id,row);
        for(const s of draft.pending)pending.add(s);
        unresolved.clear();
        for(const [i,why] of broken)unresolved.set(i,why);
        const missing=[...broken].map(([id,why])=>'第'+(id+1)+'处 '+why).join('；');
        guard.rejectEdit(missing);
      }
      const full=[...locked.values(),...safe].sort((a,b)=>a.id-b.id);
      if(full.length>40)throw Error('修改超过40处，请缩小范围');
      for(const {id,text} of full)constraints.protect(original.fields[id].text,text,original.instruction,original.blueprintEvidence,paths[id]);
      guard.checkRequest(original.instruction,full.map(x=>x.text));
      return {changes:full,pending:[...new Set([...pending,...draft.pending])]};
    }catch(error){
      if(attempt>=2||(attempt&&!['CONTENT_LOSS','EDIT_INCOMPLETE'].includes(error.code)))throw error;
      const signature=JSON.stringify([error.message,[...locked.keys()],raw]);
      if(last===signature)throw Error('修订未取得进展，原稿保留。'+error.message+'请只重试未完成的部分。');
      last=signature;lastError=error;
      feedback=error.message.slice(0,600);
    }
  }
  throw lastError;
}
module.exports={allowance,request};
