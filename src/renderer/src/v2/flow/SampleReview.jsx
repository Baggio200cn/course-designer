/**
 * SampleReview.jsx — 第 3 步 · 样章（2026-09-29 课程会话重构 B3）
 *
 * 左：现有按节工作台（LessonWorkbench + 现有 6 个环节组件原样承载），锁定在样章那一节——左栏只列这一节、换节 / 切到「课程」标签都不响应；
 * 右：FlowSidePanel（你改过的件 + 理由 / 一句话改 / 老师偏好面板 / 样章通过）。
 * 不新增任何生成入口：样章各件的生成与重做只走课程会话的段（v2:courseFlowAct），工作台自己的「生成 ▾」在高级模式里用。
 */
import React, { useEffect } from 'react';
import LessonWorkbench from '../workbench/LessonWorkbench';
import FlowSidePanel from './FlowSidePanel';

export default function SampleReview({ api, flow, estimate, act, busy, workbench, sampleEdits = null, onRefresh }) {
  const ln = Number(flow.sampleLesson);
  const sp = workbench && workbench.shellProps;
  const has = Boolean(sp && sp.lessons && sp.lessons.some((l) => Number(l.lessonNumber) === ln));
  useEffect(() => { if (sp && sp.tab === 'course') sp.onTab('lesson'); }, [sp && sp.tab]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (sp && has && Number(sp.lesson) !== ln) sp.onSelectLesson(ln); }, [ln, has, sp && sp.lesson]);   // eslint-disable-line react-hooks/exhaustive-deps
  // D2：左边切页签 = 老师可能刚在上一页签里改完 → 重读一次「你改过的件」（后端比快照哈希）
  const product = sp ? sp.product : '';
  useEffect(() => { if (product && onRefresh) onRefresh(); }, [product]);   // eslint-disable-line react-hooks/exhaustive-deps
  const locked = sp ? {
    ...sp,
    lessons: sp.lessons.filter((l) => Number(l.lessonNumber) === ln),
    onSelectLesson: (n) => { if (Number(n) === ln) sp.onSelectLesson(n); },
    onTab: (t) => { if (t === 'lesson') sp.onTab(t); },
    generateItems: [],   // 示范课的生成 / 重做只走课程会话（右栏「一句话改」）；工作台自己的生成菜单留给高级模式
    reviewSampleLesson: ln,
    showBatch: false,
  } : null;
  return (
    <section className="flow-screen flow-sample" data-testid="flow-sample">
      <div className="flow-sample-grid">
        <div className="flow-sample-left" data-testid="flow-sample-wb">
          {locked ? <LessonWorkbench {...locked}>{workbench.stageNodes}</LessonWorkbench> : <div className="flow-hint">工作台没加载</div>}
        </div>
        <FlowSidePanel api={api} flow={flow} estimate={estimate} act={act} busy={busy} currentProduct={sp ? sp.product : 'design'} sampleEdits={sampleEdits} onRefresh={onRefresh} />
      </div>
    </section>
  );
}
