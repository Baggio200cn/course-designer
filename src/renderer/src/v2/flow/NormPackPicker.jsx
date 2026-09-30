/**
 * NormPackPicker.jsx — 学校规范包选包（2026-09-30 课程会话重构 C3）
 *
 * 用在两处：开课向导 IntakeChecklist 的「学校规范包」一项、高级模式「课程基本信息」（最小改动入口）。
 * 数据全部来自后端：v2:normPackList（可选包：内置 + 平台管理员入库的新学校包；2026-09-30 起只列本课程看得到的——别校的包名不出现）、v2:normPackApply（老师点「选用」才写）、
 *   v2:normPackUpgrade（已绑课程升级到该包最新版）。前端不判学校、不猜包（H14：没点「选用」一个字段都不写）。
 * 选包后后端只填老师没填的学时换算项；返回里 unitsApplied / unitsKept 原样告诉老师。
 * 无弹窗（纯行内列表，不涉及 H16 的 createPortal 要求）；按钮都是真 <button>，门禁用真鼠标点 + elementFromPoint。
 */
import React, { useEffect, useState, useCallback } from 'react';
import './flow.css';

const MODE_TEXT = { five_phase: '五段法（启授创展拓）', flexible: '按本节内容自拟教学环节' };
const UNIT_TEXT = { termsPerYear: '每学年学期数', weeksPerTerm: '每学期周数', sessionsPerWeek: '每周次课数', hoursPerSession: '每次课学时', minutesPerHour: '每学时分钟数' };

export default function NormPackPicker({ api, notebookId, onApplied, compact = false }) {
  const [packs, setPacks] = useState(null);
  const [current, setCurrent] = useState(null);   // { id, version } | null
  const [busy, setBusy] = useState('');
  const [tip, setTip] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    if (typeof api?.normPackListV2 !== 'function') { setErr('当前版本不支持学校规范包'); setPacks([]); return; }
    const [l, nb] = await Promise.all([
      api.normPackListV2(notebookId ? { notebookId } : {}).catch((e) => ({ success: false, error: e.message })),   // 只列本课程看得到的包（D 前拍板②）
      notebookId && typeof api.getNotebookById === 'function' ? api.getNotebookById(notebookId).catch(() => null) : Promise.resolve(null),
    ]);
    if (l?.success) setPacks(l.data.packs || []); else { setErr(l?.error || '读取规范包失败'); setPacks([]); }
    const ref = nb?.success && nb.data && nb.data.normPackRef && typeof nb.data.normPackRef === 'object' ? nb.data.normPackRef : null;
    setCurrent(ref && ref.id ? { id: String(ref.id), version: Number(ref.version) || 1 } : null);
  }, [api, notebookId]);
  useEffect(() => { load(); }, [load]);

  const apply = async (p) => {
    setBusy(p.id); setErr(''); setTip('');
    try {
      const r = await api.normPackApplyV2({ notebookId, id: p.id, version: p.version });
      if (!r?.success) { setErr(r?.error || '选用失败'); return; }
      const applied = (r.data.unitsApplied || []).map((k) => UNIT_TEXT[k] || k);
      const kept = (r.data.unitsKept || []).map((k) => UNIT_TEXT[k] || k);
      setCurrent({ id: r.data.normPackRef.id, version: r.data.normPackRef.version });
      setTip(`✅ 已选用「${p.name}」第 ${r.data.normPackRef.version} 版`
        + (applied.length ? `；带出：${applied.join(' / ')}` : '')
        + (kept.length ? `；你已填的没动：${kept.join(' / ')}` : ''));
      if (typeof onApplied === 'function') onApplied(r.data);
    } finally { setBusy(''); }
  };
  const upgrade = async () => {
    setBusy('__upgrade'); setErr(''); setTip('');
    try {
      const r = await api.normPackUpgradeV2({ notebookId });
      if (!r?.success) { setErr(r?.error || '升级失败'); return; }
      setCurrent(r.data.to);
      setTip(r.data.upgraded ? `✅ 已升级到第 ${r.data.to.version} 版（学时换算不动）` : '已是最新版');
      if (r.data.upgraded && typeof onApplied === 'function') onApplied(r.data);
    } finally { setBusy(''); }
  };

  if (packs === null) return <div className="flow-hint">读取学校规范包…</div>;
  const curPack = current ? packs.find((p) => p.id === current.id) : null;
  const canUpgrade = Boolean(curPack && Number(curPack.version) > Number(current.version));
  return (
    <div className={`np-picker${compact ? ' is-compact' : ''}`} data-testid="normpack-picker">
      <div className="np-head">
        <strong>学校规范包</strong>
        <span className="flow-hint" data-testid="normpack-current">
          {current ? `当前：${curPack ? curPack.name : current.id}（第 ${current.version} 版）` : '还没选——点「选用」才会写进课程（不替你猜学校口径）'}
        </span>
        {canUpgrade ? (
          <button type="button" className="np-btn" onClick={upgrade} disabled={Boolean(busy)} data-testid="normpack-upgrade">
            {busy === '__upgrade' ? '升级中…' : `升级到第 ${curPack.version} 版`}
          </button>
        ) : null}
      </div>
      <ul className="np-list">
        {packs.map((p) => {
          const on = current && current.id === p.id;
          return (
            <li key={`${p.id}@${p.version}`} className={`np-item${on ? ' is-on' : ''}`} data-testid={`normpack-item-${p.id}`}>
              <div className="np-main">
                <div className="np-name">{p.name}<span className="np-ver">第 {p.version} 版{p.builtin ? ' · 内置' : ''}</span></div>
                <div className="np-meta">
                  {MODE_TEXT[p.teachingMode] || p.teachingMode}
                  {p.pptStyleMode === 'reference' ? ' · 课件按老师参考做' : ' · 课件用学校标准版式'}
                  {p.extraRulesCount ? ` · 追加规范 ${p.extraRulesCount} 条` : ''}
                  {p.unitFields && p.unitFields.length ? ` · 带出 ${p.unitFields.map((k) => UNIT_TEXT[k] || k).join(' / ')}（只填空项）` : ''}
                </div>
                {p.description && !compact ? <div className="np-desc">{p.description}</div> : null}
              </div>
              <button type="button" className="np-btn" onClick={() => apply(p)} disabled={Boolean(busy) || Boolean(on && Number(current.version) === Number(p.version))}
                data-testid={`normpack-apply-${p.id}`}>
                {busy === p.id ? '选用中…' : (on ? '已选用' : '选用')}
              </button>
            </li>
          );
        })}
      </ul>
      {tip ? <div className="flow-hint" data-testid="normpack-tip">{tip}</div> : null}
      {err ? <div className="np-err" data-testid="normpack-err">{err}</div> : null}
    </div>
  );
}
