import React, { useEffect, useState } from 'react';

export default function ProviderSelector({ api, onProvider }) {
  const [current, setCurrent] = useState('');
  const [choice, setChoice] = useState('ark');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('读取当前生成服务商…');
  useEffect(() => {
    let active = true;
    api.getApiKey('ai_provider').then(result => {
      if (!result?.success) throw new Error('无法读取生成服务商');
      if (active) { const value = result.data || 'ark'; onProvider?.(value); setCurrent(value); setChoice(value); setMessage(''); }
    }).catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [api,onProvider]);
  const apply = async () => {
    setBusy(true);
    try {
      const result = await api.saveApiKey('ai_provider', choice);
      if (!result?.success) throw new Error(result?.error || '切换失败');
      onProvider?.(choice); setCurrent(choice);
      setMessage(`已启用${choice === 'moma' ? 'MoMA' : '火山引擎'}，当前账号后续生成任务使用此服务商。`);
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  return <section className="v2-status-box" aria-label="实际生成服务商">
    <strong>当前生成服务商：{current ? (current === 'moma' ? 'MoMA' : '火山引擎') : '读取中'}</strong>
    <label htmlFor="active-ai-provider">手动选择生成服务商</label>
    <select id="active-ai-provider" value={choice} disabled={!current || busy} onChange={e => setChoice(e.target.value)}>
      <option value="ark">火山引擎</option><option value="moma">MoMA</option>
    </select>
    <button className="v2-btn v2-btn-primary" disabled={!current || busy || choice === current} onClick={apply}>启用所选服务商</button>
    <p>先在下方保存该平台密钥和模型，再启用。作用于当前账号；有排队或运行任务时不可切换。MoMA 缺配置时直接提示，不回退火山。独立评测的评判模型不随此开关切换。</p>
    <p role="status">{message}</p>
  </section>;
}
