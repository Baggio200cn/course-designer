import React,{useEffect,useRef,useState} from 'react';
export default function MicroClipPreview({plan,state,api,disabled=false,focus=false}) {
  const [range,setRange]=useState(null),[at,setAt]=useState(0),[playing,setPlaying]=useState(false);
  const [ask,setAsk]=useState(false),[pending,setPending]=useState(false),[path,setPath]=useState(''),[error,setError]=useState('');
  const [playback,setPlayback]=useState(0);
  const [config,setConfig]=useState(null);
  const running=useRef(false),active=useRef(true),panel=useRef(null),clock=useRef(0);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  useEffect(()=>{
    if(!ask || !api.getApiKey) return;
    let live=true;
    Promise.all(['ai_provider','moma_model_video'].map(k=>api.getApiKey(k))).then(([p,m])=>{
      if(live)setConfig({provider:p?.data,model:m?.data||''});
    }).catch(()=>{if(live)setConfig({});});
    return ()=>{live=false;};
  },[ask,api]);
  useEffect(()=>{if(focus && panel.current) panel.current.scrollIntoView({block:'nearest'});},[focus]);
  useEffect(()=>{
    if(!playing) return;
    const start=performance.now()-clock.current*1000;
    const id=setInterval(()=>{const v=Math.min(range,(performance.now()-start)/1000);clock.current=v;setAt(v);if(v>=range)setPlaying(false);},150);
    return ()=>clearInterval(id);
  },[playing,range,playback]);
  const play=n=>{clock.current=0;setAt(0);setRange(n);setPlaying(true);setPlayback(v=>v+1);};
  let end=0;
  const shot=plan.shots.find(s=>{end+=s.seconds;return at<end;}) || plan.shots.at(-1);
  const pageNum=/(?:课件|PPT)?第\s*(\d+)\s*页/i.exec(shot.visual)?.[1];
  const slide=shot.method==='slide' && state.slideCards?.find(s=>s.number===Number(pageNum));
  const file=path || state.clip?.videoPath;
  const fileUrl=file ? (window.__YUKE_WEB__?.base || '/yuke')+'/files?p='+encodeURIComponent(file) : '';
  const generate=async()=>{
    if(running.current || disabled || !state.clip?.key) return;
    running.current=true;setPending(true);setAsk(false);setError('');
    try {
      const r=await api.generateVideoT2V({notebookId:state.notebookId,lessonNumber:state.lessonNumber,previewKey:state.clip.key,expectedVideoModel:config.model,approvedCharge:true});
      if(!r?.success || !r.data?.videoPath) throw Error(r?.error || '未取得视频文件，请核对过程栏');
      if(active.current) setPath(r.data.videoPath);
    } catch(e){if(active.current)setError(e.message);}
    finally {running.current=false;if(active.current)setPending(false);}
  };
  return <section className="mp-preview" aria-label="片头试看" ref={panel}><h4>片头试看</h4>
    <button onClick={()=>play(Math.min(15,plan.durationSec))}>试看前15秒分镜</button>{' '}
    <button onClick={()=>play(plan.durationSec)}>预演整条 {plan.durationSec} 秒</button>
    {range!=null && <div className="mp-screen"><small>无声分镜预演 · {Math.floor(at)} / {range} 秒 · 镜头 {shot.id}</small>
      <h4>{slide ? '课件第'+slide.number+'页 · '+slide.title : '计划画面'}</h4><p>{slide ? slide.lines.join(' · ') : shot.visual}</p><p><b>口播字幕</b>　{shot.narration}</p>
      <input type="range" aria-label="预演进度" min="0" max={range} step=".1" value={at} onChange={e=>{setPlaying(false);clock.current=Number(e.target.value);setAt(clock.current);}}/>
      <button onClick={()=>{if(at>=range)play(range);else setPlaying(!playing);}}>{playing?'暂停':at>=range?'重播':'继续播放'}</button></div>}
    {fileUrl ? <div><video controls preload="metadata" src={fileUrl} aria-label="15秒AI示意视频"/><a href={fileUrl+'&dl=1'}>下载15秒视频</a></div> :
      state.clip && api.generateVideoT2V && <div><button disabled={pending||disabled} onClick={()=>setAsk(true)}>制作15秒 MoMA 示意视频…</button>
      {ask && <section><p>本账号视频模型：{config ? config.model||'待配置' : '核对中…'}</p><p>将发送下列画面说明。当前接法分两段生成（8秒＋7秒），按本账号的 MoMA 视频费率计费，生成过程中可在底部过程栏查看。</p><pre>{state.clip.prompt}</pre>
        {config && (config.provider!=='moma'||!config.model||/seedance[^a-z]*2[._-]?5/i.test(config.model)) && <p role="alert">请先在设置中启用 MoMA 并填写已开通的 Seedance 2.0 Model ID。</p>}
        <button onClick={()=>setAsk(false)}>取消</button> <button disabled={disabled || !config?.model || config.provider!=='moma' || /seedance[^a-z]*2[._-]?5/i.test(config.model)} onClick={generate}>确认计费并生成15秒视频</button></section>}
      {pending && <p role="status">正在制作，完成后可在这里播放。</p>}{error && <p role="alert">{error}</p>}</div>}
  </section>;
}
