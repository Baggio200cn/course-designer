import React,{useState,useEffect,useRef} from 'react';

const live=status=>['queued','running'].includes(status);
const names={design:'教学设计',lecture:'讲稿',quiz:'测验',homework:'作业'};
function unwrap(result) {
  if(!result?.success)throw Error(result?.error || '服务器没有返回结果');
  return result.data;
}
function download(data) {
  const decoded=Uint8Array.from(atob(data.base64),c=>c.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([decoded],{type:'application/zip'}));
  const a=document.createElement('a');a.href=url;a.download=data.filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export default function BatchStageDelivery(props) {
  if(!names[props.stage])return null;
  return <Selection key={props.notebookId+':'+props.stage} {...props}/>;
}
function Selection({api,notebookId,stage,lessons=[],onRefresh}) {
  const [picked,setPicked]=useState(new Map()),[run,setRun]=useState(null),[busy,setBusy]=useState(false);
  const [message,setMessage]=useState(''),[statusError,setStatusError]=useState('');
  const mounted=useRef(false),lock=useRef(false),refresh=useRef(onRefresh),pollNow=useRef(null);
  refresh.current=onRefresh;
  useEffect(()=>{
    mounted.current=true;
    let timer,ended,alive=true,serial=0;
    const poll=async()=>{
      clearTimeout(timer);const token=++serial;
      try{
        const r=unwrap(await api.batchRunStatusV2({notebookId,stage}));
        if(!alive||token!==serial)return;
        setRun(r);setStatusError('');
        if(r.runId && !live(r.status) && ended!==r.runId){ended=r.runId;refresh.current?.();}
      }catch(e){if(alive && token===serial)setStatusError('暂时读不到批次进度：'+e.message);}
      if(alive && token===serial)timer=setTimeout(poll,5000);
    };
    pollNow.current=poll;void poll();
    return ()=>{alive=false;mounted.current=false;clearTimeout(timer);};
  },[api,notebookId,stage]);
  const choices=lessons.filter(l=>l.upstreamReady && ['missing','confirmed'].includes(l.status));
  const selected=choices.filter(l=>picked.get(l.lessonNumber)===stamp(l));
  const missing=selected.filter(l=>l.status==='missing'),ready=selected.filter(l=>l.status==='confirmed');
  function stamp(l){return JSON.stringify([l.artifactId,l.version,l.sourceVersion,l.status]);}
  function change(l,yes){setPicked(prev=>{const map=new Map(prev);if(yes)map.set(l.lessonNumber,stamp(l));else map.delete(l.lessonNumber);return map;});}
  const toggleGroup=(rows,yes)=>setPicked(prev=>{const map=new Map(prev);for(const l of rows){if(yes)map.set(l.lessonNumber,stamp(l));else map.delete(l.lessonNumber);}return map;});
  async function act(fn){
    if(lock.current)return;lock.current=true;setBusy(true);setMessage('');
    try{await fn();}catch(e){if(mounted.current)setMessage(e.message);}finally{lock.current=false;if(mounted.current)setBusy(false);}
  }
  const skippedText=r=>(r.skipped||[]).map(s=>'第'+s.lessonNumber+'节 '+s.reason).join('；');
  async function generate(rows) {
    if(!rows.length || !window.confirm('生成'+names[stage]+'草稿：第 '+rows.map(l=>l.lessonNumber).join('、')+' 节。会调用已配置的文字模型。'))return;
    await act(async()=>{
      const result=unwrap(await api.batchRunStartV2({notebookId,stage,selection:rows.map(({lessonNumber,sourceVersion})=>({lessonNumber,sourceVersion}))}));
      if(!mounted.current)return;
      setMessage([result.runId?'批次已提交':'本次没有提交课次',skippedText(result)].filter(Boolean).join(' · '));
      await pollNow.current?.();
    });
  }
  async function exportZip(){
    await act(async()=>{
      const result=unwrap(await api.batchExportStageV2({notebookId,stage,selection:ready.map(({lessonNumber,artifactId,version,sourceVersion})=>({lessonNumber,artifactId,version,sourceVersion}))}));
      if(!mounted.current)return;
      if(result.base64)download(result);
      setMessage(['已输出 '+result.exported.length+' 节',skippedText(result)].filter(Boolean).join(' · '));
    });
  }
  const failed=new Set((run?.progress?.failed || []).map(i=>Number(i.lessonNumber || i)));
  const retry=choices.filter(l=>l.status==='missing' && failed.has(l.lessonNumber));
  return <section className="v2-panel" data-testid="selected-stage-delivery">
    <h3>选入本批的课次</h3>
    <div>{choices.map(l=><label key={l.lessonNumber} style={{display:'inline-flex',gap:4,padding:6}}><input type="checkbox"
      aria-label={'选入第'+l.lessonNumber+'节'} checked={selected.includes(l)} onChange={e=>change(l,e.target.checked)}/>第{l.lessonNumber}节 · {l.status==='missing'?'待生成':'已确认'}</label>)}</div>
    <div className="ipr-actions">
      <button className="v2-btn" disabled={!choices.length} onClick={()=>toggleGroup(choices.filter(l=>l.status==='missing'),true)}>选全部待生成节</button>
      <button className="v2-btn" disabled={!choices.length} onClick={()=>toggleGroup(choices.filter(l=>l.status==='confirmed'),true)}>选全部已确认节</button>
      <button className="v2-btn" disabled={!selected.length} onClick={()=>setPicked(new Map())}>清除选择</button>
      <button className="v2-btn" disabled={busy||live(run?.status)||!missing.length} onClick={()=>generate(missing)}>生成所选 {missing.length} 节草稿</button>
      <button className="v2-btn" disabled={busy||!ready.length} onClick={exportZip}>下载所选 {ready.length} 节 ZIP</button>
    </div>
    {run?.runId && <div role="status">最近一批 · 第 {run.lessons?.join('、')} 节 · {run.progress?.text || (live(run.status)?'等待执行':'已结束')}
      {run.progress?.failed?.length>0 && <div>{run.progress.failed.map(x=>'第'+x.lessonNumber+'节 '+(x.error||'生成失败')).join('；')}</div>}
      {run.skipped?.length>0 && <div>{skippedText(run)}</div>}
      {live(run.status)?<button className="v2-btn" disabled={busy} onClick={()=>act(async()=>{unwrap(await api.batchRunCancelV2({notebookId,stage,runId:run.runId}));await pollNow.current?.();})}>停止后续课次</button>:
        retry.length>0 && <button className="v2-btn" disabled={busy} onClick={()=>generate(retry)}>只重试失败的 {retry.length} 节</button>}
    </div>}
    {(message||statusError) && <p role="status">{[message,statusError].filter(Boolean).join(' · ')}</p>}
  </section>;
}
