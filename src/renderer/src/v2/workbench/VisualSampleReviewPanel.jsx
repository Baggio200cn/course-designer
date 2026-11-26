import React, {useEffect, useRef, useState} from 'react';
import ReferenceSlide from '../ReferenceSlide';

function previewUrl(image) {
  if (/^https?:\/\//i.test(image)) return image;
  if (window.__YUKE_WEB__) return (window.__YUKE_WEB__.base || '/yuke') + '/files?p=' + encodeURIComponent(image);
  const path = image.replace(/\\/g,'/');
  return 'file://' + (path.startsWith('/') ? '' : '/') + path.split('/').map((part,index) =>
    index===0 && /^[A-Z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/');
}

export default function VisualSampleReviewPanel({api,notebookId,mode='samples',revision,template,toLocalImgSrc=previewUrl}) {
  const [data,setData]=useState(null), [direction,setDirection]=useState(''),[selected,setSelected]=useState({});
  const [seen,setSeen]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const generation=useRef(0);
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
    setData(null);setSelected({});setSeen({});setError('');
    if(notebookId && api?.saveVisualWorldV2) request({action:'read'});
    return ()=>{generation.current++;};
  },[notebookId,api,revision]);
  if (!data?.applicable && !error) return null;
  return <section className="yk-conversation-card" aria-label={mode==='direction'?'视觉方向确认':'按学段审样页'}>
    <h3>{mode==='direction'?'确认整门课的视觉方向':'按学段预览配图样页'}</h3>
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={()=>request({action:'read'})}>刷新审样记录</button>
    {data?.applicable && (mode==='direction' ? <>
      <label>配图要呈现的对象、场景与学段差异<textarea maxLength={500} value={direction} onChange={e=>setDirection(e.target.value)} /></label>
      <button type="button" disabled={busy||!direction.trim()||direction.trim()===data.direction}
        onClick={()=>request({action:'direction',reviewVersion:data.reviewVersion,binding:data.binding,direction})}>{data.direction===direction && direction?'已确认视觉方向':'确认视觉方向'}</button>
    </> : <>
      <p>{data.direction || '请先在课程蓝图中确认配图的视觉方向。'}</p>
      {data.levels.map(level=>{
        const choices=data.choices.filter(c=>c.level===level);
        const page=choices.find(c=>c.key===selected[level]) || choices[0];
        return <section key={level}><h4>{level} · {data.approved[level]?'已有确认样页':'样页待确认'}</h4>
          {!page ? <p>请在本学段课件中为一页生成配图，再刷新预览。</p> : <>
            <label>选择样页 <select value={page.key} onChange={e=>setSelected(old=>({...old,[level]:e.target.value}))}>
              {choices.map(c=><option key={c.key} value={c.key}>第{c.lesson}节 P{c.pageNumber} · {c.title}</option>)}
            </select></label>
            <div key={page.key} onLoadCapture={event=>{
              if(event.target.tagName==='IMG') setSeen(old=>({...old,[page.key]:true}));
            }} onErrorCapture={event=>{
              if(event.target.tagName==='IMG') setSeen(old=>({...old,[page.key]:false}));
            }}>
              <ReferenceSlide page={page.page} template={template} toLocalImgSrc={toLocalImgSrc} />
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
