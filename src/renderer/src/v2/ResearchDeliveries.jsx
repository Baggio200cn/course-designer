import React,{useState,useEffect} from 'react';

const names={design:'教学设计',ppt:'课件',lecture:'讲稿',quiz:'测验',homework:'作业',video:'视频任务包',report:'设计说明'};
const status={missing:'待起草',review:'上游已变化，请复核',current:'已采用'};
function Content({body}){
 const blocks=Object.entries(body).filter(([key])=>!['media','kind','reference','type'].includes(key));
 return <div>{blocks.map(([key,v])=>typeof v==='string'?<p key={key}>{v}</p>:typeof v==='number'&&['seconds','minutes'].includes(key)?<p key={key}>{v}{key==='seconds'?' 秒':' 分钟'}</p>:
  Array.isArray(v)?v.map((x,i)=>typeof x==='string'?<p key={i}>{x}</p>:<Content key={i} body={x}/>):null)}</div>;
}
export default function ResearchDeliveries({call,blueprint}){
 const [board,setBoard]=useState(null),[item,setItem]=useState(null),[busy,setBusy]=useState(false);
 const [message,setMessage]=useState(''),[text,setText]=useState(''),[follow,setFollow]=useState(false);
 useEffect(()=>{let active=true;call('board').then(b=>{if(active)setBoard(b)}).catch(()=>{if(active)setMessage('读取失败，请重新核对。')});return ()=>{active=false}},[call]);
 async function run(cmd,p){
   setBusy(true);setMessage('');
   try{
     const v=await call(cmd,p);
     if(v.gap){setMessage(v.gap);setItem(null);return;}
     if(cmd==='download'){
       for(const f of v){
        const a=document.createElement('a');a.download=f.name;
        a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))]));
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
       }
     }else{
       const next=await call('board');setBoard(next);
       setItem(cmd==='confirmBlueprint'?null:v);setText('');
     }
   }catch{setItem(null);setMessage('未完成，请核对上游版本、依赖材料与可修改范围。')}
   finally{setBusy(false)}
 }
 const current=item?.adoptionId,pending=item?.confirmationId;
 const approval=item&&{id:item.id,hash:item.hash,accept:true,confirmationId:item.confirmationId};
 return <fieldset disabled={busy} style={{minWidth:0,border:'1px solid #c4dad6',marginTop:18}}>
  <legend>蓝图交接 · 隔离试做</legend>
  {message&&<p role="alert">{message}</p>}
  {board&&(board.blueprint!==blueprint.id?<button onClick={()=>run('confirmBlueprint',{id:blueprint.id,hash:blueprint.hash,accept:true})}>确认蓝图用于本次试做</button>:<>
   <p>蓝图已确认用于隔离试做</p><label><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/>讲稿逐页跟随课件</label>
   {board.rows.map(row=><p key={row.stage}>
     {names[row.stage]} · {status[row.status]}　
     {row.status==='current'&&<button onClick={()=>run('preview',{stage:row.stage})}>查看{names[row.stage]}</button>}
     {row.pending?<button onClick={()=>setItem(row.pending)}>核对{names[row.stage]}候选</button>:
       row.status!=='current'&&<button onClick={()=>run('propose',{stage:row.stage,followSlides:follow})}>起草{names[row.stage]}</button>}
   </p>)}
   {item&&<article>
     <h3>{names[item.stage]} · {current?'已采用版本':pending?'候选待采用':'方案预览'}</h3>
     {!current&&item.previousExtension&&<p>原补充要求 · {item.previousExtension}</p>}
     <Content body={item.body}/>
     {current?<><button onClick={()=>run('download',approval&&{...approval,stage:item.stage})}>下载已采用版本</button>
       {item.stage==='homework'&&<div><label>只调整作业补充要求<input value={text} onChange={e=>setText(e.target.value)}/></label>
       <button disabled={!text.trim()} onClick={()=>run('propose',{stage:item.stage,base:item.hash,changes:[{path:['extension'],value:text}]})}>查看局部修改</button></div>}</>:
      <button onClick={()=>run(pending?'adopt':'save',approval)}>{pending?'采用这份候选':'确认范围并保存候选'}</button>}
   </article>}
  </>)}
 </fieldset>
}
