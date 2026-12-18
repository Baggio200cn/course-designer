import TeachingText from './TeachingText';
import { focusContext } from '../../../shared/teacher-context.mjs';
import React,{useEffect,useRef,useState} from 'react';

// Only the acceptance button can run the stage-specific edit. The normal send path is read-only.
export default function useTeacherUnderstanding(api,scope,version,input,setInput) {
  const scopeKey=JSON.stringify(scope);
  const key=JSON.stringify([scope,version]);
  const live=useRef({}),serial=useRef(0),lock=useRef(false);
  const [preview,setPreview]=useState(null);
  const [turns,setTurns]=useState([]),[pending,setPending]=useState(null),[working,setWorking]=useState(false);
  live.current={key,input};
  useEffect(()=>{serial.current++;lock.current=false;setWorking(false);setPending(null);setPreview(null);
    return ()=>{serial.current++;};
  },[key]);
  useEffect(()=>{setTurns([]);},[scopeKey]);
  async function applyReviewed(p) {
    if(p.handoffKey) {
      const reply=await api.understandTeacherRequestV2({...scope,instruction:p.summary.slice(0,5000),checkHandoff:p.handoffKey,
        agreement:p.agreement,reviewTarget:version,originalInstruction:p.instruction,summary:p.summary});
      if(!reply?.success || !reply.data?.current) throw Error(reply?.error || '请重新核对上游版本。');
      if(p.key!==live.current.key) return;
    }
    if(p.key===live.current.key)await p.execute(p.summary);
  }
  async function review(instruction,context,execute,resetComposer){
    if(lock.current || !instruction?.trim()) return;
    const previous=pending?.key===key ? pending : null;
    const seq=++serial.current;
    lock.current=true;setWorking(true);setPending(null);
    const append=(text,role)=>setTurns(rows=>[...rows.slice(-15),{role,text}]);
    append(instruction,'老师');
    // Detach the submitted text before waiting for the network.
    const emptyInput=resetComposer ? resetComposer() : '';
    if(!resetComposer) setInput(value=>value===input?'':value);
    try {
      const history=turns.slice(-6).map(t=>t.role+'：'+t.text.slice(-1000)).join('\n');
      const data=await api.understandTeacherRequestV2({...scope,instruction,reviewTarget:version,context:focusContext(context,instruction,history,20000,scope.stage),
        pending:previous?.summary,history});
      if(seq!==serial.current || live.current.key!==key) return;
      if(!data?.success) throw Error(data?.error||'未取得助手的理解，请重试。');
      if(data.data.kind==='approve' && previous){
        if(live.current.input!==emptyInput && live.current.input!==input) {setPending(previous);return;}
        await applyReviewed(previous);
        return;
      }
      append(data.data.reply,'助手');
      setPreview({key,kind:data.data.kind,text:data.data.reply,receipt:data.data.contextReceipt});
      if(data.data.kind==='answer' && !data.data.discardPending && previous) setPending({...previous,input:emptyInput});
      if(data.data.kind==='edit')setPending({key,input:emptyInput,execute,instruction:instruction.trim(),agreement:data.data.agreement,summary:data.data.reply,handoffKey:data.data.handoffKey});
    } catch(e){
      if(seq===serial.current){
        if(resetComposer) resetComposer(true);
        else setInput(value=>value===''?input:value);
        if(previous && !/暂停|先别改|先别写|暂缓|取消|撤销/.test(instruction)) setPending(previous);
        append(e.message,'驭课');
      }
    }
    finally{if(seq===serial.current){lock.current=false;setWorking(false);}}
  }
  async function accept(){
    if(lock.current || !pending || pending.key!==live.current.key || pending.input!==live.current.input) return;
    lock.current=true;setWorking(true);
    const seq=serial.current;
    try{await applyReviewed(pending);if(seq===serial.current)setPending(null);}
    catch(error){if(seq===serial.current)setTurns(rows=>[...rows,{role:'驭课',text:error.message}]);}
    finally{if(seq===serial.current){lock.current=false;setWorking(false);}}
  }
  const canAccept=pending?.key===key && pending.input===input;
  const visible=preview?.key===key ? preview : null;
  const transcript=<div className="yk-understanding-log" aria-live="polite">{turns.map((t,i)=><div key={i}>
    <strong>{t.role}　</strong>{t.role==='老师'?t.text:<TeachingText text={t.text}/>}</div>)}</div>;
  const action=canAccept && <button type="button" disabled={working} onClick={accept}>理解正确，更新草稿</button>;
  const progress=working && <p role="status">正在处理本轮要求…</p>;
  const receipt=visible?.receipt;
  const contextDetails=receipt && <details><summary>本轮依据与模型用量</summary>
    {(receipt.sources || []).map(s=><p key={s.id}>{s.label} · 已确认 · 版本 {s.version.slice(0,8)}</p>)}
    {receipt.passageLocations?.length>0 && <details><summary>查看本轮教材出处</summary><ul>
      {receipt.passageLocations.map((s,i)=><li key={i}>{s.name} · {s.locator}{s.usage && ' · '+s.usage}</li>)}</ul></details>}
    <p>备课资料摘录 {receipt.excerptCount} 条 · 本轮输入 {receipt.inputTokens ?? '未返回'} tokens · 输出 {receipt.outputTokens ?? '未返回'} tokens</p>
    <p>本次输出上限 {receipt.outputLimit} tokens。模型窗口容量待核实。</p></details>;
  const panel=<div>{transcript}{contextDetails}{progress}{action}</div>;
  const output=<div className="yk-understanding-output" aria-live="polite">{progress}{visible &&
    <section><strong>{visible.kind==='edit'?'本轮要求 · 助手理解':'本轮回复'}</strong><TeachingText text={visible.text}/>
      {canAccept && pending.summary!==visible.text && <p>待采用的要求 · {pending.summary}</p>}{action}{contextDetails}</section>}</div>;
  return {review,panel,transcript,output,contextDetails,working,turns,preview:visible,
    clearPreview:()=>setPreview(null),pendingSummary:pending?.key===key?pending.summary:null,canAccept,accept};
}
