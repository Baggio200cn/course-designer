import React, {useEffect, useRef, useState} from 'react';
import {readFileToText} from './file-ingest';

// The same server preflight is used by single and batch generation.
export default function LecturePreparationPanel({api, notebookId, lessonNumber, disabled, onPrepared}) {
  const [data,setData]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState('');
  const [notes,setNotes]=useState(''), [name,setName]=useState(''), [body,setBody]=useState(''), [url,setUrl]=useState('');
  const [reviewed,setReviewed]=useState(false), [tip,setTip]=useState('');
  const [speechOptions,setSpeechOptions]=useState({rateCharsPerMinute:200,speakingByPhase:[]});
  const [coverPage,setCoverPage]=useState(0);
  const [pageNumber,setPageNumber]=useState(''), [role,setRole]=useState('content'), [nature,setNature]=useState('性质待核实'), [use,setUse]=useState('');
  const [question,setQuestion]=useState(''), [discussion,setDiscussion]=useState(null);
  const sourceKey=JSON.stringify([notebookId,lessonNumber,data?.pptVersion,pageNumber,name,url,body,use,role,nature]);
  const currentDiscussion=discussion?.sourceKey===sourceKey ? discussion.reply : '';
  const discuss=async()=>{
    const id=++request.current;setBusy(true);setError('');
    try {
      const r=await api.lectureAddSourceV2({notebookId,lessonNumber,action:'discuss',name,text:body,url,use,role,nature,pageNumber,pptVersion:data.pptVersion,question,previous:currentDiscussion});
      if(id!==request.current)return;
      if(!r?.success)throw Error(r?.error||'材料解读失败');
      setDiscussion({sourceKey,reply:r.data.reply,candidateId:r.data.candidateId});setQuestion('');setReviewed(false);
    }catch(e){if(id===request.current)setError(e.message);}finally{if(id===request.current)setBusy(false);}
  };
  const request=useRef(0);
  const confirmFramework=async()=>{
    const id=++request.current;setBusy(true);setError('');
    try {
      const r=await api.lectureAddSourceV2({notebookId,lessonNumber,action:'confirmFramework',fingerprint:data.sourceFingerprint,evidenceFingerprint:data.evidenceFingerprint,notes,coverPage,speechOptions});
      if(id!==request.current)return;
      if(!r?.success)throw Error(r?.error||'未能确认框架');
      setTip('本节讲稿框架已确认，可以生成草稿。');await refresh();
    }catch(e){if(id===request.current)setError(e.message);}finally{if(id===request.current)setBusy(false);}
  };
  useEffect(()=>{request.current++;setData(null);setCoverPage(0);setDiscussion(null);setQuestion('');setPageNumber('');setRole('content');setNature('性质待核实');setUse('');setSpeechOptions({rateCharsPerMinute:200,speakingByPhase:[]});setNotes('');setBody('');setName('');setUrl('');setReviewed(false);setError('');setTip('');setBusy(false);onPrepared(null);return()=>{request.current++;};},[notebookId,lessonNumber]);
  const refresh=async()=>{
    const id=++request.current;setBusy(true);setError('');
    try{const r=await api.lecturePrepareV2({notebookId,lessonNumber});if(id!==request.current)return;
      if(!r?.success)throw Error(r?.error||'预审失败');
      const sameAllocation=data?.sourceFingerprint===r.data.sourceFingerprint && JSON.stringify(data?.speechBudget?.allocation?.map(p=>[p.name,p.minutes]))===JSON.stringify(r.data.speechBudget?.allocation?.map(p=>[p.name,p.minutes]));
      const options={rateCharsPerMinute:speechOptions.rateCharsPerMinute,planningSource:sameAllocation?speechOptions.planningSource:r.data.speechBudget?.planningSource,speakingByPhase:sameAllocation?speechOptions.speakingByPhase:(r.data.speechBudget?.allocation?.map(p=>p.speakingMinutes??'')||[])};
      setData(r.data);setSpeechOptions(options);onPrepared({...r.data,frameworkNotes:notes,speechOptions:options});
    }catch(e){if(id===request.current)setError(e.message);}finally{if(id===request.current)setBusy(false);}
  };
  const selectSource=async(key)=>{
    if(!key)return;
    const id=++request.current;setBusy(true);setError('');
    try{
      const r=await api.lectureAddSourceV2({notebookId,lessonNumber,action:'select',key});
      if(id!==request.current)return;
      if(!r?.success)throw Error(r?.error||'读取素材失败');
      setName(r.data.name);setBody(r.data.text);setUrl(r.data.url||'');setReviewed(false);
    }catch(e){if(id===request.current)setError(e.message);}finally{if(id===request.current)setBusy(false);}
  };
  const parse=async()=>{
    const id=++request.current;setBusy(true);setError('');
    try{const r=await api.lectureAddSourceV2({notebookId,lessonNumber,action:'parse',url});if(id!==request.current)return;
      if(!r?.success)throw Error(r?.error||'链接解析失败');setName(r.data.name);setBody(r.data.text);setReviewed(false);setTip('已解析正文，请阅读、修正后再存入素材池。');
    }catch(e){if(id===request.current)setError(e.message);}finally{if(id===request.current)setBusy(false);}
  };
  const save=async()=>{
    const id=++request.current;setBusy(true);setError('');
    try{const r=await api.lectureAddSourceV2({notebookId,lessonNumber,action:'save',name,text:body,url,teacherReviewed:reviewed,candidateId:discussion?.candidateId,pageNumber,role,nature,use,pptVersion:data?.pptVersion});if(id!==request.current)return;
      if(!r?.success)throw Error(r?.error||'保存失败');setTip('已采用到选定的课件页，正在刷新框架。');setBody('');setReviewed(false);await refresh();
    }catch(e){if(id===request.current)setError(e.message);}finally{if(id===request.current)setBusy(false);}
  };
  const upload=async(e)=>{
    const file=e.target.files?.[0];if(!file)return;const id=++request.current;setBusy(true);setError('');
    try{const r=await readFileToText(file,api,{maxChars:200000});if(id!==request.current)return;
      const text=typeof r==='string'?r:String(r?.text||'');if(!text.trim())throw Error('文件没有可读取的正文');
      setName(file.name);setBody(text);setUrl('');setReviewed(false);setTip('已读取文件，请核对正文后保存。');
    }catch(e){if(id===request.current)setError(e.message);}finally{if(id===request.current)setBusy(false);e.target.value='';}
  };
  const locked=busy||disabled;
  const updateSpeech=(options)=>{const adjusted={...options,planningSource:'teacher_adjusted'};setSpeechOptions(adjusted);onPrepared({...data,frameworkNotes:notes,speechOptions:adjusted});};
  return <section className="v2-panel" aria-label="讲稿素材预审与框架">
    <div className="v2-panel-head"><h3>先看讲稿框架与素材缺口</h3><button className="v2-btn" disabled={locked} onClick={refresh}>{busy?'正在处理…':'预审素材 / 刷新框架'}</button></div>
    <p className="v2-hint">按本节 PPT 顺序讲述：“讲内容”提供知识正文，“举例子”提供保留真实或合成性质的案例，“定边界”限制表述；“学样式”不作为事实。批量生成也执行同一预审。</p>
    {error&&<p role="alert" style={{color:'#b42318'}}>{error}</p>}
    {tip&&<p role="status">{tip}</p>}
    {data&&<>
      {data.blocking.map((s,i)=><p role="alert" style={{color:'#b42318'}} key={i}>{s}</p>)}
      <p>共 {data.outline.length} 页 · 本节可用素材 {data.materialCount} 份 · 缺少知识正文段落 {data.gaps.length} 页</p>
      {data.materialRoles&&<p>知识正文 {data.materialRoles.content} 份 · 案例 {data.materialRoles.example} 份 · 边界约束 {data.materialRoles.boundary} 份（多用途文件可重复计数）</p>}
      {(data.sourceWarnings||[]).map((w,i)=><div role="alert" key={i} style={{padding:10,color:'#b42318'}}><strong>{w.source}：{w.reason}</strong><p>本节引用：{w.reference}。尚未作为讲稿事实输入。</p><p>{w.action}</p></div>)}
      {!!data.dependencies?.length&&<details><summary>本节明确引用的共享资料</summary>{data.dependencies.map((d,i)=><p key={i}>{d.source} · 引用：{d.reference} · {d.reason}</p>)}</details>}
      <p className="v2-hint">{data.note}</p>
      <details open><summary>讲授时间与字数预算 · 本节 {data.speechBudget?.totalMinutes??'待核对'} 分钟</summary>
        <p>已按教学设计中的师生活动拟定讲授时间，练习、讨论与操作另留时间。机器建议不是教师确认，您可直接修改后编稿。</p>
        {(data.speechBudget?.allocation||[]).map((p,i)=><div key={i} style={{margin:'8px 0'}}><label>{p.name} · 环节 {p.minutes??'待核对'} 分钟 · 其中讲授 <input aria-label={`${p.name}讲授分钟`} type="number" min="0" max={p.minutes??undefined} step="0.5" style={{width:85}} value={speechOptions.speakingByPhase[i]??''} onChange={e=>{const values=[...speechOptions.speakingByPhase];values[i]=e.target.value===''?'':Number(e.target.value);updateSpeech({...speechOptions,speakingByPhase:values});}}/> 分钟</label><div className="v2-hint">{p.rationale}</div><details><summary>查看本环节分配依据</summary><p>教师活动：{p.teacherActions||'设计未提供'}</p><p>学生活动：{p.studentActions||'设计未提供'}</p></details></div>)}
        <label>试讲语速假设 <input aria-label="编稿语速" type="number" min="1" style={{width:85}} value={speechOptions.rateCharsPerMinute} onChange={e=>updateSpeech({...speechOptions,rateCharsPerMinute:e.target.value===''?'':Number(e.target.value)})}/> 字/分钟</label>
        <p className="v2-hint">200字/分钟仅为您采用的编稿起点，实际按试讲调整；未填写完整时，草稿只能给出待核对的时间建议。不要为凑字数重复讲解。</p>
      </details>
      <div style={{maxHeight:340,overflow:'auto'}}>{data.outline.map(p=><details key={p.pageNumber} open={p.status==='missing'} style={{padding:10,borderBottom:'1px solid #ddd'}}>
        <summary>P{p.pageNumber} · {p.title} · {p.sources.length?'已检索候选依据':'需补材料'}</summary>
        <p>{p.content.join('；')}</p><p>{p.speakingPlan}</p>
        {p.request&&<p style={{color:'#b42318'}}>{p.request}</p>}
        {p.sources.map((s,i)=><details key={i}><summary>{s.roles?.map(r=>({content:'知识正文',example:'案例素材',boundary:'边界约束'}[r]||r)).join(' / ')} · {s.source} · 第{s.index}段</summary>{s.sourceDeclaration&&<p style={{whiteSpace:'pre-wrap'}}>来源声明：{s.sourceDeclaration}</p>}<p className="v2-hint">{s.evidenceNature}</p><p style={{whiteSpace:'pre-wrap'}}>{s.text}</p></details>)}
      </details>)}</div>
      <label>正式讲稿封面 <select value={coverPage} onChange={e=>setCoverPage(Number(e.target.value))}><option value={0}>{data.coverChoices?.some(c=>c.pageNumber===1)?'采用本节课件首页图':'封面图待选'}</option>{data.coverChoices?.map(c=><option key={c.pageNumber} value={c.pageNumber}>P{c.pageNumber} {c.title}</option>)}</select></label>
      <label className="v2-label">框架调整 / 希望怎样讲给初学者</label>
      <textarea value={notes} rows={3} maxLength={4000} placeholder="例如：术语先用白话解释，再结合素材中的例子，保留 PPT 顺序。" onChange={e=>{setNotes(e.target.value);onPrepared({...data,frameworkNotes:e.target.value,speechOptions});}}/>
    </>}
    <details style={{marginTop:12}}><summary>补充本页参考素材</summary>
      <p className="v2-hint">链接先解析成正文供您核对；选定对应课件页和讲述用途后采用。</p>
      <div className="lecture-source-columns">
        <div>      <label>和助手讨论这份材料 <textarea value={question} onChange={e=>setQuestion(e.target.value)} placeholder="例如，这个案例可以支持第几步操作？"/></label>
      <button type="button" disabled={locked||!pageNumber||!body.trim()} onClick={discuss}>{currentDiscussion?'继续讨论':'请助手解读'}</button>
      {currentDiscussion&&<p style={{whiteSpace:'pre-wrap'}}>{currentDiscussion}</p>}
</div>
        <div><label>从课程素材选用 <select value="" disabled={locked} onChange={e=>selectSource(e.target.value)}><option value="">选择已采用的素材</option>{data?.sourceChoices?.map(m=><option key={m.key} value={m.key}>{m.name}</option>)}</select></label>
      <input aria-label="资料链接" placeholder="https://…" value={url} onChange={e=>{setUrl(e.target.value);setReviewed(false);}}/>
      <button className="v2-btn" disabled={locked||!url.trim()} onClick={parse}>解析链接正文</button>
      <label className="v2-btn">上传文件<input type="file" disabled={locked} onChange={upload} style={{display:'none'}}/></label>
      <label>用于哪一页 <select value={pageNumber} onChange={e=>{setPageNumber(e.target.value);setReviewed(false);}}><option value="">选择课件页</option>{data?.outline.map(p=><option key={p.pageNumber} value={p.pageNumber}>P{p.pageNumber} {p.title}</option>)}</select></label>
      <label>来源性质 <select value={nature} onChange={e=>{setNature(e.target.value);setReviewed(false);}}>{['性质待核实','已核对真实来源','合成示例'].map(n=><option key={n}>{n}</option>)}</select></label>
      <label>讲述用途 <select value={role} onChange={e=>{setRole(e.target.value);setReviewed(false);}}><option value="content">讲解定义或步骤</option><option value="example">举例说明</option><option value="boundary">说明适用边界</option></select></label>
      <input aria-label="拟使用范围" placeholder="用哪段内容说明什么" value={use} onChange={e=>{setUse(e.target.value);setReviewed(false);}}/>
      <input aria-label="资料名称" placeholder="资料名称" value={name} onChange={e=>{setName(e.target.value);setReviewed(false);}}/>
      <textarea aria-label="待核对资料正文" rows={7} value={body} placeholder="也可以直接粘贴教材、操作说明或案例正文。" onChange={e=>{setBody(e.target.value);setReviewed(false);}}/>
      <label><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>我已阅读并核对以上正文，同意作为本节内容素材</label>
      <button className="v2-btn" disabled={locked||!currentDiscussion||!reviewed||!body.trim()||!pageNumber||!use.trim()} onClick={save}>采用到本页</button></div>
      </div>
    </details>
    {data && <button type="button" className="v2-btn" disabled={locked||!!data.blocking.length||!!data.gaps.length} onClick={confirmFramework}>确认本节讲稿框架</button>}
  </section>;
}
