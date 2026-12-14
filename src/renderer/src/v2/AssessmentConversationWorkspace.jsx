import TeachingText from './TeachingText';
import WorkflowRole from './assistant/WorkflowRole';
import ReadingSplit from './workbench/ReadingSplit';
import useTeacherUnderstanding from './useTeacherUnderstanding';
import React, { useEffect, useRef, useState } from 'react';
import './lecture-conversation-workspace.css';

function dataOf(result) {
  if (!result?.success) throw Error(result?.error || '操作未完成，请重试。');
  return result.data;
}

export default function AssessmentConversationWorkspace({ api, notebookId, lessonNumber, onSaved, config, renderItems }) {
  const {stage, label, title, unit, exports} = config;
  const assistant=label+'助手';
  const [record,setRecord] = useState(null);
  const [loading,setLoading] = useState(true);
  const [problem,setProblem] = useState('');
  const [message,setMessage] = useState('');
  const [working,setWorking] = useState('');
  const [instruction,setInstruction] = useState('');
  const [turns,setTurns] = useState([]);
  const lock = useRef(false);
  const reminder = useRef(null);
  const log = useRef(null);
  const preview = useRef(null);
  const scope = { notebookId,lessonNumber };
  async function read() {
    const rows = dataOf(await api[config.list](notebookId))[config.collection];
    const current = rows.filter(row => Number(row.lessonNumber || row.metadata?.lessonNumber) === Number(lessonNumber))
      .sort((a,b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')) || b.id-a.id)[0];
    return current ? dataOf(await api[config.get]({...scope,[config.id]:current.id})) : null;
  }
  useEffect(() => {
    let active = true;
    setLoading(true);
    setProblem('');
    read().then(value => { if (active) setRecord(value); }).catch(error => { if (active) setProblem(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active=false; };
  }, [api, notebookId, lessonNumber]);
  useEffect(() => { if (log.current) log.current.scrollTop=log.current.scrollHeight; }, [turns,working]);
  const artifact=record?.[stage];
  const items=artifact?.content?.[config.items] || [];
  const confirmed=artifact?.confirmed === true && ['confirmed','exported','review_needed'].includes(artifact.status) && !artifact.dirty;
  const payload={...scope,[config.id]:artifact?.id,expectedRevision:record?.version};
  async function run(label,action) {
    if (lock.current || loading) return;
    lock.current=true;
    setWorking(label);
    setMessage('');
    try { await action(); }
    catch (error) { setMessage(error.message || '操作失败，请重试。'); }
    finally { setWorking(''); lock.current=false; }
  }
  async function refresh() {
    const fresh=await read();
    const rows=fresh?.[stage]?.content?.[config.items];
    if(!Array.isArray(rows)||!rows.length) throw Error('未读回'+label+'正文，请重新读取本节。');
    setRecord(fresh);
    setProblem('');
  }
  async function generate() {
    const step=dataOf(await api[config.generate]({...scope,preserveExisting:true}));
    if (!step?.ok) throw Error(step?.error || '生成失败，请核对本节材料后重试。');
    await refresh();
    onSaved?.();
  }
  const dialogue=useTeacherUnderstanding(api,{notebookId,lessonNumber,stage},record?.version,instruction, setInstruction);
  async function turn(event) {
    event.preventDefault();
    const text=instruction.trim();
    if (!text || !artifact) return;
    await dialogue.review(text,items,async summary=>{
    await run('正在修改'+label+'…', async () => {
      const result=dataOf(await api[config.converse]({...payload,mode:'edit',instruction:text+'\n已确认的理解：'+summary,history:turns.slice(-12)}));
      {
        const fresh=await read();
        const updated=fresh?.[stage]?.content?.[config.items];
        if (!Array.isArray(updated) || !updated.length || JSON.stringify(updated)===JSON.stringify(items))
          throw Error('未读回实际修改，请重新读取'+label+'核对。');
        if (!fresh || fresh[stage]?.id!==result.artifactId || fresh.version!==result.version)
          throw Error('本节草稿已变化，请核对最新内容后继续。');
        setRecord(fresh);
        setProblem('');
        if (preview.current) preview.current.scrollTop=0;
        onSaved?.();
      }
      setTurns(previous => [...previous,{role:'user',text},{role:'assistant',text:result.reply}]);
      setInstruction('');
    });
    });
  }
  const disabled=loading || Boolean(working);
  return <section className="lc-workspace" data-testid={stage+"-conversation-workspace"}>
    <ReadingSplit kind="assistant" className="lc-split">
      <section className="lc-pane lc-assistant" aria-label={assistant}><h3><WorkflowRole role={stage}/> {assistant}</h3>
        <div className="lc-turns" role="log" ref={log} aria-live="polite">
          {turns.map((item,i) => <div key={i} className={'lc-turn lc-' + item.role}><strong>{item.role==='user'?'老师':assistant}</strong>{item.role==='user'?<p>{item.text}</p>:<TeachingText text={item.text}/>}</div>)}
          {dialogue.transcript}
          {working && <p role="status">{working}</p>}
        </div>
        {artifact ? <form onSubmit={turn}>

          <textarea aria-label={"给"+assistant+"的消息"} rows={4} maxLength={4000} placeholder={config.editHint} value={instruction} onChange={event=>setInstruction(event.target.value)}/>
          <button disabled={disabled || dialogue.working || !instruction.trim()}>发送</button>
        </form> : !problem && <button type="button" disabled={disabled} onClick={()=>run('正在生成'+label+'草稿…',generate)}>生成{label}草稿</button>}
      </section>
      <section className="lc-pane lc-output" aria-label={"整份"+label+"预览"}><header><h3>第 {lessonNumber} 节 · {title}</h3>{artifact && <span>{confirmed?'正式'+label:'草稿'} · 共 {items.length} {unit}</span>}</header>
        {dialogue.output}
        <article ref={preview} data-testid={stage+"-preview"} tabIndex={0}>
          {loading ? '正在读取本节'+label+'…' : problem ? problem : !artifact ? '生成草稿后，可在这里预览整份'+label+'。' :
            renderItems(items)}
        </article>
      </section>
    </ReadingSplit>
    <footer className="lc-footer"><p role="status">{message}</p>
      {(problem || message.includes('重新读取')) && <button disabled={disabled} onClick={()=>run('正在读取…',refresh)}>重新读取{label}</button>}
      <button disabled={disabled || !items.length || confirmed} onClick={()=>reminder.current.showModal()}>{confirmed?'已保存正式'+label:'确认并保存正式'+label}</button>
      {exports.map(item => <button key={item.label} disabled={disabled || !confirmed} onClick={()=>run('正在导出…',async()=>{
        const response=await api[item.method]({...payload,...item.params,requireConfirmed:true});
        if (response?.cancelled) { setMessage('已取消导出。'); return; }
        dataOf(response);
        setMessage(label+'已导出。');
      })}>{item.label}</button>)}
    </footer>
    <dialog ref={reminder} aria-label="驭课提醒" className="lc-reminder"><h3>驭课提醒</h3>
      <p>{config.confirmText}</p>
      <form method="dialog"><button autoFocus>返回修改</button><button type="button" onClick={()=>{
        reminder.current.close();
        run('正在保存正式'+label+'…',async()=>{ dataOf(await api[config.confirm](payload)); await refresh(); onSaved?.(); });
      }}>保存正式{label}</button></form>
    </dialog>
  </section>;
}
