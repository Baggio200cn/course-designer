/**
 * StageSection — 阶段页面的统一分段容器（2026-08-07 新增）
 *
 * ── 立项原因（老师原话）────────────────────────────────────────────────
 *   「我发现讲稿模块页面显示，工作流很乱，我在想，课件模块环节也是一样的」
 *
 * 诊断：讲稿页现在堆了 8 个平级面板——批量、教材审计、节课 tab、学时进度、
 *   基础信息表单、AI 对话、产物列表、预览——**全是同一视觉层级，没有主次**。
 *   老师看不出"我现在该干哪一步"，也不知道哪些是这一步必须的、哪些是辅助。
 *
 * ── 统一成三段（老师在教学设计阶段拍板过的那个结构）────────────────────
 *   ① 备料与批量 —— 这一步要做多少、做哪些、料够不够
 *   ② 批量复核   —— 哪些合格、哪些要改
 *   ③ 单节精修   —— 改这一个（表单 / 预览 / AI 对话 / 产物 都收进来）
 *
 *   顺序即工作流顺序：老师从上往下走一遍就是一轮完整生产。
 *   这直接对应老师反复强调的「批量化生产」——先批量、再复核、最后逐个精修，
 *   而不是在一堆平级面板里找入口。
 *
 * ── 折叠状态按"阶段+段"记住 ────────────────────────────────────────────
 *   但**不允许折到看不见**：标题栏永远可见可点。
 *   （2026-08-07 教训：`resize: horizontal` 让老师把整列拖到 20px 且无法恢复，
 *     "用户可破坏且无法自行恢复"的交互对老师等同于功能丢失。）
 */
import React, { useState, useEffect } from 'react';

const STEP_STYLE = {
  1: { bg: '#EFF6FF', border: '#93C5FD', color: '#1E40AF' },
  2: { bg: '#F0FDF4', border: '#6EE7B7', color: '#047857' },
  3: { bg: '#FFF7ED', border: '#FDBA74', color: '#9A3412' },
};

/**
 * StageDivider — 只画分段标题，不包裹内容。
 *
 * 为什么要这个：包裹大段 JSX 需要精确放置闭合标签，2026-08-07 在 LectureStage
 * 就因此返工两次（`</StageSection>` 插错层级导致构建失败）。
 * 对于结构复杂、边界不清晰的阶段页，先用分隔标题建立视觉层级——
 * **收益的 80% 来自"看得出这是第几步"，而不是能不能折叠**。
 * 等某个阶段的结构理清了，再换成可折叠的 StageSection。
 */
function StageDivider({ step = 1, title, subtitle = '', id }) {
  useEffect(() => { if (reveal) setOpen(true); }, [reveal]);

  const st = STEP_STYLE[step] || STEP_STYLE[1];
  return (
    <div id={id} data-step={step} data-kind="divider" style={{
      display: 'flex', alignItems: 'center', gap: 10, marginTop: 14,
      padding: '8px 12px', borderRadius: 8,
      background: st.bg, border: `1px solid ${st.border}`,
    }}>
      <span style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: 22, height: 22, borderRadius: 11, flex: 'none',
        background: st.color, color: '#fff', fontSize: 12, fontWeight: 600,
      }}>{step}</span>
      <span style={{ fontSize: 15, fontWeight: 600, color: st.color }}>{title}</span>
      {subtitle ? <span style={{ fontSize: 12, color: '#64748B' }}>{subtitle}</span> : null}
    </div>
  );
}

export { StageDivider };

export default function StageSection({
  step = 1,
  title,
  subtitle = '',
  stageKey = '',
  defaultOpen = true,
  reveal = false,
  badge = null,
  children,
  id,   // 2026-08-21：精修区锚点（复核面板「预览/不满意」滚动定位用）
}) {
  const storeKey = `v2:section:${stageKey}:${step}`;
  const [open, setOpen] = useState(() => {
    try {
      const v = window.localStorage.getItem(storeKey);
      return v === null ? defaultOpen : v === '1';
    } catch (_) { return defaultOpen; }
  });
  useEffect(() => {
    try { window.localStorage.setItem(storeKey, open ? '1' : '0'); } catch (_) { /* 无痕模式等，忽略 */ }
  }, [storeKey, open]);

  useEffect(() => { if (reveal) setOpen(true); }, [reveal]);

  const st = STEP_STYLE[step] || STEP_STYLE[1];
  // 批 4b（2026-09-07）：按节工作台里整个结果区就是"单节精修"，③④分区强制展开、标题由外壳 CSS 藏起
  const forcedOpen = typeof window !== 'undefined' && window.__yukeLessonFirst === true && step >= 3;
  const isOpen = forcedOpen || reveal || open;

  return (
    <div id={id} data-step={step} data-kind="section" style={{ marginTop: 14 }}>
      <div
        onClick={() => setOpen(!open)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setOpen(!open); }}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer',
          padding: '8px 12px', borderRadius: 8,
          background: st.bg, border: `1px solid ${st.border}`,
        }}
      >
        <span style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 22, height: 22, borderRadius: 11, flex: 'none',
          background: st.color, color: '#fff', fontSize: 12, fontWeight: 600,
        }}>{step}</span>
        <span style={{ fontSize: 15, fontWeight: 600, color: st.color }}>{title}</span>
        {subtitle ? <span style={{ fontSize: 12, color: '#64748B' }}>{subtitle}</span> : null}
        {badge ? <span style={{ marginLeft: 4 }}>{badge}</span> : null}
        <span style={{ marginLeft: 'auto', fontSize: 12, color: st.color }}>
          {isOpen ? '收起 ▲' : '展开 ▼'}
        </span>
      </div>
      {isOpen ? <div style={{ marginTop: 8 }}>{children}</div> : null}
    </div>
  );
}
