'use strict';
// Offline only. No production database, model, deployment or rule writer is imported here.
const catalog = Object.freeze({
  audit_format:['Y01','Y03','Y04','Y13'],
  write_unverified:['Y05','Y08','Y31','Y32'],
  archive_failure:['Y09','Y18','Y26'],
  media_missing:['Y14','Y32'],
  scope_conflict:['Y05','Y06','Y09'],
  teacher_correction:['Y28','Y29']
});
const scopes=['lesson','teacher','school','system'];
const stages=['prep','blueprint','schedule','design','ppt','lecture','quiz','homework','video','report'];
function event(input) {
  const {kind,scope,stage}=input;
  if(!Object.hasOwn(catalog,kind) || !scopes.includes(scope) || !stages.includes(stage))throw Error('无法归类，留待人工核对');
  if(kind==='teacher_correction' && scope==='system')throw Error('教师反馈须独立复现后才能归为系统缺陷');
  return {kind,scope,stage,ledger:[...catalog[kind]]};
}
function fromJournal(line) {
  const match=String(line).match(/\[course-check\] (\w+) (\w+)$/);
  if(!match)return null;
  try{return event({kind:match[1],stage:match[2],scope:'system'});}catch{return null;}
}
function summarize(events) {
  const counts=new Map();
  for(const row of events){
    const safe=event(row);
    const key=[safe.scope,safe.stage,safe.kind].join('/');
    counts.set(key,{...safe,occurrences:1+(counts.get(key)?.occurrences||0)});
  }
  return [...counts.values()];
}
function assess(input,run) {
  const safe=event(input);
  if(safe.scope!=='system')return {...safe,status:'仅原范围待核'};
  const {before,after,holdout,control}=run;
  let status='待人工复核';
  if([before,after,holdout,control].includes('blocked'))status='环境阻塞';
  else if(run.invalid===true)status='评审无效';
  else if(before!=='fail')status='未复现或缺基线';
  else if([after,holdout,control].includes('fail'))status='回归失败';
  else if([after,holdout,control].every(outcome=>outcome==='pass'))status='候选通过，待授权';
  return {...safe,status};
}
module.exports={event,fromJournal,summarize,assess};
if(require.main===module){
  const events=require('node:fs').readFileSync(0,'utf8').split('\n').map(fromJournal).filter(Boolean);
  console.log(JSON.stringify(summarize(events)));
}
