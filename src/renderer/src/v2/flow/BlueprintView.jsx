import VisualSampleReviewPanel from '../workbench/VisualSampleReviewPanel';
/**
 * BlueprintView.jsx — 第 2 步 · 课程蓝图（2026-09-29 课程会话重构 B3）
 *
 * 一张卡片 = 进度表一节（卡片数恒等于进度表节数，门禁断言）。数据只读现有产物（artifact:list：最新进度表 + 每节最新一份教学设计，已确认优先）。
 * 「一句话改全部」= reviseBlueprint{text, lessonNumbers: 全部节}；「确认蓝图，开始样章」= confirmBlueprint{sampleLesson}
 *   （后端守卫：进度表与每节设计都已确认；复核不通过的节要逐节处理）。
 * 开样章前的待补项（课件参考三类 / 进度表作业次数）从开课检查同一个通道读，给直达按钮——样章课件会在参考闸门处停下（fix_refs）。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import LessonSourceReview from './LessonSourceReview';
import BlueprintLessonCard from './BlueprintLessonCard';
import { actionItemText } from './flow-labels';

const lnOf = (a) => Number((a && a.metadata && a.metadata.lessonNumber) || (a && a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber)) || 0;
const tOf = (a) => new Date((a && (a.createdAt || a.updatedAt)) || 0).getTime() || 0;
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
    const better = !cur || (isConfirmed(a) && !isConfirmed(cur)) || (isConfirmed(a) === isConfirmed(cur) && tOf(a) > tOf(cur));
    if (better) designs.set(ln, a);
  }
  let editVersion;
  if (sch?.metadata?.lessonEditPending && rows.length) {
    const read = await api.saveScheduleV2({ notebookId, artifactId: sch.id, lessonEdit: { session: Number(rows[0].session), readOnly: true } });
    if (!read?.success) throw new Error(read?.error || '读取已修改的进度表失败');
    editVersion = read.data.version;
  }
  return { rows, designs, schedule: sch, editVersion };
}

export default function BlueprintView({ api, flow, act, busy, onGoRefs, onGoSchedule, referenceRevision }) {
  const notebookId = flow.notebookId;
  const [data, setData] = useState({ rows: [], designs: new Map(), loaded: false });
  const [check, setCheck] = useState(null);
  const [allText, setAllText] = useState('');
  const [selection, setSelection] = useState(null);
  const [sample, setSample] = useState(Number(flow.sampleLesson) || 0);
  const [err, setErr] = useState('');
  const reload = useCallback(async () => {
    try { const d = await loadBlueprint(api, notebookId); setData({ ...d, loaded: true }); } catch (e) { setErr(`读取蓝图失败：${e.message}`); }
    try { const c = await api.courseFlowIntakeCheckV2({ notebookId, flowId: flow.id }); if (c?.success) setCheck(c.data); } catch (_) { /* 待补项读不到不影响蓝图 */ }
  }, [api, notebookId, flow.id]);
  useEffect(() => { reload(); }, [reload, flow.rev, referenceRevision]);
  const lessons = data.rows.map((r) => Number(r.session));
  useEffect(() => { if (!(sample > 0) && lessons.length) setSample(Number(flow.sampleLesson) || Math.min(...lessons)); }, [lessons.join(','), flow.sampleLesson]);   // eslint-disable-line react-hooks/exhaustive-deps
  const problems = useMemo(() => {
    const m = new Map();
    const items = (flow.requiredAction && Array.isArray(flow.requiredAction.items)) ? flow.requiredAction.items : [];
    for (const it of items) if (it && typeof it === 'object' && it.lessonNumber) m.set(Number(it.lessonNumber), actionItemText(it));
    return m;
  }, [flow.requiredAction]);
  const todo = check ? (check.items || []).filter((i) => i.blocking === false && !i.ok) : [];
  const selected = selection === null ? lessons.slice(0, 1) : lessons.filter(ln => selection.includes(ln));
  const designReady = ln => {
    const design = data.designs.get(ln);
    return isConfirmed(design) && !design.dirty && design.status !== 'review_needed';
  };
  const generate = async lessonNumbers => {
    setErr('');
    try {
      const result = await act('reviseBlueprint', { lessonNumbers, generateMissing: true });
      if (!result?.success) throw new Error(result?.error || '未能开始制作，请重试。');
    } catch (error) { setErr(error.message); }
  };
  const running = Boolean(flow.activity);
  const revise = (text, lessonNumbers) => act('reviseBlueprint', { text, lessonNumbers });
  const confirm = async () => {
    setErr('');
    const r = await act('confirmBlueprint', { sampleLesson: sample });
    if (!r?.success) setErr(r?.error || '没确认上');
  };
  const [confirmingEdits, setConfirmingEdits] = useState(false);
  const cards = (<><div className="flow-cards" data-testid="flow-bp-cards">
        {data.rows.map((row) => (
          <div key={row.session} className="flow-lesson-choice">
            {!flow.plan?.firstLessonOnly && <label className="flow-lesson-check"><input type="checkbox" aria-label={`选择第 ${row.session} 节`} checked={selected.includes(Number(row.session))} onChange={e => setSelection(e.target.checked ? [...selected, Number(row.session)] : selected.filter(n => n !== Number(row.session)))} /> 选择第 {row.session} 节</label>}
          <BlueprintLessonCard api={api} notebookId={notebookId} artifactId={data.schedule?.id} row={row} design={data.designs.get(Number(row.session)) || null}
            problem={problems.get(Number(row.session)) || ''} busy={busy || running} onRevise={revise} onSaved={reload} />
          <div className="flow-actions">
            {data.schedule?.content?.teachingPlan && <LessonSourceReview api={api} notebookId={notebookId} artifactId={data.schedule.id} session={Number(row.session)} onSaved={reload} busy={busy || running} />}
            {!flow.plan?.firstLessonOnly && problems.has(Number(row.session)) && <button type="button" className="wb-btn sm" disabled={busy || running || !!data.editVersion} onClick={() => generate([Number(row.session)])}>重新生成本节</button>}
          </div></div>
        ))}
      </div>
      {data.editVersion && <div className="flow-actions">
        <span>逐节修改已保存。核对各节安排后，请确认这份教学进度表。</span>
        <button type="button" className="wb-btn" disabled={confirmingEdits || busy || running} onClick={async () => {
          setConfirmingEdits(true); setErr('');
          try {
            const result = await api.confirmScheduleV2({ notebookId, artifactId: data.schedule.id, version: data.editVersion });
            if (!result?.success) throw new Error(result?.error || '确认失败');
            await reload();
          } catch (e) { setErr(e.message); } finally { setConfirmingEdits(false); }
        }}>确认修改后的进度表</button>
      </div>}</>);
  if (flow.plan?.firstLessonOnly) return <section className="flow-screen flow-blueprint">
    <h2>制作第一节课</h2>
    <VisualSampleReviewPanel api={api} notebookId={flow.notebookId} mode="direction" revision={flow.rev} />
    <p>按老师已确认的课时和知识点安排制作第一节。可在制作页面查看并确认各份草稿。</p>
    {cards}
    {err && <p role="alert">{err}</p>}
    <button type="button" className="wb-btn primary" disabled={busy || running || !!data.editVersion || !data.rows.some(row => Number(row.session) === 1)}
      onClick={confirm}>开始制作第一节</button>
  </section>;
  return (
    <section className="flow-screen flow-blueprint" data-testid="flow-blueprint">
      <header className="flow-screen-head">
        <h2>课程蓝图 · {lessons.length} 节</h2>
        <p>点「预览本节蓝图」查看这节课教什么、怎样安排时间。点「手动编辑」修改，改好后点「保存本节蓝图」。</p>
      </header>
      {err ? <div className="flow-error" data-testid="flow-bp-err">{err}</div> : null}
      <VisualSampleReviewPanel api={api} notebookId={flow.notebookId} mode="direction" revision={flow.rev} />
      {todo.length ? (
        <div className="flow-todo" data-testid="flow-bp-todo">
          <strong>制作这节课前还需补充</strong>
          <ul className="flow-list">{todo.map((i) => <li key={i.key}>{i.label}：{(i.missing || []).join('；')}</li>)}</ul>
          <span className="flow-actions">
            {todo.some((i) => i.key === 'pptRefs') ? <button type="button" className="wb-btn sm" onClick={onGoRefs} data-testid="flow-go-refs-bp">去补课件参考</button> : null}
            {todo.some((i) => i.key === 'homework') ? <button type="button" className="wb-btn sm" onClick={onGoSchedule}>去进度表补作业次数</button> : null}
          </span>
        </div>
      ) : null}
      <div className="flow-say-all">
        <input value={allText} onChange={(e) => setAllText(e.target.value)} placeholder="一句话改全部节，例如：每节都加一个本地企业的真实案例" data-testid="flow-bp-say-all" />
        <button type="button" className="wb-btn sm" disabled={busy || running || !allText.trim() || !lessons.length} onClick={async () => { const r = await revise(allText.trim(), lessons); if (r && r.success) setAllText(''); else if (r) setErr(r.error || '没登记上'); }} data-testid="flow-bp-say-all-go">改全部</button>
      </div>
      {!data.loaded ? <div className="flow-hint">读取蓝图…</div> : (!lessons.length ? <div className="flow-hint">{running ? 'AI 正在排进度表…' : '还没有进度表'}</div> : null)}
      <div className="flow-actions">
        <label><input type="checkbox" aria-label="全选" checked={lessons.length > 0 && selected.length === lessons.length}
          ref={el => { if (el) el.indeterminate = selected.length > 0 && selected.length < lessons.length; }}
          onChange={e => setSelection(e.target.checked ? lessons : [])} /> 全选</label>
        <button type="button" className="wb-btn primary" disabled={busy || running || !!data.editVersion || !selected.length}
          onClick={() => generate(selected)}>生成所选 {selected.length} 节的教学设计</button>
        {running && <span role="status">正在处理课次，完成后可在各节卡片查看。</span>}
      </div>
      {cards}
      <div className="flow-actions flow-actions--sticky">
        <label className="flow-field flow-field--inline">
          <span>继续制作第</span>
          <select value={sample || ''} onChange={(e) => setSample(Number(e.target.value))} data-testid="flow-bp-sample">
            {lessons.map((ln) => <option key={ln} value={ln}>{ln}</option>)}
          </select>
          <span>节</span>
        </label>
        <button type="button" className="wb-btn primary" disabled={busy || running || !!data.editVersion || !designReady(sample) || !(sample > 0)} onClick={confirm} data-testid="flow-bp-confirm">确认蓝图，制作所选课次</button>
        <span className="flow-hint">{running ? '' : (designReady(sample) ? '将按本节已确认的教学设计制作配套材料。' : '请先生成并确认这一节的教学设计。')}</span>
      </div>
    </section>
  );
}
