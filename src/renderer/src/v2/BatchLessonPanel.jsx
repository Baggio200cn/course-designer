/*
 * BatchLessonPanel.jsx — 多节批量面板（2026-06 簇B-3）
 *
 * 通用组件：任一"按节"阶段（PPT/讲稿/测验/作业/视频）传入节次列表 + 单节生成函数，
 * 即得：节次状态列表 + 一键批量本阶段所有节 + 进度条 + 失败清单 + 只重试失败项。
 * 编排逻辑复用 batch-runner（顺序+退避+断点续跑）。老师"先做完36个再下一步"。
 *
 * Props:
 *   stageLabel   string                       阶段名（如 "PPT课件"）
 *   lessons      [{lessonNumber, topic, done}]节次列表（done=该节本阶段已产出/已确认）
 *   generateOne  (lesson)=>Promise<{ok,error}>单节生成（由各阶段提供，内部按 lessonNumber 取源+生成+确认）
 *   busy         boolean                      外部忙标志（禁用按钮）
 */
import React, { useMemo, useRef, useState } from 'react';
import { runBatch as runBatchLessons } from './batch-runner';   // 2026-09-08 改名：组件内另有同名 runBatch（点击入口），此前被遮蔽 → 点开始无限递归，永远下不了单
// 2026-09-08 老师拍板「A+B」：Web 模式每节 = 账本一张单，同时投 K 张（默认 4，与 Worker 并发和上游闸门对齐；
//   服务器可用 YUKE_LESSON_CONCURRENCY 调）；桌面版仍一节一节（直连上游，突发限流教训仍在）。
const lessonConcurrency = () => (typeof window !== 'undefined' && window.__YUKE_WEB__) ? (Number(window.__YUKE_WEB__.lessonConcurrency) || 4) : 1;
import { fetchUsageSummary, BatchCostBill } from './usage-cost';
import { beginBatch, pendingBatch, clearPending, BATCH_KEEP_OPEN_HINT } from './workbench/batch-guard';   // 2026-09-20 批量守护：常亮锁 + 关页提醒 + 中断续跑   // P1 环节账单（仅 Web 生效）

/** 2026-09-26 台账 B10：上游没确认的节不在名单里——在面板顶部把节号说清楚（F49 同色）。两处（面板内 / 不足 2 节的提示）共用 */
export function UpstreamPendingNote({ pending }) {
  const ls = (pending && Array.isArray(pending.lessons) ? pending.lessons : []).filter((n) => Number(n) > 0);
  if (!ls.length) return null;
  return (
    <div data-testid="batch-upstream-pending" style={{ margin: '0 0 8px', padding: '8px 12px', borderRadius: 6, fontSize: 13, background: '#FFFBEB', border: '1px solid #FDBA74', color: '#9A3412' }}>
      ⚠ 第 {ls.join('、')} 节的<b>{pending.label || '上游产物'}</b>还没确认，不在下面的名单里——{pending.hint || '先去对应环节的批量复核里处理'}
      {pending.action ? <button className="v2-btn v2-btn-xs" style={{ marginLeft: 8 }} onClick={pending.action.run}>{pending.action.label}</button> : null}
    </div>
  );
}

export default function BatchLessonPanel({
  stageLabel = '本阶段', lessons = [], generateOne, busy = false,
  postFix = null,     // 2026-08-22 三期 #7 Shift-left：{ label, run:(lessonNumber)=>Promise<res> } 生成后自动 AI 先修一轮（可关）
  onPreviewLesson, onPreviewAll, api,
  // 2026-08-06 老师要求：「可以随机点击每一节，譬如点第1节到第23节，
  //   然后自动统计出23节要批量生成」。settingsSlot 用来挂阶段专属设置（如信息图版式）。
  notebookId = 0,
  settingsSlot = null,
  concurrency = null,   // 2026-09-08：环节可指定并发（课件 2：每节内部已 4 路，先出第一节）
  preflight = null,   // 2026-09-08：开跑前一次性校验 (lessons)=>Promise<{ok,error}>，不过就直接说原因（不进退避重试）
  onBatchFinished,   // 2026-08-06：批量结束后通知父组件刷新复核面板（此前只在挂载时质检一次 → 老师跑完看到 0 节）
  upstreamPending = null,   // 2026-09-26 台账 B10：{ label:'讲稿', lessons:[3,5], action?:{label,run} } 上游没确认的节——原来直接从名单里消失，没有任何说明
  // 2026-09-27 服务端托管化第一块：{ stage, item:(lesson)=>payload, courseName? }。Web 版有任务台时，整批交给服务器上的「批量运行单」跑——
  //   关页面 / 合盖 / 换电脑都不影响；进度、名单、续跑都从服务器读。桌面版 / 无任务台时照旧走页面端 runBatch。
  serverRun = null,
}) {
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);   // 点了停止、但当前节还在收尾
  const [progress, setProgress] = useState(null);   // {phase, lessonNumber, index, total, attempt, waitMs, error, doneCount, failCount}
  const [result, setResult] = useState(null);       // {done, failed, skipped, aborted}
  const [preflightError, setPreflightError] = useState('');
  // 2026-09-20 录屏实测：批量由页面端登记，关页面 / 电脑休眠会让没开始的节停下——回来时据本机记录提示一键续跑
  const [interrupted, setInterrupted] = useState(() => pendingBatch(notebookId, { kind: 'lessons', stage: stageLabel }));
  React.useEffect(() => { setInterrupted(pendingBatch(notebookId, { kind: 'lessons', stage: stageLabel })); }, [notebookId, stageLabel]);   // 2026-09-08：开跑前校验没过的原因
  // 2026-09-08 老师「预计剩余时间」：本次已完成节的实际耗时中位数 × 剩余节数 ÷ 并发；首节完成前不猜
  const timingRef = useRef({ start: {}, durations: [] });
  const stopAskedRef = useRef(false);   // 老师主动点了「停止批量」（区别于被动中止）
  const [eta, setEta] = useState(null);
  const notifyDone = (r) => {
    const msg = `批量${stageLabel}${r.pausedReason ? '已暂停' : '完成'}：成功 ${r.done.length} · 失败 ${r.failed.length}${r.aborted ? '（已中止）' : ''}`;
    try { if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('驭课 · 批量完成', { body: msg }); } catch (_) { /* ignore */ }
    try { const ac = new (window.AudioContext || window.webkitAudioContext)(); [660, 880].forEach((f, i) => { const o = ac.createOscillator(); const g = ac.createGain(); o.frequency.value = f; g.gain.value = 0.08; o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + i * 0.18); o.stop(ac.currentTime + i * 0.18 + 0.15); }); } catch (_) { /* ignore */ }
    try { const t0 = document.title; if (!/^✅/.test(t0)) { document.title = '✅ 批量完成 · ' + t0; const back = () => { document.title = t0; window.removeEventListener('focus', back); }; window.addEventListener('focus', back); } } catch (_) { /* ignore */ }
  };
  // 三期 #7：Shift-left——生成完立刻让 AI 按复核结果修一轮，再给老师批（默认开，记在 localStorage）
  const sfKey = 'yk.shiftLeft.' + String(stageLabel);
  const [shiftLeft, setShiftLeft] = useState(() => { try { const v = window.localStorage.getItem(sfKey); return v === null ? true : v === '1'; } catch (_) { return true; } });
  const [fixNotes, setFixNotes] = useState({});   // lessonNumber → 一句话修复摘要
  const toggleShiftLeft = (v) => { setShiftLeft(v); try { window.localStorage.setItem(sfKey, v ? '1' : '0'); } catch (_) { /* ignore */ } };
  const summarizeFix = (res) => {
    if (!res || !res.success) return '先修失败：' + (res && res.error ? String(res.error).slice(0, 60) : '未知');
    const d = res.data || {};
    if (d.nothingToFix) return d.skippedReason === 'no-knowledge-list' ? '先修跳过（没有知识点清单）' : '无需修';
    const b = Array.isArray(d.before) ? d.before.length : null; const a = Array.isArray(d.after) ? d.after.length : null;
    const parts = [];
    if (b !== null && a !== null) parts.push(`问题/缺口 ${b}→${a}`);
    if (d.extended || d.inserted || d.rewritten) parts.push(`扩写${(d.extended || []).length}/新增${(d.inserted || []).length}/改写${(d.rewritten || []).length}页`);
    if (Array.isArray(d.skipped) && d.skipped.length) parts.push(`留给老师 ${d.skipped.length} 项`);
    return parts.join(' · ') || '已修';
  };
  const [liveDone, setLiveDone] = useState([]);
  const [costBill, setCostBill] = useState(null);   // P1：本批 AI 账单（Web）
  const costBaseRef = useRef(null);      // 本次批量已完成节次（边跑边亮✓，可点预览）
  const abortRef = useRef(null);

  // ── 2026-09-27 服务器端批量（批量运行单）────────────────────────────────
  const serverMode = Boolean(serverRun && serverRun.stage && typeof window !== 'undefined' && window.__YUKE_WEB__ && api && typeof api.batchRunStartV2 === 'function' && typeof api.batchRunStatusV2 === 'function');
  const srvRef = useRef({ runId: 0, live: false, seenLive: false, doneCount: -1 });
  const srvTimer = useRef(null);
  const dismissKey = `yuke:batchrun-dismissed:${notebookId}:${serverRun && serverRun.stage}`;
  const applyServerStatus = (d) => {
    if (!d || !d.runId) return;
    const pg = d.progress && d.progress.kind === 'batch' ? d.progress : null;
    const live = d.status === 'queued' || d.status === 'running';
    const s = srvRef.current;
    const isNewRun = s.runId !== d.runId;
    s.runId = d.runId;
    if (pg) {
      const active = Array.isArray(pg.active) ? pg.active : [];
      setProgress({
        phase: pg.retry ? 'retry' : 'start', lessonNumber: pg.retry ? pg.retry.lessonNumber : (active[0] || null), attempt: pg.retry ? pg.retry.attempt : 1,
        waitMs: pg.retry ? pg.retry.waitMs : 0, error: pg.retry ? pg.retry.error : '', total: pg.total || (d.lessons || []).length,
        doneCount: pg.doneCount || 0, failCount: pg.failCount || 0, active, index: (pg.doneCount || 0) + (pg.failCount || 0),
      });
      setLiveDone(Array.isArray(pg.done) ? pg.done : []);
      if (pg.fixNotes && typeof pg.fixNotes === 'object') setFixNotes(pg.fixNotes);
      // 预计剩余：服务器记的每节实际耗时中位数 × 剩余 ÷ 并发（首节完成前不猜）
      const durs = Array.isArray(pg.durations) ? pg.durations.slice().sort((a, b) => a - b) : [];
      const remaining = Math.max(0, (pg.total || 0) - (pg.doneCount || 0) - (pg.failCount || 0));
      setEta(durs.length && remaining > 0 ? Math.round(durs[Math.floor(durs.length / 2)] * remaining / Math.max(1, Math.min(remaining, active.length || 1)) / 60000) : (remaining > 0 ? null : 0));
      if (s.doneCount >= 0 && (pg.doneCount || 0) > s.doneCount && typeof onBatchFinished === 'function') { try { onBatchFinished({ partial: true }); } catch (_) { /* 不阻断 */ } }   // 每完成一节刷新一次名单 / 复核
      s.doneCount = pg.doneCount || 0;
    }
    if (live) { s.live = true; s.seenLive = true; setRunning(true); setInterrupted(null); return; }
    // 终态
    const wasLive = s.live; s.live = false;
    setRunning(false); setStopping(false);
    const r = { done: pg && Array.isArray(pg.done) ? pg.done : [], failed: pg && Array.isArray(pg.failed) ? pg.failed : [], skipped: pg && Array.isArray(pg.skipped) ? pg.skipped : [], awaitingConfirm: pg?.awaitingConfirm || [], aborted: d.status === 'cancelled' || !!pg?.pausedReason, pausedReason: pg?.pausedReason || '', reviewBlueprint: pg?.reviewBlueprint === true };
    if (pg && (wasLive || isNewRun)) setResult(r);
    if (wasLive && s.seenLive) {
      notifyDone(r);
      // 本批账单：开跑时记过基线（本页从头开着）才算；换设备 / 刷新后回来的不算（与页面端批量同一口径）
      if (costBaseRef.current) {
        const base0 = costBaseRef.current; costBaseRef.current = null;
        Promise.race([fetchUsageSummary(notebookId), new Promise((res) => setTimeout(() => res(null), 5000))]).then((after) => {
          if (!after || !base0) return;
          const b0 = base0.total; const a1 = after.total;
          const bill = {
            calls: a1.calls - b0.calls, tokensIn: a1.tokensIn - b0.tokensIn, tokensOut: a1.tokensOut - b0.tokensOut, cny: a1.cny - b0.cny,
            remaining: after.quota && after.quota.remaining != null ? after.quota.remaining : null,
            perLesson: r.done.length ? (a1.cny - b0.cny) / r.done.length : null,
            creditMode: Boolean(after.quota && after.quota.mode === 'credit'),
            credit: (after.credit && base0.credit && after.credit.courseUsed != null && base0.credit.courseUsed != null) ? after.credit.courseUsed - base0.credit.courseUsed : null,
          };
          if (bill.calls > 0) { setCostBill(bill); try { window.dispatchEvent(new Event('yuke:cost-updated')); } catch (_) { /* ignore */ } }
        }).catch(() => {});
      }
      if (typeof onBatchFinished === 'function') { try { onBatchFinished(r); } catch (_) { /* 不阻断 */ } }
      try { window.dispatchEvent(new CustomEvent('yuke:batch-running', { detail: false })); } catch (_) { /* ignore */ }
    }
    // 上次没做完（被停 / 失败 / 中途出错）→ 续跑横幅：还剩哪些节（已完成的不重做）
    let dismissed = ''; try { dismissed = window.localStorage.getItem(dismissKey) || ''; } catch (_) { /* ignore */ }
    const left = (d.lessons || []).filter((n) => !r.done.includes(n));
    if ((d.status === 'cancelled' || d.status === 'failed' || r.pausedReason) && left.length && String(d.runId) !== dismissed) setInterrupted({ lessons: left, server: true, runId: d.runId, reason: r.pausedReason || (d.status === 'failed' ? (d.error || '运行单出错') : '被停止') });
  };
  const pollServer = async () => {
    clearTimeout(srvTimer.current);
    if (!serverMode || !notebookId) return;
    try {
      const st = await api.batchRunStatusV2({ notebookId, stage: serverRun.stage });
      if (st && st.success && st.data) applyServerStatus(st.data);
    } catch (_) { /* 网络抖动：下一轮再看 */ }
    srvTimer.current = setTimeout(pollServer, srvRef.current.live ? 3000 : 20000);
  };
  React.useEffect(() => {
    if (!serverMode) return undefined;
    srvRef.current = { runId: 0, live: false, seenLive: false, doneCount: -1 };
    pollServer();
    return () => clearTimeout(srvTimer.current);   // 卸载只停轮询——批量在服务器上照跑，回来接着看
  }, [serverMode, notebookId, serverRun && serverRun.stage]);   // eslint-disable-line react-hooks/exhaustive-deps

  const runServerBatch = async (target, { resume = false, onlyLessons = null } = {}) => {
    const doneSnapshot = liveDone.slice();
    const todo = target.filter((l) => !((resume && doneSnapshot.includes(l.lessonNumber)) || (!onlyLessons && !!l.done)));
    if (!todo.length) { setPreflightError('选中的节都已完成，没有要做的'); return true; }
    let items;
    try { items = todo.map((l) => ({ lessonNumber: l.lessonNumber, payload: typeof serverRun.item === 'function' ? (serverRun.item(l) || {}) : {} })); }
    catch (e) { setPreflightError('准备批量参数出错：' + (e && e.message || e)); return true; }
    costBaseRef.current = await Promise.race([fetchUsageSummary(notebookId), new Promise((r) => setTimeout(() => r(null), 3000))]);
    const cc = concurrency ? Math.min(Number(concurrency) || 1, lessonConcurrency()) : lessonConcurrency();
    const st = await api.batchRunStartV2({ notebookId, stage: serverRun.stage, items, fix: Boolean(shiftLeft && postFix), concurrency: cc, courseName: serverRun.courseName || '' });
    if (st && st.code === 'NO_SERVER_BATCH') return false;   // 本环境没有任务台 → 调用方走页面端老路
    if (!st || !st.success) { setPreflightError('批量没能提交：' + ((st && st.error) || '未知')); return true; }
    try { window.localStorage.removeItem(dismissKey); } catch (_) { /* ignore */ }
    setInterrupted(null); setResult(null); setCostBill(null);
    if (!resume) setLiveDone([]);
    srvRef.current = { runId: st.data.runId, live: true, seenLive: true, doneCount: 0 };
    setRunning(true); setProgress({ phase: 'start', total: items.length, doneCount: 0, failCount: 0, active: [], index: 0 });
    try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch (_) { /* ignore */ }
    try { window.dispatchEvent(new CustomEvent('yuke:batch-running', { detail: true })); } catch (_) { /* ignore */ }
    srvTimer.current = setTimeout(pollServer, 1500);
    return true;
  };

  const list = Array.isArray(lessons) ? lessons : [];
  // 已完成 = 父组件标记(l.done) ∪ 本次会话刚做完(liveDone) —— 这样"继续"能正确跳过刚做完的节
  const doneCount = useMemo(() => list.filter((l) => l.done || liveDone.includes(l.lessonNumber)).length, [list, liveDone]);
  const pendingCount = list.length - doneCount;
  // 切换笔记本（节次集合变化）时清空会话记忆，防跨笔记本串号
  const lessonsKey = list.map((l) => l.lessonNumber).join(',');
  const canPreview = typeof onPreviewLesson === 'function';

  // ── 2026-08-06：勾选式批量 ──────────────────────────────────────────────
  //   老师原话：「批量生成，可以选择，譬如可以随机点击每一节，举例来说点第1节到第23节，
  //   然后就自动统计出23节要批量生成，点击批量开始进入生产阶段」。
  //   默认勾选所有"待做"的节——最常见的意图是"把没做的做完"，开箱即用不用先点一遍。
  const [selected, setSelected] = useState(() => new Set());
  const [rangeA, setRangeA] = useState('');
  const [rangeB, setRangeB] = useState('');
  // 2026-08-07 产出清单：勾选变化后重算"将产出什么"。
  //   数量不由节次数决定，而由老师的《课程结构明细表》决定
  //   （作业/微课不是每节都有——老师实测："课后作业实际上是 2 个"）。
  const [manifest, setManifest] = useState(null);
  React.useEffect(() => {
    setLiveDone([]); setResult(null);
    // F18：默认只选结构表有安排的节（planned!==false）；老师仍可手动点选无安排节
    setSelected(new Set(list.filter((l) => !l.done && l.planned !== false).map((l) => l.lessonNumber)));
    setRangeA(list.length ? String(list[0].lessonNumber) : '');
    setRangeB(list.length ? String(list[list.length - 1].lessonNumber) : '');
  }, [lessonsKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  const toggleOne = (n) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(n)) next.delete(n); else next.add(n);
    return next;
  });
  const selectAll = () => setSelected(new Set(list.filter((l) => l.planned !== false).map((l) => l.lessonNumber)));   // F18：全选=全部有安排的节
  const selectNone = () => setSelected(new Set());
  const selectPending = () => setSelected(new Set(
    list.filter((l) => !(l.done || liveDone.includes(l.lessonNumber)) && l.planned !== false).map((l) => l.lessonNumber)
  ));
  const selectRange = () => {
    const a = Number(rangeA), b = Number(rangeB);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    setSelected(new Set(list.filter((l) => l.lessonNumber >= lo && l.lessonNumber <= hi && l.planned !== false).map((l) => l.lessonNumber)));
  };
  const selectedKey = [...selected].sort((a, b) => a - b).join(',');
  const selectedLessons = useMemo(
    () => list.filter((l) => selected.has(l.lessonNumber)),
    [list, selected]
  );
  // 已完成的节如果也被勾上，批量时会重做——这里如实告诉老师，避免"我以为只做没做的"
  const selRedoCount = selectedLessons.filter((l) => l.done || liveDone.includes(l.lessonNumber)).length;

  React.useEffect(() => {
    if (typeof api?.buildDeliverableManifestV2 !== 'function' || !notebookId) { setManifest(null); return; }
    const nums = list.filter((l) => selected.has(l.lessonNumber)).map((l) => l.lessonNumber);
    if (!nums.length) { setManifest(null); return; }
    let alive = true;
    api.buildDeliverableManifestV2({ notebookId, lessonNumbers: nums })
      .then((r) => { if (alive && r?.success) setManifest(r.data.manifest); })
      .catch(() => {});
    return () => { alive = false; };
  }, [api, notebookId, selectedKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  // 2026-08-25 F17：组件卸载（返回课程首页/切课程/切阶段）→ 中止批量循环。
  //   否则前端驱动的循环成为僵尸：无 UI 无进度但继续逐节生成烧钱；回来后新实例
  //   显示空闲，老师再点开始 = 两条循环并发竞争同一批节次。
  //   语义与点「停止批量」一致：当前节收尾后停；已完成节已落库，「继续」可跳过续跑。
  React.useEffect(() => () => {
    try { abortRef.current?.abort(); } catch (_) { /* ignore */ }
  }, []);

  const runBatch = async (onlyLessons, { resume = false } = {}) => {
    if (typeof generateOne !== 'function' || running) return;
    const target = Array.isArray(onlyLessons) && onlyLessons.length ? onlyLessons : list;
    // 2026-09-08 老师实测「处理中」其实是每节被门槛拦回后在退避重试：开跑前先校验一次，不过就直接说原因
    setPreflightError('');
    if (typeof preflight === 'function') {
      try { const pf = await preflight(target); if (pf && pf.ok === false) { setPreflightError(String(pf.error || '本批现在不能开跑')); return; } }
      catch (e) { setPreflightError('开跑前校验出错：' + (e && e.message || e)); return; }
    }
    if (serverMode) { const handled = await runServerBatch(target, { resume, onlyLessons }); if (handled) return; }   // 2026-09-27：整批交给服务器
    const doneSnapshot = liveDone.slice();   // 继续时用它跳过"上次已做完"的节
    setInterrupted(null); stopAskedRef.current = false; let batchResult = null;
    const endGuard = beginBatch({ notebookId, kind: 'lessons', stage: stageLabel, lessons: target.map((l) => l.lessonNumber) });
    abortRef.current = new AbortController();
    setRunning(true); setResult(null); setProgress(null); setEta(null);
    timingRef.current = { start: {}, durations: [] };
    try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch (_) { /* ignore */ }
    try { window.dispatchEvent(new CustomEvent('yuke:batch-running', { detail: true })); } catch (_) { /* ignore */ }
    setCostBill(null);
    // 2026-09-08 老师「点开始没反应」：记账基线此前是硬等——服务端账本一慢批量就卡在起跑线。现在最多等 3 秒，等不到就不记账单，照跑
    costBaseRef.current = await Promise.race([fetchUsageSummary(notebookId), new Promise((r) => setTimeout(() => r(null), 3000))]);   // P1：记账基线（桌面返回 null 零影响）
    if (!resume) setLiveDone([]);   // 继续=保留已完成记忆；全新开始=清空重做
    try {
      // Shift-left：包一层——生成成功后立刻跑 AI 先修（失败不影响"已生成"判定）
      const genWithFix = (shiftLeft && postFix && typeof postFix.run === 'function')
        ? async (lesson) => {
          const r = await generateOne(lesson);
          if (r && r.ok === false) return r;
          try {
            const fr = await postFix.run(lesson.lessonNumber);
            const repairError = fr?.error || fr?.data?.error || '';
            if (/\[MOMA_(?:UPSTREAM|RESPONSE|TRUNCATED)\]/.test(repairError)) return { ...r, ok: true, error: repairError };
            setFixNotes((prev) => ({ ...prev, [lesson.lessonNumber]: summarizeFix(fr) }));
          } catch (e) { setFixNotes((prev) => ({ ...prev, [lesson.lessonNumber]: '先修异常：' + String(e && e.message || e).slice(0, 60) })); if (/\[MOMA_(?:UPSTREAM|RESPONSE|TRUNCATED)\]/.test(e.message)) return { ...r, ok: true, error: e.message }; }
          return r;
        }
        : generateOne;
      const r = await runBatchLessons(
        target,
        genWithFix,
        {
          concurrency: concurrency ? Math.min(Number(concurrency) || 1, lessonConcurrency()) : lessonConcurrency(),
          // 全量批量跳过 父组件已完成(l.done)；"继续"额外跳过本次会话已做完(doneSnapshot)；"重试失败项"不跳过
          // 2026-08-06：加入勾选后，"继续"也要能跳过本次已做完的节——
          //   否则勾选式批量一旦中断再继续，会把刚做完的重做一遍。
          isDone: (l) => (resume && doneSnapshot.includes(l.lessonNumber)) || (!onlyLessons && !!l.done),
          onProgress: (evt) => {
            setProgress(evt);
            // 预计剩余：记每节开跑 / 完成时刻
            try {
              const tm = timingRef.current;
              if (evt.phase === 'start' && evt.attempt === 1) tm.start[evt.lessonNumber] = Date.now();
              if ((evt.phase === 'done' || evt.phase === 'failed') && tm.start[evt.lessonNumber]) { tm.durations.push(Date.now() - tm.start[evt.lessonNumber]); delete tm.start[evt.lessonNumber]; }
              const finished = (evt.doneCount || 0) + (evt.failCount || 0);
              const remaining = Math.max(0, (evt.total || 0) - finished);
              if (tm.durations.length && remaining > 0) {
                const sorted = tm.durations.slice().sort((a, b) => a - b); const med = sorted[Math.floor(sorted.length / 2)];
                const lanes = Math.max(1, Math.min(remaining, (evt.active || []).length || 1));
                setEta(Math.round(med * remaining / lanes / 60000));
              } else setEta(remaining > 0 ? null : 0);
            } catch (_) { /* ignore */ }
            // 每节完成即亮✓（这节就能点击预览了，不用等全部跑完）
            if (evt.phase === 'done') setLiveDone((prev) => (prev.includes(evt.lessonNumber) ? prev : [...prev, evt.lessonNumber]));
          },
          baseBackoffMs: 20000,
          maxRetries: 3,
          signal: abortRef.current.signal,
        }
      );
      setResult(r); batchResult = r;
      setEta(0);
      notifyDone(r);   // 2026-09-08 跑完提醒：系统通知 + 提示音 + 标签页标题
      // P1 账单：批量结束后取用量差值 = 本批花费（含 AI 先修；失败不阻断主流程）
      try {
        const after = await Promise.race([fetchUsageSummary(notebookId), new Promise((r) => setTimeout(() => r(null), 5000))]);
        if (after && costBaseRef.current) {
          const b0 = costBaseRef.current.total; const a1 = after.total;
          const bill = {
            calls: a1.calls - b0.calls,
            tokensIn: a1.tokensIn - b0.tokensIn,
            tokensOut: a1.tokensOut - b0.tokensOut,
            cny: a1.cny - b0.cny,
            remaining: after.quota && after.quota.remaining != null ? after.quota.remaining : null,
            perLesson: r.done.length ? (a1.cny - b0.cny) / r.done.length : null,
            // 2026-09-11：学校订阅账号按 Credit 显示（服务端不下发 ¥）
            creditMode: Boolean(after.quota && after.quota.mode === 'credit'),
            credit: (after.credit && costBaseRef.current.credit && after.credit.courseUsed != null && costBaseRef.current.credit.courseUsed != null) ? after.credit.courseUsed - costBaseRef.current.credit.courseUsed : null,
          };
          if (bill.calls > 0) { setCostBill(bill); try { window.dispatchEvent(new Event('yuke:cost-updated')); } catch (_) { /* ignore */ } }
        }
      } catch (_) { /* 账单失败不影响批量结果 */ }
      // 批量一结束就让复核面板重新质检——否则老师跑完 5 节，复核面板还停在挂载时的"0 节"
      if (typeof onBatchFinished === 'function') { try { onBatchFinished(r); } catch (_) { /* 不阻断 */ } }
    } finally {
      // 跑完、或老师主动点了停止 → 清续跑记录；被动中止（切走导致组件卸载 / 异常）→ 留着，回来提示续跑。页面被关 / 休眠冻结根本走不到这里，记录自然留下
      endGuard({ finished: Boolean(batchResult) && (!batchResult.aborted || stopAskedRef.current) });
      setRunning(false);
      setStopping(false);
      try { window.dispatchEvent(new CustomEvent('yuke:batch-running', { detail: false })); } catch (_) { /* ignore */ }
    }
  };

  // 点停止：① 渲染端 abort（不再做后面的节）② 调后端 cancelGenerationV2 —— 真·秒停：
  //   砍掉所有在飞 AI/出图 fetch + 开取消窗口，让"当前正在生成的这一节"立即中止（不再做完）。
  const stop = () => {
    if (stopping) return;
    stopAskedRef.current = true;
    setStopping(true);
    // 2026-09-27 服务器端批量：只取消这一张运行单（不再取消本页见过的所有在跑任务）；在做的那一节做完这一次就停
    if (serverMode && srvRef.current.live) { api.batchRunCancelV2({ notebookId, stage: serverRun.stage }).catch(() => {}).finally(() => { clearTimeout(srvTimer.current); srvTimer.current = setTimeout(pollServer, 1500); }); return; }
    if (abortRef.current) abortRef.current.abort();
    try { api?.cancelGenerationV2?.(); } catch { /* ignore */ }
    // Web：在飞的节各是账本里一张单，跑在 Worker 进程——上面那条砍不到它们，要按单号取消
    try { if (typeof window !== 'undefined' && typeof window.__yukeCancelLiveJobs === 'function') window.__yukeCancelLiveJobs(); } catch { /* ignore */ }
  };

  // 2026-08-08 老师反馈「刚开跑进度条就满了」：原来按"开始到第几节"算（index+1）/total，
  //   单选 1 节时 start 即 100%，是撒谎。改按**已完成数**算，进行中的那节给一半权重
  //   （单节生成 60-120 秒无子进度，半格表示"正在做"比 0% 或 100% 都诚实）。
  const activeList = (progress && Array.isArray(progress.active)) ? progress.active : (progress && progress.lessonNumber ? [progress.lessonNumber] : []);
  const pct = progress && progress.total
    ? Math.min(100, Math.round((((progress.doneCount || 0) + (progress.failCount || 0) + 0.5 * Math.max(1, activeList.length)) / progress.total) * 100))
    : 0;

  return (
    <div className="v2-panel" data-wb="batch" style={{ marginTop: 12, border: '1px solid #CBD5E1' }}>
      <UpstreamPendingNote pending={upstreamPending} />
      <div className="v2-panel-head">
        <h3>📚 多节批量 · {stageLabel}</h3>
          {postFix ? (
            <label style={{ fontSize: 12, marginLeft: 10, cursor: 'pointer' }} title="生成完立刻让 AI 按复核结果修一轮（可自动修的项），再给您批；关掉则只生成">
              <input type="checkbox" checked={shiftLeft} onChange={(e) => toggleShiftLeft(e.target.checked)} style={{ marginRight: 4 }} />
              生成后 AI 先修一轮{postFix.label ? `（${postFix.label}）` : ''}
            </label>
          ) : null}
        <span className="v2-hint">共 {list.length} 节 · ✓已完成 {doneCount} · ○待做 {pendingCount}（一键批量"先做完所有节再下一步"）</span>
      </div>

      {/* 快捷选择行 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <button className="v2-btn v2-btn-xs" disabled={running} onClick={selectAll}>全选</button>
        <button className="v2-btn v2-btn-xs" disabled={running} onClick={selectNone}>清空</button>
        <button className="v2-btn v2-btn-xs" disabled={running} onClick={selectPending}>只选未做</button>
        <span style={{ fontSize: 12, color: '#64748B', marginLeft: 4 }}>或按范围</span>
        <input type="text" inputMode="numeric" value={rangeA} disabled={running}
          onChange={(e) => setRangeA(e.target.value.replace(/\D/g, ''))}
          style={{ width: 46, padding: '3px 6px', fontSize: 12, textAlign: 'center', border: '1px solid #cfd8e3', borderRadius: 6 }} />
        <span style={{ fontSize: 12, color: '#64748B' }}>到</span>
        <input type="text" inputMode="numeric" value={rangeB} disabled={running}
          onChange={(e) => setRangeB(e.target.value.replace(/\D/g, ''))}
          style={{ width: 46, padding: '3px 6px', fontSize: 12, textAlign: 'center', border: '1px solid #cfd8e3', borderRadius: 6 }} />
        <button className="v2-btn v2-btn-xs" disabled={running} onClick={selectRange}>选中</button>
      </div>

      {/* 节次卡片：可勾选（跑批时锁定）；已完成的点 👁 预览 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
        {list.map((l) => {
          const failed = result && result.failed && result.failed.find((f) => f.lessonNumber === l.lessonNumber);
          const cur = running && activeList.includes(l.lessonNumber);
          const isDone = l.done || liveDone.includes(l.lessonNumber);
          const st = failed ? { t: '✗', c: '#dc2626', b: '#FEE2E2' }
            : cur ? { t: '⏳', c: '#92400E', b: '#FEF3C7' }
            : isDone ? { t: '✓', c: '#166534', b: '#DCFCE7' }
            : { t: '○', c: '#64748B', b: '#F1F5F9' };
          const on = selected.has(l.lessonNumber);
          const canEye = isDone && canPreview;
          return (
            <span key={l.lessonNumber}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '3px 6px', borderRadius: 6,
                color: st.c, background: on ? st.b : 'transparent',
                border: `1px solid ${on ? '#2563EB' : st.c + '33'}`,
                boxShadow: on ? 'inset 0 0 0 1px #2563EB33' : 'none' }}>
              <button
                type="button"
                disabled={running}
                onClick={() => toggleOne(l.lessonNumber)}
                title={`${on ? '取消选中' : '选中'}第${l.lessonNumber}节${l.topic ? '：' + l.topic : ''}`}
                style={{ all: 'unset', cursor: running ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3 }}
              >
                <span style={{ fontSize: 11 }}>{on ? '☑' : '☐'}</span>
                <span>{st.t} 第{l.lessonNumber}节</span>
                {l.planned === false ? <span style={{ fontSize: 10, color: '#94A3B8' }} title={l.plannedNote || '结构表无安排'}>无安排</span> : null}
              </button>
              {canEye ? (
                <button type="button" onClick={() => onPreviewLesson(l)} title={`预览第${l.lessonNumber}节`}
                  style={{ all: 'unset', cursor: 'pointer' }}>👁</button>
              ) : null}
            </span>
          );
        })}
      </div>
      {canPreview && (running || liveDone.length > 0) ? (
        <div style={{ fontSize: 11, color: '#64748B', marginBottom: 10 }}>💡 每节完成即亮 ✓，点 👁 可单独预览该节，不用等全部跑完</div>
      ) : <div style={{ marginBottom: 6 }} />}

      {/* 阶段专属设置（教学设计阶段挂"信息图是否随批量生成 + 版式"）*/}
      {settingsSlot}

      {/* 已选统计 —— 老师要的"自动统计出多少节要批量生成" */}
      <div style={{ margin: '8px 0 10px', padding: '8px 10px', background: '#EFF6FF', border: '1px solid #93C5FD', borderRadius: 6, fontSize: 13, color: '#1E40AF' }}>
        已选 <strong style={{ fontSize: 16 }}>{selectedLessons.length}</strong> 节
        {selRedoCount > 0 ? <span style={{ color: '#B45309' }}>（其中 {selRedoCount} 节已做过，会被重做覆盖）</span> : null}
        {(() => {   // F18：显式勾了结构表无安排的节 → 提醒（不拦，尊重老师显式意图）
          const un = list.filter((l) => selected.has(l.lessonNumber) && l.planned === false).map((l) => l.lessonNumber);
          return un.length ? <span style={{ color: '#B45309' }}>（⚠ 第 {un.join('/')} 节结构表无{stageLabel}安排——如非有意补做，请取消勾选）</span> : null;
        })()}
        {selectedLessons.length === 0 ? <span style={{ color: '#B91C1C' }}> —— 一节都没选，无法开始</span> : null}
      </div>

      {/* 产出清单：点批量前就知道会拿到什么。每个数字都标出处，老师可直接核对。 */}
      {manifest ? (
        <div style={{
          margin: '0 0 10px', padding: '8px 10px', borderRadius: 6,
          background: '#F8FAFC', border: '1px solid #CBD5E1', fontSize: 12, lineHeight: 1.9,
        }}>
          <div style={{ fontWeight: 600, color: '#334155', marginBottom: 2 }}>
            将产出（数量以你的《课程结构明细表》为准）
            <span style={{ fontWeight: 400, color: '#94A3B8', fontSize: 12 }}> · 已选 {manifest.lessons} 节</span>
          </div>
          {/* F84（2026-08-29 老师质疑"其他项目也变成2份"）：数字来源不透明——"每节一份"
              与"按结构表列"两种算法算出同样的数字时，看不出是巧合还是复制粘贴。
              这里把算式写出来：每节一份显示"= N 节 × 1"，按列的显示命中哪几次课。 */}
          {manifest.items.map((it) => (
            <div key={it.stage} style={{ color: it.estimated ? '#B45309' : '#475569' }}>
              · {it.label} <strong style={{ color: '#0F172A' }}>{it.count}</strong> 份
              <span style={{ color: '#94A3B8' }}>
                {' —— '}
                {it.per === 'lesson'
                  ? `每节一份（= 已选 ${manifest.lessons} 节 × 1）`
                  : `${it.basis}${it.detail ? `（${it.detail}）` : ''}`}
              </span>
            </div>
          ))}
          {/* 2026-08-26 F21：课程级产物补显——后端一直返回 courseItems（进度表/实施报告
              整门课各一份），前端此前只渲染按节 items，老师对账时发现清单"缺 2 份" */}
          {(manifest.courseItems || []).map((it) => (
            <div key={it.stage} style={{ color: '#64748B' }}>
              · {it.label} <strong style={{ color: '#0F172A' }}>{it.count}</strong> 份
              <span style={{ color: '#94A3B8' }}> —— {it.basis}（课程级，不随勾选节次变化）</span>
            </div>
          ))}
          {(manifest.warnings || []).map((w, i) => (
            <div key={i} style={{ color: '#B91C1C' }}>⚠ {w}</div>
          ))}
        </div>
      ) : null}

      {/* 进度条 */}
      {running && progress ? (
        <div style={{ marginBottom: 10 }}>
          <div style={{ height: 8, background: '#E2E8F0', borderRadius: 4, overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: '#2563EB', transition: 'width .3s' }} />
          </div>
          <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
            {progress.phase === 'retry'
              ? `第${progress.lessonNumber}节 限流退避，第${progress.attempt}次重试，等待 ${Math.round((progress.waitMs || 0) / 1000)}s…`
              : activeList.length > 1
                ? `⏳ 并行生成第 ${activeList.slice().sort((a, b) => a - b).join('、')} 节（同时 ${activeList.length} 节）· 已完成：成功 ${progress.doneCount} · 失败 ${progress.failCount} / 共 ${progress.total}${eta == null ? '（首节完成后给出预计剩余）' : eta > 0 ? ` · 预计还需约 ${eta < 1 ? '不到 1' : eta} 分钟` : ''}`
                : progress.lessonNumber
                  ? `⏳ 正在生成第${progress.lessonNumber}节（第 ${progress.index + 1}/${progress.total} 个）· 已完成：成功 ${progress.doneCount} · 失败 ${progress.failCount}`
                  // 2026-09-30 老师截图「正在生成第null节」：服务器运行单两节之间 / 停止收尾时 active 为空，没有"当前节"
                  : `⏳ ${stopping ? '正在收尾' : '准备下一节'}… · 已完成：成功 ${progress.doneCount} · 失败 ${progress.failCount} / 共 ${progress.total}`}
          </div>
        </div>
      ) : null}

      {running && serverMode ? <div data-testid="batch-server-run" style={{ fontSize: 12, color: '#166534', background: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: 6, padding: '6px 10px', marginBottom: 8 }}>☁ 这一批已交给服务器在跑：关掉页面、合上电脑、换一台电脑都不影响，回来打开这一页就能看到进度。任务台「经过」可看每一节的情况。</div> : null}
      {running && !serverMode ? <div data-testid="batch-keep-open" style={{ fontSize: 12, color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 6, padding: '6px 10px', marginBottom: 8 }}>💡 {BATCH_KEEP_OPEN_HINT}</div> : null}
      {!running && interrupted && Array.isArray(interrupted.lessons) ? (() => {
        const left = list.filter((l) => interrupted.lessons.includes(l.lessonNumber) && !l.done && !liveDone.includes(l.lessonNumber));
        if (!left.length) { if (!interrupted.server) clearPending(notebookId, { kind: 'lessons', stage: stageLabel }); return null; }
        return (
          <div data-testid="batch-interrupted" style={{ fontSize: 13, color: '#9A3412', background: '#FFF7ED', border: '1px solid #FDBA74', borderRadius: 6, padding: '8px 12px', marginBottom: 8, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>⚠ 上次批量{stageLabel}中途停了（{interrupted.server ? interrupted.reason : '页面被关闭或电脑休眠'}）：还剩第 {left.map((l) => l.lessonNumber).join('、')} 节没做。已完成的不会重做。</span>
            <button className="v2-btn v2-btn-primary v2-btn-xs" disabled={busy} onClick={() => runBatch(left)}>▶ 继续上次批量（{left.length} 节）</button>
            <button className="v2-btn v2-btn-xs" onClick={() => { if (interrupted.server) { try { window.localStorage.setItem(dismissKey, String(interrupted.runId)); } catch (_) { /* ignore */ } } else clearPending(notebookId, { kind: 'lessons', stage: stageLabel }); setInterrupted(null); }}>不用了</button>
          </div>
        );
      })() : null}
      {/* 2026-10-04 老师「生成全部教学设计没有反应」：所有节都做过时默认一节都不勾，开始按钮灰着像坏了——如实告诉老师怎么重做 */}
      {!running && selectedLessons.length === 0 && list.length > 0 ? (
        <div data-testid="batch-none-selected" style={{ margin: '0 0 8px', padding: '8px 12px', borderRadius: 6, fontSize: 13, background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E' }}>
          {pendingCount === 0
            ? <>所有节都已经有{stageLabel}了，所以默认一节都没勾。要重做：在上面「到」两侧填节次范围后点「选中」（例如填 2 到 {list[list.length - 1].lessonNumber}，跳过已过关的第 1 节），或点「全选」（会覆盖全部节）。</>
            : <>还没有勾选节次：点「只选未做」，或填节次范围后点「选中」。</>}
        </div>
      ) : null}
      {/* 2026-09-30 老师「点重新开始按钮不能用」：开跑前校验拦下时，提示原来渲染在面板最顶部，老师滚到按钮处看不见，以为按钮坏了。
          改为紧贴操作按钮上方显示（点了哪个按钮，原因就在它眼前）。 */}
      {preflightError ? (
        <div data-testid="batch-preflight-error" role="alert" style={{ margin: '0 0 8px', padding: '8px 12px', borderRadius: 6, fontSize: 13, background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B' }}>
          ⛔ 本批没有开跑：{preflightError}
        </div>
      ) : null}
      {/* 操作按钮 */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!running ? (
          result?.aborted && pendingCount > 0 ? (
            <>
              <button className="v2-btn v2-btn-primary" style={{ background: '#16A34A', borderColor: '#16A34A' }}
                disabled={busy} onClick={() => runBatch(selectedLessons, { resume: true })}
                title="从停止处接着做，已完成的节自动跳过、不重做">
                ▶ 继续批量（接着做剩余 {pendingCount} 节·跳过已完成）
              </button>
              <button className="v2-btn" disabled={busy} onClick={() => runBatch(selectedLessons)}
                title="忽略本次会话的完成记忆，所有待做节从头重做">
                🔄 重新开始
              </button>
            </>
          ) : (
            <button className="v2-btn v2-btn-primary" disabled={busy || selectedLessons.length === 0}
              onClick={() => runBatch(selectedLessons)}
              title="只做上面勾选的节；已勾选的即使做过也会重做覆盖">
              🚀 开始批量{stageLabel}（已选 {selectedLessons.length} 节）
            </button>
          )
        ) : stopping ? (
          <button className="v2-btn" disabled
            style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #F59E0B', cursor: 'not-allowed' }}>
            {serverMode ? '⏳ 正在停止…（服务器做完手上这一节就停）' : '⏳ 正在停止…（已砍掉当前节，正在收尾）'}
          </button>
        ) : (
          <button className="v2-btn" style={{ background: '#FEE2E2', color: '#991B1B', border: '1px solid #F87171' }} onClick={stop}
            title={serverMode ? '服务器做完正在做的节后停止，不再开新节；已做完的保留' : '秒停：立即砍掉当前正在生成的节 + 不再做后面的节'}>
            ⏹ 停止批量
          </button>
        )}
      </div>
      {stopping ? (
        <div style={{ marginTop: 6, fontSize: 12, color: '#92400E' }}>
          {/* 2026-09-30 老师「按停止键为什么需要这么长时间」：服务器运行单按节停——在做的那一节（最多同时 2 节）会做完并保存，
              不开新节；每节课件约 1–3 分钟。原文案「已秒停、砍掉在飞 AI 请求、不会落库」只对页面端批量成立，服务器模式下是错的。 */}
          {serverMode
            ? '已通知服务器停止 —— 正在做的节会做完并保存（每节约 1–3 分钟），之后不再开新节；已做完的都保留。停完后可点「继续批量」接着做剩下的。'
            : '已秒停 —— 当前正在生成的这一节已被中止（砍掉在飞 AI 请求），后面的节也不再继续。当前节不会落库为成品。'}
        </div>
      ) : null}

      {/* 结果汇总 + 失败清单 */}
      {result && !running ? (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          {/* 全部完成提醒横幅 + 预览全部 */}
          {result.awaitingConfirm?.length || (result.done.length > 0 && !result.aborted && result.failed.length === 0) ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: '#ECFDF5', border: '1px solid #6EE7B7', borderRadius: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 700, color: '#065F46' }}>
                {result.awaitingConfirm?.length ? `第 ${result.awaitingConfirm.join('、')} 节已保存候选，待审阅确认`
                  : `${stageLabel}批量处理完成 · ${result.done.length} 节`}
              </span>
              {result.awaitingConfirm?.length && canPreview && list.some(l => Number(l.lessonNumber) === Number(result.awaitingConfirm[0])) ? (
                <button className="v2-btn v2-btn-primary v2-btn-xs" style={{ marginLeft: 'auto' }}
                  onClick={() => onPreviewLesson(list.find(l => Number(l.lessonNumber) === Number(result.awaitingConfirm[0])))}>打开第 {result.awaitingConfirm[0]} 节候选</button>
              ) : typeof onPreviewAll === 'function' ? (
                <button className="v2-btn v2-btn-primary v2-btn-xs" style={{ marginLeft: 'auto' }} onClick={() => onPreviewAll()}>👁 预览全部</button>
              ) : null}
            </div>
          ) : null}
          {postFix && Object.keys(fixNotes).length ? (
            <div style={{ fontSize: 12, color: '#4338CA', marginBottom: 4 }}>
              🤖 AI 先修：{Object.keys(fixNotes).sort((a, b) => Number(a) - Number(b)).map((ln) => `第${ln}节 ${fixNotes[ln]}`).join('；')}
              <span style={{ color: '#64748b' }}>（先修后产物转为待确认，请到②批量复核里看一眼再确认）</span>
            </div>
          ) : null}
          <div style={{ color: '#166534' }}>{result.awaitingConfirm?.length ? '已处理' : '已完成'} {result.done.length} 节{result.skipped.length ? ` · 跳过已完成 ${result.skipped.length} 节` : ''}{result.reviewBlueprint ? '（蓝图或资料已变化，已保存的成果可以打开。请先核对课程蓝图，再选受影响课次重新生成。）' : result.pausedReason ? '（模型调用异常，已暂停；检查配置后可继续，已完成的不重做）' : result.aborted ? '（已手动停止 —— 点上方 ▶ 继续批量 从停止处接着做，已完成的不重做）' : ''}{canPreview && result.done.length ? ' · 点上方节次卡片 👁 预览单节' : ''}</div>
          <BatchCostBill bill={costBill} />
          {result.failed.length ? (
            <div style={{ marginTop: 6, padding: '8px 10px', background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: 6 }}>
              <div style={{ color: '#991B1B', fontWeight: 600 }}>❌ 失败 {result.failed.length} 节（待重试）：</div>
              <ul style={{ margin: '4px 0 6px 18px', color: '#7F1D1D' }}>
                {result.failed.slice(0, 8).map((f) => <li key={f.lessonNumber}>第{f.lessonNumber}节：{String(f.error || '').slice(0, 50)}</li>)}
              </ul>
              <button className="v2-btn v2-btn-xs" style={{ background: '#FEE2E2', color: '#991B1B', border: '1px solid #F87171' }}
                onClick={() => runBatch(result.failed.map((f) => list.find((l) => l.lessonNumber === f.lessonNumber)).filter(Boolean))}>
                🔁 只重试失败的 {result.failed.length} 节
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
