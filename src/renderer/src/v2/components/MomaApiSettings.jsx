import React, { useEffect, useState } from 'react';

const FIELDS = [
  ['moma', 'MoMA API Key', '', true],
  ['moma_model_text', '教学文字生成 · Model ID', 'kimi-k3'],
  ['moma_model_lecture_formal', '正式讲稿 · Model ID', 'kimi-k3'],
  ['moma_model_vision', '图片理解 · Model ID', 'DoubaoSeed20Lite-auto-c'],
  ['moma_model_video', '视频生成 · Model ID（待接通验证）', 'doubao-seedance-2-5-260628'],
  ['moma_model_image', '图片生成 · Model ID（取得 MoMA 文档后填写）', ''],
  ['moma_judge_key', '独立评测 · API Key', '', true],
  ['moma_model_judge', '独立评测 · Model ID', 'deepseek-v4-pro'],
];

export default function MomaApiSettings({ api }) {
  const [values, setValues] = useState({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('正在读取 MoMA 配置…');
  useEffect(() => {
    let active = true;
    Promise.all(FIELDS.map(async ([key, , fallback]) => {
      const result = await api.getApiKey(key);
      if (!result?.success) throw new Error('读取 MoMA 配置失败，请重新打开设置');
      return [key, String(result.data || fallback)];
    })).then(entries => { if (active) { setValues(Object.fromEntries(entries)); setReady(true); setMessage(''); } })
      .catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [api]);
  const save = async () => {
    if (values.moma_model_text?.trim() === values.moma_model_judge?.trim()) {
      setMessage('评测模型必须与教学文字生成模型不同。'); return;
    }
    setBusy(true);
    try {
      for (const [key] of FIELDS) {
        const result = await api.saveApiKey(key, String(values[key] || '').trim());
        if (!result?.success) throw new Error('部分设置未保存，请重试；尚未启用 MoMA');
      }
      setMessage('MoMA 配置已保存。等待接口验证与评测校准，当前生产模型未切换。');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  return <section aria-label="MoMA API 配置">
    <p className="v2-field-note">MoMA 使用 Model ID，无需填写火山引擎 ep 接入点。此处保存独立配置，接口验证和校准后再启用。</p>
    <label className="v2-label" htmlFor="moma-chat-url">文本与图片理解接口</label>
    <input id="moma-chat-url" readOnly value="https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/chat/completions" />
    {FIELDS.map(([key, label, , secret]) => <React.Fragment key={key}>
      <label className="v2-label" htmlFor={key}>{label}</label>
      <input id={key} type={secret ? 'password' : 'text'} autoComplete="off" disabled={!ready || busy}
        value={values[key] || ''} onChange={event => setValues(old => ({ ...old, [key]: event.target.value }))} />
    </React.Fragment>)}
    <p className="v2-field-note">评测密钥单独填写，可以使用同一 MoMA 账号的密钥，但不会从火山引擎或生成配置自动借用。保存候选不代表评判质量通过。</p>
    <p className="v2-field-note">图片理解用于读图。视频接口为上述地址将 /chat/completions 替换为 /videos；Seedance 视频及视频取帧尚待接通验证。这里仅保存 MoMA 配置，不启用生产切换，不会因为保存而调用火山引擎。图片模型未确认时请留空。</p>
    <button className="v2-btn v2-btn-primary" disabled={!ready || busy} onClick={save}>{busy ? '保存中…' : '保存 MoMA 配置'}</button>
    <p role="status">{message}</p>
  </section>;
}
