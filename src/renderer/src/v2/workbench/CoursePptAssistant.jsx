import ReadingSplit from './ReadingSplit';
import useTeacherUnderstanding from '../useTeacherUnderstanding';
import React, { useState } from 'react';
import WorkflowRole from '../assistant/WorkflowRole.jsx';
import './course-ppt-assistant.css';

const task = '请逐节核对已列问题。只起草有依据的改动，保留公式、数据和专业术语；需我决定的请单列。';
const status = { drafting: '正在核对', ready: '草稿待审', pending: '有事项待核对', clear: '没有可采用的改动', failed: '起草失败', saved: '已保存 · 待重新确认', saveFailed: '保存失败' };
const fieldNames = { title: '标题', pageTitle: '标题', subtitle: '副标题', keyContent: '要点', summary: '总结', dataPoint: '数据', caseExample: '案例', interactionPrompt: '课堂互动' };

export default function CoursePptAssistant({ api, notebookId, items, onPreview, onSaved, disabled, session, updateSession }) {
  const [localSession, setLocalSession] = useState({});
  const updateState = updateSession || setLocalSession;
  const { selected = [], instruction = '', results = {}, active = null, busy = false,
    completed = 0, message = '', decision = '' } = updateSession ? session || {} : localSession;
  const set = (key, value) => updateState(previous => ({
    ...previous, [key]: typeof value === 'function' ? value(previous[key] || (key === 'selected' ? [] : 0)) : value,
  }));
  const setSelected = value => set('selected', value);
  const setInstruction = value => set('instruction', value);
  const setActive = value => updateState(previous => ({ ...previous, active: value, decision: '' }));
  const setBusy = value => set('busy', value);
  const setCompleted = value => set('completed', value);
  const setMessage = value => set('message', value);
  const eligible = items.filter(item => item.artifactId);
  const targets = eligible.filter(item => selected.includes(item.lessonNumber));
  const displayed = results[active];
  const pendingLessons = eligible.filter(item => results[item.lessonNumber]?.pending?.length);
  const nextPending = pendingLessons.find(item => item.lessonNumber > active) ||
    pendingLessons.find(item => item.lessonNumber !== active);
  const ready = Object.entries(results).filter(([, result]) => ['ready', 'saveFailed'].includes(result.state) && result.checked?.length);
  const total = ready.reduce((count, [, result]) => count + result.checked.length, 0);
  const update = (id, result) => updateState(previous => ({ ...previous, results: { ...previous.results, [id]: result } }));

  async function request(method, payload) {
    const reply = await api[method]({ notebookId, stage: 'ppt', ...payload });
    if (!reply?.success) throw new Error(reply?.error || '请求失败，请重试');
    return reply.data;
  }

  const dialogue=useTeacherUnderstanding(api,{notebookId,stage:'ppt'},[selected,active,items.map(x=>[x.artifactId,x.version])],[instruction,decision].join('|'));
  async function draft(lessons, retry = false, teacherDecision = '',understood) {
    if(!understood) return dialogue.review(teacherDecision || instruction.trim() || task,lessons,summary=>draft(lessons,retry,teacherDecision,summary),restore=>{
      if(restore){
        const key=teacherDecision?'decision':'instruction';
        updateState(prev=>prev?.[key]?prev:{...prev,[key]:teacherDecision?decision:instruction});
        return;
      }
      if(teacherDecision){set('decision','');return [instruction,''].join('|');}
      setInstruction('');return ['',decision].join('|');
    });
    setBusy(true);
    setCompleted(0);
    setMessage('');
    setActive(lessons[0].lessonNumber);
    try {
      for (const lesson of lessons) {
        const lessonNumber = lesson.lessonNumber;
        const prior = results[lessonNumber];
        const baseInstruction = (retry && prior?.instruction) || instruction.trim() || task;
        const usedInstruction = teacherDecision
          ? `${baseInstruction}\n老师补充的处理意见：${teacherDecision}` : baseInstruction;
        update(lessonNumber, { state: 'drafting', instruction: usedInstruction+'\n已确认的理解：'+understood });
        try {
          const source = await request('revisionReadV2', { lessonNumber });
          if (Number(source.artifactId) !== Number(lesson.artifactId)) throw new Error('课件版本已变化，请刷新清单后重试。');
          const scope = { lessonNumber, artifactId: source.artifactId, version: source.version,
            ...(source.basis ? {basis:source.basis,operationId:globalThis.crypto?.randomUUID?.() || 'apply-'+Date.now()+'-'+Math.random().toString(36).slice(2)} : {}) };
          const result = await request('revisionSuggestV2', { ...scope, mode: 'findings', instruction: usedInstruction+'\n已确认的理解：'+understood });
          update(lessonNumber, { ...result, scope, instruction: usedInstruction, reviewedInstruction:usedInstruction+'\n已确认的理解：'+understood,
            state: result.changes.length ? 'ready' : result.pending.length ? 'pending' : 'clear',
            checked: [] });
        } catch (error) {
          update(lessonNumber, {
            ...prior, state: prior && prior.state !== 'failed' ? prior.state : 'failed',
            draftFailed: true, error: prior?.scope ? `${error.message} 上次结果已保留。` : error.message,
            instruction: usedInstruction,
          });
        }
        setCompleted(count => count + 1);
      }
    } finally { setBusy(false); }
  }

  async function save() {
    setBusy(true);
    setMessage('');
    let applied = 0;
    try {
      for (const [id, result] of ready) {
        const changes = result.changes.filter((_, index) => result.checked.includes(index)).map(({ path, text }) => ({ path, text }));
        try {
          const saved=await request('revisionApplyV2', { ...result.scope, changes,
            ...(result.offer ? {offer:result.offer,instruction:result.reviewedInstruction,generated:true,accepted:true} : {}) });
          if (result.scope.basis && !saved?.receipt?.verified) throw Error('保存状态待核对，请刷新课件。');
          if(result.scope.basis){
            const current=await request('revisionReadV2',{lessonNumber:result.scope.lessonNumber});
            if(current.version!==saved.receipt.version || current.artifactId!==result.scope.artifactId ||
               !changes.every(c=>current.fields.some(f=>JSON.stringify(f.path)===JSON.stringify(c.path)&&f.text===c.text)))
              throw Error('课件正文和本次回执不一致，请重新读取课件核对。');
          }
          update(id, { ...result, state: 'saved', checked: [] });
          applied += 1;
        } catch (error) {
          update(id, { ...result, state: 'saveFailed', error: error.message });
        }
      }
      if (applied) {
        setMessage(`已保存 ${applied} 节，需回原课件复核和重新确认。`);
        try { await onSaved?.(); }
        catch (_) { setMessage(`已保存 ${applied} 节，课次列表刷新失败，请重新打开批量页面。`); }
      }
    } finally { setBusy(false); }
  }

  return <section className="course-ppt-assistant" data-testid="course-ppt-assistant">
    <ReadingSplit kind="assistant" className="course-ppt-assistant-columns">
      <div className="course-ppt-controls"><aside><h4>选择课次</h4>
        <div className="course-ppt-actions">
          <button className="v2-btn v2-btn-xs" disabled={busy || disabled || !eligible.length}
            onClick={() => setSelected(eligible.map(item => item.lessonNumber))}>选择全部</button>
          <button className="v2-btn v2-btn-xs" disabled={busy || disabled || !selected.length} onClick={() => setSelected([])}>清空</button>
        </div>
        {items.map(item => <div className="course-ppt-lesson" key={item.lessonNumber}>
          <label><input type="checkbox" checked={selected.includes(item.lessonNumber)} disabled={busy || disabled || !item.artifactId}
            onChange={event => setSelected(current => event.target.checked ? [...current, item.lessonNumber] : current.filter(number => number !== item.lessonNumber))} />
            第 {item.lessonNumber} 节</label>
          <button className="v2-btn v2-btn-xs" onClick={() => setActive(item.lessonNumber)} aria-pressed={active === item.lessonNumber}>查看结果</button>
          <small>{item.topic && <>{item.topic} · </>}{status[results[item.lessonNumber]?.state] || (!item.artifactId ? '未生成' : item.status !== 'ok' ? '待复核' : item.confirmed ? '已确认' : '待确认')}</small>
        </div>)}
      </aside>
      <div><h4><WorkflowRole role="ppt" /> 课件助手</h4>
        <label htmlFor="course-ppt-instruction">告诉助手怎么处理所选课次</label>
        <textarea id="course-ppt-instruction" rows={5} placeholder={task} value={instruction}
          disabled={busy || disabled} onChange={event => setInstruction(event.target.value)} />
        <button className="v2-btn v2-btn-primary" disabled={busy || disabled || !targets.length}
          onClick={() => draft(targets)}>起草所选 {targets.length} 节</button>{dialogue.transcript}
        <p role="status">{busy ? `正在处理… 已起草或检查 ${completed} 节` : '请在右侧核对候选修改后再采用。'}</p>
      </div>
      </div><div className="course-ppt-result">{dialogue.output}
        <h4>{active ? `第 ${active} 节修订结果` : '修订结果'}</h4>
        {active && <button className="v2-btn v2-btn-xs" disabled={busy || disabled} onClick={() => onPreview?.({ lessonNumber: active })}>打开本节课件</button>}
        {nextPending && <button className="v2-btn v2-btn-xs" disabled={busy}
          onClick={() => setActive(nextPending.lessonNumber)}>查看下一节待核对</button>}
        {!displayed && <p>起草后可查看每一处的修改前后。</p>}
        {displayed?.error && <p role="alert">{displayed.error}</p>}
        {(displayed?.draftFailed || displayed?.state === 'saveFailed') && eligible.some(item => item.lessonNumber === active) &&
          <button className="v2-btn v2-btn-xs" disabled={busy || disabled}
            onClick={() => draft(eligible.filter(item => item.lessonNumber === active), true)}>重新起草本节</button>}
        {displayed?.state === 'saved' && <p>修改已保存。请打开本节课件复核并重新确认，再到「变更与验收」查看影响。</p>}
        {displayed?.state === 'clear' && <p>本轮没有可采用的改动。</p>}
        {['ready', 'saveFailed'].includes(displayed?.state) && <button className="v2-btn v2-btn-xs" disabled={busy || disabled}
          onClick={() => update(active, { ...displayed, checked: displayed.changes.map((_, index) => index) })}>选中本节全部修改</button>}
        {displayed?.changes?.map((change, index) => <details key={index} open={index === 0}>
          <summary>第 {change.pageNumber} 页 · {fieldNames[change.path[2]] || '正文'}</summary>
          {displayed.state !== 'saved' && <label>
            <input type="checkbox" disabled={busy || disabled} checked={displayed.checked.includes(index)} onChange={event =>
              update(active, { ...displayed, checked: event.target.checked ? [...displayed.checked, index] : displayed.checked.filter(item => item !== index) })} /> 采用这处修改
          </label>}
          <p><b>修改前</b><br />{change.before}</p><p><b>修改后</b><br />{change.text}</p>
        </details>)}
        {displayed?.pending?.length > 0 && <><h5>仍需老师核对</h5>
          <ul>{displayed.pending.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
          <label>告诉助手本节怎么处理<textarea rows={2} value={decision} disabled={busy || disabled}
            placeholder="例如：没有已确认的评分比例，请只保留评价维度。"
            onChange={event => set('decision', event.target.value)} /></label>
          <button className="v2-btn v2-btn-xs" disabled={busy || disabled || !decision.trim() || !eligible.some(item => item.lessonNumber === active)}
            onClick={() => draft(eligible.filter(item => item.lessonNumber === active), true, decision.trim())}>按我的意见重新起草本节</button>
        </>}
      </div>
    </ReadingSplit>
    <footer><span role="status">{message && <>{message}　</>}{ready.length} 节 · {total} 处修改待采用</span>
      <button className="v2-btn v2-btn-primary" disabled={busy || disabled || !total} onClick={save}>采用所选修改并保存</button>
    </footer>
  </section>;
}
