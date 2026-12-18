import LessonMaps from '../LessonMaps';
import turnPolicy from '../../../../shared/teacher-turn-policy';
import ReadingSplit from './ReadingSplit';
import useTeacherUnderstanding from '../useTeacherUnderstanding';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import WorkflowRole from '../assistant/WorkflowRole.jsx';
import { PRODUCT_NAME } from './lesson-matrix.js';
import { ScreenshotAttachment, ScreenshotObservation, useConversationScreenshot } from '../ConversationScreenshot';
import './revision-review.css';

const labels = { inClass:'课堂教学', phase:'环节名称', duration:'时长', evaluation:'设计说明', designIntent:'设计意图', teacherActions:'教师活动', studentActions:'学员活动', teachingObjectives:'教学目标', objective:'教学目标', skill:'技能', literacy:'素养', emotion:'素养', teachingMethods:'授课方式', methods:'授课方式', name:'名称', desc:'说明', applicable:'适用场景', beforeClass:'课前', afterClass:'课后',  pages: '课件页', pptPages: '课件页', pageTitle: '页标题', title: '标题', subtitle: '副标题', keyContent: '要点', content: '正文', text: '文字', speakerNotes: '讲者备注', notes: '备注', finalScript: '正式讲稿', script: '讲稿', objectives: '教学目标', knowledge: '知识', skills: '技能', attitude: '素养', phases: '教学环节', teacherActivity: '教师活动', studentActivity: '学生活动', schedule: '进度表', questions: '题目', assignments: '作业', description: '说明', answer: '答案', explanation: '解析', storyboard: '分镜', narration: '口播', summary: '总结', keyPoints: '重点', difficulties: '难点' };
const location = path => path.map(x => typeof x === 'number' ? `第${x + 1}项` : labels[x] || (/[a-z]/i.test(x) ? '正文' : x)).join(' › ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const slideTextLabels = { title:'标题', pageTitle:'标题', subtitle:'副标题', keyContent:'要点', content:'正文', text:'正文', body:'正文', bullets:'要点', summary:'小结', dataPoint:'数据', caseExample:'示例', interactionPrompt:'课堂提问', speakerNotes:'讲者备注', notes:'备注' };

function slideParagraphs(fields) {
  const pages = new Map();
  for (const f of fields || []) {
    const i = f.path.findIndex(key => key === 'pages' || key === 'pptPages');
    const index = i >= 0 ? f.path[i+1] : f.path[0];
    if (!Number.isInteger(index)) continue;
    const n = Number(f.pageNumber) || index + 1;
    if (!pages.has(n)) pages.set(n, []);
    const label = slideTextLabels[f.path[i >= 0 ? i+2 : 1]];
    if (label && f.text.trim()) pages.get(n).push({ ...f, label });
  }
  return [...pages].sort(([a],[b]) => a-b);
}

export default function RevisionReview(props) {
  return <RevisionWorkspace key={JSON.stringify([props.notebookId,props.stage,props.lessonNumber])} {...props}/>;
}
function RevisionWorkspace({ api, notebookId, stage, lessonNumber, onSaved, disabled, refreshToken, openRequested, initialChat, onOpenHandled, embedded = false, lessonTranscript = false, children }) {
  const screenshot = useConversationScreenshot(api);
  const [observed, setObserved] = useState('');
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState('');
  const [instruction, setInstruction] = useState('');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState('');
  const [proposal, setProposal] = useState(null);
  const [turns, setTurns] = useState([]);
  const [asking, setAsking] = useState('');
  const [candidate,setCandidate]=useState(null);
  const retry = React.useRef(null), writing=React.useRef(false);
  const responseRef = React.useRef(null);
  const key = JSON.stringify([notebookId,stage,lessonNumber,data?.artifactId,data?.version,data?.basis]);
  const visibleTurns = turns.filter(t => t.key === key);
  const answer = visibleTurns.at(-1);
  useEffect(() => {
    if (asking || answer) responseRef.current?.scrollIntoView({block:'nearest'});
  }, [asking, answer]);
  const scope = { notebookId, stage, lessonNumber };
  const roleName = PRODUCT_NAME[stage] || ({ schedule: '教学进度表', report: '教学实施报告' })[stage] || '课程';
  const dialogue=useTeacherUnderstanding(api,scope,[data?.version,data?.artifactId,data?.basis,selected],instruction, setInstruction);
  async function call(method, extra = {}) {
    const result = await api[method]({ ...scope, ...(method === 'revisionReadV2' ? {} : { artifactId: data?.artifactId, version: data?.version, ...(data?.basis ? {basis:data.basis} : {}) }), ...extra });
    if (!result?.success) throw new Error(result?.error || '请求失败，请重试');
    return result.data;
  }
  async function refresh() {
    setBusy(true); setError('');
    try { setData(await call('revisionReadV2')); setCandidate(null);setProposal(null);setSelected(null); setPreview(false); setTurns([]); setObserved(''); }
    catch (e) { setError(e.message); setData(null); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (open) return undefined; // Keep the reviewed snapshot immutable until explicit refresh.
    let cancelled = false;
    setData(null); setError('');
    if (typeof api?.revisionReadV2 !== 'function') return undefined;
    api.revisionReadV2(scope).then(r => { if (!cancelled) { if (r?.success) setData(r.data); else setError(r?.error || '读取失败'); } }).catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [api, notebookId, stage, lessonNumber, refreshToken, open]);
  useEffect(() => {
    if (!open) return undefined;
    const handler = e => { if (e.key === 'Escape' && !busy) setOpen(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, busy]);
  useEffect(() => {
    if (!openRequested || disabled) return;
    if (initialChat) {
      screenshot.attach(initialChat.file);
      setInstruction(initialChat.message);
    }
    onOpenHandled?.();
    if (!open) { setOpen(true); refresh(); }
  }, [openRequested, disabled]);
  if (!api?.revisionReadV2) return embedded ? <div>{children}</div> : null;
  const choose = f => { setCandidate(null);setProposal(null);setSelected(f.path); setDraft(f.text); setPreview(false); setSaved(''); setTurns([]); };
  const editing=turnPolicy.resolveEdit(instruction);
  // Use the same resolved destination(s) as IPC. A cited example on a
  // different page may occur before the actual edit in the sentence.
  const kind=stage==='ppt'?'page':stage;
  const targetNumbers=[...new Set((editing.units||[]).filter(u=>u.kind===kind).map(u=>u.n))];
  const single=targetNumbers.length===1?targetNumbers[0]:null;
  const page = editing.readOnly && instruction.match(/(?:第\s*(\d+)\s*页|\bP(\d+)\b)/i);
  const item = editing.readOnly && instruction.match(/第\s*(\d+)\s*(题|项作业)/);
  const pageNumber = stage === 'ppt' ? (page ? Number(page[1]||page[2]) : single) : null;
  const numberedItem = ['quiz','homework'].includes(stage) ? (item ? Number(item[1]) : single) : null;
  const scoped = Boolean(pageNumber || numberedItem);
  const limited=!!(editing.allowed?.length||editing.units?.length);
  const constrained=limited||!!(editing.except?.length||editing.protected?.length);
  const positional=turnPolicy.segment.scoped(editing);
  const scopeTip=positional?'请明确要改的段落':'请明确要改的位置';
  const matching = (data?.fields || []).filter(f => {
    if (!editing.readOnly && constrained && !turnPolicy.fieldAllowed(editing,f.path,f)) return false;
    if (stage === 'ppt' && (!f.text.trim() || f.path.some(part => ['visual', 'countFix', 'sourceSection', 'sourceDesignSection', 'referenceImageName', 'referenceImageDirective', 'narrativeGoal', 'interactionPrompt'].includes(part)))) return false;
    if (pageNumber) return f.pageNumber === pageNumber;
    if (numberedItem) return f.path.some((part, i) =>
      ['questions', 'assignments', 'tasks'].includes(part) && f.path[i + 1] === numberedItem - 1);
    return true;
  });
  const readOnly = editing.readOnly;
  // A selection made before typing the current request must not leave an
  // editor targeting a protected field. Keep the local text for later.
  const field = (scoped || constrained ? matching : data?.fields)?.find(f => same(f.path, selected));
  const wholeLesson = !scoped && !limited && /全部|所有问题|整节|逐项/.test(instruction);
  const filtered = matching.filter(f => !query || (location(f.path) + f.text).toLowerCase().includes(query.trim().toLowerCase()));
  const transcript = lessonTranscript ? slideParagraphs(data?.fields) : [];
  const findings = data?.findings || [];
  const teacherGroups = new Map();
  const records = [];
  for (const finding of findings) {
    const code = finding.code || '';
    const category = /^INV9-/.test(code) ? '核对知识点是否讲清' :
      /^INV8-/.test(code) ? '确认考核与课程事实' :
      finding.level !== 'info' ? '复核内容与依据' : null;
    if (!category) { records.push(finding); continue; }
    if (!teacherGroups.has(category)) teacherGroups.set(category, []);
    teacherGroups.get(category).push(finding);
  }
  async function screenshotInput() {
    const screenshotText = screenshot.image ? await screenshot.read(notebookId) : observed;
    if (screenshotText) setObserved(screenshotText);
    return screenshotText || undefined;
  }

  async function draftLesson(fromScreenshot = false,understood) {
    if(!understood) return dialogue.review(instruction.trim() || '核对本节全部问题并提出修改。',{fields:data?.fields,screenshot:await screenshotInput()},summary=>draftLesson(fromScreenshot,summary));
    setBusy(true); setError(''); setSaved(''); setPreview(false); setProposal(null);
    try {
      const request = {
        screenshotText: await screenshotInput(), mode: fromScreenshot ? 'screenshot' : wholeLesson ? 'whole' : 'findings',
        ...(fromScreenshot ? { pageNumber, itemNumber: numberedItem } : {}), instruction: (instruction.trim() || '请核对本节列出的全部问题，拟好修改供我确认。')+'\n已确认的理解：'+understood,
      };
      const result=await call('revisionSuggestV2', request);
      setCandidate(null);
      setProposal({...result,instruction:request.instruction,pageNumber:request.pageNumber});
      if (screenshot.image) screenshot.clear();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  async function applyChanges(payload) {
    if(writing.current||readOnly)return;
    writing.current=true;
    const selectedOffer=proposal||candidate;
    if(!selectedOffer && instruction.trim())payload={...payload,instruction:instruction.trim()};
    if(data?.basis && selectedOffer?.offer)payload={...payload,offer:selectedOffer.offer,generated:true,accepted:true,
      instruction:selectedOffer.instruction,pageNumber:selectedOffer.pageNumber};
    setBusy(true); setError('');
    try {
      const signature=JSON.stringify([key,payload]);
      if(retry.current?.signature!==signature) retry.current={signature,id:globalThis.crypto?.randomUUID?.() || 'apply-'+Date.now()+'-'+Math.random().toString(36).slice(2)};
      const result = await call('revisionApplyV2', data.basis ? {...payload,operationId:retry.current.id} : payload);
      if (data.basis && !result.receipt?.verified) throw Error('保存状态待核对，请刷新后检查正文。');
      const fresh=await call('revisionReadV2');
      setData(fresh); setSelected(null); setPreview(false); setTurns([]); setObserved('');
      const expected=payload.changes || [payload];
      if ((result.receipt && result.receipt.version!==fresh.version) || fresh.artifactId!==data.artifactId || fresh.version===data.version ||
          !expected.every(change=>fresh.fields.some(field=>same(field.path,change.path) && field.text===change.text)))
        throw Error('未读回本次修改的完整正文，请核对当前版本。');
      setSaved(result.message); setCandidate(null);setProposal(null);
      await onSaved?.();
    } catch (e) { setError(e.message); } finally { writing.current=false;setBusy(false); }
  }
  const workspace = (
      <section className={embedded ? "revision-dialog revision-inline" : "revision-dialog"} role={embedded ? "region" : "dialog"} aria-modal={embedded ? undefined : true} aria-label="问题审阅与单项修订">
        <header><h2><WorkflowRole role={stage} size={36} /> {roleName} AI 助手</h2>{!embedded && <button className="wb-btn" disabled={busy} onClick={() => setOpen(false)}>关闭</button>}</header>
        <p>「先问助手」只核对已保存的正文。需要改稿时，请先起草，再核对是否采用。</p>
        {error && <p role="alert" className="revision-error">{error}</p>}
        {saved && <div className="revision-saved" role="status">
          <div><strong>修改已保存</strong><p>{saved} 请回到当前环节检查正文，再点页面右下角的确认按钮。</p></div>
          <button type="button" className="revision-primary" disabled={busy} onClick={() => embedded ? setSaved('') : setOpen(false)}>返回正文</button>
        </div>}
        <ReadingSplit kind="assistant" className="revision-columns">
          <aside><fieldset disabled={embedded && disabled} className="revision-controls">
            <label>告诉助手想怎么改，或想核对什么<textarea rows={3} value={instruction} disabled={busy} {...screenshot.dropProps} onPaste={screenshot.paste}
          placeholder={stage==="design" ? "例如，调整实操环节的分组方式，保留课时和验收标准。" : "例如，核对本节的关键概念和示例，保留已确认的要求。"}
          onChange={e => { setInstruction(e.target.value); setQuery(''); setError(''); setPreview(false); setProposal(null); if(candidate){setCandidate(null);setDraft(field?.text||'');} }} /></label>
            {dialogue.transcript}
            <ScreenshotAttachment screenshot={screenshot} disabled={busy} />
            <button className="wb-btn" disabled={busy || readOnly || !data || !instruction.trim()} onClick={async () => {
          if(positional&&(!matching.length||matching.length>1&&!matching.some(f=>field&&same(f.path,field.path)))){
            setQuery('');
            setError(matching.length?'多个位置都包含这一段，请先在下方选择对应正文。':
              '无法唯一定位指定段落。请一次指定一段，并核对段落序号或结尾标记。原稿已保留。');
            return;
          }
          const observation=await screenshotInput();
          await dialogue.review(instruction,{selectedField:matching.find(f=>same(f.path,selected)),fields:scoped||constrained?matching:data.fields,observation},async summary=>{
          if (wholeLesson) { await draftLesson(false,summary); return; }
          const target = scoped || constrained
            ? (matching.find(f => field && same(f.path, field.path)) || (matching.length === 1 ? matching[0] : null))
            : field;
          if (!target) {
            if (!limited && (screenshot.image || observed)) { await draftLesson(true,summary); return; }
            setQuery('');
            setError(limited ? scopeTip+'，请从下方选择对应的正文。' : matching.length ? '请从下方列表选一下要改的文字，再点「起草修改」。' : '找不到这个位置，请核对页码或题号。');
            return;
          }
          const previousDraft = field && same(target.path, field.path) && draft !== field.text ? draft : undefined;
          if (previousDraft === undefined) choose(target);
          setBusy(true); setError('');
          try {
            const result = await call('revisionSuggestV2', { path: target.path, instruction:instruction+'\n已确认的理解：'+summary, previousDraft, screenshotText: await screenshotInput() });
            setCandidate({offer:result.offer,instruction:instruction+'\n已确认的理解：'+summary});
            setDraft(result.text);setPreview(true);
            if (screenshot.image) screenshot.clear();
          } catch (e) { setError(e.message); } finally { setBusy(false); }
          });
            }}>{busy ? '正在处理…' : wholeLesson ? '起草整节修订' : '起草修改'}</button>
            <button type="button" className="wb-btn" disabled={busy || !data || (!instruction.trim() && !screenshot.image)} onClick={async () => {
          const submitted = instruction;
          const question = submitted.trim() || '请说明截图里能看清什么，结合本环节指出需要核对的地方。';
          setBusy(true); setError(''); setAsking(question); setInstruction('');
          try {
            const response = await call('revisionSuggestV2', { mode:'question', path:field?.path, instruction:question,
              screenshotText:await screenshotInput(), previousAnswer:answer?.reply });
            setTurns(prev => [...prev.slice(-9), {key,question,reply:response.reply,coverage:response.coverage}]);
            if (screenshot.image) screenshot.clear();
          } catch (e) {
            setInstruction(value => value || submitted);
            setError(e.message);
          } finally { setBusy(false); setAsking(''); }
            }}>{asking ? '正在核对…' : '先问助手'}</button>
            {readOnly && <p>本轮只审核，请点「先问助手」。</p>}
            {(asking || answer) && <div className="review-thread" aria-live="polite" ref={responseRef}>
              {visibleTurns.map(({question,reply,coverage},i) => <section key={i} aria-label="助手答复">
                <p>{question}</p>
                <strong><WorkflowRole role={stage} size={24}/> 审核答复</strong>
                {coverage && <small>已读取 {coverage.fields} 项正文 · {coverage.segments} 段 · 备课稿{coverage.preparation} · {coverage.blueprint==='ready'?'已读取确认蓝图':'未取得有效蓝图'}{coverage.pendingQuestions?.length>0?' · 第 '+coverage.pendingQuestions.join('、')+' 项仍有待核内容':''}</small>}
                {coverage?.cases && <p>已核对 {coverage.cases.total} 个计算案例，正文有完整教师答案 {coverage.cases.written} 个，仅上游有完整答案 {coverage.cases.upstream} 个{coverage.cases.conflicts?'，存在冲突 '+coverage.cases.conflicts+' 个':''}。系统复算单独列出。</p>}
                <div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{reply}</div>
              </section>)}
              {asking && <p role="status">{asking}<br/>正在核对已保存的正文和上游依据，正文保持不变…</p>}
            </div>}
            {teacherGroups.size > 0 && !wholeLesson && !limited && !readOnly && <button type="button" className="wb-btn"
          disabled={busy || !data} onClick={() => !readOnly && draftLesson()}>先处理本节全部问题</button>}
            {busy && <p role="status">正在处理，请稍候。</p>}

            <button className="wb-btn sm" disabled={busy} onClick={refresh}>重新检查已保存正文</button>
            {!lessonTranscript && <label>查找正文<input value={query} onChange={e => setQuery(e.target.value)} placeholder="输入问题中的词句或页标题" /></label>}
            {data?.alignment?.minutes && <section className="review-phase">
              <strong>蓝图安排 · 实操 {data.alignment.practice} / {data.alignment.minutes} 分钟</strong>
              {data.alignment.issues.map((item,i)=><p key={i}>{item}</p>)}
              {data.alignment.fulfilment?.map(row=><p key={row.goal} data-goal={row.goal} data-fit={row.state}>
                <strong>{row.title}</strong> · {row.reason || (row.state==='linked'
                  ? '已确认的测验或作业中有实作任务'+(row.deliveryReason?'，交付要求待核。':row.withCriteria?.length&&!row.criteriaReason?'及评价依据。':'，评价依据待核。')
                  : row.state==='missing'?'已确认的测验或作业中未找到对应实作任务。':'测验或作业的版本、内容或知识点归属待核。')}
                {row.deliveryReason && <span>{row.deliveryReason}</span>}
                {row.criteriaReason && <span>{row.criteriaReason}</span>}
              </p>)}
              {!!data.alignment.impact?.items?.length && <p>本次资料变更关联 {data.alignment.impact.items.map(u=>u.label).join('、')}。请优先复核，原稿保持不变。</p>}
              {!!data.alignment.unknown.length && <details><summary>需核对的关联（{data.alignment.unknown.length}）</summary>
                {data.alignment.unknown.map(item=><p key={item}>{item}</p>)}</details>}
            </section>}
            <details>
              <summary>查看本环节使用的蓝图依据</summary>
              {data?.evidence?.state === 'ready' ? <>
                <p>已确认蓝图 · 记录 {data.evidence.artifactId} · {data.evidence.version.slice(0, 12)}</p>
                {data.evidence.audience && <p>授课对象 · {data.evidence.audience}</p>}
                {data.evidence.goal && <p>本节目标 · {data.evidence.goal}</p>}
                {data.evidence.minutes && <p>本节用时 · {data.evidence.minutes} 分钟</p>}
                {data.maps && data.maps.version===data.evidence.version && <LessonMaps maps={data.maps}/>}
                {data.evidence.points?.map((point, index) => <p key={index}>{point.title} · {point.locator || point.teacherDesign || '回蓝图核对依据'}</p>)}
                {data.evidence.lessons?.map(lesson => <p key={lesson.session}>第 {lesson.session} 节 · {lesson.level || ''} {lesson.minutes} 分钟</p>)}
              </> : <p>{data?.evidence?.reason || '当前课程没有已确认的结构化蓝图。'}</p>}
            </details>
            {!lessonTranscript && <><h3>{pageNumber ? `第 ${pageNumber} 页可修改的文字` : numberedItem ? `第 ${numberedItem} 项可修改的文字` : '正文位置'}</h3>
            {data && !filtered.length && <p>没有找到符合条件的正文。</p>}
            <nav aria-label="正文位置">{filtered.map(f => <button key={JSON.stringify(f.path)} className="revision-location" aria-pressed={same(selected, f.path)} disabled={busy} onClick={() => choose(f)}><b>{location(f.path)}</b><small>{f.text.slice(0, 90) || '（空白）'}</small></button>)}</nav></>}
            {[...teacherGroups].map(([category, group]) => <details key={category}>
              <summary>{category}</summary>
              {group.map((finding, i) => <p key={i}>{finding.where} · {finding.detail}</p>)}
            </details>)}
            {records.length > 0 && <details><summary>后台检查记录</summary>
              {records.map((finding, i) => <p key={i}>{finding.where} · {finding.detail}</p>)}
            </details>}
          </fieldset></aside>
          <main>{(proposal||preview)?<p role="status">请核对下方差异。采用前不会修改已保存的正文。</p>:dialogue.output}
            <ScreenshotObservation text={observed} />
            {proposal ? <div data-testid="revision-batch-diff">
            <h3>{proposal.changes.length ? `整节修订建议 · ${proposal.changes.length} 处` : '本轮没有可直接采用的修改'}</h3>
            {proposal.changes.map(change => <article key={JSON.stringify(change.path)}>
              <h4>{location(change.path)}</h4>
              <div className="revision-diff"><section><b>修改前</b><pre>{change.before}</pre></section>
              <section><b>修改后</b><pre>{change.text}</pre></section></div>
            </article>)}
            {proposal.pending.length > 0 && <section><h4>仍需核对</h4>
              <ul>{proposal.pending.map((item, i) => <li key={i}>{item}</li>)}</ul></section>}
          </div> : field ? <>
            <h3>{location(field.path)}</h3>
            <p>可以接着改当前候选文字。需要新事实时，请先核对蓝图里的资料出处。</p>
            <label>候选文字（可手动修改）<textarea className="revision-editor" value={draft} disabled={busy || readOnly} onChange={e => { setCandidate(null);setDraft(e.target.value); setPreview(false); }} /></label>
            <button className="wb-btn" disabled={busy || readOnly || draft === field.text} onClick={() => setPreview(true)}>查看前后差异</button>
            {preview && <div data-testid="revision-diff"><h3>请核对本处修改</h3><div className="revision-diff"><section><b>修改前</b><pre>{field.text}</pre></section><section><b>修改后</b><pre>{draft}</pre></section></div></div>}
          </> : embedded ? children : <p>从左侧选择要修改的正文。问题提醒不会自动替你改稿。</p>}
          {lessonTranscript && <section aria-label="本节逐页文稿" className="slide-transcript">
            <h3>第 {lessonNumber} 节 · 逐页文稿</h3>
            {!data && !error && <p role="status">正在读取文稿…</p>}
            {data && !transcript.length && <p role="status">当前课件没有可读取的逐页文稿。</p>}
            {transcript.map(([n, paragraphs]) => <article key={n}>
              <h4>第 {n} 页</h4>
              {paragraphs.map(f => <button key={JSON.stringify(f.path)} type="button" disabled={busy} aria-pressed={same(selected, f.path)}
                onClick={e => { choose(f); setProposal(null); e.currentTarget.closest('main')?.scrollTo({top:0}); }}>
                <small>{f.label}</small>{f.text}
              </button>)}
            </article>)}
          </section>}
          <details><summary>本份正文修订记录（可找回原文字）</summary>{(data?.history || []).slice().reverse().map((h, i) => <article key={i}><b>{h.at} · {location(h.path)}</b><pre>{h.before}</pre><p>修改后：</p><pre>{h.after}</pre></article>)}</details>
          </main>
        </ReadingSplit>
        {(proposal?.changes.length || (!proposal && preview && field && draft !== field.text)) ? (
          <footer className="revision-actions">
            <span>采用后请返回正文复核并重新确认。</span>
            <button type="button" className="revision-primary" disabled={busy || disabled || readOnly}
              onClick={() => applyChanges(proposal
                ? { changes: proposal.changes.map(({ path, text }) => ({ path, text })) }
                : { path: selected, text: draft })}>{busy ? '保存中…' : proposal ? '采用整节修改并保存' : '采用修改并保存'}</button>
          </footer>
        ) : null}
      </section>
  );
  if (embedded) return workspace;
  return <>
    <div className="revision-banner" data-testid="revision-banner">
      <span>{data ? (teacherGroups.size ? `${teacherGroups.size} 类事项需复核` : data.checked ? '当前程序检查未发现问题，仍需老师审阅' : '本环节需人工审阅') : error || '正在读取审阅提醒…'}</span>
      <button type="button" className="wb-btn sm" disabled={disabled || busy} onClick={() => { setOpen(true); refresh(); }}><WorkflowRole role={stage} size={24} /> 和 AI 助手修改</button>
    </div>
    {open && createPortal(<div className="v2-modal-mask revision-mask">
      {workspace}
    </div>, document.body)}
  </>;
}
