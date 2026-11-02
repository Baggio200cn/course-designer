import React from 'react';
import themeTools from '../../../shared/reference-theme';
export default function ReferenceThemeEditor({ reference, onChange }) {
  const t = reference.courseTheme || {};
  const errors = themeTools.themeErrors(t);
  const fields = { background: '背景色 #RRGGBB', textColor: '文字色 #RRGGBB', accentColor: '强调色 #RRGGBB', titleFont: '标题字体', bodyFont: '正文字体', marginPercent: '页面外边距（3–15%）', density: '每页文字密度', layout: '版面布局规则', imageStyle: '画面质感' };
  return <section data-testid="reference-theme-editor" style={{ padding: 12, border: '1px solid #aaa', margin: '12px 0' }}>
    <b>课程视觉主题 · 核对后随参考一起确认</b>
    <p>{reference.visualEvidence?.method === 'rendered-pages' ? `共 ${reference.visualEvidence.totalPages} 页，实际分析第 ${reference.visualEvidence.sampledPages.join('、')} 页；其他页面未分析。` : '尚无页面视觉分析：可重新上传 PDF，或手动填写下列主题。不要仅凭文字摘要确认颜色和字体。'}</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 8 }}>
      <label>图文排列方式<select aria-label="图文排列方式" value={t.contentLayout || ''} onChange={e => onChange({ ...t, contentLayout: e.target.value })}><option value="">请核对并选择</option><option value="side-by-side">图文左右排列</option><option value="stacked">图文上下排列</option></select></label>
      {Object.entries(fields).map(([k,label]) => <label key={k}>{label}<input aria-label={label} value={t[k] ?? ''} onChange={e => onChange({ ...t, [k]: k === 'marginPercent' ? Number(e.target.value) : e.target.value })} /></label>)}
    </div>
    {!errors.length && <div style={{ background: t.background, color: t.textColor, padding: `${t.marginPercent}%`, marginTop: 10 }}><h3 style={{ color: t.accentColor, fontFamily: t.titleFont }}>主题预览：教学标题</h3><p style={{ fontFamily: t.bodyFont }}>预览颜色、字体和外边距。字体未安装时可能被替代，导出前仍需检查。</p></div>}
    <p role="status">{errors.length ? errors.join('；') : '字段齐全。请核对解读和主题，再点“确认为正式参考”。'}</p>
  </section>;
}
