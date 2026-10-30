import React, { useEffect, useState } from 'react';

const FIELDS = [
  ['moma', 'MoMA API Key', '', true],
  ['moma_model_text', '教学文字生成 · Model ID', 'kimi-k3'],
  ['moma_model_lecture_formal', '正式讲稿 · Model ID', 'kimi-k3'],
  ['moma_model_vision', '图片理解 · Model ID', 'DoubaoSeed20Lite-auto-c'],
  ['moma_model_video', '视频生成 · Seedance 2.5', 'doubao-seedance-2-5-260628'],
  ['moma_model_image', '图片生成 · Seedream 5.0', 'doubao-seedream-5-0-260128'],
  ['moma_judge_key', '独立评测 · API Key', '', true],
  ['moma_model_judge', '独立评测 · DeepSeek V4 Pro', 'deepseek-v4-pro-fy'],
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
      const value = String(result.data || fallback);
      return [key, value === 'deepseek-v4-pro' ? 'deepseek-v4-pro-fy' : value];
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
      setMessage('MoMA 配置已保存。请在上方启用 MoMA 后进行课程测试；正式评测仍需校准。');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  return <section aria-label="MoMA API 配置">
    <div className="v2-status-box"><span>MoMA 模型配置</span><strong>模型已预填，密钥以密码框隐藏。保存后在上方选择 MoMA 并点击启用，后续任务才使用本页配置。</strong></div>
    <p className="v2-field-note">2026-10-27 最小接口测试：Kimi 文字、豆包读图、DeepSeek V4 Pro 均返回正文；Seedream 返回 2048×2048 图片；Seedance 完成 8 秒视频并下载。接口接通不代表课程生成流程或评测质量已通过。</p>
    <label className="v2-label" htmlFor="moma-chat-url">文本与图片理解接口</label>
    <input id="moma-chat-url" readOnly value="https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/chat/completions" />
    {FIELDS.map(([key, label, , secret]) => <React.Fragment key={key}>
      <label className="v2-label" htmlFor={key}>{label}</label>
      <input id={key} type={secret ? 'password' : 'text'} autoComplete="off" disabled={!ready || busy}
        value={values[key] || ''} onChange={event => setValues(old => ({ ...old, [key]: event.target.value }))} />
    </React.Fragment>)}
    <p className="v2-field-note">评测密钥单独填写，可以使用同一 MoMA 账号的密钥，但不会从火山引擎或生成配置自动借用。保存候选不代表评判质量通过。</p>
    <p className="v2-field-note">图片理解：读素材图；图片生成：Seedream 直接生成配图；视频生成：Seedance 生成视频。三项用途分别配置，不跨平台借用火山引擎模型。</p>
    <label className="v2-label" htmlFor="moma-image-url">图片生成接口</label>
    <input id="moma-image-url" readOnly value="https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/images/generations" />
    <label className="v2-label" htmlFor="moma-video-url">视频创建接口（查询：/任务ID；下载：/任务ID/content）</label>
    <input id="moma-video-url" readOnly value="https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/videos" />
    <p className="v2-field-note">DeepSeek 当前请求名称是 deepseek-v4-pro-fy，旧文档的 deepseek-v4-pro 会返回 404。已保存的旧名称会兼容修正；本次不配置 V4.1 Flash。</p>
    <button className="v2-btn v2-btn-primary" disabled={!ready || busy} onClick={save}>{busy ? '保存中…' : '保存 MoMA 配置'}</button>
    <p role="status">{message}</p>
  </section>;
}
