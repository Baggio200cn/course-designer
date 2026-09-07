/**
 * SchoolPresetPicker — 建课时选学校预设（2026-08-07 新增）
 *
 * ── 立项（刘老师 + 老师拍板）────────────────────────────────────────────
 *   刘老师：「建议在源头设定单位换算规则，不然 AI 后面自己都乱了。
 *            一个学年有两个学期，一个学期有18周，一周有两次课，一次课有两个学时」
 *   老师原提案是"首页做广纺织入口 + 通用入口"，讨论后拍板改为**建课时选预设**：
 *     · "广纺织入口"是把校名写死进代码——H14 违规的升级版；第二所学校来了怎么办？
 *     · 预设是**数据**：广纺织只是其中一条记录，别的学校老师自己存一份。
 *   体验完全等价：点一下就带出全套换算规则。
 *
 * ── H14 边界（本组件最重要的一条）──────────────────────────────────────
 *   **没点"选用"之前，一个字段都不填。**
 *   不是"先填上广纺织的值再让老师改"——那正是 H14 禁止的"缺失伪装成已确定"。
 *
 * ── 为什么要显示一致性校验 ──────────────────────────────────────────────
 *   18 周 × 2 次课/周 × 2 学时/次 = 72 学时。如果老师填的总学时不是 72，
 *   说明某一项填错了。**当场告诉他，而不是让错误一路流到进度表**
 *   （今天已经因为单位混乱踩过四个坑）。
 */
import React, { useEffect, useState } from 'react';
import NumInput from './NumInput';

const FIELDS = [
  { key: 'termsPerYear', label: '每学年学期数', ph: '如 2' },
  { key: 'weeksPerTerm', label: '每学期周数', ph: '如 18' },
  { key: 'sessionsPerWeek', label: '每周次课数', ph: '如 2' },
  { key: 'hoursPerSession', label: '每次课学时', ph: '如 2' },
  { key: 'minutesPerHour', label: '每学时分钟', ph: '如 40 / 45 / 50' },
];

export default function SchoolPresetPicker({ api, totalHours = 0, onApply }) {
  const [presets, setPresets] = useState([]);
  const [contentPresets, setContentPresets] = useState([]);
  const [pickedId, setPickedId] = useState('');
  const [contentKey, setContentKey] = useState('');
  const [consistency, setConsistency] = useState(null);
  const [editing, setEditing] = useState(null);   // null=不在新建态
  const [err, setErr] = useState('');
  // 2026-08-10 Sprint C5（老师反馈 bug02「新建预设点击没有反应」）：
  //   表单在按钮下方展开，隔着内容层级/校验块常落在视口外——老师看不见 = "没反应"。
  //   展开时滚入视野并聚焦第一格，让反应看得见。
  const editFormRef = React.useRef(null);
  const firstFieldRef = React.useRef(null);
  useEffect(() => {
    if (!editing) return;
    try {
      editFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      firstFieldRef.current?.focus();
    } catch (_) { /* ignore */ }
  }, [Boolean(editing)]);   // eslint-disable-line react-hooks/exhaustive-deps

  const load = async () => {
    if (typeof api?.listSchoolPresetsV2 !== 'function') return;
    const r = await api.listSchoolPresetsV2();
    if (r?.success) {
      setPresets(r.data.presets || []);
      setContentPresets(r.data.contentPresets || []);
    }
  };
  useEffect(() => { load(); }, [api]);   // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async (id) => {
    setErr('');
    const r = await api.applySchoolPresetV2({ id, totalHours });
    if (!r?.success) { setErr(r?.error || '应用失败'); return; }
    setPickedId(id);
    setConsistency(r.data.consistency || null);
    if (typeof onApply === 'function') onApply(r.data.fields, contentKey);
  };

  const saveNew = async () => {
    setErr('');
    // F47b（2026-08-27 老师二次实测「改了保存还是没变」）：F47 的静默条件太窄
    //   （要求简称恰好等于旧全称才自动跟走）。改为显式询问——改了全称而简称没动时，
    //   当场问老师"简称也一起改吗"，任何数据形态都有出口，不再静默保持旧显示。
    const payload = { ...editing };
    if (payload.id) {
      const orig = presets.find((p) => p.id === payload.id);
      if (orig && payload.name !== orig.name && String(payload.shortName || '') === String(orig.shortName || '')) {
        const shownOld = orig.shortName || orig.name;
        if (window.confirm(
          `预设卡和进度表表头显示的是"简称"。\n当前简称仍是「${shownOld}」——保存后界面看起来会没变化。\n\n把简称也改成「${payload.name}」吗？\n（确定 = 一起改，界面立即换新名；取消 = 保留原简称）`
        )) {
          payload.shortName = payload.name;
        }
      }
    }
    const r = await api.saveSchoolPresetV2(payload);
    if (!r?.success) { setErr(r?.error || '保存失败'); return; }
    setEditing(null);
    await load();
    await apply(r.data.preset.id);   // 选用回填：表单"学校简称"随新名字同步
  };

  // 2026-09-08（老师「新课里怎么还有别的学校」）：预设是账号级通讯录，旧测试留下的学校删不掉——
  //   补「删除」按钮，走已有 v2:deleteSchoolPreset。只删预设记录，不碰任何课程里已经填好的换算字段。
  const removePreset = async (p) => {
    setErr('');
    if (!window.confirm(`删除学校预设「${p.shortName || p.name}」？
只删这条预设，已用它建好的课程里的换算数字不受影响。`)) return;
    const r = await api.deleteSchoolPresetV2({ id: p.id });
    if (!r?.success) { setErr(r?.error || '删除失败'); return; }
    if (pickedId === p.id) { setPickedId(''); setConsistency(null); }
    if (editing && editing.id === p.id) setEditing(null);
    await load();
  };

  const picked = presets.find((p) => p.id === pickedId);

  return (
    <div style={{ border: '1px solid #93C5FD', background: '#EFF6FF', borderRadius: 10, padding: '10px 14px', marginBottom: 12 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: '#1E40AF', marginBottom: 2 }}>
        选择学校（决定"周 / 次课 / 学时 / 分钟"的换算规则）
      </div>
      <div style={{ fontSize: 12, color: '#475569', marginBottom: 8 }}>
        选一次，后面所有环节都按这套口径算——不选就留空，系统不会替你填。
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {presets.map((p) => (
          <button key={p.id} type="button" onClick={() => apply(p.id)}
            title={`${p.weeksPerTerm}周 · 每周${p.sessionsPerWeek}次课 · 每次${p.hoursPerSession}学时 · 每学时${p.minutesPerHour}分钟`}
            style={{
              fontSize: 13, padding: '6px 12px', borderRadius: 8, cursor: 'pointer', textAlign: 'left',
              border: pickedId === p.id ? '2px solid #2563EB' : '1px solid #CBD5E1',
              background: pickedId === p.id ? '#DBEAFE' : '#fff',
            }}>
            <div style={{ fontWeight: 600, color: '#0F172A' }}>{pickedId === p.id ? '✓ ' : ''}{p.shortName || p.name}
              {/* F45b（2026-08-27 老师「点击这里也不能修改」）：裸 ✏ 符号 12px 认不出是
                  按钮也点不中——改成带文字边框的胶囊按钮，一眼可见可点 */}
              <span
                role="button"
                title="编辑此预设（改名字/改换算规则）"
                onClick={(e) => { e.stopPropagation(); setEditing({ ...p }); }}
                style={{
                  marginLeft: 8, fontSize: 11, padding: '1px 8px', borderRadius: 4,
                  border: '1px solid #94A3B8', background: '#F8FAFC', color: '#475569',
                  cursor: 'pointer', whiteSpace: 'nowrap',
                }}
              >✏ 编辑</span>
              <span
                role="button"
                data-testid="school-preset-delete"
                title="删除此预设（不影响已建好的课程）"
                onClick={(e) => { e.stopPropagation(); removePreset(p); }}
                style={{
                  marginLeft: 4, fontSize: 11, padding: '1px 8px', borderRadius: 4,
                  border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#B91C1C',
                  cursor: 'pointer', whiteSpace: 'nowrap',
                }}
              >✕ 删除</span>
            </div>
            <div style={{ fontSize: 11, color: '#64748B' }}>
              {p.weeksPerTerm}周 · 每周{p.sessionsPerWeek}次 · 每次{p.hoursPerSession}学时 · {p.minutesPerHour}分钟
            </div>
          </button>
        ))}
        <button type="button" className="v2-btn v2-btn-xs"
          onClick={() => setEditing({ name: '', shortName: '', termsPerYear: '', weeksPerTerm: '', sessionsPerWeek: '', hoursPerSession: '', minutesPerHour: '' })}>
          ＋ 新建学校预设
        </button>
      </div>

      {/* 内容层级：属课程不属学校——同一所学校里，有的课用"篇+次课"，有的用"章+节" */}
      {contentPresets.length ? (
        <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: '#334155' }}>本课程的内容层级：</span>
          <select value={contentKey} onChange={(e) => { setContentKey(e.target.value); if (picked) apply(picked.id); }}
            style={{ fontSize: 13, padding: '4px 8px', borderRadius: 6, border: '1px solid #cfd8e3' }}>
            <option value="">（暂不指定）</option>
            {contentPresets.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <span style={{ fontSize: 11, color: '#94A3B8' }}>
            {(contentPresets.find((c) => c.key === contentKey) || {}).hint || '如：六大篇章 + 36 次课 → 选「篇 → 次课」'}
          </span>
        </div>
      ) : null}

      {consistency && !consistency.ok ? (
        <div style={{ marginTop: 8, padding: '6px 10px', background: '#FFFBEB', border: '1px solid #FDBA74', borderRadius: 6, fontSize: 12, color: '#9A3412' }}>
          {consistency.issues.map((i, k) => <div key={k}>⚠ {i.text}</div>)}
        </div>
      ) : null}
      {/* F44：短课程中性说明（信息蓝，不是警告）——8 学时微课占 36 周学期里 2 周属正常 */}
      {consistency && Array.isArray(consistency.notes) && consistency.notes.length ? (
        <div style={{ marginTop: 8, padding: '6px 10px', background: '#EFF6FF', border: '1px solid #93C5FD', borderRadius: 6, fontSize: 12, color: '#1E40AF' }}>
          {consistency.notes.map((i, k) => <div key={k}>ℹ {i.text}</div>)}
        </div>
      ) : null}
      {consistency && consistency.ok && picked ? (
        <div style={{ marginTop: 8, fontSize: 12, color: '#047857' }}>
          ✅ 换算自洽：{consistency.derived.weeksPerTerm} 周 × {consistency.derived.sessionsPerWeek} 次课/周 ×{' '}
          {consistency.derived.hoursPerSession} 学时/次 = {consistency.derived.hoursPerTerm} 学时
          （共 {consistency.derived.sessionsPerTerm} 次课，每次 {consistency.derived.minutesPerSession} 分钟）
        </div>
      ) : null}

      {editing ? (
        <div ref={editFormRef} style={{ marginTop: 10, padding: '10px', background: '#fff', border: '2px solid #2563EB', borderRadius: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#1E40AF', marginBottom: 6 }}>
            {editing.id ? '✏ 编辑学校预设（改完点「保存并选用」，本课程表头会同步新名字）' : '✏ 新建学校预设（填完点「保存并选用」）'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 12, color: '#475569' }}>学校全称 *</div>
              <input ref={firstFieldRef} type="text" value={editing.name} placeholder="如：广州市纺织服装职业学校"
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                style={{ width: '100%', padding: '5px 8px', fontSize: 13, border: '1px solid #cfd8e3', borderRadius: 6 }} />
            </div>
            <div>
              <div style={{ fontSize: 12, color: '#475569' }}>简称（进度表表头用）</div>
              <input type="text" value={editing.shortName} placeholder="如：广纺校"
                onChange={(e) => setEditing({ ...editing, shortName: e.target.value })}
                style={{ width: '100%', padding: '5px 8px', fontSize: 13, border: '1px solid #cfd8e3', borderRadius: 6 }} />
              {/* F47：改名只改全称时，卡片/表头看不出变化——把显示规则说破 */}
              <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 2 }}>预设卡和表头显示的是这一格——改名记得这里一起改</div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
            {FIELDS.map((f) => (
              <div key={f.key}>
                <div style={{ fontSize: 12, color: '#475569' }}>{f.label}</div>
                <NumInput value={editing[f.key]} placeholder={f.ph}
                  onChange={(v) => setEditing({ ...editing, [f.key]: v })}
                  style={{ width: '100%', padding: '5px 8px', fontSize: 13, border: '1px solid #cfd8e3', borderRadius: 6 }} />
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={saveNew}>保存并选用</button>
            <button className="v2-btn v2-btn-xs" onClick={() => { setEditing(null); setErr(''); }}>取消</button>
          </div>
        </div>
      ) : null}

      {err ? <div style={{ marginTop: 6, fontSize: 12, color: '#B91C1C' }}>{err}</div> : null}
    </div>
  );
}
