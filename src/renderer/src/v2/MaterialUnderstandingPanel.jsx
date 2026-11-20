import React, { useEffect, useRef, useState } from 'react';
import AssistantStatusAvatar from './AssistantStatusAvatar';

const roleNames = {
  'primary-source': '原始教学依据', 'teaching-output': '已有教学成果',
  'style-reference': '样式参考', unresolved: '用途待确认',
  'external-background': '行业背景参考（统计尚未核验）',
};
const outputNames = { courseware: '课件', lecture: '讲稿', source: '原始资料', unknown: '待确认' };
const purposeNames = { content: '讲内容', example: '举例子', boundary: '定边界', style: '学样式', outcome: '报成效' };
const locationLabel = value => {
  const location = String(value || '');
  const slide = location.match(/^slide:(\d+)(?:\/paragraph:(\d+))?(?:\/part:(\d+))?$/);
  if (slide) return `第 ${slide[1]} 页${slide[2] ? `第 ${slide[2]} 段` : ''}${slide[3] ? `（第 ${slide[3]} 部分）` : ''}`;
  const paragraph = location.match(/^(?:paragraph|p):(\d+)(?:\/part:(\d+))?$/);
  if (paragraph) return `第 ${paragraph[1]} 段${paragraph[2] ? `（第 ${paragraph[2]} 部分）` : ''}`;
  return /^第/.test(location) ? location : '原文摘录';
};

function Evidence({ citations = [], materialName, onOpenMaterial }) {
  if (!citations.length) return <p className="v2-hint">暂未找到能支持这项判断的原文，需要补充依据。</p>;
  return <details className="yk-material-evidence">
    <summary>查看判断依据（{citations.length} 处原文）</summary>
    {citations.map((citation, index) => <figure key={`${citation.materialId}-${index}`} style={{ margin: '12px 0' }}>
      <figcaption style={{ color: '#475569', fontSize: 13 }}>{materialName(citation.materialId)} · {locationLabel(citation.locator)}</figcaption>
      {citation.origin === 'ocr-model' && <p style={{ color: '#92400E', margin: '4px 0' }}>图中文字由 AI 识别，尚待人工核对。</p>}
      <blockquote style={{ margin: '6px 0', padding: '10px 14px', borderLeft: '3px solid #B96743', background: '#F8F6F0', whiteSpace: 'pre-wrap' }}>{citation.excerpt}</blockquote>
      <button className="v2-btn v2-btn-xs" onClick={() => onOpenMaterial(citation)}>打开原文位置</button>
    </figure>)}
  </details>;
}

/** Teacher decisions only; the service owns indexing, pairing, validation and adoption. */
export default function MaterialUnderstandingPanel({
  notebookId, api, materials, materialFingerprint, preparationStep, disabled,
  onReview, onAdopted, onViewImpact, onOpenMaterial, savedUnderstanding,
}) {
  const [request, setRequest] = useState('先帮我看懂这些资料：哪些是原始依据，哪些是已有课件和讲稿？请把同一节课的资料配在一起，只把需要我决定的事情列出来。');
  const [draft, setDraft] = useState(null);
  const [decisions, setDecisions] = useState({});
  const [working, setWorking] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [adopted, setAdopted] = useState(false);
  const requestVersion = useRef(0);
  const currentFingerprint = useRef(materialFingerprint);
  currentFingerprint.current = materialFingerprint;
  const materialName = id => materials.find(material => String(material.id) === String(id))?.fileName || '课程资料';

  useEffect(() => {
    ++requestVersion.current;
    setDraft(null); setDecisions({}); setWorking(''); setError(''); setMessage(''); setAdopted(false);
    return () => { ++requestVersion.current; };
  }, [notebookId]);

  useEffect(() => {
    if (savedUnderstanding?.latestDraft) {
      setDraft(savedUnderstanding.latestDraft); setDecisions({}); setAdopted(false);
      setMessage('已找回上次尚未采用的资料安排，你可以继续核对。');
    } else if (savedUnderstanding?.lastReview?.arrangement) {
      setDraft(savedUnderstanding.lastReview.arrangement);
      setDecisions(savedUnderstanding.lastReview.decisions || {}); setAdopted(true);
      setMessage('以下是你已保存的资料安排与决定，可展开原文依据回看。');
    } else if (savedUnderstanding?.staleDraft) {
      setMessage('上次的资料安排已过期。请让助手根据最新资料重新理解。');
    }
  }, [savedUnderstanding]);

  useEffect(() => {
    if (draft && !adopted && draft.expectedFingerprint !== materialFingerprint) {
      ++requestVersion.current;
      setDraft(null); setDecisions({}); setWorking('');
      setError('资料刚有变化，请让助手重新理解，避免采用旧安排。');
    }
  }, [materialFingerprint, draft, adopted]);

  const understand = async (continueVisual = false) => {
    if (working || disabled || !materialFingerprint || !materials.length || !request.trim()) return;
    const ticket = ++requestVersion.current;
    const fingerprint = materialFingerprint;
    const continueVisualDraftId = continueVisual === true && !adopted ? draft?.draftId : null;
    setWorking('understand'); setDraft(null); setDecisions({}); setError(''); setAdopted(false);
    setMessage('助手正在阅读资料、核对原文，并把同一课次的课件和讲稿配在一起。');
    try {
      const response = await api.draftMaterialUnderstandingV2({ notebookId,
        materialIds: materials.map(material => material.id), request, expectedFingerprint: fingerprint,
        ...(continueVisualDraftId ? { continueVisualDraftId } : {}) });
      if (ticket !== requestVersion.current) return;
      if (currentFingerprint.current !== fingerprint) throw new Error('资料刚有变化，请让助手重新理解，避免采用旧安排。');
      if (!response?.success) throw new Error(response?.error || '这次没有完成资料理解，请重试。');
      const result = response.data;
      if (!result || result.expectedFingerprint !== fingerprint || !Number.isSafeInteger(result.draftId)
        || !Array.isArray(result.suggestions) || !Array.isArray(result.pairs) || !Array.isArray(result.conflicts)) {
        throw new Error('资料理解结果不完整，本轮尚未采用，请重新理解。');
      }
      setDraft(result);
      setMessage(result.conflicts.length ? `助手已完成整理，留下 ${result.conflicts.length} 个需要你决定的事项。` : '助手已完成整理。请核对资料安排，再决定是否采用。');
    } catch (failure) { if (ticket === requestVersion.current) { setMessage(''); setError(failure.message); } }
    finally { if (ticket === requestVersion.current) setWorking(''); }
  };

  const adopt = async () => {
    if (!draft || disabled || working) return;
    if (incompleteReading) { setError('仍有文字尚未完整读取，请重新理解或调整本次资料范围后再采用。'); return; }
    const ticket = ++requestVersion.current;
    setWorking('adopt'); setError('');
    try {
      const response = await api.adoptMaterialUnderstandingV2({ notebookId, draftId: draft.draftId,
        expectedFingerprint: draft.expectedFingerprint, scheduleFingerprint: draft.scheduleFingerprint, decisions });
      if (ticket !== requestVersion.current) return;
      if (!response?.success) throw new Error(response?.error || '这次安排尚未保存，请重试。');
      setAdopted(true);
      await onAdopted(response.data);
      if (ticket === requestVersion.current) setMessage('资料安排和你的决定已保存，原文保留。已有课件、讲稿不会被自动改写。');
    } catch (failure) { if (ticket === requestVersion.current) { setAdopted(false); setError(failure.message); } }
    finally { if (ticket === requestVersion.current) setWorking(''); }
  };

  const undecided = draft?.conflicts.filter(conflict => conflict.required && !decisions[conflict.id]).length || 0;
  const reading = draft?.coverage;
  const hasReadingCount = Number.isFinite(reading?.coveredCharacters) && Number.isFinite(reading?.totalCharacters);
  const incompleteReading = Boolean(draft) && (!hasReadingCount || reading.coveredCharacters !== reading.totalCharacters
    || draft.suggestions.some(suggestion => suggestion.coverage?.nativeTextTruncated || suggestion.coverage?.sampled));
  const unreadImages = reading?.unrecognizedImageText || draft?.suggestions.reduce((sum, suggestion) => sum + (suggestion.coverage?.unrecognizedImageText || 0), 0) || 0;
  const ocrParagraphs = draft?.suggestions.reduce((sum, suggestion) => sum + (suggestion.coverage?.ocrParagraphs || 0), 0) || 0;
  const reviewing = preparationStep === 'adopt';
  return <section className="v2-panel" aria-label="备课资料理解助手">
    <div className="v2-panel-head"><h3>🧺 备课助手 · {reviewing ? '确认本次安排' : '先一起看懂资料'}</h3>
      <AssistantStatusAvatar stage="material" status={working === 'understand' ? '正在阅读与核对资料…' : working === 'adopt' ? '正在保存教师选择…' : adopted ? '已保存资料安排' : draft ? '已形成待你核对的资料安排' : ''} />
    </div>
    {!reviewing && <>
      <p>你说明教学打算，助手负责阅读、归类和配对。只有缺少依据、内容冲突或用途不清的地方需要你决定。</p>
      <label htmlFor="material-understanding-request">告诉助手这些资料准备怎么用</label>
      <textarea id="material-understanding-request" value={request} maxLength={4000} disabled={Boolean(working)} onChange={event => setRequest(event.target.value)} style={{ width: '100%', minHeight: 90 }} />
      <button className="v2-btn v2-btn-primary" onClick={understand} disabled={disabled || Boolean(working) || !materials.length || !materialFingerprint || !request.trim()}>{working === 'understand' ? '助手正在理解资料…' : draft ? '按新要求重新理解' : '请助手理解并整理资料'}</button>
      <p className="v2-hint">本次阅读 {materials.length} 份已保存资料。读取和整理不会修改原文，也不会自动采用。</p>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" style={{ color: '#9A3412' }}>{error}</p>}
    {draft && <>
      <details open={!reviewing} style={{ marginTop: 16 }}>
      <summary>{adopted ? '回看已保存的资料安排和依据' : '助手整理的资料安排和依据'}</summary>
      <section aria-label="助手怎样理解这些资料" style={{ padding: 16, marginTop: 16, background: '#F8F6F0', borderRadius: 12 }}>
        <h4>我这样理解这批资料</h4>
        <p>{draft.summary}</p>
        {hasReadingCount && <p aria-label="资料阅读范围">{reading.totalCharacters === 0 ? '本批没有可提取的原生文字，相关内容仍需识别或补充资料。' : <>已读可提取文字 {reading.coveredCharacters.toLocaleString()} / {reading.totalCharacters.toLocaleString()} 字。{reading.coveredCharacters < reading.totalCharacters ? '还有文字未读完，本轮不能视为完整理解。' : '这表示文字已纳入分析，判断仍需对照证据。'}</>}</p>}
        {unreadImages > 0 && <details><summary>图片处理范围</summary><p aria-label="尚未识别的图片文字">还有 {unreadImages} 张图片未提取为文字依据，其中可能包含封面或装饰图；助手不会据此猜写内容。当前结果不表示所有图文都已理解。有待核对的图文会随具体事项列出。</p></details>}
        {!adopted && Number(reading.eligibleUnrecognizedImageText) > 0 && <button className="v2-btn" disabled={disabled || Boolean(working)} onClick={() => understand(true)}>继续识别剩余图中文字（{reading.eligibleUnrecognizedImageText} 处）</button>}
        {ocrParagraphs > 0 && <p aria-label="AI识别文字范围" style={{ color: '#92400E' }}>其中 {ocrParagraphs} 段来自 AI 图片识别，仍需对照原图核实，尚未成为已确认的教材事实。</p>}
        {draft.pairs.length > 0 && <div aria-label="按课次配好的资料">
          <h4>已配好的课件与讲稿</h4>
          <ul style={{ paddingLeft: 20 }}>{draft.pairs.map(pair => <li key={pair.id} style={{ margin: '12px 0' }}>
            <strong>第 {pair.lessonNumber} 节</strong>：{materialName(pair.coursewareId)} ＋ {materialName(pair.lectureId)}
            <Evidence citations={pair.citations} materialName={materialName} onOpenMaterial={onOpenMaterial} />
          </li>)}</ul>
        </div>}
        <details><summary>查看逐份资料的用途和原文依据（{draft.suggestions.length} 份）</summary>
          {draft.suggestions.map(suggestion => <article key={suggestion.materialId} style={{ borderTop: '1px solid #DED8CA', padding: '12px 0' }}>
            <strong>{materialName(suggestion.materialId)}</strong>
            <p>{roleNames[suggestion.evidenceRole] || '用途待确认'} · {outputNames[suggestion.outputKind] || '待确认'}
              {suggestion.lessonScope.length ? ` · 第 ${suggestion.lessonScope.join('、')} 节` : ' · 课次尚未限定'}</p>
            <p>{suggestion.purposes.map(purpose => purposeNames[purpose]).filter(Boolean).join('、') || '暂不指定教学用途'}：{suggestion.reason}</p>
            {Number.isFinite(suggestion.coverage?.coveredCharacters) && <p className="v2-hint">{suggestion.coverage.totalCharacters === 0 ? '没有可提取的文字原文，仍需补充或识别。' : <>已读可提取文字 {suggestion.coverage.coveredCharacters.toLocaleString()} / {suggestion.coverage.totalCharacters.toLocaleString()} 字。</>}</p>}
            {suggestion.coverage?.sampled && <p className="v2-hint">这份旧安排仅根据代表性摘录形成，尚未读完全部文字。请重新理解后再采用。</p>}
            {suggestion.coverage?.unrecognizedImageText > 0 && <p className="v2-hint">还有图中文字尚未识别；相关判断需要查看原文件或补充文字依据。</p>}
            <Evidence citations={suggestion.citations} materialName={materialName} onOpenMaterial={onOpenMaterial} />
          </article>)}
        </details>
      </section>
      </details>
      {!reviewing ? <button className="v2-btn v2-btn-primary" style={{ marginTop: 16 }} disabled={Boolean(working)} onClick={onReview}>{draft.conflicts.length ? `查看需要我决定的 ${draft.conflicts.length} 个事项` : '核对完成，去确认采用'}</button> : <>
        <section aria-label="需要老师决定的事项" style={{ marginTop: 20 }}>
          <h4>{draft.conflicts.length ? '只需要你决定这些事' : '本轮没有需要另行决定的事项'}</h4>
          {draft.conflicts.map((conflict, index) => <fieldset key={conflict.id} style={{ padding: 16, marginBottom: 16, border: '1px solid #D8CEBB', borderRadius: 12 }}>
            <legend>{index + 1}. {conflict.question}</legend>
            <Evidence citations={conflict.citations} materialName={materialName} onOpenMaterial={onOpenMaterial} />
            {conflict.options.map(option => <label key={option.id} style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'start' }}>
              <input type="radio" name={`material-decision-${conflict.id}`} value={option.id} checked={decisions[conflict.id] === option.id} disabled={Boolean(working) || adopted} onChange={() => setDecisions(previous => ({ ...previous, [conflict.id]: option.id }))} style={{ width: 18, flex: '0 0 18px', margin: '3px 0 0' }} />
              <span>{option.label}</span>
            </label>)}
          </fieldset>)}
        </section>
        <div style={{ position: 'sticky', bottom: 0, zIndex: 1, padding: 14, background: '#FFFEFA', border: '1px solid #DED8CA', borderRadius: 12 }}>
          {adopted ? <button className="v2-btn v2-btn-primary" onClick={onViewImpact}>查看已有成果是否需要复核</button> : <>
            <p>{incompleteReading ? '本轮尚未确认文字已完整读取，请重新理解后再采用。' : undecided ? `还有 ${undecided} 个事项等你选择。` : '核对后采用，助手会保存资料用途、配对和你的决定。原文完整保留。'}</p>
            <button className="v2-btn v2-btn-primary yk-material-adopt" disabled={disabled || Boolean(working) || undecided > 0 || incompleteReading}
              style={!disabled && !working && !undecided && !incompleteReading ? { background: '#24221F', color: '#FFFFFF', borderColor: '#24221F', fontWeight: 700 } : undefined}
              onClick={adopt}>{working === 'adopt' ? '正在保存你的安排…' : '确认这些安排，采用资料理解'}</button>
          </>}
        </div>
      </>}
    </>}
    {reviewing && !draft && !adopted && <p>先在“助手理解”中阅读资料，形成可核对的安排，再到这里确认。</p>}
  </section>;
}
