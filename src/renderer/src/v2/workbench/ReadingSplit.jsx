import React, { Children, useLayoutEffect, useRef, useState } from 'react';
import './reading-split.css';

const layouts = {
  assistant: { min:240, other:300, max:Infinity, default:0.43, ratio:true, label:"助手对话宽度" },
  navigation: { min:180, other:530, max:460, default:272, ratio:false, label:'课次或课程目录宽度' },
  dialogue: { min:240, other:260, max:Infinity, default:0.5, ratio:true, label:'微课助手对话宽度' },
};
const grip = 12;
const clamp = (n,lo,hi) => Math.max(lo,Math.min(hi,n));
function stored(key,fallback) {
  try {
    const n=Number(localStorage.getItem(key));
    return Number.isFinite(n) && n>0 ? n : fallback;
  } catch { return fallback; }
}

function bounds(width,cfg,pref) {
  const space = width-grip;
  const high = Math.min(space-cfg.other,cfg.max);
  const size = Math.round(clamp(cfg.ratio ? space*pref : pref,cfg.min,high));
  return {space,high,size,adjustable:high>cfg.min};
}

export default function ReadingSplit({kind,className,children}) {
  const cfg = layouts[kind], key = 'yuke:reading-split:v1:'+kind;
  const host = useRef(null), drag = useRef(null);
  const [width,setWidth] = useState(0), [pref,setPref] = useState(()=>stored(key,cfg.default));
  useLayoutEffect(()=>{
    const el=host.current, measure=()=>setWidth(el.clientWidth);
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);

  const {high,size,adjustable}=bounds(width,cfg,pref);
  // Pointer/keyboard events can arrive before ResizeObserver after a resize.
  // Calculate and persist the new fraction using the width the teacher is seeing.
  function currentBounds() {
    const measured=host.current.clientWidth;
    setWidth(measured);
    return bounds(measured,cfg,pref);
  }
  function apply(px,box,persist) {
    if (!box.adjustable) return;
    const bounded=clamp(px,cfg.min,box.high), value=cfg.ratio ? bounded/box.space : bounded;
    setPref(value);
    if (persist) try { localStorage.setItem(key,String(value)); } catch { /* private browsing */ }
  }
  function move(e,done) {
    if (drag.current?.id!==e.pointerId) return;
    const box=currentBounds();
    apply(e.clientX-host.current.getBoundingClientRect().left-drag.current.offset,box,done);
    if (done) drag.current=null;
  }
  function reset() {
    setPref(cfg.default);
    try { localStorage.removeItem(key); } catch { /* private browsing */ }
  }
  const [left,right]=Children.toArray(children);
  return <div ref={host} className={className+' reading-split'} data-split={kind} data-adjustable={adjustable}
    style={adjustable?{gridTemplateColumns:'min('+size+'px,max(0px,calc(100% - '+(cfg.other+grip)+'px))) '+grip+'px minmax(0,1fr)',columnGap:0}:undefined}>
    {left}
    {adjustable && <div className="reading-grip" role="separator" tabIndex={0} aria-label={cfg.label} aria-orientation="vertical"
      aria-valuemin={cfg.min} aria-valuemax={Math.floor(high)} aria-valuenow={size} aria-valuetext={size+' 像素'}
      title="拖动调整宽度；双击恢复默认。键盘可用左右方向键调整。"
      onPointerDown={e=>{
        if (e.button!==0 || drag.current) return;
        const box=currentBounds();
        if (!box.adjustable) return;
        e.preventDefault();
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,offset:e.clientX-host.current.getBoundingClientRect().left-box.size};
      }}
      onPointerMove={e=>move(e,false)} onPointerUp={e=>move(e,true)} onLostPointerCapture={()=>{
        if (drag.current) { drag.current=null; setPref(stored(key,cfg.default)); }
      }}
      onDoubleClick={reset} onKeyDown={e=>{
        if(e.key==='Enter'){ e.preventDefault(); reset(); return; }
        const box=currentBounds();
        const next={ArrowLeft:box.size-16,ArrowRight:box.size+16,Home:cfg.min,End:box.high}[e.key];
        if(next!==undefined){e.preventDefault();apply(next,box,true);}
      }}/>}
    {right}
  </div>;
}
