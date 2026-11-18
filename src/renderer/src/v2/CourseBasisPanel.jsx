import React, { useEffect, useRef, useState } from 'react';

const changeNames = { added: '新增', changed: '已修改', removed: '已移出素材池' };
export default function CourseBasisPanel({ notebookId, api, refreshKey, onOpenAffected }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [detail, setDetail] = useState(null);
  const [impact, setImpact] = useState(null);
  const alive = useRef(true);
  const request = useRef(0);
  const compareRequest = useRef(0);
  const impactRequest = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; ++request.current; ++compareRequest.current; ++impactRequest.current; }; }, []);
  const refresh = async (revision) => {
    const ticket = ++request.current;
    ++compareRequest.current;
    ++impactRequest.current;
    setBusy(true); setError(''); setDetail(null); setImpact(null);
    try {
      if (!api?.courseBasisStatusV2) throw new Error('当前服务尚不支持资料版本，请更新服务后再使用。');
      const r = await api.courseBasisStatusV2({ notebookId, ...(Number.isSafeInteger(revision) ? { revision } : {}) });
      if (!r?.success) throw new Error(r?.error || '读取失败');
      if (alive.current && ticket === request.current) setData(r.data);
    } catch (e) { if (alive.current && ticket === request.current) setError(e.message); }
    finally { if (alive.current && ticket === request.current) setBusy(false); }
  };
  useEffect(() => { setData(null); setMessage(''); refresh(); }, [notebookId, refreshKey]);
  const acknowledge = async (item) => {
    const ticket = request.current;
    setBusy(true); setError('');
    try {
      const response = await api.courseRetentionAcknowledgeV2({
        notebookId, materialId: item.materialId, expiresOn: item.expiresOn, reminderDays: item.reminderDays,
      });
      if (!response?.success) throw new Error(response?.error || '保存提醒回执失败');
      if (alive.current && ticket === request.current) await refresh();
    } catch (e) {
      if (alive.current && ticket === request.current) { setError(e.message); setBusy(false); }
    }
  };
  const record = async () => {
    if (!data || busy) return;
    const ticket = ++request.current;
    ++compareRequest.current;
    ++impactRequest.current;
    setBusy(true); setMessage(''); setError('');
    try {
      const r = await api.courseBasisRecordV2({ notebookId, fingerprint: data.fingerprint, revision: data.revision });
      if (!r?.success) throw new Error(r?.error || '留档失败');
      if (!alive.current || ticket !== request.current) return;
      setMessage(`第 ${r.data.revision} 版已留档。留档仅记录资料，不代表内容已经审核通过。`);
      await refresh();
    } catch (e) { if (alive.current && ticket === request.current) { setError(e.message); setBusy(false); } }
  };
  const compare = async (key, name, revision = data.comparedRevision) => {
    const ticket = ++compareRequest.current;
    setDetail({ name, loading: true });
    try {
      const r = await api.courseBasisCompareV2({ notebookId, key, revision });
      if (!r?.success) throw new Error(r?.error || '读取对照失败');
      if (alive.current && ticket === compareRequest.current) {
        setDetail({ name, revision, ...r.data, stale: r.data.fingerprint !== data.fingerprint });
      }
    } catch (e) { if (alive.current && ticket === compareRequest.current) setDetail({ name, error: e.message }); }
  };
  const checkImpact = async () => {
    const ticket = ++impactRequest.current;
    setImpact({ loading: true });
    try {
      const [r, overview] = await Promise.all([
        api.courseBasisImpactV2({ notebookId }),
        api.courseReviewOverviewV2 ? api.courseReviewOverviewV2({ notebookId }) : Promise.resolve(null),
      ]);
      if (!r?.success) throw new Error(r?.error || '读取依据关联失败');
      if (alive.current && ticket === impactRequest.current) setImpact({ ...r.data,
        courseware: overview?.success ? overview.data.lessons.flatMap(lesson => lesson.items.filter(item => item.stage === 'ppt' && item.artifactId)) : [],
        coursewareError: overview && !overview.success ? '课件关联暂未读到，请重试检查。' : '',
      });
    } catch (e) { if (alive.current && ticket === impactRequest.current) setImpact({ error: e.message }); }
  };
  return <section className="v2-panel yk-basis-panel" aria-label="资料与规则版本">
    <div className="v2-panel-head"><h3>资料与规则版本</h3>
      <button className="v2-btn v2-btn-xs" onClick={refresh} disabled={busy}>刷新版本状态</button>
    </div>
    <p>记录当前已保存的素材、课程信息和所用规则，方便以后对照变化。上传与留档不等于事实核验，课程成果仍按原有流程审阅。</p>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {data && <>
      {data.retentionReminders?.length > 0 && <details open>
        <summary>资料与教学文件保留提醒（{data.retentionReminders.length} 项）</summary>
        <ul>{data.retentionReminders.map((item, index) => <li key={index}>
          {item.name} · {item.expiresOn} 到期
          {item.daysRemaining > 0 ? ` · 剩余 ${item.daysRemaining} 天` : ' · 已到期，待处理'}
          {item.lastSentAt && <span> · 最近一次发送文件 <time dateTime={item.lastSentAt}>
            {new Date(item.lastSentAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}
          </time></span>}
          {item.acknowledged ? ' · 已确认收到' : item.materialId && item.reminderDays && api?.courseRetentionAcknowledgeV2
            ? <button className="v2-btn v2-btn-xs" disabled={busy} onClick={() => acknowledge(item)}>确认收到提醒</button> : null}
        </li>)}</ul>
      </details>}
      <div className="yk-basis-summary">
        <span>{data.current.materials.length} 份资料</span>
        <span>{data.current.rules ? `本校课程建设规则：${data.current.rules.name || data.current.ruleRef?.id || '已绑定规则'} · v${data.current.ruleRef?.version || data.current.rules.version}` : '尚未显式绑定本校课程建设规则'}</span>
        <strong>{!data.revision ? '尚未建立资料版本' : data.changed ? `相对第 ${data.revision} 版有变化` : `与第 ${data.revision} 版一致`}</strong>
      </div>
      {data.history.length > 0 && <label>对照版本：<select aria-label="对照资料版本" value={data.comparedRevision} disabled={busy} onChange={e => refresh(Number(e.target.value))}>
        {data.history.map(item => <option key={item.revision} value={item.revision}>第 {item.revision} 版 · {new Date(item.created_at).toLocaleString('zh-CN')}</option>)}
      </select></label>}
      <details open={!!(data.changes.sources.length || data.changes.metadataChanged || data.changes.rulesChanged)}>
        <summary>查看变化（资料 {data.changes.sources.length} 项{data.changes.metadataChanged ? '、课程信息有变化' : ''}{data.changes.rulesChanged ? '、规则有变化' : ''}）</summary>
        <ul>{data.changes.sources.map(item => <li key={item.key}>
          <span>{changeNames[item.change]}：{item.name}</span>
          <button className="v2-btn v2-btn-xs" onClick={() => compare(item.key, item.name)} disabled={busy}>查看原文对照</button>
        </li>)}</ul>
        {data.changes.metadataChanged && <BasisFields title="课程信息变化" before={data.baseline?.metadata} after={data.current.metadata} />}
        {data.changes.rulesChanged && <BasisFields title="所用规则变化" before={{ ruleRef: data.baseline?.ruleRef, ...data.baseline?.rules }} after={{ ruleRef: data.current.ruleRef, ...data.current.rules }} />}
      </details>
      {data.baseline && <details><summary>第 {data.comparedRevision} 版资料清单（{data.baseline.materials.length} 份）</summary>
        <ul>{data.baseline.materials.map(item => <li key={item.key}>{item.name}
          <button className="v2-btn v2-btn-xs" disabled={busy} onClick={() => compare(item.key, item.name)}>查看历史原文</button>
        </li>)}</ul>
      </details>}
      {detail && <div className="yk-basis-compare">
        <h4>{detail.name}</h4>
        {detail.loading ? <p role="status">正在读取原文对照…</p> : detail.error ? <p role="alert">{detail.error}</p> : <>
          {detail.stale && <p role="alert">资料刚有更新，请刷新版本状态后再留档。</p>}
          <div className="yk-basis-columns">{[['before', `第 ${detail.revision} 版原文`], ['after', '当前已保存原文']].map(([field, title]) => <div key={field}>
            <h5>{title}</h5><p>{detail[field] ? `${detail[field].kind || '未分类'} · ${(detail[field].tags || []).join('、') || '未标注用途'}` : '此版本没有这份资料'}</p>
            <pre>{detail[field]?.text || (detail[field] ? '暂无已解析文本' : '')}</pre>
          </div>)}</div>
        </>}
      </div>}
      <div className="yk-basis-actions">
        <button className="v2-btn v2-btn-primary" onClick={record} disabled={busy || !!error || !data.changed}>{busy ? '处理中…' : '记录当前已保存版本'}</button>
        <span>只记录已保存内容；不会重新生成或确认课件、讲稿。</span>
      </div>
      <details><summary>留档记录（最近 20 版）</summary>
        {data.history.length ? <ol>{data.history.map(item => <li key={item.revision}>第 {item.revision} 版 · {new Date(item.created_at).toLocaleString('zh-CN')}</li>)}</ol> : <p>旧课程不会自动补造历史版本。首次留档从现在开始。</p>}
      </details>
      <div className="yk-basis-actions">
        <button className="v2-btn" onClick={checkImpact} disabled={busy || impact?.loading}>检查课件和讲稿是否需要复核</button>
        <span>对照已有来源记录，不改动成果或确认状态。</span>
      </div>
      {impact && <div aria-label="讲稿依据变化">
        {impact.loading ? <p role="status">正在对照生成时的依据…</p> : impact.error ? <p role="alert">{impact.error}</p> : <>
          <p>{impact.note}</p>
          <h4>课件：哪些页需要回看</h4>
          {impact.coursewareError && <p role="alert">{impact.coursewareError}</p>}
          {!impact.courseware?.length && !impact.coursewareError && <p>尚无可对照的课件来源记录。</p>}
          {(impact.courseware || []).map(item => <details key={item.artifactId} open={item.basisState !== 'unchanged'}>
            <summary>第 {item.lessonNumber} 节课件 · {item.basisState === 'changed' ? '已记录依据有变化' : item.basisState === 'unchanged' ? '已记录依据未见变化' : '来源关系尚不完整'}</summary>
            {(item.sourceUnits || []).filter(unit => unit.state !== 'unchanged').map((unit, index) => <div key={index}>
              <strong>{unit.label} · {unit.state === 'changed' ? '需要复核' : '缺少完整来源，暂不能判断影响'}</strong>
              <ul>{unit.reasons.map((reason, n) => <li key={n}>{reason.kind === 'material' ? `${reason.name} · 第 ${reason.paragraph} 段已变化` : reason.kind === 'rule' ? '采用的校本规则已变化' : '采用的上游成果已变化'}</li>)}</ul>
            </div>)}
            {onOpenAffected && <button className="v2-btn" onClick={() => onOpenAffected({ product: 'ppt', lessonNumber: item.lessonNumber })}>打开第 {item.lessonNumber} 节课件核对</button>}
          </details>)}
          <h4>讲稿：生成依据是否变化</h4>
          {!impact.items.length && <p>本课程尚无可对照的讲稿。</p>}
          {impact.items.map(item => <details key={item.artifactId} open={item.state !== 'unchanged'}>
            <summary>{item.title} · {{ unknown: '依据关联待补', changed: '依据已变化，需复核', unchanged: '已记录依据未见变化' }[item.state]}</summary>
            <ul>{item.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
            {onOpenAffected && <button className="v2-btn" onClick={() => onOpenAffected({ product: 'lecture', lessonNumber: item.lessonNumber })}>打开第 {item.lessonNumber} 节讲稿核对</button>}
            {item.state !== 'unknown' && <p>生成时记录 {item.pageCount} 页、{item.evidenceCount} 段候选原文。检索到原文不等于生成内容使用正确。</p>}
            <p>讲稿规则记录：{{ unknown: '旧成果未记录，无法追溯', unavailable: '当前上游待确认，暂不能比较', changed: '规则版本或内容已变化', unchanged: '已记录规则未见变化' }[item.rulesState]}</p>
            {item.rules && <details><summary>查看生成时所用讲稿规则</summary>
              <p>{item.rules.pack?.name || item.rules.pack?.id} · v{item.rules.pack?.version ?? '未记录版本号'} · {item.rules.origin === 'course-snapshot' ? '课程采用快照' : '内置兼容规则'}</p>
              <h5>实际采用的补充规则</h5><pre>{item.rules.normText || '本次未注入补充规则'}</pre>
              <h5>实际采用的教师偏好</h5><pre>{item.rules.preferenceText || '本次未注入教师偏好'}</pre>
              <p>此记录覆盖讲稿上下文规则，不是全部生成提示词，也不代表生成质量通过。</p>
            </details>}
          </details>)}
        </>}
      </div>}
    </>}
    {!data && busy && <p role="status">正在读取已保存资料…</p>}
  </section>;
}

const fieldNames = { name: '名称', courseCode: '课程编号', totalHours: '总学时', hoursPerSession: '每次课学时', minutesPerHour: '每学时分钟数', theoryHours: '理论学时', practiceHours: '实践学时', school: '学校', schoolFullName: '学校全称', department: '院系', semester: '学期', className: '班级', teacher: '教师', textbook: '教材', learnerProfile: '学情', jobTargets: '岗位目标', industryScenarios: '行业场景', id: '规则编号', version: '规则版本', description: '说明', teachingMode: '教学模式', units: '计量单位', extraRules: '补充规则', rules: '规则', constraints: '约束', intake: '资料要求', ppt: '课件规则', lecture: '讲稿规则', schedule: '进度表规则', design: '教学设计规则', quiz: '测验规则', homework: '作业规则', video: '微课规则', report: '报告规则', courseProfileMap: '课程信息映射', infographic: '信息图规则' };
function BasisFields({ title, before, after }) {
  const display = value => value === undefined ? '未填写' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].filter(k => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]));
  return <div><h4>{title}</h4>{keys.map(key => <div key={key}><strong>{fieldNames[key] || key}</strong>
    <div className="yk-basis-columns"><div><h5>历史记录</h5><pre>{display(before?.[key])}</pre></div><div><h5>当前已保存</h5><pre>{display(after?.[key])}</pre></div></div>
  </div>)}</div>;
}
