/**
 * StageRail.jsx — v4.8 三栏归位 · 左栏阶段轨（2026-09-06 学校端反馈 4）
 *
 * 老师原话：「刚接触的老师根本不知道如何操作，把从备课空间到教学实施报告的板块全部挪到左边，
 * 中间就是每个板块的具体操作界面。」
 *
 * 纯展示组件：所有数据来自 V2App 现有 state（stageCards / counts / busyKey），不新增 IPC。
 * 取代了原来左栏「阶段导航」+ 中栏「课程开发进度」九宫格两处重复导航。
 */
import React from 'react';

function railSub({ card, counts, locked, generating, reportBlockersCount }) {
  if (generating) return 'AI 生成中…';
  const c = counts || {};
  if (locked) {
    if (card.key === 'report' && reportBlockersCount > 0) return `还缺 ${reportBlockersCount} 个环节`;
    return '等待上游确认';
  }
  if (c.dirty > 0) return `⚠ ${c.dirty} 份需重看`;
  if (c.autoPath > 0) return '🤖 AI 草稿 · 未复核';
  if (c.total > 0) return c.perLesson ? `${c.confirmed}/${c.total} 节已确认` : (c.confirmed ? '已确认' : '待确认');
  return card.railHint || '';
}

const SHORT_LABEL = { '可继续·有改进建议': '有建议', '可继续（有改进建议）': '有建议', '等待上一步确认后开放': '未解锁' };

export default function StageRail({
  stageCards = [],
  currentStage,
  counts = {},
  busyKey = '',
  reportBlockersCount = 0,
  onSelect,
  expertMode = false,
  onToggleExpert,
  onGoal,
}) {
  return (
    <aside className="v48-rail" data-testid="v48-rail">
      <div className="v48-rail-cap">
        <span>{stageCards.length} 个环节</span>
        {onGoal ? <button type="button" className="v48-rail-goal" data-testid="v48-rail-goal" onClick={onGoal} title="选一个目标环节，前面必需的环节由 AI 自动铺路">这次要做什么？</button> : null}
      </div>
      <div className="v48-rail-list">
        {stageCards.map((card, index) => {
          const state = card.state || {};
          const locked = state.key === 'locked';
          const done = state.key === 'completed';
          const cur = card.key === currentStage;
          const generating = Boolean(busyKey) && cur && String(busyKey).startsWith(card.key);
          const c = counts[card.key] || {};
          const cls = ['v48-st', cur ? 'cur' : '', done && !cur ? 'done' : '', locked ? 'lock' : '', state.tone ? `tone-${state.tone}` : '', c.dirty > 0 ? 'dirty' : '', c.autoPath > 0 && !(c.dirty > 0) ? 'auto' : ''].filter(Boolean).join(' ');
          return (
            <button
              key={card.key}
              type="button"
              className={cls}
              data-stage={card.key}
              data-testid={`v48-st-${card.key}`}
              disabled={locked}
              title={locked ? (state.detail || '等待上一步确认后开放') : card.hint}
              onClick={() => { if (!locked && onSelect) onSelect(card.key); }}
            >
              <span className="v48-st-n">{done && !cur ? '✓' : String(index + 1).padStart(2, '0')}</span>
              <span className="v48-st-body">
                <b>{card.title}</b>
                <small>{railSub({ card, counts: counts[card.key], locked, generating, reportBlockersCount })}</small>
              </span>
              {/* 长标签（"可继续·有改进建议"）会把环节名挤成"课堂…"——左栏只放短词，长话在环节头 */}
              <span className="v48-st-pill" title={state.label || ''}>{generating ? '生成中' : (SHORT_LABEL[state.label] || state.label || (locked ? '未解锁' : ''))}</span>
            </button>
          );
        })}
      </div>
      <div className="v48-rail-foot">
        <span title="展开右栏：课程信息、素材池、课程库下载、耗时。新手默认收起。">专家模式（显示右栏）</span>
        <button
          type="button"
          className={`v48-switch${expertMode ? ' on' : ''}`}
          data-testid="v48-expert-switch"
          aria-pressed={expertMode}
          onClick={onToggleExpert}
          title={expertMode ? '收起右栏' : '展开右栏'}
        ><i /></button>
      </div>
    </aside>
  );
}
