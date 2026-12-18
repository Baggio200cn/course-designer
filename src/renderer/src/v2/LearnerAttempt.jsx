import React,{useEffect,useState} from 'react';

const labels={passed:'独立达标',failed:'未达到',assisted:'有帮助记录',review:'等待评价',disputed:'复核中',lost:'系统未找回作品',practice:'练习已记录',insufficient:'证据尚不完整',unobserved:'尚未提交'};
export default function LearnerAttempt({call}){
 const [v,set]=useState(null),[notice,say]=useState(''),[busy,lock]=useState(false);
 useEffect(()=>{call('view').then(set).catch(()=>say('任务暂不可读'))},[call]);
 async function act(action,body){
  lock(true);
  try{
   const result=await call(action,body);
   set(await call('view'));
   say(result.message||'提交已回读');
  }catch{say('未能核实结果，请重新打开任务查看。')}
  finally{lock(false)}
 }
 function submit(e){
  e.preventDefault();
  const data=new FormData(e.currentTarget),manifest=[],exceptions=[],log=[];
  v.files.forEach(({id,hash},i)=>{
   const keep=data.has('keep'+i);
   if(keep)manifest.push({id,hash});
   log.push({id,run:v.id,action:keep?'保留原件':'未保留'});
   for(const type of ['name','date'])if(data.has(type+i))exceptions.push({id,type,reason:data.get('reason'+i)});
  });
  act('submit',{run:v.id,input:v.input,manifest,exceptions,log,selfCheck:data.get('check')});
 }
 if(!v)return <p>{notice||'正在读取任务'}</p>;
 return <main style={{maxWidth:720,margin:'auto',padding:16,fontFamily:'sans-serif',color:'#123942',lineHeight:1.7}}>
  <h1>{v.mode==='practice'?'练习':'独立任务'} · {v.task.instruction}</h1>
  <p>{v.task.artifact}。{v.task.extension}</p><p>评价要求　{v.task.criterion}</p>
  <strong>{labels[v.status]}</strong>{v.appeal&&<p>申诉理由　{v.appeal.reason}</p>}<p>{v.appeal&&v.feedback?"原评价（待复核）　":""}{v.feedback}</p>
  {v.hints.map((h,i)=><p key={i}>{h.message}</p>)}
  <p role="status">{notice}</p>
  {!v.submitted&&<form onSubmit={submit}>
   {v.mode==='practice'&&<button type="button" disabled={busy} onClick={()=>act('hint')}>请求提示</button>}
   {v.files.map((f,i)=><fieldset key={f.id} disabled={busy} style={{border:'1px solid #96bab8',margin:'16px 0'}}>
    <legend>{f.id} · {f.name} · {f.date||'—'}</legend>
    {Object.entries({keep:'保留原件',name:'重名',date:'缺日期'}).map(([k,label])=><label key={k}><input type="checkbox" name={k+i}/>{label}　</label>)}
    <div><label>处置理由 <input name={'reason'+i}/></label></div>
   </fieldset>)}
   <label>自查记录 <input name="check" required={v.requirements.selfCheck}/></label> <button disabled={busy}>提交作品</button>
  </form>}
 </main>;
}
