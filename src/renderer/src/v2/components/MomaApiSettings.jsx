import React, {useEffect, useRef, useState} from 'react';
import {taskLabels} from './model-task-labels';
import ModelConnectionCheck from './ModelConnectionCheck';

const LABELS=Object.fromEntries(Object.entries(taskLabels).map(([slot,label])=>[slot,label+' · Model ID']));
async function unwrap(call) {
  const r=await call;
  if(!r?.success) throw Error(r?.error || '读取失败，请刷新后重试');
  return r.data;
}
function UsageReport({api,scope}) {
  const [days,setDays]=useState(7),[data,setData]=useState(null),[message,note]=useState('');
  const sequence=useRef(0);
  useEffect(()=>{sequence.current++;setData(null);note('');},[scope,days]);
  async function load(){
    const id=++sequence.current; note('正在汇总…');
    try { const value=await unwrap(api.getMomaUsage({scope,days})); if(id===sequence.current){setData(value);note('');} }
    catch(e){if(id===sequence.current)note(e.message);}
  }
  return <details><summary>MoMA 用量报告</summary>
    <select aria-label="用量报告周期" value={days} onChange={e=>setDays(Number(e.target.value))}><option value="7">最近7天</option><option value="30">最近30天</option></select>
    <button type="button" className="v2-btn" onClick={load}>查看用量报告</button> {message}
    {data && <><p>统计 {data.accounts} 个账号。仅统计本功能上线后的接口调用，失败栏记录接口返回错误。人民币估算使用驭课参考价，实际金额和券额来自已导入并匹配的 MoMA 账单。</p>
      {data.unmatchedBillRows>0 && <p>本期还有 {data.unmatchedBillRows} 笔账单未匹配到本期调用，请核对日期与请求或任务编号。</p>}
      {!data.rows.length && <p>本期尚无可归属到 MoMA 模型的调用记录。</p>}
      {data.rows.map(row=><div key={JSON.stringify([row.model,row.channel,row.kind,row.resolution,row.audio])} className="v2-status-box"><strong>{row.model} · {row.channel}</strong>
        <span>{row.attempts} 次请求，关联 {row.jobCount} 个后台任务，失败 {row.failed} 次，平均等待 {Math.round(row.ms/row.attempts/100)/10} 秒。</span>
        <span>{row.kind==='text' ? '已报告输入 '+row.tokensIn+' / 输出 '+row.tokensOut+' tokens，另有 '+row.unknownTokens+' 次未报告完整用量'
          : row.kind==='image' ? '已返回 '+row.images+' 张，另有 '+row.unknownImages+' 次张数未知'
          : (row.resolution||'分辨率未知')+' · '+(row.audio==null?'音轨未知':row.audio?'含音频':'无音频')+' · 申请 '+row.videoSeconds+' 秒，已确认完成 '+row.completedVideos+' 段、'+row.completedSeconds+' 秒'}</span>
        <span>估算 {row.estimateCny==null?'未知':'¥'+row.estimateCny.toFixed(4)}（覆盖 {row.estimateRows} 次） · 实际金额 {row.billedCny==null?'未对账':'¥'+row.billedCny.toFixed(4)} · 实际券额 {row.voucherUnits??'未对账'} · 已匹配 {row.billRows} 笔账单</span>
        {row.failed>0 && <small>本期有失败请求，建议先在任务记录中核查返回原因，再决定是否重试。</small>}
      </div>)}</>}
  </details>;
}
export default function MomaApiSettings({api}) {
  const [scope,setScope]=useState('account'),[snapshot,setSnapshot]=useState(null),[values,setValues]=useState({}),[secrets,setSecrets]=useState({});
  const [error,setError]=useState(''),[message,setMessage]=useState('正在读取 MoMA 配置…'),[busy,setBusy]=useState(false),[authorized,authorize]=useState(false);
  function hydrate(s) {
    const proposed = {...s.models};
    if (!s.version && s.canManage) {
      for (const [k,v] of Object.entries(s.catalog.profile)) if (k!=='video' && !proposed[k]) proposed[k]=v;
    }
    setSnapshot(s);setValues(proposed);setSecrets({});authorize(false);
  }
  useEffect(()=>{
    let active=true; setSnapshot(null);authorize(false);setMessage('正在读取 MoMA 配置…');setError('');
    unwrap(api.getMomaPolicy({scope})).then(s=>{if(active){hydrate(s);setMessage('');}}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[api,scope]);
  function edit(slot,value) {setValues(v=>({...v,[slot]:value}));authorize(false);setError('');setMessage('配置已修改，尚未保存。');}
  async function save(action) {
    setBusy(true);setError('');setMessage('正在保存…');
    try {
      const models=snapshot.canManage ? (scope==='school' ? values : Object.fromEntries(Object.entries(values).filter(([k,v])=>snapshot.models[k]!==v))) : {};
      if (action==='apply' && snapshot.canManage && values.text && values.judge?.toLowerCase()===values.text.toLowerCase()) throw Error('评测模型必须与教学文字生成模型不同。');
      const s=await unwrap(api.applyMomaPolicy({scope,stamp:snapshot.stamp,authorized,action,models:action==='rollback'?{}:models,secrets:scope==='account'&&action==='apply'?secrets:{}}));
      hydrate(s);
      setMessage('MoMA 配置已保存。'+(s.provider==='moma'?'保存时已启用 MoMA。':'当前账号尚未启用 MoMA。'));
    } catch(e){setMessage('');setError('保存失败：'+e.message+'。输入已保留。');} finally {setBusy(false);}
  }
  const changed=Object.keys(values).filter(k=>values[k]!==snapshot?.models?.[k]);
  return <section aria-label="MoMA API 配置"><h3>MoMA 模型配置</h3>
    {!snapshot && !error && <p role="status">正在读取 MoMA 配置…</p>}
    {error && <div role="alert" className="v2-status-box">{error}</div>}
    {snapshot && <>
    {snapshot.schoolAdmin && <label>适用范围 <select disabled={busy} value={scope} onChange={e=>setScope(e.target.value)}>
      <option value="account">我的账号</option><option value="school">本校所有已绑定账号</option></select></label>}
    <p>配置版本 {snapshot.version} · {scope==='school'?'本校 '+snapshot.count+' 个账号，只分发模型，不分发密钥':'当前账号'}。</p>
    {scope==='account' && ['moma','moma_judge_key'].map((key,i)=><label key={key} className="v2-label">{i?'独立评测 · API Key':'MoMA API Key'}<input id={key} type="password" autoComplete="new-password" disabled={busy} value={secrets[key]||''}
      placeholder={(i?snapshot.hasJudgeKey:snapshot.hasKey)?'••••••••（已保存，留空保留）':'尚未填写'}
      onChange={e=>{const value=e.target.value;setSecrets(s=>{const n={...s};if(value)n[key]=value;else delete n[key];return n;});authorize(false);}}/></label>)}
    {snapshot.canManage && <button disabled={busy} className="v2-btn" onClick={()=>{setValues({...snapshot.catalog.profile});authorize(false);setMessage('已载入推荐方案，请核对后授权保存。');}}>载入推荐模型方案</button>}
    <details open><summary>各用途模型</summary><p>下方填写 MoMA 模型 ID。保存仅更新 MoMA 配置。</p>
      {Object.entries(LABELS).map(([key,label])=><label className="v2-label" key={key} htmlFor={'moma_model_'+key}>{label}
        <input id={'moma_model_'+key} disabled={busy || !snapshot.canManage} value={values[key]||''}
          placeholder={key==='lecture_formal' && values.text?'沿用教学文稿 · '+values.text:snapshot.purposeDefaults?.[key]?'默认 · '+snapshot.purposeDefaults[key]:'尚未配置'}
          onChange={e=>edit(key,e.target.value.trim())}/></label>)}
    </details>
    <details><summary>模型目录与变更通知{snapshot.catalog.notices.length ? '（'+snapshot.catalog.notices.length+' 条）':''}</summary><p>推荐目录核对日期 {snapshot.catalog.reviewedOn}。<a href={snapshot.catalog.source} target="_blank" rel="noreferrer">MoMA 模型广场</a>。{snapshot.catalog.status}。</p>
      {(snapshot.catalog.qualified||[]).map(r=><p key={r.slot+r.model}>{LABELS[r.slot]} · {r.model} · 验证日期 {r.reviewedOn} · 记录 {r.evaluationReceipt}</p>)}
      {snapshot.catalog.notices.map(n=><p key={[n.slot,n.model,n.kind,n.effectiveOn].join('|')}>{LABELS[n.slot]} · {n.kind==='retiring'?'下架':'上架'} {n.model} · 生效 {n.effectiveOn} · 核对 {n.observedOn} · <a href={n.source} target="_blank" rel="noreferrer">公告来源</a> {n.replacement && snapshot.canManage && <button className="v2-btn" onClick={()=>edit(n.slot,n.replacement)}>预填替代为 {n.replacement}</button>}</p>)}
    </details>
    <p>评判候选需单独校准。视频下单仍需另行确认，推荐目录不能证明当前账号的视频券可用。</p>
    {changed.length>0 && <p>将更新：{changed.map(k=>LABELS[k]+' → '+(values[k]||'清空')).join('；')}</p>}
    {scope==='school' && <p>保存将把以上用途模型统一应用到这 {snapshot.count} 个已绑定账号。每个账号保留自己的密钥与服务商。</p>}
    <label><input type="checkbox" disabled={busy} checked={authorized} onChange={e=>authorize(e.target.checked)}/>我已核对适用范围，并授权保存或回退此次配置</label>
    <div><button className="v2-btn v2-btn-primary" disabled={!authorized||busy} onClick={()=>save('apply')}>保存 MoMA 配置</button>
      {snapshot.canManage && snapshot.canRollback && <button className="v2-btn" disabled={!authorized||busy} onClick={()=>save('rollback')}>回退到各账号上一版模型</button>}</div>
    {message && <p role="status" aria-live="polite">{message}</p>}
    {scope==='account' && <ModelConnectionCheck key={snapshot.stamp} api={api} provider="moma"
      disabled={busy||!snapshot.hasKey||!snapshot.models.text||changed.length>0||Object.keys(secrets).length>0}/>}
    <UsageReport api={api} scope={scope}/>
    </>}
  </section>;
}
