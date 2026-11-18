import React, { useEffect, useRef, useState } from 'react';

/** Open a citation against the current saved original; never invent a unique location. */
export default function MaterialOriginalDialog({ material, citation, api, notebookId, onClose }) {
  const closeButton = useRef(null);
  const highlighted = useRef(null);
  const [visual, setVisual] = useState(null);
  const [visualError, setVisualError] = useState('');
  const [visualLoading, setVisualLoading] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setVisual(null); setVisualError('');
    if (citation.origin !== 'ocr-model') return undefined;
    if (!api?.getMaterialVisualV2 || !notebookId || !citation.imageSha256) {
      setVisualError('当前无法读取对应原图，请重新打开已保存的资料。'); return undefined;
    }
    setVisualLoading(true);
    Promise.resolve().then(() => api.getMaterialVisualV2({ notebookId, materialId: citation.materialId,
      locator: citation.locator, expectedSourceSha256: citation.sourceSha256 || material?.extractionEvidence?.sourceSha256,
      expectedImageSha256: citation.imageSha256 })).then(response => {
      if (cancelled) return;
      if (!response?.success || !/^data:image\/(png|jpeg|webp);base64,/.test(response.data?.dataUrl || '')
        || response.data.imageSha256 !== citation.imageSha256) throw new Error('无法核验对应原图，资料可能已变化。');
      setVisual(response.data);
    }).catch(() => { if (!cancelled) setVisualError('原图未能读取或版本已变化，请重新读取资料后核对。'); })
      .finally(() => { if (!cancelled) setVisualLoading(false); });
    return () => { cancelled = true; };
  }, [api, notebookId, material?.id, citation.locator, citation.imageSha256, citation.sourceSha256]);
  useEffect(() => {
    const previousFocus = document.activeElement;
    closeButton.current?.focus();
    highlighted.current?.scrollIntoView({ block: 'center' });
    const escape = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('keydown', escape); previousFocus?.focus?.(); };
  }, []);

  const evidence = material?.extractionEvidence;
  const baseLocator = String(citation.locator || '').replace(/\/part:\d+$/, '');
  const containingPage = evidence?.pages?.find(page => baseLocator === page.locator || baseLocator.startsWith(page.locator + '/'));
  const located = [...(evidence?.paragraphs || []), ...(evidence?.pages || []).flatMap(page => [page, ...(page.paragraphs || [])])]
    .find(part => part.locator === baseLocator);
  const text = String(containingPage?.nativeText || containingPage?.text || located?.text || located?.nativeText || material?.text || '');
  const excerpt = String(citation.excerpt || '');
  const index = excerpt ? text.indexOf(excerpt) : -1;
  const unique = index >= 0 && text.indexOf(excerpt, index + excerpt.length) === -1;
  const exact = Boolean(located && index >= 0) || unique;
  const recognizedImage = citation.origin === 'ocr-model';
  return <div role="dialog" aria-modal="true" aria-label="查看资料原文位置" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: '#0008', display: 'grid', placeItems: 'center', padding: 24 }}>
    <section style={{ width: 'min(1100px, 100%)', maxHeight: '90vh', display: 'flex', flexDirection: 'column', borderRadius: 16, background: '#FFFEFA', padding: 20 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 16, flexShrink: 0 }}>
        <div><h3 style={{ marginTop: 0 }}>{material?.fileName || '资料原文'}</h3>
          <p>{recognizedImage ? '这段内容来自 AI 图像识别，尚未人工确认；它不属于原生文字层，请对照原图核对。' : exact ? '已定位到当前原文中的这处依据，高亮内容供你核对。' : index >= 0 ? '这段文字在原文中重复出现，暂不能唯一定位。请结合上下文核对。' : '当前原文中未找到这处摘录，不能精确定位。资料可能已变化，请核对历史版本。'}</p></div>
        <button ref={closeButton} className="v2-btn v2-btn-primary" onClick={onClose} style={{ flexShrink: 0 }}>关闭原文</button>
      </header>
      <div style={{ overflow: 'auto', minHeight: 0, padding: '4px 8px' }}>
        {recognizedImage && <section aria-label="原图与AI识别文字核对">
          {visualLoading && <p role="status">正在读取对应原图…</p>}
          {visualError && <p role="alert">{visualError}</p>}
          {visual && <figure style={{ margin: '8px 0' }}><img src={visual.dataUrl} alt="这段AI识别文字对应的已保存原图" style={{ display: 'block', maxWidth: '100%', maxHeight: '55vh', objectFit: 'contain', background: '#fff' }} />
            <figcaption>已保存原图 · 请对照图片核对下方文字</figcaption></figure>}
          <strong>AI 识别文字，待老师核对</strong>
          <blockquote style={{ padding: 12, margin: '8px 0', background: '#FFF3D6', borderLeft: '3px solid #B96743' }}>{excerpt}</blockquote>
        </section>}
        <pre style={{ whiteSpace: 'pre-wrap', font: 'inherit', lineHeight: 1.9 }}>
          {index >= 0 ? <>{text.slice(0, index)}<mark ref={highlighted} style={{ background: '#FFE3A3' }}>{excerpt}</mark>{text.slice(index + excerpt.length)}</> : text || '尚无可读取的原文。'}
        </pre>
        {located && <details><summary>查看整份已保存原文</summary><pre style={{ whiteSpace: 'pre-wrap', font: 'inherit', lineHeight: 1.9 }}>{material?.text || '尚无全文。'}</pre></details>}
      </div>
    </section>
  </div>;
}
