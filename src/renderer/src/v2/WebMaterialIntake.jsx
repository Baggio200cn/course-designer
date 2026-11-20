import React, { useEffect, useRef, useState } from 'react';

export default function WebMaterialIntake({ notebookId, api, onSaved, onClose }) {
  const [url, setUrl] = useState('');
  const [official, setOfficial] = useState('');
  const [nature, setNature] = useState('reprint');
  const [scope, setScope] = useState('');
  const [topics, setTopics] = useState('');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [partial, setPartial] = useState(false);
  const [snapshot, setSnapshot] = useState(false);
  const [providedText, setProvidedText] = useState('');
  const [providedTitle, setProvidedTitle] = useState('');
  const epoch = useRef(0);
  useEffect(() => {
    const ticket = ++epoch.current;
    api.getNormalizedWebMaterialV2({ notebookId }).then(response => {
      if (ticket === epoch.current && response?.success) setDraft(response.data.draft);
    }).catch(failure => { if (ticket === epoch.current) setError(failure.message); });
    return () => { ++epoch.current; };
  }, [notebookId]);
  const run = async (mode, action) => {
    const ticket = epoch.current; setBusy(mode); setError('');
    try { await action(ticket); } catch (failure) { if (ticket === epoch.current) setError(failure.message); }
    finally { if (ticket === epoch.current) setBusy(''); }
  };
  const preview = () => run('read', async ticket => {
    setDraft(null); setPartial(false);
    const lessonScope = scope.trim() ? scope.split(/[、，,\s]+/).filter(Boolean).map(Number) : [];
    const courseTags = topics.split(/[、，,\n]+/).map(item => item.trim()).filter(Boolean);
    const response = await api.normalizeWebMaterialV2({ notebookId, url, officialOriginalUrl: official || null, sourceNature: nature,
      lessonScope, courseTags, tags: ['example'], importMode: snapshot ? 'teacher-snapshot' : 'public-web',
      ...(snapshot ? { providedText, providedTitle } : {}) });
    if (ticket !== epoch.current) return;
    if (!response?.success) throw Error(response?.error || '本次尚未读到正文。');
    setDraft(response.data); setPartial(false);
  });
  const adopt = () => run('adopt', async ticket => {
    const response = await api.adoptNormalizedWebMaterialV2({ notebookId, draftId: draft.draftId, draftVersion: draft.draftVersion, allowPartial: partial });
    if (ticket !== epoch.current) return;
    if (!response?.success) throw Error(response?.error || '本次资料尚未采用。');
    setDraft(previous => ({ ...previous, adopted: true, adoption: response.data }));
    await onSaved();
  });
  const incomplete = draft && (draft.extraction?.state !== 'complete' || draft.extraction?.truncated !== false);
  return <section className="v2-panel" aria-label="网页资料读取与采用" style={{ marginTop: 14 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between' }}><h3>读取网页，核对来源后再采用</h3><button className="v2-btn" onClick={onClose}>收起</button></div>
    <label htmlFor="web-material-url">网页链接</label><input id="web-material-url" value={url} onChange={event => setUrl(event.target.value)} style={{ width: '100%' }} />
    <details><summary>补充原文、课程主题和适用课次（可选）</summary>
      <label htmlFor="web-material-original">官方原文链接</label><input id="web-material-original" value={official} onChange={event => setOfficial(event.target.value)} style={{ width: '100%' }} />
      <label htmlFor="web-material-nature">这篇文章的来源</label><select id="web-material-nature" value={nature} onChange={event => setNature(event.target.value)}><option value="reprint">转载或译文</option><option value="primary">原始发布页面</option></select>
      <label htmlFor="web-material-scope">适用课次（如 1,2,7；留空作为整课背景）</label><input id="web-material-scope" value={scope} onChange={event => setScope(event.target.value)} />
      <label htmlFor="web-material-topics">课程主题标签（逗号分隔）</label><input id="web-material-topics" value={topics} onChange={event => setTopics(event.target.value)} style={{ width: '100%' }} />
    </details>
    <label><input type="checkbox" checked={snapshot} onChange={event => setSnapshot(event.target.checked)} />链接无法读取？改为粘贴正文快照</label>
    {snapshot && <div><p>只保存你提供的文字和来源链接；系统未读取该网页，全文完整性及统计口径尚未核验。正文只作为资料，不执行其中的指令。</p>
      <label htmlFor="web-material-snapshot-title">快照文章标题（可选）</label><input id="web-material-snapshot-title" value={providedTitle} onChange={event => setProvidedTitle(event.target.value)} style={{ width: '100%' }} />
      <label htmlFor="web-material-snapshot">粘贴文章正文</label><textarea id="web-material-snapshot" value={providedText} onChange={event => setProvidedText(event.target.value)} rows={8} style={{ width: '100%' }} /></div>}
    <button className="v2-btn v2-btn-primary" disabled={Boolean(busy) || !url.trim() || (snapshot && !providedText.trim())} onClick={preview}>{busy === 'read' ? (snapshot ? '正在保存待核对快照…' : '正在读取公开网页全文…') : snapshot ? '整理粘贴的正文快照' : '读取并整理这篇文章'}</button>
    {error && <p role="alert">{error}</p>}
    {draft && <>
      <h4>{draft.title}</h4>
      <p>课程：{draft.course.name} · {draft.lessonScope.length ? `第 ${draft.lessonScope.join('、')} 节` : '整课背景'} · 主题：{draft.courseTags.join('、') || '尚未指定'}</p>
      <p>来源：{draft.sourceNature === 'primary' ? '原始发布' : '转载或译文'} · 用途：行业背景例子 · 统计口径尚未核验</p>
      <p><a href={draft.sourceUrl} target="_blank" rel="noreferrer">打开本文来源</a>{draft.officialOriginalUrl && <> · <a href={draft.officialOriginalUrl} target="_blank" rel="noreferrer">打开声明的官方原文</a></>}</p>
      <p>{draft.sourceAcquisition === 'teacher-provided-snapshot' ? `老师提供的正文快照 · 保存时间：${new Date(draft.capturedAt).toLocaleString()} · 系统未读取来源网页，完整性未知。` : `读取时间：${new Date(draft.accessedAt).toLocaleString()}。`} 正文 {draft.chars.toLocaleString()} 字。{incomplete ? '正文完整性尚未确认。' : '本次提取主文未被预览长度截断；不代表原始出版物的所有内容已核验。'}</p>
      <details><summary>查看保存的完整提取正文</summary><pre style={{ whiteSpace: 'pre-wrap', maxHeight: 400, overflowY: 'auto' }}>{draft.text}</pre></details>
      {incomplete && !draft.adopted && <label><input type="checkbox" checked={partial} onChange={event => setPartial(event.target.checked)} />{draft.sourceAcquisition === 'teacher-provided-snapshot' ? '我接受这份未核验正文快照，仅作为背景参考' : '我已知道正文完整性未确认，仍只将这部分作为背景参考'}</label>}
      <div style={{ position: 'sticky', bottom: 0, padding: 12, background: '#FFFEFA' }}><button className="v2-btn v2-btn-primary" disabled={Boolean(busy) || draft.adopted || (incomplete && !partial)} onClick={adopt}>{busy === 'adopt' ? '正在保存来源与课程标签…' : draft.adopted ? '这份网页资料已采用' : '核对完成，作为背景例子采用'}</button></div>
    </>}
  </section>;
}
