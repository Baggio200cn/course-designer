import React,{useCallback,useEffect,useRef,useState} from 'react';
const names={ppt:'课件',lecture:'讲稿',quiz:'在线测验',homework:'课后作业',video:'教学视频任务包'};
const stage='lesson_materials';
const key=c=>c.lessonNumber+':'+c.stage;
const active=status=>['queued','running','retry_wait'].includes(status);
const runLabel={queued:'已排队',running:'制作中',retry_wait:'等待重试',done:'本批处理结束',failed:'任务失败',cancelled:'任务已停止'};
function duration(from,to) {
  const delta=to-Date.parse(from);
  if(!Number.isFinite(delta))return '—';
  const s=Math.max(0,Math.floor(delta/1000));
  return s<60?s+'秒':Math.floor(s/60)+'分'+s%60+'秒';
}

export default function LessonBatchMatrix({api,notebookId,rows=[],onOpenReferences,onClose,onSaved,onOpenCourseware,onOpenLecture,onOpenQuiz,onOpenHomework,initialSelection=[]}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[sending,setSending]=useState(false);
  const [clock,setClock]=useState(Date.now);
  const offset=useRef(0);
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
      offset.current=(Date.parse(response.data.serverNow)||Date.now())-Date.now();
      setClock(Date.now());setData(response.data);setError('');
      if(active(previousStatus.current) && !active(response.data.status)) saved.current?.();
      previousStatus.current=response.data.status;
    }catch(e){if(id===seq.current)setError(e.message);}
  },[api,notebookId]);
  useEffect(()=>{refresh();return()=>{seq.current++;};},[refresh]);
  const live=active(data?.status);
  useEffect(()=>{
    let stopped=false,timer;
    async function poll(){await refresh();if(!stopped && live)timer=setTimeout(poll,3000);}
    const foreground=()=>{if(document.visibilityState==='visible')refresh();};
    document.addEventListener('visibilitychange',foreground);
    window.addEventListener('online',foreground);
    if(live)timer=setTimeout(poll,3000);
    return()=>{stopped=true;clearTimeout(timer);document.removeEventListener('visibilitychange',foreground);window.removeEventListener('online',foreground);};
  },[live,refresh]);
  useEffect(()=>{if(!live)return;const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[live]);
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
      setData(old=>({...old,status:'queued',runId:r.data.runId,createdAt:null,finishedAt:null,total:list.length,
        counts:{completed:0,failed:0,running:0,queued:list.length,waiting:0},cells:Object.fromEntries(list.map(c=>[key(c),{state:'queued',reason:'已排队'}]))}));
      previousStatus.current='queued';setSelected(new Set());await refresh();
    }catch(e){setError(e.message);}finally{setSending(false);}
  };
  return <section className="cf-material-matrix" aria-label="批量制作课次材料">
    <h3>选择课次和材料</h3>
    {onOpenReferences && <><button type="button" onClick={() => onOpenReferences('style')}>参考 PPT（可选）</button><button type="button" onClick={() => onOpenReferences('imageStyle')}>参考图片（可选）</button></>}
    <p>课件先按本节已确认的教学设计生成文字稿，可逐页预览和修改。学校版式模板可选；配图在确认方案、审过样图后单独制作。教学视频生成制作任务包。</p>
    {error && <p role="alert">{error}</p>}
    {data?.runId && <div><p role="status">任务 #{data.runId} · {runLabel[data.status]||data.status} · 已完成 {data.counts?.completed||0}/{data.total} 项
      {' · 排队 '+(data.counts?.queued||0)+' · 进行中 '+(data.counts?.running||0)+' · 待处理 '+(data.counts?.waiting||0)+' · 失败 '+(data.counts?.failed||0)}</p>
      <p>提交后耗时 {duration(data.createdAt,Date.parse(data.finishedAt)||clock+offset.current)}</p></div>}
    <div>{check(available,'全选可制作项')} <button type="button" onClick={refresh}>刷新进度</button></div>
    <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left',borderSpacing:'0.8em'}}><thead><tr><th>课次</th>{Object.entries(names).map(([s,label])=><th key={s}>{check(available.filter(c=>c.stage===s),label)}</th>)}</tr></thead>
    <tbody>{data?.rows.map(r=><tr key={r.lessonNumber}><th>{check(r.cells.filter(c=>c.state==='ready'),'第'+r.lessonNumber+'节')}<div>{r.topic||rows.find(x=>Number(x.session)===r.lessonNumber)?.topic}</div></th>
      {r.cells.map(c=>{const rec=data.cells?.[key(c)],failed=rec?.state==='failed';
        const inFlight=live && ['queued','running'].includes(rec?.state);
        return <td key={c.stage}>{inFlight?<span>{rec.reason}</span>:c.state==='ready'?check([c],'可制作'):<span>{c.reason}</span>}
        {c.stage==='ppt' && ['draft','confirmed'].includes(c.state) && onOpenCourseware && <div className="flow-material-actions">
          <button type="button" onClick={()=>onOpenCourseware(c.lessonNumber,'preview')}>预览课件</button>
          <button type="button" onClick={()=>onOpenCourseware(c.lessonNumber,'edit')}>修改文稿</button>
          <button type="button" onClick={()=>onOpenCourseware(c.lessonNumber,'visual')}>审样与配图</button>
        </div>}
        {c.stage==='lecture' && (['draft','confirmed'].includes(c.state) || c.reason?.includes('参考素材')) && onOpenLecture && <div className="flow-material-actions">
          <button type="button" onClick={()=>onOpenLecture(c.lessonNumber)}>打开讲稿</button>
        </div>}
        {c.stage==='quiz' && ['draft','confirmed'].includes(c.state) && onOpenQuiz && <div className="flow-material-actions">
          <button type="button" onClick={()=>onOpenQuiz(c.lessonNumber)}>打开测验</button>
        </div>}
        {c.stage==='homework' && ['draft','confirmed'].includes(c.state) && onOpenHomework && <div className="flow-material-actions">
          <button type="button" onClick={()=>onOpenHomework(c.lessonNumber)}>打开作业</button>
        </div>}
        {rec?.state==='waiting' && <div>{rec.reason}</div>}
        {failed && <div>{rec.reason?.includes('[MOMA_TRUNCATED]') ? <>
          <p>模型达到单次输出上限，本项未生成完整草稿。{live ? '本批结束后可单独重试。' : '可以单独重试本项。'}</p>
          <details><summary>查看模型回执</summary>{rec.reason}</details>
        </> : rec.reason} {c.state==='ready' && <button type="button" disabled={live||sending} onClick={()=>start([c])}>重试此项</button>}</div>}
        </td>;})}</tr>)}</tbody></table></div>
    {!data&&!error&&<p role="status">正在读取各课次版本…</p>}
    {data?.error&&<p role="alert">{data.error}</p>}
    <div>
    <button type="button" disabled={!picked.length||live||sending} onClick={()=>start(picked)}>生成所选 {picked.length} 项</button>{' '}
    <button type="button" onClick={onClose}>返回材料工作台</button></div>
  </section>;
}

