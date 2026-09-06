/**
 * ImportReplace.jsx — 「已有文件？导入替代生成」弹窗（v4.8 第④批 · 老师拍板 C 方案 · 2026-09-06）
 *
 * 课件：老师的 .pptx → v2:importPptOutline（逐页文字 → 页骨架 → 同一确认入口，标"老师导入"）。
 * 教学设计 / 讲稿：这两个环节页面里早有导入区，这里只指路，不再造第二个入口。
 */
import React, { useState } from 'react';

const GUIDE = {
  design: { title: '教学设计已有文件？', body: '本页下方单节区有「导入并结构化」：把你的教案（Word / 粘贴正文）放进去，AI 忠实结构化成本节设计，不另生成。' },
  lecture: { title: '讲稿已有文件？', body: '本页 ⑥「导入」区支持 Word / 文本讲稿导入，导入后即可标最终版并确认。' },
};

async function fileToPayload(file) {
  // ≤20MB 走 base64；更大：Web 端先流式上传拿服务器路径，桌面端用 File.path（与 file-ingest 同一护栏）
  if (file.size <= 20 * 1024 * 1024) {
    const base64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = rej; fr.readAsDataURL(file); });
    return { base64 };
  }
  let diskPath = String(file.path || '');
  if (!diskPath && typeof window !== 'undefined' && window.__YUKE_WEB__) {
    const base = window.__YUKE_WEB__.base || '/yuke';
    const up = await fetch(base + '/api/upload?name=' + encodeURIComponent(file.name), { method: 'POST', credentials: 'include', body: file });
    const uj = await up.json().catch(() => null);
    if (!up.ok || !uj || !uj.path) throw new Error(`大文件上传失败：${(uj && uj.error) || ('HTTP ' + up.status)}`);
    diskPath = uj.path;
  }
  if (!diskPath) throw new Error('文件超过 20MB 且拿不到磁盘路径，请先压缩');
  return { filePath: diskPath };
}

export default function ImportReplace({ api, notebookId, stage, lessons = [], templateKey = 'magazine_editorial', onClose, onDone }) {
  const [lessonNumber, setLessonNumber] = useState(lessons[0]?.lessonNumber || 1);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const submit = async () => {
    if (!file) { setMsg('先选一个 .pptx 文件'); return; }
    setBusy(true); setMsg('正在读取课件并导入…');
    try {
      const p = await fileToPayload(file);
      const r = await api.importPptOutlineV2({ notebookId, lessonNumber: Number(lessonNumber), filename: file.name, templateKey, ...p });
      if (!r?.success) { setMsg(`导入失败：${r.error || '未知'}`); return; }
      setMsg(`✅ 已导入第 ${r.data.lessonNumber} 节课件：${r.data.slideCount} 页，已确认并标记「老师导入」。`);
      if (onDone) await onDone(r.data);
    } catch (e) { setMsg(`导入失败：${e?.message || e}`); }
    finally { setBusy(false); }
  };

  if (stage !== 'ppt') {
    const g = GUIDE[stage] || { title: '导入替代生成', body: '本环节暂无导入入口。' };
    return (
      <div className="v2-modal-mask" data-testid="v48-import-mask">
        <div className="v2-modal v48-import" data-testid="v48-import">
          <div className="v48-goal-head"><div><h3>{g.title}</h3><p>{g.body}</p></div><button type="button" className="v2-btn v2-btn-xs" onClick={onClose}>知道了</button></div>
        </div>
      </div>
    );
  }
  return (
    <div className="v2-modal-mask" data-testid="v48-import-mask">
      <div className="v2-modal v48-import" data-testid="v48-import">
        <div className="v48-goal-head">
          <div><h3>导入我的课件，替代 AI 生成</h3><p>只提取每页文字做骨架（不搬图片）；导入即确认，标记「老师导入」，下游讲稿照常基于它逐页生成。</p></div>
          {!busy ? <button type="button" className="v2-btn v2-btn-xs" onClick={onClose}>关闭</button> : null}
        </div>
        <label className="v2-label">这份课件属于第几节</label>
        <select value={lessonNumber} onChange={(e) => setLessonNumber(Number(e.target.value))} data-testid="v48-import-lesson">
          {lessons.length ? lessons.map((l) => <option key={l.lessonNumber} value={l.lessonNumber}>第 {l.lessonNumber} 节{l.topic ? ` · ${l.topic}` : ''}</option>) : <option value={1}>第 1 节</option>}
        </select>
        <label className="v2-label" style={{ marginTop: 10 }}>课件文件（.pptx）</label>
        <input type="file" accept=".pptx" data-testid="v48-import-file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <div className="v48-goal-foot">
          <span>{msg || '导入后仍可在本页逐页修改、配图或重新生成。'}</span>
          <button type="button" className="v2-btn v2-btn-primary" data-testid="v48-import-go" disabled={busy || !file} onClick={submit}>{busy ? '导入中…' : '导入并确认 →'}</button>
        </div>
      </div>
    </div>
  );
}
