/**
 * StageFooterBar.jsx — v4.8 三栏归位 · 中栏底部常驻操作栏（2026-09-06 学校端反馈 4）
 *
 * 取代原右下角浮动「下一阶段」按钮（它和晨报浮标、助手头像挤在一起）。
 * 固定在中栏底部，随内容滚动始终可见；只在下一环节真的可点时才亮。
 * "全部确认"仍在各环节自己的批量复核面板里（各环节确认语义不同，这里不做通用假按钮）。
 */
import React from 'react';

export default function StageFooterBar({
  stageKey,
  counts,
  nextTitle,
  canGoNext = false,
  busy = false,
  onNext,
}) {
  const total = Number(counts?.total) || 0;
  const confirmed = Number(counts?.confirmed) || 0;
  const pct = total > 0 ? Math.round((confirmed / total) * 100) : 0;
  const isReport = stageKey === 'report';
  let progressText;
  if (stageKey === 'material') progressText = '资料备好后，点「已确认」进入进度表；没有资料也可以直接去。';
  else if (total === 0) progressText = '还没有产物——先在上方点生成。';
  else if (counts?.perLesson) progressText = `已确认 ${confirmed}/${total} 节`;
  else progressText = confirmed ? '已确认' : '已生成，待确认';

  return (
    <div className="v48-foot" data-testid="v48-footer">
      <div className="v48-foot-prog">
        <span>{progressText}</span>
        {total > 0 ? <div className="v48-foot-bar"><i style={{ width: `${pct}%` }} /></div> : null}
      </div>
      {isReport ? (
        <span className="v48-foot-note">最后一个环节 · 导出在上方</span>
      ) : (
        <button
          type="button"
          className="v2-btn v2-btn-primary"
          data-testid="v48-next"
          disabled={!canGoNext || busy}
          onClick={onNext}
          title={canGoNext ? '下一环节已解锁，点击直达' : `把本环节的产物确认后，才能进入「${nextTitle || '下一环节'}」`}
        >
          {canGoNext ? `进入下一环节：${nextTitle} →` : `确认后进入 ${nextTitle || '下一环节'} →`}
        </button>
      )}
    </div>
  );
}
