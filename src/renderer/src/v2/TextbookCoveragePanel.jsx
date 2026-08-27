/**
 * TextbookCoveragePanel — 教材支撑度审计面板（2026-08-06 · 老师方案 A）
 *
 * 老师原提案：「相关性不足 → 机器自动上网搜索、自动塞进素材池」。
 * 讨论后拍板 A：**机器可以找，但不能自己决定用**。四条理由（详见 material.handlers 注释）：
 *   ① 会作废"内容可溯源到老师认可素材"这个唯一质量抓手；
 *   ② 讲稿是老师课堂上要说出口的话，内容出错是教学事故；
 *   ③ 版权；
 *   ④ 相关性 0% 时最有价值的信息恰恰是"你可能传错文件了"。
 *
 * 所以本面板的动线是：审计 → 看缺口 → 点开搜索（系统浏览器）→ 老师自己挑 →
 *   把链接贴回来 → 抓正文入库并标记「网络素材·已确认」。
 */
import React, { useState } from 'react';

const LEVEL_STYLE = {
  good:    { bg: '#ECFDF5', border: '#10B981', color: '#047857', icon: '✅' },
  partial: { bg: '#FFFBEB', border: '#F59E0B', color: '#B45309', icon: '⚠' },
  weak:    { bg: '#FEF2F2', border: '#DC2626', color: '#B91C1C', icon: '❌' },
  none:    { bg: '#FEF2F2', border: '#DC2626', color: '#B91C1C', icon: '❌' },
};
const PHASE_ICON = { ok: '✅', thin: '⚠', none: '❌' };

export default function TextbookCoveragePanel({ api, notebookId, lessonNumber, onMaterialsChanged }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [adopting, setAdopting] = useState(false);
  // F65（2026-08-27 老师「根本没法采纳入库」）：实测抓取是成功的，但成功后**零提示**
  //   （只清空输入框），失败提示又渲染在面板顶部、输入框在底部——滚出视野＝"没反应"。
  //   与 F55 同族（确认类按钮必须有就地反馈）。这里给采纳按钮配就地状态条。
  const [adoptTip, setAdoptTip] = useState('');
  // L2（2026-08-07）：每个缺口独立的候选清单 + 检索中状态
  const [cands, setCands] = useState({});      // { [gapIndex]: {list, usage, cached} }
  const [searching, setSearching] = useState(-1);

  const run = async () => {
    if (!notebookId || typeof api?.auditTextbookCoverageV2 !== 'function') return;
    setBusy(true); setErr('');
    try {
      const r = await api.auditTextbookCoverageV2({ notebookId, lessonNumber });
      if (!r?.success) { setErr(r?.error || '审计失败'); setData(null); return; }
      setData(r.data);
    } finally { setBusy(false); }
  };

  // L2：让机器去找候选。**只列清单，不入库**——采纳与否由老师点。
  const findFor = async (gapIndex, query) => {
    if (typeof api?.searchGapCandidatesV2 !== 'function') return;
    setSearching(gapIndex); setErr('');
    try {
      const r = await api.searchGapCandidatesV2({ query });
      if (!r?.success) { setErr(r?.error || '检索失败'); return; }
      setCands((prev) => ({ ...prev, [gapIndex]: r.data }));
    } finally { setSearching(-1); }
  };

  /** F65：采纳入库唯一实现——候选行「采纳」与底部「采纳入库」共用，成功/失败都就地反馈 */
  const doAdopt = async (url, opts = {}) => {
    if (!url) return;
    setAdopting(true);
    setAdoptTip('⏳ 正在抓取正文并入库（网页慢时约 30-60 秒，请勿离开本页）…');
    try {
      const r = await api.adoptWebMaterialV2({ notebookId, url });
      if (!r?.success) {
        const msg = r?.error || '抓取失败';
        setErr(msg);
        setAdoptTip(`❌ ${msg}`);
        return;
      }
      const d = r.data || {};
      if (opts.clearDraft) setUrlDraft('');
      setErr('');
      setAdoptTip(`✅ 已入库${d.title ? `《${String(d.title).slice(0, 30)}》` : ''}${d.chars ? ` ${d.chars} 字` : ''} —— 正在重算支撑度…`);
      if (typeof onMaterialsChanged === 'function') onMaterialsChanged();
      await run();   // 入库后立刻重算支撑度，老师能看到分数变化
      setAdoptTip(`✅ 已入库${d.title ? `《${String(d.title).slice(0, 30)}》` : ''}${d.chars ? ` ${d.chars} 字` : ''}，支撑度已重算（见上方分数）`);
    } catch (e) {
      setErr(e.message || '抓取异常');
      setAdoptTip(`❌ 抓取异常：${e.message || '未知'}`);
    } finally { setAdopting(false); }
  };
  const adoptUrl = (url) => doAdopt(url);
  const adopt = () => doAdopt(urlDraft.trim(), { clearDraft: true });

  const rep = data?.report;
  const st = rep ? (LEVEL_STYLE[rep.level] || LEVEL_STYLE.partial) : null;

  return (
    /* 2026-08-07：老师截图里本面板被挤成一条竖排文字（一行一个字）——
       典型的 flex 子项被压到 min-content 宽度。讲稿阶段的外层是横向 flex，
       嵌套层级又多，与其逐层排查容器，不如让面板自己不可被压扁：
       width 100% + minWidth 兜底 + flexShrink 0。这样放进任何容器都不会再出这个问题。 */
    <div className="v2-panel" style={{
      marginTop: 12, border: '1px solid #CBD5E1',
      width: '100%', minWidth: 320, flexShrink: 0, boxSizing: 'border-box',
    }}>
      <div className="v2-panel-head">
        <h3>📚 教材支撑度审计</h3>
        <span className="v2-hint">生成讲稿前先看这里：素材够不够写、缺在哪</span>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <button className="v2-btn v2-btn-primary v2-btn-xs" onClick={run} disabled={busy || !notebookId}>
          {busy ? '⏳ 审计中…' : '🔍 检查本节素材支撑度'}
        </button>
        {rep ? <span style={{ fontSize: 12, color: '#64748B' }}>零 AI 调用 · 逐条可核查</span> : null}
      </div>

      {err ? (
        <div style={{ padding: '8px 10px', background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: 6, fontSize: 13, color: '#991B1B', marginBottom: 8 }}>
          {err}
        </div>
      ) : null}

      {rep ? (
        <>
          <div style={{ padding: '10px 12px', background: st.bg, border: `1px solid ${st.border}`, borderRadius: 8, marginBottom: 10 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: st.color }}>
              {st.icon} 支撑度 {rep.score}%
            </div>
            <div style={{ fontSize: 13, color: '#334155', marginTop: 4, lineHeight: 1.7 }}>{rep.summary}</div>
          </div>

          {rep.keyPointCoverage?.length ? (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>重难点逐条溯源</div>
              {rep.keyPointCoverage.map((k, i) => (
                <div key={i} style={{ fontSize: 13, padding: '3px 0', color: k.supported ? '#334155' : '#B91C1C' }}>
                  {k.supported ? '✅' : '❌'} {k.kind}「{k.item}」
                  {k.sources?.length ? <span style={{ color: '#64748B' }}> ← {k.sources.join('、')}</span> : null}
                </div>
              ))}
            </div>
          ) : null}

          {rep.phaseCoverage?.length ? (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>各环节支撑量</div>
              {rep.phaseCoverage.map((p, i) => (
                <div key={i} style={{ fontSize: 13, padding: '3px 0' }}>
                  {PHASE_ICON[p.status]} {p.phase} —— 需 {p.targetChars} 字 / 原文 {p.supportedChars} 字（{p.passages} 段）
                </div>
              ))}
            </div>
          ) : null}

          {rep.gaps?.length ? (
            <div style={{ padding: '10px 12px', background: '#FFF7ED', border: '1px solid #FDBA74', borderRadius: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#9A3412', marginBottom: 6 }}>
                缺口 {rep.gaps.length} 处 —— 这几处 AI 会自由发挥，建议补料
              </div>
              {rep.gaps.slice(0, 6).map((g, i) => (
                <div key={i} style={{ marginBottom: 8, paddingBottom: 8, borderBottom: '1px dashed #FDBA74' }}>
                  <div style={{ fontSize: 13, color: '#7C2D12' }}>· {g.where} —— {g.why}</div>
                  <div style={{ fontSize: 12, color: '#9A3412', marginTop: 2 }}>{g.sourceHint}</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4, alignItems: 'center' }}>
                    <button className="v2-btn v2-btn-xs v2-btn-primary"
                      disabled={searching === i}
                      onClick={() => findFor(i, g.queries?.[0])}
                      title="联网检索候选来源。只列清单，采纳与否你决定">
                      {searching === i ? '⏳ 检索中…' : '🔎 帮我找候选'}
                    </button>
                    <span style={{ fontSize: 12, color: '#64748B' }}>「{g.queries?.[0]}」</span>
                    <span style={{ fontSize: 12, color: '#94A3B8' }}>或自己搜：</span>
                    {(g.searchUrls || []).map((s, j) => (
                      <button key={j} className="v2-btn v2-btn-xs"
                        onClick={() => api.openSearchForGapV2?.({ url: s.url })}>
                        {s.engine} ↗
                      </button>
                    ))}
                  </div>

                  {/* 候选清单：机器找、老师挑。付费墙/商品页会被标出并说明理由 */}
                  {cands[i] ? (
                    <div style={{ marginTop: 6, background: '#fff', border: '1px solid #E2E8F0', borderRadius: 6, padding: '6px 8px' }}>
                      <div style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>
                        找到 {cands[i].candidates?.length || 0} 个候选
                        {cands[i].cached ? '（缓存）' : ''}
                        {cands[i].usage ? ` · 本次 ${cands[i].usage.total_tokens} tokens` : ''}
                        —— 采纳哪个由你决定
                      </div>
                      {(cands[i].candidates || []).map((c, k) => (
                        <div key={k} style={{
                          display: 'flex', gap: 8, alignItems: 'flex-start', padding: '5px 0',
                          borderTop: k ? '1px dashed #E2E8F0' : 'none',
                          opacity: c.recommended ? 1 : 0.65,
                        }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, color: '#0F172A' }}>
                              {c.recommended ? '' : '⚠ '}{c.title || '(无标题)'}
                            </div>
                            <div style={{ fontSize: 11, color: '#64748B' }}>
                              {c.siteName}{c.publishTime ? ` · ${String(c.publishTime).slice(0, 10)}` : ''}
                              {c.tags?.length ? ` · ${c.tags.join('/')}` : ''}
                            </div>
                            {c.warn ? <div style={{ fontSize: 11, color: '#B45309' }}>{c.warn}</div> : null}
                            {c.summary ? <div style={{ fontSize: 11, color: '#475569' }}>{c.summary}</div> : null}
                          </div>
                          <div style={{ display: 'flex', gap: 4, flex: 'none' }}>
                            <button className="v2-btn v2-btn-xs"
                              onClick={() => api.openSearchForGapV2?.({ url: c.url })}>打开看</button>
                            <button className="v2-btn v2-btn-xs v2-btn-primary"
                              disabled={adopting} onClick={() => adoptUrl(c.url)}>采纳</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 12, color: '#7C2D12', marginBottom: 4 }}>
                  挑好之后把链接贴这里，系统抓正文入库（标记为「网络素材·已确认」，讲稿出处会与教材区分）：
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="text" value={urlDraft} placeholder="https://…"
                    onChange={(e) => setUrlDraft(e.target.value)}
                    style={{ flex: 1, padding: '5px 8px', fontSize: 13, border: '1px solid #cfd8e3', borderRadius: 6 }} />
                  <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={adopt} disabled={adopting || !urlDraft.trim()}>
                    {adopting ? '⏳ 抓取中…' : '采纳入库'}
                  </button>
                </div>
                {/* F65：就地反馈——成功/失败都贴着按钮显示，不再只在面板顶部（滚出视野＝"没反应"） */}
                {adoptTip ? (
                  <div style={{
                    marginTop: 6, padding: '6px 10px', borderRadius: 6, fontSize: 12.5, fontWeight: 600, lineHeight: 1.7,
                    background: adoptTip.startsWith('✅') ? '#DCFCE7' : adoptTip.startsWith('❌') ? '#FEE2E2' : '#DBEAFE',
                    border: '1px solid ' + (adoptTip.startsWith('✅') ? '#86EFAC' : adoptTip.startsWith('❌') ? '#FCA5A5' : '#93C5FD'),
                    color: adoptTip.startsWith('✅') ? '#166534' : adoptTip.startsWith('❌') ? '#991B1B' : '#1E40AF',
                  }}>{adoptTip}</div>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
