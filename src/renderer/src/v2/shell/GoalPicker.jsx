/**
 * GoalPicker.jsx — 「这次要做什么」目标直达弹窗（v4.8 第②批 · 效果图画面 C · 2026-09-06 老师拍板 A 方案）
 *
 * 备课空间确认后弹出（也可从左栏"这次要做什么"随时打开）：
 *   全流程 → 直接进进度表，每个环节亲自复核；
 *   只要课件 / 讲稿 / 测验作业 / 微课 → 后端算出必需上游 → AI 自动铺路（同一批 handler、同一把质检尺子）→ 落在目标环节。
 * 铺路的产物标 🤖"AI 草稿·未复核"，随时可回头看；实施报告仍要求全部复核过。
 */
import React, { useEffect, useRef, useState } from 'react';

const GOALS = [
  { key: 'all', icon: '🧭', title: '全流程', sub: '首次建课推荐' },
  { key: 'ppt', icon: '📑', title: '只要课件', sub: '我要上课用的 PPT' },
  { key: 'lecture', icon: '🎙', title: '只要讲稿', sub: '已有课件想配口播稿' },
  { key: 'quiz', icon: '📝', title: '只要测验/作业', sub: '出题' },
  { key: 'video', icon: '🎬', title: '只要微课', sub: '脚本 + 分镜 + 提示词' },
];
const DONE_STATES = ['done', 'done_with_notes', 'failed', 'cancelled'];

export default function GoalPicker({ api, notebookId, courseName = '', onClose, onAll, onArrived }) {
  const [goal, setGoal] = useState('ppt');
  const [plan, setPlan] = useState(null);
  const [planErr, setPlanErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [job, setJob] = useState(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef(null);

  const fetchPlan = async (g) => {
    if (g === 'all') { setPlan(null); setPlanErr(''); return; }
    setLoading(true); setPlanErr('');
    try {
      const r = await api.autoPathPlanV2({ notebookId, target: g });
      if (r?.success) setPlan(r.data); else { setPlan(null); setPlanErr(r?.error || '未知错误'); }
    } catch (e) { setPlan(null); setPlanErr(String(e?.message || e)); }
    finally { setLoading(false); }
  };
  useEffect(() => { fetchPlan(goal); /* eslint-disable-next-line */ }, [goal, notebookId]);

  // 已有任务在跑（比如刷新过页面）→ 直接进入进度视图
  useEffect(() => {
    let alive = true;
    (async () => {
      try { const r = await api.autoPathStatusV2({ notebookId }); if (alive && r?.success && r.data?.status === 'running') { setJob(r.data); setGoal(r.data.target); } } catch (_) { /* ignore */ }
    })();
    return () => { alive = false; };
  }, [notebookId]);

  useEffect(() => {
    if (!job || DONE_STATES.includes(job.status)) { if (timer.current) { clearInterval(timer.current); timer.current = null; } return undefined; }
    timer.current = setInterval(async () => {
      try { const r = await api.autoPathStatusV2({ notebookId }); if (r?.success) setJob(r.data); } catch (_) { /* 网络抖动忽略 */ }
    }, 2500);
    return () => { if (timer.current) { clearInterval(timer.current); timer.current = null; } };
  }, [job?.status, notebookId]);

  const start = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const r = await api.autoPathStartV2({ notebookId, target: goal });
      if (!r?.success) { window.alert(`开始失败：${r?.error || '未知'}`); return; }
      setJob({ status: 'running', target: goal, steps: [], notes: [], current: '准备中…' });
    } finally { setStarting(false); }
  };
  const cancel = async () => { try { await api.autoPathCancelV2({ notebookId }); } catch (_) { /* ignore */ } };

  const running = job && job.status === 'running';
  const finished = job && DONE_STATES.includes(job.status);
  const okSteps = job ? job.steps.filter((s) => s.ok && !s.skipped).length : 0;
  const badSteps = job ? job.steps.filter((s) => !s.ok).length : 0;

  return (
    <div className="v2-modal-mask" data-testid="v48-goal-mask">
      <div className="v2-modal v48-goal" data-testid="v48-goal">
        <div className="v48-goal-head">
          <div>
            <h3>{job ? 'AI 正在铺路' : '资料备好了。这次要做什么？'}</h3>
            <p>{job ? `目标：${plan?.targetTitle || GOALS.find((g) => g.key === goal)?.title || ''}` : '不用从头到尾走一遍。选一个目标，前面必需的环节由 AI 自动铺路，你直接从目标环节开始。'}</p>
          </div>
          {/* 2026-09-08 老师「提示可以关掉，在哪里关」：批 3 起铺路是账本里的单，关窗不影响它跑，重开会自动接上（autoPathStatus）——
              「关闭」不再因 running 而藏起 */}
          <button type="button" className="v2-btn v2-btn-xs" data-testid="v48-goal-close" onClick={onClose}>{running ? '关闭（后台继续）' : '关闭'}</button>
        </div>

        {!job ? (
          <>
            <div className="v48-goals">
              {GOALS.map((g) => (
                <button key={g.key} type="button" className={`v48-goal-card${goal === g.key ? ' on' : ''}`} data-goal={g.key} onClick={() => setGoal(g.key)}>
                  <span className="ic">{g.icon}</span><b>{g.title}</b><small>{g.sub}</small>
                </button>
              ))}
            </div>
            <div className="v48-goal-path" data-testid="v48-goal-path">
              {goal === 'all' ? (
                <div>全流程：每个环节你都亲自复核确认，从「教学进度表」开始。</div>
              ) : loading ? (
                <div>正在算路径…</div>
              ) : planErr ? (
                <div className="v48-goal-err">{planErr}</div>
              ) : plan ? (
                <>
                  <div>
                    目标＝<b>{plan.targetTitle}</b>。
                    {plan.path.every((s) => s.status === 'done') ? ' 上游都已确认，直接去就行。' : ' 下面 🤖 的环节由 AI 生成并按同一把质检尺子确认（标记未复核），你从目标环节开始。'}
                  </div>
                  <div className="v48-chain">
                    {plan.path.map((s, i) => (
                      <React.Fragment key={s.stage}>
                        {i ? <span className="arrow">→</span> : null}
                        <span className={`c ${s.status === 'done' ? 'done' : 'auto'}`} title={s.need != null ? `${s.have}/${s.need}` : ''}>
                          {s.status === 'done' ? '✓ ' : '🤖 '}{s.title}{s.stage !== 'schedule' && s.need != null && s.status !== 'done' ? `（缺 ${Math.max(0, s.need - s.have)} 节）` : ''}
                        </span>
                      </React.Fragment>
                    ))}
                    <span className="arrow">→</span>
                    <span className="c you">👩‍🏫 {plan.targetTitle}</span>
                  </div>
                  <div className="v48-goal-meta">
                    {plan.lessons != null ? `进度表 ${plan.lessons} 次课 · ` : (plan.lessonsEstimated ? `进度表未定，按总学时 ÷ 每次课学时估 ${plan.lessonsEstimated} 次课 · ` : '进度表未定，节数以生成结果为准 · ')}
                    预计调用 AI {plan.estimate.unknownLessons ? '若干' : plan.estimate.calls} 次、约 {plan.estimate.unknownLessons ? '若干' : plan.estimate.minutes} 分钟（粗估，不是承诺）。
                  </div>
                  {plan.blockers.length ? (
                    <ul className="v48-goal-blockers" data-testid="v48-goal-blockers">
                      {plan.blockers.map((b, i) => <li key={i}>⛔ {b}</li>)}
                    </ul>
                  ) : null}
                  {Array.isArray(plan.warnings) && plan.warnings.length ? (
                    <ul className="v48-goal-blockers" data-testid="v48-goal-warnings">
                      {plan.warnings.map((w, i) => <li key={i}>⚠ {w}</li>)}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
            <div className="v48-goal-foot">
              <span>🟡 自动铺路的环节会标记「AI 草稿·未复核」，随时可以回头看；实施报告仍要求全部复核过。<br />📎 手上已有课件？先选「只要课件」让 AI 铺到教学设计，到课件环节点「导入替代生成」，回来再选「只要讲稿」。</span>
              {goal === 'all' ? (
                <button type="button" className="v2-btn v2-btn-primary" data-testid="v48-goal-go" onClick={onAll}>从进度表开始 →</button>
              ) : (
                <button type="button" className="v2-btn v2-btn-primary" data-testid="v48-goal-go"
                  disabled={!plan || loading || !!planErr || (plan && plan.blockers.length > 0) || starting}
                  onClick={plan && plan.path.every((s) => s.status === 'done') ? () => onArrived(goal) : start}>
                  {plan && plan.path.every((s) => s.status === 'done') ? `直接去 ${plan.targetTitle} →` : (starting ? '启动中…' : '就这样开始 →')}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="v48-goal-progress" data-testid="v48-goal-progress">
              {/* 2026-09-06 老师实测「直接要求跳到课件，为什么还在生成设计」：只显示当前一步看不出"为什么"。
                  整条路常驻：已有的打勾、正在铺的转圈、目标环节标"你来做"，并说明依据关系。 */}
              {plan ? (
                <>
                  <div className="v48-chain" style={{ marginTop: 0, marginBottom: 6 }}>
                    {plan.path.map((s, i) => {
                      const stepsOf = (job.steps || []).filter((x) => x.stage === s.stage);
                      const doneAll = s.status === 'done' || (stepsOf.length > 0 && stepsOf.every((x) => x.ok) && (job.current || '').indexOf(s.title) < 0);
                      const active = running && (job.current || '').indexOf(s.title) >= 0;
                      // 2026-09-08 老师「显示教学设计 0/6，其实已经生成了 4 节」：只数本次跑出来的，开跑瞬间是 0。
                      //   已有的节（plan.have）和本次跳过的（已确认）都算进去：4 → 6，不再让老师以为丢了。
                      const okN = Math.max(Number(s.have) || 0, stepsOf.filter((x) => x.ok).length);
                      return (
                        <React.Fragment key={s.stage}>
                          {i ? <span className="arrow">→</span> : null}
                          <span className={`c ${doneAll ? 'done' : 'auto'}`}>
                            {s.status === 'done' ? '✓ ' : (active ? '⏳ ' : (doneAll ? '✓ ' : '🤖 '))}{s.title}
                            {s.status === 'done' ? '（已有）' : (s.need ? `（${okN}/${s.need} 节）` : '')}
                          </span>
                        </React.Fragment>
                      );
                    })}
                    <span className="arrow">→</span>
                    <span className="c you">👩‍🏫 {plan.targetTitle}（你来做）</span>
                  </div>
                  <div className="v48-goal-meta" style={{ marginTop: 0, marginBottom: 8 }}>
                    {plan.targetTitle} 需要前面这些环节做依据，AI 先替你铺好；铺好的都标「AI 草稿·未复核」，可随时回头看。
                  </div>
                </>
              ) : null}
              <div className="v48-goal-current">{running ? '⏳ ' : ''}{job.current || ''}</div>
              <ul>
                {(job.steps || []).map((s, i) => (
                  <li key={i} className={s.ok ? (s.skipped ? 'skip' : 'ok') : 'bad'}>
                    {s.ok ? (s.skipped ? '○' : '✓') : '✗'} {s.stage}{s.lessonNumber ? ` 第 ${s.lessonNumber} 节` : ''}{s.msg ? ` · ${s.msg}` : ''}{s.error ? ` · ${s.error}` : ''}
                  </li>
                ))}
              </ul>
              {(job.notes || []).length ? (
                <div className="v48-goal-notes"><b>需要你看的：</b><ul>{job.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>
              ) : null}
              {job.status === 'failed' ? <div className="v48-goal-err">铺路中断：{job.error}</div> : null}
            </div>
            <div className="v48-goal-foot">
              <span>{finished ? `完成 ${okSteps} 步${badSteps ? `，${badSteps} 步未成` : ''}` : '生成中可以关掉这个窗口，进度在左栏会继续更新。'}</span>
              {running ? <button type="button" className="v2-btn" onClick={cancel}>取消（已生成的保留）</button> : null}
              {finished && job.status !== 'failed' ? <button type="button" className="v2-btn v2-btn-primary" data-testid="v48-goal-arrive" onClick={() => onArrived(job.target)}>去 {plan?.targetTitle || '目标环节'} →</button> : null}
              {finished && job.status === 'failed' ? <button type="button" className="v2-btn v2-btn-primary" onClick={onClose}>先去处理</button> : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
