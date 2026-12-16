import useTeacherUnderstanding from './useTeacherUnderstanding';
/**
 * BatchReviewPanel — 批量复核面板（2026-08-05 老师需求）
 *
 * 老师原话：「批量的每一个阶段的预览功能要加强，否则如何确认什么地方进行修改、
 *            哪些文件可以确认没问题」
 * 以及追问：「如果输出后机器认为合格的，老师不满意，如何处理补救？」
 *
 * 设计：
 *   ① 系统先标（✅通过 / ⚠待看 / ❌有问题）——老师只精读被标的，不用逐份读 23 份；
 *   ② 每份可展开看问题明细 + 预览 + 导出；
 *   ③ **机器判 ok 也能点「不满意」**——这是老师顾虑的正解：机器标准 ≠ 老师标准；
 *   ④ 不满意时点选原因（不写作文）→ 进否决台账 → 同类 2 次进 rubric 候选、3 次进永久考题；
 *   ⑤ ⚠/❌ 允许强制确认通过（老师有最终判断权），但**留痕**（H10 教训：force accept 不能无声）。
 */
import React, { useState, useEffect, useCallback } from 'react';
import CoursePptAssistant from './workbench/CoursePptAssistant.jsx';

const STATUS_META = {
  ok:   { icon: '✅', label: '通过', color: '#16a34a', bg: '#f0fdf4' },
  warn: { icon: '⚠',  label: '待看', color: '#b45309', bg: '#fffbeb' },
  bad:  { icon: '❌', label: '有问题', color: '#dc2626', bg: '#fef2f2' },
};

const REASON_LABELS = {
  'case-too-generic':   '案例太泛，没有具体品牌/人物',
  'practice-unclear':   '实操环节说不清做什么、交什么',
  'not-match-standard': '内容和我的课标对不上',
  'hours-unreasonable': '学时/时间分配不合理',
  'ideological-stiff':  '思政部分生硬',
  'other':              '其他',
};

export default function BatchReviewPanel({
  notebookId, stage = 'design', stageLabel = '教学设计', api,
  pptAssistantSession, updatePptAssistantSession,
  onPreviewLesson, onExportLesson, onExportAll, onRegenerateWithInstruction,
  refreshToken = 0,   // 2026-08-06：外部（批量跑完）变更它即触发重新质检
  onGoNextStage,      // 2026-08-08：批量确认成功后跳到下一环节（老师：审核完没有进入下一环节的按钮）
  autoFix = false,    // 2026-08-21「AI先修老师批」：仅讲稿阶段开启（后端 v2:lectureAutoFix）
}) {
  const [confirmingAll, setConfirmingAll] = useState(false);
  // 2026-08-21「AI先修老师批」：修复中节次 / 全局批量修复进度 / 修复报告（兜底可追溯）
  const [fixingLn, setFixingLn] = useState(0);
  const [batchFix, setBatchFix] = useState(null);   // {current,total,lessonNumber}
  const [fixReport, setFixReport] = useState([]);   // [{lessonNumber, before, after, chars, skipped, error}]
  // 2026-08-21 老师："预览在哪里看，在哪里去修"——预览/不满意都把该节载入③精修区并滚动到位，给就地回执
  const [refineTip, setRefineTip] = useState('');
  const [pendingOnly, setPendingOnly] = useState(true);
  const goRefine = (item, tip) => {
    if (typeof onPreviewLesson === 'function') onPreviewLesson(item);
    setRefineTip(tip);
    setTimeout(() => {
      const el = document.getElementById('yk-refine-zone');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(null);      // 展开明细的 lessonNumber
  const [rejecting, setRejecting] = useState(null);    // 正在填不满意原因的 item
  const [pickedReasons, setPickedReasons] = useState([]);
  const [note, setNote] = useState('');
  const [instruction, setInstruction] = useState('');
  const dialogue=useTeacherUnderstanding(api,{notebookId,stage},rejecting?.artifactId,instruction, setInstruction);
  const [exporting, setExporting] = useState(false);
  const [wsRoot, setWsRoot] = useState('');
  const [dbPath, setDbPath] = useState('');   // 2026-08-06：数据库真实路径，排障用

  const load = useCallback(async () => {
    if (!notebookId || typeof api?.reviewStageBatchV2 !== 'function') return;
    setLoading(true);
    try {
      const r = await api.reviewStageBatchV2({ notebookId, stage, includeCourseContrast: true });
      if (r?.success) setData(r.data);
    } finally { setLoading(false); }
  }, [notebookId, stage, api]);

  useEffect(() => { load(); }, [load, refreshToken]);

  // 2026-08-21「AI先修老师批」：单节修复 + 全局批量修复 + 忽略
  const fixOneLesson = async (lessonNumber) => {
    // 2026-08-21 第3批复制：修复 API 按 stage 分派（讲稿=文本patch，测验/作业=结构化JSON patch）
    const fixApi = { lecture: api.lectureAutoFixV2, quiz: api.quizAutoFixV2, homework: api.homeworkAutoFixV2, video: api.videoAutoFixV2 }[stage];
    if (typeof fixApi !== 'function') return { lessonNumber, error: `阶段 ${stage} 暂不支持自动修复` };
    const r = await fixApi({ notebookId, lessonNumber });
    if (!r?.success) return { lessonNumber, error: r?.error || '未知失败' };
    const d = r.data;
    if (d.nothingToFix) return { lessonNumber, before: d.before?.length || 0, after: d.before?.length || 0, nothingToFix: true, skipped: d.skipped || [] };
    return {
      lessonNumber,
      before: d.before?.length || 0,
      after: d.after?.length || 0,
      chars: `${d.beforeChars}→${d.afterChars}`,
      afterStatus: d.afterStatus,
      skipped: d.skipped || [],
    };
  };
  // 2026-08-22 课件知识点补漏（INV9 修复端）：AI 扩写/新增页 → 落库未确认 → 跳精修区审
  const [covFixingLn, setCovFixingLn] = useState(0);
  const doCoverageFix = async (it) => {
    if (covFixingLn || typeof api?.pptCoverageFixV2 !== 'function') return;
    setCovFixingLn(it.lessonNumber);
    try {
      const r = await api.pptCoverageFixV2({ notebookId, lessonNumber: it.lessonNumber });
      if (!r?.success) { window.alert(`补漏失败：${r?.error || '未知'}`); return; }
      const d = r.data || {};
      if (d.nothingToFix) { await load(); setRefineTip(`第 ${it.lessonNumber} 节没有缺失的知识点，也没有与课程级事实不符的页——「AI 补漏/对齐」这里没有可修的；其余问题看「N 个问题」清单手改。`); return; }
      await load();
      try { window.dispatchEvent(new CustomEvent('yuke:confirm-rolled-back')); } catch (_) { /* ignore */ }   // F16
      // 2026-10-04 老师：修完按钮还亮是什么意思——修不动的剩余项写明，不让老师反复点
      const left = [...(d.after || []).map((x) => `知识点「${x}」`), ...(d.issuesAfter || [])];
      const leftTip = left.length ? ` ⚠ 还剩 ${left.length} 处这次没修掉，请在精修区手改：${left.slice(0, 4).join('；')}${left.length > 4 ? '…' : ''}${(d.rejected || []).length ? `（AI 的改法被拒：${d.rejected.slice(0, 2).join('；')}）` : ''}。` : '';
      const msg = `🧩 第 ${it.lessonNumber} 节补漏/对齐完成：扩写 ${(d.extended || []).length} 页、新增 ${(d.inserted || []).length} 页、改写 ${(d.rewritten || []).length} 页（考核/平台对齐课程级事实${(d.issuesBefore || []).length ? `，不符页 ${(d.issuesBefore || []).length} → ${(d.issuesAfter || []).length}` : ''}）（${(d.inserted || []).map((x) => `P${x.pageNumber}「${x.title}」`).join('、') || '无新增'}），缺口 ${(d.before || []).length} → ${(d.after || []).length}${d.shiftedImages ? `，页图已跟着改号 ${d.shiftedImages} 张` : ''}。${d.note ? 'AI 思路：' + d.note + ' ' : ''}${leftTip}本节已转为未确认——请在下方精修区逐页审「新增·补漏」角标页，改完确认；新页的配图到「批量配图」补缺。`;
      goRefine(it, msg);
    } finally { setCovFixingLn(0); }
  };
  const doFixLesson = async (it) => {
    if (fixingLn || batchFix) return;
    setFixingLn(it.lessonNumber);
    try {
      const rep = await fixOneLesson(it.lessonNumber);
      setFixReport((prev) => [...prev.filter((x) => x.lessonNumber !== rep.lessonNumber), rep]);
      await load();
      // 2026-08-25 F16：修复落库会打回本节确认 → 通知 V2App 刷新实时解锁集（浮标别撒谎）
      try { window.dispatchEvent(new CustomEvent('yuke:confirm-rolled-back')); } catch (_) { /* ignore */ }
    } finally { setFixingLn(0); }
  };
  const doFixAll = async () => {
    if (fixingLn || batchFix) return;
    const targets = (data?.items || []).filter((it) => (it.findings || []).some((f) => f.fixable));
    if (!targets.length) { window.alert('没有可自动修复的问题。'); return; }
    if (!window.confirm(
      `将对 ${targets.length} 节（第 ${targets.map((t) => t.lessonNumber).join('、')} 节）逐节执行 AI 修复：\n\n` +
      '· 只修"可自动修"类问题（字数/引用/时长账/占位/口吻/平台名）\n' +
      '· 修完每节自动重跑质检，最后给出修复报告\n' +
      '· "需老师定"的问题不会被动，会在报告里单独列出\n\n' +
      `预计 ${targets.length}-${targets.length * 2} 分钟。开始？`
    )) return;
    setFixReport([]);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < targets.length; i++) {
      setBatchFix({ current: i + 1, total: targets.length, lessonNumber: targets[i].lessonNumber });
      let rep = await fixOneLesson(targets[i].lessonNumber);   // 单节失败不中断整批
      // 2026-08-21 限流退避（9节实测第2/3节触发"短时请求过多"）：疑似限流错误等 60s 自动重试一次
      if (rep.error && /请求过多|429|rate|traffic/i.test(rep.error)) {
        setBatchFix({ current: i + 1, total: targets.length, lessonNumber: targets[i].lessonNumber, waiting: true });
        await sleep(60000);
        rep = await fixOneLesson(targets[i].lessonNumber);
      }
      setFixReport((prev) => [...prev, rep]);
      if (i < targets.length - 1) await sleep(4000);   // 节间限流，别把 AI 服务打到保护
    }
    setBatchFix(null);
    await load();
    try { window.dispatchEvent(new CustomEvent('yuke:confirm-rolled-back')); } catch (_) { /* ignore */ }   // F16
  };
  const doIgnore = async (it, f) => {
    const r = await api.reviewIgnoreFindingV2({ notebookId, stage, lessonNumber: it.lessonNumber, code: f.code, detail: f.detail });
    if (!r?.success) { window.alert(`忽略失败：${r?.error || '未知'}`); return; }
    await load();
  };
  useEffect(() => {
    if (typeof api?.getWorkspaceRootV2 !== 'function') return;
    api.getWorkspaceRootV2().then((r) => { if (r?.success) { setWsRoot(r.data.root); setDbPath(r.data.dbPath || ''); } }).catch(() => {});
  }, [api]);

  /** 批量导出到工作目录（老师：每阶段测完要把真实内容下载下来审核） */
  const doBatchExport = async () => {
    if (typeof api?.batchExportStageV2 !== 'function') return;
    setExporting(true);
    try {
      const r = await api.batchExportStageV2({ notebookId, stage });
      if (!r?.success) { window.alert(`导出失败：${r?.error || '未知'}`); return; }
      const { dir, done, total } = r.data;
      const failed = total - done;
      // 2026-09-09 老师「导出到哪里了，如何下载」：Web 端服务器路径对老师没意义，直接指路下载入口
      const isWebShell = typeof window !== 'undefined' && Boolean(window.__YUKE_WEB__);
      window.alert(
        (isWebShell
          ? `已导出 ${done}/${total} 份到课程库「${String(dir).split(/[\/]/).pop() || stage}」。

下载：右上角「课程信息」→「📦 只下载课件 zip」（其他环节用「下载整个课程库 zip」）。

`
          : `已导出 ${done}/${total} 份到：
${dir}

`) +
        (failed ? `⚠ ${failed} 份失败，详见控制台。

` : '') +
        '文件名带课次序号，按名称排序即按课次顺序。'
      );
      if (typeof api?.openCourseFolderV2 === 'function') {
        await api.openCourseFolderV2({ notebookId, stage });
      }
    } finally { setExporting(false); }
  };

  const submitReject = async (item) => {
    const r = await api.rejectArtifactV2({
      notebookId, stage,
      lessonNumber: item.lessonNumber,
      artifactId: item.artifactId,
      machineStatus: item.status,          // 关键：记录机器当时怎么判的
      reasons: pickedReasons,
      note,
    });
    setRejecting(null); setPickedReasons([]); setNote('');
    if (r?.success) {
      const esc = r.data?.escalate || [];
      const hit = esc.find((e) => pickedReasons.includes(e.reason));
      if (hit) {
        window.alert(
          `已记录。\n\n「${REASON_LABELS[hit.reason]}」已累计 ${hit.count} 次 → ` +
          (hit.action === 'eval-case'
            ? '将进入永久考题，以后每晚自动检查这一项。'
            : '已进入评分卡候选，再出现 1 次将成为永久考题。')
        );
      }
      load();
      // 记完原因直接带老师去修（不满意≠只记账）
      if (typeof onPreviewLesson === 'function') {
        goRefine(item, `📝 已记录第 ${item.lessonNumber} 节的不满意原因，并已把它载入下方③精修区——直接在那里改，或用 AI 讨论修改。`);
      }
    }
  };

  if (!data) {
    return (
      <div className="v2-panel" data-wb="batch">
        <div className="v2-panel-head">
          <h3>📋 {stageLabel} · 批量复核</h3>
          <span className="v2-hint">{loading ? '正在质检…' : '暂无可复核的产物'}</span>
        </div>
      </div>
    );
  }

  const { items = [], summary = {}, rejects = [] } = data;
  const rejectedSet = new Set(rejects.map((r) => r.lessonNumber));

  if (stage === 'ppt' && api?.revisionReadV2 && api?.revisionSuggestV2 && api?.revisionApplyV2) {
    return <CoursePptAssistant key={notebookId} api={api} notebookId={notebookId} items={items}
      session={pptAssistantSession} updateSession={updatePptAssistantSession}
      onPreview={onPreviewLesson} onSaved={load} disabled={loading} />;
  }


  return (
    <div className="v2-panel" data-wb="batch">
      <div className="v2-panel-head">
        <h3>📋 {stageLabel} · 批量复核（{summary.total} 节）</h3>
        <span className="v2-hint">
          <span style={{ color: '#16a34a' }}>✅ 通过 {summary.ok}</span>
          {' · '}<span style={{ color: '#b45309' }}>⚠ 待看 {summary.warn}</span>
          {' · '}<span style={{ color: '#dc2626' }}>❌ 有问题 {summary.bad}</span>
        </span>
      </div>

      <div className="v2-status-box">
        <span>怎么用</span>
        <strong>
          系统已做确定性检查，<b>优先看 ❌ 和 ⚠ 的几份</b>，✅ 的抽查即可。
          <br />
          <span style={{ color: '#0369a1' }}>
            ⚠ 机器判「通过」不等于你满意——任何一份你觉得不行，都可以点「不满意」，
            我们会记下原因，同样的毛病以后自动拦。
          </span>
        </strong>
      </div>

      {wsRoot ? (
        <div className="v2-hint" style={{ fontSize: 11, marginTop: 4 }}>
          {/* 2026-08-25 F10：Web 端文件在云端账号目录，"改到 D 盘"是桌面口径，按环境分话术 */}
          {typeof window !== 'undefined' && window.__YUKE_WEB__
            ? <>☁ 成品已自动归档到云端课程库——右上角「▤ 课程信息 → 课程库」里下载 zip；这里的「全部导出」可重新归档一次（如刚重新配过图）</>   /* 2026-09-22 台账 B11：Web 端不显示服务器绝对路径（含账号目录），老师截图 / 录屏会带出去 */
            : <>📁 文件存放位置：{wsRoot}（可点「存放位置」改到 D 盘等非系统盘）</>}
        </div>
      ) : null}
      {dbPath && !(typeof window !== 'undefined' && window.__YUKE_WEB__) ? (   /* 2026-09-22 B11：数据库路径只对桌面版有意义；Web 端是服务器路径，不显示 */
        <div className="v2-hint" style={{ fontSize: 11, marginTop: 2, color: '#94a3b8' }}>
          🗄 数据库：{dbPath}
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8, margin: '8px 0', flexWrap: 'wrap' }}>
        <button className="v2-btn v2-btn-xs" onClick={load} disabled={loading}>{loading ? '质检中…' : '↻ 重新质检'}</button>
        {autoFix ? (
          <button className="v2-btn v2-btn-xs" style={{ background: '#166534', color: '#fff', fontWeight: 600 }}
            disabled={loading || Boolean(batchFix) || Boolean(fixingLn) || !(data?.items || []).some((it) => (it.findings || []).some((f) => f.fixable))}
            title="逐节把「可自动修」的问题全部修复（AI先修老师批），修完出报告"
            onClick={doFixAll}>
            {batchFix ? (batchFix.waiting ? `限流等待中 第${batchFix.lessonNumber}节（60秒后自动重试）…` : `修复中 第${batchFix.lessonNumber}节（${batchFix.current}/${batchFix.total}）…`) : '🔧 全部节AI修复'}
          </button>
        ) : null}
        <button className="v2-btn v2-btn-xs" onClick={doBatchExport} disabled={exporting || !items.length}>
          {exporting ? '正在导出…' : `📁 全部导出（${items.length} 份）`}
        </button>
        {/* 2026-08-25 F10：Web 端隐藏——要打开的是服务器目录，老师电脑上打不开（死按钮） */}
        {typeof api?.openCourseFolderV2 === 'function' && !(typeof window !== 'undefined' && window.__YUKE_WEB__) ? (
          <button className="v2-btn v2-btn-xs" onClick={() => api.openCourseFolderV2({ notebookId, stage })}>
            📂 打开文件夹
          </button>
        ) : null}
        {/* 2026-08-25 F10：Web 端隐藏——弹的是桌面文件夹选择框，替身返回"已取消"，永远没反应 */}
        {typeof api?.pickWorkspaceRootV2 === 'function' && !(typeof window !== 'undefined' && window.__YUKE_WEB__) ? (
          <button className="v2-btn v2-btn-xs" title={wsRoot}
            onClick={async () => {
              const r = await api.pickWorkspaceRootV2();
              if (r?.success) { setWsRoot(r.data.root); window.alert(`存放位置已改为：
${r.data.root}`); }
            }}>
            ⚙ 存放位置
          </button>
        ) : null}
      </div>

      {typeof api?.confirmStageBatchV2 === 'function' && items.length ? (
        <div style={{ margin: '4px 0 10px' }}>
          {/* 2026-08-21 老师「点击不了全部确认」：全部已确认时按钮被禁用，但"进入下一环节"也绑在它上面
              → 老师卡在原地。改为：全部已确认 → 按钮变"已全部确认 · 进入下一环节"，只做跳转。 */}
          <p aria-live="polite">
            已确认且无待处理项 {items.filter(i => i.confirmed && i.status === 'ok').length} 节
            · 待确认 {items.filter(i => !i.confirmed && i.status === 'ok').length} 节
            · 需复核 {items.filter(i => i.status !== 'ok').length} 节
          </p>
          <button className="v2-btn v2-btn-primary"
            disabled={confirmingAll || !items.some(i => i.status === 'ok' && !i.confirmed)}
            onClick={async () => {
              const eligible = items.filter(i => i.status === 'ok' && !i.confirmed);
              if (!window.confirm('确认以下课次？' + eligible.map(i => '第' + i.lessonNumber + '节').join('、'))) return;
              setConfirmingAll(true);
              try {
                const result = await api.confirmStageBatchV2({ notebookId, stage, artifactIds: eligible.map(i => Number(i.artifactId)) });
                if (!result?.success) throw new Error(result?.error || '批量确认失败');
                await load();
                setRefineTip(result.data.warning || '已确认 ' + result.data.confirmed + ' 节。请继续处理剩余课次，或查看「变更与验收」。');
              } catch (error) {
                setRefineTip(error.message);
              } finally { setConfirmingAll(false); }
            }}>确认可批量处理的 {items.filter(i => i.status === 'ok' && !i.confirmed).length} 节</button>
          {items.every(i => i.status === 'ok' && i.confirmed) && onGoNextStage && (
            <button className="v2-btn" onClick={() => {
              const next = { schedule: 'design', design: 'ppt', ppt: 'lecture', lecture: 'quiz', quiz: 'homework', homework: 'video', video: 'report' }[stage];
              if (next) onGoNextStage(next, { confirmed: 0, skippedCount: 0 });
            }}>进入下一环节</button>
          )}
        </div>
      ) : null}

      {/* 2026-08-08 老师建议的复核动线：有问题的排前面——先处理 ❌/⚠ 这一小撮，
          剩下 ✅ 的用"全部确认"批量放行，两条工作流互不干扰 */}
      <label><input type="checkbox" checked={pendingOnly} onChange={event => setPendingOnly(event.target.checked)} /> 只看待处理课次</label>
      {pendingOnly && items.every(item => item.confirmed && item.status === 'ok') && <p>当前没有待处理课次。</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {items.filter(item => !pendingOnly || !item.confirmed || item.status !== 'ok').sort((a, b) => {
          const ORDER = { bad: 0, warn: 1, ok: 2 };
          return (ORDER[a.status] ?? 3) - (ORDER[b.status] ?? 3) || (a.lessonNumber - b.lessonNumber);
        }).map((it) => {
          const meta = STATUS_META[it.status] || STATUS_META.ok;
          const isOpen = expanded === it.lessonNumber;
          const wasRejected = rejectedSet.has(it.lessonNumber);
          return (
            <li key={it.lessonNumber} style={{ border: '1px solid #e2e8f0', borderRadius: 6, marginBottom: 6, background: meta.bg }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', flexWrap: 'wrap' }}>
                <span style={{ color: meta.color, fontWeight: 700, minWidth: 54 }}>{meta.icon} {meta.label}</span>
                <strong style={{ minWidth: 52 }}>第{it.lessonNumber}节</strong>
                <span style={{ flex: 1, minWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.topic}>
                  {it.topic || '(未命名)'}
                </span>
                {wasRejected ? <span style={{ fontSize: 11, color: '#7c3aed' }}>老师曾否决</span> : null}
                {it.confirmed && it.status === 'ok' ? <span style={{ fontSize: 11, color: '#16a34a' }}>已确认</span> : null}
                {it.findings?.length ? (
                  <button className="yk-mini-btn" onClick={() => setExpanded(isOpen ? null : it.lessonNumber)}>
                    {isOpen ? '收起' : `${it.findings.length} 项复核提示`}
                  </button>
                ) : null}
                {typeof onPreviewLesson === 'function' ? (
                  <button className="yk-mini-btn" title="载入这一节到下方③精修区（可读、可改、可AI讨论修改）"
                    onClick={() => goRefine(it, `👇 已把第 ${it.lessonNumber} 节载入下方③单节精修区——在那里阅读、手改或让 AI 改；改完保存→确认。`)}>{it.status === 'ok' ? '查看本节' : '处理本节'}</button>
                ) : null}
                <details>
                  <summary>更多操作</summary>
                {typeof onExportLesson === 'function' ? (
                  <button className="yk-mini-btn" onClick={() => onExportLesson(it)}>导出</button>
                ) : null}
                {autoFix && (it.findings || []).some((f) => f.fixable) ? (
                  <button className="yk-mini-btn" style={{ color: '#166534', fontWeight: 600 }}
                    disabled={fixingLn === it.lessonNumber || Boolean(batchFix)}
                    title="把本节全部「可自动修」的问题一次修完，修完自动重跑质检"
                    onClick={() => doFixLesson(it)}>
                    {fixingLn === it.lessonNumber ? '修复中…' : '🔧 AI修复'}
                  </button>
                ) : null}
                {/* 2026-10-04：只在修复端此刻真有可修项时亮（it.coverageFix 由复核用修复端同一对函数算出）；
                    此前看「有无 INV9/INV8 发现」，含修不了的 INV8-weight-dup，修完照亮、老师反复点 0→0 */}
                {stage === 'ppt' && (it.coverageFix?.total || 0) > 0 && typeof api?.pptCoverageFixV2 === 'function' ? (
                  <button className="yk-mini-btn" style={{ color: '#6D28D9', fontWeight: 600 }}
                    disabled={covFixingLn === it.lessonNumber || Boolean(batchFix)}
                    title={`可修 ${it.coverageFix.total} 处：${[...(it.coverageFix.missing || []).map((x) => `缺知识点「${x}」`), ...(it.coverageFix.issues || [])].slice(0, 5).join('；')}——AI 扩写/新增页或改写不符页（落库未确认），然后跳到精修区审`}
                    onClick={() => doCoverageFix(it)}>
                    {covFixingLn === it.lessonNumber ? '补漏/对齐中…' : '🧩 AI 补漏/对齐'}
                  </button>
                ) : null}
                <button className="yk-mini-btn" style={{ color: '#dc2626' }}
                  onClick={() => { setRejecting(it); setPickedReasons([]); setNote(''); setInstruction(''); }}>
                  不满意
                </button>
                </details>
              </div>

              {isOpen && it.findings?.length ? (
                <ul style={{ margin: 0, padding: '4px 10px 8px 34px', fontSize: 12 }}>
                  {it.findings.map((f, i) => (
                    <li key={i} style={{ color: f.level === 'block' ? '#dc2626' : '#b45309', marginBottom: 2 }}>
                      [{f.level === 'block' ? '必改' : f.level === 'info' ? '课次对照（不扣分）' : '建议'}] {f.detail}
                      {autoFix ? (
                        <span style={{ marginLeft: 6, whiteSpace: 'nowrap' }}>
                          <span style={{ fontSize: 11, padding: '0 4px', borderRadius: 3, background: f.fixable ? '#DCFCE7' : '#FEF3C7', color: f.fixable ? '#166534' : '#92400e' }}>
                            {f.fixable ? '🔧可自动修' : '👤需老师定'}
                          </span>
                          <button className="yk-mini-btn" style={{ marginLeft: 4 }} title="判定这不是问题——本节此类问题不再报（进误报台账）"
                            onClick={() => doIgnore(it, f)}>忽略</button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>

      {refineTip ? (
        <div style={{ margin: '8px 0', padding: '8px 12px', background: '#EFF6FF', border: '1px solid #93C5FD', borderRadius: 6, fontSize: 13, color: '#1E3A8A' }}>
          {refineTip}
        </div>
      ) : null}
      {/* 2026-08-21 修复报告（兜底可追溯）：每节改了什么、问题数变化、剩余需老师拍板的 */}
      {fixReport.length ? (
        <div style={{ margin: '10px 0', padding: '10px 14px', background: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: 6, fontSize: 13 }}>
          <strong>🔧 AI 修复报告（{fixReport.length} 节）</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {fixReport.map((r) => (
              <li key={r.lessonNumber} style={{ marginBottom: 3 }}>
                第{r.lessonNumber}节：
                {r.error ? <span style={{ color: '#dc2626' }}>修复失败——{r.error}（原稿未动）</span>
                  : r.nothingToFix ? '无可自动修问题'
                  : <>问题 {r.before}→{r.after}{r.chars ? ` · 字数 ${r.chars}` : ''}{r.afterStatus === 'ok' ? ' · ✅已达标' : ''}</>}
                {r.skipped?.length ? (
                  <span style={{ color: '#92400e' }}>　👤需您拍板 {r.skipped.length} 条：{r.skipped.map((s) => s.detail?.slice(0, 24)).join('；')}</span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="v2-hint" style={{ margin: '6px 0 0', fontSize: 12 }}>
            修复后的节已置为「未确认」——抽查满意后用「全部确认」放行；不满意点该节「不满意」记录原因。
          </p>
        </div>
      ) : null}

      {/* 不满意弹层：点选原因 + 可选带意见重生成 */}
      {rejecting ? (
        <div className="v2-modal-mask">
          <div className="v2-modal" style={{ maxWidth: 560 }}>
            <div className="v2-panel-head">
              <h3>第{rejecting.lessonNumber}节 · 哪方面不满意？</h3>
              <button className="v2-btn v2-btn-xs" onClick={() => setRejecting(null)}>关闭</button>
            </div>
            <p className="v2-hint" style={{ fontSize: 12 }}>
              点选即可，不用写字。同一类累计 2 次进评分卡、3 次成为永久考题——
              以后这个毛病会被自动拦住。
            </p>
            {Object.entries(REASON_LABELS).map(([k, label]) => (
              <label key={k} style={{ display: 'block', padding: '3px 0', fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={pickedReasons.includes(k)}
                  onChange={(e) => setPickedReasons((prev) => e.target.checked ? [...prev, k] : prev.filter((x) => x !== k))}
                /> {label}
              </label>
            ))}
            <textarea
              rows={2} style={{ width: '100%', resize: 'vertical', marginTop: 6 }}
              placeholder="补充说明（选填）"
              value={note} onChange={(e) => setNote(e.target.value)}
            />

            {typeof onRegenerateWithInstruction === 'function' ? (
              <>
                <div className="v2-section-divider"><span>顺便让 AI 改一版？（选填）</span></div>
                <textarea
                  rows={2} style={{ width: '100%', resize: 'vertical' }}
                  placeholder="写一句要求，如：案例换成具体品牌，实操要写明交什么。这句话会作为硬约束重新生成本节。"
                  value={instruction} onChange={(e) => setInstruction(e.target.value)}
                />
              </>
            ) : null}

            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button className="v2-btn v2-btn-primary" onClick={() => submitReject(rejecting)}>
                记录不满意
              </button>
              {dialogue.panel}
              {typeof onRegenerateWithInstruction === 'function' ? (
                <button className="v2-btn" disabled={!instruction.trim()}
                  onClick={async () => {
                    const it = rejecting;
                    const ins = instruction.trim();
                    await dialogue.review(ins,it,async summary=>{await submitReject(it);await onRegenerateWithInstruction(it, ins+'\n已确认的理解：'+summary);});
                  }}>
                  记录并按我的要求重生成
                </button>
              ) : null}
              <button className="v2-btn v2-btn-xs" onClick={() => setRejecting(null)}>取消</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
