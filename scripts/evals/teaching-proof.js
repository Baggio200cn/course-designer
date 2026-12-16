'use strict';
// Run the same frozen tasks against two trusted, local source snapshots.
// No training, publication, live DB, external API or escalation. The mock
// correction driver writes exclusively to a disposable OS temp directory.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {rules}=require('./improvement-proof');
const sha=txt=>crypto.createHash('sha256').update(txt).digest('hex');
const fileHash=f=>sha(fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n'));
const tasks={
  "review": {
    "file": "verify-professional-review.js",
    "sha": "12bf036247d65f44a7cf4f4eafbd10c6da0570bde767b2942288374586d7b54a",
    "ids": "65f633f7f4b4e91b76054843e306919ab466dcaf180bfeeef3d8be803df3918e",
    "total": 71
  },
  "contract": {
    "file": "verify-teacher-task-contract.js",
    "sha": "d67ef99da3c5406f06483015d20ec71f0e616c3336673359650c625260f27b18",
    "ids": "3daea5b41f73999f8f84f9a046f9b35d0f8562b116fa4fb77aed67bb97c3ccc7",
    "total": 17
  },
  "goals": {
    "file": "verify-goal-fulfilment.js",
    "sha": "66e44f2ea69e9066fffc0b9b3ad9d96d5dc3761a7cb5295c523d65507af0140e",
    "ids": "2f28a787fc60c0547aaa6d303933470246660c9fe293f0c46a277c4807fa8df9",
    "total": 35
  },
  "guard": {
    "file": "verify-revision-constraints.js",
    "sha": "31cc82b28d9317267eccf8e91c0a1bad405afd0ae48088e1ed8629c5f27dee05",
    "ids": "f1701b7f551f059423c19f801a00961864e09068f6d9445b45dac41ffb7cfa16",
    "total": 22
  }
};
function assess(group,raw,status) {
  const test=tasks[group];
  if(!test||!Array.isArray(raw?.results)||raw.total!==test.total||raw.results.length!==test.total||
      sha(JSON.stringify(raw.results.map(r=>r.id)))!==test.ids)throw Error('样例数量、标识或顺序变化');
  for(const r of raw.results) {
    if(typeof r.pass!=='boolean'||r.error)throw Error('无效记录 '+r.id);
    if(['contract','review'].includes(group)&&(!r.unchanged||!Number.isSafeInteger(r.calls)||r.calls<0||r.calls>12))
      throw Error('只读或调用边界失效');
    if(group==='guard'){
      const expected=r.id==='two-fields'?!!(r.repaired&&r.locked&&r.atomic&&r.intact&&r.saved&&r.calls===2):
        r.proposed===r.expected&&r.intact&&r.consistent&&r.saved===r.expected&&r.calls>0&&r.calls<=3;
      if(expected!==r.pass)throw Error('写入或回读与判定不符');
    }
  }
  const passed=raw.results.filter(r=>r.pass).length;
  if(passed!==raw.passed||status!==Number(passed!==test.total))throw Error('明细与退出状态不一致');
  return {passed,total:test.total};
}
function run(group,root,dir,side){
  const spec=tasks[group],driver=path.join(__dirname,'..',spec.file);
  if(fileHash(driver)!==spec.sha)throw Error('冻结用例变化 '+group);
  const before=rules(root),start=Date.now();
  const got=spawnSync(process.execPath,['-r',path.join(__dirname,'offline-replay-guard.js'),driver,root],{
    cwd:root,timeout:90000,encoding:'utf8',windowsHide:true,maxBuffer:4000000,env:{
      PATH:process.env.PATH,NODE_ENV:'test',LANG:'C.UTF-8',
      ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP}:{})
    }});
  if(got.error||got.signal||![0,1].includes(got.status)||!got.stdout)throw Error('回放环境错误 '+group);
  const raw=JSON.parse(got.stdout);
  const counts=assess(group,raw,got.status);
  if(before!==rules(root)||fileHash(driver)!==spec.sha)throw Error('回放期间版本变化');
  const file=side+'-'+group+'.json',bytes=JSON.stringify(raw,null,2)+'\n';
  fs.writeFileSync(path.join(dir,file),bytes,{flag:'wx',mode:0o600});
  if(sha(fs.readFileSync(path.join(dir,file)))!==sha(bytes))throw Error('回读不一致');
  return {rows:raw.results,summary:{...counts,sourceDigest:before,output:sha(bytes),file,
    durationMs:Date.now()-start,exit:got.status,mockCalls:raw.results.reduce((n,x)=>n+(x.calls||0),0)}};
}
function compare(baseline,preProtection,candidate,dest){
  const roots=[baseline,preProtection,candidate,dest].map(s=>fs.realpathSync(s));
  const dir=fs.mkdtempSync(path.join(roots[3],'teaching-review-'));
  const entries=[];
  const revision=roots.slice(0,3).map(rules);
  if(new Set(revision).size!==3)throw Error('需要三份可区分的受控版本');
  for(const group of Object.keys(tasks)){
    const old=run(group,roots[Number(group==='guard')],dir,'before');
    const next=run(group,roots[2],dir,'after');
    const regressed=old.rows.filter((r,i)=>r.pass&&!next.rows[i].pass).map(r=>r.id);
    const failed=next.rows.filter(r=>!r.pass).map(r=>r.id);
    const changed=old.rows.filter((r,i)=>!r.pass&&next.rows[i].pass).map(r=>r.id);
    entries.push({group,driver:tasks[group].sha,before:old.summary,after:next.summary,changed,regressed,failed});
  }
  if(roots.slice(0,3).some((r,i)=>revision[i]!==rules(r)))throw Error('回放期间源文件有变');
  const report={suite:'controlled-teaching-comparison',blind:false,paidCalls:0,realTeacherCourse:false,deploy:false,
    requiresIndependentReview:true,allowTraining:false,runner:fileHash(__filename),rulesEvaluator:fileHash(require.resolve('./improvement-proof')),
    isolation:fileHash(path.join(__dirname,'offline-replay-guard.js')),node:process.version,entries,
    ok:entries.every(e=>!e.failed.length&&!e.regressed.length&&e.changed.length>0)};
  fs.writeFileSync(path.join(dir,'proof.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  return {directory:path.basename(dir),ok:report.ok,entries:entries.map(e=>[e.group,e.before.passed,e.after.passed,e.after.total,e.failed])};
}
module.exports={compare,assess};
if(require.main===module) {
  try {
    const result=compare(...process.argv.slice(2));
    console.log(JSON.stringify(result));
    if(!result.ok)process.exitCode=1;
  }catch(error){console.error('未能有效比较',error.message);process.exitCode=2;}
}
