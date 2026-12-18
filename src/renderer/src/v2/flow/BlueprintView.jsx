import {readMaterialLocation, rememberMaterialLocation} from './material-location';
import VisualSampleReviewPanel from '../workbench/VisualSampleReviewPanel';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import LessonSourceReview from './LessonSourceReview';
import LessonBlueprintEditor from './LessonBlueprintEditor';
import DesignPlanning from './DesignPlanning';
import RevisionReview from '../workbench/RevisionReview';
import BlueprintLessonCard from './BlueprintLessonCard';
import { actionItemText } from './flow-labels';

const lnOf = (a) => Number((a && a.metadata && a.metadata.lessonNumber) || (a && a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber)) || 0;
const tOf = (a) => new Date((a && (a.updatedAt || a.createdAt)) || 0).getTime() || 0;
const isConfirmed = (a) => a && a.confirmed === true && ['confirmed', 'exported', 'review_needed'].includes(String(a.status || ''));

export async function loadBlueprint(api, notebookId) {
  const r = await api.listArtifacts({ notebookId });
  const list = (r && r.success && Array.isArray(r.data) ? r.data : (Array.isArray(r) ? r : [])).filter((a) => a && a.status !== 'deleted');
  const sch = list.filter((a) => a.type === 'schedule_table').sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0] || null;
  const rows = ((sch && sch.content && Array.isArray(sch.content.schedule)) ? sch.content.schedule : []).filter((x) => Number(x && x.session) > 0);
  const designs = new Map();
  for (const a of list.filter((x) => x.type === 'design_doc' && x.stage === 'design')) {
    const ln = lnOf(a); if (!ln) continue;
    const cur = designs.get(ln);
    const better = !cur || tOf(a) > tOf(cur) || (tOf(a) === tOf(cur) && Number(a.id) > Number(cur.id));
    if (better) designs.set(ln, a);
  }
  let editVersion;
  if (sch && rows.length) {
    const read = await api.saveScheduleV2({ notebookId, artifactId: sch.id, lessonEdit: { session: Number(rows[0].session), readOnly: true } });
    if (!read?.success) throw new Error(read?.error || '读取已修改的进度表失败');
    editVersion = read.data.version;
  }
  return { rows, designs, schedule: sch, editVersion: sch?.metadata?.lessonEditPending ? editVersion : null, version: editVersion };
}

export default function BlueprintView({ onRefresh, api, flow, screen, navigate, act, busy, onGoRefs, onGoSchedule, onViewConfirmed, referenceRevision }) {
  const notebookId = flow.notebookId;
  const [data, setData] = useState({ rows: [], designs: new Map(), loaded: false });
  const [check, setCheck] = useState(null);
  const [previous] = useState(() => readMaterialLocation(flow));
  const [activeLesson, setActiveLesson] = useState(previous?.lesson || null);
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState(null);
  const [err, setErr] = useState('');
  const reload = useCallback(async () => {
    try { const d = await loadBlueprint(api, notebookId); setData({ ...d, loaded: true }); } catch (e) { setErr(`读取蓝图失败：${e.message}`); }
    try { const c = await api.courseFlowIntakeCheckV2({ notebookId, flowId: flow.id }); if (c?.success) setCheck(c.data); } catch (_) { /* 待补项读不到不影响蓝图 */ }
  }, [api, notebookId, flow.id]);
  useEffect(() => { reload(); }, [reload, flow.rev, referenceRevision]);
  const lessons = data.rows.map((r) => Number(r.session));
  const problems = useMemo(() => {
    const m = new Map();
    const items = (flow.requiredAction && Array.isArray(flow.requiredAction.items)) ? flow.requiredAction.items : [];
    for (const it of items) if (it && typeof it === 'object' && it.lessonNumber) m.set(Number(it.lessonNumber), actionItemText(it));
    return m;
  }, [flow.requiredAction]);
  const todo = check ? (check.items || []).filter((i) => i.blocking === false && !i.ok && i.key !== 'pptRefs') : [];
  const available = flow.plan?.firstLessonOnly ? lessons.filter(ln => ln === 1) : lessons;
  const selected = selection === null ? available.slice(0, 1) : available.filter(ln => selection.includes(ln));
  const active = available.includes(activeLesson) ? activeLesson : available[0];
  const currentRow = data.rows.find(row => Number(row.session) === active);
  const design = data.designs.get(active);
  const generate = async (lessonNumbers, text = '') => {
    setErr('');
    try {
      const result = await act('reviseBlueprint', { lessonNumbers, generateMissing: true, ...(text ? { text } : {}) });
      if (!result?.success) throw new Error(result?.error || '未能开始制作，请重试。');
    } catch (error) { setErr(error.message); }
  };
  const running = Boolean(flow.activity);
  const startLesson = async lessonNumber => {
    setErr('');
    try {
      const saved = previous?.lesson === lessonNumber ? previous : {lesson:lessonNumber, stage:'ppt', entry:null};
      rememberMaterialLocation(flow, saved);
      const result = await act('openMaterialsWorkspace', { sampleLesson: lessonNumber });
      if (!result?.success) throw new Error(result?.error || '未能开始制作本节配套材料。');
    } catch (error) { setErr(error.message); }
  };
  const handoff = async (action, args = {}) => {
    setErr('');
    try {
      const result = await act(action, args);
      if (!result?.success) throw new Error(result?.error || '操作未完成，请重试。');
    } catch (error) { setErr(error.message); }
  };
  if (screen==='design' && !flow.plan?.blueprintApproval) return <section className="flow-screen" data-testid="flow-design">
    <h2>教学设计</h2><p>确认课程蓝图后，就可以按课次制作教学设计。</p>
    <button type="button" onClick={() => navigate(2)}>去确认课程蓝图</button>
  </section>;
  if (screen==='blueprint' || !flow.plan?.blueprintApproval) return <section className="flow-screen flow-blueprint" data-testid="flow-blueprint">
    <header className="flow-screen-head"><h2>课程蓝图 · {lessons.length} 节</h2>
      <p>逐节核对知识点、资料出处和教学安排。确认后进入教学设计，选择要制作的课次。</p></header>
    <VisualSampleReviewPanel api={api} notebookId={notebookId} mode="direction" revision={flow.rev} />
    <div className="flow-cards" data-testid="flow-bp-cards">
      {data.rows.map(row => <article key={row.session} className="flow-card" data-testid={`flow-bp-card-${row.session}`}>
        <h3>第 {row.session} 节 · {row.content || row.topic}</h3>
        <LessonBlueprintEditor api={api} notebookId={notebookId} artifactId={data.schedule.id} session={Number(row.session)} busy={busy || running} onSaved={reload} />
        {data.schedule.content?.teachingPlan && <LessonSourceReview api={api} notebookId={notebookId} artifactId={data.schedule.id} session={Number(row.session)} onSaved={reload} busy={busy || running} />}
      </article>)}
    </div>
    {!lessons.length && <p>{data.loaded ? '请先完成教学进度表。' : '正在读取课程蓝图…'}</p>}
    {err && <p className="flow-error" role="alert">{err}</p>}
    {flow.plan?.blueprintApproval ? <button type="button" className="wb-btn sm" disabled={busy || running} onClick={()=>handoff('reopenCourseBlueprint')}>重新编辑课程蓝图</button> :
    <button type="button" className="wb-btn primary" disabled={busy || running || !data.version}
      onClick={() => handoff('approveCourseBlueprint', { artifactId: data.schedule.id, version: data.version })}>确认整门课蓝图，进入教学设计</button>}
  </section>;
  return (
    <section className="flow-screen" data-testid="flow-design">
      <header className="flow-screen-head"><h2>教学设计</h2>
        {onViewConfirmed && <button type="button" className="wb-btn sm" disabled={busy || editing} onClick={onViewConfirmed}>查看已确认蓝图</button>}
        <p>勾选要制作的课次。教学设计会采用已确认的课程蓝图。</p>
      </header>
      {err && <p className="flow-error" role="alert">{err}</p>}
      {todo.length ? (
        <div className="flow-todo" data-testid="flow-bp-todo">
          <strong>制作这节课前还需补充</strong>
          <ul className="flow-list">{todo.map((i) => <li key={i.key}>{i.label}：{(i.missing || []).join('；')}</li>)}</ul>
          <span className="flow-actions">
            {todo.some((i) => i.key === 'homework') ? <button type="button" className="wb-btn sm" onClick={onGoSchedule}>去进度表补作业次数</button> : null}
          </span>
        </div>
      ) : null}
      {!data.loaded ? <div className="flow-hint">读取蓝图…</div> : (!lessons.length ? <div className="flow-hint">{running ? 'AI 正在排进度表…' : '还没有进度表'}</div> : null)}
      <div className="flow-actions">
        <label><input type="checkbox" aria-label="全选" checked={available.length > 0 && selected.length === available.length}
          ref={el => { if (el) el.indeterminate = selected.length > 0 && selected.length < available.length; }}
          onChange={e => setSelection(e.target.checked ? available : [])} /> 全选</label>
        <button type="button" className="wb-btn primary" disabled={busy || running || !!data.editVersion || !selected.length || editing}
          onClick={() => generate(selected)}>生成所选 {selected.length} 节的教学设计</button>
        {running && <span role="status">正在处理课次，完成后可在各节卡片查看。</span>}
      </div>
      <div className="flow-cards" data-testid="flow-design-cards">
        {data.rows.filter(row => available.includes(Number(row.session))).map(row => {
          const ln = Number(row.session), item = data.designs.get(ln);
          const ready = isConfirmed(item) && !item.dirty && item.status !== 'review_needed';
          return <div key={ln} className="flow-card flow-lesson-choice" data-testid={`design-choice-${ln}`}>
            <label className="flow-lesson-check"><input type="checkbox" aria-label={`选择第 ${ln} 节`} checked={selected.includes(ln)}
              onChange={e => setSelection(e.target.checked ? [...selected, ln] : selected.filter(n => n !== ln))} />
              第 {ln} 节 · {row.content || row.topic}</label>
            <span>{ready ? '设计已确认' : item ? '设计待确认' : '教学设计尚未生成'}</span>
            <button type="button" className="wb-btn sm" aria-pressed={active===ln} disabled={editing && active!==ln}
              onClick={() => setActiveLesson(ln)}>查看第 {ln} 节教学设计</button>
            {data.schedule?.content?.teachingPlan && <LessonSourceReview key={data.schedule.id+':'+ln} api={api} notebookId={notebookId} artifactId={data.schedule.id} session={ln} onSaved={async()=>{ await reload(); await onRefresh?.(); }} busy={busy || running || editing} />}
            {!ready && problems.has(ln) && <><span role="status">{problems.get(ln)}</span>
              <button type="button" className="wb-btn sm" disabled={busy || running || editing} onClick={() => generate([ln])}>重新生成本节</button></>}
          </div>;
        })}
      </div>
      {currentRow && !design && <DesignPlanning key={notebookId+':'+active+':'+data.version}
        api={api} notebookId={notebookId} row={currentRow} schedule={data.schedule.content}
        disabled={busy||running||editing||!!data.editVersion} generate={generate}/>}
      {currentRow && design && <RevisionReview key={`${notebookId}:${active}`} embedded api={api} notebookId={notebookId}
        stage="design" lessonNumber={active} refreshToken={`${flow.rev}:${design?.updatedAt || design?.id || ''}`} disabled={busy || running || editing || !design} onSaved={reload}>
        <BlueprintLessonCard api={api} notebookId={notebookId} row={currentRow} design={design} problem={isConfirmed(design) && !design.dirty ? undefined : problems.get(active)}
          busy={busy || running} onEditing={setEditing} onContinue={startLesson} onSaved={reload} />
      </RevisionReview>}
    </section>
  );
}
