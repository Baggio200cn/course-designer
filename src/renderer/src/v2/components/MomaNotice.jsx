import React,{useEffect,useState} from 'react';

export default function MomaNotice({api,onOpen}) {
  const [items,setItems]=useState([]);
  const [dismissed,setDismissed]=useState('');
  useEffect(()=>{
    let active=true,last=0;
    async function refresh(){
      if(document.visibilityState==='hidden' || Date.now()-last<30*60000 || !api.getMomaPolicy)return;
      last=Date.now();
      try {
        const r=await api.getMomaPolicy({scope:'account'});
        if(active && r?.success) setItems(r.data.provider==='moma' ? r.data.catalog.notices : []);
      }catch{ /* The notice feed is optional while teaching. */ }
    }
    refresh();
    const id=setInterval(refresh,30*60000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{active=false;clearInterval(id);document.removeEventListener('visibilitychange',refresh);};
  },[api]);
  const key=items.map(i=>[i.model,i.slot,i.kind,i.effectiveOn].join('/')).join('|');
  if(!items.length || dismissed===key)return null;
  return <aside aria-label="MoMA 模型通知" className="v2-status-box">
    <span>MoMA 有 {items.length} 条与当前用途有关的模型公告。{items[0].model} · {items[0].kind==='retiring'?'预计下架':'新增'} · {items[0].effectiveOn}</span>
    <button type="button" className="v2-btn" onClick={onOpen}>查看配置与公告</button>
    <button type="button" className="v2-btn" onClick={()=>setDismissed(key)}>本次收起</button>
  </aside>;
}
