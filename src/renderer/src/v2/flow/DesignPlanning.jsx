import React, { useEffect, useRef, useState } from 'react';
import WorkflowRole from '../assistant/WorkflowRole';
import './design-planning.css';

const kinds = {explain:'讲解', demonstrate:'示范', practice:'练习', review:'复核', buffer:'机动'};

export default function DesignPlanning({api,notebookId,row,schedule,disabled,generate}) {
  const lessonNumber=Number(row.session);
  const lesson=schedule.teachingPlan?.lessons?.find(l=>Number(l.session)===lessonNumber);
  const activities=lesson?.activities || [];
  const minutes=lesson?.minutes || row.durationMinutes || row.hours*schedule.header?.minutesPerHour;
  const practice=activities.filter(a=>a.kind==='practice').reduce((sum,a)=>sum+Number(a.minutes),0);
  const [input,setInput]=useState('');
  const [messages,setMessages]=useState([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [instruction,setInstruction]=useState('');
  const log=useRef(null);
  useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;},[messages,busy]);
  async function ask(e){
    e.preventDefault();
    if(busy||disabled||!input.trim())return;
    const text=input.trim();
    setInput('');setBusy(true);setError('');
    try {
      const r=await api.understandTeacherRequestV2({notebookId,stage:'design',lessonNumber,instruction:text,
        history:JSON.stringify(messages.slice(-6)),context:JSON.stringify({status:'本节尚未起草。仅讨论教学安排，老师确认后才能生成。',row,lesson,minutes,practice})});
      if(!r?.success||!r.data?.reply)throw Error(r?.error||'没有取得回复，请重试。');
      setMessages(prev=>[...prev,{text,reply:r.data.reply}]);
      if(r.data.kind==='edit')setInstruction(r.data.reply);
    }catch(e){setInput(text);setError(e.message);}
    finally{setBusy(false);}
  }
  return <div className="design-planning">
    <section aria-label="教学设计助手">
      <h3><WorkflowRole role="design" size={30}/> 教学设计助手</h3>
      <div ref={log} className="design-discussion" aria-live="polite">
        <p>可以先讨论第 {lessonNumber} 节的教学安排，也可以直接按蓝图生成。讨论不会修改已确认的蓝图。</p>
        {messages.map((m,i)=><React.Fragment key={i}><p className="teacher">{m.text}</p><p><WorkflowRole role="design" size={23}/> {m.reply}</p></React.Fragment>)}
        {busy && <p role="status">正在核对本节蓝图和备课依据…</p>}
      </div>
      {error && <p role="alert">{error}</p>}
      <form onSubmit={ask}>
        <textarea rows={3} aria-label="与教学设计助手讨论" placeholder="例如，实操时间怎么分配？怎样检查学员是否掌握？" maxLength={1000} value={input} disabled={busy||disabled} onChange={e=>setInput(e.target.value)}/>
        <button className="wb-btn primary" disabled={disabled||busy||!input.trim()}>发送</button>
      </form>
    </section>
    <section aria-label="本节教学安排">
      <h3>第 {lessonNumber} 节 · {row.content||row.topic}</h3>
      <p>蓝图安排{minutes>0?' · '+minutes+' 分钟':''}{practice>0 && minutes>0?' · 实操 '+practice+' 分钟（'+Number((100*practice/minutes).toFixed(2))+'%）':''}</p>
      <ol>{activities.map((a,i)=><li key={i}><b>{kinds[a.kind]||a.kind} · {a.minutes} 分钟</b> {a.evidence||a.title}</li>)}</ol>
      {instruction && <>
        <label>本节补充要求（可编辑）<textarea rows={4} value={instruction} onChange={e=>setInstruction(e.target.value)}/></label>
        {instruction.length>1000 && <p>请将补充要求精简到 1000 字以内。</p>}
        <button className="wb-btn primary" disabled={disabled||busy||!instruction.trim()||instruction.length>1000}
          onClick={()=>generate([lessonNumber],instruction.trim())}>确认要求并生成本节草稿</button>
        <button className="wb-btn" onClick={()=>setInstruction('')}>取消补充</button>
      </>}
    </section>
  </div>;
}
