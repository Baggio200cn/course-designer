import React from 'react';
import './teaching-text.css';

// Render only a small presentation subset. Never interpret model HTML or load resources.
function inline(s){
  return s.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((v,i)=>v.startsWith('**')&&v.endsWith('**')?<strong key={i}>{v.slice(2,-2)}</strong>:
    v.startsWith('\x60')&&v.endsWith('\x60')?<code key={i}>{v.slice(1,-1)}</code>:v);
}
function cells(line){
  const v=line.trim();
  return v.startsWith('|') ? v.slice(1).replace(/\|$/,'').split('|').map(x=>x.trim()):[];
}
export default function TeachingText({text}){
  const lines=String(text??'').replace(/\r\n?/g,'\n').replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi,(m,h,d)=>{
    const n=h?parseInt(h,16):Number(d);
    return n>=32 && n<=0x10ffff && !(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):m;
  }).replace(/\\([#|<])/g,'$1').replace(/<br\s*\/?>/gi,'\u2028').split('\n');
  const blocks=[];
  for(let i=0;i<lines.length;i++){
    const line=lines[i], head=cells(line), rule=cells(lines[i+1]||'');
    if(head.length>1 && rule.length===head.length && rule.every(c=>/^:?-{3,}:?$/.test(c))){
      const rows=[];
      i++;
      while(i+1<lines.length){
        const row=cells(lines[i+1]);
        if(row.length!==head.length)break;
        rows.push(row); i++;
      }
      blocks.push(<div key={i} className="yt-table" tabIndex={0} role="region" aria-label={head.join('、')}>
        <table><thead><tr>{head.map((c,k)=><th scope="col" key={k}>{inline(c)}</th>)}</tr></thead>
        <tbody>{rows.map((row,j)=><tr key={j}>{row.map((c,k)=><td key={k}>{inline(c)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    const title=line.match(/^\s*#{1,6}\s+(.+)/);
    if(line.trim())blocks.push(title?<h4 key={i}>{inline(title[1])}</h4>:<div key={i}>{inline(line)}</div>);
  }
  return <div className="yt-text">{blocks}</div>;
}
