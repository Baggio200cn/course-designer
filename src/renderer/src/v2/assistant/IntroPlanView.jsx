import React from 'react';
import { exportMicroPackage, METHOD_LABELS } from './micro-package';
import { YUKE_STUDIO_URL } from '../stage-helpers';
export default function IntroPlanView({ plan, courseName, lessonNumber, confirmed, onConfirm }) {
  const [error, setError] = React.useState('');
  return <section className="v2-panel" aria-label="已保存微课片头"><h3>{plan.title} · {plan.durationSec}秒</h3><p>{plan.goal}</p>
    <p>制作包已保存到服务器。修改可从顶部 JOJO 微课策划入口提出，比较候选后再采用。</p>
    <div className="v2-inline-actions"><button className="v2-btn" onClick={onConfirm} disabled={confirmed}>{confirmed ? '已确认本节方案' : '确认本节方案'}</button>
      <button className="v2-btn" onClick={() => exportMicroPackage({ plan, sourceVersion: plan.sourceVersion }, { courseName, lessonNumber, sources: plan.sources }).catch(e => setError(e.message))}>下载制作包 ZIP</button>
      <a className="v2-btn" href={YUKE_STUDIO_URL} target="_blank" rel="noopener noreferrer">打开 JOJO 制作台 ↗</a></div>
    {error && <p role="alert">{error}</p>}<p>下载制作包，供 JOJO Director 后续制作。需人工使用包内的口播、分镜和提示词；本页尚未生成视频，也不会自动上传或导入。</p>
    {plan.shots.map(s => <article className="mp-shot" key={s.id}><h4>镜头{s.id} · {s.seconds}秒 · {METHOD_LABELS[s.method]}</h4><p>{s.visual}</p><p><b>口播：</b>{s.narration}</p>{s.prompt && <p><b>提示词：</b>{s.prompt}</p>}<p>核对：{s.review}</p></article>)}
  </section>;
}
