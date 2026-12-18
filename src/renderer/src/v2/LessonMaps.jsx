import React from 'react';
import evidence from '../../../shared/blueprint-evidence';

export default function LessonMaps({plan,session,maps}){
  if(plan){
    const activities=plan.lessons.find(l=>Number(l.session)===Number(session))?.activities||[];
    const selected=new Set(activities.flatMap(a=>a.pointIds||[]));
    const points=plan.lessonSourcePoints?.[session]||plan.points?.filter(p=>selected.has(p.id)||(plan.lessons.length===1&&p.disposition==='required'))||[];
    maps=evidence.lessonMaps(points,activities);
  }
  if(!maps)return null;
  return <details className="lesson-maps" style={{overflowWrap:'anywhere',lineHeight:1.65}}>
    <summary>知识地图与能力地图 · {maps.knowledge.length} 个知识点 · {maps.skills.length} 项练习与复核</summary>
    <strong>知识地图</strong>
    {maps.knowledge.map((k,i)=><p key={i}>{k.title}
      {k.prerequisites.length>0 && ' · 前置知识 '+k.prerequisites.join('、')}
      {k.orders.length?' · 第 '+k.orders.join('、')+' 项':' · 暂未安排活动'}
      {!k.evaluated && ' · 缺少对应练习或复核'}</p>)}
    {maps.unresolved>0 && <p>有 {maps.unresolved} 个关联知识点需要核对来源。</p>}
    <strong>能力地图</strong>
    <p>这里列出预期表现。学员能否独立完成，需核对实际作品和过程记录。</p>
    {!maps.skills.length && <p>尚未关联练习或复核任务。</p>}
    {maps.skills.map(t=><div key={t.order}>
      <b>第 {t.order} 项 · 知识点目标　{t.goals.join('、')||'目标待核'}</b>
      <p>学员交付　{t.work||'待补充'}</p>
      <p>评价依据　{t.criteria.join('、')||(!t.structured?'待核对':'')}{t.structured?' 请核对本项分项量规':''}</p>
    </div>)}
  </details>;
}
