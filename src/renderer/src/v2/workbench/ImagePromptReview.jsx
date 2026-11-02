import React from 'react';
import { createPortal } from 'react-dom';
import review from '../../../../shared/ppt-visual-review';

export default function ImagePromptReview({ state, setState, onReorder, onSave, onClose }) {
  const pages=state.items, tally=review.counts(pages), busy=state._regen || state._saving;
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
        <button disabled={busy} className="v2-btn" onClick={onReorder}>{state._regen?'正在编排，请稍候…':'AI 重排意象（仅提示词）'}</button>
        {state.error && <p role="alert" style={{color:'#b91c1c'}}>{state.error}</p>}
      </header>
      <div style={{overflowY:'auto',padding:16,flex:1}}>
        {pages.map((p,i)=>{const r=p.visualReview || {},route=review.routePage(p);return <article key={`${p._lessonNumber}:${p.id}`} data-testid={`visual-page-${p.pageNumber}`} style={{padding:14,marginBottom:14,border:'1px solid #cbd5e1',borderRadius:8}}>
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
          <label style={{display:'block',marginTop:8}}><input type="checkbox" aria-label={`P${p.pageNumber}确认画面方案`} disabled={busy || route==='pending' || !r.teachingUse?.trim() || (route==='ai'&&!p.imagePrompt?.trim())} checked={review.isReviewed(p)} onChange={e=>{const checked=e.target.checked;setState(prev=>({...prev,items:prev.items.map((x,j)=>j===i?{...x,visualReview:{...x.visualReview,confirmed:checked,reviewedSnapshot:checked?review.snapshot(x):'',semanticStatus:checked?'teacher_reviewed':'pending_teacher'}}:x)}));}}/>我已核对来源、专业表述与教学用途；确认本页画面方案，不代表生成后的图片已通过审核。</label>
        </article>;})}
      </div>
      <footer style={{padding:16,borderTop:'1px solid #ddd',display:'flex',gap:10,justifyContent:'flex-end',flexWrap:'wrap'}}>
        <button className="v2-btn" disabled={busy} onClick={onClose}>取消</button>
        <button className="v2-btn" disabled={busy} onClick={()=>onSave(false)}>只保存修改（先不生成）</button>
        <button className="v2-btn v2-btn-primary" disabled={busy || !!state.error || !pages.length || tally.pendingReview>0} onClick={()=>onSave(true)}>保存并生成 {tally.ai} 张 AI 配图、渲染 {tally.diagram} 张代码图</button>
      </footer>
    </section>
  </div>,document.body);
}
