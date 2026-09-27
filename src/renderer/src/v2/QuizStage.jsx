/**
 * QuizStage.jsx — Step 5 在线测验阶段（v4.3.3）
 *
 * 流程：
 *   1. 老师选某节课（下拉，列出本笔记本所有 lecture_final 节课）
 *   2. 点「🤖 生成测验题」→ AI 基于该节 PPT + 讲稿出题
 *   3. 编辑器里可改题（题干/选项/答案/解析）
 *   4. 「💾 保存」「✓ 确认」「📄 导出 Word（学生版 / 答案版）」
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import AssistantStatusAvatar from './AssistantStatusAvatar';
// 2026-08-07：统一三段式分段标题（老师：「工作流很乱」）。
//   ① 备料与批量 → ② 批量复核 → ③ 单节精修，顺序即工作流顺序。
import { StageDivider } from './StageSection';
import BatchLessonPanel, { UpstreamPendingNote } from './BatchLessonPanel';   // 簇B-3：多节批量面板
import BatchReviewPanel from './BatchReviewPanel';   // 2026-08-21 第3批：②批量复核+AI修复

const TYPE_LABEL = {
  single: '单选',
  multiple: '多选',
  judge: '判断',
  fill: '填空',
  short_answer: '简答',
};

const TYPE_COLOR = {
  single: '#3B82F6',
  multiple: '#8B5CF6',
  judge: '#10B981',
  fill: '#F59E0B',
  short_answer: '#EF4444',
};

export default function QuizStage({ selectedNotebookId, api, assistantStatus, setAssistantStatus, busy, onStageDataChanged, preferredLessonNumber = 0, onRegisterActions, onGoNextStage }) {
  const [lessons, setLessons] = useState([]);
  const [lecturePending, setLecturePending] = useState([]);   // 2026-09-26 B10                  // 本笔记本所有节课
  const [selectedLesson, setSelectedLesson] = useState(null);  // {lessonNumber, topic, ...}
  const [quizSet, setQuizSet] = useState(null);                // 当前编辑中的测验题集
  const [quizId, setQuizId] = useState(null);                  // 已保存的 quiz artifact id
  const [savedQuizzes, setSavedQuizzes] = useState([]);        // 列表
  const [generating, setGenerating] = useState(false);
  const [reviewToken, setReviewToken] = useState(0);   // 2026-08-21 ②复核：批量完成触发重检
  const [lessonsReloadToken, setLessonsReloadToken] = useState(0);   // 一键放行讲稿后刷新节清单
  const [saving, setSaving] = useState(false);
  // v4.3.3 codex 复审（2026-05-30）：异步序号防护，快速切换笔记本时丢弃旧请求的迟到响应（对照 V2App loadSeq）。
  const loadSeqRef = useRef(0);

  // v4.3.3 codex 审计修复 #4（2026-05-30）：进入阶段与手动切换节课共用同一"优先 confirmed"选取规则，
  //   避免两条路径加载到不同版本（同节有 confirmed 版 + draft 版时）。
  const pickPreferredQuizByLesson = (list, lessonNo) => {
    const matches = (list || []).filter((q) => q.lessonNumber === lessonNo);
    return matches.find((q) => q.confirmed) || matches[0] || null;
  };

  // ── 加载本节本的所有 lecture artifacts 和已存 quiz 列表 ──
  useEffect(() => {
    if (!selectedNotebookId) return;
    const seq = ++loadSeqRef.current;
    // v4.3.3 codex 审计修复 #3（2026-05-30）：切换笔记本先清空旧状态，避免跨笔记本残留旧节次/旧题集。
    setSelectedLesson(null);
    setQuizSet(null);
    setQuizId(null);
    setSavedQuizzes([]);
    (async () => {
      const lectureRes = await api.lessonListV2(selectedNotebookId);
      if (seq !== loadSeqRef.current) return;  // 已切到别的笔记本，丢弃迟到响应
      let firstLesson = null;
      if (lectureRes?.success) {
        const allLessons = (lectureRes.data?.lessons || []).filter((l) => l.confirmed);
        setLessons(allLessons);
        setLecturePending((lectureRes.data?.lessons || []).filter((l) => !l.confirmed && Number(l.lessonNumber) > 0).map((l) => Number(l.lessonNumber)));   // 2026-09-26 B10：讲稿没确认的节，面板上明说
        // 2026-08-10 Sprint C3（审计 bug10）：默认节三级回退，不再写死第 1 节。
        //   老师在第 6 节做完讲稿切过来，UI 自作主张回到列表第一节 = 丢了"我在哪"。
        //   ① 上游阶段带过来的当前节 → ② 最近确认的讲稿节（老师刚做完的那节）→ ③ 列表第一节
        const prefNo = Number(preferredLessonNumber) || 0;
        const byPref = prefNo ? allLessons.find((l) => Number(l.lessonNumber) === prefNo) : null;
        const byRecent = allLessons.slice().sort((a, b) =>
          new Date(b.confirmedAt || b.updatedAt || 0) - new Date(a.confirmedAt || a.updatedAt || 0))[0] || null;
        firstLesson = byPref || byRecent || allLessons[0] || null;
        if (firstLesson) setSelectedLesson(firstLesson);
      } else {
        setLessons([]);
      }
      const quizRes = await api.quizListV2(selectedNotebookId);
      if (seq !== loadSeqRef.current) return;
      const quizzes = quizRes?.success ? (quizRes.data?.quizzes || []) : [];
      setSavedQuizzes(quizzes);
      // v4.3.3 修复（老师测试 2026-05-30）：进入阶段自动加载已存题集内容（优先 confirmed），
      //   否则 quizSet 一直为 null → 面板误显示"该节尚未生成测验题"（其实已保存/已确认）。
      //   没有匹配 artifact 时必须清空编辑区，不残留旧内容（codex #3）。
      const targetNo = firstLesson?.lessonNumber;
      const existing = targetNo != null ? pickPreferredQuizByLesson(quizzes, targetNo) : null;
      if (existing) await loadQuiz(existing.id);
      else { setQuizSet(null); setQuizId(null); }
    })();
  }, [selectedNotebookId, lessonsReloadToken]);

  // ── 切换到已存的 quiz ──
  const loadQuiz = async (quizArtifactId) => {
    // v4.3.3 codex 第3轮复审（2026-05-30）：详情请求纳入 loadSeq 防护，切换笔记本后旧详情不写回。
    // v4.3.3 codex 第4轮复审：seq 改为自增——同笔记本内快速切 A→B 节时，B 的调用让 A 的迟到响应失效。
    const seq = ++loadSeqRef.current;
    const res = await api.quizGetV2({ quizId: quizArtifactId });
    if (seq !== loadSeqRef.current) return;
    if (!res?.success) {
      window.alert(`加载失败：${res?.error || '未知'}`);
      return;
    }
    const quiz = res.data?.quiz;
    setQuizId(quizArtifactId);
    setQuizSet(quiz?.content || null);
    setSelectedLesson({
      id: quiz?.id,
      lessonNumber: quiz?.metadata?.lessonNumber,
      topic: quiz?.metadata?.topic,
    });
  };

  // ── 生成 ──
  const handleGenerate = async () => {
    if (!selectedLesson?.lessonNumber) {
      window.alert('请先选择一节课');
      return;
    }
    setGenerating(true);
    setAssistantStatus(`🤖 AI 正在为第 ${selectedLesson.lessonNumber} 节出题，约 30-60 秒...`);
    try {
      const res = await api.quizGenerateV2({
        notebookId: selectedNotebookId,
        lessonNumber: selectedLesson.lessonNumber,
        // v4.3.3 老师反馈（2026-05-31）：一次课 80 分钟(2 课时) 3~5 题足够。
        //   不再传 questionsPerPage（旧"每页出题"会膨胀到 30 题），由 service 按本节学时算「整节课总量」（夹 3-5 题）。
        options: {},
      });
      if (!res?.success) {
        window.alert(`生成失败：${res?.error || '未知'}`);
        setAssistantStatus(`❌ 生成失败：${res?.error || '未知'}`);
        return;
      }
      setQuizSet(res.data?.quizSet || null);
      setQuizId(null);  // 还没保存
      setAssistantStatus(`✅ 已生成 ${res.data?.quizSet?.questions?.length || 0} 道题，请审核 + 保存`);

      // v4.3.3 codex 第3轮复审（2026-05-30）：重新生成必须新建 artifact，不能覆盖旧（已确认）版本。
      //   setQuizId(null) 是异步的，autoSave 闭包仍可能读到旧 quizId 走 update，故显式传 null 强制 create。
      await autoSave(res.data?.quizSet, null);
    } catch (e) {
      window.alert(`异常：${e.message}`);
    } finally {
      setGenerating(false);
    }
  };

  // 自动保存
  // v4.3.3 codex 第3轮复审：idArg 显式控制 update/create——重新生成传 null 强制新建，
  //   手动保存默认用当前 quizId（更新）。不再依赖 setQuizId 异步生效后的闭包值。
  // v4.3.3 codex 复审（2026-05-31）：返回保存成功与否，供"导出前先存盘"守卫判断（避免导出旧版）。
  const autoSave = async (qs, idArg = quizId) => {
    if (!qs) return false;
    try {
      const saveRes = await api.quizSaveV2({
        notebookId: selectedNotebookId,
        quizId: idArg || undefined,
        metadata: {
          lessonNumber: selectedLesson.lessonNumber,
          topic: selectedLesson.topic,
          chapter: qs.metadata?.chapter || '',
        },
        content: qs,
      });
      if (saveRes?.success) {
        setQuizId(saveRes.data?.quizId);
        const list = await api.quizListV2(selectedNotebookId);
        if (list?.success) setSavedQuizzes(list.data?.quizzes || []);
        setAssistantStatus(`✅ 已自动保存（quiz #${saveRes.data?.quizId}）`);
        // v4.3.3 codex 复审（2026-05-30）：保存=撤销确认，通知父级刷新阶段卡/报告解锁/下游 dirty，
        //   避免编辑已确认测验后卡片状态滞后。
        onStageDataChanged?.();
        return saveRes.data?.quizId || true;
      }
      return false;
    } catch (e) {
      console.warn('[autoSave]', e);
      return false;
    }
  };

  const handleSave = async () => {
    if (!quizSet) return;
    setSaving(true);
    try {
      await autoSave(quizSet);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirm = async () => {
    if (!quizId) { window.alert('请先保存'); return; }
    const res = await api.quizConfirmV2({ quizId, notebookId: selectedNotebookId });
    if (!res?.success) { window.alert(`确认失败：${res?.error || '未知'}`); return; }
    setAssistantStatus('✅ 已确认本节测验');
    const list = await api.quizListV2(selectedNotebookId);
    if (list?.success) setSavedQuizzes(list.data?.quizzes || []);
    // v4.3.3 修复（老师测试 2026-05-30）：确认后通知父级刷新阶段卡 + 报告解锁状态，
    //   否则卡片/报告"还需确认"列表滞后（Bug2/Bug3）。
    onStageDataChanged?.();
  };

  // v4.3.3 老师反馈（2026-05-31）：导出「课堂互动 HTML」（讲台展示 + 学生自测，单文件可投影）
  const [exportingHtml, setExportingHtml] = useState(false);
  const handleExportClassroomHtml = async () => {
    if (!selectedLesson) { window.alert('请先选择节课'); return; }
    if (typeof api.quizExportClassroomHtmlV2 !== 'function') {
      window.alert('❌ 导出接口未加载，请完整重启 Electron（preload 改动需重启）'); return;
    }
    setExportingHtml(true);
    setAssistantStatus('正在导出课堂互动 HTML…');
    try {
      // codex 第2轮复审（2026-05-31）：不再"导出前 autoSave"——save 会把产物降回 draft/confirmed:false，
      //   导致老师在已确认测验上点导出（甚至取消导出）也撤销确认、下游 dirty、报告解锁回退。
      //   改为把"当前在编内容"直接传给导出 IPC，后端用它生成导出文件，绝不修改源 artifact。
      const res = await api.quizExportClassroomHtmlV2({
        notebookId: selectedNotebookId,
        lessonNumber: selectedLesson.lessonNumber,
        quizId: quizId || undefined,
        content: quizSet || undefined,   // 传当前编辑内容（含未保存改动），导出即所见，且不动源 artifact
      });
      if (res?.cancelled) { setAssistantStatus('已取消导出'); return; }
      if (!res?.success) { window.alert(`导出失败：${res?.error || '未知'}`); setAssistantStatus(`导出失败：${res?.error || '未知'}`); return; }
      setAssistantStatus(`✅ 已导出课堂互动 HTML（${res.data?.questionCount || 0} 题）：${res.data?.filePath || ''}`);
      if (window.confirm(`已导出课堂互动测验 HTML（${res.data?.questionCount || 0} 题）。\n用浏览器打开后按 F11 全屏即可课堂投影。\n\n现在就打开它吗？`)) {
        if (res.data?.filePath && typeof api.openResource === 'function') api.openResource(res.data.filePath);
      }
    } catch (e) {
      window.alert(`异常：${e.message}`);
    } finally {
      setExportingHtml(false);
    }
  };

  // 编辑单题
  const updateQuestion = (idx, patch) => {
    if (!quizSet) return;
    const next = {
      ...quizSet,
      questions: quizSet.questions.map((q, i) => i === idx ? { ...q, ...patch } : q),
    };
    setQuizSet(next);
  };

  const deleteQuestion = (idx) => {
    if (!quizSet) return;
    if (!window.confirm('删除该题？')) return;
    setQuizSet({ ...quizSet, questions: quizSet.questions.filter((_, i) => i !== idx) });
  };

  // 统计
  const typeStats = useMemo(() => {
    if (!quizSet?.questions) return {};
    const stats = {};
    quizSet.questions.forEach((q) => {
      stats[q.type] = (stats[q.type] || 0) + 1;
    });
    return stats;
  }, [quizSet]);

  // 簇B-3：单节生成（不弹窗，供批量循环）—— 按节出题 + 保存
  const generateOneQuiz = async (lesson) => {
    try {
      // 2026-09-08 Web 模式一节一张单（生成 + 保存在服务器端）；刷新不丢
      if (typeof window !== 'undefined' && window.__YUKE_WEB__ && typeof api.quizLessonBatchStepV2 === 'function') {
        const r = await api.quizLessonBatchStepV2({ notebookId: selectedNotebookId, lessonNumber: lesson.lessonNumber, topic: lesson.topic });
        const list = await api.quizListV2(selectedNotebookId);
        if (list?.success) setSavedQuizzes(list.data?.quizzes || []);
        return r?.success ? (r.data || { ok: false, error: '空返回' }) : { ok: false, error: r?.error || '出题失败' };
      }
      const g = await api.quizGenerateV2({ notebookId: selectedNotebookId, lessonNumber: lesson.lessonNumber, options: {} });
      if (!g?.success) return { ok: false, error: g?.error || '出题失败' };
      const qs = g.data?.quizSet;
      if (!qs) return { ok: false, error: '无题集' };
      const sv = await api.quizSaveV2({
        notebookId: selectedNotebookId,
        metadata: { lessonNumber: lesson.lessonNumber, topic: lesson.topic, chapter: qs.metadata?.chapter || '' },
        content: qs,
      });
      if (!sv?.success) return { ok: false, error: sv?.error || '保存失败' };
      const list = await api.quizListV2(selectedNotebookId);
      if (list?.success) setSavedQuizzes(list.data?.quizzes || []);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  };
  const _batchLessons = (lessons || []).map((l) => ({
    lessonNumber: Number(l.lessonNumber) || 0, topic: l.topic || '',
    done: (savedQuizzes || []).some((q) => Number(q.lessonNumber) === Number(l.lessonNumber)),
  })).filter((l) => l.lessonNumber > 0).sort((a, b) => a.lessonNumber - b.lessonNumber);

  // 批 4：外壳选了某一节 → 跟着切（与下拉框同一套"优先 confirmed"规则）
  useEffect(() => {
    const n = Number(preferredLessonNumber);
    if (!n || !lessons.length) return;
    if (selectedLesson && Number(selectedLesson.lessonNumber) === n) return;
    const found = lessons.find((l) => Number(l.lessonNumber) === n);
    if (!found) return;
    setSelectedLesson(found);
    const existing = pickPreferredQuizByLesson(savedQuizzes, n);
    if (existing) loadQuiz(existing.id); else { ++loadSeqRef.current; setQuizSet(null); setQuizId(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredLessonNumber, lessons]);
  useEffect(() => {
    if (typeof onRegisterActions !== 'function') return;
    onRegisterActions({ confirm: handleConfirm, canConfirm: Boolean(quizId), exportWord: handleExportClassroomHtml, exportLabel: '课堂测验 HTML', generate: (ln) => generateOneQuiz({ lessonNumber: Number(ln) }) });
  });

  return (
    <section className="v2-stage-layout" style={{ display: 'block', minHeight: 'calc(100vh - 200px)' }}>
      <div className="v2-stage-center" style={{ flex: '1 1 auto', minWidth: 560 }}>
        <StageDivider step={1} title="备料与批量" subtitle="一次把多节在线测验做完" />
        {_batchLessons.length >= 2 ? (
          <>
            <BatchLessonPanel notebookId={selectedNotebookId} postFix={{ label: 'AI 先修', run: (ln) => api.quizAutoFixV2({ notebookId: selectedNotebookId, lessonNumber: ln }) }} upstreamPending={{ label: '讲稿', lessons: lecturePending, action: { label: '✅ 一键放行质检通过的讲稿', run: async () => { const r = await api.confirmStageBatchV2({ notebookId: selectedNotebookId, stage: 'lecture' }); if (!r?.success) { window.alert(`放行失败：${r?.error || '未知'}`); return; } setLessonsReloadToken((t) => t + 1); onStageDataChanged?.(); } } }} stageLabel="在线测验" lessons={_batchLessons} generateOne={generateOneQuiz} busy={busy || generating} api={api}
              onBatchFinished={() => { setReviewToken((t) => t + 1); onStageDataChanged?.(); api.quizListV2(selectedNotebookId).then((x) => { if (x?.success) setSavedQuizzes(x.data?.quizzes || []); }).catch(() => {}); }}
              serverRun={{ stage: 'quiz', item: (l) => ({ topic: l.topic }) }} />
            <div className="v2-inline-actions" style={{ marginTop: 8 }}>
              <button className="v2-btn v2-btn-secondary" disabled={busy || generating}
                onClick={async () => {
                  const r = await api.batchExportStageV2({ notebookId: selectedNotebookId, stage: 'quiz' });
                  if (!r?.success) { window.alert(`批量导出失败：${r?.error || '未知'}`); return; }
                  window.alert(`已导出 ${r.data.done}/${r.data.total} 份测验到：\n${r.data.dir}`);
                }}>
                📁 全部导出（写入课程库 05-在线测验）
              </button>
            </div>
          </>
        ) : (
          <div className="v2-hint" style={{ padding: '4px 12px' }}>
            <UpstreamPendingNote pending={{ label: '讲稿', lessons: lecturePending }} />
            批量面板需要 ≥2 节<strong>已确认讲稿</strong>（测验依据讲稿出题）。
            若讲稿刚做过 AI 修复（修复稿默认"未确认"等你审批），不用来回跳——
            {/* 2026-08-21 就地行动：跨环节断链不让老师自己导航去补，一键放行质检通过的讲稿 */}
            <button className="v2-btn v2-btn-xs" style={{ marginLeft: 6, background: '#166534', color: '#fff' }}
              disabled={busy || generating}
              onClick={async () => {
                const r = await api.confirmStageBatchV2({ notebookId: selectedNotebookId, stage: 'lecture' });
                if (!r?.success) { window.alert(`放行失败：${r?.error || '未知'}`); return; }
                const done = Number(r.data?.confirmed) || 0;
                setAssistantStatus(`✅ 已放行 ${done} 节质检通过的讲稿，正在刷新节清单…`);
                setLessonsReloadToken((t) => t + 1);
                onStageDataChanged?.();
              }}>
              ✅ 一键放行质检通过的讲稿
            </button>
            （只放行机器质检 ✅ 的节，有问题的仍需回讲稿②处理）
          </div>
        )}
        {/* 2026-08-21 第3批复制：②批量复核（确定性质检 + AI修复 + 忽略，与讲稿同款） */}
        <StageDivider step={2} title="批量复核" subtitle="系统先标出哪几份要改，可一键 AI 修复" />
        <BatchReviewPanel notebookId={selectedNotebookId} stage="quiz" stageLabel="在线测验" api={api} autoFix refreshToken={reviewToken}
          onPreviewLesson={(it) => { if (it?.artifactId) loadQuiz(it.artifactId); }} onGoNextStage={onGoNextStage} />
        <StageDivider id="yk-refine-zone" step={3} title="单节精修" subtitle="切换节次、逐份修改与确认" />
        {/* ① 顶部：节课选择 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>⑤ 在线测验</h3>
            <span className="v2-hint">AI 基于该节 PPT 骨架 + 讲稿，整节课精选 3-5 道核心题（一次课 80 分钟题量精简，不逐页出题）</span>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
            <label data-wb="lesson-picker" style={{ fontSize: 13, color: '#475569' }}>选择节课：</label>
            <select data-wb="lesson-picker"
              value={selectedLesson?.lessonNumber || ''}
              onChange={(e) => {
                const ln = Number(e.target.value);
                const found = lessons.find((l) => l.lessonNumber === ln);
                setSelectedLesson(found || null);
                // v4.3.3 codex #4：手动切换也用"优先 confirmed"规则，和自动加载一致
                const existing = pickPreferredQuizByLesson(savedQuizzes, ln);
                if (existing) {
                  loadQuiz(existing.id);
                } else {
                  // v4.3.3 codex 第5轮复审：切到"无已存内容"的节也要递增 seq，
                  //   失效任何在途详情请求，避免旧节内容迟到回写到这个空白节。
                  ++loadSeqRef.current;
                  setQuizSet(null);
                  setQuizId(null);
                }
              }}
              style={{ minWidth: 320, padding: '6px 10px', fontSize: 13 }}
            >
              {lessons.length === 0
                ? <option value="">⚠ 上游讲稿阶段没有已确认节课</option>
                : lessons.map((l) => {
                    // v4.3.3 codex 复审：下拉文案与实际加载一致，用"优先 confirmed"那一份（不是第一份 draft）
                    const hasQuiz = pickPreferredQuizByLesson(savedQuizzes, l.lessonNumber);
                    return (
                      <option key={l.id} value={l.lessonNumber}>
                        {hasQuiz ? `✓ ` : ''}第 {l.lessonNumber} 节·{l.topic || '未命名'}
                        {hasQuiz ? ` （${hasQuiz.totalQuestions} 题${hasQuiz.confirmed ? '·已确认' : ''}）` : ''}
                      </option>
                    );
                  })
              }
            </select>
            <button
              className="v2-btn v2-btn-primary"
              onClick={handleGenerate}
              disabled={generating || !selectedLesson || busy}
              style={{ fontSize: 14, padding: '8px 18px' }}
            >
              {generating ? '⏳ 生成中…' : '🤖 生成测验题'}
            </button>
            {quizSet ? (
              <>
                <button className="v2-btn v2-btn-secondary" onClick={handleSave} disabled={saving}>
                  {saving ? '⏳ 保存中…' : '💾 保存'}
                </button>
                <button className="v2-btn v2-btn-secondary" onClick={handleConfirm} disabled={!quizId}>
                  ✓ 确认本节测验
                </button>
                <button
                  className="v2-btn v2-btn-secondary"
                  onClick={handleExportClassroomHtml}
                  disabled={exportingHtml || !quizId}
                  title="导出单文件 HTML：讲台展示（老师驱动·空格揭晓答案）+ 学生自测（点选项即时判分），课堂可 F11 投影。需先保存。"
                >
                  {exportingHtml ? '⏳ 导出中…' : '🖥 导出课堂互动 HTML'}
                </button>
              </>
            ) : null}
          </div>

          {assistantStatus ? (
            <div className="v2-status-box v2-field-top-gap">
              <span>助手状态</span>
              <AssistantStatusAvatar stage="quiz" status={assistantStatus} />
            </div>
          ) : null}
        </div>

        {/* ② 题集预览 */}
        {quizSet?.questions?.length > 0 ? (
          <div className="v2-panel">
            <div className="v2-panel-head">
              <h3>📋 题集预览（共 {quizSet.questions.length} 题）</h3>
              <span className="v2-hint">
                {Object.entries(typeStats).map(([t, n]) => `${TYPE_LABEL[t] || t}×${n}`).join(' · ')}
              </span>
            </div>
            <div style={{ marginTop: 12 }}>
              {quizSet.questions.map((q, idx) => (
                <div key={q.id || idx} style={{
                  marginBottom: 14, padding: 12,
                  background: '#fff', border: '1px solid #E2E8F0', borderRadius: 6,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <span style={{
                      padding: '2px 8px', fontSize: 11, fontWeight: 600,
                      background: TYPE_COLOR[q.type] || '#94A3B8', color: 'white', borderRadius: 3,
                    }}>{TYPE_LABEL[q.type] || q.type}</span>
                    <span style={{ fontSize: 12, color: '#64748B' }}>
                      第 {idx + 1} 题 · 来源 P{q.sourcePageNumber || '综合'} · 难度 {q.difficulty}/5
                    </span>
                    <span style={{ marginLeft: 'auto', fontSize: 11, color: '#94A3B8' }}>
                      {q.knowledgePoint}
                    </span>
                    <button
                      onClick={() => deleteQuestion(idx)}
                      style={{ background: 'transparent', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: 11 }}
                    >🗑 删除</button>
                  </div>
                  <textarea
                    value={q.stem}
                    onChange={(e) => updateQuestion(idx, { stem: e.target.value })}
                    rows={2}
                    style={{ width: '100%', padding: 8, fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 4, marginBottom: 6, boxSizing: 'border-box' }}
                  />
                  {(q.type === 'single' || q.type === 'multiple') && Array.isArray(q.options) ? (
                    <div style={{ marginBottom: 6 }}>
                      {q.options.map((o, oi) => (
                        <div key={oi} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 4 }}>
                          <span style={{ width: 24, fontWeight: 600, color: '#475569' }}>{o.key}.</span>
                          <input
                            value={o.text}
                            onChange={(e) => {
                              const newOpts = q.options.map((oo, i) => i === oi ? { ...oo, text: e.target.value } : oo);
                              updateQuestion(idx, { options: newOpts });
                            }}
                            style={{ flex: 1, padding: '4px 8px', fontSize: 12, border: '1px solid #E2E8F0', borderRadius: 3 }}
                          />
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 6 }}>
                    <label style={{ fontSize: 12, color: '#475569' }}>答案：</label>
                    <input
                      value={q.correctAnswer}
                      onChange={(e) => updateQuestion(idx, { correctAnswer: e.target.value })}
                      style={{ width: 140, padding: '4px 8px', fontSize: 12, border: '1px solid #16A34A', borderRadius: 3, fontWeight: 600, color: '#16A34A' }}
                    />
                  </div>
                  <div style={{ marginTop: 6, fontSize: 12, color: '#475569' }}>解析：</div>
                  <textarea
                    value={q.explanation}
                    onChange={(e) => updateQuestion(idx, { explanation: e.target.value })}
                    rows={2}
                    style={{ width: '100%', padding: 6, fontSize: 12, border: '1px solid #E2E8F0', borderRadius: 3, background: '#F8FAFC', boxSizing: 'border-box' }}
                  />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="v2-panel" style={{ textAlign: 'center', color: '#94A3B8', padding: 40 }}>
            📝 该节尚未生成测验题。点上方「🤖 生成测验题」开始。
          </div>
        )}
      </div>
    </section>
  );
}
