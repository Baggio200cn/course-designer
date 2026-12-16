'use strict';
// Numeric checks never evaluate text as code. Only unambiguous quantities in the same assertion are paired.
const {checkAnswers}=require('./review-answer.service');
const {costs}=require('./learning-lab.service');
const {names}=require('./review-index.service');
const {applicability}=require('./review-meaning.service');
const tidy=t=>t.normalize('NFKC').replace(/[\s*]/g,'');
const wrong=f=>f.role==='错误示例'||/不应|不正确|错误答案|误将/.test(f.quote);
const numeric=(x)=>Number.isSafeInteger(Number(x))&&Number(x)>=0;
const {form,arithmetic,writtenExpression,incomplete}=require('./review-equation.service');
const {participation}=require('./review-action.service');
function extract(index,blueprint) {
  const cases=new Map(),issues=new Set(),equations=[],invalid=[];
  let unsupported=false;
  const add=(fee,unit,count,success,f)=>{
    if(!unit || ![fee,count,success].every(numeric))return;
    let values;
    try {values=costs(Number(fee),Number(count),Number(success));}
    catch {issues.add('次数超出范围或分母无效，原始数据待核。');return;}
    const key=[unit,fee,count,success].join('/');
    if(!cases.has(key))cases.set(key,{...values,unit,sources:new Set(),refs:[]});
    const entry=cases.get(key);
    entry.sources.add(f.source);
    entry.refs.push(f);
  };
  for(const [i,f] of index.fragments.entries()){
    if(!index.verify(f))throw Error('原文校验失败');
    const t=tidy(f.quote);
    if(wrong(f)){invalid.push(f);continue;}
    if(applicability(index,f,i).status!=='active')continue;
    const parsed=arithmetic(t);
    if(incomplete(t,parsed))unsupported=true;
    for(const eq of parsed)equations.push({...eq,ref:f});
    if(!/成功/.test(t)||!/调用|请求/.test(t))continue;
    const fees=[...t.matchAll(/(?:总费用|费用合计|共计|总花费|总成本|总计费用|花费)(?:为|是|共|:)?(\d+)(分|元)(?!钟)/g)];
    const counts=[...t.matchAll(/(?:总调用(?:次数)?|调用总次数|总请求(?:次数)?)(?:为|是|共|:)?(\d+)次|(?<![\d.,负-])(\d+)次(?:调用|请求)/g)];
    const successes=[...t.matchAll(/成功(?:调用)?(?:次数|数)?(?:分别为|改为|为|是|:|共)?(\d+次(?:[、和及与或,]\d+次)*)/g)];
    if(fees.length!==1 || counts.length!==1 || !successes.length)continue;
    if(/(?:\d[.,]|负|-)\d+(次|分|元)/.test(t)){unsupported=true;continue;}
    for(const s of successes)for(const n of s[1].matchAll(/\d+/g))add(fees[0][1],fees[0][2],counts[0][1]||counts[0][2],n[0],f);
  }
  if(blueprint.state==='ready'){
    const {numberOf}=require('./review-scope.service');
    const accepts=o=>o&&(!numberOf(o)||(!index.scope?.course&&(!index.scope?.lesson||numberOf(o)===index.scope.lesson)));
    const groups=[blueprint,...(blueprint.lessons||[])].filter(accepts);
    for(const group of groups)for(const [i,activity] of (group.activities||[]).entries()){
      if(!accepts(activity))continue;
      for(const c of activity.cases||[]){
        if(!accepts(c))continue;
        if([c.costFen,c.attempts,c.successes].every(Number.isSafeInteger))
          add(c.costFen,'分',c.attempts,c.successes,{source:'blueprint',version:index.versions.blueprint,digest:require('./review-index.service').hash(JSON.stringify(c)),location:'第'+(i+1)+'项案例参数'});
      }
    }
  }
  // A different total or currency may mean a different exercise. Never blend their givens.
  const bases=new Set([...cases.values()].map(c=>[c.unit,c.costFen,c.attempts].join('/')));
  if(bases.size>1)issues.add('检测到不同总量或单位，请分别核对案例，不能混用条件。');
  return {cases:[...cases.values()],equations,invalid,issues:[...issues],unsupported,ambiguous:bases.size>1};
}
function describeSources(refs){
  const locations=new Map();
  for(const r of refs){
    const label=names[r.source];
    if(!locations.has(label))locations.set(label,new Set());
    locations.get(label).add(r.location);
  }
  return [...locations].map(([source,places])=>source+' · '+[...places][0]+(places.size>1?'等'+places.size+'处':'')).join('、')||'待核';
}
function calculationReport(index,blue) {
  const {cases,equations,invalid,issues,unsupported,ambiguous}=extract(index,blue);
  const caseChecks=checkAnswers(index,cases,equations,ambiguous);
  const lines=[...issues];
  if(unsupported)lines.push('有未支持的单位、数字或复合表达，无法完整复算，待核。');
  if(invalid.length)lines.push('错误示例仅供纠错，不作为教师答案。'+index.citation(invalid[0]));
  const seen=new Set(),printed=new Set();
  for(const [i,c] of cases.entries()){
    const total=c.costFen+c.unit;
    const divide=(b,n)=>n===null?'不可计算（成功次数为零，除数不能为零）':
      total+'÷'+b+'次'+(n===Number(form(n))?'=':'≈')+form(n)+c.unit+'/次';
    const loc=describeSources(c.refs);
    lines.push('成功'+c.successes+'次｜原始数据：总计'+total+'，调用'+c.attempts+'次（'+loc+'）。');
    lines.push('系统复算：每次调用成本 '+divide(c.attempts,c.perCall)+'，每次成功成本 '+divide(c.successes,c.perSuccess)+'。');
    const answers=equations.filter(eq=>eq.op==='÷'&&eq.a===c.costFen&&eq.u===c.unit&&eq.v==='次'&&
      eq.given!==undefined&&!eq.mismatch&&eq.ref.role!=='目标'&&eq.ref.role!=='题干');
    // Reuse the same scoped cells that determine completeness. Identical
    // divisors in a different case are not evidence for this answer.
    const where=role=>describeSources(caseChecks[i].evidence.map(e=>e[role]).filter(Boolean));
    lines.push('教师答案原文对照：调用算式 '+where('perCall')+'，'+(c.successes===0?
      '零成功原因 '+where('reason'):
      '成功算式 '+where('perSuccess'))+'。');
    for(const eq of answers)if(!eq.conversion&&[c.attempts,c.successes].includes(eq.b))seen.add(eq);
  }
  if(cases.length)lines.push('系统复算只用于核对。条件、算式与教师答案分别取证，复算结果不代表原稿已写入。');
  for(const eq of equations){
    const repeat=eq.op==='÷'&&!eq.u&&!eq.v&&!eq.mismatch&&cases.some(c=>c.costFen===eq.a&&
      [c.attempts,c.successes].includes(eq.b)&&c.sources.has(eq.ref.source)&&eq.b>0);
    if(seen.has(eq)||repeat)continue;
    const key=JSON.stringify([eq.expr,eq.mismatch,eq.given,eq.unitConflict]);
    if(printed.has(key))continue;
    printed.add(key);
    const notice=eq.unitUnverified?'等号左侧未注明单位，只核算数值，单位待核。':eq.unitUnknown?'单位待核，请核对原式的单位和分母。':eq.unitConflict?'算式单位或换算结果冲突，请核对。':eq.mismatch?'算式冲突，请核对。':'';
    const conversion=eq.conversion?'，换算为 '+eq.conversion:'';
    lines.push(notice+'系统复算：'+eq.expr+conversion+'。'+index.citation(eq.ref,/[÷×+−\-]/));
  }
  if(!cases.length&&!equations.length)lines.push('未识别到可唯一复算的条件或算式，待核。');
  return {lines,caseChecks,unsupported,conflict:caseChecks.some(row=>row.status==='conflict')||ambiguous||issues.length>0||equations.some(eq=>eq.mismatch),count:cases.length,hasMath:!!(cases.length||equations.length)};
}

function timing(index,question,blue={}) {
  const parts=new Map();
  for(const f of index.rows.filter(r=>r.source==='current')){
    const path=f.path||[],key=path.at(-1);
    if(!['phase','duration','durationMinutes','minutes','studentActions','learnerActions'].includes(key)||!path.some(k=>k==='phases'||k==='activities'))continue;
    const id=JSON.stringify(path.slice(0,-1));
    if(!parts.has(id))parts.set(id,{});
    const row=parts.get(id);
    if(key==='phase')row.name=f.text;
    else if(key.endsWith('Actions'))row.actions=f.text;
    else if(/^\d+(?:\s*分钟)?$/.test(f.text.trim())){
      const value=parseInt(f.text,10);
      if(row.n!=null&&row.n!==value)row.uncertain=true;
      row.n=value;
    }
  }
  const data=[...parts.values()];
  if(index.partial||!data.length||data.some(p=>!p.name||p.uncertain||!Number.isSafeInteger(p.n)||p.n<=0))
    return {lines:['当前范围没有完整且可相加的环节时长，待核。']};
  const total=data.reduce((n,p)=>n+p.n,0);
  for(const p of data)p.engagement=participation(p.name,p.actions);
  const active=data.filter(p=>p.engagement==='practice');
  const practice=active.reduce((n,p)=>n+p.n,0);
  const lines=['正文教学环节合计 '+data.map(p=>p.n).join('+')+'='+total+'分钟。'];
  const known=active.length>0&&!data.some(p=>p.engagement==='unclear');
  if(known)lines.push('按环节与学员活动核对，实操 '+active.map(p=>p.n).join('+')+'='+practice+'分钟，占 '+practice+'÷'+total+'≈'+(100*practice/total).toFixed(2)+'%。');
  else lines.push('学生实际动手的环节待核，不能仅凭名称确定时长或占比。');
  const goals=[...tidy(question).matchAll(/(\d+)分钟(?:的)?(总课时|总时长|实操|练习)/g)];
  for(const [,label,n] of tidy(question).matchAll(/(总课时|总时长|实操|练习)(?:时间|时长|共计|等于|为|共|是)?(\d+)分钟/g))
    goals.push([null,n,label]);
  const blueLesson=Array.isArray(blue.lessons)?blue.lessons.find(l=>l&&Number(l.session||l.lessonNumber)===index.scope?.lesson):blue;
  const activities=blueLesson?.activities;
  const ready=blue.state==='ready'&&blueLesson&&Number.isSafeInteger(blueLesson.minutes)&&blueLesson.minutes>0;
  const practiceKnown=ready&&activities?.length&&activities.every(a=>['explain','demonstrate','practice','review','buffer'].includes(a?.kind)&&Number.isSafeInteger(a.minutes)&&a.minutes>0);
  if(ready){
    goals.push([null,blueLesson.minutes,'总课时']);
    let msg='已确认蓝图总课时 '+blueLesson.minutes+'分钟';
    if(practiceKnown){
      const p=activities.reduce((n,a)=>a.kind==='practice'?n+a.minutes:n,0);
      goals.push([null,p,'实操'],[null,activities.reduce((n,a)=>n+a.minutes,0),'总课时']);
      msg+='，实操 '+p+'分钟';
    }
    lines.push(msg+'。');
  }
  const missingBasis=/蓝图/.test(question)&&(!ready||/实操|练习/.test(question)&&!practiceKnown);
  if(missingBasis)lines.push('本节蓝图时长依据不完整，待核。');
  const gaps=goals.filter(g=>/实操|练习/.test(g[2])?known&&Number(g[1])!==practice:Number(g[1])!==total);
  if(gaps.length)lines.push('与要求的时长存在冲突。'+[...new Set(gaps.map(([,n,label])=>label+'应为 '+n+' 分钟'))].join('，')+'。');
  return {lines,conflict:gaps.length>0,complete:known&&!missingBasis,total,practice:known?practice:null};
}
module.exports={extract,arithmetic,calculationReport,timing,writtenExpression};
