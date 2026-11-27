import React,{useCallback,useEffect,useRef,useState} from 'react';
const names={ppt:'课件',lecture:'讲稿',quiz:'在线测验',homework:'课后作业',video:'教学视频任务包'};
const stage='lesson_materials';
const key=c=>c.lessonNumber+':'+c.stage;
const active=status=>['queued','running','retry_wait'].includes(status);

export default function LessonBatchMatrix({api,notebookId,rows=[],onClose,onSaved,initialSelection=[]}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[sending,setSending]=useState(false);
  const [selected,setSelected]=useState(()=>new Set(initialSelection.map(key)));
  const initialKeys=initialSelection.map(key).join(',');
  useEffect(()=>{setSelected(new Set(initialKeys ? initialKeys.split(',') : []));},[initialKeys,notebookId]);
  const seq=useRef(0),previousStatus=useRef(null),saved=useRef(onSaved);
  saved.current=onSaved;
  const refresh=useCallback(async()=>{
    const id=++seq.current;
    try {
      const response=await api.batchRunStatusV2({notebookId,stage});
      if(id!==seq.current)return;
      if(!response?.success || !Array.isArray(response.data?.rows))throw Error(response?.error || '未读取到服务器制作清单');
      setData(response.data);setError('');
      if(active(previousStatus.current) && !active(response.data.status)) saved.current?.();
      previousStatus.current=response.data.status;
    }catch(e){if(id===seq.current)setError(e.message);}
  },[api,notebookId]);
  useEffect(()=>{refresh();return()=>{seq.current++;};},[refresh]);
  const live=active(data?.status);
  useEffect(()=>{if(!live)return;const timer=setInterval(refresh,3000);return()=>clearInterval(timer);},[live,refresh]);
  const cells=(data?.rows||[]).flatMap(r=>r.cells);
  const available=cells.filter(c=>c.state==='ready');
  const picked=available.filter(c=>selected.has(key(c)));
  const toggle=(items,checked)=>setSelected(old=>{
    const next=new Set(old);
    items.forEach(c=>checked?next.add(key(c)):next.delete(key(c)));
    return next;
  });
  const check=(items,label)=><label><input type="checkbox" aria-label={label} disabled={!items.length||live||sending}
    checked={items.length>0 && items.every(c=>selected.has(key(c)))} onChange={e=>toggle(items,e.target.checked)}/> {label}</label>;
  const start=async list=>{
    if(!list.length || sending || live)return;
    setSending(true);setError('');
    try{
      const r=await api.batchRunStartV2({stage,notebookId,selection:list.map(({stage,lessonNumber,sourceVersion})=>({stage,lessonNumber,sourceVersion}))});
      if(!r?.success)throw Error(r?.error||'提交失败');
      setData(old=>({...old,status:'queued',runId:r.data.runId,cells:{}}));
      previousStatus.current='queued';setSelected(new Set());await refresh();
    }catch(e){setError(e.message);}finally{setSending(false);}
  };
  return <section className="cf-material-matrix" aria-label="批量制作课次材料">
    <h3>选择课次和材料</h3>
    <p>每项根据本节已确认的教学设计制作。课件先生成页面草稿，本节配图示例通过后再批量配图。教学视频生成制作任务包。</p>
    {error && <p role="alert">{error}</p>}
    <div>{check(available,'全选可制作项')} <button type="button" onClick={refresh}>刷新进度</button></div>
    <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left',borderSpacing:'0.8em'}}><thead><tr><th>课次</th>{Object.entries(names).map(([s,label])=><th key={s}>{check(available.filter(c=>c.stage===s),label)}</th>)}</tr></thead>
    <tbody>{data?.rows.map(r=><tr key={r.lessonNumber}><th>{check(r.cells.filter(c=>c.state==='ready'),'第'+r.lessonNumber+'节')}<div>{r.topic||rows.find(x=>Number(x.session)===r.lessonNumber)?.topic}</div></th>
      {r.cells.map(c=>{const rec=data.cells?.[key(c)],failed=rec?.state==='failed';
        return <td key={c.stage}>{c.state==='ready'?check([c],(rec?.state==='running'&&live)?'制作中':'可制作'):<span>{c.reason}</span>}
        {failed && <div>{rec.reason} {c.state==='ready' && <button type="button" disabled={live||sending} onClick={()=>start([c])}>重试此项</button>}</div>}
        </td>;})}</tr>)}</tbody></table></div>
    {!data&&!error&&<p role="status">正在读取各课次版本…</p>}
    {data?.error&&<p role="alert">{data.error}</p>}
    <div>{live&&<span role="status">服务器正在处理任务 #{data.runId}　</span>}
    <button type="button" disabled={!picked.length||live||sending} onClick={()=>start(picked)}>生成所选 {picked.length} 项</button>{' '}
    <button type="button" onClick={onClose}>返回材料工作台</button></div>
  </section>;
}

