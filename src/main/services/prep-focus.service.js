'use strict';
const { chunksOf } = require('./material-understanding.service');

// Use the recent question as retrieval context for short follow-ups such as “在哪里”.
function prepPassages(materials, request, history) {
  const terms = new Set((request + ' ' + history).toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]{2,}/g)
    ?.flatMap(word => word.length <= 2 ? [word] : Array.from({length:word.length-1}, (_,i)=>word.slice(i,i+2))) || []);
  const groups = materials.filter(m=>!m.materialIntakeReview?.excluded && require('./material-library.service').deriveTags(m).includes('content')).map(m=>{
    const excluded = new Set((m.materialUnderstanding?.exclusions || []).map(e=>e.chunkHash));
    return chunksOf(m).chunks.filter(c=>!excluded.has(c.chunkHash)).map(c=>{
      const text = c.excerpt.toLowerCase();
      let score=0;
      for(const term of terms) if(text.includes(term)) score++;
      return {name:m.fileName,locator:c.locator,text:c.excerpt,score};
    }).sort((a,b)=>b.score-a.score).slice(0,3);
  });
  return groups.flatMap(rows=>rows.map((row,rank)=>({...row,rank})))
    .sort((a,b)=>a.rank-b.rank || b.score-a.score).slice(0,16)
    .map(({name,locator,text},i)=>({id:i+1,name,locator,text}));
}
function formatShares(rows, passages) {
  return rows.slice(0,20).map(row=>{
    const title=String(row?.lesson||'本课').slice(0,80);
    function minutes(entry) {
      const passage=passages.find(p=>p.id===entry?.source);
      const quote=entry?.quote;
      if(!passage || typeof quote!=='string' || !quote.trim() || !passage.text.includes(quote)) return null;
      const match=[...quote.matchAll(/(\d+(?:\.\d+)?)\s*(?:分钟|min\b)/gi)];
      if(match.length!==1 || match[0].index>0 && /[-–—~至到\d.]/.test(quote[match[0].index-1])) return null;
      return {value:Number(match[0][1]),ref:passage.name+' · '+passage.locator,quote};
    }
    const practice=minutes(row?.practice),total=minutes(row?.total);
    const valid=practice && total && total.value>0 && practice.value<=total.value;
    const labels=[practice && '实操 '+practice.value+' 分钟',total && '本课共 '+total.value+' 分钟'].filter(Boolean);
    labels.push(valid?'实操占比 '+Number((100*practice.value/total.value).toFixed(1))+'%':'占比待核实');
    if(!valid) labels.push(!practice?'缺少可核对的实操分钟数':!total?'缺少可核对的本课总分钟数':'分钟数不一致');
    const refs=[practice,total].filter(Boolean).map(e=>e.ref+'「'+e.quote+'」');
    return title+'：'+labels.join('，')+(refs.length?'\n依据：'+refs.join('；'):'');
  }).join('\n\n');
}
module.exports={prepPassages,formatShares};
