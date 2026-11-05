import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import BatchStageDelivery from './BatchStageDelivery';
import './stage-unit-studio.css';

export const UNIT_STAGES={
  design:{name:'教学设计',unit:'活动'},
  lecture:{name:'讲稿',unit:'段落'},
  quiz:{name:'测验',unit:'题目'},
  homework:{name:'作业',unit:'任务'},
};
const labels={missing:'未生成',draft:'待确认',confirmed:'已确认',dirty:'需重看'};
const valuesOf=u=>Object.fromEntries((u.fields||[]).map(f=>[f.key,String(f.value??'')]));
const unitKey=(ln,id)=>JSON.stringify([Number(ln),String(id)]);
const different=(values,original)=>Object.entries(original).some(([k,v])=>String(values?.[k]??'')!==v);
function assertResponse(reply) {
  if(!reply?.success)throw new Error(reply?.error || '服务器未完成本次操作');
  return reply.data;
}
function sourceText(s){return typeof s==='string'?s:s?.message || s?.reason || '';}

export default function StageUnitStudio({api,notebookId,stage,initialLesson=0,sampleLesson=0,onClose,onChanged}) {
  const spec=UNIT_STAGES[stage];
  const [lessons,setLessons]=useState([]),[lessonNumber,setLessonNumber]=useState(Number(sampleLesson || initialLesson)||0);
  const [unitId,setUnitId]=useState(null),[drafts,setDrafts]=useState({}),[diffs,setDiffs]=useState({});
  const [busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('');
  const [skipWarning,setSkipWarning]=useState(''),[loaded,setLoaded]=useState(false);
  const alive=useRef(true),request=useRef(0),detailRequest=useRef(0),working=useRef(false),dialog=useRef(null);
  const displayedLesson=useRef(lessonNumber);displayedLesson.current=lessonNumber;
  const lesson=lessons.find(l=>Number(l.lessonNumber)===lessonNumber);
  const units=lesson?.units || [],current=units.find(u=>String(u.id)===String(unitId)) || units[0];
  const lessonDrafts=units.flatMap(u=>{
    const d=drafts[unitKey(lessonNumber,u.id)];
    return d && different(d.values,valuesOf(u))?[{id:u.id,values:d.values}]:[];
  });
  const obsolete=lessonDrafts.some(u=>{
    const d=drafts[unitKey(lessonNumber,u.id)];
    return d.version!==lesson.version || d.sourceVersion!==lesson.sourceVersion || d.artifactId!==lesson.artifactId;
  });
  const changesById=new Map(lessonDrafts.map(u=>[String(u.id),u.values]));
  const pendingReview=units.filter(u=>u.needsReview || changesById.has(String(u.id)))
    .map(u=>({id:u.id,values:changesById.get(String(u.id)) || valuesOf(u)}));
  const deliveryLessons=lessons.map(l=>l.units?.some(u=>{
    const d=drafts[unitKey(l.lessonNumber,u.id)];
    return d && different(d.values,valuesOf(u));
  })?{...l,status:'draft'}:l);
  const scope=l=>({notebookId,stage,lessonNumber:l.lessonNumber,artifactId:l.artifactId,version:l.version,sourceVersion:l.sourceVersion});
  const readDetail=useCallback(async n=>{
    if(!n)return;
    const seq=++detailRequest.current,overview=request.current;
    try{
      const data=assertResponse(await api.stageUnitReadV2({notebookId,stage,lessonNumber:n,includeSources:true}));
      if(alive.current && seq===detailRequest.current && overview===request.current && displayedLesson.current===n){
        const next=data.lessons?.find(l=>Number(l.lessonNumber)===n);
        if(next)setLessons(prev=>prev.map(l=>Number(l.lessonNumber)===n?next:l));
      }
    }catch(e){if(alive.current && seq===detailRequest.current && overview===request.current && displayedLesson.current===n)setError(e.message);}
  },[api,notebookId,stage]);
  const refresh=useCallback(async()=>{
    const seq=++request.current;
    try{
      const data=assertResponse(await api.stageUnitReadV2({notebookId,stage,includeSources:Boolean(sampleLesson),...(sampleLesson?{lessonNumber:sampleLesson}:{})}));
      if(alive.current && seq===request.current){
        setLessons((data.lessons || []).filter(l=>!sampleLesson || Number(l.lessonNumber)===Number(sampleLesson)));
        setLoaded(true);setError('');
        if(!sampleLesson && displayedLesson.current)await readDetail(displayedLesson.current);
      }
    }catch(e){if(alive.current && seq===request.current)setError(e.message);}
  },[api,notebookId,stage,sampleLesson,readDetail]);
  useEffect(()=>{
    alive.current=true;
    const before=document.activeElement;
    dialog.current?.focus();
    void refresh();
    return ()=>{alive.current=false;++request.current;before?.focus?.();};
  },[refresh]);

  const select=n=>{
    displayedLesson.current=n;setLessonNumber(n);setUnitId(null);setNotice('');setError('');setSkipWarning('');
    void readDetail(n);
  };
  function edit(u,k,value){
    const key=unitKey(lessonNumber,u.id);
    setDrafts(prev=>{
      const d=prev[key]||{...scope(lesson),values:valuesOf(u)};
      const next={...prev,[key]:{...d,values:{...d.values,[k]:value}}};
      if(!different(next[key].values,valuesOf(u)))delete next[key];
      return next;
    });
    setNotice('');setSkipWarning('');
  }
  function discardObsolete(){
    if(!window.confirm('放弃本节尚未保存的修改并重新读取？'))return;
    setDrafts(prev=>Object.fromEntries(Object.entries(prev).filter(([,d])=>Number(d.lessonNumber)!==lessonNumber)));
    setError('');void refresh();
  }
  async function action(label,fn){
    if(working.current)return;
    working.current=true;setBusy(label);setNotice('');setError('');
    try{await fn();}catch(e){if(alive.current)setError(e.message);}
    finally{working.current=false;if(alive.current)setBusy('');}
  }
  async function saved(next,keys){
    if(!alive.current)return;
    ++request.current;
    setLessons(prev=>prev.map(l=>Number(l.lessonNumber)===Number(next.lessonNumber)?next:l));
    setDrafts(prev=>{
      const remaining={...prev};
      for(const id of keys)delete remaining[unitKey(next.lessonNumber,id)];
      return remaining;
    });
    if(onChanged) {
      try {await onChanged();} catch(e) {
        if(alive.current)setError('本节已保存，但课程页刷新失败：'+e.message);
      }
    }
  }
  function saveDraft(){
    void action('保存草稿',async()=>{
      const {lesson:next}=assertResponse(await api.stageUnitSaveV2({...scope(lesson),units:lessonDrafts}));
      await saved(next,lessonDrafts.map(u=>u.id));if(alive.current)setNotice('本节修改已保存。');
    });
  }
  function reviewChanges(targets=pendingReview){
    void action('复核修改的'+spec.unit,async()=>{
      const result=assertResponse(await api.stageUnitReviewV2({...scope(lesson),units:targets}));
      const results=result.reviews || [];
      if(!alive.current)return;
      const byId=new Map(results.map(r=>[String(r.unitId),r]));
      const updates=targets.flatMap(u=>{
        const r=byId.get(String(u.id));
        return r && !r.issue && !r.error && r.proposal?[{id:u.id,values:r.proposal}]:[];
      });
      setDiffs(prev=>({...prev,...Object.fromEntries(results.map(r=>[unitKey(lessonNumber,r.unitId),r]))}));
      if(!updates.length)throw Error(result.warning || '本节未返回可保存的复核稿，请查看修改项后再试。');
      if(!result.lesson)throw Error('未收到复核后的保存版本，请重新读取本节。');
      await saved(result.lesson,updates.map(u=>u.id));
      const failed=targets.length-updates.length;
      if(alive.current)setNotice(`已保存 ${updates.length} 个${spec.unit}的复核稿。${failed?`另有 ${failed} 个仍待处理。`:''}`);
    });
  }
  function confirmLesson(acknowledgeSkippedReview=false){
    void action('确认本节',async()=>{
      const reply=await api.stageUnitConfirmV2({...scope(lesson),acknowledgeSkippedReview});
      if(!reply?.success && (reply?.code==='REVIEW_SKIPPED'||reply?.data?.code==='REVIEW_SKIPPED')){
        setSkipWarning(reply.error || '本节有跳过复核的内容，请查看后决定。');return;
      }
      const {lesson:next}=assertResponse(reply);
      await saved(next,[]);if(alive.current){setSkipWarning('');setNotice('已确认本节。');}
    });
  }
  function restore(u,record){
    const old=record.before;
    if(!old)return;
    const key=unitKey(lessonNumber,u.id);
    setDrafts(prev=>({...prev,[key]:{...scope(lesson),values:{...valuesOf(u),...old}}}));
    setNotice('已恢复老师稿，可继续修改或保存。');
  }
  const close=()=>{
    if(busy || (Object.keys(drafts).length && !window.confirm('有尚未保存的修改，确定退出？')))return;
    onClose();
  };
  const onKeys=e=>{
    if(e.key==='Escape'){e.stopPropagation();close();return;}
    if(e.key!=='Tab')return;
    const focusable=[...dialog.current.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary')].filter(e=>e.getClientRects().length);
    if(!focusable.length)return;
    if(e.shiftKey && [dialog.current,focusable[0]].includes(document.activeElement)){e.preventDefault();focusable.at(-1).focus();}
    if(!e.shiftKey && document.activeElement===focusable.at(-1)){e.preventDefault();focusable[0].focus();}
  };
  return createPortal(<div className="sus-mask"><section className="sus-dialog" role="dialog" aria-modal="true" aria-label={spec.name+'逐节审阅'} ref={dialog} tabIndex={-1} onKeyDown={onKeys}>
    <header><div><h2>{spec.name} · {sampleLesson?'样章审阅':'逐节审阅与选批'}</h2><p>选择课次，修改需要调整的{spec.unit}。</p></div><button className="v2-btn" disabled={!!busy} onClick={close}>关闭</button></header>
    <div className="sus-layout"><nav aria-label="课次总览">{lessons.map(l=><button key={l.lessonNumber} className="v2-btn" aria-current={l===lesson?'page':undefined} disabled={!!busy} onClick={()=>select(Number(l.lessonNumber))}>
      <b>第{l.lessonNumber}节 · {l.topic || '未命名'}</b><small>{labels[l.status] || l.status} · {l.units?.length||0}个{spec.unit}{l.upstreamReady===false?' · 上游待复核':''}</small></button>)}
      {loaded && !lessons.length && <p>本课程还没有已登记的课次。</p>}</nav>
    <main>{!loaded?<p>正在读取课程…</p>:!lesson?<p>请选择要审阅的课次。</p>:<>
      <h3>第{lessonNumber}节 · {lesson.topic}</h3>
      {lesson.issues?.map((s,i)=><p key={i} className="sus-warning">{sourceText(s)}</p>)}
      {!units.length && <p>本节尚无可审阅的{spec.name}。可在下方选择需要生成的课次。</p>}
      <nav className="sus-units" aria-label={spec.unit+'目录'}>{units.map((u,i)=><button className="v2-btn" key={u.id} aria-current={u===current?'page':undefined} onClick={()=>setUnitId(u.id)}>{i+1} · {u.title || spec.unit}</button>)}</nav>
      {current && <article><h4>{current.title || spec.unit}</h4>
        <div className="sus-fields">{current.fields?.map(f=><label key={f.key}>{f.label}<textarea disabled={!!busy || obsolete} maxLength={30000} value={drafts[unitKey(lessonNumber,current.id)]?.values[f.key]??f.value??''} onChange={e=>edit(current,f.key,e.target.value)}/></label>)}</div>
        {current.sources?.length>0 && <details><summary>查看本单元依据（{current.sources.length} 条）</summary>{current.sources.map((s,i)=><div key={i}><b>{s.label}</b><p>{s.text}</p></div>)}</details>}
        {!pendingReview.length && <button className="v2-btn" disabled={!!busy || obsolete} onClick={()=>reviewChanges([{id:current.id,values:valuesOf(current)}])}>复核当前{spec.unit}</button>}
        <UnitDiff record={current.lastReview || diffs[unitKey(lessonNumber,current.id)]} disabled={!!busy || obsolete} onRestore={r=>restore(current,r)}/>
      </article>}
      {obsolete && <p className="sus-warning">本节或上游已有更新。请保留需要的文字，再重新读取并核对。 <button className="v2-btn" disabled={!!busy} onClick={discardObsolete}>放弃本节未保存修改，读取最新版</button></p>}
      <div className="sus-actions">
        <button className="v2-btn" disabled={!!busy || !lessonDrafts.length || obsolete} onClick={saveDraft}>保存本节修改</button>
        <button className="v2-btn" disabled={!!busy || !pendingReview.length || obsolete} onClick={()=>reviewChanges()}>① 复核并更新修改项（{pendingReview.length}）</button>
        <button className="v2-btn v2-btn-primary" disabled={!!busy || !!pendingReview.length || !units.length || lesson.upstreamReady===false || lesson.status==='confirmed'} onClick={()=>confirmLesson()}>② 确认本节{spec.name}</button>
      </div>
      {skipWarning && <div role="alert">{skipWarning} <button className="v2-btn" disabled={!!busy} onClick={()=>confirmLesson(true)}>已知悉，确认本节</button></div>}
    </>}</main></div>
    {busy || notice?<div role="status" className="sus-notice">{busy?busy+'…':notice}</div>:null}
    {error && <div role="alert" className="sus-warning">{error} <button className="v2-btn" disabled={!!busy} onClick={refresh}>重新读取</button></div>}
    {!sampleLesson && <BatchStageDelivery api={api} notebookId={notebookId} stage={stage} lessons={deliveryLessons} onRefresh={refresh}/>}
  </section></div>,document.body);
}

function UnitDiff({record,disabled,onRestore}){
  if(!record)return null;
  if(record.issue || record.error)return <p role="alert" className="sus-warning">{record.issue || record.error}</p>;
  return <section className="sus-diff"><h4>本次复核对照</h4>
    {(record.changes || []).map(c=><div className="sus-change" key={c.key}><b>{c.label || c.key}</b><div><small>老师修改</small><p>{c.before}</p></div><div><small>复核后</small><p>{c.after}</p></div></div>)}
    {!record.changes?.length && <p>机器建议保留本次修改。</p>}
    <p>{record.note}</p>{record.before && <button className="v2-btn" disabled={disabled} onClick={()=>onRestore(record)}>恢复老师稿</button>}
  </section>;
}
