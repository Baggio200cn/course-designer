import React,{useEffect,useRef,useState} from 'react';

// Only the acceptance button can run the stage-specific edit. The normal send path is read-only.
export default function useTeacherUnderstanding(api,scope,version,input) {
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
  async function review(instruction,context,execute){
    if(lock.current || !instruction?.trim()) return;
    const previous=pending?.key===key ? pending : null;
    const seq=++serial.current;
    lock.current=true;setWorking(true);setPending(null);
    const append=(text,role)=>setTurns(rows=>[...rows.slice(-15),{role,text}]);
    append(instruction,'老师');
    try {
      const data=await api.understandTeacherRequestV2({...scope,instruction,context:(typeof context==='string'?context:JSON.stringify(context)||'').slice(0,20000),
        pending:previous?.summary,history:JSON.stringify(turns.slice(-6))});
      if(seq!==serial.current || live.current.key!==key || live.current.input!==input) return;
      if(!data?.success) throw Error(data?.error||'未取得助手的理解，请重试。');
      if(data.data.kind==='approve' && previous){
        await previous.execute(previous.summary);
        return;
      }
      append(data.data.reply,'助手');
      setPreview({key,kind:data.data.kind,text:data.data.reply});
      if(data.data.kind==='answer' && previous) setPending({...previous,input});
      if(data.data.kind==='edit')setPending({key,input,execute,summary:data.data.reply});
    } catch(e){if(seq===serial.current)append(e.message,'驭课');}
    finally{if(seq===serial.current){lock.current=false;setWorking(false);}}
  }
  async function accept(){
    if(lock.current || !pending || pending.key!==live.current.key || pending.input!==live.current.input) return;
    lock.current=true;setWorking(true);
    const seq=serial.current;
    try{await pending.execute(pending.summary);if(seq===serial.current)setPending(null);}
    catch(error){if(seq===serial.current)setTurns(rows=>[...rows,{role:'驭课',text:error.message}]);}
    finally{if(seq===serial.current){lock.current=false;setWorking(false);}}
  }
  const panel=<div aria-live="polite">{turns.map((t,i)=><p key={i}><strong>{t.role}　</strong>{t.text}</p>)}
    {working && <p role="status">正在处理本轮要求…</p>}
    {pending && pending.input===input && pending.key===key && <button type="button" disabled={working} onClick={accept}>理解正确，更新草稿</button>}</div>;
  return {review,panel,working,turns,preview:preview?.key===key?preview:null,
    clearPreview:()=>setPreview(null),pendingSummary:pending?.key===key?pending.summary:null,canAccept:pending?.key===key && pending.input===input,accept};
}
