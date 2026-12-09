/**
 * SampleReview.jsx — 第 3 步 · 样章（2026-09-29 课程会话重构 B3）
 *
 * 左：现有按节工作台（LessonWorkbench + 现有 6 个环节组件原样承载），锁定在样章那一节——左栏只列这一节、换节 / 切到「课程」标签都不响应；
 * 右：FlowSidePanel（你改过的件 + 理由 / 一句话改 / 老师偏好面板 / 样章通过）。
 * 不新增任何生成入口：样章各件的生成与重做只走课程会话的段（v2:courseFlowAct），工作台自己的「生成 ▾」在高级模式里用。
 */
import React, { useEffect, useState } from 'react';
import LessonWorkbench from '../workbench/LessonWorkbench';
import RevisionReview from '../workbench/RevisionReview';
import HomeworkConversationWorkspace from '../HomeworkConversationWorkspace';
import QuizConversationWorkspace from '../QuizConversationWorkspace';
import SavedPptActions from './SavedPptActions';
import LessonBatchMatrix from './LessonBatchMatrix';
import MaterialEntryContext, {MaterialGalleryContext} from './material-entry-context';
import {readMaterialLocation, rememberMaterialLocation} from './material-location';
import FlowSidePanel from './FlowSidePanel';

function LegacySampleReview({ api, flow, estimate, act, busy, workbench, sampleEdits = null, onRefresh }) {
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

const materials = [['ppt','课件'],['lecture','讲稿'],['quiz','在线测验'],['homework','课后作业'],['video','教学视频任务包']];

function MaterialsWorkspace({ api, flow, act, busy, workbench, onRefresh }) {
  const sp = workbench?.shellProps;
  const rows = sp?.lessons || [];
  const [previous] = useState(() => readMaterialLocation(flow));
  const [lesson, setLesson] = useState(previous?.lesson || Number(flow.sampleLesson) || 1);
  const [stage, setStage] = useState(previous?.stage || 'ppt');
  const gallery = React.useRef(null);
  const [reviewRevision,setReviewRevision] = useState(0);
  const galleryControls = React.useMemo(()=>({opener:gallery, onClose:()=>setReviewRevision(x=>x+1)}),[]);
  const [batch, setBatch] = useState(null);
  const [entry, setEntry] = useState(previous?.entry || null);
  useEffect(() => { rememberMaterialLocation(flow, {lesson, stage, entry}); }, [flow.notebookId, flow.id, lesson, stage, entry]);
  function openCourseware(number, view) {
    setLesson(Number(number));
    setStage('ppt');
    setEntry(view);
    setBatch(null);
  }
  function openMaterial(number, nextStage) {
    setLesson(Number(number));
    setStage(nextStage);
    setEntry(null);
    setBatch(null);
    reload();
  }
  const active = rows.find(row => Number(row.lessonNumber) === lesson);
  const title = materials.find(([key]) => key === stage)[1];
  const ready = sp?.tab === 'lesson' && sp.product === stage && !sp.hostFallback && Number(sp.lesson) === lesson;
  const eligible = active?.products?.design === 'done';
  const hasCourseware = stage === 'ppt' && (entry || ['draft','done','dirty'].includes(active?.products?.ppt));
  const currentEntry = hasCourseware ? entry || 'preview' : null;
  useEffect(() => {
    if (active && Number(sp.lesson) !== lesson) sp.onSelectLesson(lesson);
  }, [lesson, Boolean(active)]);
  useEffect(() => {
    if (active && sp.unlocked?.includes(stage) && !ready && Number(sp.lesson) === lesson) sp.onSelectProduct(stage);
  }, [lesson, stage, sp?.lesson, Boolean(active), sp?.unlocked?.includes(stage)]);
  async function reload() {
    await sp?.onMaterialsSaved?.();
    await onRefresh?.();
  }
  const actions = sp?.actions || {};
  const preview = <div data-testid="material-result">
    <h3>第 {lesson} 节 · {title}</h3>
    {ready ? <MaterialGalleryContext.Provider value={galleryControls}><MaterialEntryContext.Provider key={flow.notebookId + ':' + lesson + ':' + stage} value={stage === 'lecture' ? 'lecture-conversation' : currentEntry}>{workbench.stageNodes}</MaterialEntryContext.Provider></MaterialGalleryContext.Provider> : <p>{eligible ? '可在制作清单中查看本项的制作条件和进度。' : '请先确认本节教学设计。'}</p>}
    {ready && stage !== 'lecture' && <div className="flow-material-actions">
      {stage === 'ppt' ? <SavedPptActions key={flow.notebookId + ':' + lesson} api={api} notebookId={flow.notebookId} lesson={lesson} confirmed={active?.products?.ppt === 'done'} busy={busy || sp.busy} onConfirmed={reload} reviewRevision={reviewRevision} onReview={p=>gallery.current?.open({...p,_lessonNumber:lesson})}/> : <>
      {actions.confirm && <button type="button" disabled={busy || sp.busy || !actions.canConfirm} onClick={actions.confirm}>{actions.confirmLabel || '确认本项'}</button>}
      {actions.exportWord && <button type="button" disabled={busy || sp.busy} onClick={actions.exportWord}>导出{actions.exportLabel}</button>}
      {actions.exportItems?.map(item => <button type="button" key={item.label} disabled={busy || sp.busy} onClick={item.run}>导出{item.label}</button>)}
      </>}
    </div>}
  </div>;
  return <section className="flow-screen" data-testid="flow-sample">
    <div className="flow-material-actions">
      <label>当前课次 <select value={lesson} onChange={e => { setLesson(Number(e.target.value)); setEntry(null); }}>
        {rows.map(row => <option key={row.lessonNumber} value={row.lessonNumber}>第 {row.lessonNumber} 节 · {row.title || row.topic}</option>)}
      </select></label>
      {stage === 'ppt' && !batch && workbench?.openReferences && <><button type="button" onClick={() => workbench.openReferences('style')}>参考 PPT</button><button type="button" onClick={() => workbench.openReferences('imageStyle')}>参考图片</button></>}
      <button type="button" onClick={() => setBatch({})}>批量制作</button>
      {stage === 'ppt' && workbench?.openBatchImages && <button type="button" onClick={workbench.openBatchImages}>跨课次补缺配图</button>}
    </div>
    <nav className="flow-material-actions" aria-label="课次材料">{materials.map(([key,label]) =>
      <button type="button" key={key} aria-pressed={stage === key} onClick={() => { setStage(key); setEntry(null); setBatch(null); }}>{label}</button>)}</nav>
    {batch ? <LessonBatchMatrix onOpenReferences={workbench?.openReferences} api={api} notebookId={flow.notebookId} rows={rows} {...batch} onClose={() => setBatch(null)} onSaved={reload} onOpenCourseware={openCourseware} onOpenLecture={n => openMaterial(n, 'lecture')} onOpenQuiz={n => openMaterial(n, 'quiz')} onOpenHomework={n => openMaterial(n, 'homework')}/> : stage === 'homework' ? (
      <HomeworkConversationWorkspace key={flow.notebookId + ':' + lesson} api={api} notebookId={flow.notebookId}
        lessonNumber={lesson} onSaved={reload}/>
    ) : stage === 'quiz' ? (
      <QuizConversationWorkspace key={flow.notebookId + ':' + lesson} api={api} notebookId={flow.notebookId}
        lessonNumber={lesson} onSaved={reload}/>
    ) : <>
      {hasCourseware ? <nav className="flow-material-actions" aria-label="本节课件操作">
        {[['preview','预览课件'],['edit','修改文稿'],['visual','审样与配图']].map(([key,label]) =>
          <button type="button" key={key} aria-pressed={currentEntry === key} onClick={() => setEntry(key)}>{label}</button>)}
      </nav> : stage === 'lecture' ? null : <button type="button" disabled={!eligible || busy} onClick={() => setBatch({initialSelection:[{lessonNumber:lesson,stage}]})}>制作本节{title}</button>}
      {stage === 'lecture' || currentEntry === 'preview' || currentEntry === 'visual' || (stage === 'video' && ready) ? preview :
        <RevisionReview key={lesson + ':' + stage} embedded lessonTranscript={currentEntry === 'edit'} api={api} notebookId={flow.notebookId} stage={stage} lessonNumber={lesson} onSaved={reload} refreshToken={ready ? sp.revisionReview?.refreshToken : undefined}>
          {currentEntry === 'edit' ? null : preview}
        </RevisionReview>}
    </>}
  </section>;
}

export default function SampleReview(props) {
  if (!props.flow.plan?.blueprintApproval && !['sample_review','sample_running'].includes(props.flow.status)) return <section className="flow-screen" data-testid="flow-sample">
    <h2>课次材料制作</h2><p>确认课程蓝图和本节教学设计后，即可制作课件、讲稿等材料。</p>
  </section>;
  return props.flow.plan?.blueprintApproval ? <MaterialsWorkspace {...props}/> : <LegacySampleReview {...props}/>;
}
