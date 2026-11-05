import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import review from '../../../../shared/ppt-visual-review';
import planRules from '../../../../shared/lesson-visual-plan';
import batchContext from '../../../../shared/batch-lesson-context';
import {fillMissingTeachingUses} from './image-review-draft';
import './image-prompt-review.css';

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

function Sources({page, plan}) {
  const r=page.visualReview || {}, diagram=review.routePage(page)==='diagram';
  const records=plan?.sources || r.sources || empty;
  return <details className="ipr-sources"><summary>{diagram?'结构数据与来源':'查看取材依据'}（{records.length} 条）</summary>
    {diagram && <pre>{JSON.stringify(page.diagram,null,2)}</pre>}
    {records.length ? records.map((s,i)=><div className="ipr-source" key={i}>
      <strong>{s.term || s.sourceName || '课程材料'}</strong> · {s.sourceName || '来源待补'} {s.sourceId && `[${s.sourceId}]`} {s.locator}
      <p>{s.evidence || '缺少原文摘录'}</p>
      <small>{s.grounding==='direct'?'素材直接记载':s.grounding==='association'?'教学联想':'待核对'} · {s.lessonNumbers?.length?'适用第'+s.lessonNumbers.join('、')+'节':'未限定课次'} · {s.purpose || '来源用途待核对'}</small>
    </div>) : <p>暂无取材记录；请核实来源或说明教学假设。</p>}
  </details>;
}

export default function ImagePromptReview({state,setState,onReorder,onSave,onClose,onPause}) {
  const pages=state.items || empty, references=state.referencePages || empty;
  const lessons=useMemo(()=>group(pages),[pages]), refs=useMemo(()=>group(references),[references]);
  const readiness = new Map((state.lessonsInfo || empty).map(l=>[Number(l.lessonNumber),l.planningReadiness]));
  const upstreamPending=n=>readiness.get(n)?.ready===false;
  const nums=[...new Set([...lessons.keys(),...refs.keys(),...readiness.keys()])].filter(n=>n>0).sort((a,b)=>a-b);
  const [picked,setPicked]=useState(null), [filter,setFilter]=useState('all'), [pay,setPay]=useState(null);
  const [dirty,setDirty]=useState(new Set()), [opened,setOpened]=useState(new Set());
  const [reasons,setReasons]=useState({}), lastFocus=useRef(null), cards=useRef(new Map()), dlg=useRef(null);
  const busy=Boolean(state._regen || state._saving), active=nums.includes(picked)?picked:(Number(state.opts?.lessonNumber)||[...lessons.keys()][0]||nums[0]);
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
  const invalid=activePages.filter(p=>!row(p) || row(p).stale || row(p).blocked ||
    (!isOmitted(p) && held(p)));
  const markDirty=n=>{setDirty(prev=>new Set([...prev,n]));setPay(null);};
  const select=n=>{setPicked(n);setFilter('all');setPay(null);};
  const update=(p,make)=>{
    markDirty(lessonOf(p));
    setState(prev=>prev?{...prev,notice:'',items:prev.items.map(x=>keyOf(x)===keyOf(p)?make(x):x)}:prev);
  };
  const notice=msg=>setState(prev=>prev?{...prev,notice:msg}:prev);
  const open=p=>setOpened(prev=>new Set([...prev,keyOf(p)]));
  const focus=p=>{
    setFilter('all');open(p);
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
    if(invalid.length){setFilter('exceptions');focus(invalid[0]);return;}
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
  const visible=displayed.filter(p=>readOnly || (filter==='all' ||
    (filter==='exceptions' && !isOmitted(p) && exceptions(p)) || (filter==='skip' && isOmitted(p)) ||
    (filter==='pending' && !isOmitted(p) && !savedPage(p))));
  const savedReady = nums.filter(n=>lessons.has(n) && !upstreamPending(n) && !dirty.has(n) && ready(lessons.get(n)));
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

  return createPortal(<div className="v2-modal-mask ipr-mask"><section ref={dlg} tabIndex={-1} role="dialog" aria-modal="true" aria-label="配图提示词预检" className="ipr-dialog" onKeyDown={dialogKeys}>
    <header className="ipr-head"><div><h2>整课配图方案核对</h2><p>先逐节审阅配图计划。保存确认后，可选择课次单独生成。</p></div><button className="v2-btn" onClick={close} disabled={state._saving}>关闭</button></header>
    <nav aria-label="选择审阅课次" className="ipr-lessons">{nums.map(n=><button type="button" key={n} aria-current={active===n?'page':undefined} onClick={()=>select(n)}>第{n}节 <small>{upstreamPending(n)?'上游待复核':lessons.has(n)?`${lessons.get(n).length}页`:'只读对照'}</small></button>)}</nav>
    <div className="ipr-tools">
      <strong>{active?`第${active}节${readOnly?' · 已有课件对照':' · 配图计划'}`:'正在读取课次与页面清单'}</strong>
      {blockedUpstream && <p className="ipr-issue" data-testid="visual-upstream-reason">第{active}节暂不能规划或生成配图。{readiness.get(active)?.message || '请先核对本节教学设计及课件。'} {readiness.get(active)?.nextStage && `请回到本节「${readiness.get(active).nextStage==='design'?'教学设计':'课件'}」复核。`}</p>}
      {!readOnly && <><span data-testid="visual-counts">AI 配图 {tally.ai} 页 · 代码图 {tally.diagram} 页 · 待修订 {tally.pending} 页 · 待核对 {waiting} 页</span>
        <div className="ipr-actions"><label>筛选 <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">本节全部页</option><option value="exceptions">仅看例外</option><option value="pending">仅看待核对</option><option value="skip">仅看跳过</option></select></label>
          {invalid.length>0 && <button className="v2-btn" onClick={()=>setFilter('exceptions')}>处理本节例外（{invalid.length} 页）</button>}
          <button className="v2-btn" disabled={busy || blockedUpstream} onClick={()=>reorder()}>AI 重排本节意象（仅提示词）</button>
          {tally.pending>0 && <button className="v2-btn" disabled={busy || blockedUpstream} onClick={()=>reorder(true)}>只重排待修订 {tally.pending} 页</button>}
          <button className="v2-btn" disabled={busy||!included(activePages).some(p=>!p.visualReview?.teachingUse)} onClick={fillLessonDrafts}>整理本节用途草稿</button>
        </div></>}
      {state.error && <div role="alert"><span>{state.error}</span> <button className="v2-btn" disabled={busy} onClick={()=>setState(s=>({...s,error:'',notice:'已保留当前草案，失败的页仍待处理。'}))}>保留当前方案，继续核对</button></div>}
      {state._regen && <div className="ipr-actions" role="status"><span>{state._pauseRequested?'已请求暂停，等待本节返回。':'正在准备教学用途和画面。关闭窗口后仅已提交的课次继续。'}</span>
        {onPause && <button className="v2-btn" disabled={state._pauseRequested} onClick={onPause}>完成本节后暂停</button>}</div>}
      {state.notice && <p role="status">{state.notice}</p>}
    </div>
    <main className="ipr-pages">{!visible.length && <p>当前筛选下没有页面。</p>}{visible.map(p=>{
      const k=keyOf(p),r=p.visualReview || {},detail=row(p),route=review.routePage(p),omitted=isOmitted(p);
      const extended=opened.has(k);
      return <article data-testid={`visual-page-${p.pageNumber}`} key={k} ref={e=>{if(e)cards.current.set(k,e);else cards.current.delete(k);}} className={`ipr-card ${omitted?'ipr-muted':''}`}>
        <div className="ipr-card-head"><strong>P{p.pageNumber} · {p.title}</strong><span>{routeLabel[route]} · {readOnly?'只读':omitted?'已跳过':detail?.blocked?'例外待处理':savedPage(p)?'已核对':'待核对'}</span></div>
        <p><b>教学内容</b> {review.pageContent(p)||'待补充'}</p>
        <p><b>教学用途</b> {r.teachingUse || detail?.teachingPurpose || r.teachingPlan?.reason || '待说明本页如何帮助学生理解或完成任务'}</p>
        <Sources page={p} plan={detail}/>
        <p><b>画面</b> {p.imagePrompt|| (route==='diagram'?'按本页结构数据绘制':'待拟定')}</p>
        {p._planIssue && <p className="ipr-issue"><b>本页规划提醒</b> {typeof p._planIssue==='string'?p._planIssue:p._planIssue.message || '请重新规划本节或手动补充。'}</p>}
        {detail?.matches?.length>0 && <p>相近页：{detail.matches.map(m=>`第${m.lessonNumber}节 P${m.pageNumber}`).join('、')}</p>}
        {detail?.stale && <p className="ipr-issue">之前的处理决定已失效，请按当前素材重新核对。</p>}
        {held(p) && <p className="ipr-issue">本页有生成中的订单或订单状态待核对，请到整课配图总览查看本页。</p>}
        {!omitted && detail?.issues?.map((m,i)=><p className="ipr-issue" key={i}>{m.message}</p>)}
        {!readOnly && <div className="ipr-actions"><button className="v2-btn" disabled={busy} aria-expanded={extended} onClick={()=>setOpened(prev=>{const n=new Set(prev); if(n.has(k))n.delete(k);else n.add(k);return n;})}>{extended?'收起编辑':'编辑 / 处理本页'}</button>
          {omitted && <button className="v2-btn" disabled={busy} onClick={()=>update(p,x=>uncheck({...x,visualReview:{...x.visualReview,lessonDecision:null,omitFromBatch:false}}))}>恢复至待核对</button>}</div>}
        {!readOnly && extended && <div className="ipr-edit">
          <label>教学用途与依据<textarea aria-label={`P${p.pageNumber}教学用途`} disabled={busy||omitted} value={r.teachingUse||''} onChange={e=>changeText(p,{visualReview:{teachingUse:e.target.value}})}/></label>
          {route!=='diagram' && <label>画面描述<textarea aria-label={`P${p.pageNumber}画面描述`} disabled={busy||omitted} value={p.imagePrompt||''} onChange={e=>changeText(p,{imagePrompt:e.target.value,visualReview:{route:e.target.value.trim()?'ai':'pending'}})}/></label>}
          {!omitted && (r.issues || []).map((text,i)=><p className="ipr-issue" key={i}>{text}</p>)}
          {!omitted && <><label>处理说明<input aria-label={`P${p.pageNumber}处理说明`} disabled={busy} value={reasons[k]??''} placeholder="记录核实依据、复用理由或跳过原因" onChange={e=>setReasons({...reasons,[k]:e.target.value})}/></label>
            <div className="ipr-actions">{(detail?.allowedActions || []).filter(a=>['reuse','accept','omit'].includes(a)).map(a=><button key={a} className="v2-btn" disabled={busy} onClick={()=>decide(p,a)}>{{reuse:'记录有意复用',accept:'记录核实依据',omit:'跳过本页'}[a]}</button>)}</div></>}
          {detail?.decision?.reason && <p>已记录：{detail.decision.reason}</p>}
        </div>}
      </article>;
    })}</main>
    <footer className="ipr-foot">{!readOnly && <><p role="status" data-testid="visual-generation-readiness">{busy?'正在处理本次操作…':blockedUpstream?'请先复核本节上游资料，其他课次可独立审阅。':dirty.has(active)?'本节有未保存的核对结果。':ready(activePages)?'本节画面方案已核对。生成后仍需审阅实际图片。':included(activePages).length?`本节还有${waiting}页待核对，可处理例外或跳过。`:'本节没有需要生成的页面。'}</p>
      <div className="ipr-actions"><button className="v2-btn" disabled={busy} onClick={()=>saveLesson()}>只保存本节修改</button>
        <button className="v2-btn" disabled={busy || blockedUpstream || !!state.error || !activePages.length || invalid.length>0} onClick={approveLesson} title={blockedUpstream?readiness.get(active)?.message:invalid.length?`请先处理${invalid.length}页例外`:`确认整节 ${included(activePages).length} 页的方案，已跳过的页面不会生成`}>确认本节配图方案</button>
        <button className="v2-btn" disabled={busy || !savedReady.includes(active)} onClick={()=>prepareGenerate([active])}>生成本节已核对页</button>
        {nums.length>1 && <button className="v2-btn" disabled={busy || !savedReady.length} onClick={()=>prepareGenerate(savedReady)}>生成已核对课次（{savedReady.length} 节）</button>}
      </div></>}
      {pay && <div className="ipr-charge" role="group" aria-label="确认生成"><span>第{pay.selected.join('、')}节：预计新生成 {pay.ai} 张 AI 配图{pay.ai?'，按学校模型配置计费':''}；{pay.diagram} 张代码图，跳过 {pay.skipped} 页。</span>
        <button className="v2-btn" disabled={busy} onClick={()=>setPay(null)}>返回核对</button>
        <button className="v2-btn v2-btn-primary" disabled={busy||pay.selected.some(n=>!savedReady.includes(n))} onClick={()=>{const selected=pay.selected;setPay(null);void onSave(true,{lessonNumbers:selected});}}>{pay.ai?'确认计费并生成':'确认渲染代码图'}</button>
      </div>}
    </footer>
  </section></div>,document.body);
}
