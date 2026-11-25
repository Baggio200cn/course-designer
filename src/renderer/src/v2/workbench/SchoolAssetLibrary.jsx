import React, { useEffect, useRef, useState } from 'react';
import useUnsavedWork from './useUnsavedWork';
import SchoolRuleCandidates from './SchoolRuleCandidates';

const statuses = { pending: '待校内审核', approved: '已准予校内参考', rejected: '已退回', withdrawn: '已撤回' };
async function result(promise) {
  const r = await promise;
  if (!r?.success) throw Error(r?.error || '操作未完成，请重试。');
  return r.data;
}
export default function SchoolAssetLibrary({ api, notebookId, inventory = [], leaveGuard }) {
  const localGuard = useRef(null);
  const guard = leaveGuard || localGuard;
  const [orgs, setOrgs] = useState(null), [org, setOrg] = useState(''), [error, setError] = useState('');
  const [showRules, setShowRules] = useState(false);
  useEffect(() => {
    let live = true;
    result(api.schoolAssetOrganizationsV2({})).then(d => { if (live) { setOrgs(d.items); setOrg(d.items[0]?.id || ''); } }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, notebookId]);
  return <section className="school-assets" aria-label="校本共享库">
    <h3>校本共享库</h3>
    <p>老师选择已确认成果中的文字，交由另一位授权人员审核，供本校老师参考。共享不会开放原课程或其余资料。</p>
    {error && <p role="alert">{error}</p>}
    {!orgs && !error && <p role="status">正在读取学校授权…</p>}
    {orgs?.length === 0 && <p>当前账号尚未获授校本共享权限。请由平台管理员配置学校与成员；课程名称、学校名称和充值账户不会自动授予权限。</p>}
    {!!orgs?.length && <><label>授权学校<select value={org} onChange={e => { if (!guard.current || guard.current()) setOrg(e.target.value); }}>{orgs.map(o => <option key={o.id} value={o.id}>{o.name}（{o.id}）</option>)}</select></label>
      <button type="button" onClick={() => { if (!guard.current || guard.current()) setShowRules(value => !value); }}>
        {showRules ? '返回共享资料' : '查看校本规则候选'}
      </button>
      {showRules
        ? <SchoolRuleCandidates key={`${notebookId}:${org}`} api={api} notebookId={notebookId} organizationId={org} leaveGuard={guard} />
        : <Library key={`${notebookId}:${org}`} api={api} notebookId={notebookId} organizationId={org} inventory={inventory} leaveGuard={guard} />}</>}
  </section>;
}
function Library({ api, notebookId, organizationId, inventory, leaveGuard }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [refresh, setRefresh] = useState(0);
  const [artifactId, setArtifactId] = useState(''), [options, setOptions] = useState(null), [field, setField] = useState('');
  const [title, setTitle] = useState(''), [purpose, setPurpose] = useState(''), [consent, setConsent] = useState(false);
  const [sourceLoading, setSourceLoading] = useState(false), [notes, setNotes] = useState({});
  const [adoptions, setAdoptions] = useState({});
  useUnsavedWork({ leaveGuard, busy, dirty: !!(artifactId || title || purpose || consent
    || Object.values(notes).some(Boolean) || Object.values(adoptions).some(d => d.use || d.note || d.consent)) });
  const live = useRef(true), pending = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    let active = true; setLoading(true); setData(null); setError('');
    result(api.schoolAssetListV2({ organizationId })).then(d => { if (active) setData(d); })
      .catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, organizationId, refresh]);
  useEffect(() => {
    let active = true; setOptions(null); setField(''); setConsent(false); setSourceLoading(false);
    if (artifactId) {
      setSourceLoading(true);
      result(api.schoolAssetSourceOptionsV2({ notebookId, artifactId: Number(artifactId) })).then(d => { if (active) setOptions(d); })
        .catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setSourceLoading(false); });
    }
    return () => { active = false; };
  }, [api, notebookId, artifactId]);
  async function act(action, success) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setMessage('');
    try {
      await action();
      if (live.current) { setMessage(success); setRefresh(x => x + 1); }
    } catch (e) { if (live.current) setError(e.message); }
    finally { pending.current = false; if (live.current) setBusy(false); }
  }
  const selected = field === '' ? null : options?.fields[Number(field)];
  const eligible = inventory.filter(a => a.state === 'confirmed' && a.current && a.bound);
  const review = (a, decision) => act(async () => {
    await result(api.schoolAssetReviewV2({ organizationId, id: a.id, revision: a.revision, contentHash: a.contentHash, decision, note: notes[a.id] || '' }));
    if (live.current) setNotes(n => { const next = { ...n }; delete next[a.id]; return next; });
  }, decision === 'withdrawn' ? '已撤回共享，其他老师不能再从校本库读取。已取得的副本不随之删除。' : '审核决定已记录。');
  return <>
    <div className="school-assets-actions"><button className="wb-btn" type="button" disabled={busy || loading} onClick={() => setRefresh(x => x + 1)}>刷新共享库</button></div>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {loading && <p role="status">正在读取共享记录…</p>}
    <details className="school-assets-submit"><summary>从本课提交文字成果</summary>
      <fieldset disabled={busy || loading || !data}>
        <label>已确认的本课成果<select aria-label="已确认的本课成果" value={artifactId} onChange={e => { setArtifactId(e.target.value); setError(''); }}>
          <option value="">请选择成果</option>{eligible.map(a => <option key={a.artifactId} value={a.artifactId}>{a.lessonNumber ? `第${a.lessonNumber}节 · ` : ''}{a.name} · {a.artifactId}</option>)}
        </select></label>
        {!eligible.length && <p>请先在课程中保存、复核并确认成果，再刷新本课成果清单。</p>}
        {sourceLoading && <p role="status">读取可选择的文字…</p>}
        {options && <><label>只提交这段文字<select aria-label="只提交这段文字" value={field} onChange={e => { setField(e.target.value); setConsent(false); }}><option value="">请选择段落</option>{options.fields.map((f, i) => <option key={i} value={i}>{i + 1}. {f.label} · {f.text.slice(0, 42)}</option>)}</select></label>
          {selected && <div className="school-assets-text" aria-label="待提交原文">{selected.text}</div>}
          <label>成果标题<input maxLength={160} value={title} onChange={e => { setTitle(e.target.value); setConsent(false); }} /></label>
          <label>适用范围与局限<textarea aria-label="适用范围与局限" maxLength={2000} rows={3} value={purpose} onChange={e => { setPurpose(e.target.value); setConsent(false); }} placeholder="说明适用的课程、学生与使用条件，以及不能据此推断的内容。" /></label>
          <label className="school-assets-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />我已核对标题、用途和正文，完成脱敏，并有权提交给本校审核与共享。</label>
          <p>提交的是此刻的文字副本，原课程以后修改不会自动覆盖它。共享记录保留至提交后三个月，到期不再开放。</p>
          <button className="wb-btn" type="button" disabled={!selected || !title.trim() || !purpose.trim() || !consent} onClick={() => act(async () => {
            await result(api.schoolAssetSubmitV2({ organizationId, notebookId, artifactId: Number(artifactId), fingerprint: options.fingerprint, path: selected.path, title, purpose, sharingConfirmed: consent, redactionConfirmed: consent }));
            if (live.current) { setArtifactId(''); setOptions(null); setTitle(''); setPurpose(''); setConsent(false); }
          }, '已提交校内审核。审核通过后，本校获授权老师才能看到。')}>提交校内审核</button>
        </>}
      </fieldset>
    </details>
    {data && <>
      <p>共显示 {data.items.length} 份记录{data.truncated ? '（仅显示最近200份）' : ''}。审核通过表示准予校内参考，使用时仍需核对本课适用性。</p>
      {!data.items.length && <p>目前没有可见的共享成果。</p>}
      <div className="course-review-grid">{data.items.map(a => <article key={a.id} className="course-review-card" aria-label={`共享成果：${a.title}`}>
        <h4>{a.title}<span>{statuses[a.status]}{a.mine ? ' · 我提交的' : ''}</span></h4>
        <p>适用范围与局限：{a.purpose}</p>
        <details><summary>查看共享原文</summary><div className="school-assets-text">{a.content}</div></details>
        <p>保留至 {new Date(a.expiresAt).toLocaleDateString()} · 版本 {a.revision}</p>
        {a.reviewNote && <p>审核／撤回说明：{a.reviewNote}</p>}
        {a.status === 'approved' && <details><summary>引用到本课备课空间</summary>
          <fieldset disabled={busy || loading}>
            <p>保留共享原文、来源版本和本课说明。引用不会确认任何课程产物；原文更新或撤回不会自动覆盖本课副本。</p>
            <label>本课参考用途<select aria-label="本课参考用途" value={adoptions[a.id]?.use || ''} onChange={e => setAdoptions(s => ({ ...s, [a.id]: { ...s[a.id], use: e.target.value, consent: false } }))}>
              <option value="">请选择用途</option><option value="example">教学举例（事实仍需原始素材支持）</option><option value="style">表达样式（只取形式）</option>
            </select></label>
            <label>本课使用说明<textarea aria-label="本课使用说明" rows={3} maxLength={2000} value={adoptions[a.id]?.note || ''} onChange={e => setAdoptions(s => ({ ...s, [a.id]: { ...s[a.id], note: e.target.value, consent: false } }))} /></label>
            <label className="school-assets-consent"><input type="checkbox" checked={!!adoptions[a.id]?.consent} onChange={e => setAdoptions(s => ({ ...s, [a.id]: { ...s[a.id], consent: e.target.checked } }))} />我已核对本课适用性，按上述用途引用。</label>
            <button className="wb-btn" type="button" disabled={!adoptions[a.id]?.consent || !adoptions[a.id]?.use || !adoptions[a.id]?.note?.trim()} onClick={() => act(async () => {
              const d = adoptions[a.id];
              await result(api.schoolAssetAdoptV2({ organizationId, notebookId, id: a.id, revision: a.revision, contentHash: a.contentHash, use: d.use, note: d.note, applicabilityConfirmed: d.consent }));
              if (live.current) setAdoptions(s => { const next = { ...s }; delete next[a.id]; return next; });
              window.dispatchEvent(new CustomEvent('yuke:course-materials-changed', { detail: { notebookId } }));
            }, '引用副本已保存在本课素材池；重复提交不会重复添加。重新进入备课空间可查看，后续生成仍须核对适用性。')}>引用所选版本到本课</button>
          </fieldset>
        </details>}
        {((a.mine && ['pending', 'approved'].includes(a.status)) || (!a.mine && a.status === 'pending' && ['reviewer', 'admin'].includes(data.role))) && <fieldset disabled={busy || loading}>
          <label>{a.mine ? '撤回说明' : '审核说明'}<textarea aria-label={a.mine ? '撤回说明' : '审核说明'} rows={2} maxLength={2000} value={notes[a.id] || ''} onChange={e => setNotes(n => ({ ...n, [a.id]: e.target.value }))} /></label>
          <div className="school-assets-actions">{a.mine ? <button type="button" className="wb-btn" disabled={!notes[a.id]?.trim()} onClick={() => review(a, 'withdrawn')}>撤回共享</button> : <>
            <button type="button" className="wb-btn" disabled={!notes[a.id]?.trim()} onClick={() => review(a, 'approved')}>准予校内参考</button>
            <button type="button" className="wb-btn" disabled={!notes[a.id]?.trim()} onClick={() => review(a, 'rejected')}>退回提交者</button>
          </>}</div>
        </fieldset>}
      </article>)}</div>
    </>}
  </>;
}
