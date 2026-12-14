'use strict';
const {deriveTags}=require('./material-library.service');
const { chunksOf } = require('./material-understanding.service');

// Use the recent question as retrieval context for short follow-ups such as “在哪里”.
function prepPassages(materials, request, history, preparation=false) {
  const terms = new Set((request + ' ' + history).toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]{2,}/g)
    ?.flatMap(word => word.length <= 2 ? [word] : Array.from({length:word.length-1}, (_,i)=>word.slice(i,i+2))) || []);
  const needsTime=/时间|课时|学时|时长|分钟|占比|比重/.test(request+' '+history);
  const groups = materials.map(m=>{
    const tags=deriveTags(m);
    const name=String(m.fileName||'').replace(/\.[^.]+$/,'').toLowerCase();
    const named=name.split(/[-_\s]+/).some(part=>part.length>=3 && request.toLowerCase().includes(part));
    const provisional=(preparation || named) && !tags.length && !m.webProvenance && !m.sourceUrl;
    if(m.materialIntakeReview?.excluded || !(tags.includes('content') || provisional)) return [];
    const excluded = new Set((m.materialUnderstanding?.exclusions || []).map(e=>e.chunkHash));
    const chunks=chunksOf(m).chunks.filter(c=>!excluded.has(c.chunkHash));
    const timed=needsTime ? chunks.filter(c=>/^\s*\|\s*\d{1,3}\s*[–—~-]\s*\d{1,3}\s*[（(]\s*\d+(?:\.\d+)?\s*分钟/m.test(c.excerpt) ||
      /(?:教学安排|课节编号与时长).{0,40}分钟|分钟教学安排/.test(c.excerpt)) : [];
    const ranked=chunks.map(c=>{
      const text = c.excerpt.toLowerCase();
      let score=0;
      for(const term of terms) if(text.includes(term)) score++;
      return {name:m.fileName,locator:c.locator,text:c.excerpt,score};
    }).sort((a,b)=>b.score-a.score).slice(0,named || (preparation && chunks.length<=8) ? 8 : 3);
    const table=timed.slice(0,18).map(c=>({name:m.fileName,locator:c.locator,text:c.excerpt,score:30}));
    return [...table,...ranked.filter(r=>!table.some(t=>t.locator===r.locator))]
      .map(row=>({...row,named,provisional}));
  });
  return groups.flatMap(rows=>rows.map((row,rank)=>({...row,rank})))
    .sort((a,b)=>Number(b.named)-Number(a.named) || a.rank-b.rank || b.score-a.score).slice(0,40)
    .map(({name,locator,text,provisional},i)=>({id:i+1,name,locator,text,...(provisional?{usage:'未分类，仅供讨论，非正式教材'}:{})}));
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
      const range=quote.match(/(\d+)\s*[–—~-]\s*(\d+)\s*[（(]/);
      if(range && Number(range[2])-Number(range[1])!==Number(match[0][1])) return null;
      return {value:Number(match[0][1]),start:range?Number(range[1]):null,end:range?Number(range[2]):null,
        ref:passage.name+' · '+passage.locator,quote};
    }
    const entries=Array.isArray(row?.practice)?row.practice:[row?.practice];
    const parts=entries.map(minutes),total=minutes(row?.total);
    const allVerified=parts.length>0 && parts.every(Boolean) &&
      new Set(parts.map(p=>p.ref+p.quote)).size===parts.length &&
      !parts.some((p,i)=>p.start!==null && parts.slice(i+1).some(q=>q.start!==null && p.start<q.end && q.start<p.end));
    const practice=allVerified?{value:parts.reduce((sum,p)=>sum+p.value,0)}:null;
    const valid=practice && total && total.value>0 && practice.value<=total.value;
    const labels=[practice && '实操 '+practice.value+' 分钟',total && '本课共 '+total.value+' 分钟'].filter(Boolean);
    labels.push(valid?'实操占比 '+Number((100*practice.value/total.value).toFixed(1))+'%':'占比待核实');
    if(!valid) labels.push(!practice?'缺少可核对的实操分钟数':!total?'缺少可核对的本课总分钟数':'分钟数不一致');
    const refs=[...parts,total].filter(Boolean).map(e=>e.ref+'「'+e.quote+'」');
    return title+'：'+labels.join('，')+(refs.length?'\n依据：'+refs.join('；'):'');
  }).join('\n\n');
}
module.exports={prepPassages,formatShares};
