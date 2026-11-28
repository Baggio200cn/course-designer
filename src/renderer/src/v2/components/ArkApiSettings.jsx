import React, {useEffect,useState} from 'react';
import {taskLabels} from './model-task-labels';
import ModelConnectionCheck from './ModelConnectionCheck';

const hasOwn = (obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
const media=new Set(['image','video']);
export default function ArkApiSettings({api}) {
  const [snapshot,setSnapshot]=useState(null),[draft,setDraft]=useState({}),[secrets,setSecrets]=useState({});
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const reset=s=>{setSnapshot(s);setDraft({...s.models});setSecrets({});};
  useEffect(()=>{
    let current=true;
    api.getArkProfile().then(r=>{
      if(!current)return;
      if(!r?.success)throw Error(r?.error||'读取失败');
      reset(r.data);
    }).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[api]);
  if(!snapshot)return <p role={error?'alert':'status'}>{error||'正在读取火山引擎配置…'}</p>;
  const changes=Object.fromEntries(Object.entries(draft).filter(([k,v])=>v.trim()!==snapshot.models[k]));
  const dirty=Object.keys(changes).length>0 || Object.values(secrets).some(v=>v.trim());
  function edit(key,val,secret=false){
    (secret?setSecrets:setDraft)(old=>({...old,[key]:val}));setMessage('');setError('');
  }
  async function save() {
    if(!dirty||busy)return;
    setBusy(true);setMessage('正在保存…');setError('');
    try{
      const fields=Object.fromEntries(Object.entries(changes).map(([k,v])=>[k,v.trim()]));
      const keys=Object.fromEntries(Object.entries(secrets).filter(([,v])=>v.trim()));
      const r=await api.applyArkProfile({stamp:snapshot.stamp,models:fields,secrets:keys});
      if(!r?.success)throw Error(r?.error||'保存失败');
      reset(r.data);setMessage('火山引擎配置已保存。');
    }catch(e){setError(e.message);setMessage('输入已保留。');}finally{setBusy(false);}
  }
  function keyInput(key,label,exists) {
    return <label className="v2-label">{label}<input type="password" autoComplete="new-password" disabled={busy}
      value={secrets[key]||''} placeholder={exists?'已保存，留空保留':'填写平台分配的密钥'} onChange={e=>edit(key,e.target.value,true)}/></label>;
  }
  function endpoint(slot,label){
    const fallback=slot!=='default' && slot!=='speaker' && !media.has(slot);
    const inherit=fallback && !draft[slot]?.trim() && draft.default?.trim();
    const input=<label className="v2-label">{label}<input disabled={busy || (slot!=='speaker' && !snapshot.canManage)}
      value={draft[slot]||''} placeholder={fallback?'留空沿用默认文本接入点':slot==='speaker'?'S_…':'填写控制台接入点 ID'}
      onChange={e=>edit(slot,e.target.value)}/></label>;
    if(fallback)return <details key={slot}><summary>{taskLabels[slot]} · {draft[slot]?.trim() || (inherit?'沿用默认 · '+inherit:'待填默认文本接入点')}</summary>{input}</details>;
    return <div key={slot}>{input}</div>;
  }
  return <section aria-label="火山引擎 API 配置"><h3>火山引擎模型配置</h3>
    {keyInput('key','火山引擎 API Key',snapshot.hasKey)}
    {endpoint('default','默认文本接入点')}
    <details open><summary>各用途模型</summary><p>文本任务默认共用一个接入点，展开可单独设置。接入点绑定的模型名称请在火山引擎控制台核对。</p>
      {Object.entries(taskLabels).filter(([slot])=>hasOwn(draft,slot)).map(([slot,label])=>endpoint(slot,label+' · 接入点'))}
      <p><strong>独立评测</strong> · 火山引擎评测端点：{snapshot.judgeEndpoint || '尚未配置'}。正式评测单独校准。</p>
    </details>
    <details><summary>讲稿朗读与音色</summary>{keyInput('voiceKey','声音复刻 API Key',snapshot.hasVoiceKey)}
      {endpoint('speaker','音色 ID')}</details>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="v2-btn v2-btn-primary" disabled={!dirty || busy} onClick={save}>保存火山引擎配置</button>
    <p role="status">{message || (dirty?'配置已修改，尚未保存。':'')}</p>
    <ModelConnectionCheck key={snapshot.stamp} api={api} provider="ark" disabled={busy||dirty||!snapshot.hasKey||!snapshot.models.default}/>
  </section>;
}
