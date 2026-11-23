import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import SchoolAssetLibrary from './SchoolAssetLibrary';
import TeachingReusePreview from './TeachingReusePreview';
import CourseDeliveryHistory from './CourseDeliveryHistory';
import './course-review-overview.css';

const labels = { missing: '未生成', draft: '待老师确认', confirmed: '已记录确认', dirty: '上游已变', 'human-review': '待教师复核' };
const basis = { unknown: '缺少完整来源记录', changed: '引用依据已变化', unchanged: '已记录依据未见变化', 'not-tracked': '来源尚未追溯', 'not-generated': '尚无成果可核对' };
const sourceNames = {
  design_doc: '教学设计', lecture_final: '讲稿', ppt_outline: '课件',
  schedule_table: '教学进度表', course_context: '课程语境档案',
};
function changeSource(reason) {
  if (reason.kind === 'rule') return '校本规则';
  if (reason.kind === 'material') return `${reason.name} · 第 ${reason.paragraph} 段`;
  return sourceNames[reason.type] || '上游成果';
}
function SourceReview({ api, notebookId, item, unit, index, lesson, onSaved }) {
  const [page, setPage] = useState(unit.sources?.find(ref => ref.candidatePage)?.candidatePage || '');
  const [section, setSection] = useState(unit.sources?.find(ref => ref.sectionTitle)?.sectionTitle || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ppt = lesson?.items.find(entry => entry.stage === 'ppt');
  const lecture = lesson?.items.find(entry => entry.stage === 'lecture');
  const isQuiz = item.stage === 'quiz';
  const stage = item.stage;
  const idKey = stage + 'Id';
  async function save(event) {
    event.preventDefault();
    if (busy || !window.confirm('确认已核对该项内容与所填课件页和讲稿小节？保存后，本节成果需重新确认。')) return;
    setBusy(true);
    setError('');
    try {
      const result = await api[stage + 'GetV2']({ [idKey]: item.artifactId });
      const artifact = result?.data?.[stage];
      if (!result?.success || !artifact?.content) throw Error(result?.error || '读取成果失败');
      const saved = await api[stage + 'SaveV2']({
        notebookId, [idKey]: item.artifactId, expectedRevision: item.revision,
        metadata: artifact.metadata, content: artifact.content,
        reviewedSources: [{
          [isQuiz ? 'questionIndex' : 'taskIndex']: index,
          pageNumber: Number(page), sectionTitle: section.trim(),
          pptId: ppt.artifactId, lectureId: lecture.artifactId,
          pptRevision: ppt.revision, lectureRevision: lecture.revision,
        }],
      });
      if (!saved?.success) throw Error(saved?.error || '保存复核失败');
      onSaved();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (ppt?.state !== 'confirmed' || lecture?.state !== 'confirmed') return <p>请先确认本节课件和正式讲稿。</p>;
  if (!item.revision) return null;
  return <details><summary>复核本项来源</summary>
    <form onSubmit={save}>
      <label>课件页码 <input type="number" min="1" step="1" required value={page} onChange={e => setPage(e.target.value)} /></label>
      <label>讲稿小节标题 <input required value={section} onChange={e => setSection(e.target.value)} /></label>
      <button type="submit" className="wb-btn" disabled={busy || !section.trim()}>{busy ? '保存中…' : '保存来源复核'}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </details>;
}
export default function CourseReviewOverview({ api, notebookId, onClose, onOpen, initialView = 'review' }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(true);
  const [onlyAttention, setOnlyAttention] = useState(true), [reload, setReload] = useState(0);
  const [view, setView] = useState(initialView);
  const leaveGuard = useRef(null);
  function navigate(action) { if (!leaveGuard.current || leaveGuard.current()) action(); }
  function changeView(next) { if (next !== view) navigate(() => setView(next)); }
  const dialog = useRef(null), close = useRef(onClose); close.current = () => navigate(onClose);
  useEffect(() => {
    let live = true; setData(null); setBusy(true); setError('');
    Promise.resolve().then(() => api.courseReviewOverviewV2({ notebookId })).then(r => {
      if (!r?.success) throw Error(r?.error || '读取课程状态失败');
      if (live) setData(r.data);
    }).catch(e => { if (live) setError(e.message); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [api, notebookId, reload]);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    const keys = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); }
      if (e.key !== 'Tab') return;
      const controls = [...dialog.current.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')].filter(el => el.getClientRects().length);
      if (!controls.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keys, true);
    return () => { document.removeEventListener('keydown', keys, true); if (previous?.isConnected) previous.focus(); };
  }, []);
  function card(item, lesson) {
    const impacts = [...(item.dependencyImpacts || []).reduce((map, d) => {
      const key = `${d.stage}:${d.lessonNumber}`;
      const previous = map.get(key);
      if (previous) previous.reasons.push(d.reason);
      else map.set(key, { ...d, reasons: [d.reason] });
      return map;
    }, new Map()).values()];
    return <article key={item.stage} className="course-review-card" data-state={item.state}>
      <h4>{item.name}<span>{labels[item.state]}</span></h4>
      <p>{basis[item.basisState]}</p>
      {item.sourceUnits?.length > 0 && <details>
        <summary>{item.stage === 'design' ? '教学设计依据' : item.stage === 'homework' ? '逐项作业依据' : '页面与题目依据'}（{item.sourceUnits.length} 项）</summary>
        <ul>{item.sourceUnits.map((unit, i) => <li key={i}>
          <p>{unit.label} · {basis[unit.state]}</p>
          {unit.origin === 'manual-source-review' && <p>来源由人工核对</p>}
          {unit.sources?.map((ref, j) => <p key={j}>
            {ref.lessonNumber ? `第 ${ref.lessonNumber} 节 · ` : ''}
            {sourceNames[ref.type] || ref.type} {ref.candidatePage ? (unit.origin === 'manual-source-review' ? '· P' : '· 定位候选 P') + ref.candidatePage : ''}
            {ref.sectionTitle ? ' · 「' + ref.sectionTitle + '」' : ''}
            {ref.sections?.length ? ' · ' + ref.sections.join('、') : ''}</p>)}
          {unit.ruleRef?.version != null && <p>生成时采用的校本规则 · v{unit.ruleRef.version}</p>}
          {unit.materials?.map((m, j) => <p key={j}>{m.name} · 第 {m.paragraph} 段</p>)}
          {unit.reasons?.map((reason, j) => <p key={j}>{changeSource(reason)}已变化，待复核</p>)}
          {['quiz', 'homework'].includes(item.stage) && unit.state !== 'unchanged' && <SourceReview api={api} notebookId={notebookId} item={item} unit={unit} index={i} lesson={lesson} onSaved={() => setReload(x => x + 1)} />}
        </li>)}</ul>
      </details>}
      {item.issues.length > 0 && <ul>{item.issues.map((text, i) => <li key={i}>{text}</li>)}</ul>}
      {impacts.length > 0 && <details>
        <summary>上游待办与影响路径（{impacts.length} 处）</summary>
        <p>建议先处理源头，再复核本环节。这里提示依赖关系，不代表下游内容已被判错。</p>
        <ul>{impacts.map((d, i) => <li key={i}>
          <p>{d.lessonNumber ? `第 ${d.lessonNumber} 节 · ` : ''}{d.path.join(' → ')}：{d.reasons.join('；')}</p>
          <button type="button" className="wb-btn" onClick={() => onOpen({ product: d.stage, lessonNumber: d.lessonNumber })}>查看源头：{d.name}</button>
        </li>)}</ul>
      </details>}
      <button type="button" className="wb-btn" onClick={() => onOpen({ product: item.stage, lessonNumber: item.lessonNumber })}>前往{item.name}</button>
      {item.artifactId && item.needsAttention && ['ppt', 'lecture', 'quiz', 'homework'].includes(item.stage) &&
        <button type="button" className="wb-btn" onClick={() => onOpen({ product: item.stage, lessonNumber: item.lessonNumber, assist: true })}>请助手协助修订</button>}
    </article>;
  }
  const groups = data ? [{ lessonNumber: 0, topic: '课程级成果', items: data.course }, ...data.lessons] : [];
  const visible = groups.map(g => ({ ...g, items: g.items.filter(i => !onlyAttention || i.needsAttention) })).filter(g => g.items.length);
  return createPortal(<div className="v2-modal-mask course-review-mask">
    <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="course-review-title" className="course-review-dialog" data-testid="course-review-overview">
      <header><div><h2 id="course-review-title">{initialView === 'assets' ? '成果与共享' : '变更与验收'}</h2><p>{initialView === 'assets' ? '查看本课成果，选择可复用内容提交学校审核。' : '集中查看待办，再到对应环节处理。'}</p></div><button type="button" className="wb-btn" onClick={() => close.current()}>关闭</button></header>
      <div className="course-review-tools">
        <button type="button" className="wb-btn" aria-pressed={view === 'review'} onClick={() => changeView('review')}>待处理事项</button>
        <button type="button" className="wb-btn" aria-pressed={view === 'assets'} onClick={() => changeView('assets')}>本课成果清单</button>
        <button type="button" className="wb-btn" aria-pressed={view === 'school'} onClick={() => changeView('school')}>校本共享库</button>
        <button type="button" className="wb-btn" aria-pressed={view === 'delivery'} onClick={() => changeView('delivery')}>导出与交付记录</button>
        <button type="button" className="wb-btn" aria-pressed={view === 'team'} onClick={() => changeView('team')}>教研组复用草案</button>
        <button type="button" className="wb-btn" aria-pressed={view === 'school-map'} onClick={() => changeView('school-map')}>学校知识图谱预览</button>
        {view === 'review' && <label><input type="checkbox" checked={onlyAttention} onChange={e => setOnlyAttention(e.target.checked)} />只看待处理</label>}
        {(view === 'review' || view === 'assets') && <button type="button" className="wb-btn" disabled={busy} onClick={() => setReload(x => x + 1)}>刷新已保存状态</button>}
        {data && (view === 'review' || view === 'assets') && <span>读取于 {new Date(data.observedAt).toLocaleTimeString()}</span>}
      </div>
      <div className="course-review-body" aria-busy={busy}>
        {busy && <p role="status">正在核对课程记录…</p>}
        {error && <p role="alert">{error}。请刷新重试。</p>}
        {data && <>{(view === 'review' || view === 'assets') && <details className="course-review-note"><summary>这些状态代表什么？</summary><p>{data.note}</p></details>}
          {view === 'team' || view === 'school-map' ? <TeachingReusePreview data={data.reusePreview} view={view} onOpen={onOpen} /> : view === 'delivery' ? <CourseDeliveryHistory key={notebookId} api={api} notebookId={notebookId} leaveGuard={leaveGuard} /> : view === 'school' ? <SchoolAssetLibrary key={notebookId} api={api} notebookId={notebookId} inventory={data.inventory || []} leaveGuard={leaveGuard} /> : view === 'assets' ? <section aria-label="本课成果清单">
            <p>共 {data.inventoryTotal || 0} 份已保存记录。仅在本课程权限内查看，尚未发布到学校共享库，也不代表已经交付。</p>
            <p>同一成果可能被原位修改；下方是当前保存状态，不是完整历史版本档案。</p>
            {(data.inventoryTotal || 0) > (data.inventory || []).length && <p>本页显示最近 {data.inventory.length} 份；更早记录仍保留在原课程中。</p>}
            <div className="course-review-grid">{(data.inventory || []).map(a => <article key={a.artifactId} className="course-review-card">
              <h4>{a.lessonNumber ? `第 ${a.lessonNumber} 节 · ` : ''}{a.name}<span>{labels[a.state]}</span></h4>
              <p>{!a.bound ? '课次关联待补' : a.current ? '当前成果记录' : '较早成果记录（未覆盖当前成果）'}</p>
              <p>保存时间：{a.savedAt && !Number.isNaN(Date.parse(a.savedAt)) ? new Date(a.savedAt).toLocaleString() : '未记录'}</p>
              <p>{basis[a.basisState]}</p>
              {a.issues.length > 0 && <ul>{a.issues.map((text, i) => <li key={i}>{text}</li>)}</ul>}
              <details><summary>记录凭据</summary><p>记录编号：{a.artifactId}</p><p>当前状态指纹：{a.fingerprint}</p><p>用于区分保存状态，不是质量评分。</p></details>
              {a.canOpen && <button type="button" className="wb-btn" onClick={() => onOpen({ product: a.stage, lessonNumber: a.lessonNumber })}>查看与编辑{a.name}</button>}
            </article>)}</div>
            {!data.inventory?.length && <p>尚无已保存成果。生成或保存后可在这里查看。</p>}
          </section> : <>
          {data.unboundCount > 0 && <p role="status">另有 {data.unboundCount} 份旧成果没有明确课次，尚未分配到下列课次，请在原环节核对。</p>}
          {!data.lessons.length && <p>还没有可识别的课次，请先查看教学进度表。</p>}
          {visible.map(g => <section key={g.lessonNumber} className="course-review-group">
            <h3>{g.lessonNumber ? `第 ${g.lessonNumber} 节 · ${g.topic || '主题待核对'}` : g.topic}</h3>
            {g.lessonNumber > 0 && !g.inSchedule && <p>该课次不在当前进度表中，保留显示以便核对原成果。</p>}
            <div className="course-review-grid">{g.items.map(item => card(item, data.lessons.find(lesson => lesson.lessonNumber === g.lessonNumber)))}</div>
          </section>)}
          {!visible.length && <p>当前筛选下没有待处理记录；这不代表课程质量已通过验收。</p>}
          </>}
        </>}
      </div>
      <footer>{view === 'school' ? '提交、审核与撤回均记录操作凭据。学校共享权限独立于课程私有权限。' : view === 'delivery' ? '交接说明由老师登记。保留更正历史，不自动确认接收或验收。' : '这里只读取已保存记录；尚未保存的编辑请回原页面处理。退出后原页面仍保留。'}</footer>
    </section>
  </div>, document.body);
}
