import useTeacherUnderstanding from './useTeacherUnderstanding';
import React, { useEffect, useRef, useState } from 'react';
import SupportContact from './SupportContact';

export default function MaterialIntakeAuditConversation({ notebookId, api, fingerprint, settled, onChanged, onOpenMaterial, children }) {
  const [state, setState] = useState(null), [goal, setGoal] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const epoch = useRef(0), attempted = useRef(new Set());
  const load = async ticket => {
    const response = await api.getMaterialIntakeAuditV2({ notebookId });
    if (ticket !== epoch.current) return;
    if (!response?.success) throw Error(response?.error || '资料体检暂未读回。');
    setState(response.data);
  };
  useEffect(() => { ++epoch.current; attempted.current.clear(); setState(null); setGoal(''); setError(''); setBusy(false); return () => { ++epoch.current; }; }, [notebookId]);
  useEffect(() => { if (!settled) return undefined; const ticket = epoch.current; const timer = setTimeout(() => load(ticket).catch(failure => { if (ticket === epoch.current) setError(failure.message); }), 1000); return () => clearTimeout(timer); }, [notebookId, fingerprint, settled]);
  const run = async (retry = false) => {
    const ticket = epoch.current;
    if (!state || busy) return;
    attempted.current.add(state.auditKey + ':' + (state.continuation || 0)); setBusy(true); setError('');
    try { const response = await api.runMaterialIntakeAuditV2({ notebookId, auditKey: state.auditKey, retry }); if (ticket !== epoch.current) return; if (!response?.success) throw Error(response?.error || '首轮AI审核尚未完成。'); setState(response.data); }
    catch (failure) { if (ticket === epoch.current) setError(failure.message); }
    finally { if (ticket === epoch.current) { setBusy(false); await load(ticket).catch(failure => { if (ticket === epoch.current) setError(failure.message); }); } }
  };
  useEffect(() => { if (!settled || !state?.needsAudit || busy || attempted.current.has(state.auditKey + ':' + (state.continuation || 0))) return undefined; const timer = setTimeout(() => run(), 1500); return () => clearTimeout(timer); }, [settled, state?.auditKey, state?.needsAudit, state?.continuation, busy]);
  useEffect(() => { if (state?.report?.state !== 'running') return undefined; const ticket = epoch.current; const timer = setInterval(() => load(ticket).catch(failure => { if (ticket === epoch.current) setError(failure.message); }), 4000); return () => clearInterval(timer); }, [state?.report?.state, state?.auditKey]);
  const dialogue=useTeacherUnderstanding(api,{notebookId,stage:'prep'},state?.auditKey,goal, setGoal);
  const saveGoal = async understood => {
    if(typeof understood!=='string') return dialogue.review(goal,{question:state?.coreQuestion},summary=>saveGoal(summary));
    const ticket = epoch.current; setBusy(true); setError('');
    try { const response = await api.setMaterialIntakeGoalV2({ notebookId, goal }); if (ticket !== epoch.current) return; if (!response?.success) throw Error(response?.error); setState(response.data); }
    catch (failure) { if (ticket === epoch.current) setError(failure.message); }
    finally { if (ticket === epoch.current) setBusy(false); }
  };
  const decide = async (materialId, action, conflictIndex) => {
    const ticket = epoch.current; setBusy(true); setError('');
    try { const response = await api.decideMaterialIntakeAuditV2({ notebookId, reportId: state.report.reportId, materialId, action, conflictIndex }); if (ticket !== epoch.current) return; if (!response?.success) throw Error(response?.error); setState(response.data); await onChanged(); }
    catch (failure) { if (ticket === epoch.current) setError(failure.message); }
    finally { if (ticket === epoch.current) setBusy(false); }
  };
  const evidence = refs => <details><summary>查看助手这样判断的原文依据</summary>{refs.map((ref, index) => <div key={index}><blockquote>{ref.excerpt}</blockquote><button className="v2-btn" onClick={() => onOpenMaterial(ref)}>打开原文</button></div>)}</details>;
  if (!state || (!state.sourceCount && !state.technical?.length)) return null;
  const report = state.report;
  return <section aria-label="备课助手首轮资料体检" style={{ marginTop: 12, padding: '12px 16px', background: '#F4F7F2', borderRadius: 12 }}>
    <strong>🧺 备课助手</strong>
    {dialogue.panel}
    {state.needGoal ? <><p>{state.coreQuestion}</p><input aria-label="回答备课助手的课程目标问题" value={goal} maxLength={2000} onChange={event => setGoal(event.target.value)} style={{ width: '100%' }} /><button className="v2-btn v2-btn-primary" disabled={busy || !goal.trim()} onClick={saveGoal}>告诉助手，开始审阅</button></>
      : busy || report?.state === 'running' ? <p role="status">我正在对照课程目标分课次阅读资料。{report?.progress ? `已完成 ${report.progress.completedGroups}/${report.progress.totalGroups} 组，进度已保存。` : '正在建立资料索引。'}</p>
        : state.status === 'needs-readable-source' ? <p>尚未完成AI审核：还没有可读正文。请先重新上传可读取的文件或补充原文；解析失败不代表课程内容不存在。</p>
        : !state.modelReady ? <><p>资料和读取状态已保存。AI 审核需要管理员开通，你可以先整理资料；开通后回来继续。</p><button className="v2-btn" onClick={() => load(epoch.current).catch(failure => setError(failure.message))}>检查能否继续审核</button></>
          : report?.state === 'paused' ? <><p>本轮已保存审核进度。你可以从已完成的位置继续。</p><button className="v2-btn" disabled={busy} onClick={() => run()}>继续审核</button></>
          : report?.state === 'failed' ? <><p>{report.code === 'AUDIT_INVALID' ? '本轮审核结果不完整。' : '本轮审核没有完成。'}原资料和已保存的审核进度仍在。{report.jobId ? `任务 #${report.jobId}。` : ''}</p><button className="v2-btn" disabled={busy} onClick={() => run(true)}>重试本次资料审核</button></>
            : report?.state === 'complete' ? <>
              <p role="status">{report.summary}{report.missing.length > 0 ? ` 建议先补：${report.missing[0].need}。` : ''}</p>
              <details><summary>展开缺料、疑似无关、重复和来源建议</summary>
                <p>本次目标：{state.goal}</p>
                {report.existing.map((item, index) => <div key={'have-' + index}><p>已有支持：{item.topic}</p>{evidence(item.citations)}</div>)}
                {report.missing.map((item, index) => <p key={'missing-' + index}>{item.scopeLabel ? `${item.scopeLabel}：` : ''}尚未找到的依据：{item.need}。{item.reason}（对应目标：{item.goalExcerpt}）</p>)}
                {report.irrelevant.map(item => <div key={item.materialId}><p>疑似无关，建议你决定是否暂时排除：{item.reason}（目标：{item.goalExcerpt}）</p>{evidence(item.citations)}<button className="v2-btn" disabled={busy || state.exclusions.some(row => String(row.materialId) === String(item.materialId))} onClick={() => decide(item.materialId, 'exclude')}>暂时排除，保留原件</button><button className="v2-btn" disabled={busy} onClick={() => decide(item.materialId, 'keep')}>这份仍然需要，保留使用</button></div>)}
                {report.duplicates.map((item, index) => <div key={'duplicate-' + index}><p>发现{item.materialIds.length}份正文完全相同的资料，尚未自动删除。</p>{(item.files || []).map(file => <p key={file.materialId}>{file.name} <button className="v2-btn" disabled={busy || state.exclusions.some(row => String(row.materialId) === String(file.materialId))} onClick={() => decide(file.materialId, 'exclude')}>暂时排除这份重复资料</button></p>)}</div>)}
                {report.conflicts.map((item, index) => <fieldset key={'conflict-' + index}><legend>{item.question}</legend>
                  {item.citations.map((ref, refIndex) => {
                    const selected = report.conflictSelections?.[index] === String(ref.materialId);
                    const excluded = state.exclusions.some(row => String(row.materialId) === String(ref.materialId));
                    return <div key={refIndex}><blockquote>{ref.excerpt}</blockquote>
                      <button className="v2-btn" onClick={() => onOpenMaterial(ref)}>打开原文</button>
                      <button className="v2-btn" disabled={busy || selected || excluded}
                        onClick={() => decide(ref.materialId, 'choose-conflict-source', index)}>
                        {selected ? '本处已选用这份来源' : '本处以这份来源为准'}
                      </button>
                    </div>;
                  })}
                </fieldset>)}
                <p>{state.search.message}</p>
                {report.links.map(link => <p key={link.id}><a href={link.url} target="_blank" rel="noreferrer">{link.sourceName}的来源链接</a>：{link.reason} · {link.status === 'read-extracted-text-not-verified' ? '已有提取文字，统计未核验' : '已提供链接，原文未读取／未核验'}</p>)}
              </details>
            </> : <p>资料已经保存。我会在上传稳定后自动审阅当前这一版；刷新不会重复调用模型。</p>}
    {state.technical?.length > 0 && <details><summary>有{state.technical.length}项读取或原件问题，不等于课程内容不存在</summary>{state.technical.map((item, index) => <p key={index}>{item.name}：{item.message}</p>)}</details>}
    {state.exclusions?.length > 0 && <details><summary>你已暂时排除的资料（原件仍保留）</summary>{state.exclusions.map(item => <p key={item.materialId}>{item.name} <button className="v2-btn" disabled={busy} onClick={() => decide(item.materialId, 'restore')}>恢复使用这份资料</button></p>)}</details>}
    {error && <p role="alert">这次操作未完成。可以刷新状态，或联系管理员核查。</p>}
    {(error || state.status === 'needs-model' || report?.state === 'failed') && <SupportContact
      issue={state.status === 'needs-model' ? '备课助手模型待开通' : '备课资料审核'}
      jobId={report?.jobId} />}
    {(report?.state === 'complete' || state.status === 'needs-model') && children}
  </section>;
}
