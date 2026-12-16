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

// A lexical hit locates a passage, never proves an interpretation. Return only
// original text, not an unverified model paraphrase, for open-domain audits.
function subjectParts(request) {
  const plain=request.requirement.replace(/(?:本轮|只读|只做|只进行|先请|请你|逐项|逐一|仔细|完整|专业|不要修改正文|不修改正文|不改稿|不重写|不重新生成|核对|核查|查验|核实|核验|检查|审核|审阅|复核|复查|查证|评审|对照|请|是否符合|是否正确|请问|请看|给出|列出|只审不改|先评一评)/g,' ');
  return plain.split(/(?:以及|并且|及其|和|与|及|、|[，。？！,?！；;\n])/).map(s=>s.replace(/\s+/g,'').trim())
    .filter(s=>s.length>1&&!/^(?:教学设计|原稿|原文|正文|这处|本节|本课|这一段|本段|当前版本|只读|全部)$/.test(s));
}
// Compare literal subject/value pairs, independently for each requested item.
// Only simple current assertions are decidable here. Never infer a synonym,
// teaching judgement, or current fact from a quotation alone.
function assertionValues(subject,sentence) {
  const values=[];
  if(!/^[\p{L}\d]{2,24}$/u.test(subject))return values;
  for(const piece of sentence.split(/[，,。；;！!?？\n、]/u)){
    const clause=piece.trim().replace(/^(?:[（(]?\d+[)）.、]|\s|[「“])+/u,'').replace(/[」”]+$/gu,'').trim();
    const assertion=clause.replace(/^(?:(?:教学设计|本节课?|本课|本稿|正文|文中|原文)(?:里|中|显示|写明|指出|的|给出|规定|记载|明确)?[：:]?\s*)+/u,'');
    if(!assertion.startsWith(subject))continue;
    const match=assertion.slice(subject.length).match(/^\s*(?:选用|采用|使用|选取|选定|定为|设为|确定为|为|是|[：:])\s*([\p{L}\d]{1,28})$/u);
    if(!match||/^(?:否|不|未|无|非|待|应|可|暂|拟|若|大约|也许)|还是|或者|而不是|不确定|不详|未知|可能|仅供|存疑|错误/.test(match[1]))continue;
    values.push(match[1]);
  }
  return values;
}
function compareDeclarations(subject,hits,answer,cited,index){
  const {validity,applicability}=require('./review-meaning.service');
  const source=hits.filter(h=>h.f.source==='current'&&h.f.quote.includes(subject));
  if(!source.length||index.partial||cited.some(m=>m[1]!=='正文')||validity(answer)!=='active')return;
  const values=new Set(),attempted=new Set(assertionValues(subject,answer));
  for(const m of cited)for(const value of assertionValues(subject,m[2]))attempted.add(value);
  if(!attempted.size)return;
  for(const {f} of source){
    if(applicability(index,f).status!=='active'||/题干|错误示例/.test(f.role)||/「|“|”|」|[？?]|例如|据说|仅举例/.test(f.quote))return;
    const candidates=assertionValues(subject,f.quote);
    if(!candidates.length)return;
    for(const value of candidates)values.add(value);
  }
  if(values.size!==1)return;
  const conflict=[...attempted].some(v=>!values.has(v));
  return {conflict,satisfied:!conflict,source};
}
function groundedSubjects(request,index,reply,parts=subjectParts(request)) {
  const marked=reply.split(/\n/).filter(s=>new RegExp('^\\s*'+request.id+'[.、．)]').test(s));
  const line=marked.length?marked.join('\n'):request.id===1?reply:'';
  const cited=[...line.matchAll(/(正文|蓝图|备课稿)[^「“\n]{0,32}[「“]([^」”\n]{2,150})[」”]/g)];
  const verified=index.fragments.filter(f=>index.verify(f)&&!tech.test(f.quote));
  const verifiedCitations=new Map(cited.map(m=>[m,verified.filter(f=>names[f.source]===m[1]&&f.quote.includes(m[2]))]));
  const hasWrongCitation=[...verifiedCitations.values()].some(a=>!a.length);
  const remainder=cited.reduce((s,m)=>s.replace(m[0],''),line).replace(/^[\d.、．)\s]+|[。！\s]+$/gu,'');
  const items=parts.length?parts:['审核内容'];
  const facts=[];
  for(const subject of items.slice(0,16)){
    const pairs=[...new Set([...subject.slice(0,100).matchAll(/(?=([\p{L}\d]{2}))/gu)].map(m=>m[1]))];
    const hits=[];
    for(const f of verified){
      const exact=cited.find(m=>verifiedCitations.get(m).includes(f));
      const matches=pairs.filter(key=>f.quote.includes(key));
      const related=matches.length>0||!!exact;
      if(!related)continue;
      hits.push({f,exact,score:matches.length+(f.source==='current'?2:0)+(exact?3:0),key:matches[0]});
    }
    hits.sort((a,b)=>b.score-a.score||b.f.start-a.f.start);
    const ambiguous=hits.length>1&&new Set(hits.map(h=>h.f.quote)).size>1;
    const top=hits.slice(0,3);
    const label=visible(subject).slice(0,52);
    const proof=!hasWrongCitation&&compareDeclarations(subject,hits,line,cited,index);
    if(proof){
      const status=proof.conflict?'答复与正文表述不一致，待核':'答复与正文的明确表述相符';
      const rows=proof.source.slice(0,2);
      facts.push({topic:label,status,line:label+' · '+status+'。'+rows.map(({f})=>index.citation(f,new RegExp(subject))).join('；'),
        source:['current'],refs:rows.map(({f:{quote,...ref}})=>ref),conflict:proof.conflict,matched:true,satisfied:proof.satisfied});
      continue;
    }
    const quote=top.map(({f,key})=>index.citation(f,key?new RegExp(key):null)).join('；');
    const exact=top.find(h=>h.exact);
    const matched=!!exact&&!hasWrongCitation&&!remainder&&!ambiguous&&
      require('./review-meaning.service').applicability(index,exact.f).status==='active';
    // Quotation integrity and its pedagogical relevance are separate claims.
    // A literal quote can cover multiple requests without sharing their wording.
    const status=matched?'引文与'+names[exact.f.source]+'吻合，是否支持本项待专业核对':
      ambiguous?'有多处相关表述，请核对适用范围':
      hits.length?'有相关原文，专业判断待核':'尚无可定位依据，待核';
    facts.push({topic:label,status,line:label+' · '+status+'。'+quote,
      source:[...new Set(top.map(x=>x.f.source))],refs:top.map(({f:{quote,...ref}})=>ref),
      conflict:hasWrongCitation,matched});
  }
  if(items.length>16)facts.push({topic:'其他要求',source:[],refs:[],status:'待核',line:'另有 '+(items.length-16)+' 个问题超出本次核查范围，待核。'});
  return facts;
}
module.exports={runBounded,literal,groundedSubjects,subjectParts};
