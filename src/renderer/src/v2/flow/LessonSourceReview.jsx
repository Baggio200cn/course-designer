import React, {useState} from 'react';
import FlowModal from './FlowModal';

const statusText = {unchanged:'原文与出处一致', moved:'相同原文已移动', changed:'原出处内容有变', missing:'原出处缺少有效正文', teacher:'教师设计'};
const keyOf = c => JSON.stringify([c.materialId,c.locator,c.chunkHash]);

export default function LessonSourceReview({api,notebookId,artifactId,session,onSaved,busy}) {
  const [open,setOpen] = useState(false), [snapshot,setSnapshot] = useState(null);
  const [choices,setChoices] = useState({}), [queries,setQueries] = useState({}), [results,setResults] = useState({});
  const [pending,setPending] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('');
  const call = async sourceReview => {
    const response = await api.saveScheduleV2({notebookId,artifactId,sourceReview:{...sourceReview,session:Number(session)}});
    if (!response?.success) throw Error(response?.error || '未能读取资料核对记录。');
    return response.data;
  };
  const load = async () => {
    setOpen(true); setPending(true); setError(''); setNotice(''); setSnapshot(null); setChoices({}); setQueries({}); setResults({});
    try { setSnapshot(await call({action:'preview'})); } catch(e){setError(e.message);} finally{setPending(false);}
  };
  const search = async (pointId,more=false) => {
    setPending(true); setError('');
    try {
      const prior = more ? results[pointId].options : [];
      const data = await call({action:'search',pointId,query:queries[pointId]||'',offset:prior.length,version:snapshot.version,sourceFingerprint:snapshot.sourceFingerprint});
      setResults({...results,[pointId]:{query:queries[pointId]||'',options:[...prior,...data.options],total:data.total}});
    } catch(e){setError(e.message);} finally{setPending(false);}
  };
  const save = async () => {
    setPending(true); setError('');
    try {
      const decisions = snapshot.points.map(p=>p.status==='teacher'?{pointId:p.id,teacherDesign:true}:{pointId:p.id,source:choices[p.id]});
      await call({action:'apply',version:snapshot.version,sourceFingerprint:snapshot.sourceFingerprint,decisions});
      setNotice('本节已核对'); setOpen(false); await onSaved?.();
    } catch(e){setError(e.message);} finally{setPending(false);}
  };
  return <>
    <button type="button" className="wb-btn sm" disabled={busy||pending} onClick={load}>核对变更</button>
    {notice && <span role="status">{notice}</span>}
    {open && <FlowModal title={'第 '+session+' 节 · 核对资料变更'} wide expandable onClose={()=>!pending&&setOpen(false)}>
      {pending && <p role="status">正在处理…</p>}
      {error && <p role="alert">{error} <button type="button" disabled={pending} onClick={load}>重新读取</button></p>}
      {snapshot && <>
        {snapshot.points.length===0 && <p>本节没有绑定知识点。</p>}
        {snapshot.points.map(p=>{
          const listed=[...new Map([...(p.options||[]),...(results[p.id]?.options||[])].map(c=>[keyOf(c),c])).values()];
          return <section key={p.id}><h4>{p.title} · {statusText[p.status]}</h4><p>{p.objective}</p>
            {p.status==='teacher'?<label><input type="checkbox" checked={!!choices[p.id]} onChange={e=>setChoices({...choices,[p.id]:e.target.checked})}/>已核对教师设计说明：{p.sourceNote}</label>:<>
              <p>原依据 · {p.previous?.locator || '无定位'}</p><blockquote>{p.previous?.excerpt || '没有原文摘录'}</blockquote>
              {listed.map(c=><label key={keyOf(c)} style={{display:'block',margin:'10px 0'}}>
                <input type="radio" name={'source-'+p.id} checked={!!choices[p.id]&&keyOf(choices[p.id])===keyOf(c)}
                  onChange={()=>setChoices({...choices,[p.id]:{materialId:c.materialId,locator:c.locator,chunkHash:c.chunkHash}})}/>
                {c.materialName} · {c.locator}<br/>{c.excerpt}
              </label>)}
              <input aria-label={'查找「'+p.title+'」的替换原文'} placeholder="按资料名称或正文查找" value={queries[p.id]||''} onChange={e=>setQueries({...queries,[p.id]:e.target.value})}/>
              <button type="button" disabled={pending} onClick={()=>search(p.id)}>查找可用正文</button>
              {results[p.id]?.total===0 && <p>未找到匹配正文，可换关键词或回备课空间补料。</p>}
              {results[p.id] && results[p.id].query===(queries[p.id]||'') && results[p.id].options.length<results[p.id].total &&
                <button type="button" disabled={pending} onClick={()=>search(p.id,true)}>显示更多</button>}
            </>}
          </section>;
        })}
        <button type="button" className="wb-btn primary" disabled={pending || !snapshot.points.length || !snapshot.points.every(p=>choices[p.id])} onClick={save}>确认本节依据</button>
      </>}
    </FlowModal>}
  </>;
}
