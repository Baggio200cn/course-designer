import React, { useEffect, useMemo, useState } from 'react';

/**
 * VisualWorldPanel — 「本课视觉世界」锚点库编辑面板（2026-09-08 老师拍板③）
 *   放在「课程 → 课件参考」里：配图取材只从这些锚点里取；老师可增删、可改档位；「AI 抽取」从语境 / 素材 / 设计 / 参考图重建。
 *   数据存 workflowState.visualWorld，经 v2:saveVisualWorld / v2:buildVisualWorld；读经 getWorkflowState。
 */
const KINDS = ['实物', '场景', '动作', '工具', '人物'];
const REALM_IN = { '制作': 'craft', '案例': 'story', 'craft': 'craft', 'story': 'story' };
const REALM_OUT = { craft: '制作', story: '案例' };
const MODE_OPTS = [['auto', '自动判（锚点 ≥12 个就本课优先）'], ['course', '本课优先（三类页都必须落在本课世界）'], ['balanced', '均衡（直接页优先本课，抽象页可贴近课程的类比）'], ['analogy', '类比优先（旧规则，给视觉贫瘠的课）']];
const AUTO_MIN = 12;

export default function VisualWorldPanel({ api, notebookId }) {
  const [vw, setVw] = useState({ anchors: [], mode: 'auto' });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [tip, setTip] = useState('');
  // 2026-10-01 锚点保存校验（规则在后端唯一一份）：rejected = 本次新写的被拒条目（没落库）；flagged = 库里存量的不合格条目（仍在用，标黄提示改名）
  const [rejected, setRejected] = useState([]);
  const [flagged, setFlagged] = useState([]);
  const canUse = Boolean(api && typeof api.saveVisualWorldV2 === 'function' && notebookId);

  const load = async () => {
    if (!canUse || typeof api.getWorkflowState !== 'function') return;
    try {
      const r = await api.getWorkflowState(notebookId);
      const w = (r && r.success && r.data && r.data.visualWorld) || { anchors: [], mode: 'auto' };
      setVw({ anchors: Array.isArray(w.anchors) ? w.anchors : [], mode: w.mode || 'auto' });
      setText((Array.isArray(w.anchors) ? w.anchors : []).filter((a) => a && a.enabled !== false).map((a) => `${a.term}｜${a.kind || '实物'}${a.realm === 'story' ? '｜案例' : ''}`).join('\n'));
      const c = await api.saveVisualWorldV2({ notebookId, checkOnly: true });   // 只查不写
      setFlagged((c && c.success && c.data && Array.isArray(c.data.flagged)) ? c.data.flagged : []);
    } catch (_) { /* ignore */ }
  };
  useEffect(() => { load(); }, [notebookId]);   // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = useMemo(() => text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [term, kind, realm] = l.split(/[｜|]/).map((s) => String(s || '').trim());
    return { term, kind: KINDS.includes(kind) ? kind : '实物', realm: REALM_IN[realm] || 'craft', from: 'teacher', enabled: true };
  }).filter((a) => a.term), [text]);
  const effective = vw.mode === 'auto' ? (parsed.length >= AUTO_MIN ? 'course' : 'balanced') : vw.mode;
  const label = { course: '本课优先', balanced: '均衡', analogy: '类比优先' }[effective];

  const save = async () => {
    setBusy('save'); setTip('');
    try {
      const r = await api.saveVisualWorldV2({ notebookId, anchors: parsed, mode: vw.mode });
      if (r && r.success) {
        const rej = Array.isArray(r.data.rejected) ? r.data.rejected : [];
        setTip(`已保存 ${r.data.visualWorld.anchors.length} 个锚点 · 生效档位：${label}${rej.length ? ` · ${rej.length} 条没保存（原因见下方）` : ''}`);
        await load(); setRejected(rej);
      }
      else setTip('保存失败：' + ((r && r.error) || '未知'));
    } finally { setBusy(''); }
  };
  const build = async () => {
    if (parsed.length && !window.confirm(`重新抽取会用 AI 抽出的新锚点整个替换现有 ${parsed.length} 条（含你手改的），抽完再在下面改。继续？`)) return;
    setBusy('build'); setTip('');
    try {
      const r = await api.buildVisualWorldV2({ notebookId, replace: true });
      if (r && r.success) { setRejected([]); setTip(`AI 抽取 ${r.data.aiCount} 个 · 零 AI 种子 ${r.data.seedCount} 个 · 合并后 ${r.data.visualWorld.anchors.length} 个 · 生效档位：${label}`); await load(); }
      else setTip('抽取失败：' + ((r && r.error) || '未知'));
    } finally { setBusy(''); }
  };
  if (!canUse) return null;
  return (
    <section className="v2-card" data-testid="visual-world-panel" style={{ marginTop: 12 }}>
      <h4 style={{ margin: '0 0 6px' }}>🎬 本课视觉世界 · 配图取材锚点库</h4>
      <div className="v2-hint" style={{ marginBottom: 8 }}>
        每页配图「画什么」只从这里取：实物 / 场景 / 动作 / 工具 / 人物，一行一个，用「｜」分隔类型（如 <code>分镜工程表｜实物</code>）。
        备课素材里示例作品 / 案例剧本的人物与场景属于「案例故事世界」，第三段写「案例」（如 <code>前世灵堂｜场景｜案例</code>），只用于案例页与情境导入页，且不超过三分之一；不写的默认是「制作世界」（这门课的人工作时手边真实存在的东西），配图取材以它为主。
        抽象页（学习目标 / 考评标准 / 小结）也只允许本课世界内的类比或相关联想；渲染风格另由「配图风格参考」统一，这里不管风格。
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <label style={{ fontSize: 12 }}>取材档位：
          <select value={vw.mode} onChange={(e) => setVw({ ...vw, mode: e.target.value })} data-testid="visual-world-mode" style={{ marginLeft: 4, fontSize: 12 }}>
            {MODE_OPTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <span className="v2-chip" data-testid="visual-world-effective">当前生效：{label} · 锚点 {parsed.length} 个（制作 {parsed.filter((a) => a.realm !== 'story').length} · 案例 {parsed.filter((a) => a.realm === 'story').length}）</span>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(14, Math.max(5, parsed.length + 1))} data-testid="visual-world-text"
        placeholder={'分镜工程表｜实物\n摄影棚绿幕｜场景\n手在数位板上勾线｜动作\n场记板｜工具\n前世灵堂｜场景｜案例'} style={{ width: '100%', fontSize: 12, fontFamily: 'inherit' }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <button type="button" className="v2-btn primary" disabled={!!busy} onClick={save} data-testid="visual-world-save">{busy === 'save' ? '保存中…' : '💾 保存锚点库'}</button>
        <button type="button" className="v2-btn" disabled={!!busy} onClick={build} data-testid="visual-world-build" title="从课程语境、备课素材、已确认设计、参考图主体重建（一次 AI 调用；整个替换现有锚点，抽完再手改）">{busy === 'build' ? 'AI 抽取中…' : '✨ AI 抽取（替换全部）'}</button>
        <button type="button" className="v2-btn" disabled={!!busy} onClick={load}>↻ 重新读取</button>
      </div>
      {tip ? <div className="v2-hint" style={{ marginTop: 6 }} data-testid="visual-world-tip">{tip}</div> : null}
      {rejected.length ? (
        <div role="alert" data-testid="visual-world-rejected" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', fontSize: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>以下 {rejected.length} 条没有保存——锚点只写画面里的东西，名字/文字不要写进去：</div>
          {rejected.map((x) => <div key={'r' + x.term} data-testid="visual-world-rejected-item">✗ 「{x.term}」{x.reason}</div>)}
        </div>
      ) : null}
      {flagged.length ? (
        <div data-testid="visual-world-flagged" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: '#FEFCE8', border: '1px solid #FDE047', color: '#854D0E', fontSize: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>⚠ 库里已有 {flagged.length} 条锚点含名字/文字（仍在用、没有删），请在上面改成外观描述后保存：</div>
          {flagged.map((x) => <div key={'f' + x.term} data-testid="visual-world-flagged-item">「{x.term}」{x.reason}</div>)}
        </div>
      ) : null}
    </section>
  );
}
