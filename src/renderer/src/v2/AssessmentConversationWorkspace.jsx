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

export default function AssessmentConversationWorkspace(props){
  return <AssessmentSession key={JSON.stringify([props.notebookId,props.lessonNumber,props.config.stage])} {...props}/>;
}

const names={type:'题型',stem:'题干',options:'选项',correctAnswer:'答案',explanation:'解析',knowledgePoint:'知识点',
  title:'标题',description:'要求',deliverables:'交付成果',estimatedMinutes:'预计用时',knowledgePoints:'知识点',
  evaluationCriteria:'评分依据',referenceMaterials:'参考资料'};
function display(value){
  if(Array.isArray(value))return value.map(v=>v?.text?v.key+' '+v.text:String(v)).join('、');
  return value==null?'未填写':String(value);
}
function AssessmentSession({ api, notebookId, lessonNumber, onSaved, config, renderItems }) {
  const {stage, label, title, unit, exports} = config;
  const assistant=label+'助手';
  const [record,setRecord] = useState(null);
  const [loading,setLoading] = useState(true);
  const [problem,setProblem] = useState('');
  const [message,setMessage] = useState('');
  const [working,setWorking] = useState('');
  const [instruction,setInstruction] = useState('');
  const [proposal,setProposal]=useState(null);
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
    setRecord(fresh);setProposal(null);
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
    if(proposal){setMessage('请先采用本轮修改，或选择保留原稿后再提新要求。');return;}
    await dialogue.review(text,items,async summary=>{
      await run('正在核对'+label+'修改范围…', async () => {
        const request={...payload,mode:'edit',instruction:text+'\n已确认的理解：'+summary,history:turns.slice(-12)};
        const result=dataOf(await api[config.converse](request));
        if(result.readOnly){setTurns(prev=>[...prev,{role:'assistant',text:result.reply}]);return;}
        if(!result.candidate?.id||!result.candidate.changes?.length)throw Error('没有读到修改对照，请刷新查看当前内容。');
        setProposal({request,candidate:result.candidate});
        if(preview.current)preview.current.scrollTop=0;
      });
    });
  }
  async function adopt(){
    if(!proposal)return;
    await run('正在保存并核对'+label+'…',async()=>{
      const {request,candidate}=proposal;
      const result=dataOf(await api[config.converse]({...request,candidate,accepted:true}));
      const fresh=await read(),updated=fresh?.[stage]?.content?.[config.items];
      if(!Array.isArray(updated)||fresh[stage]?.id!==result.artifactId||fresh.version!==result.version||
        fresh.version===request.expectedRevision||fresh[stage].confirmed||
        !candidate.changes.every(c=>Object.entries(c.fields).every(([k,v])=>JSON.stringify(updated[c.number-1]?.[k])===JSON.stringify(v))))
        throw Error('未读回相同的修改，请重新读取本节后核对。');
      setRecord(fresh);setProposal(null);setProblem('');
      setTurns(prev=>[...prev,{role:'assistant',text:result.reply}]);
      if(preview.current)preview.current.scrollTop=0;
      onSaved?.();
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
          <button disabled={disabled || dialogue.working || !!proposal || !instruction.trim()}>发送</button>
        </form> : !problem && <button type="button" disabled={disabled} onClick={()=>run('正在生成'+label+'草稿…',generate)}>生成{label}草稿</button>}
      </section>
      <section className="lc-pane lc-output" aria-label={"整份"+label+"预览"}><header><h3>第 {lessonNumber} 节 · {title}</h3>{artifact && <span>{confirmed?'正式'+label:'草稿'} · 共 {items.length} {unit}</span>}</header>
        {dialogue.output}
        {proposal && <section aria-label="本轮修改对照">
          <h4>拟修改的内容 · 尚未采用</h4>
          {proposal.candidate.changes.map(c=><div key={c.number}>
            {Object.entries(c.fields).map(([name,value])=><div key={name}>
              <strong>第 {c.number} 项 · {names[name]||'正文'}</strong>
              <p>原文　{display(items[c.number-1]?.[name])}</p>
              <p>拟改　{display(value)}</p>
            </div>)}
          </div>)}
          <button disabled={disabled||dialogue.working} onClick={adopt}>采用本轮修改</button>
          <button disabled={disabled||dialogue.working} onClick={()=>setProposal(null)}>保留原稿</button>
        </section>}
        <article ref={preview} data-testid={stage+"-preview"} tabIndex={0}>
          {loading ? '正在读取本节'+label+'…' : problem ? problem : !artifact ? '生成草稿后，可在这里预览整份'+label+'。' :
            renderItems(items)}
        </article>
      </section>
    </ReadingSplit>
    <footer className="lc-footer"><p role="status">{message}</p>
      {(problem || message.includes('重新读取')) && <button disabled={disabled} onClick={()=>run('正在读取…',refresh)}>重新读取{label}</button>}
      <button disabled={disabled || !!proposal || !items.length || confirmed || dialogue.working || dialogue.canAccept} onClick={()=>reminder.current.showModal()}>{confirmed?'已保存正式'+label:'确认并保存正式'+label}</button>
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
        run('正在保存正式'+label+'…',async()=>{ const saved=dataOf(await api[config.confirm](payload)); await refresh(); if(saved?.warning)setMessage(saved.warning); onSaved?.(); });
      }}>保存正式{label}</button></form>
    </dialog>
  </section>;
}
