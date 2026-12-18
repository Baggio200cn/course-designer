'use strict';
function main(){
 const root=document.querySelector('main');
 const title={publisher:'发布独立任务',student:'我的学习任务',observer:'现场观察',reviewer:'作品评价与申诉',improvement:'脱敏反馈审核'};
 const states={open:'待提交',submitted:'待观察核实',review:'待评价',passed:'独立达标',assisted:'受助完成',failed:'未达标',disputed:'申诉待处理'};
 function add(tag,text,parent=root){
  const node=document.createElement(tag);node.textContent=text;parent.append(node);return node;
 }
 async function api(payload){
  const r=await fetch('./api/learning-room',{method:'POST',headers:{'Content-Type':'application/json','X-Yuke-Room':'1'},body:JSON.stringify(payload)});
  if(!r.ok)throw Error('身份、版本或任务状态不匹配。请刷新后再核对。');
  return r.json();
 }
 function action(parent,label,payload){
  const b=add('button',label,parent);
  b.onclick=async()=>{
   b.disabled=true;
   try{await api(payload());await load();}
   catch(e){add('p',e.message,parent);b.disabled=false;}
  };
 }
 document.querySelector('header button').onclick=async()=>{
   await fetch('./api/logout',{method:'POST'}); location.replace('./learning');
 };
 async function load(){
  const {role,items,source,signals}=await api({action:'list'});
  root.replaceChildren();add('h1',title[role]);
  if(role==='improvement'){
   add('p','仅展示复核结论变化，不含课程、作品和姓名。立项不会修改课程或自动发布。');
   for(const s of signals){
     const card=add('article','复核结论发生变化 · '+({pending:'待审核',investigate:'已立项',dismiss:'已排除'}[s.state]));
     if(s.state==='pending')for(const [label,decision] of [['立项调查','investigate'],['排除','dismiss']])
       action(card,label,()=>({action:'triage',id:s.id,decision}));
   }
   return;
  }
  if(source){
   const prior=items.filter(t=>t.revision===source.revision).at(-1);
   add('p','请核对题目与标准。确认后向本班已绑定的学习者发布，复测需选未使用过的同目标任务。');
   for(const task of source.tasks){
    const card=add('article',task.prompt);add('p',task.criterion,card);
    if(!prior||['passed','failed','assisted'].includes(prior.state))
      action(card,prior?'确认发布复测':'确认发布独立任务',()=>({action:'assign',revision:source.revision,i:task.i,after:prior?.id,confirm:true}));
   }
  }
  if(!items.length&&!source)add('p','暂无分配的任务。');
  for(const t of items){
   const card=add('article','第 '+t.round+' 次 · '+states[t.state]);
   add('h2',t.task.prompt,card);add('p','评价标准　'+t.task.criterion,card);
   if(t.work)add('p','已提交　'+t.work,card);
   if(t.feedback)add('p','反馈　'+t.feedback,card);
   if(t.observation)add('p',t.observation==='independent'?'现场观察为独立操作':'记录有帮助',card);
   if(t.appeal)add('p','申诉　'+t.appeal.reason,card);
   const cmd={id:t.id,seq:t.seq};
   if(role==='observer'&&t.state==='submitted'){
    for(const [label,observation] of [['观察到独立操作','independent'],['观察到受助操作','assisted']])
     action(card,label,()=>({...cmd,action:'observe',observation}));
   }
   const writing=role==='student'&&['open','passed','failed','assisted'].includes(t.state);
   if(writing||role==='reviewer'&&['review','disputed'].includes(t.state)){
    const box=add('textarea','',card);box.maxLength=8000;
    box.placeholder=writing?(t.state==='open'?'填写作品与独立操作记录':'写下申诉依据'):'说明依据与改进建议';
    box.setAttribute('aria-label',box.placeholder);
    if(writing)action(card,t.state==='open'?'提交作品':'提交申诉',()=>({...cmd,action:t.state==='open'?'submit':'appeal',text:box.value}));
    else for(const pass of [true,false])action(card,(t.appeal?'裁决':'评价')+(pass?'通过':'未通过'),()=>({...cmd,action:t.appeal?'resolve':'review',appealId:t.appeal?.id,text:box.value,pass}));
   }
  }
 }
 load().catch(e=>add('p',e.message));
}
module.exports='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>驭课 Harness 课研 2.0 · 学习与评价</title><style>body{background:#f3f7f6;color:#183635;font:16px/1.65 system-ui}header,main{max-width:760px;margin:20px auto;padding:0 12px}article{padding:18px;background:white;border:1px solid #d4e2df;border-radius:14px;margin:12px 0;overflow-wrap:anywhere;white-space:pre-wrap}button{color:white;background:#066c66;border:0;border-radius:8px;padding:12px;margin:6px 8px 0 0;font:inherit}textarea{width:100%;min-height:100px;box-sizing:border-box;font:inherit}h1{font-size:24px}h2{font-size:18px}</style><header>驭课 Harness 课研 2.0 <button>退出</button></header><main></main><script>('+main.toString()+')()</script></html>';
