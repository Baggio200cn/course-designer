'use strict';
// Integrity of proposed edits only. Never grants permission, writes data or calls a model.
// Keep the shared, UI-compatible equality checks. Also check measured quantities
// and their relationships server side on both proposal and acceptance.
const guard=require('../../shared/teaching-preservation');
const {arithmetic}=require('./review-equation.service');
const {keep}=require('./review-agreement.service');
function loss(message,kind='unfulfilled'){
  throw Object.assign(Error(message+'，原稿已保留。'),{code:'CONTENT_LOSS',kind});
}
const normalize=s=>String(s||'').normalize('NFKC').replace(/<br\s*\/?>/gi,'\n')
  .replace(/\*\*|[ \t]/g,'').replace(/−/g,'-')
  .replace(/(?<=\d|\d[元角分米克次人件])\*(?=\d)/g,'×')
  .replace(/(?<=\d|\d[元角分米克次人件])\/(?=\d)/g,'÷');
function statements(t){
  const lines=[];
  for(const sentence of t.split(/[\n。;；！？!?|]/)){
    if(!sentence.includes('='))continue;
    // Wrong examples are intentionally preserved as teaching material. A
    // subsequent correction or teacher answer starts a new assertion.
    for(const part of sentence.split(/(?=正确(?:答案|算式)|正解|改正后|纠正后|应为|教师(?:参考)?答案|参考答案)/u)){
      if(!part.includes('=')||/错误示例|错例|误区|错误(?:的)?(?:答案|算式|示范)|误将|反例|判断.{0,12}正误|指出错误|说法错误|是否正确|不成立|[≈]|约等|四舍五入/.test(part))continue;
      let start=0,declared;
      for(const e of arithmetic(part)){
        const prefix=part.slice(start,e.at);
        start=e.at+1;
        if(e.given===undefined)continue;
        const count=[...prefix.matchAll(/成功(?:调用)?(?:次数|数)?(?:为|是|改为|:)?(\d+)次/g)].at(-1);
        if(count)declared=Number(count[1]);
        const role=[...prefix.matchAll(/每次(成功|调用|请求)/g)].at(-1)?.[1];
        lines.push({...e,declared,role:role==='请求'?'调用':role,
          scalar:[e.a,e.op,e.b,Number(e.given)].join('|'),
          signature:[e.a,e.u,e.op,e.b,e.v,Number(e.given),e.unitGiven].join('|')});
      }
    }
  }
  return lines;
}
function verifyMath(before,after,request,brief){
  const old=statements(before),next=statements(after);
  const claim=e=>JSON.stringify([e.signature,e.role,e.declared]);
  const existing=new Set(old.map(claim));
  const active=new Set(next.map(e=>e.signature));
  const changed=new Set(old.filter(e=>!active.has(e.signature)).map(e=>e.scalar));
  const reset=/(?:替换|更正|修正|改成|改为|换算|修改单位)/.test(request);
  for(const eq of next){
    if(existing.has(claim(eq)))continue;
    if(eq.unitUnknown)loss('新增算式的结果单位或分母无法核实，请将单位和解释分开书写','calculation_error');
    if(eq.mismatch)loss('新增算式的数值或单位与复算结果不符。系统复算为 '+eq.expr,'calculation_error');
    if(!reset&&changed.has(eq.scalar))loss('算式的单位发生变化，请核对原始量与分母');
    if(eq.op!=='÷'||!eq.role||eq.v!=='次')continue;
    if(eq.role==='成功'&&eq.declared!==undefined&&eq.declared!==eq.b)
      loss('每次成功成本的分母与本例成功次数不符','calculation_error');
    // Unrelated omitted prose must not disable checks on complete input rows.
    if(eq.u!=='分'||!brief?.caseCount||brief.cases?.length!==brief.caseCount)continue;
    const matching=brief.cases.filter(c=>c.costFen===eq.a);
    if(matching.length&&!matching.some(c=>(eq.declared===undefined||c.successes===eq.declared)&&
        eq.b===(eq.role==='调用'?c.attempts:c.successes)))
      loss('每次'+eq.role+'成本的分母与本节已确认的案例不符','calculation_error');
  }
}
// A duration belongs to an activity. Finding the number elsewhere (for
// example in lecture time instead of practice time) does not preserve it.
function minutes(text) {
  const result=new Set();
  const kinds=[['实操','实操(?:练习)?|实训|实践|练习|动手操作'],['总时长','总课时|本节|总时长|总时间|全课|总计|合计|总课长']];
  for(const s of text.split(/[\n,，。;；|]/)){
    for(const [label,pattern] of kinds){
      const left=new RegExp('(?:'+pattern+')(?:时间|时长|共计|共|为|计|用时|安排|留出|是|占|:|\\(|约|需要){0,3}(\\d+)分钟','gu');
      const right=new RegExp('(?<![\\d.])(\\d+)分钟(?:用于|的|用作|进行|留给|安排|做|为|是|作|给){0,2}(?:'+pattern+')','gu');
      for(const m of [...s.matchAll(left),...s.matchAll(right)])result.add(label+':'+Number(m[1]));
    }
  }
  return result;
}
function verifyTime(before,after,request,brief){
  const required=minutes(keep(request).join('，'));
  if(brief?.practiceMinutes>0)required.add('实操:'+brief.practiceMinutes);
  if(brief?.totalMinutes>0)required.add('总时长:'+brief.totalMinutes);
  if(!required.size)return;
  const old=minutes(before),next=minutes(after);
  for(const key of required){
    const [label,amount]=key.split(':');
    if(old.has(key)&&!next.has(key))loss('未保留'+label+amount+'分钟');
    for(const candidate of next){
      if(candidate.startsWith(label+':')&&candidate!==key&&!old.has(candidate)&&
        // Separate short activities may add up to the agreed practice total.
        (label==='总时长'||old.has(key)&&next.size===1||Number(candidate.split(':')[1])>Number(amount)))
        loss('新写入的'+label+'分钟数与保留项不符');
    }
  }
}
function verifyRule(before,after,request,brief){
  const locked=keep(request).join('，');
  const zero=/(?:[零0]次成功|零成功|无成功|没有成功|成功(?:调用)?(?:次数|数)?(?:为|是)?[零0]次?)/;
  const impossible=/(?:不可|不能|无法)(?:再|进行)?(?:计算|核算|求出)|无定义/;
  const reason=/(?:分母|除数)(?:为|是|不(?:可|能)为|不得为)[零0]|[零0].{0,6}不能作(?:为)?(?:分母|除数)/;
  if((zero.test(locked)||brief?.cases?.some(c=>c.successes===0))&&zero.test(before)&&impossible.test(before)){
    if(!zero.test(after)||!impossible.test(after)||reason.test(before)&&!reason.test(after))
      loss('未保留零成功结论或分母为零的数学原因');
  }
  const charge=/失败(?:调用)?.{0,7}(?<!不)(?:计费|扣费|收费)/;
  const assumption=/假设|假定|约定|设定|本例按|仅限本例/;
  if((charge.test(locked)||brief?.activities?.some(a=>charge.test(a.assumption)))&&charge.test(before)&&
      (!charge.test(after)||/失败.{0,8}(?:不|免|无需)(?:再|收取)?(?:计费|扣费|收费|费用)|只(?:有)?成功.{0,6}计费/.test(after)||
       assumption.test(before)&&!assumption.test(after)))loss('未保留案例的计费假设或适用条件');
}
// A distractor, a cited counterexample and the answer key play different
// roles. Never recalculate the learner's choices as if all were assertions.
const contextual=/^(options|choices|distractors|misconception|wrongExample|counterexample|source|sources|additionalSources|preparationCitation|excerpt|generationLineage|metadata)$/i;
function protect(original,text,instruction,evidence,path=[]){
  guard.protect(original,text,instruction);
  if(original===text||path.some(key=>contextual.test(key)))return;
  const request=normalize(instruction).split('\n已确认的理解:')[0];
  const brief=evidence?.state==='ready'?evidence.requirementSummary:undefined;
  function visit(old,value) {
    if(old===value)return;
    if(value&&typeof value==='object'){
      for(const [key,child] of Object.entries(value))if(!contextual.test(key))visit(old?.[key],child);
      return;
    }
    if(typeof value!=='string')return;
    const before=typeof old==='string'?normalize(old):'',after=normalize(value);
    verifyMath(before,after,request,brief);
    verifyTime(before,after,request,brief);
    verifyRule(before,after,request,brief);
  }
  visit(original,text);
}
module.exports={...guard,protect};
