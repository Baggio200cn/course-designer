/**
 * CourseLibraryShelf — 课程库"档案柜"（2026-08-08 画布式备课空间右栏）
 *
 * 老师拍板方案A：整页都是投放区、丢到哪都进素材池。因此本组件**没有任何上传入口**，
 * 外观做成"档案柜"——它是成品陈列区，不是投料口；拖拽经过时由父组件盖灰色遮罩提示。
 *
 * 数据按**磁盘实况**显示（不是数据库里的产物清单），与已确认产物对账出三种状态：
 *   ✓已归档   —— 系统确认时自动写盘的成品
 *   外部文件   —— 老师自己放进目录的（可一键转入素材池，走正常 ingest，不进产物链）
 *   文件缺失   —— 确认过但磁盘上没有（老师删了/改名了）→ 可重新归档，删除不算事故
 */
import React, { useCallback, useEffect, useState } from 'react';
import { parseBase64ToText, autoClassify } from './file-ingest';

function fmtSize(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

export default function CourseLibraryShelf({ api, selectedNotebookId, dragging, onImportToPool }) {
  const [lib, setLib] = useState(null);
  const [tip, setTip] = useState('');
  const [busyPath, setBusyPath] = useState('');

  const refresh = useCallback(async () => {
    if (!selectedNotebookId || typeof api?.listCourseLibraryV2 !== 'function') return;
    const r = await api.listCourseLibraryV2({ notebookId: selectedNotebookId });
    if (r?.success) setLib(r.data);
    else setTip('读取课程库失败：' + (r?.error || '未知'));
  }, [selectedNotebookId, api]);
  useEffect(() => { refresh(); }, [refresh]);

  const act = async (label, fn) => {
    setTip('');
    const r = await fn();
    if (r?.success === false) setTip(`${label}失败：${r.error || '未知'}`);
    return r;
  };

  const importToPool = async (f) => {
    setBusyPath(f.path);
    setTip('');
    try {
      const r = await api.readLibraryFileBase64V2({ path: f.path });
      if (!r?.success) { setTip('读取失败：' + (r?.error || '未知')); return; }
      const parsed = await parseBase64ToText(r.data.fileName, r.data.base64, api);
      if (!parsed.ok) { setTip(parsed.error); return; }
      if (String(parsed.text || '').trim().length < 20) {
        setTip(`「${r.data.fileName}」读不到文字（扫描件 PDF 请改传 Word 版）`);
        return;
      }
      const cls = autoClassify(r.data.fileName);
      if (typeof onImportToPool === 'function') {
        await onImportToPool({
          id: `m_${Date.now()}_lib`,
          fileName: r.data.fileName,
          relPath: '',
          kind: cls.kind,
          tags: cls.tags,
          autoTagged: cls.auto,
          text: parsed.text,
          chars: parsed.text.length,
          uploadedAt: new Date().toISOString(),
        });
        setTip(`✅ 「${r.data.fileName}」已转入素材池（原文件仍留在课程库）`);
      }
    } finally { setBusyPath(''); }
  };

  if (!lib) return null;
  const total = (lib.stages || []).reduce((a, s) => a + s.files.length, 0);

  return (
    <div className="v2-panel" style={{ position: 'relative', background: '#FBFAF7', border: '1px solid #E7E0D2' }}>
      {/* 拖拽经过时的灰罩：这是"档案柜"，不收上传（方案A 防误投的关键一层） */}
      {dragging ? (
        <div style={{
          position: 'absolute', inset: 0, zIndex: 5, borderRadius: 8,
          background: 'rgba(100,116,139,.55)', display: 'flex', alignItems: 'center',
          justifyContent: 'center', textAlign: 'center', padding: 16,
        }}>
          <div style={{ color: '#fff', fontSize: 13, lineHeight: 1.8 }}>
            🗄 课程库是成品区，不收上传文件<br />松手后文件将放入左侧<b>素材池</b>
          </div>
        </div>
      ) : null}

      <div className="v2-panel-head">
        <h3>🗄 课程库</h3>
        <span className="v2-hint">{total} 份成品 · 按磁盘实况显示</span>
        <button className="yk-mini-btn" onClick={refresh} title="重新读取磁盘">🔄</button>
      </div>
      <div className="v2-hint" style={{ fontSize: 11, marginBottom: 6 }}>
        每个阶段点「确认」后成品自动存到这里；文件随便删（进回收站），删了不影响系统内产物。
      </div>
      {tip ? (
        <div style={{
          fontSize: 12, padding: '6px 8px', borderRadius: 6, marginBottom: 6, lineHeight: 1.7,
          background: tip.startsWith('✅') ? '#F0FDF4' : '#FEF2F2',
          border: '1px solid ' + (tip.startsWith('✅') ? '#6EE7B7' : '#FCA5A5'),
          color: tip.startsWith('✅') ? '#065F46' : '#991B1B',
        }}>{tip}</div>
      ) : null}

      {(lib.stages || []).map((s) => (
        <div key={s.stage} style={{ marginBottom: 8, border: '1px solid #EDE8DC', borderRadius: 6, background: '#fff' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px',
            borderBottom: s.files.length || s.missing.length ? '1px solid #F1EDE3' : 'none',
          }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#57534E', flex: 1 }}>{s.dirName}</span>
            <span className="v2-hint" style={{ fontSize: 11 }}>{s.files.length ? `${s.files.length} 份` : '空'}</span>
            <button className="yk-mini-btn" title="在文件管理器打开"
              onClick={() => act('打开', () => api.openCourseFolderV2({ notebookId: selectedNotebookId, stage: s.stage }))}>📂</button>
          </div>
          {s.files.map((f) => (
            <div key={f.path} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', fontSize: 12 }}>
              <span style={{
                flexShrink: 0, fontSize: 10, padding: '1px 6px', borderRadius: 8,
                background: f.archived ? '#ECFDF5' : (f.external ? '#FFF7ED' : '#F1F5F9'),
                border: '1px solid ' + (f.archived ? '#6EE7B7' : (f.external ? '#FDBA74' : '#CBD5E1')),
                color: f.archived ? '#047857' : (f.external ? '#9A3412' : '#64748B'),
              }}>{f.archived ? '✓已归档' : (f.external ? '外部文件' : '素材')}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={`${f.name} · ${fmtSize(f.size)}`}>{f.name}</span>
              <button className="yk-mini-btn" title="打开"
                onClick={() => act('打开', () => api.openLibraryFileV2({ path: f.path }))}>打开</button>
              {f.external ? (
                <button className="yk-mini-btn" title="读取内容并加入左侧素材池（原文件不动）"
                  disabled={busyPath === f.path}
                  onClick={() => importToPool(f)}>{busyPath === f.path ? '⏳' : '→素材池'}</button>
              ) : null}
              <button className="yk-mini-btn" title="删除（进回收站，可恢复）"
                onClick={async () => {
                  const r = await act('删除', () => api.deleteLibraryFileV2({ path: f.path }));
                  if (r?.success) refresh();
                }}>🗑</button>
            </div>
          ))}
          {s.missing.map((m) => (
            <div key={m.artifactId + m.fileName} style={{
              display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px',
              fontSize: 12, color: '#B45309', background: '#FFFBEB',
            }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={m.fileName}>⚠ {m.fileName} —— 已确认但文件缺失</span>
              <button className="yk-mini-btn" title="从系统内产物重新生成这份文件"
                onClick={async () => {
                  const r = await act('重新归档', () => api.rearchiveArtifactV2({
                    notebookId: selectedNotebookId, stage: s.stage, artifactId: m.artifactId,
                  }));
                  if (r?.success) refresh();
                }}>重新归档</button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
