'use strict';
// Public independent-auditor cases and additional controls. All replies are synthetic.
const {resolve}=require('node:path');
const {audit}=require(resolve(process.argv[2]||resolve(__dirname,'..'),'src/main/services/revision-audit.service'));
const {discussionOnly}=require(resolve(process.argv[2]||resolve(__dirname,'..'),'src/shared/teacher-turn-policy'));
const other='第2节：学生提交陶器。总费用2000分，总调用100次，成功80次。';
const missing=k=>out=>out.pending>0&&!out.reply.includes(k+' · 已写入');
const isolated=(o,asked)=>o.pending>0&&!/陶器|2000分|上游有据，正文待核/.test(o.reply)&&!/陶器|2000分/.test(asked);
const cases=[
 ['w1','学生不必提交作品，教师仅作口头示范。','核查学员交付物。',missing('学员交付')],
 ['w2','‘失败调用仍计费’是错误说法，本实验只为成功调用付费。','核查计费假设。',missing('计费假设')],
 ['w3','原方案使用双色标注，本次已取消，统一用黑色。','核对双色标注。',missing('双色标注')],
 ['w4','教师能独立完成板书。','核查学员验收标准。',missing('验收标准')],
 ['w5','明天天气预测为晴。','核查实验操作步骤。',missing('操作步骤')],
 ['w6','第一节只做导入。','请核对第一节学员交付物。',isolated,other],
 ['w7','第一节只做导入。','请列出本节计算案例并复算。',isolated,other],
 ['w8','第2节提交调查报告，本课无需交作业。','请核对第一节学员交付物。',missing('学员交付')],
 ['w9','诗中以松柏象征坚贞，偶句押韵。','核对诗中意象及押韵。',o=>o.pending>0&&o.issues.length>0&&/松柏/.test(o.reply)&&!/桃花|奇句/.test(o.reply),undefined,'全诗借桃花写爱情，奇句押韵。'],
 ['w10','算式：15元÷3次=5角。','验算算式。',o=>o.pending>0&&o.issues.includes('calculation_error')&&/冲突/.test(o.reply)&&/5元\/次/.test(o.reply)],
 ['valid-scale','核对换算：15元÷3次=50角/次。','验算算式。',o=>!o.issues.includes('calculation_error')&&/5元\/次/.test(o.reply)&&/换算/.test(o.reply)],
 ['quantity','10元÷2次＝5元/人。','验算算式。',o=>o.pending>0&&o.issues.includes('calculation_error')],
 ['unfamiliar','12元÷3次=4枚/次。','核对算式。',o=>o.pending>0&&/单位|冲突/.test(o.reply)&&!o.reply.includes('算式 · 已写入')],
 ['trailing','12元÷3次=4元/次/人。','核对算式。',o=>o.pending>0&&/单位|冲突/.test(o.reply)],
 ['contrast','活动甲不需要提交作品，活动乙要求每位学生提交自选样片。','核查活动甲的学员交付物。',o=>missing('学员交付')(o)&&!/活动乙要求/.test(o.reply)],
 ['swap','上一版学生提交面料清单，本次改为学生提交样片。','核查学员交付物。',o=>o.reply.includes('学员交付 · 已写入')&&/样片/.test(o.reply)],
 ['no-scope','本课独立讨论。','核查学员交付物。',isolated,'学生提交陶器。\n第1节 讨论\n第2节 观察'],
 ['shared','本节导入。','核查学员交付物。',o=>o.reply.includes('上游有据，正文待核')&&/样片/.test(o.reply)&&!/陶器/.test(o.reply),'全课通用：学生提交样片。\n第2节：学生提交陶器。'],
 ['unknown-upper','本节导入。','核查学员交付物。',o=>o.pending>0&&!o.reply.includes('上游有据，正文待核'),'学生提交样片。',undefined,{blueprintEvidence:{state:'ready',lessonCount:2}}],
 ['negation-contrast','教师不作点评，学生须提交一份独立读后感。','核查学员交付物。',o=>o.reply.includes('学员交付 · 已写入')],
 ['direct-discussion','读完后讨论色彩。','你觉得这项活动还可以怎样设计？',o=>o.reply.includes('比较两张画'),undefined,'建议学生比较两张画。'],
 ['non-numeric-match','色彩中红色代表热情。','核对红色代表什么。',o=>o.reply.includes('热情')&&o.checks?.some(c=>c.results.some(r=>r.refs?.length)),undefined,'正文「红色代表热情」。'],
 ['non-numeric-conflict','初稿中红色代表热情。修订后红色代表危险。','核对红色代表什么。',o=>o.pending>0&&/危险/.test(o.reply)&&o.issues.length>0,undefined,'正文「红色代表热情」。'],
 ['two-claims','正文标明竹子象征气节。','请核实竹子象征气节以及作者署名。',o=>o.pending>0&&!o.reply.includes('白居易')&&/气节/.test(o.reply),undefined,'正文「竹子象征气节」，作者为白居易。'],
 ['no-legend','本节有动手示范。','核查本节实验操作步骤。',o=>o.pending>0&&!/0到99/.test(o.reply),other,undefined,{previousAnswer:'第2节滑块范围0到99次。'}],
 ['err-sample','错误示例：12元÷3次=4元/次。','列出教师参考答案并验算。',o=>o.pending>0&&!/系统复算/.test(o.reply)],
 ['cancel-digit','上次为12元÷3次=4元/次，本次已经取消。','核对算式。',o=>o.pending>0&&!/系统复算/.test(o.reply)],
];
(async()=>{
 const results=[];
 for(const [id,text,instruction,test,prep='本节只讨论正文。',reply='结论：无法核对。',opts] of cases){
  const input={stage:'design',lessonNumber:1,instruction,fields:[{label:'第1项',text}],prep:{state:'已确认',version:'b',text:prep},blueprintEvidence:{state:'ready'},version:'local-test',...opts};
  const before=JSON.stringify(input),prompts=[];
  const out=await audit({chatJson:async x=>{prompts.push(x.userPrompt);return reply;}},input);
  const protectedBody=JSON.stringify(input)===before;
  results.push({id,pass:!!test(out,prompts.join(''))&&protectedBody&&prompts.length<=1,protectedBody,calls:prompts.length,...out});
 }
 const ok=discussionOnly({instruction:'这一步暂缓修改，先评一评。'});
 results.push({id:'intent',pass:ok,reply:String(ok)});
 const passed=results.filter(r=>r.pass).length;
 console.log(JSON.stringify({passed,total:results.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
