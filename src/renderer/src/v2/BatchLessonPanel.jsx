/*
 * BatchLessonPanel.jsx — 多节批量面板（2026-06 簇B-3）
 *
 * 通用组件：任一"按节"阶段（PPT/讲稿/测验/作业/视频）传入节次列表 + 单节生成函数，
 * 即得：节次状态列表 + 一键批量本阶段所有节 + 进度条 + 失败清单 + 只重试失败项。
 * 编排逻辑复用 batch-runner（顺序+退避+断点续跑）。老师"先做完36个再下一步"。
 *
 * Props:
 *   stageLabel   string                       阶段名（如 "PPT课件"）
 *   lessons      [{lessonNumber, topic, done}]节次列表（done=该节本阶段已产出/已确认）
 *   generateOne  (lesson)=>Promise<{ok,error}>单节生成（由各阶段提供，内部按 lessonNumber 取源+生成+确认）
 *   busy         boolean                      外部忙标志（禁用按钮）
 */
import React, { useMemo, useRef, useState } from 'react';
import { runBatchSequential } from './batch-runner';

export default function BatchLessonPanel({ stageLabel = '本阶段', lessons = [], generateOne, busy = false }) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);   // {phase, lessonNumber, index, total, attempt, waitMs, error, doneCount, failCount}
  const [result, setResult] = useState(null);       // {done, failed, skipped, aborted}
  const abortRef = useRef(null);

  const list = Array.isArray(lessons) ? lessons : [];
  const doneCount = useMemo(() => list.filter((l) => l.done).length, [list]);
  const pendingCount = list.length - doneCount;

  const runBatch = async (onlyLessons) => {
    if (typeof generateOne !== 'function' || running) return;
    const target = Array.isArray(onlyLessons) && onlyLessons.length ? onlyLessons : list;
    abortRef.current = new AbortController();
    setRunning(true); setResult(null); setProgress(null);
    try {
      const r = await runBatchSequential(
        target,
        generateOne,
        {
          isDone: (l) => !onlyLessons && !!l.done,   // 全量批量跳过已完成；"重试失败项"则不跳过
          onProgress: (evt) => setProgress(evt),
          baseBackoffMs: 20000,
          maxRetries: 3,
          signal: abortRef.current.signal,
        }
      );
      setResult(r);
    } finally {
      setRunning(false);
    }
  };

  const stop = () => { if (abortRef.current) abortRef.current.abort(); };

  const pct = progress && progress.total ? Math.round(((progress.index + 1) / progress.total) * 100) : 0;

  return (
    <div className="v2-panel" style={{ marginTop: 12, border: '1px solid #CBD5E1' }}>
      <div className="v2-panel-head">
        <h3>📚 多节批量 · {stageLabel}</h3>
        <span className="v2-hint">共 {list.length} 节 · ✓已完成 {doneCount} · ○待做 {pendingCount}（一键批量"先做完所有节再下一步"）</span>
      </div>

      {/* 节次状态列表 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {list.map((l) => {
          const failed = result && result.failed && result.failed.find((f) => f.lessonNumber === l.lessonNumber);
          const cur = progress && progress.lessonNumber === l.lessonNumber && running;
          const st = failed ? { t: '✗', c: '#dc2626', b: '#FEE2E2' }
            : cur ? { t: '⏳', c: '#92400E', b: '#FEF3C7' }
            : l.done ? { t: '✓', c: '#166534', b: '#DCFCE7' }
            : { t: '○', c: '#64748B', b: '#F1F5F9' };
          return (
            <span key={l.lessonNumber} title={l.topic || ''} style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, color: st.c, background: st.b, border: `1px solid ${st.c}33` }}>
              {st.t} 第{l.lessonNumber}节
            </span>
          );
        })}
      </div>

      {/* 进度条 */}
      {running && progress ? (
        <div style={{ marginBottom: 10 }}>
          <div style={{ height: 8, background: '#E2E8F0', borderRadius: 4, overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: '#2563EB', transition: 'width .3s' }} />
          </div>
          <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
            {progress.phase === 'retry'
              ? `第${progress.lessonNumber}节 限流退避，第${progress.attempt}次重试，等待 ${Math.round((progress.waitMs || 0) / 1000)}s…`
              : `进度 ${progress.index + 1}/${progress.total} · 第${progress.lessonNumber}节 ${progress.phase} · 成功${progress.doneCount} 失败${progress.failCount}`}
          </div>
        </div>
      ) : null}

      {/* 操作按钮 */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!running ? (
          <button className="v2-btn v2-btn-primary" disabled={busy || list.length === 0}
            onClick={() => runBatch(null)}>
            🚀 一键批量{stageLabel}（{pendingCount} 节待做）
          </button>
        ) : (
          <button className="v2-btn" style={{ background: '#FEE2E2', color: '#991B1B', border: '1px solid #F87171' }} onClick={stop}>
            ⏹ 停止批量
          </button>
        )}
      </div>

      {/* 结果汇总 + 失败清单 */}
      {result && !running ? (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          <div style={{ color: '#166534' }}>✅ 完成 {result.done.length} 节{result.skipped.length ? ` · 跳过已完成 ${result.skipped.length} 节` : ''}{result.aborted ? '（已手动停止）' : ''}</div>
          {result.failed.length ? (
            <div style={{ marginTop: 6, padding: '8px 10px', background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: 6 }}>
              <div style={{ color: '#991B1B', fontWeight: 600 }}>❌ 失败 {result.failed.length} 节（待重试）：</div>
              <ul style={{ margin: '4px 0 6px 18px', color: '#7F1D1D' }}>
                {result.failed.slice(0, 8).map((f) => <li key={f.lessonNumber}>第{f.lessonNumber}节：{String(f.error || '').slice(0, 50)}</li>)}
              </ul>
              <button className="v2-btn v2-btn-xs" style={{ background: '#FEE2E2', color: '#991B1B', border: '1px solid #F87171' }}
                onClick={() => runBatch(result.failed.map((f) => list.find((l) => l.lessonNumber === f.lessonNumber)).filter(Boolean))}>
                🔁 只重试失败的 {result.failed.length} 节
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
