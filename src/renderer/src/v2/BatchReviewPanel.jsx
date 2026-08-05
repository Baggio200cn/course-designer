/**
 * BatchReviewPanel — 批量复核面板（2026-08-05 老师需求）
 *
 * 老师原话：「批量的每一个阶段的预览功能要加强，否则如何确认什么地方进行修改、
 *            哪些文件可以确认没问题」
 * 以及追问：「如果输出后机器认为合格的，老师不满意，如何处理补救？」
 *
 * 设计：
 *   ① 系统先标（✅通过 / ⚠待看 / ❌有问题）——老师只精读被标的，不用逐份读 23 份；
 *   ② 每份可展开看问题明细 + 预览 + 导出；
 *   ③ **机器判 ok 也能点「不满意」**——这是老师顾虑的正解：机器标准 ≠ 老师标准；
 *   ④ 不满意时点选原因（不写作文）→ 进否决台账 → 同类 2 次进 rubric 候选、3 次进永久考题；
 *   ⑤ ⚠/❌ 允许强制确认通过（老师有最终判断权），但**留痕**（H10 教训：force accept 不能无声）。
 */
import React, { useState, useEffect, useCallback } from 'react';

const STATUS_META = {
  ok:   { icon: '✅', label: '通过', color: '#16a34a', bg: '#f0fdf4' },
  warn: { icon: '⚠',  label: '待看', color: '#b45309', bg: '#fffbeb' },
  bad:  { icon: '❌', label: '有问题', color: '#dc2626', bg: '#fef2f2' },
};

const REASON_LABELS = {
  'case-too-generic':   '案例太泛，没有具体品牌/人物',
  'practice-unclear':   '实操环节说不清做什么、交什么',
  'not-match-standard': '内容和我的课标对不上',
  'hours-unreasonable': '学时/时间分配不合理',
  'ideological-stiff':  '思政部分生硬',
  'other':              '其他',
};

export default function BatchReviewPanel({
  notebookId, stage = 'design', stageLabel = '教学设计', api,
  onPreviewLesson, onExportLesson, onExportAll, onRegenerateWithInstruction,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(null);      // 展开明细的 lessonNumber
  const [rejecting, setRejecting] = useState(null);    // 正在填不满意原因的 item
  const [pickedReasons, setPickedReasons] = useState([]);
  const [note, setNote] = useState('');
  const [instruction, setInstruction] = useState('');
  const [exporting, setExporting] = useState(false);
  const [wsRoot, setWsRoot] = useState('');

  const load = useCallback(async () => {
    if (!notebookId || typeof api?.reviewStageBatchV2 !== 'function') return;
    setLoading(true);
    try {
      const r = await api.reviewStageBatchV2({ notebookId, stage });
      if (r?.success) setData(r.data);
    } finally { setLoading(false); }
  }, [notebookId, stage, api]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (typeof api?.getWorkspaceRootV2 !== 'function') return;
    api.getWorkspaceRootV2().then((r) => { if (r?.success) setWsRoot(r.data.root); }).catch(() => {});
  }, [api]);

  /** 批量导出到工作目录（老师：每阶段测完要把真实内容下载下来审核） */
  const doBatchExport = async () => {
    if (typeof api?.batchExportStageV2 !== 'function') return;
    setExporting(true);
    try {
      const r = await api.batchExportStageV2({ notebookId, stage });
      if (!r?.success) { window.alert(`导出失败：${r?.error || '未知'}`); return; }
      const { dir, done, total } = r.data;
      const failed = total - done;
      window.alert(
        `已导出 ${done}/${total} 份到：
${dir}

` +
        (failed ? `⚠ ${failed} 份失败，详见控制台。

` : '') +
        '文件名带课次序号，在文件管理器里按名称排序即按课次顺序。'
      );
      if (typeof api?.openCourseFolderV2 === 'function') {
        await api.openCourseFolderV2({ notebookId, stage });
      }
    } finally { setExporting(false); }
  };

  const submitReject = async (item) => {
    const r = await api.rejectArtifactV2({
      notebookId, stage,
      lessonNumber: item.lessonNumber,
      artifactId: item.artifactId,
      machineStatus: item.status,          // 关键：记录机器当时怎么判的
      reasons: pickedReasons,
      note,
    });
    setRejecting(null); setPickedReasons([]); setNote('');
    if (r?.success) {
      const esc = r.data?.escalate || [];
      const hit = esc.find((e) => pickedReasons.includes(e.reason));
      if (hit) {
        window.alert(
          `已记录。\n\n「${REASON_LABELS[hit.reason]}」已累计 ${hit.count} 次 → ` +
          (hit.action === 'eval-case'
            ? '将进入永久考题，以后每晚自动检查这一项。'
            : '已进入评分卡候选，再出现 1 次将成为永久考题。')
        );
      }
      load();
    }
  };

  if (!data) {
    return (
      <div className="v2-panel">
        <div className="v2-panel-head">
          <h3>📋 {stageLabel} · 批量复核</h3>
          <span className="v2-hint">{loading ? '正在质检…' : '暂无可复核的产物'}</span>
        </div>
      </div>
    );
  }

  const { items = [], summary = {}, rejects = [] } = data;
  const rejectedSet = new Set(rejects.map((r) => r.lessonNumber));

  return (
    <div className="v2-panel">
      <div className="v2-panel-head">
        <h3>📋 {stageLabel} · 批量复核（{summary.total} 节）</h3>
        <span className="v2-hint">
          <span style={{ color: '#16a34a' }}>✅ 通过 {summary.ok}</span>
          {' · '}<span style={{ color: '#b45309' }}>⚠ 待看 {summary.warn}</span>
          {' · '}<span style={{ color: '#dc2626' }}>❌ 有问题 {summary.bad}</span>
        </span>
      </div>

      <div className="v2-status-box">
        <span>怎么用</span>
        <strong>
          系统已做确定性检查，<b>优先看 ❌ 和 ⚠ 的几份</b>，✅ 的抽查即可。
          <br />
          <span style={{ color: '#0369a1' }}>
            ⚠ 机器判「通过」不等于你满意——任何一份你觉得不行，都可以点「不满意」，
            我们会记下原因，同样的毛病以后自动拦。
          </span>
        </strong>
      </div>

      {wsRoot ? (
        <div className="v2-hint" style={{ fontSize: 11, marginTop: 4 }}>
          📁 文件存放位置：{wsRoot}（可点「存放位置」改到 D 盘等非系统盘）
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8, margin: '8px 0', flexWrap: 'wrap' }}>
        <button className="v2-btn v2-btn-xs" onClick={load} disabled={loading}>{loading ? '质检中…' : '↻ 重新质检'}</button>
        <button className="v2-btn v2-btn-xs" onClick={doBatchExport} disabled={exporting || !items.length}>
          {exporting ? '正在导出…' : `📁 全部导出（${items.length} 份）`}
        </button>
        {typeof api?.openCourseFolderV2 === 'function' ? (
          <button className="v2-btn v2-btn-xs" onClick={() => api.openCourseFolderV2({ notebookId, stage })}>
            📂 打开文件夹
          </button>
        ) : null}
        {typeof api?.pickWorkspaceRootV2 === 'function' ? (
          <button className="v2-btn v2-btn-xs" title={wsRoot}
            onClick={async () => {
              const r = await api.pickWorkspaceRootV2();
              if (r?.success) { setWsRoot(r.data.root); window.alert(`存放位置已改为：
${r.data.root}`); }
            }}>
            ⚙ 存放位置
          </button>
        ) : null}
      </div>

      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {items.map((it) => {
          const meta = STATUS_META[it.status] || STATUS_META.ok;
          const isOpen = expanded === it.lessonNumber;
          const wasRejected = rejectedSet.has(it.lessonNumber);
          return (
            <li key={it.lessonNumber} style={{ border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: 6, background: meta.bg }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', flexWrap: 'wrap' }}>
                <span style={{ color: meta.color, fontWeight: 700, minWidth: 54 }}>{meta.icon} {meta.label}</span>
                <strong style={{ minWidth: 52 }}>第{it.lessonNumber}节</strong>
                <span style={{ flex: 1, minWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.topic}>
                  {it.topic || '(未命名)'}
                </span>
                {wasRejected ? <span style={{ fontSize: 11, color: '#7c3aed' }}>老师曾否决</span> : null}
                {it.confirmed ? <span style={{ fontSize: 11, color: '#16a34a' }}>已确认</span> : null}
                {it.findings?.length ? (
                  <button className="yk-mini-btn" onClick={() => setExpanded(isOpen ? null : it.lessonNumber)}>
                    {isOpen ? '收起' : `${it.findings.length} 个问题`}
                  </button>
                ) : null}
                {typeof onPreviewLesson === 'function' ? (
                  <button className="yk-mini-btn" onClick={() => onPreviewLesson(it)}>预览</button>
                ) : null}
                {typeof onExportLesson === 'function' ? (
                  <button className="yk-mini-btn" onClick={() => onExportLesson(it)}>导出</button>
                ) : null}
                <button className="yk-mini-btn" style={{ color: '#dc2626' }}
                  onClick={() => { setRejecting(it); setPickedReasons([]); setNote(''); setInstruction(''); }}>
                  不满意
                </button>
              </div>

              {isOpen && it.findings?.length ? (
                <ul style={{ margin: 0, padding: '4px 10px 8px 34px', fontSize: 12 }}>
                  {it.findings.map((f, i) => (
                    <li key={i} style={{ color: f.level === 'block' ? '#dc2626' : '#b45309' }}>
                      [{f.level === 'block' ? '必改' : '建议'}] {f.detail}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>

      {/* 不满意弹层：点选原因 + 可选带意见重生成 */}
      {rejecting ? (
        <div className="v2-modal-mask">
          <div className="v2-modal" style={{ maxWidth: 560 }}>
            <div className="v2-panel-head">
              <h3>第{rejecting.lessonNumber}节 · 哪方面不满意？</h3>
              <button className="v2-btn v2-btn-xs" onClick={() => setRejecting(null)}>关闭</button>
            </div>
            <p className="v2-hint" style={{ fontSize: 12 }}>
              点选即可，不用写字。同一类累计 2 次进评分卡、3 次成为永久考题——
              以后这个毛病会被自动拦住。
            </p>
            {Object.entries(REASON_LABELS).map(([k, label]) => (
              <label key={k} style={{ display: 'block', padding: '3px 0', fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={pickedReasons.includes(k)}
                  onChange={(e) => setPickedReasons((prev) => e.target.checked ? [...prev, k] : prev.filter((x) => x !== k))}
                /> {label}
              </label>
            ))}
            <textarea
              rows={2} style={{ width: '100%', resize: 'vertical', marginTop: 6 }}
              placeholder="补充说明（选填）"
              value={note} onChange={(e) => setNote(e.target.value)}
            />

            {typeof onRegenerateWithInstruction === 'function' ? (
              <>
                <div className="v2-section-divider"><span>顺便让 AI 改一版？（选填）</span></div>
                <textarea
                  rows={2} style={{ width: '100%', resize: 'vertical' }}
                  placeholder="写一句要求，如：案例换成具体品牌，实操要写明交什么。这句话会作为硬约束重新生成本节。"
                  value={instruction} onChange={(e) => setInstruction(e.target.value)}
                />
              </>
            ) : null}

            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button className="v2-btn v2-btn-primary" onClick={() => submitReject(rejecting)}>
                记录不满意
              </button>
              {typeof onRegenerateWithInstruction === 'function' ? (
                <button className="v2-btn" disabled={!instruction.trim()}
                  onClick={async () => {
                    const it = rejecting;
                    const ins = instruction.trim();
                    await submitReject(it);
                    onRegenerateWithInstruction(it, ins);
                  }}>
                  记录并按我的要求重生成
                </button>
              ) : null}
              <button className="v2-btn v2-btn-xs" onClick={() => setRejecting(null)}>取消</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
