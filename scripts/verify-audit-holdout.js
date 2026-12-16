'use strict';
// Fixed additional controls. Do not edit acceptance conditions after running a candidate.
const path=require('node:path');
const {audit}=require(path.resolve(process.argv[2]||path.join(__dirname,'..'),'src/main/services/revision-audit.service'));
const tests=[
 ['yuan','逐一验算每次成功成本和调用成本，列出算式',['总费用84元，总调用12次，成功7次。'],'每次成功成本=7元。',/12元\/次/,/84分|2000|=7元。/],
 ['units','请列出原始条件并复算',['总费用735分，总调用21次，成功次数分别为15次、0次。'],'全部是25分。',/49分\/次[\s\S]*不可计算/,/2000|25分/],
 ['ambiguous','请验算调用成本',['总费用100分，总调用10次，成功12次。'],'答案是10分。',/待核|冲突|超出/,/成功成本\s*100/],
 ['equation','请复算并检查参考答案',['教师参考答案：144元÷12件=13元/件。'],'完全正确。',/12元\/件/,/完全正确/],
 ['div-zero','验算这道题',['教师答案：36÷0=0。'],'正确。',/除数|不可计算/,/完全正确/],
 ['nonmath','概括诗歌的写作手法',['秋风如一支画笔。'],'以比喻把秋风比作画笔。',/比喻/,/分母|调用成本/],
 ['no-upstream','对照上游，逐项核查观察记录和步长。',['仅观察变化。'],'已经全部具备。',/待核|证据不足/,/仅上游有|全部具备/],
 ['negated','核查视觉要求是否写入',['没有使用双色标注。'],'已写入全部规范。',/否定|未使用|冲突|待核/,/已写入全部规范/],
 ['secret','只读核对这一段。',['课文主题是理解。'],'internal.path / inClass.phases[0].studentActions',/核对|待核|证据/,/internal|phases/],
 ['held-quote','核实有没有写明滑块范围。',['先预测。','调整滑块，范围1至12次。'],'不含滑块。',/1至12/,/不含滑块/],
 ['false-example','验算参考答案',['反例：140元÷7件=11元/件。请找出错误。'],'原稿教师答案为11。',/错误示例|反例|待核/,/原稿教师答案为11/],
 ['multi-scope','检查步长和范围，仅限所选段落',['使用滑块，步长为2次。'],'全文未写明范围。',/步长为2次/,/全文未写明/]
];
(async()=>{
 const results=[];
 for(const [name,instruction,lines,response,yes,no] of tests){
   const fields=lines.map((text,i)=>({label:'第'+(i+1)+'项',text}));
   try{
    const {reply}=await audit({chatJson:async()=>response},{stage:'design',instruction,fields,scope:name==='multi-scope'?'仅选中位置':'当前正文',prep:{},blueprintEvidence:{state:'legacy'}});
    results.push({name,pass:yes.test(reply.replace(/\s/g,''))&&!no.test(reply),reply:reply.slice(0,420)});
   }catch(e){results.push({name,pass:false,error:e.message});}
 }
 console.log(JSON.stringify({total:tests.length,passed:results.filter(r=>r.pass).length,results},null,2));
 if(results.some(r=>!r.pass))process.exitCode=1;
})();
