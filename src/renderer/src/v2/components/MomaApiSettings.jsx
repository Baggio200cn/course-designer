import React, { useEffect, useState } from 'react';

const FIELDS = [
  ['moma', 'MoMA API Key', '', true],
  ['moma_model_course_context', '资料抽取 · 独立 Model ID', 'deepseek-v4-pro-fy'],
  ['moma_model_schedule', '教学进度表 · 独立 Model ID', 'deepseek-v4-pro-fy'],
  ['moma_model_visual_world', '视觉世界与配图规划 · 独立 Model ID', 'deepseek-v4-pro-fy'],
  ['moma_model_micro_planner', '微课片头助手 · 独立 Model ID（推荐 Kimi K3）', 'kimi-k3'],
  ['moma_model_text', '教学文字生成 · Model ID', 'kimi-k3'],
  ['moma_model_lecture_formal', '正式讲稿 · Model ID', 'kimi-k3'],
  ['moma_model_vision', '图片理解 · Model ID', 'DoubaoSeed20Lite-auto-c'],
  ['moma_model_video', '视频生成 · Seedance 2.0（填写 MoMA 实际 Model ID）', ''],
  ['moma_model_image', '图片生成 · Seedream 5.0', 'doubao-seedream-5-0-260128'],
  ['moma_judge_key', '独立评测 · API Key', '', true],
  ['moma_model_judge', '独立评测 · Model ID', 'deepseek-v4-pro-fy'],
];

export default function MomaApiSettings({ api }) {
  const [values, setValues] = useState({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('正在读取 MoMA 配置…');
  const [messageKind, setMessageKind] = useState('info');
  useEffect(() => {
    let active = true;
    Promise.all(FIELDS.map(async ([key, , fallback]) => {
      const result = await api.getApiKey(key);
      if (!result?.success) throw new Error('读取 MoMA 配置失败，请重新打开设置');
      const value = String(result.data || fallback);
      return [key, value === 'deepseek-v4-pro' ? 'deepseek-v4-pro-fy' : value];
    })).then(entries => { if (active) { setValues(Object.fromEntries(entries)); setReady(true); setMessage(''); } })
      .catch(error => { if (active) { setMessageKind('error'); setMessage(error.message); } });
    return () => { active = false; };
  }, [api]);
  const save = async () => {
    if (values.moma_model_text?.trim() === values.moma_model_judge?.trim()) {
      setMessageKind('error');
      setMessage('评测模型必须与教学文字生成模型不同。'); return;
    }
    setBusy(true);
    setMessageKind('info');
    setMessage('正在保存 MoMA 配置，请稍候…');
    try {
      for (const [key] of FIELDS) {
        const result = await api.saveApiKey(key, String(values[key] || '').trim());
        if (!result?.success) throw new Error('部分设置未保存，请重试。输入已保留；当前服务商未切换。');
      }
      // Read persisted state, not the selector's possibly unapplied choice.
      const provider = await api.getApiKey('ai_provider').catch(() => null);
      setMessageKind('success');
      setMessage(provider?.success
        ? (provider.data === 'moma'
          ? '✓ MoMA 配置已保存。保存时已启用 MoMA，后续新任务使用此配置。'
          : '✓ MoMA 配置已保存，尚未启用。请在上方选择 MoMA 并点击“启用所选服务商”。')
        : '✓ MoMA 配置已保存。暂时无法确认启用状态，请查看上方当前生成服务商。');
    } catch (error) { setMessageKind('error'); setMessage(`保存失败：${error.message || '请重试'}。输入已保留。`); }
    finally { setBusy(false); }
  };
  return <section aria-label="MoMA API 配置">
    <div className="v2-status-box"><span>MoMA 模型配置</span><strong>模型已预填，密钥以密码框隐藏。保存后在上方选择 MoMA 并点击启用，后续任务才使用本页配置。</strong></div>
    <details><summary>九阶段如何分配推理</summary>
      <p>本次生效：资料抽取独立使用下方模型，默认关闭 DeepSeek 深度思考。其余阶段保留已保存模型；下列分工是后续隔离测试目标，不表示已自动切换。</p>
      <ul>
        <li>备课资料：忠实抽取，不做深度推理；冲突由老师确认。</li>
        <li>教学进度表：低推理编排，程序核对学时。</li>
        <li>教学设计：目标、活动、评价对齐需要较强推理。</li>
        <li>教学课件：文案低推理；难点解释与覆盖核对按需加强。</li>
        <li>课堂讲稿：依照确认课件成稿，低推理；疑难事实另行核对。</li>
        <li>课堂测验：命题和答案验证需要较强推理。</li>
        <li>课后作业：任务难度和评价维度设计需要较强推理。</li>
        <li>微课视频：脚本与分镜按需推理，图像和视频另用专用模型。</li>
        <li>实施报告：证据汇总低推理，成效分析按需加强，缺数据留空。</li>
      </ul>
    </details>
    <p className="v2-field-note">历史接口测试：Kimi 文字、豆包读图、DeepSeek V4 Pro 和 Seedream 已有返回记录。当前视频使用 Seedance 2.0；旧版视频测试不代表本型号已验证。保存模型名称不代表质量通过。</p>
    <p className="v2-field-note">微课片头助手推荐 Kimi K3（kimi-k3），支持自然讨论、按需读课件和讲稿、局部写稿与分镜修改。每轮最多8次模型调用、24000输出tokens（含推理）、4分钟；不自动重试。已有模型值保留，请核对后保存。完整制作包经老师确认才生效，不自动调用视频模型。</p>
    {String(values.moma_model_video || '').includes('2-5') && <p role="alert">当前仍保存着旧的2.5模型名称，请按MoMA实际提供的Seedance 2.0 Model ID修改后保存。</p>}
    <label className="v2-label" htmlFor="moma-chat-url">文本与图片理解接口</label>
    <input id="moma-chat-url" readOnly value="https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/chat/completions" />
    {FIELDS.map(([key, label, , secret]) => <React.Fragment key={key}>
      <label className="v2-label" htmlFor={key}>{label}</label>
      <input id={key} type={secret ? 'password' : 'text'} autoComplete="off" disabled={!ready || busy}
        value={values[key] || ''} onChange={event => { setValues(old => ({ ...old, [key]: event.target.value })); setMessageKind('info'); setMessage('配置已修改，尚未保存。'); }} />
    </React.Fragment>)}
    <p className="v2-field-note">评测密钥单独填写，可以使用同一 MoMA 账号的密钥，但不会从火山引擎或生成配置自动借用。保存候选不代表评判质量通过。</p>
    <p className="v2-field-note">资料抽取独立于教学文字和讲稿。默认 DeepSeek V4 Pro 关闭深度思考，单次请求等待上限 120 秒，不自动重试；结果仍需老师核对。其他抽取模型不自动套用此推理参数。</p>
    <p className="v2-field-note">教学进度表独立调用 DeepSeek V4 Pro 时关闭深度思考、使用 JSON 输出，单次等待上限 120 秒；其他模型不套用 DeepSeek 推理参数。正文保存后使用本平台 Seedream 生成课程主题配图，失败可单独补图。</p>
    <p className="v2-field-note">视觉世界与逐节配图规划共用此独立模型；MoMA DeepSeek使用low推理档（保留思考）；其他模型保留默认方式，锚点最多6组、每组6000输出tokens（含推理），配图规划每次12000；各次等待上限240秒，不自动重试。锚点先生成候选，经老师确认才替换；正式判官不随之切换。</p>
    <p className="v2-field-note">图片理解：读素材图；图片生成：Seedream 直接生成配图；视频生成：Seedance 生成视频。三项用途分别配置，不跨平台借用火山引擎模型。</p>
    <p className="v2-field-note">Kimi 生成调用统一使用 low 推理档（保留思考），覆盖教学设计、课件文案、讲稿、测验、作业、微课脚本和报告；独立评测保持原策略。每次最多等待5分钟，不自动重试；截断回复不作为完整产物，批量遇到模型接口异常会暂停后续节次，已完成结果保留。</p>
    <label className="v2-label" htmlFor="moma-image-url">图片生成接口</label>
    <input id="moma-image-url" readOnly value="https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/images/generations" />
    <label className="v2-label" htmlFor="moma-video-url">视频创建接口（查询：/任务ID；下载：/任务ID/content）</label>
    <input id="moma-video-url" readOnly value="https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/videos" />
    <p className="v2-field-note">DeepSeek 当前请求名称是 deepseek-v4-pro-fy，旧文档的 deepseek-v4-pro 会返回 404。已保存的旧名称会兼容修正；本次不配置 V4.1 Flash。</p>
    <button className="v2-btn v2-btn-primary" disabled={!ready || busy} onClick={save}>{busy ? '保存中…' : '保存 MoMA 配置'}</button>
    {message && <div role={messageKind === 'error' ? 'alert' : 'status'} aria-live="polite" aria-atomic="true"
      style={{ marginTop: 12, padding: '14px 16px', borderRadius: 10, fontWeight: 600,
        border: `1px solid ${messageKind === 'success' ? '#86c99b' : messageKind === 'error' ? '#e7a0a0' : '#b9c8d8'}`,
        background: messageKind === 'success' ? '#ecf8ef' : messageKind === 'error' ? '#fff0f0' : '#f1f5fa',
        color: messageKind === 'success' ? '#166534' : messageKind === 'error' ? '#991b1b' : '#334155' }}>
      {message}
    </div>}
  </section>;
}
