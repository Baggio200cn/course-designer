/**
 * HomeworkStage.jsx — Step 6 课后作业阶段（v4.3.3）
 *
 * 流程：
 *   1. 选节课
 *   2. AI 基于讲稿 + PPT 出 3-5 道课后作业（深度，含 deliverables / evaluationCriteria）
 *   3. 老师可改作业标题/描述/评分标准
 *   4. 保存 + 确认 + 导出 Word
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import AssistantStatusAvatar from './AssistantStatusAvatar';
// 2026-08-07：统一三段式分段标题（老师：「工作流很乱」）。
//   ① 备料与批量 → ② 批量复核 → ③ 单节精修，顺序即工作流顺序。
import { StageDivider } from './StageSection';
import BatchLessonPanel, { UpstreamPendingNote } from './BatchLessonPanel';   // 簇B-3：多节批量面板
import BatchReviewPanel from './BatchReviewPanel';   // 2026-08-21 第3批：②批量复核+AI修复

const TYPE_LABEL = {
  reading: '📖 阅读延伸',
  short_answer: '✍ 简答题',
  practice: '🛠 实操练习',
  project: '🎯 小组项目',
  research: '🔍 资料搜集',
};

const TYPE_COLOR = {
  reading: '#3B82F6',
  short_answer: '#8B5CF6',
  practice: '#F59E0B',
  project: '#10B981',
  research: '#06B6D4',
};

export default function HomeworkStage({ selectedNotebookId, api, assistantStatus, setAssistantStatus, busy, onStageDataChanged, onGoNextStage, preferredLessonNumber = 0, onRegisterActions }) {
  const [lessons, setLessons] = useState([]);
  const [lecturePending, setLecturePending] = useState([]);   // 2026-09-26 B10
  const [selectedLesson, setSelectedLesson] = useState(null);
  const [homeworkSet, setHomeworkSet] = useState(null);
  const [homeworkId, setHomeworkId] = useState(null);
  const [savedHomeworks, setSavedHomeworks] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [reviewToken, setReviewToken] = useState(0);   // 2026-08-21 ②复核：批量完成触发重检
  const [lessonsReloadToken, setLessonsReloadToken] = useState(0);   // 一键放行讲稿后刷新节清单
  // 2026-08-25 F18：进度表「作业次数」列 → 哪些节真的安排了作业（null=列缺失，不干预）
  const [hwPlanMap, setHwPlanMap] = useState(null);
  useEffect(() => {
    if (!selectedNotebookId || typeof api?.getScheduleDataV2 !== 'function') { setHwPlanMap(null); return; }
    let alive = true;
    api.getScheduleDataV2(selectedNotebookId).then((r) => {
      if (!alive) return;
      const rows = (r?.success && r.data?.schedule && Array.isArray(r.data.schedule.schedule)) ? r.data.schedule.schedule : [];
      const columnPresent = rows.some((row) => row && row.homework !== undefined);
      if (!columnPresent) { setHwPlanMap(null); return; }   // 表里没这一列 → 不干预（按每节一份）
      const m = new Map();
      rows.forEach((row) => { m.set(Number(row.session), Number(row.homework) || 0); });
      setHwPlanMap(m);
    }).catch(() => { if (alive) setHwPlanMap(null); });
    return () => { alive = false; };
  }, [selectedNotebookId, api]);
  const [saving, setSaving] = useState(false);
  // v4.3.3 codex 复审（2026-05-30）：异步序号防护，快速切换笔记本时丢弃旧请求的迟到响应。
  const loadSeqRef = useRef(0);

  // v4.3.3 codex 审计修复 #4（2026-05-30）：进入阶段与手动切换共用"优先 confirmed"选取规则。
  const pickPreferredHomeworkByLesson = (list, lessonNo) => {
    const matches = (list || []).filter((h) => h.lessonNumber === lessonNo);
    return matches.find((h) => h.confirmed) || matches[0] || null;
  };

  useEffect(() => {
    if (!selectedNotebookId) return;
    const seq = ++loadSeqRef.current;
    // v4.3.3 codex 审计修复 #3（2026-05-30）：切换笔记本先清空旧状态，避免跨笔记本残留。
    setSelectedLesson(null);
    setHomeworkSet(null);
    setHomeworkId(null);
    setSavedHomeworks([]);
    (async () => {
      const lectureRes = await api.lessonListV2(selectedNotebookId);
      if (seq !== loadSeqRef.current) return;  // 已切到别的笔记本，丢弃迟到响应
      let firstLesson = null;
      if (lectureRes?.success) {
        const allLessons = (lectureRes.data?.lessons || []).filter((l) => l.confirmed);
        setLessons(allLessons);
        setLecturePending((lectureRes.data?.lessons || []).filter((l) => !l.confirmed && Number(l.lessonNumber) > 0).map((l) => Number(l.lessonNumber)));   // 2026-09-26 B10：讲稿没确认的节，面板上明说
        firstLesson = allLessons[0] || null;
        if (firstLesson) setSelectedLesson(firstLesson);
      } else {
        setLessons([]);
      }
      const hwRes = await api.homeworkListV2(selectedNotebookId);
      if (seq !== loadSeqRef.current) return;
      const homeworks = hwRes?.success ? (hwRes.data?.homeworks || []) : [];
      setSavedHomeworks(homeworks);
      // v4.3.3 修复（老师测试 2026-05-30）：进入阶段自动加载已存作业内容（优先 confirmed）；
      //   没有匹配 artifact 时清空编辑区，不残留旧内容（codex #3）。
      const targetNo = firstLesson?.lessonNumber;
      const existing = targetNo != null ? pickPreferredHomeworkByLesson(homeworks, targetNo) : null;
      if (existing) await loadHomework(existing.id);
      else { setHomeworkSet(null); setHomeworkId(null); }
    })();
  }, [selectedNotebookId, lessonsReloadToken]);

  const loadHomework = async (hwArtifactId) => {
    // v4.3.3 codex 第3轮复审（2026-05-30）：详情请求纳入 loadSeq 防护，切换笔记本后迟到返回不写回。
    // v4.3.3 codex 第4轮复审：seq 自增——同笔记本内快速切节课时，新调用让旧详情迟到响应失效。
    const seq = ++loadSeqRef.current;
    const res = await api.homeworkGetV2({ homeworkId: hwArtifactId });
    if (seq !== loadSeqRef.current) return;
    if (!res?.success) {
      window.alert(`加载失败：${res?.error || '未知'}`);
      return;
    }
    const hw = res.data?.homework;
    setHomeworkId(hwArtifactId);
    setHomeworkSet(hw?.content || null);
    setSelectedLesson({
      id: hw?.id,
      lessonNumber: hw?.metadata?.lessonNumber,
      topic: hw?.metadata?.topic,
    });
  };

  const handleGenerate = async () => {
    if (!selectedLesson?.lessonNumber) {
      window.alert('请先选择一节课');
      return;
    }
    setGenerating(true);
    setAssistantStatus(`🤖 AI 正在为第 ${selectedLesson.lessonNumber} 节出作业...`);
    try {
      const res = await api.homeworkGenerateV2({
        notebookId: selectedNotebookId,
        lessonNumber: selectedLesson.lessonNumber,
        options: { taskCount: 4 },
      });
      if (!res?.success) {
        window.alert(`生成失败：${res?.error || '未知'}`);
        setAssistantStatus(`❌ 生成失败：${res?.error || '未知'}`);
        return;
      }
      setHomeworkSet(res.data?.homeworkSet || null);
      setHomeworkId(null);
      setAssistantStatus(`✅ 已生成 ${res.data?.homeworkSet?.tasks?.length || 0} 道作业`);
      // v4.3.3 codex 第3轮复审：重新生成强制新建（显式传 null），不覆盖旧（已确认）版本。
      await autoSave(res.data?.homeworkSet, null);
    } catch (e) {
      window.alert(`异常：${e.message}`);
    } finally {
      setGenerating(false);
    }
  };

  // v4.3.3 codex 第3轮复审：idArg 显式控制 update/create（重新生成传 null 强制新建）。
  // v4.3.3 codex 复审（2026-05-31）：返回保存成功与否，供"导出前先存盘"守卫判断（避免导出旧版）。
  const autoSave = async (hs, idArg = homeworkId) => {
    if (!hs) return false;
    try {
      const saveRes = await api.homeworkSaveV2({
        notebookId: selectedNotebookId,
        homeworkId: idArg || undefined,
        metadata: {
          lessonNumber: selectedLesson.lessonNumber,
          topic: selectedLesson.topic,
          chapter: hs.metadata?.chapter || '',
        },
        content: hs,
      });
      if (saveRes?.success) {
        setHomeworkId(saveRes.data?.homeworkId);
        const list = await api.homeworkListV2(selectedNotebookId);
        if (list?.success) setSavedHomeworks(list.data?.homeworks || []);
        setAssistantStatus(`✅ 已自动保存（homework #${saveRes.data?.homeworkId}）`);
        // v4.3.3 codex 复审（2026-05-30）：保存=撤销确认，通知父级刷新阶段卡/报告/下游 dirty。
        onStageDataChanged?.();
        return saveRes.data?.homeworkId || true;
      }
      return false;
    } catch (e) {
      console.warn('[autoSave]', e);
      return false;
    }
  };

  // v4.3.3 老师反馈（2026-05-31）：导出作业 Word（学生版 / 教师版）。先存盘再导出，避免导出旧版。
  const [exportingWord, setExportingWord] = useState(false);
  const handleExportWord = async (version) => {
    if (!selectedLesson) { window.alert('请先选择节课'); return; }
    if (typeof api.homeworkExportWordV2 !== 'function') {
      window.alert('❌ 导出接口未加载，请完整重启 Electron（preload 改动需重启）'); return;
    }
    setExportingWord(true);
    setAssistantStatus(`正在导出作业 Word（${version === 'teacher' ? '教师版' : '学生版'}）…`);
    try {
      // codex 第2轮复审（2026-05-31）：不再"导出前 autoSave"——save 会把产物降回 draft/confirmed:false，
      //   导致老师在已确认作业上点导出（甚至取消导出）也撤销确认、报告解锁回退。
      //   改为把"当前在编内容"直接传给导出 IPC，后端用它生成 Word，绝不修改源 artifact。
      const res = await api.homeworkExportWordV2({
        notebookId: selectedNotebookId,
        lessonNumber: selectedLesson.lessonNumber,
        homeworkId: homeworkId || undefined,
        version,
        content: homeworkSet || undefined,   // 传当前编辑内容（含未保存改动），导出即所见，且不动源 artifact
      });
      if (res?.cancelled) { setAssistantStatus('已取消导出'); return; }
      if (!res?.success) { window.alert(`导出失败：${res?.error || '未知'}`); setAssistantStatus(`导出失败：${res?.error || '未知'}`); return; }
      setAssistantStatus(`✅ 已导出作业 Word（${res.data?.version === 'teacher' ? '教师版' : '学生版'}·${res.data?.taskCount || 0} 项）：${res.data?.filePath || ''}`);
      if (window.confirm(`已导出课后作业 Word（${res.data?.version === 'teacher' ? '教师版' : '学生版'}，${res.data?.taskCount || 0} 项）。\n现在就打开它吗？`)) {
        if (res.data?.filePath && typeof api.openResource === 'function') api.openResource(res.data.filePath);
      }
    } catch (e) {
      window.alert(`异常：${e.message}`);
    } finally {
      setExportingWord(false);
    }
  };

  const handleSave = async () => {
    if (!homeworkSet) return;
    setSaving(true);
    try { await autoSave(homeworkSet); } finally { setSaving(false); }
  };

  const handleConfirm = async () => {
    if (!homeworkId) { window.alert('请先保存'); return; }
    const res = await api.homeworkConfirmV2({ homeworkId, notebookId: selectedNotebookId });
    if (!res?.success) { window.alert(`确认失败：${res?.error || '未知'}`); return; }
    setAssistantStatus('✅ 已确认本节作业');
    const list = await api.homeworkListV2(selectedNotebookId);
    if (list?.success) setSavedHomeworks(list.data?.homeworks || []);
    // v4.3.3 修复（老师测试 2026-05-30）：确认后通知父级刷新阶段卡 + 报告解锁状态（Bug2/Bug3）。
    onStageDataChanged?.();
  };

  const updateTask = (idx, patch) => {
    if (!homeworkSet) return;
    setHomeworkSet({ ...homeworkSet, tasks: homeworkSet.tasks.map((t, i) => i === idx ? { ...t, ...patch } : t) });
  };

  const deleteTask = (idx) => {
    if (!homeworkSet) return;
    if (!window.confirm('删除该作业？')) return;
    setHomeworkSet({ ...homeworkSet, tasks: homeworkSet.tasks.filter((_, i) => i !== idx) });
  };

  const totalMinutes = useMemo(
    () => (homeworkSet?.tasks || []).reduce((s, t) => s + (Number(t.estimatedMinutes) || 0), 0),
    [homeworkSet]
  );

  // 簇B-3：单节生成（不弹窗，供批量循环）—— 按节出作业 + 保存
  const generateOneHomework = async (lesson) => {
    try {
      // 2026-09-08 Web 模式一节一张单（生成 + 保存在服务器端）；刷新不丢
      if (typeof window !== 'undefined' && window.__YUKE_WEB__ && typeof api.homeworkLessonBatchStepV2 === 'function') {
        const r = await api.homeworkLessonBatchStepV2({ notebookId: selectedNotebookId, lessonNumber: lesson.lessonNumber, topic: lesson.topic, options: { taskCount: 4 } });
        const list = await api.homeworkListV2(selectedNotebookId);
        if (list?.success) setSavedHomeworks(list.data?.homeworks || []);
        return r?.success ? (r.data || { ok: false, error: '空返回' }) : { ok: false, error: r?.error || '出作业失败' };
      }
      const g = await api.homeworkGenerateV2({ notebookId: selectedNotebookId, lessonNumber: lesson.lessonNumber, options: { taskCount: 4 } });
      if (!g?.success) return { ok: false, error: g?.error || '出作业失败' };
      const hs = g.data?.homeworkSet;
      if (!hs) return { ok: false, error: '无作业集' };
      const sv = await api.homeworkSaveV2({
        notebookId: selectedNotebookId,
        metadata: { lessonNumber: lesson.lessonNumber, topic: lesson.topic, chapter: hs.metadata?.chapter || '' },
        content: hs,
      });
      if (!sv?.success) return { ok: false, error: sv?.error || '保存失败' };
      const list = await api.homeworkListV2(selectedNotebookId);
      if (list?.success) setSavedHomeworks(list.data?.homeworks || []);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  };
  const _batchLessons = (lessons || []).map((l) => {
    const ln = Number(l.lessonNumber) || 0;
    // F18：结构表 homework 列存在且该节为 0 → 标"无安排"（默认不选、可显式勾）
    const planned = hwPlanMap ? (hwPlanMap.get(ln) || 0) > 0 : true;
    return {
      lessonNumber: ln, topic: l.topic || '',
      done: (savedHomeworks || []).some((h) => Number(h.lessonNumber) === ln),
      planned, plannedNote: planned ? '' : '结构表「作业次数」列为 0',
    };
  }).filter((l) => l.lessonNumber > 0).sort((a, b) => a.lessonNumber - b.lessonNumber);

  // 批 4：外壳选了某一节 → 跟着切
  useEffect(() => {
    const n = Number(preferredLessonNumber);
    if (!n || !lessons.length) return;
    if (selectedLesson && Number(selectedLesson.lessonNumber) === n) return;
    const found = lessons.find((l) => Number(l.lessonNumber) === n);
    if (!found) return;
    setSelectedLesson(found);
    const existing = pickPreferredHomeworkByLesson(savedHomeworks, n);
    if (existing) loadHomework(existing.id); else { ++loadSeqRef.current; setHomeworkSet(null); setHomeworkId(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredLessonNumber, lessons]);
  useEffect(() => {
    if (typeof onRegisterActions !== 'function') return;
    onRegisterActions({ confirm: handleConfirm, canConfirm: Boolean(homeworkId), exportWord: () => handleExportWord(), exportLabel: 'Word 文档', generate: (ln) => generateOneHomework({ lessonNumber: Number(ln) }) });
  });

  return (
    <section className="v2-stage-layout" style={{ display: 'block', minHeight: 'calc(100vh - 200px)' }}>
      <div className="v2-stage-center" style={{ flex: '1 1 auto', minWidth: 560 }}>
        <StageDivider step={1} title="备料与批量" subtitle="一次把多节课后作业做完" />
        {_batchLessons.length >= 2 ? (
          <>
            <BatchLessonPanel notebookId={selectedNotebookId} postFix={{ label: 'AI 先修', run: (ln) => api.homeworkAutoFixV2({ notebookId: selectedNotebookId, lessonNumber: ln }) }} upstreamPending={{ label: '讲稿', lessons: lecturePending, action: { label: '✅ 一键放行质检通过的讲稿', run: async () => { const r = await api.confirmStageBatchV2({ notebookId: selectedNotebookId, stage: 'lecture' }); if (!r?.success) { window.alert(`放行失败：${r?.error || '未知'}`); return; } setLessonsReloadToken((t) => t + 1); onStageDataChanged?.(); } } }} stageLabel="课后作业" lessons={_batchLessons} generateOne={generateOneHomework} busy={busy || generating} api={api}
              onBatchFinished={() => { setReviewToken((t) => t + 1); onStageDataChanged?.(); api.homeworkListV2(selectedNotebookId).then((x) => { if (x?.success) setSavedHomeworks(x.data?.homeworks || []); }).catch(() => {}); }}
              serverRun={{ stage: 'homework', item: (l) => ({ topic: l.topic, options: { taskCount: 4 } }) }} />
            <div className="v2-inline-actions" style={{ marginTop: 8 }}>
              <button className="v2-btn v2-btn-secondary" disabled={busy || generating}
                onClick={async () => {
                  const r = await api.batchExportStageV2({ notebookId: selectedNotebookId, stage: 'homework' });
                  if (!r?.success) { window.alert(`批量导出失败：${r?.error || '未知'}`); return; }
                  window.alert(`已导出 ${r.data.done}/${r.data.total} 份作业到：\n${r.data.dir}`);
                }}>
                📁 全部导出（写入课程库 06-课后作业）
              </button>
            </div>
          </>
        ) : (
          <div className="v2-hint" style={{ padding: '4px 12px' }}>
            <UpstreamPendingNote pending={{ label: '讲稿', lessons: lecturePending }} />
            批量面板需要 ≥2 节<strong>已确认讲稿</strong>（作业依据讲稿出题）。
            若讲稿刚做过 AI 修复（修复稿默认"未确认"等你审批），不用来回跳——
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
        <BatchReviewPanel notebookId={selectedNotebookId} stage="homework" stageLabel="课后作业" api={api} autoFix refreshToken={reviewToken}
          onPreviewLesson={(it) => { if (it?.artifactId) loadHomework(it.artifactId); }} onGoNextStage={onGoNextStage} />
        <StageDivider id="yk-refine-zone" step={3} title="单节精修" subtitle="切换节次、逐份修改与确认" />
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>⑥ 课后作业</h3>
            <span className="v2-hint">AI 基于讲稿 + PPT 出 3-5 道课后作业，每学时 30-60 分钟练习量</span>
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
                const existing = pickPreferredHomeworkByLesson(savedHomeworks, ln);
                if (existing) {
                  loadHomework(existing.id);
                } else {
                  // v4.3.3 codex 第5轮复审：切到"无已存内容"的节也递增 seq，失效在途详情请求，
                  //   避免旧节内容迟到回写到空白节。
                  ++loadSeqRef.current;
                  setHomeworkSet(null);
                  setHomeworkId(null);
                }
              }}
              style={{ minWidth: 320, padding: '6px 10px', fontSize: 13 }}
            >
              {lessons.length === 0
                ? <option value="">⚠ 上游讲稿阶段没有已确认节课</option>
                : lessons.map((l) => {
                    // v4.3.3 codex 复审：下拉文案与实际加载一致，用"优先 confirmed"那一份
                    const hasHw = pickPreferredHomeworkByLesson(savedHomeworks, l.lessonNumber);
                    return (
                      <option key={l.id} value={l.lessonNumber}>
                        {hasHw ? `✓ ` : ''}第 {l.lessonNumber} 节·{l.topic || '未命名'}
                        {hasHw ? ` （${hasHw.totalTasks} 道${hasHw.confirmed ? '·已确认' : ''}）` : ''}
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
              {generating ? '⏳ 生成中…' : '🤖 生成课后作业'}
            </button>
            {homeworkSet ? (
              <>
                <button className="v2-btn v2-btn-secondary" onClick={handleSave} disabled={saving}>
                  {saving ? '⏳ 保存中…' : '💾 保存'}
                </button>
                <button className="v2-btn v2-btn-secondary" onClick={handleConfirm} disabled={!homeworkId}>
                  ✓ 确认本节作业
                </button>
                <button
                  className="v2-btn v2-btn-secondary"
                  onClick={() => handleExportWord('student')}
                  disabled={exportingWord || !homeworkId}
                  title="导出学生版 Word：题目 + 说明 + 交付物 + 时长 + 知识点（不含评分细则）。需先保存。"
                >{exportingWord ? '⏳ 导出中…' : '📄 导出 Word·学生版'}</button>
                <button
                  className="v2-btn v2-btn-secondary"
                  onClick={() => handleExportWord('teacher')}
                  disabled={exportingWord || !homeworkId}
                  title="导出教师版 Word：在学生版基础上额外含【评分要点】+【参考资料】。需先保存。"
                >{exportingWord ? '⏳ 导出中…' : '📄 导出 Word·教师版'}</button>
              </>
            ) : null}
          </div>
          {assistantStatus ? (
            <div className="v2-status-box v2-field-top-gap">
              <span>助手状态</span>
              <AssistantStatusAvatar stage="homework" status={assistantStatus} />
            </div>
          ) : null}
        </div>

        {homeworkSet?.tasks?.length > 0 ? (
          <div className="v2-panel">
            <div className="v2-panel-head">
              <h3>📋 作业题集（共 {homeworkSet.tasks.length} 道 · 总耗时约 {Math.round(totalMinutes / 60 * 10) / 10} 小时）</h3>
              <span className="v2-hint">老师可改标题 / 描述 / 评分要点；上方「📄 导出 Word·学生版/教师版」生成可打印发放的作业（教师版多含评分要点+参考资料）</span>
            </div>
            <div style={{ marginTop: 12 }}>
              {homeworkSet.tasks.map((t, idx) => (
                <div key={t.id || idx} style={{
                  marginBottom: 14, padding: 14,
                  background: '#fff', border: '1px solid #E2E8F0', borderRadius: 6,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <span style={{
                      padding: '3px 10px', fontSize: 12, fontWeight: 600,
                      background: TYPE_COLOR[t.type] || '#94A3B8', color: 'white', borderRadius: 3,
                    }}>{TYPE_LABEL[t.type] || t.type}</span>
                    <input
                      value={t.title}
                      onChange={(e) => updateTask(idx, { title: e.target.value })}
                      style={{ flex: 1, padding: '4px 8px', fontSize: 14, fontWeight: 600, border: '1px solid #CBD5E1', borderRadius: 3 }}
                    />
                    <span style={{ fontSize: 11, color: '#64748B', whiteSpace: 'nowrap' }}>
                      预计 {t.estimatedMinutes} 分钟
                    </span>
                    <button
                      onClick={() => deleteTask(idx)}
                      style={{ background: 'transparent', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: 11 }}
                    >🗑 删除</button>
                  </div>
                  <label style={{ fontSize: 12, color: '#475569' }}>详细说明：</label>
                  <textarea
                    value={t.description}
                    onChange={(e) => updateTask(idx, { description: e.target.value })}
                    rows={3}
                    style={{ width: '100%', padding: 8, fontSize: 13, border: '1px solid #E2E8F0', borderRadius: 3, marginBottom: 8, boxSizing: 'border-box' }}
                  />
                  <label style={{ fontSize: 12, color: '#475569' }}>需要提交：</label>
                  <input
                    value={t.deliverables}
                    onChange={(e) => updateTask(idx, { deliverables: e.target.value })}
                    style={{ width: '100%', padding: 6, fontSize: 12, border: '1px solid #E2E8F0', borderRadius: 3, marginBottom: 8, boxSizing: 'border-box' }}
                  />
                  <label style={{ fontSize: 12, color: '#475569' }}>评分要点：</label>
                  <textarea
                    value={(t.evaluationCriteria || []).join('\n')}
                    onChange={(e) => updateTask(idx, { evaluationCriteria: e.target.value.split('\n').filter(Boolean) })}
                    rows={2}
                    placeholder="一行一条"
                    style={{ width: '100%', padding: 6, fontSize: 12, border: '1px solid #E2E8F0', borderRadius: 3, background: '#F8FAFC', boxSizing: 'border-box' }}
                  />
                  {t.referenceMaterials?.length > 0 ? (
                    <div style={{ marginTop: 6, fontSize: 11, color: '#64748B' }}>
                      📚 推荐参考：{t.referenceMaterials.join(' · ')}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="v2-panel" style={{ textAlign: 'center', color: '#94A3B8', padding: 40 }}>
            📝 该节尚未生成课后作业。点上方「🤖 生成课后作业」开始。
          </div>
        )}
      </div>
    </section>
  );
}
