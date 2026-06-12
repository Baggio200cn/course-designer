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

export default function BatchLessonPanel({ stageLabel = '本阶段', lessons = [], generateOne, busy = false, onPreviewLesson, onPreviewAll, api }) {
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);   // 点了停止、但当前节还在收尾
  const [progress, setProgress] = useState(null);   // {phase, lessonNumber, index, total, attempt, waitMs, error, doneCount, failCount}
  const [result, setResult] = useState(null);       // {done, failed, skipped, aborted}
  const [liveDone, setLiveDone] = useState([]);      // 本次批量已完成节次（边跑边亮✓，可点预览）
  const abortRef = useRef(null);

  const list = Array.isArray(lessons) ? lessons : [];
  // 已完成 = 父组件标记(l.done) ∪ 本次会话刚做完(liveDone) —— 这样"继续"能正确跳过刚做完的节
  const doneCount = useMemo(() => list.filter((l) => l.done || liveDone.includes(l.lessonNumber)).length, [list, liveDone]);
  const pendingCount = list.length - doneCount;
  // 切换笔记本（节次集合变化）时清空会话记忆，防跨笔记本串号
  const lessonsKey = list.map((l) => l.lessonNumber).join(',');
  React.useEffect(() => { setLiveDone([]); setResult(null); }, [lessonsKey]);
  const canPreview = typeof onPreviewLesson === 'function';

  const runBatch = async (onlyLessons, { resume = false } = {}) => {
    if (typeof generateOne !== 'function' || running) return;
    const target = Array.isArray(onlyLessons) && onlyLessons.length ? onlyLessons : list;
    const doneSnapshot = liveDone.slice();   // 继续时用它跳过"上次已做完"的节
    abortRef.current = new AbortController();
    setRunning(true); setResult(null); setProgress(null);
    if (!resume) setLiveDone([]);   // 继续=保留已完成记忆；全新开始=清空重做
    try {
      const r = await runBatchSequential(
        target,
        generateOne,
        {
          // 全量批量跳过 父组件已完成(l.done)；"继续"额外跳过本次会话已做完(doneSnapshot)；"重试失败项"不跳过
          isDone: (l) => !onlyLessons && (!!l.done || (resume && doneSnapshot.includes(l.lessonNumber))),
          onProgress: (evt) => {
            setProgress(evt);
            // 每节完成即亮✓（这节就能点击预览了，不用等全部跑完）
            if (evt.phase === 'done') setLiveDone((prev) => (prev.includes(evt.lessonNumber) ? prev : [...prev, evt.lessonNumber]));
          },
          baseBackoffMs: 20000,
          maxRetries: 3,
          signal: abortRef.current.signal,
        }
      );
      setResult(r);
    } finally {
      setRunning(false);
      setStopping(false);
    }
  };

  // 点停止：① 渲染端 abort（不再做后面的节）② 调后端 cancelGenerationV2 —— 真·秒停：
  //   砍掉所有在飞 AI/出图 fetch + 开取消窗口，让"当前正在生成的这一节"立即中止（不再做完）。
  const stop = () => {
    if (stopping) return;
    setStopping(true);
    if (abortRef.current) abortRef.current.abort();
    try { api?.cancelGenerationV2?.(); } catch { /* ignore */ }
  };

  const pct = progress && progress.total ? Math.round(((progress.index + 1) / progress.total) * 100) : 0;

  return (
    <div className="v2-panel" style={{ marginTop: 12, border: '1px solid #CBD5E1' }}>
      <div className="v2-panel-head">
        <h3>📚 多节批量 · {stageLabel}</h3>
        <span className="v2-hint">共 {list.length} 节 · ✓已完成 {doneCount} · ○待做 {pendingCount}（一键批量"先做完所有节再下一步"）</span>
      </div>

      {/* 节次状态列表（完成的可点击预览）*/}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
        {list.map((l) => {
          const failed = result && result.failed && result.failed.find((f) => f.lessonNumber === l.lessonNumber);
          const cur = progress && progress.lessonNumber === l.lessonNumber && running;
          const isDone = l.done || liveDone.includes(l.lessonNumber);
          const st = failed ? { t: '✗', c: '#dc2626', b: '#FEE2E2' }
            : cur ? { t: '⏳', c: '#92400E', b: '#FEF3C7' }
            : isDone ? { t: '✓', c: '#166534', b: '#DCFCE7' }
            : { t: '○', c: '#64748B', b: '#F1F5F9' };
          const clickable = isDone && canPreview;
          return (
            <span
              key={l.lessonNumber}
              title={clickable ? `点击预览第${l.lessonNumber}节：${l.topic || ''}` : (l.topic || '')}
              onClick={clickable ? () => onPreviewLesson(l) : undefined}
              style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, color: st.c, background: st.b, border: `1px solid ${st.c}33`, cursor: clickable ? 'pointer' : 'default', textDecoration: clickable ? 'underline' : 'none' }}
            >
              {st.t} 第{l.lessonNumber}节{clickable ? ' 👁' : ''}
            </span>
          );
        })}
      </div>
      {canPreview && (running || liveDone.length > 0) ? (
        <div style={{ fontSize: 11, color: '#64748B', marginBottom: 10 }}>💡 每节完成即亮 ✓，点带 👁 的节次卡片可单独预览该节，不用等全部跑完</div>
      ) : <div style={{ marginBottom: 6 }} />}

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
          result?.aborted && pendingCount > 0 ? (
            <>
              <button className="v2-btn v2-btn-primary" style={{ background: '#16A34A', borderColor: '#16A34A' }}
                disabled={busy} onClick={() => runBatch(null, { resume: true })}
                title="从停止处接着做，已完成的节自动跳过、不重做">
                ▶ 继续批量（接着做剩余 {pendingCount} 节·跳过已完成）
              </button>
              <button className="v2-btn" disabled={busy} onClick={() => runBatch(null)}
                title="忽略本次会话的完成记忆，所有待做节从头重做">
                🔄 重新开始
              </button>
            </>
          ) : (
            <button className="v2-btn v2-btn-primary" disabled={busy || list.length === 0}
              onClick={() => runBatch(null)}>
              🚀 一键批量{stageLabel}（{pendingCount} 节待做）
            </button>
          )
        ) : stopping ? (
          <button className="v2-btn" disabled
            style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #F59E0B', cursor: 'not-allowed' }}>
            ⏳ 正在停止…（已砍掉当前节，正在收尾）
          </button>
        ) : (
          <button className="v2-btn" style={{ background: '#FEE2E2', color: '#991B1B', border: '1px solid #F87171' }} onClick={stop}
            title="秒停：立即砍掉当前正在生成的节 + 不再做后面的节">
            ⏹ 停止批量
          </button>
        )}
      </div>
      {stopping ? (
        <div style={{ marginTop: 6, fontSize: 12, color: '#92400E' }}>
          已秒停 —— 当前正在生成的这一节已被中止（砍掉在飞 AI 请求），后面的节也不再继续。当前节不会落库为成品。
        </div>
      ) : null}

      {/* 结果汇总 + 失败清单 */}
      {result && !running ? (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          {/* 全部完成提醒横幅 + 预览全部 */}
          {result.done.length > 0 && !result.aborted && result.failed.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: '#ECFDF5', border: '1px solid #6EE7B7', borderRadius: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 700, color: '#065F46' }}>🎉 批量完成！{stageLabel} 全部 {result.done.length} 节已生成</span>
              {typeof onPreviewAll === 'function' ? (
                <button className="v2-btn v2-btn-primary v2-btn-xs" style={{ marginLeft: 'auto' }} onClick={() => onPreviewAll()}>👁 预览全部</button>
              ) : null}
            </div>
          ) : null}
          <div style={{ color: '#166534' }}>✅ 完成 {result.done.length} 节{result.skipped.length ? ` · 跳过已完成 ${result.skipped.length} 节` : ''}{result.aborted ? '（已手动停止 —— 点上方 ▶ 继续批量 从停止处接着做，已完成的不重做）' : ''}{canPreview && result.done.length ? ' · 点上方节次卡片 👁 预览单节' : ''}</div>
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
