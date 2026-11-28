import React, {useEffect, useRef, useState} from 'react';
import ImageGenerationReceipt from './ImageGenerationReceipt';
import ReferenceSlide from '../ReferenceSlide';

function previewUrl(image) {
  if (/^https?:\/\//i.test(image)) return image;
  if (window.__YUKE_WEB__) return (window.__YUKE_WEB__.base || '/yuke') + '/files?p=' + encodeURIComponent(image);
  const path = image.replace(/\\/g,'/');
  return 'file://' + (path.startsWith('/') ? '' : '/') + path.split('/').map((part,index) =>
    index===0 && /^[A-Z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/');
}

export default function VisualSampleReviewPanel({api,notebookId,mode='samples',revision,template,toLocalImgSrc=previewUrl,lessonNumber,samplePages=[],historyPages=[],onCreateSample,onGateChange}) {
  const [data,setData]=useState(null), [direction,setDirection]=useState(''),[selected,setSelected]=useState({});
  const [seen,setSeen]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const generation=useRef(0), creating=useRef(false);
  const [sampleId,setSampleId]=useState('');
  const [progress,setProgress]=useState(''),[elapsed,setElapsed]=useState(0),[preview,setPreview]=useState(null);
  useEffect(()=>{
    if(!busy || !creating.current)return;
    const began=Date.now();const timer=setInterval(()=>setElapsed(Math.floor((Date.now()-began)/1000)),1000);
    return ()=>clearInterval(timer);
  },[busy]);
  const [lastJob,setLastJob]=useState(null), [historyRevision,setHistoryRevision]=useState(0);
  const queried=samplePages.find(p=>String(p.id)===sampleId) || samplePages[0] || historyPages[0];
  const tracked=useRef(null),seenResult=useRef(null);
  const historyId=creating.current ? tracked.current : queried?.id;
  useEffect(()=>{
    if(!onCreateSample || !window.__YUKE_WEB__ || !lessonNumber || historyId==null)return;
    let cancelled=false,timer;
    const key=JSON.stringify([notebookId,lessonNumber,historyId]);
    async function readJob(){
      try{
        const query=new URLSearchParams({notebookId,lessonNumber,samplePageId:historyId});
        const r=await fetch((window.__YUKE_WEB__.base||'/yuke')+'/api/jobs?'+query,{credentials:'include'});
        if(!r.ok)throw Error();
        const json=await r.json();
        if(cancelled)return;
        const job=json.jobs?.[0]||null;
        setLastJob(job?{...job,key}:null);
        if(job?.status==='done' && job.result?.success===true && !creating.current && seenResult.current!==job.id){
          seenResult.current=job.id;await request({action:'read'});
        }
        if(creating.current || ['queued','running'].includes(job?.status))timer=setTimeout(readJob,2000);
      }catch{if(!cancelled && creating.current)timer=setTimeout(readJob,3000);}
    }
    readJob();return()=>{cancelled=true;clearTimeout(timer);};
  },[notebookId,lessonNumber,historyId,historyRevision,Boolean(progress),Boolean(onCreateSample)]);
  const job=lastJob?.key===JSON.stringify([notebookId,lessonNumber,historyId]) ? lastJob : null;
  const prior=data?.failedSamples?.find(f=>Number(f.lesson)===Number(lessonNumber) && String(f.pageId)===String(historyId));
  const diagnostics=job?.failure || prior?.failure;
  const issueMessage=diagnostics ? [diagnostics.message, diagnostics.httpStatus && 'HTTP '+diagnostics.httpStatus,
    diagnostics.requestId && '请求编号 '+diagnostics.requestId].filter(Boolean).join(' · ') : '';
  const live=job && ['queued','running'].includes(job.status);
  const failed=job && (['failed','cancelled'].includes(job.status) || job.status==='done' && job.result?.success===false);
  const level=data?.audiences?.find(a=>a.lesson===Number(lessonNumber))?.level;
  const missing=Boolean(data?.applicable && (!data.direction || !data.confirmedBlueprint || !level || !data.approved[level]));
  useEffect(()=>{if (data || error) onGateChange?.(missing || Boolean(error));},[data,missing,error,onGateChange]);
  async function createSample(page) {
    if (!page || creating.current) return;
    creating.current=true;tracked.current=page.id;setBusy(true);setError('');
    setProgress('正在核对本页版本');setElapsed(0);
    try {
      const actual=await onCreateSample(page,setProgress);
      if(actual)setPreview(actual);
      setProgress('已取得图片，正在读取审样记录');
      await request({action:'read'});
    }
    catch(e){setError(e.message);}
    finally {creating.current=false;setBusy(false);setProgress('');setHistoryRevision(n=>n+1);}
  }
  async function request(args) {
    const token=++generation.current;
    setBusy(true);setError('');
    try {
      const result=await api.saveVisualWorldV2({notebookId,visualReview:args});
      if (!result?.success) throw Error(result?.error||'审样记录读取失败');
      if(token!==generation.current) return;
      setData(result.data);setDirection(result.data.direction || result.data.suggested || '');
    }catch(e){if(token===generation.current)setError(e.message);}
    finally{if(token===generation.current)setBusy(false);}
  }
  useEffect(()=>{
    setData(null);setSelected({});setSeen({});setError('');setPreview(null);
    if(notebookId && api?.saveVisualWorldV2) request({action:'read'});
    return ()=>{generation.current++;};
  },[notebookId,api,revision,lessonNumber]);
  if (!data?.applicable && !error) return null;
  return <section className="yk-conversation-card" aria-label={mode==='direction'?'视觉方向确认':'按学段审样页'}>
    <h3>{mode==='direction'?'确认整门课的视觉方向':'按学段预览配图样页'}</h3>
    {!job && prior && <p role="alert">第{prior.lesson}节 P{prior.pageNumber} · {issueMessage}</p>}
    {job && <p role={failed?'alert':'status'}>任务 #{job.id} · {failed?'样页生成失败：'+(issueMessage || job.result?.error || job.error || '本次未返回有效图片'):
      job.status==='queued'?'正在排队':job.status==='running'?'服务器正在执行':job.result?.success===true?'样页任务已返回，请预览图片':'等待服务器回执'}{live && job.createdAt && ' · 已用 '+Math.max(0,Math.floor((Date.now()-Date.parse(job.createdAt))/1000))+' 秒'}</p>}
    {progress && <p role="status">{progress} · 已用 {elapsed} 秒</p>}
    {preview && !data?.choices?.some(c=>c.lesson===lessonNumber && String(c.page?.id)===String(preview.id)) &&
      <><ReferenceSlide page={preview} template={template} toLocalImgSrc={toLocalImgSrc}/><ImageGenerationReceipt page={preview}/></>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={()=>{setHistoryRevision(n=>n+1);request({action:'read'});}}>刷新审样记录</button>
    {data?.applicable && (mode==='direction' ? <>
      <label>配图要呈现的对象、场景与学段差异<textarea maxLength={500} value={direction} onChange={e=>setDirection(e.target.value)} /></label>
      <button type="button" disabled={busy||!direction.trim()||direction.trim()===data.direction}
        onClick={()=>request({action:'direction',reviewVersion:data.reviewVersion,binding:data.binding,direction})}>{data.direction===direction && direction?'已确认视觉方向':'确认视觉方向'}</button>
    </> : <>
      <p>{data.direction || '请先在课程蓝图中确认配图的视觉方向。'}</p>
      {lessonNumber && !level && <p role="alert">当前课程蓝图缺少本节的学段，请核对蓝图中的授课对象。</p>}
      {(lessonNumber ? (level?[level]:[]) : data.levels).map(level=>{
        const choices=data.choices.filter(c=>c.level===level);
        const page=choices.find(c=>c.key===selected[level]) || choices.find(c=>c.lesson===Number(lessonNumber)) || choices[0];
        const candidate=samplePages.find(p=>String(p.id)===sampleId) || samplePages[0];
        return <section key={level}><h4>{level} · {data.approved[level]?'已有确认样页':'样页待确认'}</h4>
          {!page ? onCreateSample ? <div>
            {candidate ? <><label>本节样页 <select disabled={busy} value={String(candidate.id)} onChange={e=>setSampleId(e.target.value)}>
              {samplePages.map(p=><option key={p.id} value={String(p.id)}>P{p.pageNumber} · {p.title}</option>)}</select></label>
              <p>{candidate.visualReview?.teachingUse}</p><p>{candidate.imagePrompt || '按本页结构数据绘制'}</p>
              <button type="button" disabled={busy||live||!data.direction||!data.confirmedBlueprint} onClick={()=>createSample(candidate)}>
                {busy?'正在处理样页…':candidate.visualReview?.route==='diagram'?'确认本页方案，渲染一张样页':'确认本页方案，生成一张计费样页'}</button></>
              : <p>请先完成本节至少一页的配图方案核对，随后可在这里生成样页。</p>}
          </div> : <p>请在本学段课件中为一页生成配图，再刷新预览。</p> : <>
            <label>选择样页 <select value={page.key} onChange={e=>setSelected(old=>({...old,[level]:e.target.value}))}>
              {choices.map(c=><option key={c.key} value={c.key}>第{c.lesson}节 P{c.pageNumber} · {c.title}</option>)}
            </select></label>
            <div key={page.key} onLoadCapture={event=>{
              if(event.target.tagName==='IMG') setSeen(old=>({...old,[page.key]:true}));
            }} onErrorCapture={event=>{
              if(event.target.tagName==='IMG') setSeen(old=>({...old,[page.key]:false}));
            }}>
              <ReferenceSlide page={page.page} template={template} toLocalImgSrc={toLocalImgSrc} />
              <ImageGenerationReceipt page={page.page}/>
              {seen[page.key]===false && <p role="alert">样页图片未能打开，请检查原件后刷新。</p>}
            </div>
            <button type="button" disabled={busy||!data.direction||!data.confirmedBlueprint||!seen[page.key]}
              onClick={()=>request({action:'sample',reviewVersion:data.reviewVersion,key:page.key,binding:data.binding,direction:data.direction})}>采用此页作为{level}样页</button>
          </>}
        </section>;
      })}
    </>)}
  </section>;
}
