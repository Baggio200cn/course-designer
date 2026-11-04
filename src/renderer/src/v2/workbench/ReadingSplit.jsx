import React, { Children, useLayoutEffect, useRef, useState } from 'react';
import './reading-split.css';

const layouts = {
  navigation: { min:180, other:530, max:460, default:272, ratio:false, label:'课次或课程目录宽度' },
  dialogue: { min:240, other:260, max:Infinity, default:0.5, ratio:true, label:'微课助手对话宽度' },
};
const grip=12;
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
function stored(key,fallback) {
  try {
    const n=Number(localStorage.getItem(key));
    return Number.isFinite(n)&&n>0?n:fallback;
  } catch { return fallback; }
}

export default function ReadingSplit({kind,className,children}) {
  const cfg=layouts[kind], key='yuke:reading-split:v1:'+kind;
  const host=useRef(null), drag=useRef(null);
  const [width,setWidth]=useState(0),[pref,setPref]=useState(()=>stored(key,cfg.default));
  useLayoutEffect(()=>{
    const el=host.current,measure=()=>setWidth(el.clientWidth);
    measure();const observer=new ResizeObserver(measure);observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  const space=width-grip, high=Math.min(space-cfg.other,cfg.max), adjustable=high>cfg.min;
  const size=Math.round(clamp(cfg.ratio?space*pref:pref,cfg.min,high));
  const apply=(px,persist)=>{
    const bounded=clamp(px,cfg.min,high),v=cfg.ratio?bounded/space:bounded;
    setPref(v);
    if(persist)try{localStorage.setItem(key,String(v));}catch{/* private browsing */}
  };
  const move=(e,done)=>{
    if(drag.current?.id!==e.pointerId)return;
    apply(e.clientX-host.current.getBoundingClientRect().left-drag.current.offset,done);
    if(done)drag.current=null;
  };
  const reset=()=>{setPref(cfg.default);try{localStorage.removeItem(key);}catch{}};
  const [left,right]=Children.toArray(children);
  return <div ref={host} className={className+' reading-split'} data-split={kind} data-adjustable={adjustable}
    style={adjustable?{gridTemplateColumns:'min('+size+'px,max(0px,calc(100% - '+(cfg.other+grip)+'px))) '+grip+'px minmax(0,1fr)',columnGap:0}:undefined}>
    {left}
    {adjustable && <div className="reading-grip" role="separator" tabIndex={0} aria-label={cfg.label} aria-orientation="vertical"
      aria-valuemin={cfg.min} aria-valuemax={Math.floor(high)} aria-valuenow={size} aria-valuetext={size+' 像素'}
      title="拖动调整宽度；双击恢复默认。键盘可用左右方向键调整。"
      onPointerDown={e=>{if(e.button!==0 || drag.current)return;e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);drag.current={id:e.pointerId,offset:e.clientX-host.current.getBoundingClientRect().left-size};}}
      onPointerMove={e=>move(e,false)} onPointerUp={e=>move(e,true)} onLostPointerCapture={()=>{drag.current=null;}}
      onDoubleClick={reset} onKeyDown={e=>{
        const next={ArrowLeft:size-16,ArrowRight:size+16,Home:cfg.min,End:high}[e.key];
        if(next!==undefined){e.preventDefault();apply(next,true);}else if(e.key==='Enter'){e.preventDefault();reset();}
      }}/>}
    {right}
  </div>;
}
