import React from 'react';
export default function ReferenceSlide({ page, template, toLocalImgSrc, compact = false }) {
  if (!page) return <p>选择一个页面查看预览。</p>;
  const t = template?.courseTheme;
  const points = Array.isArray(page.keyContent) ? page.keyContent : String(page.keyContent || '').split('\n');
  if (!t) return <section data-testid="reference-slide-unconfirmed"><p role="status">视觉主题尚未确认。以下显示原有文字，不套默认模板；请到「课件参考」核对主题后再导出。</p><h3>{page.title}</h3><p>{page.subtitle}</p>{points.filter(Boolean).map((p,i) => <p key={i}>{typeof p === 'string' ? p : p.text || p.title}</p>)}</section>;
  const image = page.cutoutImagePath || page.imagePath || page.imageUrl;
  const diagram = page.imageSource === 'diagram' || page.layoutType === 'diagram-center';
  return <div data-testid="reference-slide" style={{ background: t.background, color: t.textColor, padding: `${t.marginPercent}%`, fontFamily: t.bodyFont, aspectRatio: '16 / 9', boxSizing: 'border-box', minHeight: compact ? 0 : 180, overflow: compact ? 'hidden' : 'auto', ...(compact ? { position: 'absolute', inset: 0, height: '100%' } : {}) }}>
    {page._compositeStale && <p data-testid="ppt-composite-stale" role="status">文字已改，合成图将按新文字重画</p>}
    {page._coverageFix && <p data-testid="ppt-coverage-added">新增·补漏</p>}
    <h3 style={{ fontFamily: t.titleFont, color: t.accentColor, margin: '0 0 8px' }}>{page.title}</h3>
    {page.subtitle && <p>{page.subtitle}</p>}
    <div style={{ display: 'grid', gridTemplateColumns: image && !diagram && t.contentLayout === 'side-by-side' ? '1fr 1fr' : '1fr', gap: 16 }}>
      <div>{points.filter(Boolean).map((p,i) => <p key={i}>{typeof p === 'string' ? p : p.text || p.title}</p>)}</div>
      {image ? <figure style={{ margin: 0 }}><img src={toLocalImgSrc(image)} alt={page.imageCaption || page.title} style={{ width: '100%', objectFit: 'contain', maxHeight: 400 }} />{page.imageCaption && <figcaption>{page.imageCaption}</figcaption>}</figure> : page.needImage ? <p>待配图；当前仅预览主题与文字</p> : null}
    </div>
  </div>;
}
