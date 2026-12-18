import React, {useState,useEffect} from 'react';

const methodNames={critique:'互评',inquiry:'先试诊断',demonstration:'示范'};
const names={diagnostic:'起点诊断（不计分）',explain:'讲解',demonstrate:'示范',practice:'独立练习',review:'复核'};
import ResearchDeliveries from './ResearchDeliveries';
export default function ResearchBlueprint({dispatch,deliver}){
 const [state,setState]=useState(null),[text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function call(command,payload){
   setBusy(true);setError('');
   try{const next=await dispatch(command,payload);setState(next);if(command==='turn')setText('')}
   catch{setError('本轮未能核实结果。请重新读取，保留已有版本。')}
   finally{setBusy(false)}
 }
 useEffect(()=>{call('read')},[dispatch]);
 const offer=state?.offer,active=offer||state?.last;
 const turn=(message,override)=>call('turn',{seq:state.seq,text:message,override});
 return <section style={{maxWidth:1040,margin:'auto',fontFamily:'system-ui',lineHeight:1.7,color:'#183635'}}>
  <h2>课程蓝图助手 · 隔离试做</h2>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(320px,100%),1fr))',gap:20}}>
  <div>
   <p role="status">{state?.paused?'已暂停写入，仍可提问。':''}{state?.reply||state?.decision?.reason||'正在一起梳理课程目标'}</p>
   {!!state?.understanding?.length&&<section><b>当前理解</b><ul>{state.understanding.map((d,i)=>
      <li key={i}>{({confirmed:'保留',rejected:'已排除',disputed:'待澄清'})[d.status]||'待核'} · {d.text}（记录 {d.seq}）</li>)}</ul></section>}
   <textarea style={{width:'95%',minHeight:100}} aria-label="给助手的消息" value={text} onChange={e=>setText(e.target.value)}/>
   <fieldset disabled={!state||busy}><legend>本轮对话</legend>
    <button disabled={!text.trim()} onClick={()=>turn(text)}>发送</button>
    {!state?.paused&&<details><summary>调整方式</summary>
    {Object.entries({guide:'带我梳理',answer:'直接回答',draft:'直接代拟'}).map(([key,label])=>
      <button key={key} disabled={!text.trim()} onClick={()=>turn(text,key)}>{label}</button>)}</details>}
   </fieldset>
   <button disabled={!state||busy} onClick={()=>state.paused?call('resume',{seq:state.seq}):turn('暂停')}>{state?.paused?'恢复讨论':'暂停'}</button>
   <button disabled={busy} onClick={()=>call('read')}>重新读取</button>
   {error&&<p role="alert">{error}</p>}
  </div>
  <article><h3>{offer?'当前理解 · 提案未保存':active?(deliver?'蓝图已保存 · 交接状态见下方':'已保存候选 · 尚未采用'):'暂无候选'}</h3>
  {state?.stale&&<p>来源已变化，需重新核对。</p>}
  {active&&<>
    <p>{active.candidate.plan.rationale}</p>
    {active.candidate.methodRules?.map((r,i)=><div key={i}>
      {r.action==='mention'?'仅提及':r.durable?'课程决定':'仅本次'} · {({select:'选用',exclude:'排除',withdrawn:'解除限制',mention:''})[r.action]}{methodNames[r.subject]}
    </div>)}
    <p>知识点 · {active.candidate.map.knowledge.map(k=>k.title).join('、')}</p>
    {active.candidate.map.abilities.map(w=><div key={w.id}>能力 · {w.goal}（{w.context}）<p>交付 · {w.artifact}</p>评价 · {w.criterion}</div>)}
    <p>调整 · {active.changed.map(k=>({plan:'活动安排',map:'双地图',graph:'关联依据'}[k])).join('、')}</p>
    {offer&&state.last&&<p>原安排 · {state.last.candidate.plan.lessons[0].activities.map(a=>names[a.kind]+a.minutes+'分钟').join('，')}</p>}
    {active.keep.length>0&&<p>保留 · {active.keep.join('、')}</p>}
    <ol>{active.candidate.plan.lessons[0].activities.map((a,i)=><li key={i}>{names[a.kind]} · {a.minutes} 分钟</li>)}</ol>
    {offer&&<button disabled={busy||!!error} onClick={()=>call('confirmCandidate',{id:offer.id,hash:offer.hash,accept:true})}>确认方案并保存候选</button>}
  </>}
  </article></div>
  {deliver&&state?.last&&!offer&&!state.stale&&!state.paused&&<ResearchDeliveries key={state.last.id} call={deliver} blueprint={state.last}/>}
 </section>
}
