import React from 'react';

export default function CourseWelcome({ notebooks, onSelect, onCreate, positioning }) {
  const stamp = item => {
    const value = item.updatedAt || item.createdAt;
    return Number(value) || Date.parse(value) || 0;
  };
  const latest = notebooks.reduce((best, item) => !best || stamp(item) > stamp(best) ? item : best, null);
  return <>
    <section className="yk-home-hero">
      <svg viewBox="0 0 520 280" fill="none" aria-hidden="true">
        <g transform="rotate(-23 300 140)" stroke="#59baaa">
          {[240,195,150].map(r => <ellipse key={r} cx="300" cy="150" rx={r} ry={r*.38}/>)}
          <circle cx="60" cy="150" r="8" fill="#f2bd6a"/>
          <circle cx="495" cy="150" r="6" fill="#8dddc7"/>
        </g>
        <g stroke="#c8ffef" strokeLinejoin="round" strokeWidth="2">
          <path fill="#0d625c" d="M195 174l103 -49 99 46 -103 52Z"/>
          <path fill="#148778" d="M195 146l103 -49 99 46 -103 52Z"/>
          <path fill="#98d9c3" d="M195 118l103 -49 99 46 -103 52Z"/>
          <path d="M270 117l19 10 36 -20" stroke="#105652" strokeWidth="6"/>
        </g>
      </svg>
      <div>
        <small>{latest ? '最近更新' : '驭课  /  教师工作台'}</small>
        <h2>{latest?.name || '学校课程建设与更新工作台'}</h2>
        <p>{latest ? [latest.className || latest.grade, Number(latest.totalHours)>0 && latest.totalHours+' 学时'].filter(Boolean).join(' · ') : positioning}</p>
        <button type="button" onClick={latest ? () => onSelect(latest.id) : onCreate}>{latest ? '继续编辑' : '开始备课'}　→</button>
      </div>
    </section>
    <h2 className="yk-library-heading">我的课程 <small>共 {notebooks.length} 门</small></h2>
  </>;
}
