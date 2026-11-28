/**
 * AcceptanceBoard.jsx — 第 4 步 · 整课生成与验收（2026-09-29 课程会话重构 B3）
 *
 * 数据只读 flow.outcome（后端 course-flow-outcome.buildOutcome：batch-review 红黄绿逐节逐件；B3 拍板①口径）：
 *   红 = 复核 block / 生成失败 / 上游受阻（及本节上游又改过的真脏）→ 没有「通过」按钮，只能重做或去高级模式改；
 *   黄 = 复核只有 warn → 「我看过了，全部确认」一键确认（后端经现有确认 handler，不绕复核）；绿 = 复核 ok。
 * 默认「只看红黄」：一行一件，行数 = red + yellow（门禁断言）；「看全部」= 节 × 产物矩阵（行 / 列复用 workbench/lesson-matrix.js 的 PRODUCTS）。
 * 点格子：去高级模式对应节 / 产物（shellProps.onSelectLesson + onSelectProduct），或弹窗一句话重做（steer）。
 * 页尾：老师偏好面板（D1 · PrefsPanel）——提议在这里采纳 / 改写 / 丢弃，生效的偏好随时停用。
 * D2：「重做…」弹窗里的一句话 = 这一节这一件的生效偏好 + 重做（任何环节）；写成偏好后弹窗不关，给「升为全课」。整课生成中的进度页也挂偏好面板（样章通过时的提议可边跑边采纳）。
 */
import React, { useEffect, useState } from 'react';
import { PRODUCTS, PRODUCT_NAME } from '../workbench/lesson-matrix.js';
import SteerBox from './SteerBox';
import FlowModal from './FlowModal';
import PrefsPanel from './PrefsPanel';
import { itemLabel, stageName } from './flow-labels';

const COLOR_TEXT = { red: '必改', yellow: '提醒', green: '通过' };

function BatchProgress({ flow }) {
  const stages = (flow.plan && Array.isArray(flow.plan.batchStages)) ? flow.plan.batchStages : [];
  const idx = Number((flow.cursor && flow.cursor.stageIndex) || 0);
  const logs = (flow.segments && flow.segments.batch) || {};
  return (
    <ol className="flow-progress" data-testid="flow-batch-progress">
      {stages.map((s, i) => {
        const st = i < idx || logs[s] ? 'done' : (i === idx && flow.status === 'batch_running' ? 'running' : 'wait');
        const lg = logs[s];
        return (
          <li key={s} className={`is-${st}`}>
            <b>{stageName(s)}</b>
            <span>{st === 'running' ? '生成中…' : (lg ? `完成 ${(lg.done || []).length} 节${(lg.failed || []).length ? ` · 失败 / 受阻 ${(lg.failed || []).length}` : ''}${(lg.pending || []).length ? ` · 待确认 ${(lg.pending || []).length}` : ''}` : (st === 'done' ? '完成' : '排队'))}</span>
          </li>
        );
      })}
    </ol>
  );
}

export default function AcceptanceBoard({ api, flow, act, busy, onDrill, correction, onCorrection }) {
  const phased = Object.hasOwn(flow.plan || {}, 'blueprintApproval') && !flow.plan.firstLessonOnly;
  const [snapshot,setSnapshot] = useState(null);
  const [readError,setReadError] = useState('');
  const [loading,setLoading] = useState(false);
  const [refreshKey,setRefreshKey] = useState(0);
  useEffect(()=>{
    if (!phased || !api.courseFlowOutcomeV2) return;
    let active = true;
    setLoading(true); setReadError('');
    (async()=>{
      const r = await api.courseFlowOutcomeV2({flowId:flow.id});
      if (!r?.success) throw Error(r?.error || '无法读取本课材料。');
      if (active) setSnapshot({id:flow.id,outcome:r.data.outcome});
    })().catch(error=>{if (active) setReadError(error.message);})
      .finally(()=>{if (active) setLoading(false);});
    return ()=>{active=false;};
  },[api,phased,flow.id,flow.rev,refreshKey]);
  const oc = (phased && snapshot?.id === flow.id ? snapshot.outcome : flow.outcome) || correction?.outcome;
  const refresh = phased && <button type="button" disabled={loading} onClick={()=>setRefreshKey(n=>n+1)}>{loading?'正在读取汇总…':'刷新汇总'}</button>;
  const inspecting = phased && !['acceptance','done'].includes(flow.status);
  const readOnly = inspecting || (phased && flow.status === 'done');

  const [mode, setMode] = useState('issues');
  const steerFor = correction?.item || '';
  const setSteerFor = item => onCorrection(item ? { notebookId: flow.notebookId, item, outcome: oc } : null);
  const [msg, setMsg] = useState('');
  const [prefsBump, setPrefsBump] = useState(0);
  const running = Boolean(flow.activity);
  if (!steerFor && (flow.status === 'batch_running' || (!oc && running))) {
    return (
      <section className="flow-screen flow-accept" data-testid="flow-accept">
        <header className="flow-screen-head"><h2>整课生成中</h2><p>一个环节一段，跑完自动接下一段；可以关掉页面，回来接着看。</p></header>
        <BatchProgress flow={flow} />
        <div key="teacher-prefs" className="flow-acc-prefs" data-testid="flow-batch-prefs"><PrefsPanel api={api} notebookId={flow.notebookId} refreshKey={flow.rev} /></div>
      </section>
    );
  }
  if (!oc) return <section className="flow-screen" data-testid="flow-accept"><div className="flow-hint">{readError || (loading ? '正在读取课次材料…' : '还没有验收结果')}</div>{refresh}</section>;
  const cells = oc.cells || {};
  const issueKeys = [...(oc.red || []), ...(oc.yellow || [])];
  const unreviewedGreen = (oc.unreviewed || []).filter((k) => cells[k] && cells[k].color === 'green');
  const yellowTodo = (oc.yellow || []).filter((k) => cells[k] && !(cells[k].reviewed && !cells[k].pendingConfirm));   // 还没看过 / 草稿待确认的黄项
  const finishable = (oc.red || []).length === 0 && (oc.unreviewed || []).length === 0 && Number(oc.summary && oc.summary.total) > 0;
  const accept = async (items, label) => {
    setMsg('');
    const r = await act('acceptItems', { items });
    if (!r || !r.success) { setMsg(`${label}没成功：${(r && r.error) || '未知'}`); return; }
    const fails = (r.data && r.data.acceptFailures) || [];
    setMsg(fails.length ? `${label}：${items.length - fails.length} 件已确认；${fails.length} 件没确认上（${fails.map((f) => `${itemLabel(f.item)}：${f.error}`).join('；')}）` : `${label}：${items.length} 件已确认`);
  };
  const lessons = oc.lessons || [];
  const stages = PRODUCTS.map(([k]) => k).filter((k) => (oc.stages || []).includes(k));
  return (
    <section className="flow-screen flow-accept" data-testid="flow-accept">
      <header className="flow-screen-head">
        <h2>{flow.status === 'done' ? '验收已完成' : inspecting ? '整课汇总与交付' : '验收'}</h2>
        <p data-testid="flow-acc-summary">共 {oc.summary.total} 件：<span className="c-red">红 {oc.summary.red}</span> · <span className="c-yellow">黄 {oc.summary.yellow}</span> · <span className="c-green">绿 {oc.summary.green}</span>{oc.summary.unreviewed ? ` · 还没看过 ${oc.summary.unreviewed}` : ''}</p>
      </header>
      {refresh}
      {readError && <p role="alert">{readError}</p>}
      {inspecting && <div className="flow-actions">
        {['sample_review','blueprint_pending'].includes(flow.status) && flow.plan.blueprintApproval ?
          <button type="button" disabled={busy || running || loading} onClick={async()=>{
            const r=await act('openAcceptance'); if(!r?.success) setMsg(r?.error || '无法进入验收。');
          }}>开始验收本课材料</button> : <p>可以先查看各课次材料的完成情况。</p>}
      </div>}
      <div className="flow-acc-bar">
        <span className="flow-seg" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'issues'} onClick={() => setMode('issues')} data-testid="flow-acc-issues">只看红黄（{issueKeys.length}）</button>
          <button type="button" role="tab" aria-selected={mode === 'all'} onClick={() => setMode('all')} data-testid="flow-acc-all">看全部（节 × 产物）</button>
        </span>
        {!inspecting && <span className="flow-acc-actions">
          <button type="button" className="wb-btn sm" disabled={busy || running || readOnly || !yellowTodo.length} onClick={() => accept(yellowTodo, '黄项确认')} data-testid="flow-acc-yellow-all">我看过了，全部确认（黄 {yellowTodo.length}）</button>
          {unreviewedGreen.length ? <button type="button" className="wb-btn quiet sm" disabled={busy || running || readOnly} onClick={() => accept(unreviewedGreen, '绿项')} data-testid="flow-acc-green-all">绿项我也看过了（{unreviewedGreen.length}）</button> : null}
          {flow.status === 'done'
            ? <button type="button" className="wb-btn sm" disabled={busy} onClick={() => act('reopen')} data-testid="flow-acc-reopen">重开验收</button>
            : <button type="button" className="wb-btn primary sm" disabled={busy || running || !finishable} onClick={async () => { const r = await act('finish'); if (!r || !r.success) setMsg((r && r.error) || '没结束上'); }} data-testid="flow-acc-finish" title={finishable ? '' : '还有红项或没看过的件'}>结束验收</button>}
        </span>}
      </div>
      {msg ? <div className="flow-msg" data-testid="flow-acc-msg">{msg}</div> : null}
      {running ? <div className="flow-running">正在重做……完成后这里自动刷新</div> : null}
      {mode === 'issues' ? (
        issueKeys.length ? (
          <table className="flow-table" data-testid="flow-acc-table">
            <thead><tr><th>节</th><th>产物</th><th>结论</th><th>原因</th><th>操作</th></tr></thead>
            <tbody>
              {issueKeys.map((k) => {
                const c = cells[k] || {};
                return (
                  <tr key={k} className={`is-${c.color}`} data-testid="flow-acc-row" data-key={k} data-color={c.color} data-reviewed={c.color === 'yellow' && c.reviewed && !c.pendingConfirm ? 'true' : 'false'}>
                    <td>第 {c.lessonNumber} 节</td>
                    <td>{PRODUCT_NAME[c.stage] || stageName(c.stage)}</td>
                    <td><span className={`flow-badge is-${c.color}`}>{COLOR_TEXT[c.color]}</span>{c.color === 'yellow' && c.reviewed && !c.pendingConfirm ? <small className="flow-seen"> 已看过</small> : (c.pendingConfirm ? <small className="flow-seen"> 待确认</small> : null)}</td>
                    <td className="flow-reason">{(c.reasons || []).join('；')}</td>
                    <td className="flow-ops">
                      {c.color === 'yellow' && !(c.reviewed && !c.pendingConfirm) ? <button type="button" className="wb-btn sm" disabled={busy || running || readOnly} onClick={() => accept([k], itemLabel(k))} data-testid="flow-acc-pass">通过</button> : null}
                      <button type="button" className="wb-btn quiet sm" disabled={busy || running || readOnly} onClick={() => setSteerFor(k)} data-testid="flow-acc-steer">重做…</button>
                      <button type="button" className="wb-btn quiet sm" onClick={() => onDrill(c.lessonNumber, c.stage)} data-testid="flow-acc-drill">去高级模式看</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <div className="flow-empty" data-testid="flow-acc-clean">没有红黄项。{finishable ? '可以结束验收了。' : '还有没看过的件——点「绿项我也看过了」。'}</div>
      ) : (
        <table className="flow-table flow-matrix" data-testid="flow-acc-matrix">
          <thead><tr><th>节</th>{stages.map((s) => <th key={s}>{PRODUCT_NAME[s] || stageName(s)}</th>)}</tr></thead>
          <tbody>
            {lessons.map((ln) => (
              <tr key={ln}>
                <td>第 {ln} 节</td>
                {stages.map((s) => {
                  const k = `L${ln}:${s}`; const c = cells[k] || {};
                  return (
                    <td key={s}>
                      <button type="button" className={`flow-cell is-${c.color || 'none'}`} title={(c.reasons || []).join('；') || '通过'} onClick={() => (c.color === 'green' || readOnly ? onDrill(ln, s) : setSteerFor(k))} data-testid={`flow-cell-${k}`}>
                        {COLOR_TEXT[c.color] || '—'}{c.color === 'green' && !c.reviewed ? ' ·未看' : ''}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div key="teacher-prefs" className="flow-acc-prefs" data-testid="flow-acc-prefs"><PrefsPanel api={api} notebookId={flow.notebookId} refreshKey={`${flow.rev}:${prefsBump}`} /></div>
      {steerFor ? (
        <FlowModal title={`${itemLabel(steerFor)}：怎么处理`} onClose={() => setSteerFor('')} testid="flow-steer-modal">
          <p className="flow-p">{((cells[steerFor] || {}).reasons || []).join('；') || '通过'}</p>
          <div className="flow-actions">
            <button type="button" className="wb-btn sm" onClick={() => { const c = cells[steerFor] || {}; setSteerFor(''); onDrill(c.lessonNumber, c.stage); }} data-testid="flow-steer-modal-drill">去高级模式看这一件</button>
            <button type="button" className="wb-btn sm" disabled={busy || running} onClick={async () => { const k = steerFor; const r = await act('steer', { item: k }); if (r && r.success) setSteerFor(''); else setMsg(`${itemLabel(k)} 没登记上重做：${(r && r.error) || '未知'}`); }} data-testid="flow-steer-modal-redo">直接重做（该件 + 本节下游）</button>
          </div>
          <SteerBox api={api} notebookId={flow.notebookId} items={[{ key: steerFor }]} defaultItem={steerFor} busy={busy || running} compact onPrefsChanged={() => setPrefsBump((n) => n + 1)}
            onSubmit={async (args) => { const r = await act('steer', args); if (r && r.success) { setPrefsBump((n) => n + 1); if (!(r.data && r.data.steerPref)) setSteerFor(''); } return r; }} />
        </FlowModal>
      ) : null}
    </section>
  );
}
