'use strict';
// Supplementary development cases, distinct from both historical replay and blind evaluation.
const {protect}=require('../src/main/services/revision-constraints.service');
const {arithmetic}=require('../src/main/services/review-equation.service');
const {assess}=require('./evals/teaching-proof');
const checks=[];
function check(id,expected,before,after,request='请修改教学内容',blue,path){
 let pass=true,message;
 try{protect(before,after,request,blue,path);}
 catch(e){if(e.code!=='CONTENT_LOSS')throw e;pass=false;message=e.message;}
 checks.push({id,expected,allowed:pass,pass:pass===expected,...(pass===expected?{}:{message})});
}
for(const [a,b] of [[3,7],[8,19],[12,23],[25,31]]){
 for(const [unit,out,ratio] of [['元','角',10],['元','分',100],['千克','克',1000],['平方米','平方厘米',10000],['小时','分钟',60],['千米','米',1000]]){
   const title=a+'-'+unit+'-'+out;
   const expr=a*b+unit+'÷'+b+'人=';
   check(title+'-equal',true,'先思考。','参考答案：'+expr+a*ratio+out+'/人。');
   check(title+'-scale',false,'先思考。','参考答案：'+expr+(a*ratio+1)+out+'/人。');
   check(title+'-denominator',false,'先思考。','参考答案：'+expr+a*ratio+out+'/件。');
 }
}
const summary={state:'ready',requirementSummary:{totalMinutes:50,practiceMinutes:21,caseCount:2,
  cases:[{costFen:480,attempts:120,successes:60},{costFen:480,attempts:120,successes:0}],
  activities:[{assumption:'假设失败也计费'}],omitted:1}};
const call='每次调用成本480分÷120次=4分/次。';
const exact='成功60次，每次成功成本480分÷60次=8分/次。';
const mislabeled='成功60次，每次成功成本480分÷120次=4分/次。';
check('correct-new-explanation',true,'请学生练习。',call+exact,undefined,summary);
check('wrong-label-new',false,'请学生练习。',mislabeled,undefined,summary);
check('wrong-label-existing',false,call,mislabeled,undefined,summary);
check('wrong-divisor-existing',false,exact,'每次调用成本480分÷60次=8分/次。',undefined,summary);
check('missing-practice',false,'总课时50分钟，实操21分钟。','总课时50分钟，讲解21分钟。',undefined,summary);
check('unchanged-parts',true,'讲授10分钟。','讲授10分钟，再安排实操7分钟。',undefined,summary);
check('protect-condition',false,'假设失败也计费。','每次失败必然计费。',undefined,summary);
check('protect-division',false,'零成功时每次成功成本无法计算，分母为0。','零成功成本为0。',undefined,summary);
check('unchanged-math',true,{body:call},{body:'示范。'+call},undefined,summary);
check('malformed-cost',false,{body:call},{body:call+'答案：12元÷3人=4分/人。'});
check('options-are-not-keys',true,{options:[]},{options:[{key:'A',text:'1+3=8'}],explanation:'1+3=4。'});
check('bad-key',false,{options:[]},{options:[{text:'1+3=8'}],explanation:'答案：1+3=8。'});
check('false-option-string',true,'候选选项','1+3=8',undefined,undefined,['questions',2,'options',1,'text']);
check('remedy-after-example',false,'思考。','错误示例：3元÷2次=5角/次。教师答案：3元÷2次=2元/次。');
check('text-only',true,'读文章。','先细读文章，举出原文里的两个例子并说明理由。');
check('format-only',true,'实操21分钟。','**实操**（21 分钟）。',undefined,summary);
check('unit-scalar',true,'计算。','费用为 480÷120=4 分。');
check('wrong-scalar',false,'计算。','费用为 480÷120=8 分。');
const implicit=arithmetic('480÷120=4分。')[0];
checks.push({id:'implicit-unit-unverified',pass:implicit?.unitUnverified===true&&!implicit.mismatch});
for(const group of ['contract','guard','review','goals']){
 let refused=false;
 try{assess(group,{results:[{id:'bad',pass:true}],total:1,passed:1},0);}catch{refused=true;}
 checks.push({id:'reject-partial-'+group,pass:refused});
}
const passed=checks.filter(t=>t.pass).length,total=checks.length;
console.log(JSON.stringify({passed,total,checks},null,2));
if(passed!==total)process.exitCode=1;
