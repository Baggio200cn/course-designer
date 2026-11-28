import React,{useEffect,useState} from 'react';
import ImageGenerationReceipt from './ImageGenerationReceipt';

const live = run => ['queued','running'].includes(run?.status);
export default function LessonImageResults({api,notebookId,lessonNumber,run,referencePages,toLocalImgSrc,onResume,onStarted,localProgress}) {
  const [read,setRead]=useState(null),[reason,setReason]=useState(''),[approve,setApprove]=useState(false),[sending,setSending]=useState(false),[rev,setRev]=useState(0);
  const id=run?.runId, done=Number(run?.progress?.doneCount)||0;
  useEffect(()=>{setApprove(false);setReason('');},[id,lessonNumber]);
  useEffect(()=>{
    if(!run || !api?.pptStoryboardPromptsV2 || (!done && live(run)))return;
    let stopped=false;
    api.pptStoryboardPromptsV2({notebookId,courseGallery:true}).then(r=>{
      if(stopped)return;
      if(!r?.success)throw Error(r?.error||'读取已生成配图失败');
      const lesson=r.data.lessons?.find(l=>Number(l.lessonNumber)===lessonNumber);
      if(!lesson)throw Error('未读回本节课件，请重新读取');
      setRead({lessonNumber,pages:lesson.pages});setReason('');
    }).catch(e=>{if(!stopped)setReason(e.message);});
    return()=>{stopped=true;};
  },[api,notebookId,lessonNumber,id,done,run?.status,rev]);
  const pages=(read?.lessonNumber===lessonNumber ? read.pages : referencePages||[]).filter(p=>Number(p._lessonNumber)===lessonNumber && (p.imageUrl || p.imagePath));
  const local=localProgress?.running && !localProgress.server;
  if(!run && !local && !pages.length)return null;
  const remaining=Math.max(0,Number(run?.remaining)||0);
  const canRetry=onResume && id && remaining>0 && ['partial','failed','cancelled'].includes(run.status);
  async function resume(){
    if(sending)return;
    setSending(true);setReason('');
    try {
      const r=await onResume(id);
      if(!r?.runId || r.error)throw Error(r?.error || '未收到续跑任务编号，请刷新任务记录');
      setApprove(false);onStarted({...r,status:'queued'});
    }catch(e){setReason(e.message);}finally{setSending(false);}
  }
  const label={queued:'已排队',running:'正在生成',partial:'部分完成',done:'已完成',failed:'生成失败',cancelled:'已停止'};
  return <section className="ipr-results" aria-label="本节生成进度与配图">
    {run && <p role="status"><b>{label[run.status]||run.status}</b> {id?' · 任务 #'+id:''} · 已完成 {done}/{run.total||0} 页
      {run.progress?.failCount>0 && ' · 失败 '+run.progress.failCount+' 页'} {run.progress?.active>0 && ' · 正在处理 '+run.progress.active+' 页'}</p>}
    {local && <p role="status">正在本机生成 · 已处理 {localProgress.current}/{localProgress.total} 页</p>}
    {run?.error && <p role="alert">{run.error}</p>}
    {canRetry && (!approve?<button type="button" onClick={()=>setApprove(true)}>重试未完成页（{remaining}）</button>
      :<div>继续本次已审核的 {remaining} 个未完成页，AI 配图按实际用量计费。
        <button type="button" disabled={sending} onClick={resume}>确认继续未完成页</button>
        <button type="button" disabled={sending} onClick={()=>setApprove(false)}>取消</button></div>)}
    {reason && <p role="alert">{reason} <button type="button" onClick={()=>setRev(v=>v+1)}>重新读取结果</button></p>}
    {!!pages.length && <div className="ipr-result-pictures">{pages.map(p=><figure key={String(p.id)}>
      <img src={toLocalImgSrc?toLocalImgSrc(p.imagePath||p.imageUrl):p.imageUrl||p.imagePath} alt={'P'+p.pageNumber+' '+(p.title||'课件配图')}/>
      <figcaption>P{p.pageNumber} · {p.title} <ImageGenerationReceipt page={p}/></figcaption></figure>)}</div>}
  </section>;
}

