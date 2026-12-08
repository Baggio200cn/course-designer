import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import review from '../../../../shared/ppt-visual-review';
import planRules from '../../../../shared/lesson-visual-plan';
import batchContext from '../../../../shared/batch-lesson-context';
import {fillMissingTeachingUses,needsVisualDraft} from './image-review-draft';
import './image-prompt-review.css';
import VisualSampleReviewPanel from './VisualSampleReviewPanel';
import LessonImageResults from './LessonImageResults';

const keyOf = p => JSON.stringify([Number(p._lessonNumber),String(p.id)]);
const lessonOf = p => Number(p._lessonNumber);
const routeLabel = {diagram:'代码图',pending:'待修订',ai:'AI 配图',none:'无需配图'};
const group = pages => {
  const groups = new Map();
  for (const p of pages) {
    const n=lessonOf(p);
    if (!groups.has(n)) groups.set(n,[]);
    groups.get(n).push(p);
  }
  return groups;
};
const uncheck = p => ({...p,visualReview:{...p.visualReview,confirmed:false,reviewedSnapshot:'',semanticStatus:'pending_teacher'}});
const confirm = (p,use) => ({...p,visualReview:{...p.visualReview,teachingUse:use,confirmed:true,reviewedSnapshot:review.snapshot(p),semanticStatus:'teacher_reviewed'}});
const empty = [];
const fieldNames={teachingUnderstanding:'机器对教学内容的理解',teachingUse:'教学用途',imagePrompt:'画面提示词'};
function draftOf(p) {
  return {teachingUnderstanding:p.visualReview?.teachingUnderstanding||'',teachingUse:p.visualReview?.teachingUse||'',imagePrompt:p.imagePrompt||''};
}
const sameFields=(a,b)=>Boolean(a && b && Object.keys(fieldNames).every(k=>String(a[k]||'').trim()===String(b[k]||'').trim()));
function currentCheck(p) {
  const r=p.visualReview, m=r?.machineReview, fields=draftOf(p);
  return !r?.teacherEdited || Boolean(m && (!r.teachingPlan?.sourceFingerprint || m.sourceFingerprint===r.teachingPlan.sourceFingerprint) &&
    (sameFields(fields,m.before || m.original) || sameFields(fields,m.suggestion)));
}

function Sources({page, plan}) {
  const r=page.visualReview || {}, diagram=review.routePage(page)==='diagram';
  const records=plan?.sources || r.sources || empty;
  const evidence=plan ? empty : r.teachingPlan?.evidence || empty;
  return <details className="ipr-sources"><summary>{diagram?'结构数据与来源':'查看取材依据'}（{records.length+evidence.length} 条）</summary>
    {diagram && <pre>{JSON.stringify(page.diagram,null,2)}</pre>}
    {records.length ? records.map((s,i)=><div className="ipr-source" key={i}>
      <strong>{s.term || s.sourceName || '课程材料'}</strong> · {s.sourceName || '来源待补'} {s.sourceId && `[${s.sourceId}]`} {s.locator}
      <p>{s.evidence || '缺少原文摘录'}</p>
      <small>{s.grounding==='direct'?'素材直接记载':s.grounding==='association'?'教学联想':'待核对'} · {s.lessonNumbers?.length?'适用第'+s.lessonNumbers.join('、')+'节':'未限定课次'} · {s.purpose || '来源用途待核对'}</small>
    </div>) : !evidence.length && <p>暂无取材记录；请核实来源或说明教学假设。</p>}
    {evidence.map((s,i)=><div className="ipr-source" key={`evidence-${i}`}><strong>{s.name||s.id}</strong> {s.locator}
      <p>{s.excerpt || '缺少原文摘录'}</p></div>)}
  </details>;
}

export default function ImagePromptReview({state,setState,onReorder,onSave,onClose,onPause,onMachineReview,api,notebookId,latestRun,localProgress,toLocalImgSrc,template,onResume}) {
  const pages=state.items || empty, references=state.referencePages || empty;
  const lessons=useMemo(()=>group(pages),[pages]), refs=useMemo(()=>group(references),[references]);
  const readiness = new Map((state.lessonsInfo || empty).map(l=>[Number(l.lessonNumber),l.planningReadiness]));
  const upstreamPending=n=>readiness.get(n)?.ready===false;
  const nums=[...new Set([...lessons.keys(),...refs.keys(),...readiness.keys()])].filter(n=>n>0).sort((a,b)=>a-b);
  const [picked,setPicked]=useState(null), [filter,setFilter]=useState('all'), [pay,setPay]=useState(null);
  const [selectedPage,setSelectedPage]=useState(null), [basket,setBasket]=useState(new Set()), [comparisons,setComparisons]=useState({});
  const [dirty,setDirty]=useState(new Set()), [opened,setOpened]=useState(new Set());
  const [queues,setQueues]=useState({}), [overview,setOverview]=useState(false);
  const actionLock=useRef(false);
  const [reasons,setReasons]=useState({}), lastFocus=useRef(null), cards=useRef(new Map()), dlg=useRef(null);
  const single=Number(state.opts?.lessonNumber)||0;
  const [samplePending,setSamplePending]=useState(Boolean(single && api?.saveVisualWorldV2));
  const matches=single && (state.submittedRun?.runId?latestRun?.runId===state.submittedRun.runId:Number(latestRun?.scope?.lessonNumber)===single);
  const [receipt,setReceipt]=useState(null);
  useEffect(()=>{
    if(matches){setReceipt(latestRun);return;}
    const owned=state.submittedRun?.runId || receipt?.runId;
    if(!owned || !api?.imageBatchRunStatusV2 || !latestRun?.runId || latestRun.runId<=owned || receipt?.runId===owned && !['queued','running'].includes(receipt.status))return;
    let stale=false;
    api.imageBatchRunStatusV2({notebookId,runId:owned}).then(r=>{
      if(!stale && r?.success && r.data?.runId===owned)setReceipt(r.data);
    }).catch(()=>{});
    return()=>{stale=true;};
  },[matches,latestRun,api,notebookId,state.submittedRun?.runId]);
  const run=matches?latestRun:receipt && Number(receipt.scope?.lessonNumber)===single && (!state.submittedRun || state.submittedRun.runId===receipt.runId)?receipt:state.submittedRun;
  const [reviewAgain,setReviewAgain]=useState(false);
  const resultsOnly=Boolean(single && run && !reviewAgain);
  useEffect(()=>{setReviewAgain(false);},[run?.runId,single]);
  const busy=Boolean(state._regen || state._saving || (single && ['running','queued'].includes(run?.status)));
  const active=nums.includes(picked)?picked:(single || (!state.opts && [...lessons.keys()][0]) || null);
  const blockedUpstream=upstreamPending(active);
  const identified = useMemo(()=>{
    const rows=new Map();
    for (const ln of lessons.keys()) {
      const plan=batchContext.buildBatchLessonPlan(pages,references,ln);
      for (const r of plan.rows) rows.set(JSON.stringify([ln,String(r.id)]),r);
    }
    return rows;
  },[lessons,pages,references]);
  const row=p=>identified.get(keyOf(p));
  const isOmitted=p=>p.visualReview?.omitFromBatch===true && row(p)?.status==='omit' && !row(p).stale;
  const savedPage=p=>review.isReviewed(p) && row(p)?.snapshot && row(p).snapshot===p.visualReview?.lessonApproval && !row(p).stale;
  const held = p => ['pending','unknown'].includes(p.visualReview?.generationOrder?.status);
  const exceptions = p => Boolean(row(p)?.blocked || row(p)?.stale || held(p) || (row(p)?.actionable && !row(p)?.bulkEligible));
  const activePages=lessons.get(active)||empty, readOnly=activePages.length===0;
  const displayed=readOnly ? refs.get(active)||empty : activePages;
  const included = data => data.filter(p=>!isOmitted(p) && review.routePage(p)!=='none');
  const ready = data => {
    const target=included(data);
    return !state.error && target.length>0 &&
      target.every(p=>row(p) && !row(p).blocked && !review.generationIssue(p) && savedPage(p));
  };
  const tally=review.counts(included(activePages));
  const waiting=included(activePages).filter(p=>!savedPage(p)).length;
  const changed=activePages.filter(p=>!isOmitted(p) && !held(p) && !currentCheck(p));
  const invalid=activePages.filter(p=>!row(p) || row(p).stale || row(p).blocked ||
    (!isOmitted(p) && held(p)));
  const pendingKeys=new Set([...(queues[active]||[]),...invalid.filter(p=>!isOmitted(p)).map(keyOf),...changed.map(keyOf)]);
  const pendingPages=activePages.filter(p=>pendingKeys.has(keyOf(p)) && !isOmitted(p));
  const summaryReady=Boolean(single && !state._regen && !state.error && !blockedUpstream &&
    included(activePages).length && !invalid.length && !changed.length && !pendingPages.length);
  useEffect(()=>{if(summaryReady)setOverview(true);},[single,summaryReady]);
  const Fields=single?'details':'div';
  const markDirty=n=>{setDirty(prev=>new Set([...prev,n]));setPay(null);};
  const select=n=>{
    setPicked(n);setSelectedPage(null);setFilter('all');setPay(null);setOverview(false);
    if (!busy && n!==active && lessons.has(n) && !upstreamPending(n)) onReorder?.({lessonNumber:n,missingOnly:true});
  };
  const update=(p,make)=>{
    markDirty(lessonOf(p));
    setState(prev=>prev?{...prev,notice:'',items:prev.items.map(x=>keyOf(x)===keyOf(p)?make(x):x)}:prev);
  };
  const notice=msg=>setState(prev=>prev?{...prev,notice:msg}:prev);
  const open=p=>setOpened(prev=>new Set([...prev,keyOf(p)]));
  const focus=p=>{
    setFilter('all');setSelectedPage(keyOf(p));open(p);
    requestAnimationFrame(()=>{const c=cards.current.get(keyOf(p));c?.scrollIntoView({block:'nearest'});
      c?.querySelector(!p.visualReview?.teachingUse?'textarea[aria-label$="教学用途"]':!p.imagePrompt && review.routePage(p)!=='diagram'?'textarea[aria-label$="画面描述"]':'input[aria-label$="处理说明"]')?.focus({preventScroll:true});});
  };
  useEffect(()=>{
    lastFocus.current=document.activeElement;
    dlg.current?.focus();
    return ()=>lastFocus.current?.focus?.();
  },[]);

  function changeText(p,patch) {
    update(p,x=>{
      const next=uncheck({...x,...patch,visualReview:{...x.visualReview,...patch.visualReview,teacherEdited:true,lessonDecision:null,omitFromBatch:false}});
      if (Object.hasOwn(patch,'imagePrompt')) {
        next.visualReview.sources=(x.visualReview?.sources || []).filter(s=>patch.imagePrompt.includes(s.term));
        next.visualReview.issues=['画面描述已手动修改，来源匹配需重新核对；新增对象请补充依据或说明教学假设。'];
      }
      return next;
    });
  }
  function decide(p,action) {
    const r=row(p), reason=reasons[keyOf(p)] || '';
    try {
      const decision=planRules.makePlanDecision(r,action,reason);
      update(p,x=>uncheck({...x,visualReview:{...x.visualReview,lessonDecision:decision,
        omitFromBatch:action==='omit',...(action==='reuse'?{reuseReason:reason}:{})}}));
    } catch(e) {notice(e.message);}
  }
  async function saveLesson(items=pages) {
    setPay(null);
    const ok=await onSave(false,{lessonNumbers:[active],items});
    if(ok) setDirty(prev=>{const next=new Set(prev);next.delete(active);return next;});
  }
  function approveLesson() {
    if(invalid.length || changed.length){focus(invalid[0] || changed[0]);return;}
    const eligible=new Set(activePages.filter(p=>row(p)?.bulkEligible && !isOmitted(p)).map(keyOf));
    const next=pages.map(p=>{
      if (!eligible.has(keyOf(p))) return p;
      const use=p.visualReview?.teachingUse?.trim() || row(p)?.teachingPurpose?.trim();
      return use?confirm(p,use):p;
    });
    markDirty(active);
    setState(prev=>({...prev,items:next,notice:`保存第${active}节配图方案…`}));
    void saveLesson(next);
  }
  const visible=displayed.filter(p=>readOnly || (filter==='queue' && pendingKeys.has(keyOf(p))) || (filter==='all' ||
    (filter==='exceptions' && !isOmitted(p) && exceptions(p)) || (filter==='skip' && isOmitted(p)) ||
    (filter==='pending' && !isOmitted(p) && !savedPage(p))));
  const current=visible.find(p=>keyOf(p)===selectedPage) || visible[0];
  const savedReady = nums.filter(n=>lessons.has(n) && !upstreamPending(n) && !dirty.has(n) && ready(lessons.get(n)));
  const pickedReady=savedReady.filter(n=>basket.has(n));
  const lessonInfo=n=>state.lessonsInfo?.find(l=>Number(l.lessonNumber)===n);
  const draftingPages=pages.filter(p=>!upstreamPending(lessonOf(p)) && !held(p) && !p.visualReview?.confirmed && !p.visualReview?.teacherEdited && !isOmitted(p) && needsVisualDraft(p));
  const drafts=new Set(draftingPages.map(lessonOf));
  async function checkChanges() {
    if (!changed.length || !onMachineReview) return;
    const checked=await onMachineReview({lessonNumber:active,items:changed});
    if(!Array.isArray(checked)) return;
    setComparisons(prev=>({...prev,...Object.fromEntries(checked.map(c=>[JSON.stringify([active,String(c.pageId)]),c]))}));
    const stored=new Map(references.map(p=>[keyOf(p),p]));
    const written=new Set(checked.filter(c=>!c.issue && c.suggestion).map(c=>String(c.pageId)));
    const remaining=activePages.some(p=>{
      if(written.has(String(p.id)))return false;
      const previous=stored.get(keyOf(p));
      return !previous || !sameFields(draftOf(previous),draftOf(p)) ||
        JSON.stringify(p.visualReview?.lessonDecision||null)!==JSON.stringify(previous.visualReview?.lessonDecision||null);
    });
    if(!remaining) setDirty(prev=>{const next=new Set(prev);next.delete(active);return next;});
  }
  async function repairPages(items=pendingPages) {
    if (busy || actionLock.current || !onMachineReview || !items.length) return;
    actionLock.current=true;
    setOverview(false);setFilter('queue');setSelectedPage(keyOf(items[0]));
    setQueues(prev=>({...prev,[active]:[...new Set([...(prev[active]||[]),...items.map(keyOf)])]}));
    try {
      const checked=await onMachineReview({lessonNumber:active,items:items.filter(p=>!held(p)),repairExceptions:true});
      if(Array.isArray(checked)) setComparisons(prev=>({...prev,...Object.fromEntries(checked.map(c=>[JSON.stringify([active,String(c.pageId)]),c]))}));
    } finally {actionLock.current=false;}
  }
  async function reviewNext(p,omit=false) {
    if(busy || actionLock.current || held(p))return;
    const detail=row(p),k=keyOf(p);
    if(!omit && !currentCheck(p)){notice('老师修改后，请先点“AI 复核本页修改”，再接受。');return;}
    // Specialised safety and deliberate reuse still require a concrete teacher explanation.
    const needsExplanation=detail?.issues?.some(i=>['professional-review','foreign-lesson-source','scene-repeat'].includes(i.code));
    const reason=omit?'老师选择本次不生成本页配图，保留已有图片。':reasons[k]?.trim() || (!needsExplanation?`老师接受当前画面与教学用途的对应：${p.visualReview?.teachingUse||''}`.slice(0,500):'');
    try {
      const decision=planRules.makePlanDecision(detail,omit?'omit':detail.allowedActions.includes('reuse')?'reuse':'accept',reason);
      const next=pages.map(x=>keyOf(x)===k?uncheck({...x,visualReview:{...x.visualReview,lessonDecision:decision,omitFromBatch:omit,
        ...(decision.action==='reuse'?{reuseReason:reason}:{})}}):x);
      actionLock.current=true;
      const ok=await onSave(false,{lessonNumbers:[active],items:next});
      if(!ok)return;
      setDirty(prev=>{const s=new Set(prev);s.delete(active);return s;});
      const remaining=pendingPages.filter(x=>keyOf(x)!==k);
      setQueues(prev=>({...prev,[active]:remaining.map(keyOf)}));
      setSelectedPage(remaining.length?keyOf(remaining[0]):null);setFilter(remaining.length?'queue':'all');
      setOverview(!remaining.length);
    } catch(e) {notice(e.message);open(p);}
    finally {actionLock.current=false;}
  }
  async function confirmAndGenerate() {
    if(busy || actionLock.current || samplePending || blockedUpstream || invalid.length || changed.length || pendingPages.length)return;
    const next=pages.map(p=>lessonOf(p)===active && !isOmitted(p) && review.routePage(p)!=='none'?confirm(p,p.visualReview?.teachingUse?.trim()||row(p)?.teachingPurpose):p);
    actionLock.current=true;
    try {await onSave(true,{lessonNumbers:[active],items:next,confirmAndGenerate:true});}
    finally {actionLock.current=false;}
  }
  async function createSample(p, report) {
    if (busy || actionLock.current || lessonOf(p)!==single) throw Error('当前课次正在处理，请稍后再试。');
    actionLock.current=true;
    setState(s=>s && {...s,_saving:true});
    const updatePage=page=>setState(s=>{
      if(!s || Number(s.opts?.lessonNumber)!==single) return s;
      const merge=list=>list.map(old=>keyOf(old)===keyOf(page)?{...old,...page}:old);
      return {...s,error:'',items:merge(s.items).filter(x=>!(x.imagePath||x.imageUrl)),referencePages:merge(s.referencePages)};
    });
    const readPage=async()=>{
      const result=await api.pptStoryboardPromptsV2({notebookId,courseGallery:true});
      if(!result?.success) throw Error(result?.error||'本页版本暂时无法读取。');
      const lesson=result.data.lessons.find(l=>Number(l.lessonNumber)===single);
      const page=lesson?.pages.find(row=>String(row.id)===String(p.id));
      if(!page)throw Error('本页已经移出本节课件，请核对新的页清单。');
      return page;
    };
    const hasImage=page=>Boolean(page.imagePath||page.imageUrl||page.cutoutImagePath);
    const orderKey=JSON.stringify(['yuke-sample-order',notebookId,single,p.id]);
    const mark=value=>{try{if(value)sessionStorage.setItem(orderKey,value);else sessionStorage.removeItem(orderKey);}catch{}};
    const unresolved=page=>{
      const status=page.visualReview?.generationOrder?.status;
      if (['rejected','reconciled'].includes(status)) {mark(null);return false;}
      if (['pending','unknown'].includes(status)) return true;
      try{return Boolean(sessionStorage.getItem(orderKey));}catch{return false;}
    };
    let submitted=false;
    try {
      const args={notebookId,lessonNumber:single,pageId:p.id};
      const fresh=await readPage();
      if(hasImage(fresh)){updatePage(fresh);mark(null);return fresh;}
      if(unresolved(fresh))throw Error('上一笔样页订单仍待核实。请刷新审样记录查看成图，或在本页订单记录中核对。');
      function visibleFields(page) {
        return {...draftOf(page),标题:page.title,教学内容:review.snapshot({...page,imagePrompt:'',visualReview:{}}),
          配图方式:review.routePage(page),素材依据:JSON.stringify([page.visualReview?.sources,page.visualReview?.teachingPlan?.sourceFingerprint,page.visualReview?.worldFingerprint]),
          人工决定:JSON.stringify(page.visualReview?.lessonDecision)};
      }
      function ensureSame(expected,actual) {
        if(actual.revision===expected.revision)return;
        const previous=visibleFields(expected),latest=visibleFields(actual);
        const changed=Object.keys(latest).filter(k=>previous[k]!==latest[k]);
        if(changed.length){updatePage(actual);throw Error('本页已刷新，请核对后再生成。'+changed.map(k=>(fieldNames[k]||k)+'：原为「'+(previous[k]||'空')+'」，现为「'+(latest[k]||'空')+'」').join('；'));}
      }
      ensureSame(p,fresh);
      report('正在保存教师核对的本页方案');
      const saved=await api.pptStoryboardPromptsV2({...args,courseGalleryAction:'save',revision:fresh.revision,
        imagePrompt:p.imagePrompt||'',teachingUse:p.visualReview?.teachingUse||'',reviewed:true});
      const target=saved?.data?.page;
      if(!saved?.success || !target) throw Error(saved?.error||'未能确认本页方案。');
      updatePage(target);
      if(review.routePage(target)!==review.routePage(p) || !review.isReviewed(target)) throw Error('本页方案已变化，请核对后再生成。');
      const checked=await readPage();
      if(hasImage(checked)){updatePage(checked);mark(null);return checked;}
      ensureSame(target,checked);
      if(unresolved(checked) || !review.isReviewed(checked)) throw Error('本页订单或核对状态已变化，请刷新审样记录。');
      report('已提交本页生成请求，正在等待成图');
      mark('submitted');submitted=true;
      const result=await api.pptStoryboardPromptsV2({...args,courseGalleryAction:'generate',revision:checked.revision,acceptCharge:review.routePage(checked)==='ai'});
      if (!result?.success || !result.data?.page || !hasImage(result.data.page)) throw Error(result?.error || '尚未收到可预览的本页图片。');
      mark(null);updatePage(result.data.page);return result.data.page;
    } catch(e) {
      if(submitted){
        report('正在核对服务器上的本页结果');
        const latest=await readPage().catch(()=>null);
        if(latest){updatePage(latest);if(hasImage(latest)){mark(null);return latest;}unresolved(latest);}
      }
      if(/已变[化更]|重新打开预检|请刷新总览/.test(e.message) && !e.message.startsWith('本页已刷新')){
        const latest=await readPage().catch(()=>null);
        if(latest){updatePage(latest);if(!['pending','unknown'].includes(latest.visualReview?.generationOrder?.status))mark(null);}
      }
      throw e;
    } finally {actionLock.current=false;setState(s=>s && {...s,_saving:false});}
  }
  function adopt(p,proposal,newRoute) {
    update(p,x=>{
      const route=review.routePage(x)==='diagram'?'diagram':proposal.imagePrompt?.trim()?'ai':'pending';
      const candidate=uncheck({...x,imagePrompt:proposal.imagePrompt,visualReview:{...x.visualReview,teacherEdited:true,route,
        lessonDecision:null,omitFromBatch:false,teachingUnderstanding:proposal.teachingUnderstanding,teachingUse:proposal.teachingUse}});
      return review.applyReviewedAiRoute(candidate,newRoute==='ai' && sameFields(proposal,x.visualReview?.machineReview?.suggestion));
    });
  }
  function fillLessonDrafts() {
    markDirty(active);
    setState(prev=>{
      const source=prev.items.filter(p=>lessonOf(p)===active && !isOmitted(p));
      const filled=new Map(fillMissingTeachingUses(source).map(p=>[keyOf(p),p]));
      return {...prev,items:prev.items.map(p=>filled.get(keyOf(p)) || p),notice:'已整理本节用途草稿，仍需老师审阅。'};
    });
  }
  function prepareGenerate(selected) {
    const output=selected.flatMap(n=>included(lessons.get(n)||empty));
    const skipped=selected.flatMap(n=>lessons.get(n)||empty).filter(p=>isOmitted(p)||review.routePage(p)==='none').length;
    setPay({selected,skipped,...review.counts(output)});
  }
  function reorder(pendingOnly=false) {markDirty(active);onReorder({lessonNumber:active,pendingOnly});}
  function close() {
    if(state._saving || (dirty.size && !window.confirm('尚有本次核对未保存，退出并放弃这些修改？')))return;
    if(state._regen)onPause?.();
    onClose();
  }
  const dialogKeys=e=>{
    if (e.key==='Escape') {e.stopPropagation();close();return;}
    if (e.key!=='Tab') return;
    const visible=[...dlg.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary')].filter(el=>el.getClientRects().length);
    if (!visible.length) {e.preventDefault();return;}
    const first=visible[0],last=visible[visible.length-1];
    if (e.shiftKey && (document.activeElement===first||document.activeElement===dlg.current)){e.preventDefault();last.focus();}
    else if (!e.shiftKey && document.activeElement===last){e.preventDefault();first.focus();}
  };

  return createPortal(<div className={'v2-modal-mask ipr-mask'+(single?' ipr-fullscreen':'')}><section ref={dlg} tabIndex={-1} role="dialog" aria-modal="true" aria-label="配图提示词预检" className="ipr-dialog" onKeyDown={dialogKeys}>
    <header className="ipr-head"><div><h2>{single?`第${single}节配图审阅`:'整课配图'}</h2>{!single && <p>打开课次准备草稿，确认后选择要生成的课次。</p>}</div><div>
      {single>0 && run && <button className="v2-btn" onClick={()=>setReviewAgain(v=>!v)}>{resultsOnly?'查看逐页方案':'查看生成结果'}</button>}{' '}
      <button className="v2-btn" onClick={close} disabled={state._saving}>关闭</button></div></header>
    <div className={single?'ipr-workspace ipr-single':'ipr-workspace'}>
    {!single && <nav aria-label="选择审阅课次" className="ipr-lessons"><h3>{nums.length} 节课的配图方案</h3>{nums.map(n=><button type="button" disabled={busy} key={n} aria-current={active===n?'page':undefined} onClick={()=>select(n)}>
      <span>第{n}节 {lessonInfo(n)?.topic}</span><small>{upstreamPending(n)?'上游待复核':!lessons.has(n)?'只读对照':savedReady.includes(n)?'已确认':(lessons.get(n)||empty).some(p=>exceptions(p))?'待处理':'待审阅'} · {(refs.get(n)||lessons.get(n)||empty).length}页</small></button>)}
      <button className="v2-btn" disabled={busy || !drafts.size} onClick={()=>onReorder?.({missingOnly:true})}>准备所有就绪课次草稿（{drafts.size}节）</button>
      {drafts.size>0 && <small>最多规划 {draftingPages.length} 页，调用文字模型。</small>}
    </nav>}
    <section className={'ipr-lesson-detail'+(resultsOnly?' ipr-results-only':'')}>
    {single>0 && <LessonImageResults api={api} notebookId={notebookId} lessonNumber={single} run={run}
      referencePages={references} toLocalImgSrc={toLocalImgSrc} onResume={onResume} localProgress={state._saving?localProgress:null}
      onStarted={submittedRun=>setState(s=>s && {...s,submittedRun})}/>}
    {!resultsOnly && single>0 && api?.saveVisualWorldV2 && <VisualSampleReviewPanel api={api} notebookId={notebookId} lessonNumber={single}
      template={template} toLocalImgSrc={toLocalImgSrc} onGateChange={setSamplePending} onCreateSample={createSample} historyPages={activePages}
      samplePages={included(activePages).filter(p=>!blockedUpstream && !pendingKeys.has(keyOf(p)) && !held(p))} />}
    {!resultsOnly && <><div className="ipr-tools">
      <strong>{active?`第${active}节 · ${lessonInfo(active)?.topic || (readOnly?'已有课件对照':'配图计划')}`:nums.length?'选择要审阅的课次':'正在读取课次与页面清单'}</strong>
      {blockedUpstream && <p className="ipr-issue" data-testid="visual-upstream-reason">第{active}节可以保存草稿，暂不能确认或生成。{readiness.get(active)?.message || '请先核对本节教学设计及课件。'} {readiness.get(active)?.nextStage && `请回到本节「${readiness.get(active).nextStage==='design'?'教学设计':'课件'}」复核。`}</p>}
      {blockedUpstream && !readOnly && <div className="ipr-actions"><button className="v2-btn" disabled={busy || readiness.get(active)?.issues?.some(i=>i.code==='missing')} onClick={()=>onReorder?.({lessonNumber:active,missingOnly:true,draftOnly:true})}>基于当前资料起草（待复核）</button></div>}
      {!readOnly && <><span data-testid="visual-counts">AI 配图 {tally.ai} 页 · 代码图 {tally.diagram} 页 · 待修订 {tally.pending} 页 · 待核对 {waiting} 页</span>
        <div className="ipr-actions"><label>筛选 <select value={filter} onChange={e=>{setOverview(false);setFilter(e.target.value);}}><option value="all">本节全部页</option><option value="queue">逐页审阅队列</option><option value="exceptions">仅看例外</option><option value="pending">仅看待核对</option><option value="skip">仅看跳过</option></select></label>
          {pendingPages.length>0 && <button className="v2-btn v2-btn-primary" disabled={busy||!onMachineReview||pendingPages.every(held)} onClick={()=>repairPages()}>AI 修订本节待审页（{pendingPages.length} 页）</button>}
          <button className="v2-btn" disabled={busy} onClick={()=>setOverview(v=>!v)}>{overview?'返回逐页审阅':'查看本节汇总'}</button>
          <details><summary>更多调整</summary><div className="ipr-actions">
          {invalid.length>0 && <button className="v2-btn" onClick={()=>{setOverview(false);setFilter('exceptions');}}>处理本节例外（{invalid.length} 页）</button>}
          <button className="v2-btn" disabled={busy || blockedUpstream} onClick={()=>reorder()}>AI 重排本节意象（仅提示词）</button>
          {tally.pending>0 && <button className="v2-btn" disabled={busy || blockedUpstream} onClick={()=>reorder(true)}>只重排待修订 {tally.pending} 页</button>}
          <button className="v2-btn" disabled={busy||!included(activePages).some(p=>!p.visualReview?.teachingUse)} onClick={fillLessonDrafts}>整理本节用途草稿</button>
          </div></details>
        </div></>}
      {state.error && <div role="alert"><span>{state.error}</span> <button className="v2-btn" disabled={busy} onClick={()=>setState(s=>({...s,error:'',notice:'已保留当前草案，失败的页仍待处理。'}))}>保留当前方案，继续核对</button></div>}
      {state._regen && <div className="ipr-actions" role="status"><span>{state._pauseRequested?'已请求暂停，等待本节返回。':'正在准备教学用途和画面。关闭窗口后仅已提交的课次继续。'}</span>
        {onPause && <button className="v2-btn" disabled={state._pauseRequested} onClick={onPause}>完成本节后暂停</button>}</div>}
      {state.notice && <p role="status">{state.notice}</p>}
    </div>
    {active && !overview && visible.length>0 && <nav className="ipr-page-nav" aria-label="选择审阅页面">{visible.map(p=><button key={keyOf(p)} className="v2-btn" aria-current={p===current?'page':undefined} onClick={()=>setSelectedPage(keyOf(p))}>P{p.pageNumber} {p.title}</button>)}</nav>}
    <main className="ipr-pages">{overview && <section aria-label="本节配图汇总"><h3>本节配图汇总</h3><p>普通页在这里统一审阅，点击页面可修改。跳过页不生成，原有图片保留。</p>{activePages.map(p=><article className="ipr-card" key={keyOf(p)}><button className="v2-btn" onClick={()=>{setOverview(false);setFilter('all');setSelectedPage(keyOf(p));}}>P{p.pageNumber} {p.title} · {isOmitted(p)?'本次不生成':pendingKeys.has(keyOf(p))?'待审阅':routeLabel[review.routePage(p)]}</button><p><b>本页正文：</b>{review.pageContent(p)}</p><p><b>表现方式：</b>{review.imageStatus(p)} · {p.visualReview?.teachingPlan?.reason || "选择理由待核对"}</p><p><b>教学用途：</b>{p.visualReview?.teachingUse||'待补充'}</p>{single?<details><summary>查看画面描述</summary><p>{isOmitted(p)?'本次不生成，已有图片保留':p.imagePrompt||(review.routePage(p)==='diagram'?'按本页结构数据绘制':review.routePage(p)==='none'?'保留文字排版':'画面待补充')}</p></details>:<p><b>画面：</b>{isOmitted(p)?'本次不生成，已有图片保留':p.imagePrompt||(review.routePage(p)==='diagram'?'按本页结构数据绘制':review.routePage(p)==='none'?'保留文字排版':'画面待补充')}</p>}</article>)}</section>}{active && !overview && !visible.length && <p>当前筛选下没有页面。</p>}{(!overview && current?[current]:[]).map(p=>{
      const k=keyOf(p),r=p.visualReview || {},detail=row(p),route=review.routePage(p),omitted=isOmitted(p);
      const extended=opened.has(k), machine=comparisons[k] || r.machineReview;
      return <article data-testid={`visual-page-${p.pageNumber}`} key={k} ref={e=>{if(e)cards.current.set(k,e);else cards.current.delete(k);}} className={`ipr-card ${omitted?'ipr-muted':''}`}>
        <div className="ipr-card-head"><strong>P{p.pageNumber} · {p.title}</strong><span>{routeLabel[route]} · {readOnly?'只读':omitted?'已跳过':detail?.blocked?'例外待处理':savedPage(p)?'已核对':'待核对'}</span></div>
        <p><b>表现方式</b> {review.imageStatus(p)} · {r.teachingPlan?.reason || "选择理由待核对"}</p><p><b>教学内容</b> {review.pageContent(p)||'待补充'}</p>
        {single>0 && <p><b>这页配图帮助学生</b> {r.teachingUse||'教学用途待补充'}</p>}
        <Fields className="ipr-field-group" key={k+'-fields'}>
        {single>0 && <summary>查看与修改画面描述、理解和依据</summary>}
        <div className="ipr-fields">
          <div><label>机器对教学内容的理解<textarea aria-label={`P${p.pageNumber}教学理解`} maxLength={1800} disabled={busy||readOnly||omitted} value={r.teachingUnderstanding||''} placeholder="待起草，可直接填写学生需要理解的内容" onChange={e=>changeText(p,{visualReview:{teachingUnderstanding:e.target.value}})}/></label>
          <label>这张图的教学用途<textarea aria-label={`P${p.pageNumber}教学用途`} maxLength={1800} disabled={busy||readOnly||omitted} value={r.teachingUse||''} placeholder="说明画面如何帮助学生理解或完成任务" onChange={e=>changeText(p,{visualReview:{teachingUse:e.target.value}})}/></label></div>
          <div>{route==='diagram'?<p><b>代码图</b> 按本页结构数据绘制。</p>:<label>画面提示词<textarea aria-label={`P${p.pageNumber}画面描述`} maxLength={6000} disabled={busy||readOnly||omitted} value={p.imagePrompt||''} placeholder="待起草" onChange={e=>changeText(p,{imagePrompt:e.target.value,visualReview:{route:e.target.value.trim()?'ai':'pending'}})}/></label>}
          <Sources page={p} plan={detail}/>
          {r.teachingPlan?.style && <p><b>采用的配图风格</b> {r.teachingPlan.style.sourceName} {r.teachingPlan.style.directive}</p>}</div>
        </div></Fields>
        {machine && <section className="ipr-machine"><h4>本页机器修订（待老师审阅）</h4>
          {machine.issue && <p className="ipr-issue">{machine.issue}</p>}
          <p>{machine.reviewNote}</p>
          {!machine.issue && (machine.before || machine.original) && machine.suggestion && <>
            <details><summary>查看修订前后对照</summary>
            {Object.entries(fieldNames).map(([field,label])=><div className="ipr-compare-row" key={field}><b>{label}</b><div><small>老师原稿</small><p>{(machine.before || machine.original)[field] || '空'}</p></div><div><small>机器建议</small><p>{machine.suggestion[field] || '空'}</p></div></div>)}
            {machine.suggestionRoute && <p>建议采用{routeLabel[machine.suggestionRoute]}。{machine.routeReason}</p>}
            <div className="ipr-actions"><button disabled={busy || readOnly || omitted} onClick={()=>adopt(p,machine.before || machine.original)}>保留老师原稿</button><button disabled={busy || readOnly || omitted} onClick={()=>adopt(p,machine.suggestion,machine.suggestionRoute)}>采用本页建议</button></div>
            </details>
          </>}
        </section>}
        {p._planIssue && <p className="ipr-issue"><b>本页规划提醒</b> {typeof p._planIssue==='string'?p._planIssue:p._planIssue.message || '请重新规划本节或手动补充。'}</p>}
        {detail?.matches?.length>0 && <p>相近页：{detail.matches.map(m=>`第${m.lessonNumber}节 P${m.pageNumber}`).join('、')}</p>}
        {detail?.stale && <p className="ipr-issue">之前的处理决定已失效，请按当前素材重新核对。</p>}
        {held(p) && <p className="ipr-issue">本页有生成中的订单或订单状态待核对，请到整课配图总览查看本页。</p>}
        {!omitted && detail?.issues?.map((m,i)=><p className="ipr-issue" key={i}>{m.message}</p>)}
        {!readOnly && !omitted && <section className="ipr-next" aria-label="审阅当前页">
          {detail?.issues?.some(i=>['professional-review','foreign-lesson-source','scene-repeat'].includes(i.code)) && <label>专业核实或复用说明<input aria-label={`P${p.pageNumber}专项说明`} disabled={busy} value={reasons[k]||''} onChange={e=>setReasons({...reasons,[k]:e.target.value})} placeholder="仅专业风险、跨课来源或有意复用需要补充具体依据"/></label>}
          <p>接受表示您采纳上方教学用途与画面的对应关系；实际图片生成后仍需检查。</p>
          <div className="ipr-actions"><button className="v2-btn" disabled={busy||held(p)||!onMachineReview} onClick={()=>repairPages([p])}>AI 复核本页修改</button>
          <button className="v2-btn v2-btn-primary" disabled={busy||held(p)||!currentCheck(p)||!detail?.allowedActions?.some(a=>a==='accept'||a==='reuse')} onClick={()=>reviewNext(p)}>接受并下一页</button>
          <button className="v2-btn" disabled={busy||held(p)} onClick={()=>reviewNext(p,true)}>本页不生成，下一页</button></div>
        </section>}
        {!readOnly && <div className="ipr-actions"><button className="v2-btn" disabled={busy} aria-expanded={extended} onClick={()=>setOpened(prev=>{const n=new Set(prev); if(n.has(k))n.delete(k);else n.add(k);return n;})}>{extended?'收起编辑':'编辑 / 处理本页'}</button>
          {omitted && <button className="v2-btn" disabled={busy} onClick={()=>update(p,x=>uncheck({...x,visualReview:{...x.visualReview,lessonDecision:null,omitFromBatch:false}}))}>恢复至待核对</button>}</div>}
        {!readOnly && extended && <div className="ipr-edit">
          {!omitted && (r.issues || []).map((text,i)=><p className="ipr-issue" key={i}>{text}</p>)}
          {!omitted && <><label>处理说明<input aria-label={`P${p.pageNumber}处理说明`} disabled={busy} value={reasons[k]??''} placeholder="记录核实依据、复用理由或跳过原因" onChange={e=>setReasons({...reasons,[k]:e.target.value})}/></label>
            <div className="ipr-actions">{(detail?.allowedActions || []).filter(a=>['reuse','accept','omit'].includes(a)).map(a=><button key={a} className="v2-btn" disabled={busy} onClick={()=>decide(p,a)}>{{reuse:'记录有意复用',accept:'记录核实依据',omit:'跳过本页'}[a]}</button>)}</div></>}
          {detail?.decision?.reason && <p>已记录：{detail.decision.reason}</p>}
        </div>}
      </article>;
    })}</main></>}
    </section></div>
    {!resultsOnly && <footer className="ipr-foot">{!readOnly && <><p role="status" data-testid="visual-generation-readiness">{busy?'正在处理本次操作…':blockedUpstream?'请先复核本节上游资料，其他课次可独立审阅。':dirty.has(active)?'本节有未保存的核对结果。':ready(activePages)?'本节画面方案已核对。生成后仍需审阅实际图片。':single&&samplePending?'请先在本页预览并采用本学段的一张样页，再开始本节配图。':overview&&!invalid.length&&!changed.length&&!pendingPages.length&&included(activePages).length?'逐页审阅已完成，请核对本节汇总后确认生成。':included(activePages).length?`本节还有${waiting}页待核对，可处理例外或跳过。`:'本节没有需要生成的页面。'}</p>
      <div className="ipr-actions"><button className="v2-btn" disabled={busy} onClick={()=>saveLesson()}>只保存本节修改</button>
        {single && !summaryReady ? (pendingPages.length>0 && !blockedUpstream && !state.error &&
          <button className="v2-btn v2-btn-primary" disabled={busy} onClick={()=>{setOverview(false);focus(pendingPages[0]);}}>核对待处理页（{pendingPages.length}）</button>) :
         single && !overview ? <button className="v2-btn v2-btn-primary" disabled={busy} onClick={()=>setOverview(true)}>核对本节生成清单</button> :
         <button className="v2-btn v2-btn-primary" disabled={busy||samplePending||blockedUpstream||!!state.error||!included(activePages).length||!!invalid.length||!!changed.length||!!pendingPages.length||!overview} onClick={confirmAndGenerate}>确认本节并生成 {tally.ai} 张 AI 配图{tally.diagram?`、${tally.diagram} 张代码图`:''}</button>}
        <details><summary>分步保存与生成</summary><div className="ipr-actions">
        <button className="v2-btn" disabled={busy || !changed.length || !onMachineReview} onClick={checkChanges}>① 同意修改，更新提示词（{changed.length}页）</button>
        <button className="v2-btn" disabled={busy || blockedUpstream || !!state.error || !activePages.length || invalid.length>0 || changed.length>0} onClick={approveLesson} title={blockedUpstream?readiness.get(active)?.message:invalid.length?`请先处理${invalid.length}页例外`:`确认整节 ${included(activePages).length} 页的方案，已跳过的页面不会生成`}>② 确认本节配图方案</button>
        <button className="v2-btn" disabled={busy || (single && samplePending) || !savedReady.includes(active)} onClick={()=>prepareGenerate([active])}>生成本节已核对页</button>
        </div></details>
      </div></>}
      {!readOnly && <p>本次生成 {tally.ai} 张 AI 配图（按当前模型实际用量计费），{tally.diagram} 张代码图；跳过 {activePages.filter(isOmitted).length} 页。请先查看本节汇总，再确认生成。</p>}
      {!single && <div className="ipr-basket"><strong>选入本批的课次</strong>
        {savedReady.length?savedReady.map(n=><label key={n}><input type="checkbox" aria-label={`加入第${n}节`} checked={basket.has(n)} onChange={e=>{const checked=e.target.checked;setPay(null);setBasket(prev=>{const set=new Set(prev);if(checked)set.add(n);else set.delete(n);return set;});}}/> 第{n}节</label>):<small>可选择已有确认并仍缺图的课次。</small>}
        <button className="v2-btn" disabled={busy || !pickedReady.length} onClick={()=>prepareGenerate(pickedReady)}>核对本批（{pickedReady.length} 节）</button>
      </div>}
      {pay && <div className="ipr-charge" role="group" aria-label="确认生成"><span>第{pay.selected.join('、')}节：预计新生成 {pay.ai} 张 AI 配图{pay.ai?'，按学校模型配置计费':''}；{pay.diagram} 张代码图，跳过 {pay.skipped} 页。</span>
        <button className="v2-btn" disabled={busy} onClick={()=>setPay(null)}>返回核对</button>
        <button className="v2-btn v2-btn-primary" disabled={busy||(single && samplePending)||pay.selected.some(n=>!savedReady.includes(n))} onClick={()=>{const selected=pay.selected;setPay(null);void onSave(true,{lessonNumbers:selected});}}>{pay.ai?'确认计费并生成':'确认渲染代码图'}</button>
      </div>}
    </footer>}
  </section></div>,document.body);
}
