/**
 * IntakeWizard.jsx — 第 1 步 · 开课信息一次问清（2026-09-29 课程会话重构 B3）
 *
 * 「开始排课」= v2:courseFlowAct submitIntake：后端守卫 intakeOk 与本页清单同一个 intakeCheck（零 AI），
 *   清单里还有必填缺项时按钮禁用；待补项（课件参考 / 作业次数）不拦，列出来提醒。
 */
import React, { useCallback, useEffect, useState } from 'react';
import IntakeChecklist from './IntakeChecklist';

export default function IntakeWizard({ api, flow, act, busy, workbench, onGoRefs, onGoSchedule }) {
  const notebookId = flow.notebookId;
  const planIntake = (flow.plan && flow.plan.intake) || {};
  const [noMaterials, setNoMaterials] = useState(planIntake.noMaterials === true);
  const [special, setSpecial] = useState(String(planIntake.specialRequirements || ''));
  const [check, setCheck] = useState(null);
  const [err, setErr] = useState('');
  const recheck = useCallback(async (nm = noMaterials) => {
    const r = await api.courseFlowIntakeCheckV2({ notebookId, flowId: flow.id, args: { noMaterials: nm } }).catch((e) => ({ success: false, error: e.message }));
    if (r?.success) { setCheck(r.data); setErr(''); } else setErr(r?.error || '开课检查失败');
  }, [api, notebookId, flow.id, noMaterials]);
  useEffect(() => { recheck(); }, [notebookId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onNoMaterials = (v) => { setNoMaterials(v); recheck(v); };
  const unlocked = (workbench && workbench.shellProps && workbench.shellProps.unlocked) || [];
  const blocking = check ? check.missing || [] : [];
  const canStart = Boolean(check && check.ok) && !flow.activity && !busy;
  const start = async () => {
    const r = await act('submitIntake', { noMaterials, specialRequirements: special });
    if (!r?.success) { setErr(r?.error || '没开起来'); recheck(); }
  };
  return (
    <section className="flow-screen flow-intake" data-testid="flow-intake">
      <header className="flow-screen-head">
        <h2>开课信息 · 一次问清</h2>
        <p>这几项齐了，AI 才能替你排进度表、铺每节教学设计。缺的就在下面填，不用跳页面。</p>
      </header>
      {err ? <div className="flow-error" data-testid="flow-intake-err">{err}</div> : null}
      {check ? (
        <IntakeChecklist api={api} notebookId={notebookId} check={check} noMaterials={noMaterials} onNoMaterials={onNoMaterials} onRecheck={() => recheck()}
          workbench={workbench} onGoRefs={onGoRefs} onGoSchedule={onGoSchedule} refsUnlocked={unlocked.includes('ppt')} scheduleUnlocked={Boolean(check.scheduleDone)} />
      ) : <div className="flow-hint">正在检查开课信息…</div>}
      <label className="flow-field flow-field--block">
        <span>特殊要求（可选）</span>
        <textarea rows={2} value={special} onChange={(e) => setSpecial(e.target.value)} placeholder="例如：每节都要有一个本地企业案例；第 3 节安排实训室上课" data-testid="flow-special" />
      </label>
      <div className="flow-actions">
        <button type="button" className="wb-btn primary" disabled={!canStart} onClick={start} data-testid="flow-start">开始排课</button>
        <span className="flow-hint" data-testid="flow-start-why">
          {!check ? '' : (blocking.length ? `还缺 ${blocking.length} 项：${blocking[0]}${blocking.length > 1 ? ' …' : ''}` : (check.todo && check.todo.length ? `可以开始了；另有 ${check.todo.length} 项待补（不拦排课）` : '齐了，可以开始'))}
        </span>
      </div>
    </section>
  );
}
