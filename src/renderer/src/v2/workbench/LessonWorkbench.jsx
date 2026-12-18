/**
 * LessonWorkbench.jsx — 按节工作台外壳（批 4 · 2026-09-07 · 老师拍板"按节来操作"）
 *
 * 顶行：备课空间、课程蓝图、课次制作，以及变更与验收、成果与共享入口。
 * 左边清单、右边详情，底部任务区保持独立；面板关闭后保留原工作页。
 *   左栏：课次 = 一节一行 + 六个圆点（教学设计/课件/讲稿/测验/作业/微课）；课程 = 备课资料/进度表/实施报告
 *   中栏：第 N 节 · 主题 → 六个产物页签 → 对话框 → 结果（现有环节组件原样承载，批量/复核分区默认藏起）→ 底部「输出 / 确认」
 *   底部：任务台（过程 / 问题）
 *
 * 纯外壳：状态与动作全部由 V2App 传入；不新增 IPC。现有 9 个环节组件作为 children 塞进 .wb-host 里。
 */
import React, { useEffect, useRef, useState } from 'react';
import { PRODUCTS, PRODUCT_NAME, STATE_LABEL } from './lesson-matrix.js';
import TaskConsole from './TaskConsole.jsx';
import RevisionReview from './RevisionReview.jsx';
import { clipboardScreenshot } from '../ConversationScreenshot';
import StageUnitStudio,{UNIT_STAGES} from './StageUnitStudio.jsx';
import ReadingSplit from './ReadingSplit.jsx';
import WorkflowRole from '../assistant/WorkflowRole.jsx';
import CourseReviewOverview from './CourseReviewOverview.jsx';

const COURSE_ITEMS = [
  { key: 'material', title: '备课资料', sub: '课标 / 教材 / 案例，一次放进来' },
  { key: 'schedule', title: '教学进度表', sub: '整门课的节次与学时' },
  { key: 'pptRefs', title: '课程参考', sub: '查看正文依据、课件版式与配图取材' },   // 2026-09-08 老师选①：课程级参考不再藏在某一节下面
  { key: 'report', title: '教学实施报告', sub: '全部确认后生成' },
];

function Dot({ state, cur, title }) {
  return <i className={`wb-dot ${state || 'none'}${cur ? ' cur' : ''}`} data-state={state || 'none'} title={title} />;
}

function Menu({ open, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open, onClose]);
  if (!open) return null;
  return <div className="wb-menu" ref={ref} role="menu">{children}</div>;
}

export default function LessonWorkbench({
  notebook, lessons = [], courseStates = {},
  tab = 'lesson', onTab,
  lesson = 0, onSelectLesson,
  product = 'design', onSelectProduct, unlocked = [],
  courseItem = 'material', onSelectCourseItem, courseLocked = {},
  busy = false, actions = {}, generateItems = [],
  showBatch = false, onToggleBatch,
  jobs = [], issues = [], onOpenIssue, onCancelJob,
  chatHint = '', onChat, chatBusy = false, chatReply = '',
  hostFallback = '', assistantStatus = '',
  revisionReview = null, reviewSampleLesson = 0,
  courseReview = null,
  children,
}) {
  const [genOpen, setGenOpen] = useState(false);
  const [outOpen, setOutOpen] = useState(false);
  const [unitStudio,setUnitStudio] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(null);
  const [assistantTarget, setAssistantTarget] = useState(null);
  useEffect(() => setReviewOpen(null), [courseReview?.notebookId]);
  const [chatText, setChatText] = useState('');
  const row = lessons.find((l) => Number(l.lessonNumber) === Number(lesson)) || null;
  const isLessonTab = tab !== 'course';
  const canOpenStudio=Boolean(isLessonTab && revisionReview?.api && UNIT_STAGES[product] && revisionReview.stage===product);
  useEffect(()=>setUnitStudio(false),[tab,product,revisionReview?.notebookId]);
  const micro = isLessonTab && product === 'video';
  const [inspectJobs, setInspectJobs] = useState(false);
  useEffect(()=>setInspectJobs(false),[micro,lesson]);
  const pstate = isLessonTab ? (row && row.products ? row.products[product] : 'none') : (courseStates[courseItem] || 'none');
  const stateChip = (st) => <span className={`wb-chip ${st}`} data-testid="wb-state">{STATE_LABEL[st] || st}</span>;
  const title = isLessonTab
    ? (row ? `第 ${row.lessonNumber} 节 · ${row.topic || '（进度表里没写主题）'}` : (lessons.length ? '选一节课' : '这门课还没有节次'))
    : ((COURSE_ITEMS.find((c) => c.key === courseItem) || {}).title || '');
  const exportItems = Array.isArray(actions.exportItems) ? actions.exportItems : (actions.exportWord ? [{ label: actions.exportLabel || 'Word 文档', run: actions.exportWord }] : []);

  return (
    <div className="wb-root" data-testid="wb-root" data-tab={tab} data-product={isLessonTab ? product : courseItem} data-lesson={isLessonTab ? lesson : ''}>
      <div className="wb-bar">
        <div className="wb-tabs" role="tablist" aria-label="课程工作区">
          <button type="button" role="tab" data-testid="wb-tab-course" aria-selected={!isLessonTab && ['material', 'pptRefs'].includes(courseItem)} onClick={() => onSelectCourseItem?.('material', false)}>备课空间</button>
          <button type="button" role="tab" data-testid="wb-tab-blueprint" aria-selected={!isLessonTab && courseItem === 'schedule'} onClick={() => onSelectCourseItem?.('schedule', Boolean(courseLocked.schedule))}>课程蓝图</button>
          <button type="button" role="tab" data-testid="wb-tab-lesson" aria-selected={isLessonTab} onClick={() => onTab && onTab('lesson')}>课次制作</button>
        </div>
        {courseReview && <div className="wb-overview-entries" aria-label="课程记录">
          <button type="button" className="wb-btn quiet" data-testid="wb-course-review" aria-haspopup="dialog" onClick={() => setReviewOpen('review')}>变更与验收</button>
          <button type="button" className="wb-btn quiet" data-testid="wb-course-assets" aria-haspopup="dialog" onClick={() => setReviewOpen('assets')}>成果与共享</button>
        </div>}
        <div className="wb-bar-right">
          {canOpenStudio && <button type="button" className="wb-btn" data-testid="wb-unit-studio" onClick={()=>setUnitStudio(true)}>{reviewSampleLesson?'样章单元审阅':'逐节审阅与选批'}</button>}
          {micro && <button type="button" className="wb-btn quiet" aria-expanded={inspectJobs} onClick={()=>setInspectJobs(v=>!v)}>{inspectJobs?'收起任务':'查看任务'}</button>}
          {showBatch ? <button type="button" className="wb-btn quiet" data-testid="wb-batch-off" onClick={() => onToggleBatch && onToggleBatch(false)}>收起批量面板</button> : null}
          {generateItems.length > 0 && <div className="wb-menu-wrap">
            <button type="button" className="wb-btn primary" data-testid="wb-generate" aria-haspopup="true" aria-expanded={genOpen} onClick={() => setGenOpen((v) => !v)}>生成 ▾</button>
            <Menu open={genOpen} onClose={() => setGenOpen(false)}>
              {generateItems.map((it, i) => (it.hr ? <hr key={`hr${i}`} /> : (
                <button type="button" key={it.key || i} role="menuitem" data-testid={`wb-gen-${it.key || i}`} disabled={it.disabled} onClick={() => { setGenOpen(false); it.run && it.run(); }}>
                  {it.title}{it.sub ? <small>{it.sub}</small> : null}
                </button>
              )))}
            </Menu>
          </div>}
        </div>
      </div>

      <ReadingSplit className="wb-main" kind="navigation">
        <aside className="wb-list" data-testid="wb-lessons">
          {isLessonTab ? (
            <>
              <div className="wb-list-head"><span>{lessons.length} 节课</span><span className="wb-legend"><span><i className="wb-dot done" />已确认</span><span><i className="wb-dot draft" />待确认</span><span><i className="wb-dot dirty" />需重看</span></span></div>
              {lessons.length ? lessons.map((l) => (
                <button type="button" key={l.lessonNumber} className="wb-lesson" data-testid={`wb-lesson-${l.lessonNumber}`} data-ln={l.lessonNumber} aria-current={Number(l.lessonNumber) === Number(lesson)} onClick={() => onSelectLesson && onSelectLesson(l.lessonNumber)}>
                  <span className="wb-ln">{String(l.lessonNumber).padStart(2, '0')}</span>
                  <span>
                    <span className="wb-lt">{l.topic || '（未命名）'}{l.hours ? <span className="wb-lh">{l.hours} 学时</span> : null}</span>
                    <span className="wb-dots">{PRODUCTS.map(([k, name]) => <Dot key={k} state={l.products && l.products[k]} cur={Number(l.lessonNumber) === Number(lesson) && product === k} title={`${name}：${STATE_LABEL[(l.products && l.products[k]) || 'none']}`} />)}</span>
                  </span>
                </button>
              )) : <div className="wb-list-empty">先到「课程蓝图」生成并确认教学进度表，节次就会出现在这里。</div>}
            </>
          ) : (
            <>
              <div className="wb-list-head"><span>整门课程</span></div>
              {COURSE_ITEMS.map((c) => (
                <button type="button" key={c.key} className="wb-lesson wb-citem" data-testid={`wb-course-${c.key}`} data-locked={Boolean(courseLocked[c.key])} aria-current={courseItem === c.key} title={courseLocked[c.key] ? (courseLocked[c.key] === true ? '还没解锁' : String(courseLocked[c.key])) : c.title} onClick={() => onSelectCourseItem && onSelectCourseItem(c.key, Boolean(courseLocked[c.key]))}>
                  <WorkflowRole role={c.key} size={38} />
                  <span><span className="wb-lt">{c.title}{courseLocked[c.key] ? <span className="wb-lh">🔒</span> : null}</span><span className="wb-lsub">{courseLocked[c.key] ? (courseLocked[c.key] === true ? '还没解锁：上游环节确认后开放' : String(courseLocked[c.key])) : c.sub}</span></span>
                  <Dot state={courseStates[c.key]} />
                </button>
              ))}
            </>
          )}
        </aside>

        <section className="wb-work">
          <div className="wb-phead-wrap">
            <div className="wb-phead"><h1 data-testid="wb-title">{title}</h1>{stateChip(pstate)}{busy ? <span className="wb-chip run">处理中…</span> : null}</div>
            {assistantStatus ? <div className="wb-status" data-testid="wb-status-line">{assistantStatus}</div> : null}
          </div>
          {isLessonTab ? (
            <div className="wb-ptabs" role="tablist" data-testid="wb-ptabs">
              {PRODUCTS.map(([k, name]) => {
                const locked = !unlocked.includes(k);
                const st = row && row.products ? row.products[k] : 'none';
                return <button type="button" key={k} role="tab" data-testid={`wb-product-${k}`} data-locked={locked} aria-selected={product === k} title={locked ? '上游还没确认，先做前面的环节' : name} onClick={() => onSelectProduct && onSelectProduct(k, locked)}><WorkflowRole role={k} /><span>{name}</span><i className={`wb-dot ${st}`} /></button>;
              })}
            </div>
          ) : <div className="wb-ptabs" />}
          <div className="wb-pane">
            {revisionReview && !hostFallback ? <RevisionReview key={`${revisionReview.notebookId}-${revisionReview.stage}-${revisionReview.lessonNumber}`} {...revisionReview} disabled={busy} openRequested={Boolean(assistantTarget && assistantTarget.notebookId === revisionReview.notebookId && assistantTarget.product === product && Number(assistantTarget.lessonNumber) === Number(lesson))} initialChat={assistantTarget?.file ? assistantTarget : null} onOpenHandled={() => setAssistantTarget(null)} /> : null}
            {/* 2026-09-08 老师「没有必要存在在这个环节中」：没有 AI 改稿通道的环节不显示这一栏（此前灰着占一行） */}
            {onChat ? <div className="wb-chat" data-testid="wb-chat">
              <span className="wb-who">让 AI 改</span>
              <input value={chatText} disabled={!onChat || chatBusy} placeholder={onChat ? (chatHint || '说一句你想怎么改，例如：第 4 页的例子换成学校食堂的燃气账') : (chatHint || '这个环节直接在下面的结果里改')} onChange={(e) => setChatText(e.target.value)} onPaste={event => {
                if (!revisionReview || typeof revisionReview.api?.readImageContent !== 'function') return;
                const file = clipboardScreenshot(event);
                if (!file) return;
                event.preventDefault();
                setAssistantTarget({ notebookId: revisionReview.notebookId, product, lessonNumber: lesson, file, message: chatText });
              }} onKeyDown={(e) => { if (e.key === 'Enter' && onChat && chatText.trim()) { onChat(chatText.trim()); setChatText(''); } }} />
              <button type="button" className="wb-btn sm" data-testid="wb-chat-send" disabled={!onChat || chatBusy || !chatText.trim()} onClick={() => { if (onChat && chatText.trim()) { onChat(chatText.trim()); setChatText(''); } }}>{chatBusy ? '改稿中…' : '发送'}</button>
            </div> : null}
            {chatReply ? <div className="wb-reply"><b>AI：</b>{chatReply}</div> : null}
            <div className={`wb-host${showBatch ? ' wb-show-batch' : ''}`} data-testid="wb-host">{hostFallback ? <div className="wb-host-fallback" data-testid="wb-host-fallback">{hostFallback}</div> : children}</div>
          </div>
          {!(isLessonTab && product === 'video') && <div className="wb-foot" data-testid="wb-foot">
            <span className="wb-meta">{actions.meta || (isLessonTab ? '直接在上面改就是修改 · 确认后下游环节以这份为准' : '')}</span>
            <span className="wb-spacer" />
            {exportItems.length ? (
              <div className="wb-menu-wrap">
                <button type="button" className="wb-btn" data-testid="wb-export" disabled={busy || actions.canExport === false} onClick={() => setOutOpen((v) => !v)}>输出 ▾</button>
                <Menu open={outOpen} onClose={() => setOutOpen(false)}>
                  {exportItems.map((it, i) => <button type="button" key={i} role="menuitem" onClick={() => { setOutOpen(false); it.run && it.run(); }}>{it.label}{it.sub ? <small>{it.sub}</small> : null}</button>)}
                </Menu>
              </div>
            ) : null}
            {actions.next ? <button type="button" className="wb-btn" data-testid="wb-next" onClick={actions.next.run} disabled={actions.next.disabled}>{actions.next.label}</button> : null}
            {actions.confirm ? <button type="button" className="wb-btn primary" data-testid="wb-confirm" disabled={busy || actions.canConfirm === false} onClick={actions.confirm}>{actions.confirmLabel || '确认'}</button> : null}
          </div>}
        </section>
      </ReadingSplit>

      {(!micro || inspectJobs) && <TaskConsole defaultOpen={!globalThis.matchMedia?.('(max-width:700px)').matches} jobs={jobs} issues={issues} onOpen={onOpenIssue} onCancel={onCancelJob} />}
      {reviewOpen && courseReview && <CourseReviewOverview {...courseReview} initialView={reviewOpen} onClose={() => setReviewOpen(null)} onOpen={item => { setReviewOpen(null); if (item.assist) setAssistantTarget({ ...item, notebookId: courseReview.notebookId }); else setAssistantTarget(null); onOpenIssue?.(item); }} />}
      {canOpenStudio && unitStudio && <StageUnitStudio key={revisionReview.notebookId+'-'+product} stage={product} api={revisionReview.api}
        notebookId={revisionReview.notebookId} initialLesson={lesson} sampleLesson={reviewSampleLesson} onChanged={revisionReview.onSaved} onClose={()=>setUnitStudio(false)}/>}
    </div>
  );
}

export { COURSE_ITEMS, PRODUCT_NAME };
