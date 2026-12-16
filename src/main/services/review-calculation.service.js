'use strict';
// Numeric checks never evaluate text as code. Only unambiguous quantities in the same assertion are paired.
const {costs}=require('./learning-lab.service');
const {names}=require('./review-index.service');
const tidy=t=>t.normalize('NFKC').replace(/[\s*]/g,'');
const wrong=f=>f.role==='错误示例'||/不应|不正确|错误答案|误将/.test(f.quote);
const numeric=(x)=>Number.isSafeInteger(Number(x))&&Number(x)>=0;
const form=x=>Number.isInteger(x)?String(x):String(Number(x.toFixed(6)));
function arithmetic(t) {
  const found=[];
  if(/(?:[-负]|\d[,.])\d+(元|分|次|件|个)?[÷×/]/.test(t))return found;
  for(const m of t.matchAll(/(?<![\d.,负-])(\d+)(元|分|米|千克|件|个)?([÷×])(\d+)(次|件|人|个|米)?(?:=(\d+(?:\.\d+)?))?/gu)){
    const [,a,u='',op,b,v='',given]=m;
    if(!numeric(a)||!numeric(b))continue;
    const n=op==='÷'?(Number(b)?Number(a)/Number(b):null):Number(a)*Number(b);
    if(n!==null && !Number.isSafeInteger(Math.trunc(n)))continue;
    const unit=u+(op==='÷'&&u&&v?'/'+v:'');
    const result=n===null?'不可计算，除数不能为零':form(n)+unit;
    found.push({expr:a+u+op+b+v+(n!==null&&Number(form(n))!==n?'≈':'=')+result,
      mismatch:given!=null&&(n===null||Math.abs(Number(given)-n)>1e-6),
      a:Number(a),b:Number(b),u,v,n,op,given});
  }
  return found;
}
function extract(index,blueprint) {
  const cases=new Map(),issues=new Set(),equations=[],invalid=[];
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
  for(const f of index.fragments){
    if(!index.verify(f))throw Error('原文校验失败');
    const t=tidy(f.quote);
    if(wrong(f)){invalid.push(f);continue;}
    for(const eq of arithmetic(t))equations.push({...eq,ref:f});
    if(!/成功/.test(t)||!/调用|请求/.test(t))continue;
    const fees=[...t.matchAll(/(?:总费用|费用合计|共计|总花费|总成本|总计费用|花费)(?:为|是|共|:)?(\d+)(分|元)(?!钟)/g)];
    const counts=[...t.matchAll(/(?:总调用(?:次数)?|调用总次数|总请求(?:次数)?)(?:为|是|共|:)?(\d+)次|(?<![\d.,负-])(\d+)次(?:调用|请求)/g)];
    const successes=[...t.matchAll(/成功(?:调用)?(?:次数|数)?(?:分别为|改为|为|是|:|共)?(\d+次(?:[、和及与或,]\d+次)*)/g)];
    if(fees.length!==1 || counts.length!==1 || !successes.length)continue;
    if(/(?:\d[.,]|负|-)\d+(次|分|元)/.test(t)){issues.add('数据包含小数、分隔符或负数，请核对原始量与单位。');continue;}
    for(const s of successes)for(const n of s[1].matchAll(/\d+/g))add(fees[0][1],fees[0][2],counts[0][1]||counts[0][2],n[0],f);
  }
  if(blueprint.state==='ready'){
    for(const [i,activity] of (blueprint.activities||[]).entries()){
      for(const c of activity.cases||[]){
        if([c.costFen,c.attempts,c.successes].every(Number.isSafeInteger))
          add(c.costFen,'分',c.attempts,c.successes,{source:'blueprint',location:'第'+(i+1)+'项案例参数'});
      }
    }
  }
  // A different total or currency may mean a different exercise. Never blend their givens.
  const bases=new Set([...cases.values()].map(c=>[c.unit,c.costFen,c.attempts].join('/')));
  if(bases.size>1)issues.add('检测到不同总量或单位，请分别核对案例，不能混用条件。');
  return {cases:[...cases.values()],equations,invalid,issues:[...issues],ambiguous:bases.size>1};
}
function calculationReport(index,blue) {
  const {cases,equations,invalid,issues,ambiguous}=extract(index,blue);
  const lines=[...issues];
  if(invalid.length)lines.push('错误示例仅供纠错，不作为教师答案。'+index.citation(invalid[0]));
  const seen=new Set();
  for(const c of cases){
    const total=c.costFen+c.unit;
    const divide=(b,n)=>n===null?'不可计算（成功次数为零，除数不能为零）':
      total+'÷'+b+'次'+(n===Number(form(n))?'=':'≈')+form(n)+c.unit+'/次';
    const loc=[...new Set(c.refs.map(f=>names[f.source]+' · '+f.location))].join('、');
    lines.push('成功'+c.successes+'次｜原始数据：总计'+total+'，调用'+c.attempts+'次（'+loc+'）。');
    lines.push('系统复算：每次调用成本 '+divide(c.attempts,c.perCall)+'，每次成功成本 '+divide(c.successes,c.perSuccess)+'。');
    const answers=equations.filter(eq=>eq.op==='÷'&&eq.a===c.costFen&&eq.u===c.unit&&eq.v==='次'&&
      eq.given!==undefined&&!eq.mismatch&&eq.ref.role!=='目标'&&eq.ref.role!=='题干');
    const where=b=>{
      const refs=answers.filter(e=>e.b===b).map(e=>e.ref);
      return [...new Set(refs.map(f=>names[f.source]+' · '+f.location))].join('、')||'待核';
    };
    const zero=index.fragments.filter(f=>/除数(?:为|是|不能为)(?:0|零)|不能作除数|分母(?:为|是|不能为)(?:0|零)/.test(tidy(f.quote))&&!wrong(f));
    lines.push('原文对照：调用算式 '+where(c.attempts)+'，'+(c.successes===0?
      '零成功原因 '+([...new Set(zero.map(f=>names[f.source]+' · '+f.location))].join('、')||'待核'):
      '成功算式 '+where(c.successes))+'。');
    for(const eq of answers)if([c.attempts,c.successes].includes(eq.b))seen.add(eq);
  }
  if(cases.length)lines.push('系统复算只用于核对。条件、算式与教师答案分别取证，复算结果不代表原稿已写入。');
  for(const eq of equations){
    if(seen.has(eq))continue;
    lines.push((eq.mismatch?'算式冲突，请核对。':'')+'系统复算：'+eq.expr+'。'+index.citation(eq.ref,/[÷×]/));
  }
  if(!cases.length&&!equations.length)lines.push('未识别到可唯一复算的条件或算式，待核。');
  return {lines,conflict:ambiguous||issues.length>0||equations.some(eq=>eq.mismatch),count:cases.length,hasMath:!!(cases.length||equations.length)};
}

function timing(index,question) {
  const parts=new Map();
  for(const f of index.rows.filter(r=>r.source==='current')){
    const path=f.path||[];
    if(!['phase','duration','durationMinutes','minutes'].includes(path.at(-1))||!path.some(k=>k==='phases'||k==='activities'))continue;
    const key=JSON.stringify(path.slice(0,-1));
    if(!parts.has(key))parts.set(key,{});
    const row=parts.get(key);
    if(path.at(-1)==='phase')row.name=f.text;
    else if(/^\d+(?:\s*分钟)?$/.test(f.text.trim()))row.n=parseInt(f.text,10);
  }
  const data=[...parts.values()];
  if(index.partial||!data.length||data.some(p=>!p.name||!Number.isSafeInteger(p.n)))return {lines:['当前范围没有完整且可相加的环节时长，待核。']};
  const total=data.reduce((n,p)=>n+p.n,0);
  const active=data.filter(p=>/实操|动手|操作|练习|实验|实训|演练|探究|实践/.test(p.name)&&!/讲解|演示|介绍|非实操/.test(p.name));
  const practice=active.reduce((n,p)=>n+p.n,0);
  const lines=['正文教学环节合计 '+data.map(p=>p.n).join('+')+'='+total+'分钟。'];
  if(active.length&&total>0)lines.push('按环节名称识别的实操 '+active.map(p=>p.n).join('+')+'='+practice+'分钟，占 '+practice+'÷'+total+'≈'+(100*practice/total).toFixed(2)+'%。');
  else lines.push('实操分类待核，不能据此断言为零。');
  const goals=[...tidy(question).matchAll(/(\d+)分钟(?:的)?(总课时|总时长|实操|练习)/g)];
  const conflict=goals.some(g=>/实操|练习/.test(g[2])?active.length&&Number(g[1])!==practice:Number(g[1])!==total);
  if(conflict)lines.push('与要求的时长存在冲突，请核对。');
  return {lines,conflict,complete:!!active.length&&total>0};
}
module.exports={extract,arithmetic,calculationReport,timing};
