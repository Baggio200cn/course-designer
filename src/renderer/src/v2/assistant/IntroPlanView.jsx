import React from 'react';
import { METHOD_LABELS } from './micro-package';
export default function IntroPlanView({ plan, stale, notice = '制作包已保存到服务器。继续修改可在左侧与 JOJO 讨论。' }) {
  return <section className="v2-panel" aria-label="已保存微课片头"><h3>{plan.title} · {plan.durationSec}秒</h3><p>{plan.goal}</p>
    {notice && <p>{notice}</p>}
    {stale && <p role="status" className="mp-error">上游内容已变化，请重新讨论并核对方案后再确认。</p>}
    {plan.shots.map(s => <article className="mp-shot" key={s.id}><h4>镜头{s.id} · {s.seconds}秒 · {METHOD_LABELS[s.method]}</h4><p>{s.visual}</p><p><b>口播：</b>{s.narration}</p>{s.prompt && <p><b>提示词：</b>{s.prompt}</p>}<p>核对：{s.review}</p></article>)}
    {plan.teacherTasks?.length > 0 && <section><h4>老师需准备</h4><ul>{plan.teacherTasks.map((task,i) => <li key={i}>{task}</li>)}</ul></section>}
  </section>;
}
