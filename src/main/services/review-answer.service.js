'use strict';
// A source-local answer must contain the two applicable derivations (or an
// explanation of a zero divisor). Recomputing from givens is a separate step.
// No inferred number, model paraphrase or quote from another version may fill a cell.
const {applicability}=require('./review-meaning.service');
const {ordinal}=require('./review-scope.service');
const {names,hash}=require('./review-index.service');
const section=/(?:教师(?:参考)?答案|参考解答|标准答案|教师用答案|教师参考解答)[：:（(]|^(?:教师(?:参考)?答案|参考解答|标准答案)$/;
const reset=/错误(?:示例|答案|算式|计算示例)|反例|错例|^题干|^(?:学生|学员|课堂|小组)?(?:练习|任务|问题)|^思考|^学员交付|^要求|待补|待填|待解|请补|请解答|对照教师|匹配教师|查阅|见答案|请判断|自行计算|没有给出|尚未提供|^略$/;
const zero=/成功(?:调用)?(?:次数)?(?:为|数为|等于|改为)?[零0]次?|零成功|无成功|没有成功/;
const undefinedResult=/(?:不可|无法|不能|不能够)(?:再|进行)?(?:计算|核算|求出)|无定义/;
const because=/(?:分母|除数)(?:为|是|不(?:可|能|允许)为|不得为)[零0]|[零0][，,]?(?:故|所以|因而)?不能(?:作|充当|做)(?:为)?(?:分母|除数)/;
function cells(index,equations){
  const byFragment=new Map();
  for(const e of equations){
    if(!byFragment.has(e.ref))byFragment.set(e.ref,[]);
    byFragment.get(e.ref).push(e);
  }
  const lines=[];
  let key,inside=false,lastZero=false,scenario;
  for(const [i,f] of index.fragments.entries()){
    const t=f.quote.normalize('NFKC').replace(/[\s*]/g,'');
    const typed=/教师(?:参考)?答案|参考解答|标准答案/.test(f.location);
    if(f.key!==key){key=f.key;inside=typed;lastZero=false;scenario=undefined;}
    if(section.test(t))inside=true;
    if(reset.test(t)||/题干|目标|错误示例/.test(f.role)||applicability(index,f,i).status!=='active'){
      inside=false;lastZero=false;scenario=undefined;continue;
    }
    if(!typed&&!inside)continue;
    // A case heading may bind subsequent sentences within this field.
    // Do not propagate any scenario across a section or a list of alternatives.
    const heading=t.match(/^(?:成功(?:调用)?(?:次数|数)?(?:为|改为|是|:)?)(\d+)次[。:：]?\s*$/);
    if(heading)scenario=Number(heading[1]);
    else if(/案例|情形|场景|成功(?:调用)?(?:次数)?\d+次|分别为/.test(t))scenario=undefined;
    const noSuccess=zero.test(t)||scenario===0;
    const explanation=(noSuccess||lastZero)&&because.test(t);
    const conclusion=noSuccess&&undefinedResult.test(t);
    const calculated=byFragment.get(f)||[];
    const entries=calculated.filter(e=>e.op==='÷').map((e,j,list)=>{
      // Scope the operand label to this particular formula, even when there
      // are two distinct denominators on one line.
      const context=t.slice(j?list[j-1].at+1:0,e.at);
      const n=[...context.matchAll(/成功(?:调用)?(?:次数|数)?(?:为|改为|是|:)?(\d+)次/g)].at(-1);
      const kind=[...context.matchAll(/每次(成功|调用|请求)/g)].at(-1)?.[1];
      return {e,role:kind==='成功'?'success':kind?'call':undefined,declared:n?Number(n[1]):scenario};
    });
    if(entries.length||explanation||conclusion)lines.push({f,entries,explanation,conclusion});
    lastZero=conclusion;
  }
  return lines;
}
function ref(f,index){
  const {source,location,version,digest,start,end}=f;
  return {source,location,version:version||index.versions[source],digest:digest||hash(JSON.stringify([location,version])),start,end};
}
function checkFor(source,c,lines,index){
  const initial=c.refs.filter(f=>f.source===source);
  let call,success,conclusion,reason;
  const errors=[];
  for(const row of lines){
    const {f,entries}=row;
    if(f.source!==source)continue;
    for(const {e,declared,role} of entries){
      if(e.u!==c.unit||e.a!==c.costFen||e.v!=='次'||e.given===undefined)continue;
      if(declared!=null&&declared!==c.successes)continue;
      const part=role||(declared!=null?'success':e.b===c.attempts?'call':e.b===c.successes?'success':null);
      if(!part)continue;
      if(part==='success'&&declared==null&&e.b!==c.successes)continue;
      const divisor=part==='success'?c.successes:c.attempts;
      if(divisor===0||divisor!==e.b||e.mismatch){errors.push(f);continue;}
      if(!e.unitGiven)continue;
      if(part==='call')call=f;
      else success=f;
    }
    if(c.successes===0){
      if(row.conclusion)conclusion=f;
      if(row.explanation)reason=f;
    }
  }
  const pieces={givens:!!initial.length,perCall:!!call,perSuccess:c.successes===0?!!conclusion:!!success,
    ...(c.successes===0?{reason:!!reason}:{})};
  return {source,complete:Object.values(pieces).every(Boolean),pieces,conflict:errors.length>0,
    evidence:Object.fromEntries(Object.entries({perCall:call,perSuccess:success,reason}).filter(([,f])=>f).map(([key,f])=>[key,ref(f,index)])),
    refs:[...new Set([...initial.slice(0,1),call,success,conclusion,reason,...errors].filter(Boolean))].map(f=>ref(f,index))};
}
function checkAnswers(index,cases,equations,ambiguous){
  if(!cases.length)return [];
  const lines=cells(index,equations);
  return cases.map(c=>{
    const [body,...other]=['current','blueprint','prep'].map(source=>checkFor(source,c,lines,index));
    const upper=other.find(o=>o.complete&&!o.conflict);
    const conflict=ambiguous||body.conflict||other.some(s=>s.conflict);
    const status=conflict?'conflict':body.complete?'written':upper?'upstream':'pending';
    const chosen=status==='upstream'?upper:status==='conflict'&&!body.conflict?other.find(s=>s.conflict)||body:body;
    return {successes:c.successes,attempts:c.attempts,cost:c.costFen,unit:c.unit,status,refs:chosen.refs,
      evidence:[body,...other].map(row=>row.evidence).filter(e=>Object.keys(e).length),
      current:body.pieces,upstream:other.filter(o=>o.complete&&!o.conflict).map(o=>o.source)};
  });
}
function describe(row){
  const gaps=Object.entries(row.current).filter(([,v])=>!v).map(([k])=>({
    givens:'原始量',perCall:'调用算式',perSuccess:row.successes===0?'零成功结论':'成功算式',reason:'零分母原因'
  })[k]);
  const where=[...new Set(row.refs.map(r=>names[r.source]+' · '+r.location))].join('、');
  const status={conflict:'条件、答案或分母存在冲突',written:'正文已有条件、计算和教师答案',
    upstream:'完整答案只在已确认上游核实',pending:'未能核实完整教师答案'}[row.status];
  return '成功'+row.successes+'次 · '+status+(gaps.length?'。正文待核 '+gaps.join('、'):'')+(where?'（'+where+'）':'')+'。';
}
function countFor(text){
  const m=String(text).match(/([0-9０-９一二两三四五六七八九十]+)\s*(?:个|组|类|道|种)\s*(?:计算|对照|教学|课堂)?(?:案例|例题|算例|场景)/);
  return m&&ordinal(m[1]);
}
module.exports={checkAnswers,describe,countFor};
