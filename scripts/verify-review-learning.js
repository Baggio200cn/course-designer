'use strict';
const assert=require('node:assert/strict');
const {library,validate,measure,answer,sample,replay,digest,catalog}=require('./evals/review-learning');
const {audit}=require('../src/main/services/revision-audit.service');
const {claims,limit}=require('../src/main/services/review-recheck.service');
async function run(){
  require('./evals/review-reference').verify();
  const report=await measure();
  assert(report.denominator>=5);
  for(const n of Object.values(report.counts))assert.equal(n,report.denominator);
  const [p,z,,art,math]=library.pairs;
  const approval={id:p.id,digest:digest(p),date:'2026-12-17',ref:'test-1',reviewer:'mock',scope:'test',status:'accepted'};
  const approved=(rows,data=library)=>catalog(data,{version:1,receipts:rows}).approved.length;
  assert.equal(approved([approval]),1);
  assert.equal(approved([approval,{...approval,status:'revoked',ref:'test-2'}]),0);
  assert.equal(approved([approval],{...library,instruction:'另一项要求'}),0);
  const change=patch=>({...library,pairs:[{...p,...patch},...library.pairs.slice(1)]});
  assert.equal(approved([approval],change({reason:'新解释'})),0);
  assert.throws(()=>validate(change({review:'approved'})));
  assert.throws(()=>validate(change({split:'heldout'})));
  assert.throws(()=>validate(change({text:'用户 YK-ABC'})));
  assert.throws(()=>validate(change({falseQuote:p.text})));
  for(const stage of ['design','ppt','lecture','quiz','homework']){
    const r=await replay(sample(p,{stage}),[answer(p)]);
    assert(r.reply.includes(p.reason)&&!r.pending,stage);
  }
  const cases=[
    [p,{reason:'双色标注只在蓝图出现。'}],[p,{reason:'正文中并没有双色标注。'}],
    [p,{source:'备课稿'}],[p,{status:'仅上游有'}],
    [art,{reason:'学生不必提交速写。'}],[math,{reason:'每人费用是9元。'}],
    [math,{reason:'每人费用为18÷3=9。'}],[p,{reason:'已修改正文，补齐双色标注。'}],
    [p,{reason:'双色标注见internal.path。'}]
  ];
  for(const [pair,bad] of cases){
    const r=await replay(sample(pair),[answer(pair,bad)]);
    assert(r.pending>0&&!r.reply.includes(bad.reason||pair.reason),r.reply);
  }
  const [,amount,people,result]=math.text.match(/(\d+)元÷(\d+)人=(\d+)元/);
  assert.equal(+amount/+people,+result);
  const mixed=sample(p,{previousAnswer:p.previous+'\n'+z.previous,fields:[...sample(p).fields,...sample(z).fields]});
  const partial=await replay(mixed,[answer(p),answer(z,{quote:z.falseQuote})]);
  assert.equal(partial.pending,1);
  assert(partial.reply.includes(p.reason)&&!partial.reply.includes(z.falseQuote));
  const follow=await replay(sample(p,{
    previousAnswer:'一、零成功时的处理规则仅在上游。\n二、课程视觉规范仅在蓝图。\n三、交互式实验的观察记录和滑块范围待核。\n四、三个计算案例与参考答案待核。',
    fields:[...mixed.fields,...sample(library.pairs[2]).fields,{label:'教师活动',text:'拖动滑块从0到100次调整。总调用100次，总费用2000分，成功80次。成功次数分别为50次、0次。'}],
    blueprintEvidence:{state:'ready',version:'v1',activities:[{experiment:{variable:'成功次数从0到100次，步长1次。'}}]}
  }),'待核。');
  for(const fragment of ['双色标注 · 已写入','观察记录 · 已写入','零成功结论 · 已写入','滑块范围 · 已写入','步长 · 上游有据','不可计算','不能把这一点整体归为仅上游有'])
    assert(follow.reply.includes(fragment),fragment+' '+follow.reply);
  assert(follow.pending>0&&!follow.reply.includes('哈希值'));
  const plain=await replay(sample(p),'上轮误判，教师活动写明“用双色标注两类成本的分母差异”，我撤回原判断。');
  assert(plain.reply.includes('我撤回原判断'));
  const prior='### 二、核查\r\n1. 基础案例（成功80次）\r\n - 原始数据：成功80次。\r\n### 三、核查\r\n1. '+p.previous+'出处为inClass/phases\r\n正文数字摘录（例）\r\n第1项 · 示例内容';
  assert.deepEqual(claims(prior),['基础案例（成功80次） · 原始数据：成功80次。',p.previous]);
  const tail=await replay(sample(p,{previousAnswer:'另一项判断。'.repeat(410)+'\n'+p.previous}),[answer(p)]);
  assert(tail.reply.includes(p.reason)&&tail.pending>0);
  for(const previousAnswer of ['', '内容'.repeat(limit)]){
    const r=await audit({chatJson:()=>assert.fail('不可调用')},sample(p,{previousAnswer}));
    assert(r.pending&&r.coverage.fields===0);
  }
  console.log({pairs:report.counts,unsafe:cases.length,stages:5,mode:'offline-mock'});
}
run().catch(e=>{console.error(e);process.exitCode=1;});
