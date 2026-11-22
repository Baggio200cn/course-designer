import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { expandDataTransfer, fileToParserPayload } from './file-ingest';

const labels = { queued: '排队中', running: '正在读取', ready: '可读内容已处理', failed: '需要重试' };

export function SourceLink({ filePath, sourceUrl, children }) {
  const safeUrl = /^https?:\/\//i.test(sourceUrl || '') ? sourceUrl : '';
  const href = filePath && window.__YUKE_WEB__ ? (window.__YUKE_WEB__.base || '/yuke') + '/files?p='
    + encodeURIComponent(filePath) + '&dl=1' : safeUrl;
  return href ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : children;
}

export default function PreparationSourceReading({ api, notebookId, panel, onChange }) {
  const [rows, setRows] = useState([]);
  const [operations, setOperations] = useState([]);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const [showUrl, setShowUrl] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const baseline = useRef(null);
  const refreshRef = useRef(null);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    let alive = true, busy = false;
    async function refresh() {
      if (busy) return;
      busy = true;
      try {
        const result = await api.getPreparationSourcesV2({ notebookId });
        if (!alive || !result?.success) return;
        setRows(result.data);
        const completed = result.data.filter(item => item.state === 'ready').map(item => item.id).join(',');
        if (baseline.current !== null && baseline.current !== completed) onChange();
        baseline.current = completed;
      } finally { busy = false; }
    }
    refreshRef.current = () => refresh().catch(() => {});
    api.startPreparationSourcesV2({ notebookId }).then(result => {
      if (alive && !result?.success) setError(result?.error || '暂时无法登记现有资料。');
    }).catch(error => { if (alive) setError(error.message); }).finally(() => refreshRef.current?.());
    const timer = setInterval(() => refreshRef.current?.(), 2500);
    return () => { alive = false; clearInterval(timer); };
  }, [api, notebookId, onChange]);

  async function startFile(file, operation) {
    setOperations(list => [...list.filter(item => item.id !== operation), { id: operation, file }]);
    try {
      const payload = await fileToParserPayload(file, { preserveOriginal: true });
      if (!payload.ok || !payload.filePath) throw Error(payload.error || '文件未取得上传回执。');
      const r = await api.startPreparationSourcesV2({ notebookId, name: file.name,
        relPath: file.webkitRelativePath || file.yukeRelativePath, filePath: payload.filePath });
      if (!r?.success) throw Error(r?.error || '暂时无法登记这份资料。');
      setOperations(list => list.filter(item => item.id !== operation));
      await refreshRef.current?.();
    } catch (e) {
      setOperations(list => list.map(item => item.id === operation ? { ...item, error: e.message } : item));
    }
  }

  async function filesSelected(event) {
    const files = [...event.target.files];
    event.target.value = '';
    submitFiles(files);
  }

  function submitFiles(files) {
    queue.current = queue.current.catch(() => {}).then(async () => {
      for (const file of files) await startFile(file, crypto.randomUUID());
    });
  }

  async function submitUrl() {
    if (!url.trim()) return;
    setError('');
    try {
      const r = await api.startPreparationSourcesV2({ notebookId, sourceUrl: url.trim() });
      if (!r?.success) throw Error(r?.error || '网址未登记。');
      setUrl(''); setShowUrl(false); await refreshRef.current?.();
    } catch (e) { setError(e.message); }
  }

  async function retry(sourceId, text) {
    try {
      const r = await api.retryPreparationSourceV2({ notebookId, sourceId, snapshot: text });
      if (!r?.success) throw Error(r?.error || '未能重试这项资料。');
      setSnapshot(null);
      await refreshRef.current?.();
    } catch (e) { setError(e.message); }
  }

  return <>
    <div className="yk-conversation-attachment" onDragOver={event => event.preventDefault()} onDrop={async event => {
      event.preventDefault(); event.stopPropagation();
      try {
        const { files } = await expandDataTransfer(event.dataTransfer, { includeFolderImages: true });
        submitFiles(files);
      } catch (e) { setError(e.message); }
    }}>
      <label className="v2-btn">添加文件或图片<input aria-label="添加文件或图片" type="file" multiple onChange={filesSelected} /></label>
      <label className="v2-btn">添加文件夹<input aria-label="添加文件夹" type="file" webkitdirectory="" directory="" onChange={filesSelected} /></label>
      <button type="button" className="v2-btn" onClick={() => setShowUrl(value => !value)}>添加网址</button>
      {showUrl && <div><input aria-label="网页地址" type="url" value={url} onChange={event => setUrl(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); submitUrl(); } }} />
        <button type="button" className="v2-btn" onClick={submitUrl}>读取网址</button></div>}
    </div>
    {panel && createPortal(<section className="yk-conversation-card" aria-label="资料读取进度">
      <h3>资料读取进度</h3>
      {error && <p role="alert">{error}</p>}
      {!rows.length && !operations.length && <p>添加资料后，助手会在后台分批读取。</p>}
      {operations.map(operation => <div key={operation.id}>
        <p>{operation.file.webkitRelativePath || operation.file.name} · {operation.error || '正在上传'}</p>
        {operation.error && <button type="button" onClick={() => startFile(operation.file, operation.id)}>重试上传</button>}
      </div>)}
      {rows.map(row => <details key={row.id}>
        <summary>{row.relPath || row.name} · {labels[row.state] || row.state}{row.total > 0 && ' · ' + row.completed + '/' + row.total + ' 个片段'}
          {row.images > 0 && ' · 图片 ' + row.imagesRead + '/' + row.images}</summary>
        <p><SourceLink {...row}>查看原件</SourceLink>{row.accessedAt && ' · 读取于 ' + new Date(row.accessedAt).toLocaleString()}</p>
        {row.error && <p role="alert">{row.error}</p>}
        {row.issues?.map(issue => <p key={issue}>{issue}</p>)}
        {row.state === 'failed' && <>
          <button type="button" onClick={() => retry(row.id)}>只重试这项</button>
          {row.sourceUrl && <button type="button" onClick={() => setSnapshot({ id: row.id, text: '' })}>粘贴正文快照</button>}
          {snapshot?.id === row.id && <div>
            <textarea aria-label="网页正文快照" maxLength={500000} value={snapshot.text}
              onChange={event => setSnapshot({ id: row.id, text: event.target.value })} />
            <button type="button" disabled={!snapshot.text.trim()} onClick={() => retry(row.id, snapshot.text)}>读取快照</button>
          </div>}
        </>}
        {row.citations.map((citation, i) => <blockquote key={i}>{citation.locator} · {citation.excerpt}</blockquote>)}
      </details>)}
    </section>, panel)}
  </>;
}
