/**
 * IntakeChecklist.jsx — 开课检查清单（2026-09-29 课程会话重构 B3）
 *
 * 一行一项，结论全部来自后端 v2:courseFlowIntakeCheck（零 AI；学时缺项与目标直达 buildPlan 逐字同源），缺项就地展开输入：
 *   学校规范包 → NormPackPicker（C3：点「选用」才写 normPackRef + 快照，学时换算只填空项，H14），并列保留学校预设 SchoolPresetPicker；学时三项 → NumInput 数值框，失焦即存（api.updateNotebook）；
 *   素材 → 现有「备课资料」上传区原样嵌进来（MaterialStage，读文件走 file-ingest），或显式勾「无素材，按课标 / 进度表来」；
 *   课件参考 / 作业次数 → 待补项（不拦开课），给直达按钮。
 */
import React, { useEffect, useState } from 'react';
import NumInput from '../NumInput';
import SchoolPresetPicker from '../SchoolPresetPicker';
import NormPackPicker from './NormPackPicker';

const HOUR_FIELDS = [
  ['totalHours', '总学时', '如 36'],
  ['hoursPerSession', '每次课学时', '如 2'],
  ['minutesPerHour', '每学时分钟数', '40 / 45 / 50 / 60'],
];

function HoursFields({ api, notebookId, onSaved }) {
  const [form, setForm] = useState(null);
  const [tip, setTip] = useState('');
  useEffect(() => {
    let alive = true;
    (async () => {
      const r = await api.getNotebookById(notebookId).catch(() => null);
      if (alive && r?.success && r.data) setForm(Object.fromEntries(HOUR_FIELDS.map(([k]) => [k, Number(r.data[k]) > 0 ? String(r.data[k]) : ''])));
    })();
    return () => { alive = false; };
  }, [api, notebookId]);
  if (!form) return <div className="flow-hint">读取课程信息…</div>;
  const save = async (k) => {
    const r = await api.updateNotebook(notebookId, { [k]: Number(form[k]) || 0 });
    setTip(r?.success ? '✅ 已保存' : `保存失败：${r?.error || '未知'}`);
    if (r?.success && onSaved) onSaved();
  };
  return (
    <div className="flow-fields">
      {HOUR_FIELDS.map(([k, label, ph]) => (
        <label key={k} className="flow-field">
          <span>{label}</span>
          <NumInput value={form[k]} placeholder={ph} allowDecimal={k === 'hoursPerSession'} onChange={(v) => setForm((p) => ({ ...p, [k]: v }))} onBlur={() => save(k)}
            className={`flow-num${Number(form[k]) > 0 ? '' : ' is-empty'}`} title={label} />
        </label>
      ))}
      {tip ? <span className="flow-hint" data-testid="flow-hours-tip">{tip}</span> : null}
    </div>
  );
}

export default function IntakeChecklist({ api, notebookId, check, noMaterials, onNoMaterials, onRecheck, workbench, onGoRefs, onGoSchedule, refsUnlocked, scheduleUnlocked }) {
  const [open, setOpen] = useState('');
  const items = (check && Array.isArray(check.items)) ? check.items.filter((i) => i.key !== 'special') : [];
  useEffect(() => {   // 首个没齐的必填项默认展开
    if (open || !items.length) return;
    const first = items.find((i) => !i.ok && i.blocking !== false);
    if (first) setOpen(first.key);
  }, [check]);   // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (k) => {
    const next = open === k ? '' : k;
    setOpen(next);
    if (next === 'materials' && workbench && workbench.shellProps) workbench.shellProps.onSelectCourseItem('material');
  };
  const statusOf = (it) => (it.ok ? 'ok' : (it.blocking === false ? 'todo' : 'missing'));
  const STATUS_TEXT = { ok: '已齐', todo: '待补', missing: '缺' };
  return (
    <ol className="flow-check" data-testid="flow-intake-list">
      {items.map((it) => {
        const st = statusOf(it);
        return (
          <li key={it.key} className={`flow-check-item is-${st}`} data-testid={`flow-intake-${it.key}`} data-state={st}>
            <button type="button" className="flow-check-head" onClick={() => toggle(it.key)} aria-expanded={open === it.key} data-testid={`flow-intake-toggle-${it.key}`}>
              <span className={`flow-badge is-${st}`}>{STATUS_TEXT[st]}</span>
              <span className="flow-check-label">{it.label}</span>
              <span className="flow-check-sum">{it.ok ? (it.key === 'materials' && it.noMaterials ? '无素材，按课标 / 进度表来' : '') : (it.missing || []).slice(0, 1).join('')}</span>
              <span className="flow-caret" aria-hidden="true">{open === it.key ? '▾' : '▸'}</span>
            </button>
            {open === it.key ? (
              <div className="flow-check-body">
                {(it.missing || []).length > 1 ? <ul className="flow-list">{it.missing.map((m, i) => <li key={i}>{m}</li>)}</ul> : null}
                {it.hint ? <div className="flow-hint">{it.hint}</div> : null}
                {it.key === 'normPack' ? (
                  <NormPackPicker api={api} notebookId={notebookId} compact onApplied={() => onRecheck()} />
                ) : null}
                {it.key === 'normPack' ? (
                  <details className="flow-alt" data-testid="flow-intake-preset-alt">
                    <summary className="flow-hint">或者只选学校预设（只带出学时换算，不改教学规范）</summary>
                  <SchoolPresetPicker api={api} totalHours={0} onApply={async (fields, contentKey) => {
                    // 与 BasicInfoPanel 选用预设同一组字段；预设里没有的项不写（不拿空值盖掉老师已填的）
                    const patch = { schoolFullName: fields.schoolFullName || '', schoolPresetId: fields.schoolPresetId || '', contentLevelKey: contentKey || '' };
                    if (fields.school) patch.school = fields.school;
                    for (const k of ['hoursPerSession', 'minutesPerHour', 'termsPerYear', 'weeksPerTerm', 'sessionsPerWeek']) if (Number(fields[k]) > 0) patch[k] = Number(fields[k]);
                    await api.updateNotebook(notebookId, patch).catch(() => {});
                    onRecheck();
                  }} />
                  </details>
                ) : null}
                {it.key === 'hours' ? (
                  <>
                    <HoursFields api={api} notebookId={notebookId} onSaved={onRecheck} />
                    {(it.missing || []).some((m) => /次课缺学时/.test(m)) ? <button type="button" className="wb-btn sm" onClick={onGoSchedule} disabled={!scheduleUnlocked}>去进度表补学时</button> : null}
                  </>
                ) : null}
                {it.key === 'materials' ? (
                  <>
                    <label className="flow-opt">
                      <input type="checkbox" checked={Boolean(noMaterials)} onChange={(e) => onNoMaterials(e.target.checked)} data-testid="flow-nomat" />
                      无素材，按课标 / 进度表来（AI 不会编造素材里没有的事实）
                    </label>
                    {!noMaterials && workbench && workbench.stageNodes ? (
                      <div className="flow-embed" data-testid="flow-embed-material">{workbench.stageNodes}</div>
                    ) : null}
                  </>
                ) : null}
                {it.key === 'pptRefs' ? (
                  <button type="button" className="wb-btn sm" onClick={onGoRefs} disabled={!refsUnlocked} data-testid="flow-go-refs-intake">
                    {refsUnlocked ? '去补课件参考' : '课件参考在第一节教学设计确认后开放'}
                  </button>
                ) : null}
                {it.key === 'homework' && (it.missing || []).length ? (
                  <button type="button" className="wb-btn sm" onClick={onGoSchedule} disabled={!scheduleUnlocked}>去进度表补作业次数</button>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
