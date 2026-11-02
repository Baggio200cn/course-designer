import React from 'react';
export default function ReferenceReceipt({ page, theme }) {
  const r = page.referenceReceipt;
  return <details data-testid="page-reference-receipt" style={{ padding: 8, borderTop: '1px solid #aaa', fontSize: 12 }}>
    <summary>本页参考依据 · {r ? '待核对实际采用效果' : '旧产物无逐页回执'}</summary>
    {r ? <>
      <p>版式参考：{r.themeSource} · 主题指纹 {r.themeFingerprint}</p>
      <p>排版：{r.themeRules?.layout}；密度：{r.themeRules?.density}；外边距：{r.themeRules?.marginPercent}%</p>
      {theme?.fingerprint !== r.themeFingerprint && <p>主题已变更，本页尚未按新主题重新生成和核对。</p>}
      <p>上游设计字段：{r.designSection || '未记录'}</p>
      <p>实际送入本页生成的素材（不等于模型已正确引用）：</p>
      {(r.materialSources || []).map((s,i) => <blockquote key={i}>{s.source} · 段落 {s.index}<br />{s.excerpt}</blockquote>)}
      <p>未满足/待核查：{(r.unmet || []).join('；')}</p>
    </> : <p>这份历史课件没有保存逐页参考凭据，不能声称参考已生效。重新生成后记录实际输入；原文件不受影响。</p>}
  </details>;
}
