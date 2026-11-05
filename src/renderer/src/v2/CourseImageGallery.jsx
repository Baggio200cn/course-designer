import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import visual from '../../../shared/ppt-visual-review';
import './course-image-gallery.css';
import GallerySourceBinding from './GallerySourceBinding';

const pid = p => p.id ?? p.pageId;
const pageKey = p => JSON.stringify([Number(p._lessonNumber), String(pid(p))]);
const draftOf = p => ({ prompt: p.imagePrompt || '', use: p.visualReview?.teachingUse || '', reuse:p.visualReview?.reuseReason || '', reviewed: visual.isReviewed(p) });
const kind = p => ({ diagram:'代码图', ai:'AI 配图', pending:'待修订', none:'无配图' })[visual.routePage(p)];
function Picture({page, toLocalImgSrc, large = false}) {
  const value = page.imagePath || page.imageUrl;
  const [broken,setBroken] = useState(false);
  useEffect(()=>setBroken(false),[value]);
  const src = value && (toLocalImgSrc ? toLocalImgSrc(value) : value);
  return src && !broken ? <img src={src} alt={page.title || '课件配图'} loading={large ? 'eager' : 'lazy'} onError={()=>setBroken(true)}/>
    : <span className="cg-empty">{broken ? '图片未能加载' : kind(page) === '无配图' ? '本页无需配图' : '尚无图片'}</span>;
}

export default function CourseImageGallery({api, notebookId, toLocalImgSrc, onPageChanged, openAtRef}) {
  const [open,setOpen] = useState(false), [lessons,setLessons] = useState([]), [key,setKey] = useState(null);
  const [form, setForm] = useState(null), [busy,setBusy] = useState(''), [msg,setMsg] = useState('');
  const [paid,setPaid] = useState(false), dlg=useRef(null), launch=useRef(null), ticket=useRef(0), locked=useRef(false), wasOpen=useRef(false);
  const pages = lessons.flatMap(l=>l.pages || []), current=pages.find(p=>pageKey(p)===key);
  const dirty = current && JSON.stringify(form)!==JSON.stringify(draftOf(current));
  const leave = () => !dirty || window.confirm('本页有尚未保存的修改，放弃这些修改？');
  const select = p => { if (locked.current || !leave()) return; setKey(p ? pageKey(p) : null); setForm(p ? draftOf(p) : null); setPaid(false); setMsg(''); };
  const close = () => { if (locked.current || !leave()) return; ++ticket.current; setOpen(false); setKey(null); setForm(null); setPaid(false); };
  useEffect(()=>{ if(open) dlg.current?.showModal(); else if(wasOpen.current) launch.current?.focus(); wasOpen.current=open; },[open]);
  useEffect(()=>()=>{ ++ticket.current; },[]);
  async function enter(initial) {
    if (locked.current) return; const t=++ticket.current; locked.current=true; setOpen(true); setLessons([]); setKey(null); setForm(null); setPaid(false); setMsg(''); setBusy('正在读取课件');
    try { const r=await api.pptStoryboardPromptsV2({notebookId,courseGallery:true});
      if (!r?.success) throw Error(r?.error || '整课配图读取失败');
      if(t===ticket.current) {
        setLessons(r.data.lessons);
        if(initial) {
          const hit=r.data.lessons.flatMap(l=>l.pages).find(p=>pageKey(p)===pageKey(initial));
          if(hit){setKey(pageKey(hit));setForm(draftOf(hit));} else setMsg('当前缩略图已变化，请从最新的总览选页。');
        }
      }
    } catch(e){ if(t===ticket.current) setMsg(e.message); }
    finally{ if(t===ticket.current) { locked.current=false; setBusy(''); } }
  }
  async function sourceAction(args) {
    if(!current || !form || locked.current)return null;
    const t=ticket.current;locked.current=true;setMsg('');setBusy('正在核对本页依据');
    try {
      const r=await api.pptStoryboardPromptsV2({notebookId,lessonNumber:current._lessonNumber,pageId:pid(current),revision:current.revision,...args});
      if(!r?.success)throw Error(r?.error||'核对来源失败');
      if(t!==ticket.current)return null;
      if(r.data?.page) {
        const next={...current,...r.data.page};
        setLessons(ls=>ls.map(l=>({...l,pages:l.pages.map(p=>pageKey(p)===key?next:p)})));
        setForm(draftOf(next));setPaid(false);onPageChanged?.(next);
        setMsg('稿件和最新依据已保存。请重新核对本页后再生成。');
      }
      return r.data;
    }catch(e){if(t===ticket.current)setMsg(e.message);return null;}
    finally {if(t===ticket.current){locked.current=false;setBusy('');}}
  }
  async function act(action) {
    if (!current || !form || locked.current) return;
    if(action==='reconcile' && !window.confirm('请先在模型平台核对这次请求。只有确认没有仍在处理或已成功的订单，才可以解除保护。已核对并解除？')) return;
    const t=ticket.current; locked.current=true; setMsg(''); setBusy(action==='save'?'正在保存本页':action==='reconcile'?'正在记录订单核对结果':'正在生成本页');
    try { const r=await api.pptStoryboardPromptsV2({notebookId,courseGalleryAction:action,lessonNumber:current._lessonNumber,
        pageId:pid(current),revision:current.revision,imagePrompt:form.prompt,teachingUse:form.use,reuseReason:form.reuse,reviewed:form.reviewed,acceptCharge:paid && action==='generate',confirmedNoActiveOrder:action==='reconcile'});
      if (!r?.success || !r.data?.page) throw Error(r?.error || '没有收到本页修改结果');
      if(t!==ticket.current) return;
      const next={...current,...r.data.page};
      setLessons(list=>list.map(l=>({...l,pages:l.pages.map(p=>pageKey(p)===key?next:p)})));
      setForm(draftOf(next)); setPaid(false); onPageChanged?.(next);
      setMsg(action==='save'?'本页已保存，未生成图片。':action==='reconcile'?'已记录核对结果，没有提交新的生图订单。':'本页已更新，请核对实际画面。');
    } catch(e){
      if(t!==ticket.current) return;
      setMsg(e.message); setPaid(false);
      if(action!=='save'){
        try {
          const latest=await api.pptStoryboardPromptsV2({notebookId,courseGallery:true});
          if(t===ticket.current && latest?.success){
            const hit=latest.data.lessons.flatMap(l=>l.pages).find(p=>pageKey(p)===key);
            setLessons(latest.data.lessons); setForm(hit ? draftOf(hit):null);
          }
        } catch { /* Keep the original error and the last readable image. */ }
      }
    }
    finally { if(t===ticket.current) { setBusy(''); locked.current=false; } }
  }
  const route=current && visual.routePage(current), supported=route==='ai'||route==='diagram'||route==='pending';
  const orderHeld=['pending','unknown'].includes(current?.visualReview?.generationOrder?.status);
  React.useImperativeHandle(openAtRef,()=>({open:enter}));
  return <><button ref={launch} type="button" className="v2-btn" disabled={!notebookId} onClick={()=>enter(null)}>整课配图总览</button>
    {open && createPortal(<dialog ref={dlg} className="course-gallery" aria-labelledby="cg-title" onCancel={e=>{e.preventDefault();close();}}>
      <header><div><h2 id="cg-title">{current ? '本页配图' : '整课配图总览'}</h2><small>{current ? '核对教学用途和画面，再决定是否重新生成。' : '按课次对照场景，点击任意缩略图可放大并编辑该页。'}</small></div>
      <button onClick={close} disabled={!!busy}>关闭</button></header>
      {(busy || msg) && <p role="status" className="cg-status">{busy || msg}</p>}
      {!current ? <div className="cg-grid-wrap">{!busy && !lessons.length && <p>未读到已生成的课件。可关闭后重新打开。</p>}
        {lessons.map(l=><section key={l.lessonNumber}><h3>第{l.lessonNumber}节 · {l.topic}</h3>{!l.pages.length && <p>还没有课件页面</p>}
          <div className="cg-grid">{l.pages.map(p=><button key={pageKey(p)} onClick={()=>select(p)} aria-label={`放大第${l.lessonNumber}节 P${p.pageNumber} ${p.title || ''}`}>
            <Picture page={p} toLocalImgSrc={toLocalImgSrc}/><b>P{p.pageNumber} · {p.title}</b><small>{kind(p)}{p.sceneRepeats?.length?' · 跨节相似，待核对':''}</small></button>)}</div>
        </section>)}</div> : <><nav><button disabled={!!busy} onClick={()=>select(null)}>← 全部缩略图</button>
        <button disabled={!!busy||pages.indexOf(current)<=0} onClick={()=>select(pages[pages.indexOf(current)-1])}>上一页</button>
        <button disabled={!!busy||pages.indexOf(current)>=pages.length-1} onClick={()=>select(pages[pages.indexOf(current)+1])}>下一页</button>
        <button disabled={!!busy} onClick={()=>{if(leave()) enter(current);}}>重新读取本页</button></nav>
        <div className="cg-detail"><div className="cg-art"><Picture page={current} toLocalImgSrc={toLocalImgSrc} large/></div>
        <section><h3>第{current._lessonNumber}节 · P{current.pageNumber} · {current.title}</h3><p>{kind(current)} · {visual.pageContent(current) || '本页没有教学摘要'}</p>
        <h4>取材依据</h4>{current.visualReview?.sources?.length ? current.visualReview.sources.map((s,i)=><p key={i}>{s.term} · {s.sourceName || s.sourceId}：{s.evidence || '未记录摘录'}</p>):<p>本页未记录锚点来源，请核对素材。</p>}
        {current.sceneRepeats?.map((x,i)=><p className="cg-note" key={i}>与第{x.lessonNumber}节 P{x.pageNumber}「{x.title}」相似：{x.reason}。同一对象用于不同知识点时可以保留。</p>)}
        {current.visualReview?.teachingPlan && <GallerySourceBinding key={key+':'+current.revision} page={current} form={form} busy={!!busy} invoke={sourceAction}/>}

        {orderHeld && <div className="cg-note">上一次生图尚未确定结果。请先核对平台订单，避免重复计费。<button disabled={!!busy} onClick={()=>act('reconcile')}>已核对平台订单</button></div>}
        {supported && <fieldset disabled={!!busy||orderHeld}>{route!=='diagram' && <label>本页画面描述<textarea value={form.prompt} onChange={e=>{setPaid(false);setForm({...form,prompt:e.target.value,reviewed:false});}}/></label>}
        <label>本页教学用途<textarea value={form.use} onChange={e=>{setPaid(false);setForm({...form,use:e.target.value,reviewed:false});}}/></label>
        {(current.sceneRepeats?.length>0||form.reuse) && <label>保留相似场景的教学理由（选填）<textarea maxLength={500} value={form.reuse} onChange={e=>{setPaid(false);setForm({...form,reuse:e.target.value,reviewed:false});}}/></label>}
        <label><input type="checkbox" checked={form.reviewed} disabled={!form.use.trim()||(route!=='diagram'&&!form.prompt.trim())} onChange={e=>{setPaid(false);setForm({...form,reviewed:e.target.checked});}}/> 我已核对此页方案与教学依据</label>
        <button disabled={!dirty} onClick={()=>act('save')}>只保存本页修改</button>
        {route==='ai' && <label><input type="checkbox" checked={paid} disabled={dirty||!form.reviewed} onChange={e=>setPaid(e.target.checked)}/> 同意仅本页调用生图模型，可能产生费用</label>}
        {route!=='pending' && <button disabled={dirty || !form.reviewed || (route==='ai'&&!paid)} onClick={()=>act('generate')}>{route==='ai'?'仅生成这张配图':'仅重新渲染本页代码图'}</button>}</fieldset>}
        </section></div></>}
    </dialog>,document.body)}</>;
}
