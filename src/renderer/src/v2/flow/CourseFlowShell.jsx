/**
 * CourseFlowShell.jsx — 课程会话外壳（2026-09-29 课程会话重构 B3 · 方案 §4）
 *
 * 一门课 = 一个托管会话。按 flow.status 分屏（flow-labels.screenOf）：开课信息 → 课程蓝图 → 样章 → 整课与验收；
 *   暂停 / 中断单独一屏（给「继续」与待办）。顶栏「课程会话 · 第 N/4 步」+ 右上「高级模式」（视图切换，不动会话）。
 * 等待态文案按 required_action.kind 对齐（flow-labels.REQUIRED_ACTION_TEXT）；fix_refs 给「去补课件参考」直达
 *   （= 切到高级模式的「课程 → 课件参考」，就是现有的参考借鉴区组件）。
 * D2：暂停 / 中断屏也挂老师偏好面板（样章通过时写的提议，停着也能采纳，继续后的生成就带上）。
 * 纪律：停止只经 Act pause（后端只取消本会话段单）；本目录禁止调全局取消（静态断言）。
 */
import React, { useRef, useState } from 'react';
import IntakeWizard from './IntakeWizard';
import BlueprintView from './BlueprintView';
import SampleReview from './SampleReview';
import AcceptanceBoard from './AcceptanceBoard';
import FlowModal from './FlowModal';
import PrefsPanel,{PrefsRewriteHost} from './PrefsPanel';
import SupportContact from '../SupportContact';
import { STEPS, stepOf, screenOf, REQUIRED_ACTION_TEXT, activityText, actionItemText } from './flow-labels';
import './flow.css';

function RequiredAction({ flow, onGoRefs, onGoSchedule, act, busy }) {
  const ra = flow.requiredAction;
  if (!ra || !ra.kind) return null;
  const items = Array.isArray(ra.items) ? ra.items : [];
  const stopped = flow.status === 'paused' || flow.status === 'failed';
  const workspaceText = flow.plan?.blueprintApproval && ({
    review_sample: '选择本节材料，与助手讨论，或点击「批量制作」选择多个课次和材料。',
    accept: '查看各节成果与待完成项，核对后交付。'
  })[ra.kind];
  const text = workspaceText || (ra.kind === 'review_blueprint' ? '课程蓝图已变化。请返回核对，已保存的材料仍在。' : (flow.plan?.blueprintApproval && ra.kind === 'confirm_blueprint' ? '勾选课次后，生成对应的教学设计。' : REQUIRED_ACTION_TEXT[ra.kind]) || '等你处理');
  const failedSegment = Array.isArray(flow.segments?.log)
    ? flow.segments.log.findLast(item => item.ok === false)
    : null;
  return (
    <div className={`flow-ra is-${ra.kind}`} data-testid="flow-ra" data-kind={ra.kind}>
      <div className="flow-ra-text" data-testid="flow-ra-text">{text}</div>
      {items.length && ra.kind !== 'confirm_blueprint' && ra.kind !== 'intake_missing' ? (
        <ul className="flow-list" data-testid="flow-ra-items">{items.slice(0, 12).map((it, i) => <li key={i}>{actionItemText(it)}</li>)}</ul>
      ) : null}
      <div className="flow-actions">
        {ra.kind === 'fix_refs' ? <button type="button" className="wb-btn primary sm" onClick={onGoRefs} data-testid="flow-go-refs">去补课件参考</button> : null}
        {ra.kind === 'review_blueprint' ? <button type="button" className="wb-btn primary sm" disabled={busy} onClick={async () => {
          const result = await act('backToBlueprint');
          if (result?.success) onGoSchedule();
        }}>回课程蓝图</button> : null}
        {stopped && ra.kind !== 'review_blueprint' ? <button type="button" className="wb-btn sm" disabled={busy} onClick={() => act('resume')} data-testid="flow-resume">继续</button> : null}
      </div>
      {flow.status === 'failed' && <SupportContact issue="课程制作中断" jobId={failedSegment?.jobId} />}
    </div>
  );
}

/** 高级模式顶部横幅：课程会话托管中：第 N 步 · 回到会话 */
export function FlowAdvancedBanner({ entry }) {
  if (!entry || entry.view !== 'advanced' || !entry.flow) return null;
  const n = stepOf(entry.flow);
  const step = STEPS.find((s) => s.n === n);
  return (
    <div className="flow-adv-banner" data-testid="flow-adv-banner">
      <span>课程会话托管中：第 {n} 步 · {step ? step.title : ''}{entry.flow.activity ? '（AI 在后台跑）' : ''}——这里是高级模式，改动照常生效</span>
      <button type="button" className="wb-btn primary sm" onClick={() => entry.setAdvanced(false)} data-testid="flow-back-to-flow">回到会话</button>
    </div>
  );
}

/** 首页课程卡片上的入口（卡片本身是 button，里面用 span+role，与删除入口同一做法） */
export function FlowCardAction({ entry, item, onEnter }) {
  if (!entry || !entry.pilot || !entry.pilot.allowed || !item) return null;
  const inFlow = item.flowMode === 'flow';
  const go = async (e) => {
    e.stopPropagation();
    if (!inFlow) {
      const r = await entry.open(item.id);
      if (!r || !r.success) { window.alert(`没开起课程会话：${(r && r.error) || '未知'}`); return; }
    }
    onEnter(item.id);
  };
  return (
    <span className="yk-card-flow" role="button" tabIndex={0} data-testid={`flow-card-${item.id}`} title="一门课 = 一个托管会话：开课一次问清 → 蓝图 → 示范课 → 验收"
      onClick={go} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } }}>
      {inFlow ? '课程会话 →' : '用课程会话继续'}
    </span>
  );
}

export default function CourseFlowShell({ api, entry, workbench }) {
  const cf = entry.cf;
  const flow = cf.flow;
  const spRef = useRef(null);
  spRef.current = workbench && workbench.shellProps;
  const [abandoning, setAbandoning] = useState(false);
  const [openCorrection, setOpenCorrection] = useState(null);
  const [view,setView] = useState(null);
  if (!flow) return <div className="flow-root" data-testid="flow-root"><div className="flow-hint">读取课程会话…</div></div>;
  const workflowStep = stepOf(flow);
  const first = flow.plan?.firstLessonOnly;
  const steps = STEPS;
  const viewKey = flow.notebookId + ':' + flow.id + ':' + flow.status + ':' + workflowStep;
  const selected = view?.key === viewKey ? view.step : null;
  const step = selected || workflowStep;
  const screen = selected ? STEPS[step-1].key : screenOf(flow);
  function navigate(n) {
    setOpenCorrection(null);
    setView({key:viewKey, step:n});
  }
  async function act(action,args) {
    const result = await cf.act(action,args);
    if (result?.success && ['submitIntake','approveCourseBlueprint','reopenCourseBlueprint','openMaterialsWorkspace','finish'].includes(action)) {
      setView(null);
    }
    return result;
  }
  const correction = openCorrection?.notebookId === flow.notebookId ? openCorrection : null;
  const busy = Boolean(cf.acting);
  const unlocked = (spRef.current && spRef.current.unlocked) || [];
  const goAdvanced = () => entry.setAdvanced(true);
  const goCourseItem = (key) => { goAdvanced(); setTimeout(() => { const sp = spRef.current; if (sp) sp.onSelectCourseItem(key);  }, 0); };
  const goRefs = () => spRef.current?.onSelectCourseItem('pptRefs');
  const goSchedule = () => goCourseItem('schedule');
  const drill = (ln, stage) => {
    goAdvanced();
    const sp = spRef.current; if (!sp) return;
    sp.onSelectProduct(stage, !unlocked.includes(stage));
    setTimeout(() => { const s2 = spRef.current; if (s2) s2.onSelectLesson(ln); }, 700);   // 切环节是异步的；切完再把节带过去（否则会被切回旧节）
  };
  return (
    <PrefsRewriteHost key={flow.notebookId} notebookId={flow.notebookId} api={api}><div className="flow-root" data-testid="flow-root" data-status={flow.status} data-screen={screen} data-step={step}>
      <div className="flow-bar">
        <strong className="flow-bar-title" data-testid="flow-step">课程会话 · 第 {step}/{steps.length} 步</strong>
        <ol className="flow-steps" aria-label="课程阶段">
          {steps.map((s) => <li key={s.n} className={s.n === step ? 'is-cur' : s.n < workflowStep ? 'is-done' : ''}><button type="button" aria-label={s.title} aria-current={s.n === step ? 'page' : undefined} onClick={() => navigate(s.n)}>{s.n}. {s.title}</button></li>)}
        </ol>
        <span className="flow-bar-right">
          {flow.activity ? <button type="button" className="wb-btn sm" disabled={busy} onClick={() => cf.act('pause')} data-testid="flow-pause">暂停</button> : null}
          {flow.status !== 'done' ? <button type="button" className="wb-btn quiet sm" disabled={busy} onClick={() => setAbandoning(true)} data-testid="flow-abandon">放弃会话</button> : null}
          {first ? <details><summary>更多</summary><button type="button" className="wb-btn sm" onClick={goAdvanced}>课程工作台</button></details>
            : <button type="button" className="wb-btn sm" onClick={goAdvanced} data-testid="flow-advanced">高级模式</button>}
        </span>
      </div>
      {cf.notice ? <div className="flow-notice" data-testid="flow-notice">{cf.notice}</div> : null}
      {cf.error ? <div className="flow-error">{cf.error}</div> : null}
      {flow.activity ? <div className="flow-running" data-testid="flow-running" data-kind={flow.activity.kind}><i className="flow-spin" aria-hidden="true" />{activityText(flow.activity)}<small>（在后台跑，可以关掉页面）</small></div> : null}
      {(screen === screenOf(flow) || screenOf(flow) === 'stopped') && <RequiredAction flow={flow} onGoRefs={goRefs} onGoSchedule={goSchedule} act={act} busy={busy} />}
      <div className="flow-body" key={screen}>
        {screen === 'intake' ? <IntakeWizard api={api} flow={flow} act={act} busy={busy} workbench={workbench} onGoRefs={goRefs} onGoSchedule={goSchedule} /> : null}
        {(screen === 'blueprint' || screen === 'design') ? <BlueprintView onRefresh={cf.refresh} screen={screen} navigate={navigate} onViewConfirmed={workbench?.viewConfirmedBlueprint} referenceRevision={workbench?.referenceRevision} api={api} flow={flow} act={act} busy={busy} onGoRefs={goRefs} onGoSchedule={goSchedule} /> : null}
        {screen === 'sample' ? <SampleReview api={api} flow={flow} estimate={cf.estimate} act={act} busy={busy} workbench={workbench} sampleEdits={cf.sampleEdits} onRefresh={cf.refresh} /> : null}
        {screen === 'acceptance' || correction ? <AcceptanceBoard key={flow.notebookId} api={api} flow={flow} act={act} busy={busy} onDrill={drill} correction={correction} onCorrection={setOpenCorrection} /> : null}
        {screen === 'stopped' ? (
          <section className="flow-screen" data-testid="flow-stopped">
            <header className="flow-screen-head"><h2>{flow.status === 'paused' ? '已暂停' : '这一段没跑完'}</h2><p>处理好上面的事，点「继续」从停下的地方接着跑；已经做好的件不会重做。</p></header>
            <div className="flow-acc-prefs" data-testid="flow-stopped-prefs"><PrefsPanel api={api} notebookId={flow.notebookId} refreshKey={flow.rev} /></div>
          </section>
        ) : null}
      </div>
      {abandoning ? (
        <FlowModal title="放弃这门课的课程会话？" onClose={() => setAbandoning(false)} testid="flow-abandon-modal">
          <p className="flow-p">已经生成的进度表、设计、课件等产物都保留，高级模式照常可用；只是不再由课程会话托管。之后想用可以在首页卡片上重新开。</p>
          <div className="flow-actions">
            <button type="button" className="wb-btn primary sm" disabled={busy} onClick={async () => { await cf.act('abandon'); setAbandoning(false); }} data-testid="flow-abandon-go">放弃会话</button>
            <button type="button" className="wb-btn sm" onClick={() => setAbandoning(false)}>再想想</button>
          </div>
        </FlowModal>
      ) : null}
    </div></PrefsRewriteHost>
  );
}
