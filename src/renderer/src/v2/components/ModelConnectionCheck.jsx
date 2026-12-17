import React, {useEffect, useRef, useState} from 'react';

export default function ModelConnectionCheck({api, provider, disabled}) {
  const [busy,setBusy]=useState(false),[status,setStatus]=useState('');
  const seq=useRef(0);
  useEffect(()=>{seq.current++;setStatus('');setBusy(false);return ()=>{seq.current++;};},[provider,disabled]);
  async function verify() {
    const id=++seq.current;
    setBusy(true);setStatus('正在请求默认文本模型…');
    try {
      const r=await api.verifyModelConnection({provider});
      if(id!==seq.current) return;
      if(!r?.success || !r.data?.verifiedAt || r.data.provider!==provider || !r.data.endpointId) throw Error(r?.error||'服务商未返回可核验的回执');
      if (provider === 'moma') window.dispatchEvent(new Event('moma:connection-verified'));
      setStatus('默认文本已验证 · '+r.data.endpointId+' · '+new Date(r.data.verifiedAt).toLocaleString());
    } catch(e){if(id===seq.current)setStatus('验证失败 · '+e.message);}
    finally{if(id===seq.current)setBusy(false);}
  }
  return <div><button type="button" className="v2-btn" disabled={disabled || busy} onClick={verify}>验证文本连接</button>
    <p role={status?'status':undefined}>{status || '保存后可发送一条短文本验证连接。配图效果在课件里生成样页后查看。'}</p></div>;
}
