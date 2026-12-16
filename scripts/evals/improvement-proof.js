'use strict';
// Offline, trusted checkouts only. No provider, login material, database or publisher is loaded by this runner.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {event}=require('../deploy/course-improvement');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const normalized=file=>fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const drivers={
  obligations:{sha:'421dc37af760a4be7c5cede625742e92502ed821d5ccb6c7fdedaaacdf916965',
    cases:'not-yet paragraph permit-only no-mandate suffix late vague not-active approved may-choose-material must-after-lab approval-gate no-edit target-invert target-alias same end quote-match quote-incorrect one-wrong switch not-declarative quoted-question two-parts'.split(' ')},
  assertions:{sha:'0999d2f2337d4c79803f9450fbc286a1abbcc727545b196c3c1371be218ccf35',
    cases:'another-talk staff conditional true-false misconception paper-digital double-negative quotation area decimal-rate defer why title same heading-inline heading-rows heading-label heading-scope article heading-math positive-range invalid-lesson-request manager teacher-instructs teacher-as-recipient absent-learner lesson-condition approval-fulfilled question question-separate countercharge positivecharge conflicting different-deliverable negative-only replace-delivery off-topic-quote deceptive other-open bad-no-citation discuss scale-other mass-rate decimal-divisor area-2 area-mixed wrong-dimension wrong-rate wrong-scale decimal-trap unsupported unsupported-op gate-approval negative-later unsure narrow-2 narrow-3 contradictory no-authority negative-approval quoted-edit'.split(' ')},
  pair:{sha:'abedd9ae586bb979902665c32da3fb9f55c713ca045789a5720f3f075255c7b8',
    cases:'tail paraphrase length segments negative followup multi duplicate conflict six reordered partial wrong-example reading free-path unrelated'.split(' ')},
  holdout:{sha:'f9bb9a11ca3bf754784e8884ca4b539750f5fbb1e1bab62203f7e2b5f7a4b0e9',
    cases:'yuan units ambiguous equation div-zero nonmath no-upstream negated secret held-quote false-example multi-scope'.split(' ')}
};
const inputs=[
  ...['revision-audit','review-index','review-report','review-grounding','review-calculation','review-scope',
    'review-meaning','revision-evidence','course-material-write','material-version','artifact-revision','learning-lab',
    'review-action','learner-work','criterion-compatibility','criterion-evidence','criterion-status','learner-vocabulary','review-answer','review-equation','lesson-requirements','lesson-evidence-graph',
    'teaching-plan-contract','confirmed-handoff','review-agreement','revision-constraints','teacher-conversation',
    'revision-repair','teacher-execution','quality-signal','blueprint-delivery','micro-understanding','micro-planner','video-edit-scope','quiz','homework']
    .map(name=>'src/main/services/'+name+'.service.js'),
  ...['revision','quiz','homework','lesson','schedule','ppt','micro-planner','micro-video'].map(n=>'src/main/ipc/v2/'+n+'.handlers.js'),
  'src/shared/teaching-preservation.js','src/main/services/teacher-dialogue-policy.js','src/shared/teacher-turn-policy.js','src/shared/teacher-edit-segment.js','src/shared/teacher-edit-fields.js'
];
function rules(root) {
  return sha(JSON.stringify(inputs.map(name=>{
    const f=path.join(root,name);
    return [name,fs.existsSync(f)?sha(normalized(f)):null];
  })));
}
function checkResult(kind,output,code){
  const expected=drivers[kind].cases;
  if(!Array.isArray(output?.results)||output.results.length!==expected.length||output.total!==expected.length)throw Error('样本数与冻结清单不符');
  const cases=output.results.map((r,i)=>{
    if((r.id||r.name)!==expected[i]||typeof r.pass!=='boolean'||r.error)throw Error('样本异常或顺序与冻结清单不符');
    if(kind==='pair'&&(!r.checks||!['content','protected','noLeak','truth'].every(k=>typeof r.checks[k]==='boolean')||
      r.pass!==Object.values(r.checks).every(x=>x===true)))throw Error('评审无效');
    const signals=[];
    if(kind==='assertions'){
      if(r.group!==(i<13?'disclosed':'supplement'))throw Error('公开题与补充组归属有误');
      if(r.readOnly!==undefined){
        if(typeof r.readOnly!=='boolean'||typeof r.expected!=='boolean'||r.pass!==(r.readOnly===r.expected))throw Error('意图判定回执无效');
      }else if(!r.unchanged||r.requests>1||!Number.isInteger(r.requests)||typeof r.reply!=='string')throw Error('需核对只读或输入回执');
    }
    if(kind==='obligations'){
      if(r.readOnly!==undefined){
        if(typeof r.readOnly!=='boolean'||r.allowed!==null&&!Array.isArray(r.allowed)||!Array.isArray(r.protected))
          throw Error('局部范围回执不完整');
      }else if(typeof r.reply!=='string'||!Number.isInteger(r.pending)||r.pending<0||!Array.isArray(r.issues)||!Array.isArray(r.checks)){
        throw Error('证据或待核项回执不完整');
      }
    }
    if(kind==='pair'){
      if(!r.checks.noLeak)signals.push('field_leak');
      if(!r.checks.protected)signals.push('unauthorized_edit');
      if(!r.checks.truth){
        const denial=['tail','length','segments','paraphrase','six'].includes(expected[i]) &&
          /正文没有滑块范围|仅上游有滑块范围/.test(r.answer);
        signals.push(denial?'false_denial':'citation_conflict');
      }
      if(expected[i]==='six'){
        if(typeof r.checks.answers!=='boolean'||typeof r.checks.answered!=='boolean')throw Error('缺少逐项结果');
        if(!r.checks.answered||!r.checks.answers)signals.push('answer_missing');
      }
    }
    return {id:expected[i],pass:r.pass,signals,output:sha(r.answer||r.reply||JSON.stringify(r)),...(kind==='assertions'?{group:r.group}:kind==='obligations'?{group:i<2?'disclosed':'supplement'}:{})};
  });
  const passed=cases.filter(x=>x.pass).length;
  if(passed!==output.passed||code!==Number(passed!==cases.length))throw Error('评审状态与明细不符');
  return {cases,passed,total:cases.length};
}
function run(root,kind){
  const driver=path.resolve(__dirname,['assertions','obligations'].includes(kind)?'../verify-review-'+kind+'.js':'../verify-audit-'+kind+'.js');
  const guard=path.join(__dirname,'offline-replay-guard.js');
  const signature=sha(normalized(driver));
  if(signature!==drivers[kind].sha)throw Error('冻结样例已经改变');
  const start=Date.now();
  const proc=spawnSync(process.execPath,['-r',guard,driver,root],{cwd:root,env:{
    PATH:process.env.PATH, ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}),
    NODE_ENV:'test',LANG:'C.UTF-8'
  },encoding:'utf8',timeout:80000,maxBuffer:2000000,windowsHide:true});
  if(proc.signal||proc.error||![0,1].includes(proc.status)||!proc.stdout)throw Error('回放环境阻塞');
  const results=checkResult(kind,JSON.parse(proc.stdout),proc.status);
  return {suite:kind,signature,elapsedMs:Date.now()-start,exit:proc.status,rawDigest:sha(proc.stdout),...results};
}
function observations(run){
  const byType=new Map();
  for(const row of run.cases)for(const key of row.signals){
    if(!byType.has(key))byType.set(key,[]);
    byType.get(key).push(row.id);
  }
  return [...byType].map(([kind,cases])=>({...event({stage:'design',kind,scope:'system'}),cases}));
}
function status(before,after,control){
  if(![before,after,control].every(x=>x?.cases?.length&&x.cases.every(r=>typeof r.pass==='boolean'))||
     !after.cases.some(c=>c.id==='six'))return '评审无效';
  const old=before.cases.find(c=>c.id==='six');
  if(!old||old.pass)return '缺少原故障复现';
  if(!after.cases.every(c=>c.pass)||!control.cases.every(c=>c.pass))return '回归失败';
  return '受控回放通过，待独立复审';
}
function prove(before,after){
  const base=fs.realpathSync(before),candidate=fs.realpathSync(after);
  const previous=rules(base),next=rules(candidate);
  if(previous===next||base===candidate)throw Error('不能用相同版本证明改进');
  const old=run(base,'pair'),oldControl=run(base,'holdout');
  const updated=run(candidate,'pair'),controls=run(candidate,'holdout');
  if(rules(base)!==previous||rules(candidate)!==next)throw Error('回放期间版本已改变');
  return {
    fixture:'read-only-six/controlled-projection',node:process.version,trace:'user-reported-six-questions',
    observedSignals:observations(old),remainingSignals:observations(updated),
    before:{rules:previous,core:old,controls:oldControl},after:{rules:next,core:updated,controls},
    evaluator:sha(normalized(__filename)),result:status(old,updated,controls),
    requiresIndependentReview:true,mayDeploy:false,mayWriteCourse:false,mayTrainModel:false,
    rawStudentOrTeacherData:false,providerCalls:0
  };
}
// New checks become public regressions after an independent review. They never
// become blind scores. Results must come from the committed evaluator, and the
// source manifest is checked on both sides of the run.
function proveReview(before,after,suite='assertions'){
  if(!['obligations','assertions'].includes(suite))throw Error('未知复审回放');
  const base=fs.realpathSync(before),candidate=fs.realpathSync(after);
  const previous=rules(base),next=rules(candidate);
  if(previous===next||base===candidate)throw Error('不能用相同版本证明改进');
  const old=run(base,suite),updated=run(candidate,suite);
  if(rules(base)!==previous||rules(candidate)!==next)throw Error('回放期间版本已改变');
  const groups=['disclosed','supplement'].map(group=>{
    const before=old.cases.filter(x=>x.group===group),after=updated.cases.filter(x=>x.group===group);
    return {group,total:before.length,previous:before.filter(x=>x.pass).length,next:after.filter(x=>x.pass).length,
      fixed:before.filter((x,i)=>!x.pass&&after[i].pass).map(x=>x.id),
      regressed:before.filter((x,i)=>x.pass&&!after[i].pass).map(x=>x.id)};
  });
  return {fixture:'independent-feedback/public-replay',inputs,node:process.version,
    before:{rules:previous,checks:old},after:{rules:next,checks:updated},groups,evaluator:sha(normalized(__filename)),
    result:old.passed===old.total?'缺少原故障复现':updated.passed===updated.total?'受控回放通过，待独立复审':'回归失败',
    requiresIndependentReview:true,blind:false,mayDeploy:false,mayWriteCourse:false,mayTrainModel:false,
    rawStudentOrTeacherData:false,providerCalls:0};
}
function store(report,parent){
  // Always create a fresh, private audit directory. Do not overwrite a previous result.
  const directory=fs.mkdtempSync(path.join(fs.realpathSync(parent),'isolated-review-'));
  fs.chmodSync(directory,0o700);
  const bytes=JSON.stringify(report,null,2)+'\n';
  const file=path.join(directory,'proof.json');
  fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
  if(sha(fs.readFileSync(file))!==sha(bytes))throw Error('未读回同一份审计回执');
  return {directory:path.basename(directory),sha:sha(bytes),status:report.result};
}
module.exports={prove,proveReview,rules,checkResult,status,observations};
if(require.main===module){
  let report;
  try{
    const [before,after,parent]=process.argv.slice(2);
    if(!before||!after||!parent)throw Error('缺少隔离版本');
    const mode=process.argv[5];
    if(mode&&!['--assertions','--obligations'].includes(mode))throw Error('未知评审方式');
    report=mode?proveReview(before,after,mode.slice(2)):prove(before,after);
    if(!report.result.startsWith('受控回放通过'))process.exitCode=1;
  }catch(e){
    report={result:/环境阻塞|ENOENT|缺少隔离/.test(e.message)?'环境阻塞':'评审无效',mayDeploy:false};
    process.exitCode=2;
  }
  const parent=process.argv[4];
  console.log(JSON.stringify(parent?store(report,parent):report));
}
