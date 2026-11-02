import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import review from '../../../../shared/ppt-visual-review';
import { fillMissingTeachingUses } from './image-review-draft';

export default function ImagePromptReview({ state, setState, onReorder, onSave, onClose }) {
  const pages=state.items, tally=review.counts(pages), busy=state._regen || state._saving;
  const cards=useRef([]);
  const nextPending=()=>{
    const i=pages.findIndex(p=>review.routePage(p)!=='none' && (review.routePage(p)==='pending'||!review.isReviewed(p)));
    const card=cards.current[i];
    card?.scrollIntoView({block:'start',behavior:'smooth'});
    const p=pages[i];
    const field=card?.querySelector(review.routePage(p || {})==='pending' ? 'textarea' : !p?.visualReview?.teachingUse?.trim() ? 'textarea[aria-label$="教学用途"]' : 'input[type="checkbox"]');
    field?.focus({preventScroll:true});
  };
  const unconfirmed=pages.filter(p=>review.routePage(p)!=='none'&&!review.isReviewed(p));
  const missingUse=unconfirmed.filter(p=>!p.visualReview?.teachingUse?.trim()).length;
  const edit=(index,patch)=>setState(prev=>({...prev,items:prev.items.map((p,i)=>{
    if(i!==index)return p;
    const next={...p,...patch,visualReview:{...p.visualReview,...patch.visualReview,confirmed:false,reviewedSnapshot:'',semanticStatus:'pending_teacher'}};
    if (Object.hasOwn(patch,'imagePrompt')) {
      next.visualReview.sources=(p.visualReview?.sources || []).filter(s=>patch.imagePrompt.includes(s.term));
      next.visualReview.issues=['画面描述已手动修改，来源匹配需重新核对；新增对象请补充依据或说明教学假设。'];
    }
    return next;
  })}));
  return createPortal(<div className="v2-modal-mask" style={{display:'flex',alignItems:'center',justifyContent:'center',padding:20}}>
    <section role="dialog" aria-label="配图提示词预检" style={{width:'min(1000px,94vw)',maxHeight:'90vh',display:'flex',flexDirection:'column',background:'#fff',borderRadius:12,color:'#0f172a'}}>
      <header style={{padding:16,borderBottom:'1px solid #ddd'}}>
        <b>配图提示词预检 · {pages.length} 页</b>
        <div data-testid="visual-counts">AI 配图 {tally.ai} 页 · 代码图 {tally.diagram} 页 · 待修订 {tally.pending} 页 · 待核对 {tally.pendingReview} 页</div>
        <p>先核对“画什么、依据是什么、帮助学生理解什么”。代码图按结构数据绘制，不调用生图模型；AI 图片生成后仍需检查实际画面。</p>
        <button disabled={busy} className="v2-btn" onClick={()=>onReorder()}>{state._regen?'正在分组编排，每组最多4页…':'AI 重排意象（仅提示词）'}</button>
        {tally.pending>0 && <button disabled={busy} className="v2-btn" onClick={()=>onReorder({pendingOnly:true})}>只重排待修订 {tally.pending} 页</button>}
        <button disabled={busy || !missingUse} className="v2-btn" onClick={()=>setState(prev=>{const items=fillMissingTeachingUses(prev.items);const n=items.filter((p,i)=>p!==prev.items[i]).length;return {...prev,items,notice:`已整理${n}页用途草稿，只使用现有教学内容、AI画面方案与来源记录，未新增模型调用、未自动确认。请修改不合适之处，再逐页确认；无方案或无内容的页面仍须补齐。`};})}>批量补齐用途草稿（不确认）</button>
        <label style={{marginLeft:10}}><input type="checkbox" checked={!!state.onlyPending} onChange={e=>setState(prev=>({...prev,onlyPending:e.target.checked}))}/>只看待核对页</label>
        {state.error && <div role="alert" style={{color:'#b91c1c'}}><p>{state.error}</p><button disabled={busy} className="v2-btn" onClick={()=>setState(p=>({...p,error:'',notice:'已保留当前方案。请逐页核对后再生成；这不代表重排成功。'}))}>保留当前方案，继续核对</button></div>}
        {state.notice && <p role="status" style={{color:'#9a3412'}}>{state.notice}</p>}
      </header>
      <div style={{overflowY:'auto',padding:16,flex:1}}>
        {pages.map((p,i)=>{const r=p.visualReview || {},route=review.routePage(p);if(state.onlyPending && review.isReviewed(p)) return null;return <article ref={el=>{cards.current[i]=el;}} key={`${p._lessonNumber}:${p.id}`} data-testid={`visual-page-${p.pageNumber}`} style={{padding:14,marginBottom:14,border:'1px solid #cbd5e1',borderRadius:8}}>
          <b>第{p._lessonNumber}节 · P{p.pageNumber}「{p.title}」 · {route==='diagram'?'代码图':route==='pending'?'待修订':'AI 配图'}</b>
          <p><strong>本页教学内容：</strong>{review.pageContent(p) || '未提供，请先补充页面内容。'}</p>
          {r.concept && <p>AI 拟表达概念：{r.concept}（尚待老师判断）</p>}
          {route==='diagram' ? <details><summary>查看结构数据（文字、顺序与关系仍需核对）</summary><pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(p.diagram,null,2)}</pre></details> : <label>画面描述<textarea aria-label={`P${p.pageNumber}画面描述`} rows={3} disabled={busy} value={p.imagePrompt || ''} style={{width:'100%',boxSizing:'border-box'}} onChange={e=>edit(i,{imagePrompt:e.target.value,visualReview:{route:e.target.value.trim()?'ai':'pending'}})}/></label>}
          <div><strong>取材来源记录（不等于专业正确性认证）：</strong>
            {(r.sources || []).length ? r.sources.map((s,k)=><div key={k} style={{background:'#f1f5f9',padding:8,marginTop:6}}>
              <b>{s.term}</b> · {s.sourceName || '来源待补'}{s.sourceId?` [${s.sourceId}]`:''}
              <div>依据摘录：{s.evidence || '缺少原文'}</div>
              <div>取材方式：{s.grounding==='direct'?'素材直接记载':s.grounding==='association'?'教学联想，非现场实证':'待核对'}；来源用途：{s.purpose || '待补'}</div>
              <div>适用课次：{s.lessonNumbers?.length?s.lessonNumbers.join('、'):'未限定，需核对'}</div>
            </div>) : <p>暂无锚点来源记录，请在下方说明依据或教学假设。</p>}
          </div>
          {(r.issues || []).map((m,k)=><p key={k} style={{color:'#9a3412'}}>待核对：{m}</p>)}
          <label>本页教学用途 / 核对说明<textarea aria-label={`P${p.pageNumber}教学用途`} disabled={busy} rows={2} value={r.teachingUse || ''} placeholder="说明图中对象、结构或动作对应哪个知识点；来源不足时补充依据或明确假设，专业操作需核对步骤和安全条件。" style={{width:'100%',boxSizing:'border-box'}} onChange={e=>edit(i,{visualReview:{teachingUse:e.target.value}})}/></label>
          {!r.teachingUse?.trim() && <p style={{color:'#9a3412'}}>确认前请填写上方“教学用途 / 核对说明”，简述这张图帮助理解什么。</p>}
          <label style={{display:'block',marginTop:8}}><input type="checkbox" aria-label={`P${p.pageNumber}确认画面方案`} disabled={busy} checked={review.isReviewed(p)} onChange={e=>{const checked=e.target.checked;if(checked && (route==='pending'||!r.teachingUse?.trim()||(route==='ai'&&!p.imagePrompt?.trim()))){setState(prev=>({...prev,notice:`第${p._lessonNumber}节 P${p.pageNumber}：${route==='pending'?'请先补充画面描述或重新编排，再填写教学用途。':'请先填写本页教学用途 / 核对说明，再勾选确认。'}`}));cards.current[i]?.querySelector(route==='pending'?'textarea':'textarea[aria-label$="教学用途"]')?.focus();return;}setState(prev=>({...prev,items:prev.items.map((x,j)=>j===i?{...x,visualReview:{...x.visualReview,confirmed:checked,reviewedSnapshot:checked?review.snapshot(x):'',semanticStatus:checked?'teacher_reviewed':'pending_teacher'}}:x)}));}}/>我已核对来源、专业表述与教学用途；确认本页画面方案，不代表生成后的图片已通过审核。</label>
        </article>;})}
      </div>
      <footer style={{padding:16,borderTop:'1px solid #ddd',display:'flex',gap:10,justifyContent:'flex-end',flexWrap:'wrap'}}>
        <div role="status" data-testid="visual-generation-readiness" style={{width:'100%'}}>{busy?'正在处理，请等待本次操作结束。':state.error?'重排失败：可选择“保留当前方案，继续核对”，或重新编排。':tally.pendingReview?`尚不能生成：${tally.pending}页待修订，${tally.pendingReview}页待核对，其中${missingUse}页未填写教学用途。请填写说明并逐页勾选。`:'全部页面方案已核对，可以保存并生成；实际图片生成后另审。'}{!busy && tally.pendingReview>0 && <button className="v2-btn" onClick={nextPending}>定位下一待核对页</button>}</div>
        <button className="v2-btn" disabled={busy} onClick={onClose}>取消</button>
        <button className="v2-btn" disabled={busy} onClick={()=>onSave(false)}>只保存修改（先不生成）</button>
        <button className="v2-btn v2-btn-primary" disabled={busy || !!state.error || !pages.length || tally.pendingReview>0} onClick={()=>onSave(true)}>保存并生成 {tally.ai} 张 AI 配图、渲染 {tally.diagram} 张代码图</button>
      </footer>
    </section>
  </div>,document.body);
}
