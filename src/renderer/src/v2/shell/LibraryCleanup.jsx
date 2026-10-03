/**
 * LibraryCleanup.jsx — 课程库「清理历史文件」弹窗（2026-10-04 老师选方案 A：清单 → 老师确认 → 回收站 7 天可恢复 → 到期清空）
 *   规则在服务器（services/library-cleanup.service），这里只展示与确认：
 *   ① 课程库旧版本（同节同类型只留最新）② 废图（当前课件不用、不在最近 2 个版本、超过 7 天）；可逐项取消勾选；
 *   回收站批次列表 + 整批恢复。
 */
import React from 'react';
import { createPortal } from 'react-dom';

const api = typeof window !== 'undefined' ? window.electronAPI : null;
const mb = (b) => { const m = (Number(b) || 0) / 1048576; return m >= 1024 ? `${(m / 1024).toFixed(1)} GB` : m >= 1 ? `${m.toFixed(1)} MB` : `${Math.max(1, Math.round((Number(b) || 0) / 1024))} KB`; };
const day = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? `${new Date(t).getMonth() + 1}月${new Date(t).getDate()}日` : ''; };

function Group({ title, hint, items, picked, setPicked }) {
  const [open, setOpen] = React.useState(false);
  if (!items.length) return <div style={{ fontSize: 13, color: '#64748B', margin: '6px 0' }}>{title}：没有</div>;
  const on = items.filter((f) => picked.has(f.rel));
  const all = on.length === items.length;
  const toggleAll = () => setPicked((prev) => { const n = new Set(prev); items.forEach((f) => (all ? n.delete(f.rel) : n.add(f.rel))); return n; });
  return (
    <div style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: '8px 10px', margin: '8px 0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input type="checkbox" checked={all} onChange={toggleAll} />
        <strong style={{ fontSize: 14 }}>{title}</strong>
        <span style={{ fontSize: 12, color: '#475569' }}>已勾 {on.length}/{items.length} 个 · {mb(on.reduce((s, f) => s + f.size, 0))}</span>
        <button type="button" className="v2-btn v2-btn-xs" style={{ marginLeft: 'auto' }} onClick={() => setOpen(!open)}>{open ? '收起清单' : '查看清单'}</button>
      </div>
      <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>{hint}</div>
      {open ? (
        <div style={{ maxHeight: 220, overflow: 'auto', marginTop: 6, fontSize: 12 }}>
          {items.map((f) => (
            <label key={f.rel} style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '2px 0' }}>
              <input type="checkbox" checked={picked.has(f.rel)} onChange={() => setPicked((prev) => { const n = new Set(prev); if (n.has(f.rel)) n.delete(f.rel); else n.add(f.rel); return n; })} />
              <span style={{ flex: 1, wordBreak: 'break-all' }}>{f.rel}</span>
              <span style={{ color: '#94A3B8' }}>{mb(f.size)} · {day(new Date(f.mtime).toISOString())}</span>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function LibraryCleanup({ notebookId, onClose }) {
  const [data, setData] = React.useState(null);
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [picked, setPicked] = React.useState(new Set());
  const [done, setDone] = React.useState('');
  const load = React.useCallback(async () => {
    setErr('');
    try {
      const r = await api.libraryCleanupScanV2({ notebookId });
      if (!r || !r.success) { setErr((r && r.error) || '读取失败'); return; }
      setData(r.data);
      setPicked(new Set([...(r.data.oldVersions || []), ...(r.data.unusedImages || [])].map((f) => f.rel)));
    } catch (e) { setErr(e.message || String(e)); }
  }, [notebookId]);
  React.useEffect(() => { load(); }, [load]);

  const apply = async () => {
    const rels = [...picked];
    if (!rels.length) return;
    if (!window.confirm(`把勾选的 ${rels.length} 个历史文件移进回收站？\n\n${data.keepDays} 天内可以整批恢复，到期后服务器自动彻底删除。`)) return;
    setBusy(true);
    try {
      const r = await api.libraryCleanupApplyV2({ notebookId, rels });
      if (!r || !r.success) setErr((r && r.error) || '清理失败');
      else { setDone(`已移入回收站 ${r.data.moved} 个，腾出 ${mb(r.data.bytes)}（${data.keepDays} 天内可恢复）`); await load(); }
    } finally { setBusy(false); }
  };
  const restore = async (batch) => {
    if (!window.confirm('把这一批文件全部恢复到原位置？')) return;
    setBusy(true);
    try { const r = await api.libraryRecycleRestoreV2({ notebookId, batch }); if (r && r.success) { setDone(`已恢复 ${r.data.restored} 个文件`); await load(); } else setErr((r && r.error) || '恢复失败'); }
    finally { setBusy(false); }
  };

  const body = (
    <div className="v2-modal-mask" data-testid="library-cleanup" style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: '#fff', borderRadius: 12, width: 'min(720px, 94vw)', maxHeight: '88vh', overflow: 'auto', padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
          <strong style={{ fontSize: 17 }}>🧹 清理历史文件</strong>
          <button type="button" className="v2-btn v2-btn-xs" style={{ marginLeft: 'auto' }} onClick={onClose}>关闭</button>
        </div>
        <div style={{ fontSize: 13, color: '#475569' }}>只列系统判定为「历史」的文件；你自己上传的课程资料永远不在清单里。确认后先进回收站，{data ? data.keepDays : 7} 天内可恢复。</div>
        {err ? <div role="alert" style={{ color: '#B91C1C', margin: '8px 0' }}>⛔ {err}</div> : null}
        {done ? <div style={{ color: '#166534', margin: '8px 0' }}>✅ {done}</div> : null}
        {!data && !err ? <div style={{ margin: '12px 0' }}>正在计算…</div> : null}
        {data ? (
          <>
            <div style={{ margin: '10px 0 4px', fontSize: 14 }}>可清理 <b>{data.count}</b> 个，共 <b>{mb(data.bytes)}</b></div>
            <Group title="课程库旧版本" hint="同一节、同一种文件只保留最新的一份；标题改过后留下的旧文件" items={data.oldVersions || []} picked={picked} setPicked={setPicked} />
            <Group title="配图废图" hint={`当前课件没有任何一页在用、也不在该页最近 ${data.keepVersions} 个版本里、生成超过 ${data.imageMinAgeDays} 天`} items={data.unusedImages || []} picked={picked} setPicked={setPicked} />
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button type="button" className="v2-btn v2-btn-primary" data-testid="library-cleanup-apply" disabled={busy || !picked.size} onClick={apply}>移入回收站（{picked.size} 个）</button>
            </div>
            <div style={{ marginTop: 16, borderTop: '1px solid #E2E8F0', paddingTop: 10 }}>
              <strong style={{ fontSize: 14 }}>回收站</strong>
              {(data.recycle || []).length ? (data.recycle || []).map((b) => (
                <div key={b.batch} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, margin: '6px 0' }}>
                  <span>{day(b.at)} 清理的 {b.count} 个 · {mb(b.bytes)} · {day(b.expiresAt)} 自动彻底删除</span>
                  <button type="button" className="v2-btn v2-btn-xs" style={{ marginLeft: 'auto' }} disabled={busy} onClick={() => restore(b.batch)}>整批恢复</button>
                </div>
              )) : <div style={{ fontSize: 13, color: '#64748B', marginTop: 4 }}>空</div>}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(body, document.body) : body;
}
