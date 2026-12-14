import useTeacherUnderstanding from './useTeacherUnderstanding';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import visual from '../../../shared/ppt-visual-review';
import GallerySourceBinding from './GallerySourceBinding';
import { fileToParserPayload } from './file-ingest';
import ReferenceSlide from './ReferenceSlide';
import { ScreenshotAttachment, useConversationScreenshot } from './ConversationScreenshot';
import './course-image-gallery.css';

const pid = p => p.id ?? p.pageId;
const pageKey = p => JSON.stringify([Number(p._lessonNumber),String(pid(p))]);
const kind = p => ({diagram:'结构图',ai:'AI 配图',pending:'待配图',none:'无配图'})[visual.routePage(p)];
const imageOf = p => p.cutoutImagePath || p.imagePath || p.imageUrl;
const asUrl = value => value;

function Picture({page,toLocalImgSrc}) {
  const value=imageOf(page) || (page.extraIllustration && imageOf(page.extraIllustration));
  const [broken,setBroken]=useState(false);
  useEffect(()=>setBroken(false),[value]);
  return value && !broken ? <img src={toLocalImgSrc(value)} alt={page.title || '课件配图'} loading="lazy" onError={()=>setBroken(true)}/>
    : <span className="cg-empty">{broken?'图片未能加载':'尚未配图'}</span>;
}
async function screenshotUrl(file) {
  const payload = await fileToParserPayload(file);
  if (!payload.base64) throw Error('无法读取截图，请重新添加。');
  return 'data:' + file.type + ';base64,' + payload.base64;
}

function PageEditor({page,api,notebookId,template,toLocalImgSrc,invoke,busy,message,onUnsaved,onRefresh}) {
  const draft=page.editDraft;
  const [original,setOriginal]=useState(false),[text,setText]=useState(''),[intent,setIntent]=useState('auto');
  const [readError,setReadError]=useState('');
  const [elapsed,setElapsed]=useState(0);
  const screenshot=useConversationScreenshot(api),input=useRef(null),transcript=useRef(null),sending=useRef(false);
  const status=draft?.order?.status, held=status==='pending'||status==='unknown';
  const originalHeld=['pending','unknown'].includes(page.visualReview?.generationOrder?.status);
  const form={prompt:page.imagePrompt || '',use:page.visualReview?.teachingUse || ''};
  const showCandidate=Boolean(draft?.previewPage && !original && !draft.clarification);
  useEffect(()=>{onUnsaved(Boolean(text.trim()||screenshot.image));return ()=>onUnsaved(false);},[text,screenshot.image,onUnsaved]);
  useEffect(()=>{
    if(!busy && status!=='pending')return;
    const began=Date.now();setElapsed(0);
    const timer=setInterval(()=>setElapsed(Math.floor((Date.now()-began)/1000)),1000);
    return ()=>clearInterval(timer);
  },[busy,status]);
  useEffect(()=>{
    if(busy || status!=='pending')return;
    const timer=setTimeout(onRefresh,3000);
    return ()=>clearTimeout(timer);
  },[busy,status,onRefresh]);
  useEffect(()=>{if(transcript.current)transcript.current.scrollTop=transcript.current.scrollHeight;},[draft?.messages?.length,draft?.reply]);
  const lastExample=useRef('');
  function choose(value,example) {
    setIntent(value);
    if(!text.trim()||text===lastExample.current)setText(example);
    lastExample.current=example;
    input.current?.focus();
  }
  const dialogue=useTeacherUnderstanding(api,{notebookId,stage:'ppt',lessonNumber:page._lessonNumber,pageNumber:page.pageNumber},[page.pageNumber,page.revision],text, setText);
  async function propose(understood) {
    if(sending.current || busy || (!text.trim() && !screenshot.image))return;
    if(typeof understood!=='string'){
      setReadError('');
      let observation;
      try { observation=screenshot.image ? await screenshot.read(notebookId) : ''; }
      catch(error){setReadError(error.message);return;}
      return dialogue.review(text.trim()||'请根据截图修改本页。',{title:page.title,body:page.keyContent,prompt:form.prompt,use:form.use,observation},summary=>propose(summary));
    }
    sending.current=true;
    try {
      const r=await invoke('proposeEdit',async()=>({instruction:(text.trim()||'请根据截图提出本页修改建议。')+'\n已确认的理解：'+understood,intent,
        ...(screenshot.image?{screenshot:await screenshotUrl(screenshot.image.file)}:{})}));
      if(r?.page){setText('');screenshot.clear();setIntent('auto');setOriginal(false);}
    } finally{sending.current=false;}
  }
  const diagram=page.imageSource==='diagram'||visual.routePage(page)==='diagram';
  const hasImage=Boolean(imageOf(page)||page.extraIllustration);
  const canReconcile=originalHeld || status==='unknown' || (status==='pending' && Date.now()-Number(draft.order.startedAt)>=900000);
  return <div className="cg-detail">
    <aside className="cg-assistant" aria-label="本页课件助手">
      <h3>课件助手</h3><p className="cg-page-context">正在修改第{page._lessonNumber}节 · P{page.pageNumber}</p>
      <div className="cg-messages" ref={transcript} aria-live="polite">
        {draft?.messages?.map((m,i)=><p key={i} className={m.role==='user'?'cg-user':'cg-reply'}>{m.content}</p>)}
        {draft?.reply && !draft.messages?.some(m=>m.role==='assistant' && m.content===draft.reply) && <p className="cg-reply">{draft.reply}</p>}
      </div>
      {readError && <p role="alert">{readError}</p>}{dialogue.panel}
      <div className="cg-quick" aria-label="本页修改方式">
        <button disabled={!!busy||held} aria-pressed={intent==='layout'} onClick={()=>choose('layout','调整本页排版，让文字更清楚。')}>调整排版</button>
        {(hasImage||diagram) && <button disabled={!!busy||held} aria-pressed={intent==='replace'} onClick={()=>choose('replace','替换本页配图，保留教学正文。')}>{page.extraIllustration?'修改附加插图':'修改这张图'}</button>}
        {!page.extraIllustration && <button disabled={!!busy||held} aria-pressed={intent==='add'} onClick={()=>choose('add',diagram?'保留结构图，再加一幅与本页知识点相关的插图。':'为本页加一幅与教学内容相关的插图。')}>{diagram?'保留结构图，再加插图':'为本页加图'}</button>}
      </div>
      <label className="cg-prompt">告诉助手想怎么改<textarea ref={input} value={text} maxLength={2000} disabled={!!busy||held}
        onChange={e=>setText(e.target.value)} {...screenshot.dropProps} onPaste={screenshot.paste} placeholder="例如：保留学习目标，把字放大，右边加一幅课堂插图。"/></label>
      <ScreenshotAttachment screenshot={screenshot} disabled={!!busy||held}/>
      <button className="cg-primary" disabled={!!busy||held||(!text.trim()&&!screenshot.image)} onClick={propose}>发送给助手</button>
      <details className="cg-evidence"><summary>查看本页依据与画面描述</summary>
        {form.use && <p>{form.use}</p>}{form.prompt && <p>{form.prompt}</p>}
        {page.visualReview?.sources?.map((s,i)=><p key={i}>{s.term} · {s.sourceName || s.sourceId}：{s.evidence}</p>)}
        {page.sceneRepeats?.map((s,i)=><p key={i}>与第{s.lessonNumber}节 P{s.pageNumber}「{s.title}」相似：{s.reason}</p>)}
        {page.visualReview?.teachingPlan && <GallerySourceBinding key={page.revision} page={page} form={form} busy={!!busy}
          invoke={({courseGalleryAction,...args})=>invoke(courseGalleryAction,args)}/>}
      </details>
      {canReconcile && <div className="cg-note">本页有尚未核实的旧订单。<button disabled={!!busy} onClick={()=>{if(window.confirm('已经在模型平台核实没有正在处理或已成功的订单？'))invoke('reconcile',{confirmedNoActiveOrder:true});}}>已核对平台订单</button></div>}
    </aside>
    <section className="cg-work" aria-label="整页预览">
      <div className="cg-preview-head"><h3>第{page._lessonNumber}节 · P{page.pageNumber} · {page.title}</h3>
        {draft?.previewPage && !draft.clarification && <div className="cg-toggle" aria-label="对照预览">
          <button aria-pressed={!showCandidate} onClick={()=>setOriginal(true)}>原页</button>
          <button aria-pressed={showCandidate} onClick={()=>setOriginal(false)}>修改后</button></div>}
      </div>
      <div className="cg-canvas"><div className="cg-art"><ReferenceSlide key={showCandidate?'candidate':'original'} page={showCandidate?draft.previewPage:page}
        template={template} toLocalImgSrc={toLocalImgSrc}/></div></div>
      <details className="cg-hint"><summary>对照教学内容与画面</summary>
        <p>本页正文：{visual.pageContent(page)}</p>
        <p>学生看完应能：{page.visualReview?.teachingUse || '待与老师讨论'}</p>
        <p>表现方式：{visual.imageStatus(page)} · {page.visualReview?.teachingPlan?.reason || '理由待核对'}</p>
        {page.visualReview?.teachingPlan?.alternative && <p>可选画面：{page.visualReview.teachingPlan.alternative.scene}。看图后请学生判断：{page.visualReview.teachingPlan.alternative.learningCheck}</p>}
        {((showCandidate && draft?.imagePrompt) || page.imagePrompt) && <p>画面方案：{(showCandidate && draft?.imagePrompt) || page.imagePrompt}</p>}
      </details>
      {!hasImage && !draft && !diagram && <p className="cg-hint">本页尚未配图，可让助手为本页加图。</p>}
      <div className="cg-actions">
        {(busy || status==='pending') && <p role="status">{busy || '正在生成候选图'} · 已等待 {elapsed} 秒</p>}
        {message && <p role="status">{message}</p>}
        {draft?.order?.failure?.message && <p role="alert">{draft.order.failure.message}</p>}
        {status==='unknown' && <p role="alert">本次生成结果待核实，请先核对平台订单。</p>}
        {draft && <div>
          {draft.requiresImage && !draft.imageReady && !draft.clarification && <button className="cg-primary" disabled={!!busy||held||originalHeld} onClick={async()=>{if(await invoke('generateEdit',{draftId:draft.id,acceptCharge:true}))setOriginal(false);}}>生成 1 张候选图（计费）</button>}
          {!draft.clarification && (!draft.requiresImage||draft.imageReady) && <button className="cg-primary" disabled={!!busy||held} onClick={()=>invoke('adoptEdit',{draftId:draft.id})}>采用到本页</button>}
          <button disabled={!!busy||held} onClick={()=>invoke('discardEdit',{draftId:draft.id})}>放弃候选</button>
        </div>}
      </div>
    </section>
  </div>;
}

export default function CourseImageGallery({api,notebookId,toLocalImgSrc=asUrl,onPageChanged,onClose,openAtRef,template}) {
  const [open,setOpen]=useState(false),[full,setFull]=useState(true),[lessons,setLessons]=useState([]),[key,setKey]=useState(null);
  const [busy,setBusy]=useState(''),[msg,setMsg]=useState('');
  const dlg=useRef(null),launch=useRef(null),ticket=useRef(0),locked=useRef(false),unsaved=useRef(false);
  const pages=lessons.flatMap(l=>l.pages || []),current=pages.find(p=>pageKey(p)===key);
  const leave=()=>!unsaved.current || window.confirm('放弃本页尚未发送的消息？');
  const markUnsaved=React.useCallback(value=>{unsaved.current=value;},[]);
  const select=p=>{if(locked.current||!leave())return;setKey(p?pageKey(p):null);setMsg('');};
  const close=()=>{if(locked.current||!leave())return;++ticket.current;setOpen(false);setKey(null);launch.current?.focus();onClose?.();};
  useEffect(()=>{if(open)dlg.current?.showModal();},[open]);
  useEffect(()=>()=>{++ticket.current;},[]);
  async function read(){const r=await api.pptStoryboardPromptsV2({notebookId,courseGallery:true});if(!r?.success)throw Error(r?.error||'整课配图读取失败');return r.data.lessons;}
  async function enter(initial) {
    if(locked.current)return;
    const t=++ticket.current;locked.current=true;setOpen(true);setFull(true);setKey(null);setLessons([]);setMsg('');setBusy('正在读取课件');
    try{const list=await read();if(t!==ticket.current)return;setLessons(list);
      if(initial){const hit=list.flatMap(l=>l.pages).find(p=>pageKey(p)===pageKey(initial));if(hit)setKey(pageKey(hit));else setMsg('当前缩略图已变化，请从总览选页。');}
    }catch(e){if(t===ticket.current)setMsg(e.message);}
    finally{if(t===ticket.current){locked.current=false;setBusy('');}}
  }
  async function refresh(){
    if(locked.current)return;
    const t=ticket.current;
    try{const list=await read();if(t===ticket.current&&!locked.current)setLessons(list);}catch(e){if(t===ticket.current)setMsg(e.message);}
  }
  async function invoke(action,args) {
    if(!current||locked.current)return null;
    const t=++ticket.current;locked.current=true;setMsg('');
    const states={proposeEdit:'助手正在拟定本页修改',generateEdit:'正在请求本页候选图',adoptEdit:'正在保存本页',discardEdit:'正在放弃候选'};
    setBusy(states[action] || '正在核对本页');
    try{
      const payload=typeof args==='function'?await args():args;
      const r=await api.pptStoryboardPromptsV2({notebookId,courseGalleryAction:action,lessonNumber:current._lessonNumber,pageId:pid(current),revision:current.revision,...payload});
      if(!r?.success)throw Error(r?.error||'操作未完成。');
      if(t!==ticket.current)return null;
      if(r.data?.page){const next=r.data.page;
        setLessons(list=>list.map(l=>({...l,pages:l.pages.map(p=>pageKey(p)===key?next:p)})));
        if(['adoptEdit','rebind'].includes(action))onPageChanged?.(next);
      }
      if(action==='adoptEdit')setMsg('已采用并保存到本页。');
      if(action==='discardEdit')setMsg('已放弃本页候选。');
      if(action==='rebind')setMsg('稿件和最新依据已保存。');
      return r.data;
    }catch(e){if(t===ticket.current){setMsg(e.message);try{const list=await read();if(t===ticket.current)setLessons(list);}catch{} }return null;}
    finally{if(t===ticket.current){locked.current=false;setBusy('');}}
  }
  React.useImperativeHandle(openAtRef,()=>({open:enter}));
  const index=pages.indexOf(current);
  return <><button ref={launch} type="button" className="v2-btn" disabled={!notebookId} onClick={()=>enter(null)}>整课配图总览</button>
    {open && createPortal(<dialog ref={dlg} className={'course-gallery'+(full?' cg-full':'')} aria-labelledby="cg-title" onCancel={e=>{e.preventDefault();close();}}>
      <header><h2 id="cg-title">{current?'本页配图':'整课配图总览'}</h2>
        <div><button onClick={()=>setFull(!full)}>{full?'退出全屏':'全屏'}</button><button onClick={close} disabled={!!busy}>关闭</button></div>
      </header>
      {!current ? <div className="cg-grid-wrap">{(busy||msg)&&<p role="status">{busy||msg}</p>}{!busy&&!lessons.length&&<p>未读到已生成的课件。</p>}
        {lessons.map(l=><section key={l.lessonNumber}><h3>第{l.lessonNumber}节 · {l.topic}</h3><div className="cg-grid">
          {l.pages.map(p=><button key={pageKey(p)} onClick={()=>select(p)} aria-label={`放大第${l.lessonNumber}节 P${p.pageNumber} ${p.title || ''}`}>
            <Picture page={p} toLocalImgSrc={toLocalImgSrc}/><b>P{p.pageNumber} · {p.title}</b><small>{kind(p)}</small></button>)}</div></section>)}</div>:<>
        <nav aria-label="页面导航"><button disabled={!!busy} onClick={()=>select(null)}>← 全部缩略图</button><button disabled={!!busy||index<=0} onClick={()=>select(pages[index-1])}>上一页</button>
          <button disabled={!!busy||index>=pages.length-1} onClick={()=>select(pages[index+1])}>下一页</button><button disabled={!!busy} onClick={refresh}>重新读取本页</button></nav>
        <PageEditor notebookId={notebookId} key={key} page={current} api={api} template={template} toLocalImgSrc={toLocalImgSrc} invoke={invoke} busy={busy} message={msg} onUnsaved={markUnsaved} onRefresh={refresh}/>
      </>}
    </dialog>,document.body)}</>;
}
