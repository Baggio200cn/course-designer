import React from 'react';
const LABELS = { concept: '开场构思', narration: '教师口播', storyboard: '分镜草稿', prompts: '镜头提示词', handoff: '制作交接' };
export function downloadDraft(draft) {
  const text = [...Object.entries(draft.sections || {}).map(([key, value]) => `## ${LABELS[key] || key}\n\n${value}`), ...Object.values(draft.shotDrafts||{}).map(s=>'## 镜头'+s.id+'\n\n'+[s.narration,s.visual,s.prompt].filter(Boolean).join('\n\n'))].join('\n\n');
  const url = URL.createObjectURL(new Blob([`# 微课片头讨论草稿（待老师核对）\n\n${text}`], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = '微课片头讨论草稿.md'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function MicroDraftView({ draft }) {
  return <section aria-label="局部作品草稿"><p className="mp-review">讨论草稿 · 第{draft.revision}版，尚未整理为完整制作包。</p>
    {Object.entries(draft.sections || {}).filter(([, v]) => v).map(([key, value]) => <article className="mp-shot" key={key}><h4>{LABELS[key] || key}</h4><p>{value}</p></article>)}
    {Object.values(draft.shotDrafts||{}).map(s=><article className="mp-shot" key={s.id}><h4>第{s.id}镜</h4>{['narration','visual','prompt'].filter(k=>s[k]).map(k=><p key={k}><b>{{narration:'口播',visual:'画面',prompt:'提示词'}[k]} · {s.adopted?.[k]===s[k]?'已采用':'待核对'}</b><br/>{s[k]}</p>)}</article>)}
  </section>;
}
