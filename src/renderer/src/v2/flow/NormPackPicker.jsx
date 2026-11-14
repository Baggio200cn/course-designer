/**
 * NormPackPicker.jsx — 学校规范包选包（2026-09-30 课程会话重构 C3）
 *
 * 用在两处：开课向导 IntakeChecklist 的「学校规范包」一项、高级模式「课程基本信息」（最小改动入口）。
 * 数据全部来自后端：v2:normPackList（可选包：内置 + 平台管理员入库的新学校包；2026-09-30 起只列本课程看得到的——别校的包名不出现）、v2:normPackApply（老师点「选用」才写）、
 *   v2:normPackUpgrade（已绑课程升级到该包最新版）。前端不判学校、不猜包（H14：没点「选用」一个字段都不写）。
 * 选包后后端只填老师没填的学时换算项；返回里 unitsApplied / unitsKept 原样告诉老师。
 * 无弹窗（纯行内列表，不涉及 H16 的 createPortal 要求）；按钮都是真 <button>，门禁用真鼠标点 + elementFromPoint。
 */
import React, { useEffect, useState, useCallback, useRef } from 'react';
import './flow.css';

const MODE_TEXT = { five_phase: '五段法（启授创展拓）', flexible: '按本节内容自拟教学环节' };
const UNIT_TEXT = { termsPerYear: '每学年学期数', weeksPerTerm: '每学期周数', sessionsPerWeek: '每周次课数', hoursPerSession: '每次课学时', minutesPerHour: '每学时分钟数' };
const RULE_TEXT = { ...UNIT_TEXT, defaultStyleMode: '课件样式', exportTheme: '导出主题', lessonLayout: '图解布局', layoutByPageType: '各类页面的布局', pptReferences: '课件参考要求' };
const VALUE_TEXT = { ...MODE_TEXT, reference: '采用教师提供的参考', gnfz: '学校版式', required: '需要提供', not_required: '不要求提供', table: '表格', 'diagram-center': '居中流程图', 'image-left': '左图右文', 'image-right': '左文右图', 'image-bottom': '上文下图' };
function ruleText(value) {
  if (value == null) return '未设置';
  if (Array.isArray(value)) return value.length ? value.map(v => v?.text || ruleText(v)).join('\n') : '未设置';
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${RULE_TEXT[k] || k}：${ruleText(v)}`).join('\n') || '未设置';
  return VALUE_TEXT[value] || String(value);
}

export default function NormPackPicker({ api, notebookId, onApplied, compact = false }) {
  const [packs, setPacks] = useState(null);
  const [current, setCurrent] = useState(null);   // { id, version } | null
  const [busy, setBusy] = useState('');
  const [tip, setTip] = useState('');
  const [err, setErr] = useState('');
  const [review, setReview] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState('');
  const epoch = useRef(0);

  const load = useCallback(async () => {
    const ticket = epoch.current;
    if (typeof api?.normPackListV2 !== 'function') { setErr('当前版本不支持学校规范包'); setPacks([]); return; }
    const [l, nb] = await Promise.all([
      api.normPackListV2(notebookId ? { notebookId } : {}).catch((e) => ({ success: false, error: e.message })),   // 只列本课程看得到的包（D 前拍板②）
      notebookId && typeof api.getNotebookById === 'function' ? api.getNotebookById(notebookId).catch(() => null) : Promise.resolve(null),
    ]);
    if (ticket !== epoch.current) return;
    if (l?.success) setPacks(l.data.packs || []); else { setErr(l?.error || '读取规范包失败'); setPacks([]); }
    const ref = nb?.success && nb.data && nb.data.normPackRef && typeof nb.data.normPackRef === 'object' ? nb.data.normPackRef : null;
    setCurrent(ref && ref.id ? { id: String(ref.id), version: Number(ref.version) || 1 } : null);
  }, [api, notebookId]);
  useEffect(() => {
    epoch.current++; setReview(null); setHistory(null); setHistoryError(''); setBusy(''); setErr(''); setTip(''); setPacks(null);
    load();
    return () => { epoch.current++; };
  }, [load]);
  const showHistory = async () => {
    const ticket = epoch.current;
    setBusy('__history'); setHistoryError('');
    try {
      const r = await api.normPackHistoryV2({ notebookId });
      if (ticket !== epoch.current) return;
      if (!r?.success) throw new Error(r?.error || '读取采用记录失败');
      setHistory(r.data.items);
    } catch (e) { if (ticket === epoch.current) setHistoryError(e.message); }
    finally { if (ticket === epoch.current) setBusy(''); }
  };

  const inspect = async (p, mode = 'apply') => {
    const ticket = epoch.current;
    setBusy(p.id); setErr(''); setTip(''); setReview(null);
    try {
      const r = await api.normPackPreviewV2({ notebookId, id: p.id, version: p.version, mode });
      if (ticket !== epoch.current) return;
      if (!r?.success) { setErr(r?.error || '读取规则差异失败'); return; }
      setReview(r.data);
    } catch (e) { if (ticket === epoch.current) setErr(e.message || '读取失败'); }
    finally { if (ticket === epoch.current) setBusy(''); }
  };
  const confirm = async () => {
    if (!review) return;
    const ticket = epoch.current;
    setBusy('__confirm'); setErr(''); setTip('');
    try {
      const r = await api.normPackAdoptReviewedV2({ notebookId, ...review.to, mode: review.mode, receipt: review.receipt });
      if (ticket !== epoch.current) return;
      if (!r?.success) { setErr(r?.error || '应用失败，请重新查看变化'); setReview(null); return; }
      const applied = (r.data.unitsApplied || []).map((k) => UNIT_TEXT[k] || k);
      const kept = (r.data.unitsKept || []).map((k) => UNIT_TEXT[k] || k);
      setCurrent({ id: r.data.normPackRef.id, version: r.data.normPackRef.version });
      setTip(`✅ 已选用「${review.name}」第 ${r.data.normPackRef.version} 版，并记录本次规则变化`
        + (applied.length ? `；带出：${applied.join(' / ')}` : '')
        + (kept.length ? `；你已填的没动：${kept.join(' / ')}` : ''));
      setReview(null);
      setHistory(null);
      if (typeof onApplied === 'function') onApplied(r.data);
    } catch (e) { if (ticket === epoch.current) setErr(e.message || '保存失败'); }
    finally { if (ticket === epoch.current) setBusy(''); }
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
          <button type="button" className="np-btn" onClick={() => inspect(curPack, 'upgrade')} disabled={Boolean(busy)} data-testid="normpack-upgrade">
            {busy ? '处理中…' : `查看第 ${curPack.version} 版变化`}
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
              <button type="button" className="np-btn" onClick={() => inspect(p, on ? 'upgrade' : 'apply')} disabled={Boolean(busy) || Boolean(on && Number(current.version) === Number(p.version))}
                data-testid={`normpack-apply-${p.id}`}>
                {busy === p.id ? '读取中…' : (on && !canUpgrade ? '已选用' : '查看并选用')}
              </button>
            </li>
          );
        })}
      </ul>
      {review ? <section className="np-review" aria-label="规则变更预览" data-testid="normpack-review">
        <h4>选用「{review.name}」第 {review.to.version} 版前，请查看变化</h4>
        <p>只在您确认后应用。已有教学产物不会自动重写；请结合新规则复核后再更新。</p>
        {review.changes.length ? review.changes.map(change => <div key={change.key} className="np-review-change">
          <strong>{change.label}</strong>
          <div className="np-review-values"><div>当前<pre>{ruleText(change.before)}</pre></div><div>选用后<pre>{ruleText(change.after)}</pre></div></div>
        </div>) : <p>教学规则内容未变化，本次仅调整绑定版本。</p>}
        <p>{review.mode === 'upgrade' ? '升级保留当前课时换算。' : '已有课时换算保留，仅补齐以下空项：'}
          {review.mode === 'apply' ? review.units.filter(u => u.willFill).map(u => `${UNIT_TEXT[u.key]} ${u.proposed}`).join('；') || '无' : ''}</p>
        <button type="button" className="np-btn" onClick={confirm} disabled={Boolean(busy)} data-testid="normpack-confirm">{busy === '__confirm' ? '保存中…' : '确认选用此版本'}</button>
        <button type="button" className="np-btn" onClick={() => setReview(null)} disabled={Boolean(busy)}>暂不更改</button>
      </section> : null}
      {tip ? <div className="flow-hint" data-testid="normpack-tip">{tip}</div> : null}
      {err ? <div className="np-err" data-testid="normpack-err">{err}</div> : null}
      <button type="button" className="np-btn" disabled={Boolean(busy)} onClick={showHistory} data-testid="normpack-history">查看本课规则采用记录</button>
      {historyError && <p role="alert">{historyError}</p>}
      {history && <section aria-label="本课规则采用记录" className="np-review">
        <h4>本课规则采用记录（最近 20 次）</h4>
        <p>记录老师确认时的规则差异。旧版直接绑定的操作未留存此凭据，不补造历史。</p>
        {!history.length && <p>本课尚无经过预览确认的采用记录。</p>}
        {history.map(item => <details key={item.receipt}>
          <summary>{item.name} · 第 {item.to.version} 版 · {new Date(item.createdAt).toLocaleString('zh-CN')}</summary>
          <p>{item.from ? `原用「${item.before?.name || item.from.id}」第 ${item.from.version} 版` : '首次显式选用规则'}</p>
          {item.changes.map(change => <div key={change.key}><strong>{change.label}</strong><div className="np-review-values">
            <div>采用前<pre>{ruleText(change.before)}</pre></div><div>本次采用<pre>{ruleText(change.after)}</pre></div>
          </div></div>)}
          {!item.changes.length && <p>教学规则内容未变化，仅调整绑定版本。</p>}
        </details>)}
      </section>}
    </div>
  );
}
