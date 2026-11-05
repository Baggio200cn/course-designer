'use strict';
const assert = require('node:assert/strict');
const {buildLessonVisualPlan:build,makePlanDecision:decide,ensurePlanPageAllowed:allow} = require('../src/shared/lesson-visual-plan');
const clone = value => JSON.parse(JSON.stringify(value));
function page(n, scene, extra={}) {
  return {id:'page-'+n,pageNumber:n,title:'区分事实和假设',keyContent:['区分客户签字与演示数据'],needImage:true,imagePrompt:scene,
    visualReview:{version:1,teachingUse:'用两栏记录对照演示输出和客户签字的区别。',
      sources:[{term:'范围卡',sourceId:'M1',evidence:'范围卡必须写验收人',sourceName:'卡片教材',lessonNumbers:[2]}]},...extra};
}
const a=page(1,'不同部门人员在车间入口比较一张范围卡和签字的验收记录');
const b=page(2,'报表上两条时间序列并列，用空心和实心圆区分客户签字与演示数据');
const base={lessonNumber:2,worldFingerprint:'world-1',themeFingerprint:'theme-1'};
const run=(pages,referenceLessons=[],overrides={})=>build({...base,pages,referenceLessons,...overrides});
const single=run([a,b]);
assert.equal(single.counts.bulkEligible,2);assert.equal(single.rows[0].matches.length,0);assert.equal(allow(single.rows[0]),'ai');
assert.equal(a.visualReview.confirmed,undefined,'Plan review never grants teacher confirmation');

// The course simply reuses its reference world and art direction. That alone cannot force diversity.
const styled=page(9,'柜台旁的投影幕从左到右展开，浅景深，自然光，扁平插画，无任何文字');
const styled2=page(8,'讲师独自在产品库房里逐项清点蓝色料盒，浅景深，自然光，扁平插画，无任何文字');
assert(run([styled,styled2]).rows.every(r=>!r.matches.length));
assert(run([styled]).rows[0].issues.some(i=>i.code==='teaching-link'),'An unrelated scene cannot become group-eligible merely because a source was supplied');
const repeated=page(3,a.imagePrompt+'，无任何文字');
const lesson1 = {lessonNumber:1,pages:[page(4,a.imagePrompt)]};
const untouched = JSON.stringify(lesson1);
const duplicate=run([a,b,repeated],[lesson1]);
const r=duplicate.rows[0];
assert.deepEqual(r.matches.map(x=>[x.lessonNumber,x.pageNumber]),[[1,4],[2,3]]);
const partial=run([a],[lesson1,{lessonNumber:2,pages:[b,repeated,a]}]);
assert.equal(partial.rows[0].snapshot,r.snapshot,'Partial plan and complete lesson see exactly the same read-only neighbours');
assert.equal(partial.rows[0].matches.length,2,'A local page also present in reference data cannot match itself');
assert.equal(JSON.stringify(lesson1),untouched);assert(r.blocked);assert.throws(()=>allow(r),/待处理/);
assert.throws(()=>decide(r,'accept','采用同一实体讲解对照关系'),/不能采用/);
assert.throws(()=>decide(r,'reuse','已确认'),/教学理由/);
const decision=decide(r,'reuse','沿用第1课同一张范围卡，这一页比较客户签字和演示输出。');
const saved=clone(a);saved.visualReview.lessonDecision=JSON.parse(JSON.stringify(decision));
const apply=(p,ref=lesson1,extra={})=>run([p,b,repeated],[ref],extra).rows[0];
assert.equal(apply(saved).status,'intentional-reuse');assert.equal(allow(apply(saved)),'ai');
for(const [p,ref,extra] of [
  [{...saved,imagePrompt:saved.imagePrompt+'，卡片右侧新增红色标记'},lesson1,{}],
  [saved,lesson1,{themeFingerprint:'theme-new'}], [saved,lesson1,{worldFingerprint:'world-new'}],
  [saved,{...lesson1,pages:[{...lesson1.pages[0],keyContent:['修改后的参考页任务']}]},{}]
]){
  const after=apply(p,ref,extra);
  assert(after.stale && after.blocked,'Local or matched evidence changes invalidate the old exception');
}
const changed=clone(saved);changed.visualReview.sources[0].evidence='来源改成别的结论';
assert(apply(changed).stale);
const unrelated={lessonNumber:9,pages:[page(8,'木偶戏台摆在校门外')]};
assert.equal(run([saved,b,repeated],[unrelated,lesson1]).rows[0].status,'intentional-reuse');

const missing=page(7,'无依据的课堂画面');missing.visualReview.sources=[];
missing.visualReview.teachingUse='';
const absent=run([missing]).rows[0];
assert.deepEqual(absent.allowedActions,['omit']);assert(absent.issues.some(x=>x.code==='missing-purpose'));
assert.throws(()=>decide(absent,'accept','我想生成一张装饰画面'));
const skip=decide(absent,'omit','保留文字更便于学生辨认原始记录，本页不需要插画。');
const omitted=run([missing],[],{decisions:[skip]});assert.equal(omitted.counts.ai,0);assert.equal(allow(omitted.rows[0]),'none');
assert(run([{...missing,imagePrompt:'改变后的图'}],[],{decisions:[skip]}).rows[0].stale);
const pair=run([a,repeated]);
const firstOmit=decide(pair.rows[0],'omit','第一处保留文字对照，把完整实物示意图留给后面的页面。');
const onlyOne=run([a,repeated],[],{decisions:[firstOmit]});
assert.equal(onlyOne.rows[1].matches.length,0,'An omitted drawing cannot create a duplicate for the page still being illustrated');
assert.equal(onlyOne.rows[1].bulkEligible,true);
const otherOmit=decide(onlyOne.rows[1],'omit','该页保留现成签署表格即可，不重复绘制示意图。');
assert.equal(run([a,repeated],[],{decisions:[firstOmit,otherOmit]}).counts.none,2);

const raw=page(4,'教师演示接线端子和急停开关的位置');
const risky=run([raw]).rows[0];
assert(risky.issues.some(i=>i.code==='professional-review'));assert(risky.blocked);
const professional=decide(risky,'accept','教师已对照本型号设备教材中护罩和急停位置，留待实图复核。');
assert.equal(run([raw],[],{decisions:{4:professional}}).rows[0].status,'excepted');
const foreign=clone(a);foreign.visualReview.sources[0].lessonNumbers=[6];
assert(run([foreign]).rows[0].issues.some(i=>i.code==='foreign-lesson-source'));
const illustrative=clone(missing);illustrative.visualReview.teachingUse='教学假设：用卡片表示三步，卡片不是现场实证。';
assert.deepEqual(run([illustrative]).rows[0].allowedActions,['omit','accept']);
const precise=page(5,'要求精确标注机床刻度，再写出正确公式');assert.deepEqual(run([precise]).rows[0].allowedActions,['omit']);
const recap=page(6,'演示数据与客户签字的真实记录需要分开解释，扁平插画，无文字',{keyContent:['演示数据与客户签字的真实记录需要分开解释']});
assert(run([recap]).rows[0].issues.some(i=>i.code==='restated-content'));

const diagram=page(6,'仅保留旧图词',{pageType:'路线图', layoutType:'diagram-center',diagram:{diagramType:'flowchart',steps:[{title:'访谈'},{title:'验收'}]}});
const without=page(10,'原来的描述',{needImage:false});
const pending=page(11,'原来的描述',{visualReview:{route:'pending'}});
const modes=run([diagram,without,pending]);
assert.equal(allow(modes.rows[0]),'diagram');assert.equal(allow(modes.rows[1]),'none');assert.throws(()=>allow(modes.rows[2]));
assert.equal(modes.counts.diagram,1);assert.equal(modes.counts.pending,1);
const planned=page(8,'两张记录纸对照');planned.visualReview={teachingPlan:{reason:'并排对照这两种记录的客户签字位置',route:'ai',sourceFingerprint:'s-v1',
  evidence:[{id:'design-2',kind:'design',name:'本节设计',locator:'2.1',excerpt:'将签名后的范围卡与演示记录区分。'}]}};
assert.equal(run([planned]).rows[0].bulkEligible,true);
assert(run([{...planned,visualReview:{...planned.visualReview,teachingPlan:{...planned.visualReview.teachingPlan,route:'diagram'}}}]).rows[0].blocked);
console.log('逐页视觉方案：课内和跨课次重复、只读首节、有意复用、证据/版本失效、专业核实、无图与代码图通过。');
