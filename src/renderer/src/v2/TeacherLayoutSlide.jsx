import React from 'react';
import layout from '../../../shared/teacher-slide-layout';

const frame = f => ({position:'absolute',left:f.x/layout.WIDTH*100+'%',top:f.y/layout.HEIGHT*100+'%',width:f.w/layout.WIDTH*100+'%',height:f.h/layout.HEIGHT*100+'%',boxSizing:'border-box'});
const font = size => size / (layout.WIDTH * 72) * 100 + 'cqw';
export default function TeacherLayoutSlide({page,theme,toLocalImgSrc,compact}) {
  const plan=layout.buildTeacherSlide(page,theme);
  if(plan.error)return <p role="alert">{plan.error}</p>;
  return <div data-testid="reference-slide" style={{background:theme.background,color:theme.textColor,fontFamily:theme.bodyFont}}>
    {(compact ? plan.chunks.slice(0,1) : plan.chunks).map((chunk,index)=><div key={index} style={{position:'relative',containerType:'inline-size',width:'100%',aspectRatio:'16/9'}}>
      {plan.headings.map(h=><div key={h.role} style={{...frame(h),fontSize:font(h.font),lineHeight:1.25,fontFamily:h.role==='title'?theme.titleFont:theme.bodyFont,color:h.role==='title'?theme.accentColor:theme.textColor}}>
        {h.text}{index>0 && h.role==='title'?'（续）':''}</div>)}
      <div style={{...frame(plan.textBox),fontSize:font(chunk.size),lineHeight:1.25}}>{chunk.items.map((item,i)=><div key={i} style={{marginBottom:'.45em'}}>
        {item.desc?<><strong>{item.head}</strong><br/><span style={{fontSize:'.82em'}}>{item.desc}</span></>:item.text}</div>)}</div>
      {plan.frames.map(f=><React.Fragment key={f.role}>{f.rows?<div style={{...frame(f),display:"grid",alignItems:"center"}}><table style={{width:"100%",fontSize:font(f.cellFont),borderCollapse:"collapse",lineHeight:1.2}}><tbody>{f.rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j} style={{border:"1px solid "+theme.accentColor,padding:".15em"}}>{v}</td>)}</tr>)}</tbody></table></div>:f.src?<img src={toLocalImgSrc(f.src)} alt={f.caption || page.title} style={{...frame(f),objectFit:'contain'}}/>:
        <div style={{...frame(f),border:'1px dashed currentColor',display:'grid',placeItems:'center',fontSize:font(15)}}>插图预留位置</div>}
        {f.caption && <div style={{...frame({...f,y:f.y+f.h,h:f.captionH}),textAlign:'center',fontSize:font(12)}}>{f.caption}</div>}</React.Fragment>)}
    </div>)}</div>;
}
