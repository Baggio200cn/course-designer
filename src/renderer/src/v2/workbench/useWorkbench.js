/**
 * useWorkbench.js — 按节工作台的接线（批 4 · 2026-09-07）
 *
 * V2App 把自己的状态与动作交进来，这里算出外壳需要的一切：当前节/产物的切换、底部栏动作、「生成」菜单、
 * 问题清单、课程级三件事的状态与锁。外壳（LessonWorkbench）是纯展示，本文件不新增 IPC。
 * 单独成文件的原因：V2App 行数阈值只许降不许升（F101）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { PRODUCTS, CHANNEL_PRODUCT, CHANNEL_LABEL, jobLabel, courseItemState, buildLessonMatrix } from './lesson-matrix.js';
import { useJobs } from './TaskConsole.jsx';
import { humanReason } from '../shell/StageHeader';
import { applyPptViewLesson } from './active-lesson.mjs';   // 2026-10-02 切节唯一实现（视图节 + lessonContext + 选中页一起换）

export function useWorkbench(d) {
  const { api, selectedNotebookId, selectedNotebook, lessonFirst, currentStage, unlockedStages, workflowState, stageArtifacts, artifactIsConfirmed, STAGE_PRIMARY_ARTIFACTS, STAGE_TITLE_MAP, scheduleState, designLessons, designState, switchDesignLesson, setPptState, pptState, videoArtifacts, microVideoBatchLessons, setMicroVideoState, microVideoState, reportState, setAssistantStatus, selectStage, handleConfirmSchedule, handleExportScheduleWord, handleGenerateSchedule, handleConfirmDesign, handleExportDesignWord, generateOneDesign, handleConfirmPpt, handleExportPpt, handleBatchGeneratePptLesson, handleConfirmMicroVideo, handleBatchGenerateMicroVideoLesson, handleMicroVideoChatPatch, handleConfirmReport, handleExportReport, handleGenerateReport, busyKey, panelBatchRunning, loadNotebookContext, setGoalPicker, arr, assistantStatus } = d;
  const [wbTab, setWbTab] = useState('lesson');
  const [wbLesson, setWbLesson] = useState(0);
  const [wbShowBatch, setWbShowBatch] = useState(false);
  const [wbChatBusy, setWbChatBusy] = useState(false);
  const [wbChatReply, setWbChatReply] = useState('');
  const wbRegRef = useRef({});
  const wbJobs = useJobs(api, selectedNotebookId);
  // 2026-09-08 老师选①：「课程 → 课件参考」= 课件环节的课程级视图（只显示参考借鉴区）；'' = 正常
  const [wbCourseView, setWbCourseView] = useState('');
  // 2026-09-08 老师「显示已经生成了进度表，进去板块却还是没生成」：目标直达/批量的单跑在 Worker 里，页面状态是老的。
  //   批 2 的浮标靠"点击刷新"兜底，批 4 藏了浮标后没人刷新。这里盯账本：这门课任何一张单从排队/在跑变成终态，
  //   就重载课程上下文（产物、圆点、各环节表单一并更新）。只在"曾见它在跑"时触发，刷新页面时已完成的单不重载。
  const wbLiveRef = useRef(new Set());
  useEffect(() => {
    const live = new Set();
    let finished = false;
    for (const j of wbJobs.jobs || []) {
      if (j.status === 'queued' || j.status === 'running') live.add(j.id);
      else if (wbLiveRef.current.has(j.id)) finished = true;
    }
    wbLiveRef.current = live;
    if (finished && selectedNotebookId && typeof loadNotebookContext === 'function') { try { loadNotebookContext(selectedNotebookId); } catch (_) { /* ignore */ } }
  }, [wbJobs.jobs]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 批 4：节 × 产物矩阵（左栏圆点 / 页签 / 问题清单的唯一数据源）
  const lessonMatrix = useMemo(() => buildLessonMatrix({
    scheduleRows: arr(scheduleState?.schedule?.schedule), designLessons, stageArtifacts,
    primaryTypes: STAGE_PRIMARY_ARTIFACTS, isConfirmed: artifactIsConfirmed, jobs: wbJobs.jobs,
  }), [scheduleState, designLessons, stageArtifacts, wbJobs.jobs]);
  useEffect(() => {
    if (!lessonMatrix.length) { if (wbLesson) setWbLesson(0); return; }
    if (lessonMatrix.some((l) => l.lessonNumber === wbLesson)) return;
    const first = lessonMatrix.find((l) => PRODUCTS.some(([k]) => l.products[k] !== 'done')) || lessonMatrix[0];
    setWbLesson(first.lessonNumber);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonMatrix]);
  useEffect(() => { setWbTab(['material', 'schedule', 'report'].includes(currentStage) || (wbCourseView === 'pptRefs' && currentStage === 'ppt') ? 'course' : 'lesson'); }, [currentStage]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setWbShowBatch(false); setWbChatReply(''); }, [currentStage, selectedNotebookId]);
  const wbPerLesson = PRODUCTS.map(([k]) => k);
  const wbIsPerLesson = wbPerLesson.includes(currentStage);
  const wbRow = lessonMatrix.find((l) => l.lessonNumber === wbLesson) || null;
  // 2026-09-26 台账 B4：批量设计确认后自动跳到课件页，「选目标节」停在最后一节而左栏是第 1 节——
  //   goNextStage 只切环节不写 viewLessonNumber；这里在进入课件页 / 左栏节变化时把左栏节同步进 pptState。
  useEffect(() => {
    if (!lessonFirst || currentStage !== 'ppt' || !wbLesson) return;
    if (Number(pptState && pptState.viewLessonNumber) === Number(wbLesson)) return;
    setPptState((prev) => applyPptViewLesson(prev, wbLesson));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStage, wbLesson]);
  const wbSelectVideoLesson = (ln) => {
    const existing = arr(videoArtifacts).filter((a) => a.type === 'video_prompt' && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) === Number(ln))
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
    const lesson = (microVideoBatchLessons || []).find((l) => Number(l.lessonNumber) === Number(ln));
    setMicroVideoState((prev) => ({
      ...prev, targetLessonNumber: Number(ln) || null,
      videoTopic: existing?.content?.videoTopic || lesson?.topic || prev.videoTopic || '',
      ...(existing?.content ? { microVideo: existing.content, jsonText: JSON.stringify(existing.content, null, 2), artifactId: existing.id, confirmed: Boolean(existing.confirmed) } : { microVideo: null, jsonText: '', artifactId: null, confirmed: false }),
    }));
  };
  const wbSelectLesson = async (ln) => {
    const n = Number(ln) || 0;
    setWbLesson(n);
    setWbChatReply('');
    if (!n) return;
    if (currentStage === 'design') { const hit = (designLessons || []).find((l) => Number(l.lessonNumber) === n); if (hit?.artifactId && hit.artifactId !== designState.artifactId) await switchDesignLesson(hit.artifactId); }
    else if (currentStage === 'ppt') setPptState((prev) => applyPptViewLesson(prev, n));
    else if (currentStage === 'video') wbSelectVideoLesson(n);
    try { await api.switchActiveLessonV2({ notebookId: selectedNotebookId, lessonNumber: n }); } catch (_) { /* ignore */ }
  };
  const wbSelectProduct = (key, locked) => {
    if (locked) { setAssistantStatus(`「${STAGE_TITLE_MAP[key] || key}」还没解锁：上游环节确认后自动开放。`); return; }
    setWbTab('lesson'); setWbCourseView('');
    selectStage(key).then(() => {
      // 切完环节把当前节带过去（设计/课件/微课要显式切；讲稿/测验/作业读 preferredLessonNumber）
      if (wbLesson) setTimeout(() => wbSelectLesson(wbLesson), 0);
    });
  };
  const wbSelectCourseItem = (key, locked) => {
    setWbTab('course');
    if (key === 'pptRefs') {
      if (locked || !unlockedStages.includes('ppt')) { setAssistantStatus('「课件参考」在课件环节解锁后开放：先确认至少一节教学设计。'); return; }
      setWbCourseView('pptRefs'); selectStage('ppt'); return;
    }
    setWbCourseView('');
    if (locked || !unlockedStages.includes(key)) { setAssistantStatus(key === 'report' ? `「教学实施报告」还没解锁：还缺 ${arr(workflowState?.reportBlockers).length || '若干'} 个环节的确认。` : `「${STAGE_TITLE_MAP[key] || key}」还没解锁。`); return; }
    selectStage(key);
  };
  const wbCourseLocked = { pptRefs: unlockedStages.includes('ppt') ? false : '课件环节解锁后开放', report: unlockedStages.includes('report') ? false : (arr(workflowState?.reportBlockers).length ? `还缺 ${arr(workflowState?.reportBlockers).length} 个环节的确认` : true), schedule: !unlockedStages.includes('schedule'), material: false };
  const wbLastProductRef = useRef('design');
  if (wbIsPerLesson) wbLastProductRef.current = currentStage;
  const wbOnTab = (t) => {
    if (t === 'course') { if (wbCourseView === 'pptRefs' && currentStage === 'ppt') setWbTab('course'); else if (!['material', 'schedule', 'report'].includes(currentStage)) { setWbCourseView(''); selectStage('material'); } else setWbTab('course'); }
    else {
      setWbTab('lesson'); setWbCourseView('');   // 先切标签（没有节次/没解锁时也能看到六个页签与提示）
      if (!wbIsPerLesson) { const want = unlockedStages.includes(wbLastProductRef.current) ? wbLastProductRef.current : wbPerLesson.find((k) => unlockedStages.includes(k)); if (want) selectStage(want).then(() => { if (wbLesson) setTimeout(() => wbSelectLesson(wbLesson), 0); }); }
    }
  };
  const wbInPptRefs = wbCourseView === 'pptRefs' && currentStage === 'ppt';
  const wbActions = (() => {
    if (wbInPptRefs) return { meta: '参考整门课共用：确认为正式参考后，生成每一节课件时自动注入', next: { label: '去课次 → 课件生成 →', run: () => wbSelectProduct('ppt') } };
    const reg = wbRegRef.current[currentStage] || {};
    const has = (k) => wbRow && wbRow.products && wbRow.products[currentStage] !== 'none' && wbRow.products[currentStage] !== 'running';
    switch (currentStage) {
      case 'schedule': return { generate: handleGenerateSchedule, confirm: handleConfirmSchedule, confirmLabel: scheduleState?.artifactId && scheduleState?.confirmed ? '已确认' : '确认进度表', canConfirm: Boolean(scheduleState?.schedule) && !scheduleState?.confirmed, exportWord: handleExportScheduleWord, exportLabel: 'Word 文档', meta: '进度表改了，下游各节产物会标「需重看」' };
      case 'design': return { confirm: handleConfirmDesign, confirmLabel: designState?.confirmed ? '已确认' : '确认', canConfirm: Boolean(designState?.design) && !designState?.confirmed, exportWord: handleExportDesignWord, exportLabel: 'Word 文档', generate: () => generateOneDesign({ lessonNumber: wbLesson }) };
      case 'ppt': return { confirm: handleConfirmPpt, confirmLabel: '确认课件', canConfirm: arr(pptState.pptPages).length > 0, exportItems: [{ label: 'PPTX 课件', run: handleExportPpt }], generate: () => handleBatchGeneratePptLesson({ lessonNumber: wbLesson }) };
      case 'lecture': return { confirm: reg.confirm, canConfirm: reg.canConfirm !== false && Boolean(reg.confirm), exportWord: reg.exportWord, exportLabel: 'Word 文档', generate: reg.generate ? () => reg.generate(wbLesson) : null, chat: reg.chat };
      case 'quiz': return { confirm: reg.confirm, canConfirm: reg.canConfirm !== false && Boolean(reg.confirm), exportWord: reg.exportWord, exportLabel: reg.exportLabel || '课堂测验 HTML', generate: reg.generate ? () => reg.generate(wbLesson) : null };
      case 'homework': return { confirm: reg.confirm, canConfirm: reg.canConfirm !== false && Boolean(reg.confirm), exportWord: reg.exportWord, exportLabel: 'Word 文档', generate: reg.generate ? () => reg.generate(wbLesson) : null };
      case 'video': return { confirm: handleConfirmMicroVideo, confirmLabel: microVideoState.confirmed ? '已确认' : '确认', canConfirm: Boolean(microVideoState.microVideo) && !microVideoState.confirmed, generate: () => window.dispatchEvent(new Event('yuke:open-micro-planner')), chat: microVideoState.microVideo && !microVideoState.microVideo._introPackage ? async (text) => { await handleMicroVideoChatPatch(text); return '方案已按指令修改（未保存），满意就在结果区点「保存」。'; } : null };
      case 'report': return { confirm: handleConfirmReport, confirmLabel: reportState?.confirmed ? '已确认' : '确认报告', canConfirm: Boolean(reportState?.report) && !reportState?.confirmed, exportItems: [{ label: 'Word 文档', run: () => handleExportReport('word') }, { label: '互动 HTML', run: () => handleExportReport('html') }, { label: 'PDF', run: () => handleExportReport('pdf') }, { label: 'Markdown', run: () => handleExportReport('markdown') }], generate: handleGenerateReport, chat: reg.chat };
      case 'material': return { next: { label: '进入下一环节：教学进度表 →', run: () => wbSelectCourseItem('schedule'), disabled: !unlockedStages.includes('schedule') }, meta: '资料备好后去进度表；没有资料也可以直接去' };
      default: return {};
    }
  })();
  // 2026-10-04 老师「生成全部教学设计没有反应、看不到批量页面」：面板在工作区最顶上，老师当时滚在某节设计正文里（实测面板在屏幕上方 3000+ 像素）——
  //   打开时把面板滚进视野（「生成 ▾ → 生成全部节」与左栏「收起 / 展开批量面板」都经这里）
  const openBatchPanel = () => {
    setWbShowBatch(true);
    const go = () => { try { const el = document.querySelector('[data-testid="wb-host"] [data-wb="batch"]') || document.querySelector('[data-testid="wb-host"] [data-step="1"]'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (_) { /* ignore */ } };
    setTimeout(go, 60); setTimeout(go, 400);   // 面板挂载 / 数据到位后各对一次位置
  };
  const wbGenerateItems = (() => {
    if (currentStage === 'video' && wbIsPerLesson) return [
      { key: 'one', title: `策划第 ${wbLesson || '?'} 节微课片头`, sub: '打开JOJO独立窗口，讨论后生成制作包草稿', disabled: !wbLesson, run: () => window.dispatchEvent(new Event('yuke:open-micro-planner')) },
      ...(!microVideoState.microVideo?._introPackage ? [{ key: 'batch', title: '查看旧版批量方案面板', sub: '旧版90–150秒方案；新片头请逐节策划', run: openBatchPanel }] : []),
    ];
    const name = STAGE_TITLE_MAP[currentStage] || currentStage;
    const items = [];
    const runGen = async () => {
      if (!wbActions.generate) return;
      setAssistantStatus(`已登记：第 ${wbLesson || ''} 节${name}生成——在后台跑，可以切走，底部任务台看进度`);
      try { const r = await wbActions.generate(); if (r && r.ok === false) window.alert(`生成没成功：${r.error || '未知'}`); }
      catch (e) { window.alert(`生成失败：${e.message}`); }
      finally { wbJobs.refresh(); loadNotebookContext(selectedNotebookId); }
    };
    if (wbIsPerLesson) items.push({ key: 'one', title: `生成第 ${wbLesson || '?'} 节的${name}`, sub: wbActions.generate ? '在后台跑，可以切走；底部任务台看进度' : '这个环节在结果区里点生成', disabled: !wbActions.generate || !wbLesson || Boolean(busyKey), run: runGen });
    else if (wbActions.generate) items.push({ key: 'one', title: `生成${name}`, sub: '在后台跑，可以切走', disabled: Boolean(busyKey), run: runGen });
    if (wbIsPerLesson) items.push({ key: 'batch', title: `生成全部节的${name}`, sub: '打开批量面板：勾选节次、一键跑完，跑完在批量复核里看', run: openBatchPanel });
    items.push({ hr: true });
    items.push({ key: 'goal', title: '只要课件 / 讲稿 / 测验作业 / 微课…', sub: '选一个目标，缺的上游由 AI 铺路（目标直达）', run: () => setGoalPicker(true) });
    return items;
  })();
  const wbIssues = useMemo(() => {
    const out = [];
    for (const row of lessonMatrix) {
      for (const [p, name] of PRODUCTS) {
        const st = row.products[p]; const arts = row.artifacts[p] || [];
        if (st === 'dirty') out.push({ lessonNumber: row.lessonNumber, product: p, productName: name, level: 'warn', text: `${name}：${humanReason((arts.find((a) => a.dirty) || {}).dirtyReason) || '上游改了，需重看'}` });
        // 2026-09-26 台账 B13②：按节写清楚；已自动确认的 → 「我看过了」；复核未过没确认的 → 「看过后点确认」
        const apArts = arts.filter((a) => a.status !== 'deleted' && a.metadata?.autoPath && a.metadata.autoPath.reviewed !== true);
        if (apArts.length) {
          const pending = apArts.some((a) => a.metadata.autoPath.pendingConfirm || !a.confirmed);
          out.push({ lessonNumber: row.lessonNumber, product: p, productName: name, level: 'warn', text: `第 ${row.lessonNumber} 节 ${name}：${pending ? 'AI 铺路生成、复核有提醒，还没确认——看一眼点「确认」' : 'AI 铺路生成并自动确认，还没经你看过——看一眼点「我看过了」'}` });
        }
      }
    }
    // 课程级：进度表也可能是铺路生成的（PRODUCTS 里没有 schedule，原来只拦报告、不提示）
    const schAp = arr(stageArtifacts && stageArtifacts.schedule).filter((a) => a && a.status !== 'deleted' && a.metadata?.autoPath && a.metadata.autoPath.reviewed !== true);
    if (schAp.length) out.push({ lessonNumber: 0, product: 'schedule', productName: '教学进度表', level: 'warn', text: '教学进度表：AI 铺路生成并自动确认，还没经你看过——看一眼点「我看过了」' });
    for (const j of wbJobs.jobs) {
      const bad = j.status === 'failed' || (j.status === 'done' && (j.result?.success === false || (j.channel === 'v2:imageBatchRun' && Number(j.progress?.failCount) > 0)));
      if (bad) out.push({ lessonNumber: Number(j.scope?.lessonNumber) || 0, product: CHANNEL_PRODUCT[j.channel], productName: CHANNEL_LABEL[j.channel] || j.channel, level: 'block', text: `${jobLabel(j)}：${j.error || j.result?.error || j.progress?.failed?.[0]?.error || '失败'}` });
    }
    return out;
  }, [lessonMatrix, wbJobs.jobs, stageArtifacts]);
  const wbOpenIssue = (it) => {
    if (it.product && wbPerLesson.includes(it.product)) { if (it.lessonNumber) setWbLesson(it.lessonNumber); wbSelectProduct(it.product, !unlockedStages.includes(it.product)); }
    else if (['schedule', 'report', 'material'].includes(it.product)) wbSelectCourseItem(it.product);
  };
  // 2026-09-26 台账 B7：新课课件还锁着时「课件参考」就是绿点——pptState 切课不清空，上一门课的已确认参考留在内存里。
  //   绿点条件：课件已解锁 + 参考属于本课（pptState.notebookId 对得上）+ 至少一份已确认。
  const pptRefsOwn = Number(pptState && pptState.notebookId) === Number(selectedNotebookId);
  const wbCourseStates = {
    material: 'none',
    pptRefs: unlockedStages.includes('ppt') && pptRefsOwn && arr(pptState && pptState.externalReferences).some((r) => r && r.confirmed) ? 'done' : 'none',
    // B3：只看最新一份主产物（STAGE_PRIMARY_ARTIFACTS），不被旧版 / 导出记录带成「已确认」
    schedule: courseItemState(stageArtifacts, 'schedule', artifactIsConfirmed, wbJobs.jobs, arr(STAGE_PRIMARY_ARTIFACTS && STAGE_PRIMARY_ARTIFACTS.schedule)),
    report: courseItemState(stageArtifacts, 'report', artifactIsConfirmed, wbJobs.jobs, arr(STAGE_PRIMARY_ARTIFACTS && STAGE_PRIMARY_ARTIFACTS.report)),
  };
  const wbChat = wbActions.chat ? async (text) => {
    setWbChatBusy(true); setWbChatReply('');
    try { const r = await wbActions.chat(text); setWbChatReply(typeof r === 'string' ? r : '已按要求修改，看一眼没问题就点「确认」。'); }
    catch (e) { setWbChatReply(`修改失败：${e.message}`); }
    finally { setWbChatBusy(false); wbJobs.refresh(); }
  } : null;
  // 上游改了的产物：底部按钮变「重新确认」（否则 confirmed=true 的脏产物按钮是灰的，老师无法把"需重看"消掉）
  if (wbRow && wbRow.products && wbRow.products[currentStage] === 'dirty' && wbActions.confirm) { wbActions.confirmLabel = '重新确认'; wbActions.canConfirm = true; }
  // 2026-09-26 台账 B13②：铺路产物已自动确认（confirmed=true）→ 按钮原来是灰的「已确认」，「还没复核」永远消不掉。
  //   改为「我看过了」：只把 autoPath.reviewed 置 true（v2:autoPathMarkReviewed），不重新确认、不把下游标脏。
  {
    const apUnread = (currentStage === 'schedule'
      ? arr(stageArtifacts && stageArtifacts.schedule)
      : arr(wbRow && wbRow.artifacts && wbRow.artifacts[currentStage]))
      .filter((a) => a && a.status !== 'deleted' && a.confirmed && a.metadata?.autoPath && a.metadata.autoPath.reviewed !== true);
    if (apUnread.length && (!wbActions.canConfirm || wbActions.confirmLabel === '已确认')) {
      wbActions.confirmLabel = '我看过了'; wbActions.canConfirm = true;
      wbActions.confirm = async () => {
        try { await api.autoPathMarkReviewedV2({ notebookId: selectedNotebookId, artifactIds: apUnread.map((a) => a.id) }); }
        finally { loadNotebookContext(selectedNotebookId); }
      };
    }
  }
  // 环节组件在 effect 里登记动作（晚一拍）：登记内容有变化才触发一次重渲染，底部按钮不会灰一下；签名不变不重渲染，避免循环
  const [, setRegTick] = useState(0);
  const regSig = useRef({});
  const wbRegister = (key) => (a) => {
    wbRegRef.current[key] = a;
    const sig = a ? [Boolean(a.confirm), a.canConfirm, Boolean(a.chat), Boolean(a.generate), Boolean(a.exportWord)].join('|') : '';
    if (regSig.current[key] !== sig) { regSig.current[key] = sig; setRegTick((t) => t + 1); }
  };
  const shellProps = {
    revisionReview: currentStage !== 'material' && !wbInPptRefs ? { api, notebookId: selectedNotebookId, stage: currentStage, lessonNumber: wbLesson, refreshToken: arr(stageArtifacts?.[currentStage]).map(a => `${a.id}:${a.updatedAt}`).join('|'), onSaved: () => loadNotebookContext(selectedNotebookId) } : null,
    notebook: selectedNotebook, lessons: lessonMatrix, courseStates: wbCourseStates,
    tab: wbTab, onTab: wbOnTab, lesson: wbLesson, onSelectLesson: wbSelectLesson,
    product: wbIsPerLesson ? currentStage : wbLastProductRef.current, onSelectProduct: wbSelectProduct, unlocked: unlockedStages,
    courseItem: wbInPptRefs ? 'pptRefs' : (['material', 'schedule', 'report'].includes(currentStage) ? currentStage : 'material'), onSelectCourseItem: wbSelectCourseItem, courseLocked: wbCourseLocked,
    busy: Boolean(busyKey) || Boolean(panelBatchRunning), actions: wbActions, generateItems: wbGenerateItems,
    showBatch: wbShowBatch, onToggleBatch: (v) => (v ? openBatchPanel() : setWbShowBatch(false)),
    jobs: wbJobs.jobs, issues: wbIssues, onOpenIssue: wbOpenIssue, onCancelJob: wbJobs.cancel,
    onChat: wbChat, chatBusy: wbChatBusy, chatReply: wbChatReply,
    chatHint: wbActions.chat ? '' : (wbIsPerLesson ? '这个环节直接在下面的结果里改' : ''),
    assistantStatus: String(assistantStatus || ''),
    hostFallback: wbTab === 'lesson' && !wbIsPerLesson ? (lessonMatrix.length ? '这一样产物的环节还没解锁：先把前面的环节确认掉。' : '还没有节次：先到「课程 → 教学进度表」生成并确认进度表，节次就会出现在左边。') : '',
  };
  // PptStage 的参考借鉴区显示模式：旧壳 all；按节工作台里课程项 only、节级页签 hide
  const wbPptRefsMode = !lessonFirst ? 'all' : (wbInPptRefs ? 'only' : 'hide');
  return { wbPptRefsMode, wbLesson, wbRegRef, wbRegister, lessonMatrix, shellProps };
}
