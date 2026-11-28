import React,{useState} from 'react';
import { METHOD_LABELS } from './micro-package';
export default function IntroPlanView({ plan, stale, initialTab = '分镜', notice = '制作包已保存到服务器。继续修改可在左侧与 JOJO 讨论。' }) {
  const [tab,setTab]=useState(initialTab);
  return <section className="v2-panel" aria-label="已保存微课片头"><h3>{plan.title} · {plan.durationSec}秒</h3><p>{plan.goal}</p>
    {notice && <p>{notice}</p>}
    {stale && <p role="status" className="mp-error">上游内容已变化，请重新讨论并核对方案后再确认。</p>}
    <nav aria-label="按内容浏览片头稿">{['分镜','口播','提示词','字幕','待核实素材'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</nav>
    {tab==='提示词' && !plan.shots.some(s=>s.prompt) && <p>本稿采用教师实拍或课件，逐镜拍摄说明见分镜。</p>}
    {plan.shots.filter(s=>tab!=='提示词'||s.prompt).map(s => <article className="mp-shot" key={s.id}><h4>镜头{s.id} · {s.seconds}秒 · {METHOD_LABELS[s.method]}</h4>
      {tab==='分镜' && <><p>{s.visual}</p><p><b>口播：</b>{s.narration}</p></>}
      {(tab==='口播'||tab==='字幕') && <p>{s.narration}</p>}
      {tab==='提示词' && <p>{s.prompt}</p>}
      {tab==='待核实素材' && <><p>{s.review}</p><p>计划画面：{s.visual}</p><small>采用前请核对实际画面、数值含义与素材授权。</small></>}
    </article>)}
    {plan.teacherTasks?.length > 0 && <section><h4>老师需准备</h4><ul>{plan.teacherTasks.map((task,i) => <li key={i}>{task}</li>)}</ul></section>}
  </section>;
}
