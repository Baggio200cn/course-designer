'use strict';
const {digest}=require('./boundary.cjs');
const {interpret,fits,aliases:methods}=require('./method-intent.cjs');
const unquote=x=>x.replace(/[「“‘"《][^」”’"》]*[」”’"》]/g,'').trim();
const consult=/之前|上次|哪些|什么|为何|为什么|是否|比较|对比|区别|利弊|怎样|哪个|吗|[?？]/;
const recall=/否决|否定|决定|拒绝|约束|保留|要求|撤回|记得|上次/;
const resume=/重新允许|撤回.{0,6}(?:否决|限制|禁令)|撤销|取消.{0,3}(?:限制|禁令)|解除|不再要求|不再保留/;
const no=/(?:否决|否定|排除|拒绝|禁止|反对|不得|不能|不用|无需|不要|不许|不再|别用|避免|不采用|不允许|不使用|去掉|取消)/;
const keep=/保留|必须|务必|始终|坚持|要求|不得删除|不要删除|不许删除/;
const amend=/更正|改为|换成|改成|纠正|改回/;
function parse(text,state){
 const raw=unquote(text);
 const events=[],requested=new Set();
 if(consult.test(raw)&&!/(?:然后|再请|再帮)/.test(raw))return {events,requested,rules:[]};
 const {rules,ambiguous}=interpret(raw);
 if(ambiguous)return {events,requested,rules,ambiguous};
 for(const r of rules){
   if(r.action==='select')requested.add(r.subject);
   if(!r.durable)continue;
   const key='method:'+r.subject,old=state.decisions[key];
   let status={exclude:'rejected',select:'confirmed',withdrawn:'withdrawn'}[r.action];
   if(old&&old.status!=='withdrawn'&&old.status!==status&&status!=='withdrawn'&&!amend.test(r.text))status='disputed';
   events.push({key,subject:r.subject,status,text:r.text,source:raw,prior:old?.text,supersedes:old?.seq??null});
 }
 let priorNeg=false;
 for(const part of raw.split(/[，,。；;！\n]/).filter(Boolean)){
   const rollback=resume.test(part)||/取消.*(否决|禁令|限制)/.test(part);
   const positive=/不得删除|不要删除|不许删除|不要删|不得删/.test(part);
   const negative=!positive&&!rollback&&(no.test(part)||priorNeg&&/^也/.test(part));
   priorNeg=negative;
   if(Object.values(methods).flat().some(name=>part.includes(name)))continue;
   const corrected=amend.test(part);
   const minutes=part.match(/(?:总时长|总课时|课时|全课|整节课|时长).*?(\d+)\s*分钟/);
   const audience=part.match(/(?:对象|面向|受众|人群)(?:是|为|改为|更正为|换成|改成|：|:)?(.+)/);
   const obj=part.replace(/^.*?(?:否决|坚持|保留|禁止|反对|拒绝|排除|撤销|解除|取消|不得删除|不要删除|不许删除|不采用|不要采用|不要|必须|要求)/,'')
     .replace(/^(?:保留|提交|对|关于|此前|之前|原来|原有|采用|使用|按|的)+/,'').replace(/(?:的)?(?:限制|禁令|否决|要求|决定|方案)$/,'').trim();
   const targets=[];
   {
     if(minutes)targets.push(['minutes',Number(minutes[1])]);
     else if(audience)targets.push(['audience',audience[1]]);
     else if(obj&&(rollback||negative||keep.test(part)||positive)){
       const exact=Object.values(state.decisions).filter(d=>d.subject&&part.includes(d.subject));
       if(rollback&&exact.length)for(const d of exact)targets.push([d.key,d.subject]);
       else targets.push(['constraint:'+digest(obj),obj]);
     }
   }
   if(!negative&&!rollback&&!keep.test(part)&&!positive&&!corrected&&!minutes&&!audience)continue;
   for(const [key,subject] of targets){
     const old=events.findLast(d=>d.key===key)||state.decisions[key];
     let status=rollback?'withdrawn':negative?'rejected':'confirmed';
     if(!rollback&&!corrected&&old&&old.status!=='withdrawn'&&(old.status!==status||old.subject!==subject))status='disputed';
     events.push({key,subject,text:part,status,source:raw,supersedes:old?.seq??null,prior:old?.text});
   }
 }
 return {events,requested,rules};
}
function effective(state){return Object.values(state.decisions).filter(d=>d.status!=='withdrawn')}
function describe(state){
 return effective(state).map(d=>({text:d.text,status:d.status,seq:d.seq,prior:d.prior,source:d.source}));
}
function advice(raw,state,source){
 if(!/比较|对比|区别|利弊/.test(raw)&&consult.test(raw)&&recall.test(raw)){
   const rows=describe(state);
   return rows.length?rows.map(d=>'第'+d.seq+'次记录 · '+d.text).join('。'):'当前没有可核对的有效决定。';
 }
 if(/比较|对比|区别|利弊/.test(raw)){
   return /开场|诊断|示范|先试/.test(raw)?
     '先示范便于新手看清操作标准，先诊断能暴露已有误区。'+(source.risk==='low'?'本任务风险低，可以先试，诊断不计成绩。':'先核实安全条件，暂缓操作。'):
     '你想比较哪两个方案？请标明各自的内容。';
 }
}
function choose(parsed,state,text){
 if(parsed.ambiguous)return {conflict:'请说明要采用哪种方法，或排除哪种方法。'};
 const excluded=new Set(parsed.rules.filter(r=>r.action==='exclude').map(r=>r.subject)),required=new Set(parsed.requested);
 for(const d of effective(state)){
   if(d.status==='disputed')return {conflict:'两次决定不一致，请先澄清：'+d.prior+' / '+d.text};
   if(d.key.startsWith('method:')){
     (d.status==='rejected'?excluded:required).add(d.subject);
   }else if(d.status==='rejected'&&d.subject&&text.includes(d.subject)&&!parsed.events.some(v=>v.key===d.key)){
     return {conflict:'此前已否决：'+d.text+'。请先确认是否撤销。'};
   }
 }
 if(required.size>1||[...required].some(k=>excluded.has(k)))return {conflict:'拟用方法与已有决定冲突，请先核对。'};
 const method=[...required][0]||Object.keys(methods).reverse().find(k=>!excluded.has(k));
 return method?{method}:{conflict:'当前方法均被排除，请调整约束。'};
}
function review(candidate,state){
 const {plan,map}=candidate;
 const documentation=[...map.knowledge.map(k=>k.title),...map.tasks.flatMap(t=>[t.artifact,t.criterion,t.operation,t.object])].join('。');
 const method=plan.method.split('@')[0];
 if(!fits(method,candidate.methodRules||[]))return '提案与本轮方法要求不符。';
 for(const d of effective(state)){
   if(d.status==='disputed')return '仍有待澄清的要求。';
   if(d.status!=='confirmed'&&d.status!=='rejected')continue;
   let found;
   if(d.key==='minutes')found=d.subject===plan.totalMinutes;
   else if(d.key.startsWith('method:'))found=d.subject===method;
   else if(d.key.startsWith('constraint:'))found=documentation.includes(d.subject);
   else continue;
   if(found!==(d.status==='confirmed'))return '提案无法满足这项约束，请核实：'+d.text;
 }
}
module.exports={parse,choose,describe,advice,unquote,effective,review};
