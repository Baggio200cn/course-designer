/**
 * PrefsPanel.jsx — 老师偏好（2026-09-30 课程会话重构 D1 · 方案 §2.5）
 *
 * 数据全部来自后端：v2:teacherPrefsList（条目 + 上限 + 注入预览）、v2:teacherPrefsSave（op = add | update | status | delete）。
 * 前端不判同义、不算上限、不猜环节——后端 services/teacher-prefs.service 是唯一规则（去重 / 同义合并 / 10 条 · 600 字上限）。
 *   · 提议（proposed：样章「不满意」、一句话改、样章通过的理由、不满意台账自动提出）→「采纳 / 改写 / 丢弃」；采纳超上限后端回原因，照实显示。
 *   · 生效（active）才进 prompt（各生成链的「## 老师偏好」块，只带适用本环节 / 本节的条目）→「停用」。
 *   · 语义冲突不自动判：面板提示老师自己停用其中一条。
 * 用在：样章右栏（FlowSidePanel）、验收页（AcceptanceBoard）。改写弹窗走 FlowModal（H16 规定的挂 body 弹窗）；
 * 按钮都是真 <button>，门禁 verify-ui-flow-v1 真鼠标点 + elementFromPoint。refreshKey 变了（会话 rev 变 = 刚 steer / 通过过）就重读。
 */
import React, { useCallback, useEffect, useState } from 'react';
import FlowModal from './FlowModal';
import './flow.css';

// 环节选项：'' = 全部环节（发给后端 stages: []，后端规整成「全部环节」；前端不写通配符）
const STAGE_OPTS = [['', '全部环节'], ['design', '教学设计'], ['ppt', '课件'], ['lecture', '讲稿'], ['quiz', '测验'], ['homework', '作业'], ['video', '微课']];
const STAGE_TEXT = Object.fromEntries(STAGE_OPTS.filter(([v]) => v));
const stageOf = (it) => { const s = (it && it.stages && it.stages[0]) || ''; return STAGE_TEXT[s] ? s : ''; };
const stagesArg = (v) => (v ? [v] : []);
const SOURCE_TEXT = { sample_reject: '示范课不满意', sample_edit: '示范课里改过 / 通过时说的', steer: '一句话改', reject_ledger: '标「不满意」', manual: '自己加的', intake: '开课时说的' };
const tagOf = (it) => `${(it.stages || []).map((s) => STAGE_TEXT[s] || '全部环节').join('/') || '全部环节'}${it.lessonScope ? ` · 第 ${it.lessonScope.join('、')} 节` : ''}`;

const Rewrite = React.createContext(null);

// The Worker can replace the sample, batch, acceptance or stopped panel while
// the teacher types. The editor belongs to the course, not the displayed panel.
export function PrefsRewriteHost({api,notebookId,children}) {
  const [editing,setEditing]=useState(null), [draft,setDraft]=useState(''), [draftStage,setDraftStage]=useState('');
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [version,setVersion]=useState(0);
  const [notice,setNotice]=useState('');
  const open=(item,limits)=>{
    setEditing({...item,maxText:limits?.maxText || 120});
    setDraft(item.text); setDraftStage(stageOf(item)); setError(''); setNotice('');
  };
  const submit=async adopt=>{
    if (!editing || busy || !draft.trim()) return;
    setBusy(true); setError('');
    try {
      const update=await api.teacherPrefsSaveV2({notebookId,op:'update',id:editing.id,text:draft,stages:stagesArg(draftStage)});
      if (!update?.success) throw Error(update?.error || '改写未保存');
      setVersion(v=>v+1);
      if (adopt) {
        const id=update.data?.result?.item?.id || editing.id;
        const result=await api.teacherPrefsSaveV2({notebookId,op:'status',id,status:'active'});
        if (!result?.success) throw Error('改写已保存，采纳未完成：'+(result?.error || '请重试'));
        setVersion(v=>v+1);
      }
      setNotice(adopt?'已改写并采纳':'已改写'); setEditing(null);
    } catch(e) { setError(e.message); } finally { setBusy(false); }
  };
  return <Rewrite.Provider value={{open,version,notice}}>{children}
      {editing ? (
        <FlowModal title="改写这条偏好" onClose={busy?null:()=>setEditing(null)} testid="prefs-rewrite-modal">
          <label className="flow-field flow-field--block">
            <span>写成一句要求（最多 {editing.maxText} 字）</span>
            <textarea rows={3} maxLength={editing.maxText} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="prefs-rewrite-text" />
          </label>
          <label className="flow-field">
            <span>用在哪个环节</span>
            <select value={draftStage} onChange={(e) => setDraftStage(e.target.value)} data-testid="prefs-rewrite-stage">
              {STAGE_OPTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </label>
          <div className="flow-actions">
            <button type="button" className="wb-btn primary sm" disabled={Boolean(busy) || !String(draft || '').trim()}
              onClick={()=>submit(false)} data-testid="prefs-rewrite-save">保存</button>
            {editing.status === 'proposed' ? (
              <button type="button" className="wb-btn sm" disabled={Boolean(busy) || !String(draft || '').trim()}
                onClick={()=>submit(true)} data-testid="prefs-rewrite-adopt">改写并采纳</button>
            ) : null}
          </div>
          {error && <p role="alert" className="np-err">{error}</p>}
        </FlowModal>
      ) : null}
  </Rewrite.Provider>;
}


export default function PrefsPanel({ api, notebookId, refreshKey = 0, compact = false }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [tip, setTip] = useState('');
  const [busy, setBusy] = useState('');
  const rewrite=React.useContext(Rewrite);
  const [addText, setAddText] = useState('');
  const [addStage, setAddStage] = useState('');

  const load = useCallback(async () => {
    if (!notebookId || typeof api?.teacherPrefsListV2 !== 'function') { setErr('当前版本不支持老师偏好'); setData({ prefs: { items: [] }, limits: null }); return; }
    const r = await api.teacherPrefsListV2({ notebookId }).catch((e) => ({ success: false, error: e.message }));
    if (r?.success) { setData(r.data); setErr(''); } else setErr(r?.error || '读取老师偏好失败');
  }, [api, notebookId]);
  useEffect(() => { load(); }, [load, refreshKey, rewrite?.version]);

  const save = async (key, payload, okText) => {
    setBusy(key); setErr(''); setTip('');
    try {
      const r = await api.teacherPrefsSaveV2({ notebookId, ...payload });
      if (r?.data) setData(r.data);
      if (!r?.success) { setErr(r?.error || '没保存上'); return false; }
      const res = r.data.result || {};
      setTip(res.notice ? res.notice : (res.mergedFrom ? `和已有的一条意思相同，已合并（出现 ${res.item ? res.item.hits : 2} 次）` : okText));
      return true;
    } finally { setBusy(''); }
  };

  if (!data) return <div className="flow-hint">读取老师偏好…</div>;
  const items = (data.prefs && data.prefs.items) || [];
  const proposed = items.filter((it) => it.status === 'proposed');
  const active = items.filter((it) => it.status === 'active');
  const retired = items.filter((it) => it.status === 'retired');
  const lim = data.limits;
  return (
    <div className={`tp-panel${compact ? ' is-compact' : ''}`} data-testid="prefs-panel">
      <div className="tp-head">
        <strong>老师偏好</strong>
        {lim ? <span className={`tp-lim${lim.full ? ' is-full' : ''}`} data-testid="prefs-limits" title="上限按每次生成实际带上的条目算：同一节同一环节最多 10 条、600 字；全课生效另有 60 条总上限">生效 {lim.activeCount}/{lim.maxActiveTotal || lim.maxActive} 条 · 最满一处 {lim.chainCount != null ? lim.chainCount : lim.activeCount}/{lim.maxActive} 条、{lim.blockChars}/{lim.maxBlockChars} 字</span> : null}
      </div>
      <div className="flow-hint">采纳后，之后生成的相应环节会带上这些要求；提议不影响生成。{data.note || ''}</div>

      <div className="tp-sub">提议 <small>（{proposed.length}）</small></div>
      {proposed.length ? (
        <ul className="tp-list" data-testid="prefs-proposed">
          {proposed.map((it) => (
            <li key={it.id} className="tp-item is-proposed" data-testid={`pref-${it.id}`} data-status={it.status}>
              <div className="tp-text">{it.text}</div>
              <div className="tp-meta">{tagOf(it)} · {SOURCE_TEXT[it.source && it.source.kind] || '提议'}{it.hits > 1 ? ` · 提过 ${it.hits} 次` : ''}</div>
              <div className="tp-ops">
                <button type="button" className="np-btn" disabled={Boolean(busy)} onClick={() => save(it.id, { op: 'status', id: it.id, status: 'active' }, '已采纳：之后生成会带上这条')} data-testid={`pref-adopt-${it.id}`}>采纳</button>
                <button type="button" className="tp-btn" disabled={Boolean(busy)} onClick={() => rewrite.open(it,lim)} data-testid={`pref-rewrite-${it.id}`}>改写</button>
                <button type="button" className="tp-btn" disabled={Boolean(busy)} onClick={() => save(it.id, { op: 'delete', id: it.id }, '已丢弃')} data-testid={`pref-discard-${it.id}`}>丢弃</button>
              </div>
            </li>
          ))}
        </ul>
      ) : <div className="flow-hint">没有待你处理的提议</div>}

      <div className="tp-sub">生效 <small>（{active.length}）</small></div>
      {active.length ? (
        <ul className="tp-list" data-testid="prefs-active">
          {active.map((it) => (
            <li key={it.id} className="tp-item is-active" data-testid={`pref-${it.id}`} data-status={it.status}>
              <div className="tp-text">{it.text}</div>
              <div className="tp-meta">{tagOf(it)}{it.hits > 1 ? ` · 提过 ${it.hits} 次` : ''}</div>
              <div className="tp-ops">
                <button type="button" className="tp-btn" disabled={Boolean(busy)} onClick={() => rewrite.open(it,lim)} data-testid={`pref-rewrite-${it.id}`}>改写</button>
                <button type="button" className="tp-btn" disabled={Boolean(busy)} onClick={() => save(it.id, { op: 'status', id: it.id, status: 'retired' }, '已停用：之后生成不再带这条')} data-testid={`pref-retire-${it.id}`}>停用</button>
              </div>
            </li>
          ))}
        </ul>
      ) : <div className="flow-hint">还没有生效的偏好</div>}

      {!compact ? (
        <div className="tp-add">
          <input type="text" maxLength={lim ? lim.maxText : 120} value={addText} placeholder="自己加一条，例如：每页要点不超过三条" onChange={(e) => setAddText(e.target.value)} data-testid="prefs-add-text" aria-label="新偏好" />
          <select value={addStage} onChange={(e) => setAddStage(e.target.value)} data-testid="prefs-add-stage" aria-label="环节">
            {STAGE_OPTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          <button type="button" className="np-btn" disabled={Boolean(busy) || !addText.trim()} onClick={async () => { if (await save('__add', { op: 'add', text: addText, stages: stagesArg(addStage) }, '已加入并生效')) { setAddText(''); setAddStage(''); } }} data-testid="prefs-add">加一条</button>
        </div>
      ) : null}

      {retired.length ? (
        <details className="tp-retired" data-testid="prefs-retired">
          <summary>已停用 {retired.length} 条</summary>
          <ul className="tp-list">
            {retired.map((it) => (
              <li key={it.id} className="tp-item is-retired" data-testid={`pref-${it.id}`} data-status={it.status}>
                <div className="tp-text">{it.text}</div>
                <div className="tp-ops">
                  <button type="button" className="tp-btn" disabled={Boolean(busy)} onClick={() => save(it.id, { op: 'status', id: it.id, status: 'proposed' }, '已放回提议')} data-testid={`pref-restore-${it.id}`}>放回提议</button>
                  <button type="button" className="tp-btn" disabled={Boolean(busy)} onClick={() => save(it.id, { op: 'delete', id: it.id }, '已删除')} data-testid={`pref-delete-${it.id}`}>删除</button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {tip || rewrite?.notice ? <div className="flow-hint tp-tip" data-testid="prefs-tip">{tip || rewrite.notice}</div> : null}
      {err ? <div className="np-err" data-testid="prefs-err">{err}</div> : null}
    </div>
  );
}
