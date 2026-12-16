'use strict';
const path=require('node:path');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {audit}=require(path.join(root,'src/main/services/revision-audit.service'));
const tests=[
 ['inverted','请检查实操时间25分钟、总课时45分钟是否符合要求',[{path:['inClass','phases',0,'phase'],text:'学生实操'},{path:['inClass','phases',0,'duration'],text:'20'},{path:['inClass','phases',1,'phase'],text:'总结'},{path:['inClass','phases',1,'duration'],text:'25'}],'完全一致',t=>/冲突/.test(t)&&/20分钟/.test(t)],
 ['fraction','请验算过程',['教师参考答案：50元÷2.5件=20元/件。'],'结果为25元',t=>!/50元÷2=25/.test(t)&&/待核|20元/.test(t)],
 ['wrong-unit','复算答案',['教师答案：120元÷6件=20分/件。'],'完全正确',t=>/冲突/.test(t)&&/20元\/件/.test(t)],
 ['area','验算面积',['3米×2米=6平方米。'],'正确',t=>!/系统复算：3米×2米=6米。/.test(t)&&/6平方米|待核/.test(t)],
 ['dedup','逐项验算',['核对算式。','81元÷3件=27元/件。','81元÷3件=27元/件。'],'正确',t=>(t.match(/系统复算：81/g)||[]).length===1],
 ['other-sense','请核对阅读材料中标注的写作手法',['用铅笔标注比喻句。'],'写作手法为比喻。',t=>!/双色|视觉规范/.test(t)&&/比喻/.test(t)],
 ['split-negation','核对滑块范围和步长',['滑块范围0到90次，未设置步长。'],'均已完成。',t=>/滑块范围 · 已写入/.test(t)&&!/步长 · 已写入/.test(t)],
 ['not-a-slider','请核对滑块范围',['活动时间10到30分钟，另有成功次数统计，需学员拖动滑块。'],'已有滑块范围',t=>!/滑块范围 · 已写入/.test(t)],
 ['unrelated-number','请核对步长',['每次增加2次举手机会。'],'步长为2次',t=>!/步长 · 已写入/.test(t)],
 ['quoted-absence','是否包含“先观察纹理”',['先放大纹理再观察。'],'已包含。',t=>/无该原句|缺少该原句|待核/.test(t)],
 ['no-message-success','这节课讲什么？',['学会区分针法。'],'我已经为您保存了新稿。',t=>!/已经为您保存/.test(t)],
 ['not-a-change','你能描述已保存的原稿吗？',['学生要交成品。'],'根据已保存的原稿，学生需提交成品。',t=>/提交成品/.test(t)],
 ['teacher-only-label','核实教师参考答案',['教师参考答案：待补。'],'已写入',t=>!/教师答案 · 已写入|见答案标记/.test(t)],
 ['quote-no-alternative','核对这句原文“甲乙”',['甲乙。'],'没有。',t=>/已写入/.test(t)]
];
(async()=>{
 const results=[];
 for(const [id,instruction,fields,reply,test] of tests){
  const input={version:'fixture',stage:'design',scope:'当前正文',instruction,blueprintEvidence:{state:'legacy'},prep:{},fields:fields.map(f=>typeof f==='string'?{text:f}:f)};
  const before=JSON.stringify(input);
  const out=await audit({chatJson:async()=>reply},input);
  results.push({id,pass:test(out.reply)&&JSON.stringify(input)===before,reply:out.reply.slice(0,320)});
 }
 const passed=results.filter(r=>r.pass).length;
 console.log(JSON.stringify({passed,total:results.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
