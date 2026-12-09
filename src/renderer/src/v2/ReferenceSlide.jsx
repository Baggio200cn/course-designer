import React, { useState } from 'react';
import diagramRenderer from '../../../main/services/diagram-renderer.service';
import slideTable from '../../../shared/slide-table';
import TeacherLayoutSlide from './TeacherLayoutSlide';
export default function ReferenceSlide({ page, template, toLocalImgSrc, compact = false }) {
  const [imageSize, setImageSize] = useState(null);
  if (!page) return <p>选择一个页面查看预览。</p>;
  const t = template?.courseTheme;
  const table = slideTable(page);
  const grid = table && <table style={{width:"100%",borderCollapse:"collapse"}}><thead><tr>{table.headers.map((v,i)=><th key={i} scope="col">{v}</th>)}</tr></thead><tbody>{table.rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table>;
  const points = Array.isArray(page.keyContent) ? page.keyContent : String(page.keyContent || '').split('\n');
  if (!t) return <section data-testid="reference-slide-unconfirmed"><p role="status">课件文字稿 · 可在「修改文稿」中逐页调整。</p><h3>{page.title}</h3><p>{page.subtitle}</p>{grid}{points.filter(Boolean).map((p,i) => <p key={i}>{typeof p === 'string' ? p : p.text || p.title}</p>)}</section>;
  if(page.teacherLayout || page.extraIllustration) return <TeacherLayoutSlide page={page} theme={t} toLocalImgSrc={toLocalImgSrc} compact={compact}/>;
  const image = page.cutoutImagePath || page.imagePath || page.imageUrl;
  const diagram = page.imageSource === 'diagram' || page.layoutType === 'diagram-center';
  const aspect = imageSize && imageSize.src === image ? imageSize.aspect : 1;
  const imageShare = Math.min(.55, Math.max(.38, aspect * .4));
  return <div data-testid="reference-slide" style={{ background: t.background, color: t.textColor, padding: `${t.marginPercent}%`, fontFamily: t.bodyFont, aspectRatio: '16 / 9', boxSizing: 'border-box', minHeight: compact ? 0 : 180, overflow: compact ? 'hidden' : 'auto', ...(compact ? { position: 'absolute', inset: 0, height: '100%' } : {}) }}>
    {page._compositeStale && <p data-testid="ppt-composite-stale" role="status">文字已改，合成图将按新文字重画</p>}
    {page._coverageFix && <p data-testid="ppt-coverage-added">新增·补漏</p>}
    <h3 style={{ fontFamily: t.titleFont, color: t.accentColor, margin: '0 0 8px' }}>{page.title}</h3>
    {page.subtitle && <p>{page.subtitle}</p>}
    {page.summary && page.summary !== page.subtitle && <p>{page.summary}</p>}
    {grid}
    <div style={{ display: 'grid', gridTemplateColumns: image && !diagram && t.contentLayout === 'side-by-side' ? `minmax(0, ${1 - imageShare}fr) minmax(0, ${imageShare}fr)` : '1fr', gap: 16, alignItems: 'center' }}>
      <div>{points.filter(Boolean).map((p,i) => <p key={i}>{typeof p === 'string' ? p : p.text || p.title}</p>)}</div>
      {image ? <figure style={{ margin: 0, minWidth: 0, textAlign: 'center' }}><img src={toLocalImgSrc(image)} onLoad={e => { const img = e.currentTarget; if (img.naturalWidth && img.naturalHeight) setImageSize({ src: image, aspect: img.naturalWidth / img.naturalHeight }); }} alt={page.imageCaption || page.title} style={{ display: 'block', margin: '0 auto', width: 'auto', height: 'auto', maxWidth: '100%', objectFit: 'contain', maxHeight: 400 }} />{page.imageCaption && <figcaption>{page.imageCaption}</figcaption>}</figure> : !grid && page.visualReview?.teachingPlan?.style?.flowStyle && diagramRenderer.diagramRenderDecision(page).render ? <iframe title={page.title + '流程图预览'} sandbox="" style={{width:'100%',border:0,height:240}} srcDoc={diagramRenderer.buildDiagramHtml(page.diagram,{courseTheme:t,showTitle:false,flowStyle:page.visualReview.teachingPlan.style.flowStyle})}/> : page.needImage ? <p>待配图；当前仅预览主题与文字</p> : null}
    </div>
  </div>;
}
