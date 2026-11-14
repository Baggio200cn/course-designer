import React, { useEffect, useState } from 'react';
import useUnsavedWork from './useUnsavedWork';
const stages = { design: '教学设计', lecture: '讲稿', quiz: '测验', homework: '作业' };
export default function CourseDeliveryHistory({ api, notebookId, leaveGuard }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(null), [destination, setDestination] = useState(''), [note, setNote] = useState('');
  const [kind, setKind] = useState('handoff'), [confirmed, setConfirmed] = useState(false), [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const canLeave = useUnsavedWork({ leaveGuard, busy: saving,
    dirty: !!editing && !!(destination || note || confirmed || kind !== 'handoff') });
  useEffect(() => {
    let live = true; setData(null); setError('');
    api.courseDeliveryHistoryV2({ notebookId }).then(r => {
      if (!r?.success) throw Error(r?.error || '读取交付记录失败');
      if (live) setData(r.data);
    }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, notebookId, reload]);
  async function save(e) {
    e.preventDefault(); if (saving) return;
    setSaving(true); setError('');
    try {
      const r = await api.courseDeliveryHandoffV2({ notebookId, packageId: editing.id,
        expectedSequence: editing.events.at(-1)?.sequence || 0, destination, note, kind, confirmed });
      if (!r?.success) throw Error(r?.error || '交接记录保存失败');
      setEditing(null); setSaved('交接记录已保存。可在下方查看；不需要重复提交。'); setReload(x => x + 1);
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }
  return <section className="school-assets" aria-label="导出与交付记录">
    <h3>导出与交付记录</h3>
    <p>查看已导出的文件包，并记录交给了谁、何时交接。</p>
    {error && <p role="alert">{error}</p>}
    {saved && <p role="status">{saved}</p>}
    {!data && !error && <p role="status">正在读取交付记录…</p>}
    <button type="button" className="wb-btn" disabled={saving || !!editing} onClick={() => setReload(x => x + 1)}>刷新交付记录</button>
    {data && <><details><summary>记录范围</summary><p>{data.note}</p></details>{!data.items.length && <p>这里还没有导出记录；旧文件仍可在对应课程环节查看。</p>}
      {data.items.map(p => <article key={p.id} className="course-review-card">
        <h4>{stages[p.stage]} · 第 {p.items.map(i => i.lessonNumber).join('、')} 节</h4>
        <p>文件包已生成 · {new Date(p.createdAt).toLocaleString()} · {p.filename}</p>
        <p>接收方验收：尚未取得独立凭据</p>
        <details><summary>导出版本与文件校验</summary>
          <p>文件校验值：{p.sha256}</p><p>文件大小：{p.byteLength} 字节</p>
          {p.items.map(i => <p key={i.lessonNumber}>第 {i.lessonNumber} 节 · 记录 {i.artifactId} · 版本 {i.version} · 上游版本 {i.sourceVersion}</p>)}
        </details>
        {p.events.length > 0 && <details open><summary>老师登记的交接记录（{p.events.length} 条）</summary>
          {p.events.map(e => <div key={e.sequence}><p>{e.kind === 'correction' ? '更正说明' : '交接登记'} · {new Date(e.recordedAt).toLocaleString()} · 接收方：{e.destination}</p><p style={{ whiteSpace: 'pre-wrap' }}>{e.note}</p></div>)}
        </details>}
        <button type="button" className="wb-btn" disabled={saving || !!editing} onClick={() => { setEditing(p); setDestination(''); setNote(''); setKind('handoff'); setConfirmed(false); setError(''); setSaved(''); }}>登记交接或更正</button>
        {editing?.id === p.id && <form onSubmit={save}>
          <label htmlFor={`delivery-kind-${p.id}`}>记录类型</label><select id={`delivery-kind-${p.id}`} disabled={saving} value={kind} onChange={e => setKind(e.target.value)}><option value="handoff">登记实际交接</option>{p.events.length > 0 && <option value="correction">补充更正（保留原记录）</option>}</select>
          <label>接收方或教学平台<input required maxLength={200} disabled={saving} value={destination} onChange={e => setDestination(e.target.value)} /></label>
          <label>实际交接时间、方式及说明<textarea required maxLength={2000} disabled={saving} value={note} onChange={e => setNote(e.target.value)} /></label>
          <label className="school-assets-consent"><input type="checkbox" required disabled={saving} checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />这是我对实际交接情况的记录，不是系统替接收方确认验收。</label>
          <div className="school-assets-actions"><button className="wb-btn" type="submit" disabled={saving || !confirmed || !destination.trim() || !note.trim()}>{saving ? '正在保存…' : '保存交接记录'}</button><button className="wb-btn" type="button" disabled={saving} onClick={() => { if (canLeave()) setEditing(null); }}>取消</button></div>
        </form>}
      </article>)}
    </>}
  </section>;
}
