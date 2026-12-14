import TeachingText from './TeachingText';
import WorkflowRole from './assistant/WorkflowRole';
import ReadingSplit from './workbench/ReadingSplit';
import useTeacherUnderstanding from './useTeacherUnderstanding';
import React, { useEffect, useRef, useState } from 'react';
import './lecture-conversation-workspace.css';

export default function LectureConversationWorkspace({ api,notebookId,lessonNumber,title, script, confirmed, busy, loading, canConfirm,
  canGenerate, onGenerate, onTurn, onConfirm, onExport, quality, message, recovery, preparationPanel, cover, toLocalImgSrc, renderScript }) {
  const [turns, setTurns] = useState([]);
  const [input, setInput] = useState('');
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const lock = useRef(false);
  const thread = useRef(null);
  const reminder = useRef(null);
  const preview = useRef(null);
  const locked = busy || loading || Boolean(working);
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [turns, working]);
  useEffect(() => { if (preview.current) preview.current.scrollTop = 0; }, [script]);

  async function run(label, action) {
    if (lock.current || locked) return;
    lock.current = true;
    setWorking(label);
    setError('');
    try { await action(); }
    catch (e) { setError(e.message || '请求失败，请重试'); }
    finally { lock.current = false; setWorking(''); }
  }
  const dialogue=useTeacherUnderstanding(api,{notebookId,lessonNumber,stage:'lecture'},script,input, setInput);
  function send(event) {
    event.preventDefault();
    const instruction = input.trim();
    if (!instruction || !script) return;
    dialogue.review(instruction,script,summary=>run('正在修改讲稿…', async () => {
      setTurns(previous => [...previous, { role:'user', text:instruction }]);
      setInput('');
      try {
        const reply = await onTurn('edit', instruction+'\n已确认的理解：'+summary, turns);
        setTurns(previous => [...previous, { role:'assistant', text:reply }]);
      } catch (e) {
        setInput(value=>value||instruction);
        throw e;
      }
    }));
  }
  const timing = quality?.speechTiming;
  const concerns = [...new Set([...(quality?.topicAudit?.issues || []), ...(quality?.issues || [])])];
  return <section className="lc-workspace" data-testid="lecture-conversation-workspace">
    {preparationPanel}
    <ReadingSplit kind="assistant" className="lc-split">
      <section className="lc-pane lc-assistant" aria-label="讲稿助手">
        <h3><WorkflowRole role="lecture"/> 讲稿助手</h3>
        <div className="lc-turns" ref={thread} role="log" aria-live="polite" data-testid="lecture-conversation">
          {turns.map((turn,index) => <div key={index} className={'lc-turn lc-' + turn.role}>
            <strong>{turn.role === 'user' ? '老师' : '讲稿助手'}</strong>{turn.role==='user'?<p>{turn.text}</p>:<TeachingText text={turn.text}/>}
          </div>)}
          {dialogue.transcript}
          {working && <p role="status">{working}</p>}
        </div>
        {script && <form onSubmit={send}>

          <textarea aria-label="给讲稿助手的消息" rows={4} value={input} maxLength={4000}
            onChange={event => setInput(event.target.value)} placeholder={'可以提问，也可以告诉助手希望怎么改。'}/>
          <button type="submit" disabled={locked || dialogue.working || !input.trim()}>发送</button>
        </form>}
        {!script && <button type="button" disabled={locked || !canGenerate}
          onClick={() => run('正在生成草稿…', onGenerate)}>生成讲稿草稿</button>}
      </section>
      <section className="lc-pane lc-output" aria-label="讲稿预览">
        <header><h3>{title}</h3>{script && <span>{confirmed ? '正式稿' : '草稿'}</span>}</header>
        {timing?.estimatedSpeakingMinutes != null && <small>预计讲授 {timing.estimatedSpeakingMinutes} 分钟{timing.plannedSpeakingMinutes != null ? ' / 计划 ' + timing.plannedSpeakingMinutes + ' 分钟' : ''}</small>}
        {dialogue.output}
        <article ref={preview} data-testid="lecture-transcript" tabIndex={0}>
          {confirmed && (cover?.imagePath && toLocalImgSrc ? <figure><img style={{maxWidth:'100%',maxHeight:220}} src={toLocalImgSrc(cover.imagePath)} alt="正式讲稿封面"/><figcaption>本节课件 P{cover.pageNumber} · {cover.title}</figcaption></figure> : cover===null ? <p>封面图待选</p> : null)}
          {script ? renderScript(script) : (loading ? '正在读取本节讲稿…' : canGenerate ? '草稿生成后在这里预览。' : '请先确认本节课件。')}
        </article>
        {concerns.length > 0 && <details><summary>审阅提醒（{concerns.length}）</summary>
          <ul>{concerns.map((issue,index) => <li key={index}>{typeof issue === 'string' ? issue : issue.detail || issue.message || issue.title || '请核对本节内容'}</li>)}</ul></details>}
        {recovery}
      </section>
    </ReadingSplit>
    <footer className="lc-footer">
      <p role="status">{error || message}</p>
      <button type="button" disabled={locked || !canConfirm || confirmed}
        onClick={() => reminder.current?.showModal()}>{confirmed ? '已保存正式稿' : '确认并保存正式稿'}</button>
      <button type="button" disabled={locked || !confirmed || !script}
        onClick={() => run('正在导出…', onExport)}>导出 Word</button>
    </footer>
    <dialog ref={reminder} aria-label="驭课提醒" className="lc-reminder">
      <h3>驭课提醒</h3>
      <p>将当前讲稿保存为本节正式稿吗？保存后即可导出 Word。</p>
      <form method="dialog">
        <button type="submit" autoFocus>返回修改</button>
        <button type="button" disabled={locked || !canConfirm || confirmed} onClick={() => {
          reminder.current.close();
          run('正在保存正式稿…', onConfirm);
        }}>保存正式稿</button>
      </form>
    </dialog>
  </section>;
}
