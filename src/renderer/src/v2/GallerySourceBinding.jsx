import React, {useEffect,useState} from 'react';

export default function GallerySourceBinding({page,form,busy,invoke}) {
  const [proposal,setProposal]=useState(null),[chosen,setChosen]=useState([]),[checked,confirm]=useState(false);
  useEffect(()=>{confirm(false);},[form?.use,form?.prompt]);
  async function read(){
    const r=await invoke({courseGalleryAction:'reviewSources'});
    if(r?.sourceProposal){setProposal(r.sourceProposal);setChosen([]);confirm(false);}
  }
  return <section className="cg-note">
    <button disabled={busy} onClick={read}>核对最新规划依据</button>
    {proposal && <>
      <p>{proposal.stale?'本页依据已变化。核对下面的原文，并在下方编辑画面和教学用途。':'以下是本页可用的最新依据。'}</p>
      <fieldset disabled={busy}><legend>选择本页实际依据</legend>
        {proposal.evidence.map(e=><div key={e.id}><label><input type="checkbox" checked={chosen.includes(e.id)}
          onChange={ev=>{setChosen(ids=>ev.target.checked?[...ids,e.id]:ids.filter(id=>id!==e.id));confirm(false);}}/> {e.name} · {e.locator}</label>
          <details><summary>查看摘录</summary><p>{e.excerpt}</p></details></div>)}
        <label><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/> 我已按所选依据核对当前画面和教学用途</label>
        <button disabled={!checked || !chosen.length || !form?.use?.trim() || ['pending','unknown'].includes(page.visualReview?.generationOrder?.status)}
          onClick={()=>invoke({courseGalleryAction:'rebind',sourceFingerprint:proposal.sourceFingerprint,evidenceIds:chosen,acceptSourceReview:true,
            imagePrompt:form.prompt,teachingUse:form.use})}>保存当前稿与所选依据</button>
      </fieldset>
    </>}
  </section>;
}
