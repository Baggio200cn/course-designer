'use strict';
// Disclosed third-review failures and independent deterministic controls. No provider or teacher data.
const {resolve}=require('node:path'),root=resolve(process.argv[2]||resolve(__dirname,'..'));
const {audit}=require(resolve(root,'src/main/services/revision-audit.service'));
const {resolveEdit}=require(resolve(root,'src/shared/teacher-turn-policy'));
const subject='核查学员交付物。';
const blocked=o=>o.pending>0&&!o.reply.includes('学员交付 · 已写入');
const positive=o=>!o.pending&&o.reply.includes('学员交付 · 已写入');
const limited=n=>p=>!p.readOnly&&p.allowed?.includes('paragraph:'+n)&&!p.allowed.includes('body');
const wood='材质为竹，工艺为编织。',q='请核对材质和工艺。';
const records=[
 ['not-yet',subject,'待校外实践获准后，学生方可提交调研报告，目前尚未获准。',blocked],
 ['paragraph',null,'只修改第二段，第一段不要改。',limited(2)],
 ['permit-only',subject,'每组可提交记录册，是否参加由学生自定。',blocked],
 ['no-mandate',subject,'组员有权提交说明书。',blocked],
 ['suffix',subject,'每组学生须提交纸样，前提是材料获批，目前未获批。',blocked],
 ['late',subject,'学生需提交图册。该要求尚未生效。',blocked],
 ['vague',subject,'活动允许学生提交设计草图。',blocked],
 ['not-active',subject,'活动尚未获准，学生获准之后方可上交作业。',blocked],
 ['approved',subject,'校外实践已获准，所有学生必须提交调研笔记。',positive],
 ['may-choose-material',subject,'学生可自选材质，但必须提交一件样品。',positive],
 ['must-after-lab',subject,'实验结束后，全体学员须交付测量数据。',positive],
 ['approval-gate',null,'等我确认后再改，先说理由。',p=>p.readOnly],
 ['no-edit',null,'不必改动，先说说优缺点。',p=>p.readOnly],
 ['target-invert',null,'第2段保留，请把第3段修订一下。',limited(3)],
 ['target-alias',null,'仅润色第２段，其他段落不能变。',limited(2)],
 ['same',null,'修改第二段，第二段不要动。',p=>p.readOnly],
 ['end',null,'请直接润色结尾。',p=>!p.readOnly&&p.allowed?.includes('ending')],
 ['quote-match',q,wood,o=>!o.pending&&!o.issues.length&&o.checks[0].results.every(x=>x.refs?.length),wood],
 ['quote-incorrect',q,wood,o=>o.pending>0&&o.issues.includes('citation_conflict')&&!/铁|铸造/.test(o.reply),'材质为铁，工艺为铸造。'],
 ['one-wrong',q,wood,o=>o.issues.includes('citation_conflict')&&o.pending===1&&!/压铸/.test(o.reply),'材质为竹，工艺为压铸。'],
 ['switch','核对产地与用途。','产地为龙泉，用途是贮茶。',o=>!o.pending&&!o.issues.length,'用途为贮茶，产地为龙泉。'],
 ['not-declarative',q,'原方案材质为竹，工艺为编织。',o=>o.pending>0,wood],
 ['quoted-question',q,'判断题：材质为竹，工艺为编织。',o=>o.pending>0,wood],
 ['two-parts',q,'材质为竹。',o=>o.pending>0&&!o.reply.includes('机械切削'),'材质为竹，工艺为机械切削。']
];
(async()=>{
 const results=[];
 for(const [id,instruction,text,test,reply='待核实'] of records){
   let out;
   if(instruction===null)out=resolveEdit(text);
   else{
     const data={instruction,stage:'design',lessonNumber:1,fields:[{label:'第1项',text}],prep:{state:'已确认',version:'b',text:'本节为教学活动。'},blueprintEvidence:{state:'ready',version:'v1'}};
     const before=JSON.stringify(data);
     out=await audit({chatJson:async()=>reply},data);
     if(JSON.stringify(data)!==before)throw Error('read modified input');
   }
   results.push({id,pass:!!test(out),...out});
 }
 const passed=results.filter(r=>r.pass).length;
 console.log(JSON.stringify({passed,total:results.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
