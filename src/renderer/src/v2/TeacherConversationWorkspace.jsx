import LessonMaps from './LessonMaps';
import TeachingText from './TeachingText';
import useTeacherUnderstanding from './useTeacherUnderstanding';
import VisualSampleReviewPanel from './workbench/VisualSampleReviewPanel';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PreparationSourceReading, { SourceLink } from './PreparationSourceReading';
import { ScreenshotAttachment, ScreenshotObservation, useConversationScreenshot } from './ConversationScreenshot';
import blueprintEvidence from '../../../shared/blueprint-evidence';
import './teacher-conversation.css';

const { evidenceKind, evidenceLabels } = blueprintEvidence;
import WorkflowRole from './assistant/WorkflowRole';
const phaseLabels = { prep: '备课助手', blueprint: '课程蓝图助手' };
const activityNames = { explain: '讲解', demonstrate: '示范', practice: '练习', review: '复核', buffer: '机动' };
function LabExport({ manifest, refresh }) {
  const [status,setStatus]=useState('');
  async function download(){
    setStatus('正在核对确认版本…');
    try{
      const fresh=await refresh();
      const checked=fresh?.data?.labs?.find(m=>m.packageId===manifest.packageId && m.sourceRevision===manifest.sourceRevision);
      if(!checked)throw Error('蓝图或依据已变化，请刷新核对后再导出。');
      const {default:JSZip}=await import('jszip');
      const zip=new JSZip();
      zip.file('manifest.json',JSON.stringify(checked,null,2));
      const blob=await zip.generateAsync({type:'blob'});
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);link.download=checked.packageId+'-r'+checked.revision+'.zip';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      setStatus('已打包实验设计与复算基准，待 JOJO 导入验证。');
    }catch(e){setStatus(e.message);}
  }
  return <div><button className="v2-btn" type="button" disabled={status.startsWith('正在')} onClick={download}>下载 JOJO 实验任务包 ZIP</button>
    {status && <p role="status">{status}</p>}</div>;
}

export function Schedule({ schedule, changes, labs=[], refresh }) {
  const plan = schedule.teachingPlan || {};
  const points = new Map((plan.points || []).map(point => [point.id, point]));
  const materialUses = new Map();
  for (const point of points.values()) {
    const sessions = (plan.lessons || []).filter(lesson => lesson.activities.some(activity =>
      activity.pointIds?.includes(point.id))).map(lesson => lesson.session);
    for (const source of [point.source, ...(point.additionalSources || [])].filter(Boolean)) {
      if (!materialUses.has(source.materialId)) materialUses.set(source.materialId, { name: source.name || source.materialId, points: new Map() });
      materialUses.get(source.materialId).points.set(point.id, { title: point.title, sessions });
    }
  }
  return <>
    <p className="yk-conversation-muted">{schedule.schedule.length} 节 · {plan.totalMinutes || schedule.schedule.reduce((sum, row) => sum + Number(row.durationMinutes || 0), 0)} 分钟</p>
    {changes?.length>0 && <section className="yk-conversation-card"><h3>本轮修改对照</h3>
      <ul>{changes.map((change,i)=><li key={i}>{change}</li>)}</ul></section>}
    {points.size > 0 && <section className="yk-conversation-card" aria-label="知识点与依据">
      <h3>知识点与依据（{points.size} 项）</h3>
      {[...points.values()].map(point => {
        const kind = evidenceKind(point.source);
        return <details key={point.id}>
          <summary>{point.title} · {point.preparationCitation || point.additionalSources?.length ?
            (1+(point.additionalSources?.length||0))+' 条资料出处'+(point.preparationCitation?'及已确认备课原文':'')+' · 待教师核对' : evidenceLabels[kind]}</summary>
          {point.objective && <p>{point.objective}</p>}
          {[point.source, ...(point.additionalSources || [])].filter(Boolean).map(ref =>
            <div key={JSON.stringify([ref.materialId, ref.locator, ref.chunkHash])}>
              <small>{ref.name || ref.materialId} · {ref.locator}</small>
              {evidenceKind(ref) === 'excerpt' && <blockquote>{ref.excerpt}</blockquote>}
            </div>)}
          {point.preparationCitation && <div><small>备课稿 · 已确认版本 {point.preparationCitation.version.slice(0,8)}</small>
            <blockquote>{point.preparationCitation.quote}</blockquote></div>}
          {kind === 'video-page' && <p>请补充可核验的字幕、转写稿或权威文字资料。</p>}
        </details>;
      })}
    </section>}
    {materialUses.size > 0 && <details className="yk-conversation-card">
      <summary>按原素材查看使用位置</summary>
      {[...materialUses.entries()].map(([id, material]) => <details key={id}>
        <summary>{material.name}</summary>
        {[...material.points.entries()].map(([pointId, item]) => <p key={pointId}>
          {item.title} · {item.sessions.map(session => '第 ' + session + ' 节').join('、') || '尚未排课'}
        </p>)}
      </details>)}
    </details>}
    {schedule.schedule.map((row, index) => <details key={row.session} className="yk-conversation-card" open={index === 0}>
      <summary>第 {row.session} 节 · {row.content} · {row.durationMinutes} 分钟</summary>
      {row.goal && <p>本节目标　{row.goal}</p>}
      {plan.lessons?.find(l=>Number(l.session)===Number(row.session)) && <LessonMaps plan={plan} session={row.session}/>}
      {(plan.lessons?.find(l=>Number(l.session)===Number(row.session))?.activities || []).map((item, activityIndex) => <div key={activityIndex}>
        <b>{activityNames[item.kind] || item.kind} · {item.minutes} 分钟</b>
        {(item.pointIds || []).map(id => <p key={id}>{points.get(id)?.title}</p>)}
        {item.assumption && <p><strong>教学假设</strong>　{item.assumption}</p>}
        {item.evidence && <p>学员交付：{item.evidence}</p>}
        {item.teacherAnswer && <details open className="yk-teacher-answer">
          <summary>教师参考答案{item.cases?.length?' · 已按原始参数复算':''}</summary>
          {item.cases?.length?<><p>每次调用成本用总调用次数作分母，每次成功成本用成功次数作分母。</p>
            <table><thead><tr><th>成功次数</th><th>每次调用成本</th><th>每次成功成本</th></tr></thead>
              <tbody>{item.cases.map((c,i)=><tr key={i}><td>{c.successes} 次</td>
                <td>{c.costFen} 分 ÷ {c.attempts} 次 = {c.perCall} 分/次</td>
                <td>{c.perSuccess==null?'不可计算，除数不能为零':c.costFen+' 分 ÷ '+c.successes+' 次 = '+c.perSuccess+' 分/次'}</td></tr>)}</tbody></table></>:<TeachingText text={item.teacherAnswer}/>}
        </details>}
        {item.experiment && <section className="yk-lab"><h4>交互实验设计 · {item.experiment.goal}</h4>
          {Object.entries({fixed:'固定条件',variable:'可调变量',rule:'计算规则',task:'学生操作',acceptance:'验收表现'}).map(([key,label])=>
            <p key={key}><strong>{label}</strong>　{item.experiment[key]}</p>)}
          {item.experiment.engine==='cost-per-success/v1' && (labs.some(m=>m.lesson===row.session)?
            <LabExport manifest={labs.find(m=>m.lesson===row.session)} refresh={refresh}/>:
            <small>仅已确认且来源未变化的合成数据实验可导出 JOJO 任务包。</small>)}
        </section>}
      </div>)}
    </details>)}
    {plan.visualDirection && <section className="yk-conversation-card"><h3>整门课的视觉参考</h3><p>{plan.visualDirection}</p></section>}
  </>;
}

function SearchCandidates({ work, selected, onSelect, disabled }) {
  const groups = work?.searchTopics;
  if (!groups?.length && !work?.searchNote) return null;
  const sources = new Map((work?.supplements || []).map(source => [source.id, source]));
  const shown = new Set((groups || []).flatMap(topic => topic.sourceIds));
  const earlier = [...sources.values()].filter(source => !shown.has(source.id));
  const ready = groups?.filter(topic => topic.status === 'ready').length || 0;
  return <section className="yk-conversation-card" aria-label="本轮文字补料">
    <h3>本轮文字补料</h3>
    {work.searchNote && <p>{work.searchNote}</p>}
    {!!groups?.length && <p>{ready}/{groups.length} 项有可审阅正文</p>}
    {groups?.map(topic => <article key={topic.title}>
      <h4>{topic.title}</h4>
      {topic.sourceIds.length > 0 && <p>可核对 {new Set(topic.sourceIds.map(id => sources.get(id)?.url).filter(Boolean)).size} 个原文页面</p>}
      {!topic.sourceIds.length && <p>{topic.status === 'pending' ? '待搜索。' :
        topic.status === 'failed' ? '本项搜索失败，可重试。' : '未核验到相关文字正文，待补。'}</p>}
      {topic.excludedKinds?.includes('video-page') && <p>发现视频线索，未取得可核验的文字正文。</p>}
      {topic.excludedKinds?.includes('image-page') && <p>发现图解线索，仍需可核验的文字正文。</p>}
      {topic.excludedKinds?.includes('catalog') && <p>发现目录线索，仅用于核对课程范围。</p>}
      {topic.sourceIds.map(id => sources.has(id) && renderSource(sources.get(id),
        topic.historicalSourceIds?.includes(id) ? '此前已找到' : '本轮找到',
        topic.exampleSourceIds?.includes(id) ? '情境示例' : ''))}
      {!!topic.relatedReadings?.length && <details><summary>可继续查阅的课程背景材料</summary>
        <p>以下原文与课程有关，这一知识点的具体依据仍待补充。</p>
        {topic.relatedReadings.map(source => <div key={source.url}><SourceLink sourceUrl={source.url}>{source.title}</SourceLink>
          <blockquote>{source.excerpt}</blockquote></div>)}
      </details>}
    </article>)}
    {earlier.length > 0 && <details><summary>此前可审阅的文字资料（{earlier.length}）</summary>
      {earlier.map(source => renderSource(source, '此前已找到'))}
    </details>}
  </section>;

  function renderSource(source, origin, kind) {
    return <details key={source.id} open>
          <summary>{source.title}</summary>
          <p>{origin}{kind && ' · ' + kind} · {source.publisher} · <SourceLink sourceUrl={source.url}>打开原文</SourceLink></p>
          {/预案|工作方案/.test(source.title) && <p>预案原文供教师核对。请按学段选择适合学生的内容，区分学生与工作人员的职责。</p>}
          <blockquote style={{ whiteSpace: 'pre-line' }}>{source.excerpt}</blockquote>
          {source.useNote && <p>使用说明：{source.useNote}</p>}
          {!disabled && <label><input type="checkbox" checked={selected.includes(source.id)}
            onChange={event => onSelect(source.id, event.target.checked)} /> 采用这条文字资料</label>}
        </details>;
  }
}

function SkillPreview({skill,confirmed}) {
  if(!skill)return null;
  const labels={discipline:'学科',level:'学段',prerequisites:'先修要求',depth:'教学深度',notation:'术语与符号',method:'教学方法',misconception:'典型误区',correction:'纠错活动',assessment:'验收表现'};
  return <details className="yk-conversation-card" open={!confirmed}>
    <summary>本课教学要求 · {confirmed?'已确认':'随备课稿确认'} · {skill.revision.slice(0,8)}</summary>
    {Object.entries(labels).map(([key,label])=>skill[key] && <p key={key}><strong>{label}　</strong>{skill[key]}</p>)}
    {!confirmed && <small>请核对助手提炼的建议。需要调整时，直接告诉左侧助手。</small>}
  </details>;
}

function Preparation({ draft, result, onAdopt, adoptExercise, confirmed, onSelectCourse, selectedSources, onSelectSource }) {
  const exercise = confirmed ? draft.exercise : result?.candidate;
  const work = confirmed ? draft.plan : result?.work;
  const decisions = work?.deliverables;
  const sources = work?.supplements || [];
  return <>
    {work?.course && <section className="yk-conversation-card">
      <h3>已选课程</h3>
      <p><b>{work.course.code} · {work.course.title}</b></p>
      <p>{draft.audience}{draft.hoursPerSession > 0 && draft.minutesPerHour > 0 &&
        ' · 每节 ' + draft.hoursPerSession * draft.minutesPerHour + ' 分钟'}</p>
      <details><summary>{work.directoryUse || confirmed ? '已采用目录作为范围依据' : '目录范围依据待确认'}</summary>
        <p><SourceLink {...work.course}>{work.course.name}</SourceLink> · {work.course.locator}</p><blockquote>{work.course.excerpt}</blockquote>
      </details>
      {decisions && Object.keys(decisions).length > 0 && <p>交付要求 · {[
        decisions.schedule && decisions.schedule + ' 份进度表', decisions.design && decisions.design + ' 份教学设计',
        decisions.ppt && decisions.ppt + ' 节课件',
      ].filter(Boolean).join('、')}</p>}
    </section>}
    {work?.goals?.length > 0 && <section className="yk-conversation-card"><h3>{confirmed ? '已确认的学习目标' : '各学段学习目标草案'}</h3>
      {work.goals.map(item => <p key={item.level}><b>{item.level} </b>{item.goal}</p>)}
    </section>}
    {sources.length > 0 && (confirmed || (!result?.work?.searchTopics?.length && !result?.work?.searchNote)) && <section className="yk-conversation-card"><h3>{confirmed ? '已采用的补充来源' : '补充来源待审核'}</h3>
      {sources.map(source => <details key={source.id}><summary>{source.title}</summary>
        <p>{source.publisher} · <SourceLink sourceUrl={source.url}>打开原文</SourceLink></p>
        <blockquote>{source.excerpt}</blockquote>
        {!confirmed && <label><input type="checkbox" checked={selectedSources.includes(source.id)}
          onChange={event => onSelectSource(source.id, event.target.checked)} /> 采用这条来源的原文摘录</label>}
      </details>)}
    </section>}
    <section className="yk-conversation-card">
      <h3>课程对象与目标</h3>
      <p>{draft.audience || '授课对象待确认'}</p>{!work?.goals?.length && <p>{draft.goal || '学习目标待确认'}</p>}
      <p>{draft.totalHours && draft.minutesPerHour
        ? draft.totalHours + ' 学时 · 每学时 ' + draft.minutesPerHour + ' 分钟'
        : '总学时与每学时分钟数待确认'}</p>
      {draft.boundaries && <p>{draft.boundaries}</p>}
    </section>
    {result?.catalog && <section className="yk-conversation-card"><h3>同时覆盖小学、初中、高中的课程</h3>
      {result.catalog.map((row, index) => <details key={index}><summary>{row.code} · {row.title}</summary>
        <p><SourceLink {...row}>{row.name}</SourceLink> · {row.locator}</p><blockquote>{row.excerpt}</blockquote>
        {onSelectCourse && <button type="button" className="v2-btn" onClick={() => onSelectCourse(row)}>选用 {row.code}</button>}
      </details>)}
      {!result.catalog.length && <p>已读目录没有对应条目。</p>}
    </section>}
    {result?.sources?.length > 0 && <section className="yk-conversation-card"><h3>用于本轮讨论的资料</h3><ul>
      {result.sources.map(source => <li key={source.id}>{source.name}</li>)}</ul></section>}
    {(result?.points || draft.knowledgePoints)?.length > 0 && <section className="yk-conversation-card"><h3>知识点与出处</h3>
      {(result?.points || draft.knowledgePoints).map((point, index) => <details key={index}><summary>{point.title}</summary>
        <blockquote>{point.excerpt || point.source?.excerpt}</blockquote></details>)}
    </section>}
    {result?.questions?.length > 0 && <section className="yk-conversation-card"><h3>请老师确认</h3><ul>
      {result.questions.map(question => <li key={question}>{question}</li>)}</ul></section>}
    {exercise && <section className="yk-conversation-card"><h3>{confirmed ? '已采用课堂练习' : '补料候选'}</h3>
      <details><summary>{exercise.title}</summary><p style={{ whiteSpace: 'pre-wrap' }}>{exercise.text}</p><blockquote>{exercise.source.excerpt}</blockquote></details>
      {!confirmed && <label><input type="checkbox" checked={adoptExercise} onChange={e => onAdopt(e.target.checked)} /> 采用这份练习</label>}
    </section>}
  </>;
}

import ResearchBlueprint from './ResearchBlueprint';

export default function TeacherConversationWorkspace(props) {
  if (props.phase === 'blueprint' && props.researchDispatch) {
    return <ResearchBlueprint key={props.notebookId} dispatch={props.researchDispatch} deliver={props.deliveryDispatch} />;
  }
  return <StandardConversation {...props} />;
}

function StandardConversation({ api, notebookId, phase, materials = [], attachment, attachmentRevision, onNext, onConfirmed, taskPanel, onTask, canImprove }) {
  const [state, setState] = useState(null);
  const [message, setMessage] = useState('');
  const screenshot = useConversationScreenshot(api);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [exerciseTurn, setExerciseTurn] = useState(null);
  const [selectedSources, setSelectedSources] = useState([]);
  const [task,setTask]=useState(null);
  const tasks=[
    ['add','核查资料来源',/^(?:请|帮我|请帮我)?(?:核查|检查|核对|审查)(?:一下)?(?:资料来源|上传的资料|资料|来源)$/, '我会对照课程目标检查资料，指出缺失或不相关的内容。排除资料由您决定。'],
    ['classify','管理文件',/^(?:请|帮我)?(?:管理文件|查看文件详情|查看资料来源)$/, '请在右侧查看原文和来源。资料用途可直接和我讨论。'],
    ...(canImprove?[['improve','把讲稿讲明白',/^(?:请|帮我|请帮我)?(?:把讲稿讲明白|改进讲稿|优化讲稿)$/, '先选讲稿和听众，右侧会展示改进稿，您核对后再采用。']]:[]),
    ['impact','查找历史版本',/^(?:请|帮我|请帮我)?(?:找回|查看|恢复|查找)(?:资料的?|备课资料的?)?(?:历史版本|上一版|旧版本)$/, '请在右侧核对版本和影响范围，只有您确认恢复后才会改变当前资料。']
  ];
  function openTask(key,request=''){
    onTask(key);
    setTask(key?{key,request}:null);
    if(request)setMessage('');
  }
  useEffect(()=>{if(resultBody.current)resultBody.current.scrollTop=0;if(chat.current)chat.current.scrollTop=chat.current.scrollHeight;},[task]);
  const [readingPanel, setReadingPanel] = useState(null);
  const [readingRevision, setReadingRevision] = useState(0);
  const readingChanged = useCallback(() => setReadingRevision(value => value + 1), []);
  const useReading = phase === 'prep' && window.__YUKE_WEB__ && typeof api?.startPreparationSourcesV2 === 'function';
  const active = useRef(true);
  const chat = useRef(null);
  const grid = useRef(null);
  const [split,setSplit]=useState(38);
  const prep=phase==='prep';
  function resize(event){
    const box=grid.current.getBoundingClientRect();
    setSplit(Math.max(27,Math.min(70,Math.round((event.clientX-box.left)/box.width*100))));
  }
  const resultBody = useRef(null);
  const lastDelivery = useRef(null);
  const base = { notebookId, phase };
  const teacher = phaseLabels[phase];
  const latest = state?.turns.at(-1);
  const working = latest?.status === 'running';
  const current = selected == null ? state?.turns.findLast(turn => turn.status === 'ready') : state?.turns.find(turn => turn.id === selected);
  const result = current?.result;
  const earlierBody = phase==='prep' && current && state?.turns.slice(0,state.turns.indexOf(current))
    .findLast(row=>row.status==='ready' && row.result?.materialDraft)?.result.materialDraft;
  const confirmed = current?.confirmedId != null && current.confirmedId === state?.confirmed?.id;
  const useConfirmed = state?.confirmed && (confirmed || !current);
  const draft = useConfirmed ? state.confirmed.content.preparationHandoff : result?.draft;
  const schedule = useConfirmed ? state.confirmed.content : result?.schedule;
  const searchWork = phase === 'prep' && !useConfirmed ? result?.work : null;
  const selectSource = (id, checked) => setSelectedSources(prior =>
    checked ? [...new Set([...prior, id])] : prior.filter(value => value !== id));
  const unreadVideo = schedule?.teachingPlan?.points?.some(point => evidenceKind(point.source) === 'video-page');
  const incomplete = phase==='prep' && current?.missingDelivery?.length>0 && !current.confirmedId;
  const allowConfirm = !incomplete && !unreadVideo && !busy && !working && !confirmed && current?.current && current?.id === latest?.id &&
    (phase === 'prep' ? draft?.goal && draft?.audience && draft?.boundaries && draft.totalHours > 0 && draft.minutesPerHour > 0 &&
      (!result?.work || (result.work.directoryUse && result.work.levels.length * draft.hoursPerSession === draft.totalHours)) : schedule);
  const phaseReady = phase === 'prep' || state?.prepReady;
  const delivery = !state ? null : JSON.stringify([notebookId, phase, current?.id, useConfirmed ? state.confirmed.id : null]);
  useLayoutEffect(() => {
    if (!delivery) return;
    const previous = lastDelivery.current;
    lastDelivery.current = delivery;
    const body = resultBody.current;
    if (previous === null || previous === delivery || !body) return;
    body.scrollTop = 0;


  }, [delivery]);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const r = await api.getTeacherConversationV2({ notebookId, phase });
        if (!r?.success) throw Error(r?.error || '对话暂未读取，请刷新。');
        if (alive) { setState(r.data); setReadError(''); }
      } catch (e) { if (alive) setReadError(e.message); }
    };
    refresh();
    const timer = working || busy === 'send' ? setInterval(refresh, 3000) : null;
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [api, notebookId, phase, attachmentRevision, readingRevision, working, busy]);
  useEffect(() => {
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [state, busy]);

  const dialogue=useTeacherUnderstanding(api,{notebookId,stage:phase},[state?.revision,state?.stamp],message, setMessage);
  const preview=selected==null && dialogue.preview;
  const status=working ? latest?.progress || (prep?'正在生成备课稿…':'正在生成课程蓝图…') : busy==='send' ?
    screenshot.reading ? '正在读取截图…' : dialogue.working ? '正在处理本轮要求…' : '正在提交本轮要求…' : '';
  useLayoutEffect(()=>{
    if(chat.current) chat.current.scrollTop=chat.current.scrollHeight;
  },[prep,dialogue.turns,status]);
  useLayoutEffect(()=>{
    if(preview && resultBody.current) resultBody.current.scrollTop=0;
  },[preview]);
  const missingTemplates = prep && current?.status === 'ready' && !result?.resources?.length &&
    /卡片模[版板]/.test(current.message) && !result?.materialDraft;
  const recoverable = missingTemplates && current.message.includes('\n已确认的理解：');
  const restoreTemplates = () => send(current.message, null, false, undefined, current);
  const send = async (text, retry, includeImage = false, understood, restore) => {
    const attach = includeImage && screenshot.image;
    const outgoing = text.trim() || (attach ? '先说明截图里能看清什么，再结合当前课程整理一份可审阅的草案。' : '');
    if (!state || !outgoing || busy || !phaseReady) return;
    setBusy('send'); setError(''); setSelected(null);
    try {
      const screenshotText = retry?.screenshotText || (attach ? await screenshot.read(notebookId) : undefined);
      if (!restore && !retry && !understood) {
        await dialogue.review(outgoing,{screenshotText,current:prep ? (current?.result || draft) : schedule, recentRequest:current?.message},summary=>send(text,retry,includeImage,summary));
        return;
      }
      const response = await api.sendTeacherConversationV2({
        ...base, message: restore ? restore.message : retry ? retry.message : outgoing+'\n已确认的理解：'+understood, screenshotText:restore?.screenshotText || screenshotText, key: restore ? 'restore-templates-'+restore.id+'-'+state.revision : retry?.key || crypto.randomUUID(), expectedRevision: state.revision, expectedStamp: state.stamp,
      });
      if (!response?.success) throw Error(response?.error || '本轮未完成，请重试。');
      if (active.current) { dialogue.clearPreview(); setState(response.data); if (restore && missingTemplates) setMessage(draftText => draftText === message ? '' : draftText); if (attach) screenshot.clear(); }
    } catch (e) {
      if (active.current) {
        setError(e.message);
        const reread = await api.getTeacherConversationV2(base).catch(() => null);
        if (active.current && reread?.success) setState(reread.data);
      }
    } finally { if (active.current) setBusy(null); }
  };

  const review=prep && selected==null && state?.purposeReview;
  const [proposed,setProposed]=useState(null);
  const [editingUse,setEditingUse]=useState(false);
  const reviewKey=JSON.stringify([state?.revision,state?.stamp,review?.scheduleFingerprint]);
  const useRows=proposed?.key===reviewKey ? proposed.rows : review?.rows;
  const purposeVisible=!!(!task && useRows?.length && !working && !dialogue.pendingSummary && (allowConfirm || review.canRevise || busy==='purpose' || busy==='confirm'));
  const needReview=purposeVisible && (review.renew || !review.ready || (!confirmed && review.rows.some(r=>!r.tags.length)) || proposed?.key===reviewKey || editingUse);
  const canUse=useRows?.every(row=>row.purposes.length) && useRows.some(row=>row.canTeach && row.purposes.includes('content'));
  const names={content:'教学正文',example:'课堂案例',boundary:'教学边界',style:'视觉参考',outcome:'教学成效'};
  useEffect(()=>{setProposed(null);setEditingUse(false);},[reviewKey]);
  async function suggestUse(note=''){
    if(!review || busy) return;
    setBusy('purpose');setError('');
    try{
      const rows=[];
      for(let i=0;i<useRows.length;i+=20){
        const batch=useRows.slice(i,i+20);
        const request=['按本课目标判断资料用途，保留未要求修改的已有用途。可复算的课堂数据可同时作为教学正文和案例，合成数据不能作为成效。',
          draft?.goal, draft?.boundaries, '教师补充：'+note].join('\n');
        const r=await api.draftMaterialClassificationV2({notebookId,request:request.slice(0,4000),materialIds:batch.map(m=>m.id),
          expectedFingerprint:review.basis,expectedScheduleFingerprint:review.scheduleFingerprint});
        if(!r?.success || r.data.expectedFingerprint!==review.basis || r.data.scheduleFingerprint!==review.scheduleFingerprint) throw Error(r?.error||'资料或课表已更改，请重新核对。');
        for(const row of batch){
          const pick=r.data.suggestions.find(x=>String(x.materialId)===String(row.id));
          if(!pick) throw Error('部分资料没有判断结果，原用途已保留。');
          if(!note && row.tags.length){ rows.push(row);continue; }
          const purposes=pick.purposes.filter(t=>(row.canTeach||t!=='content')&&(!row.background||['example','style'].includes(t)));
          rows.push({...row,purposes,reason:pick.reason});
        }
      }
      if(active.current){
        setProposed({key:reviewKey,rows,note});setEditingUse(false);
        if(note) setMessage(m=>m.trim()===note?'':m);
      }
    }catch(e){setError(e.message);}finally{setBusy(null);}
  }
  const approve = async () => {
    if (busy || (!allowConfirm && !review?.canRevise) || (needReview && (!canUse || editingUse))) return;
    setBusy('confirm'); setError('');
    try {
      const response = await api.confirmTeacherConversationV2({ ...base, turnId: current.id, expectedStamp: state.stamp,
        ...(needReview?{purposeDecision:{basis:review.basis,scheduleFingerprint:review.scheduleFingerprint,
          rows:useRows.map(({id,purposes})=>({id,purposes}))}}:{}),
        adoptExercise: exerciseTurn === current.id, supplementIds: selectedSources });
      if (!response?.success) throw Error(response?.error || '确认未完成，请重试。');
      if (active.current) setState(response.data);
      if (active.current) await onConfirmed?.(response.data?.confirmed);
    } catch (e) { if (active.current) setError(e.message); }
    finally { if (active.current) setBusy(null); }
  };

  return <div ref={grid} className="yk-conversation-grid yk-prep-workspace" style={{"--prep-left":split+"%"}}>
    <section className="yk-conversation-pane" aria-label={teacher}>
      <header><h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><WorkflowRole role={phase === 'prep' ? 'material' : 'schedule'} />{teacher}</h2>
        {taskPanel && <button type="button" className="v2-btn" disabled={!!busy || working || editingUse} onClick={()=>openTask(task?.key==='help'?null:'help')}>助手能做什么</button>}</header>
      <div className="yk-conversation-scroll" ref={chat} role="log" aria-label="对话">
        {!prep && state && !phaseReady && state.turns.length>0 && <p className="assistant-bubble" role="status">请回到备课空间，在左侧对话确认最新资料用途和备课稿。已保存的原文无需重新上传。</p>}
        {state?.turns.length === 0 && <p className="assistant-bubble">{phase === 'prep'
          ? '先把资料和这次想教的内容发给我。我们一起核对授课对象、学习目标、课时和知识点。'
          : phaseReady ? '请告诉我课次安排或要保留的练习。长资料会分批整理，逐节起草后，你可以在右侧核对整课蓝图。' : '请先在备课空间确认使用的资料、课程目标和课时，再生成蓝图。'}</p>}
        {state?.turns.map(turn => <React.Fragment key={turn.id}>
          <p className="teacher-bubble">{turn.message}{turn.screenshotText && <small> · 截图</small>}</p>
          {turn.result?.reply && <div className="assistant-bubble">{<WorkflowRole role={prep?"material":"schedule"} size={28}/>} <TeachingText text={turn.missingDelivery?.length ? '这轮未保存完整内容，请核对右侧缺项。' : turn.result.reply}/></div>}
          {turn.status === 'failed' && <div className="assistant-bubble">
            <p>{turn.error} {current ? '上一份交付仍可查看。' : phase === 'blueprint' ? '如果只是生成中断，可点「重试这轮」继续。' : '可在修正要求后重试。'}</p>
            {turn === latest && turn.current && <button className="v2-btn" disabled={busy} onClick={() => send(turn.message, turn)}>重试这轮</button>}
            {turn.jobId && <small>任务 #{turn.jobId}</small>}
          </div>}
        </React.Fragment>)}
        {(busy === 'send' || working) && <p role="status" className="assistant-bubble">{screenshot.reading ? '正在识别截图…' : latest?.progress || (current ? '正在处理这轮，右侧保留上一份交付。' : '正在处理这轮…')}</p>}
        {dialogue.turns.map((t,i)=><div key={i} className={t.role==='老师'?'teacher-bubble':'assistant-bubble'}>
          {t.role!=='老师' && <WorkflowRole role={prep?"material":"schedule"} size={28}/>} <strong>{t.role}</strong>{t.role==='老师'?<div>{t.text}</div>:<TeachingText text={t.text}/>}</div>)}
        {purposeVisible && <div className="assistant-bubble">
          <WorkflowRole role="material" size={28}/> <strong>备课助手 · 核对资料用途</strong>
          {review.canRevise && needReview && <p>资料用途需要同步。我会保留已确认的备课正文，只更新资料用途和交接版本。下游内容需重新核对。</p>}
          {proposed?.key===reviewKey && proposed.note && <p>按您的说明重新核对了用途：{proposed.note}</p>}
          <details open={!!needReview}><summary>{useRows.length} 份资料的用途和理由</summary><ul>{useRows.map(row=><li key={row.id}><strong>{row.name}</strong> · {row.purposes.map(t=>names[t]).join('、')||'待明确'}<br/>{row.reason}</li>)}</ul></details>
          {busy==='purpose'?<p role="status">正在分批核对资料和教学目标…</p>:<>
            {!canUse && <p>{useRows.some(r=>r.canTeach)?'请先明确哪些资料可以支撑教学正文，再交给蓝图。':'尚无可核对的教学正文，请在下方添加文字资料。'}</p>}
            {editingUse?<><p>请在下方说明哪份资料怎样用，我会重新判断，等您确认。</p>
              <button type="button" className="v2-btn" onClick={()=>setEditingUse(false)}>返回备课讨论</button></>:<>
              {!canUse && useRows.some(r=>r.canTeach) && <button type="button" disabled={!!busy} className="v2-btn" onClick={()=>suggestUse()}>请助手判断用途</button>}
              <button type="button" className="v2-btn" disabled={!!busy} onClick={()=>setEditingUse(true)}>和助手调整用途</button>
              {needReview && canUse && <button type="button" className="v2-btn v2-btn-primary" disabled={!!busy} onClick={approve}>{review.canRevise?'同意用途，保留正文并更新交接':'同意用途并确认备课稿'}</button>}
            </>}
          </>}
        </div>}
        {review?.mismatch && !review.renew && confirmed && <p className="assistant-bubble">资料内容或范围已有变化。请告诉我哪些内容需要更新，重新核对后再交接。</p>}
        {task?.request && <p className="teacher-bubble">{task.request}</p>}
        {task && <div className="assistant-bubble"><strong>备课助手</strong>
          {task.key==='help'?<><p>发来资料和教学目标，我会建议每份资料怎么用，等您确认后再交给蓝图。也可以直接告诉我想做哪件事。</p>
            {tasks.map(([key,title])=><button key={key} className="v2-btn" type="button" onClick={()=>openTask(key,title)}>{title}</button>)}</>:
            <p>{tasks.find(t=>t[0]===task.key)?.[3]}</p>}
        </div>}
      </div>
      {(error || readError) && <p role="alert" className="yk-conversation-error">{error || readError}</p>}

      <form className="yk-conversation-compose" onSubmit={event => { event.preventDefault();
        if(purposeVisible && !editingUse && !screenshot.image && /^(?:请|帮我|请帮我)?(?:调整|修改|重新判断|重新核对)(?:一下)?(?:资料|素材)用途/.test(message.trim())){suggestUse(message.trim());return;}
        if(taskPanel && !editingUse && !screenshot.image){
          const match=tasks.find(([,title,pattern])=>title===message.trim() || pattern.test(message.trim().replace(/[！。!]+$/,'')));
          if(match){openTask(match[0],message.trim());return;}
        }
        if(task)setTask(null);
        if(editingUse && purposeVisible) { if(message.trim()) suggestUse(message.trim()); return; }
        if (recoverable && current.id === latest?.id && !dialogue.pendingSummary && !dialogue.turns.length &&
            !screenshot.image && /^(可以|同意|确认生成|开始生成)[。！!]?$/u.test(message.trim())) restoreTemplates();
        else send(message, null, true); }}>
        <textarea aria-label="给助手的消息" value={message} maxLength={1800} {...(!busy && screenshot.dropProps)} onPaste={busy ? undefined : screenshot.paste} onChange={event => setMessage(event.target.value)}
          placeholder={editingUse?'例如：第一份用于讲解和练习，第二份只参考样式':phase === 'prep' ? '例如：面向初中，2 学时，每学时 45 分钟' : '例如：第一节给小组练习留 20 分钟'} />
        <ScreenshotAttachment screenshot={screenshot} disabled={Boolean(busy) || working} />
        <small style={{display:"block",lineHeight:1.5}}>可以直接提问，也可以说“带我梳理”或“先别改，讨论一下”。</small>
        <div>{useReading ? <PreparationSourceReading api={api} notebookId={notebookId} panel={readingPanel} onChange={readingChanged} /> : attachment}
          <button className="v2-btn v2-btn-primary" disabled={!state || (!message.trim() && !screenshot.image) || busy || working || !phaseReady} type="submit">发送</button></div>
      </form>
    </section>
    {<div className="yk-prep-divider" role="separator" aria-orientation="vertical" aria-label="调整对话与预览宽度" aria-valuemin={27} aria-valuemax={70} aria-valuenow={split} tabIndex={0}
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);resize(e);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))resize(e);}}
      onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();setSplit(e.key==='Home'?27:e.key==='End'?70:Math.max(27,Math.min(70,split+(e.key==='ArrowLeft'?-2:2))));}}}/>}
    <section className="yk-conversation-pane yk-conversation-result" aria-label="本轮交付">
      <header><h2>{tasks.find(t=>t[0]===task?.key)?.[1] || (phase === 'prep' ? '备课稿' : '教学进度表')}</h2>
        {task && <button type="button" className="v2-btn" onClick={()=>openTask(null)}>返回备课稿</button>}
        {!task && state?.turns.some(turn => turn.result) && <select aria-label="查看各轮交付" value={selected ?? ''} onChange={e => setSelected(e.target.value ? Number(e.target.value) : null)}>
          <option value="">最新交付</option>
          {state.turns.filter(turn => turn.result).map((turn, i) => <option key={turn.id} value={turn.id}>第 {i + 1} 轮{turn.confirmedId ? ' · 确认稿' : ''}</option>)}
        </select>}
      </header>
      <div className="yk-conversation-scroll" ref={resultBody} style={{overflowAnchor:'none'}}>
        {task && task.key!=='help' && <div className="yk-conversation-legacy-tools">{taskPanel()}</div>}
        <div hidden={!!task && task.key!=='help'}>
        {status && <p role="status"  className="yk-prep-progress">{status}</p>}
        {latest?.status==='failed' && selected==null && <p role="alert">本轮未更新。{latest.error} 请在左侧重试这轮。</p>}
        {incomplete && current?.id===latest?.id && <section className="yk-conversation-card" role="alert">
          <h3>上次备课稿未完整保存</h3>
          <p>缺少{current.missingDelivery.map(item=>item.split(' ')[0]).join('、')}。原资料和上一稿已保留。</p>
          {current.current && current.id===latest?.id && !dialogue.pendingSummary && !message.trim() &&
            <button type="button" className="v2-btn v2-btn-primary" disabled={!!busy||working||dialogue.working}
              onClick={()=>send(current.message,null,false,undefined,current)}>按原要求补生成备课稿</button>}
        </section>}
        {preview && <section className="yk-prep-preview" aria-label="本轮预览"><h3>{preview.kind==='edit'?'助手对本轮要求的理解':'本轮回复'}</h3><TeachingText text={preview.text}/>
          {dialogue.pendingSummary && dialogue.pendingSummary!==preview.text && <p><strong>待采用的要求</strong><br/>{dialogue.pendingSummary}</p>}
          {dialogue.contextDetails}{dialogue.canAccept && <button className="v2-btn v2-btn-primary" disabled={!!busy||working||dialogue.working} onClick={dialogue.accept}>理解正确，更新草稿</button>}</section>}
         {confirmed && current?.handoff && <details><summary>已确认的环节交接</summary>
          <p>交给{current.handoff.nextStage==='blueprint'?'课程蓝图':'教学设计'} · 确认版本 {current.handoff.targetVersion.slice(0,8)}</p>
          {current.handoff.upstream && <p>依据备课稿版本 {current.handoff.upstream.version.slice(0,8)}</p>}</details>}
        <SkillPreview skill={prep ? draft?.teachingSkill : schedule?.teachingPlan?.teachingSkill} confirmed={!prep || useConfirmed || Boolean(current?.confirmedId)} />
        {prep && result?.resources?.length > 0 && <section className="yk-conversation-card"><h3>本轮生成的模板与素材</h3>
          {result.resources.map((r,i)=><details key={i}><summary>{r.kind} · {r.title}</summary><TeachingText text={r.text}/></details>)}</section>}
        {missingTemplates &&
          <section className="yk-conversation-card"><p>这轮记录中没有保存模板正文。</p><button type="button" className="v2-btn" disabled={busy || working}
            onClick={()=>recoverable ? restoreTemplates() : send(current.message)}>{recoverable ? '按已确认要求生成模板' : '重新准备模板'}</button></section>}
        {prep && materials.length>0 && <section className="yk-conversation-card"><h3>备课素材预览</h3>
          {materials.map(m=><details key={m.id}><summary>{m.generatedPrepKind || (m.webProvenance?'补充来源':'原素材')} · {m.fileName}</summary>
            <p style={{whiteSpace:'pre-wrap',maxHeight:340,overflow:'auto'}}>{m.text || '此资料尚无可读取的正文。'}</p></details>)}</section>}
        {prep && !result?.resources?.length && (result?.materialDraft || (useConfirmed && draft?.materialDraft)) && <section className="yk-conversation-card"><h3>本轮备课内容</h3><TeachingText text={result?.materialDraft || draft.materialDraft}/></section>}
        {prep && current?.omittedEquations?.length>0 && <section className="yk-conversation-card" role="alert">
          <h3>上一稿有以下算式，本稿未找到</h3>
          <p>以下算式未写入本稿，仅供对照。</p>
          <ul>{current.omittedEquations.map(eq=><li key={eq}>{eq}</li>)}</ul>
        </section>}
        {earlierBody && result?.materialDraft && earlierBody!==result.materialDraft &&
          <details className="yk-conversation-card"><summary>对照上一版备课正文</summary>
            <TeachingText text={earlierBody}/>
          </details>}
        <details key={preview ? 'focus' : current?.id} open={!(prep && (preview || result?.materialDraft || draft?.materialDraft))}>
          <summary>{prep?'查看完整备课稿与资料':'查看蓝图与资料'}</summary>
        <SearchCandidates work={searchWork} selected={selectedSources} onSelect={selectSource} disabled={Boolean(busy) || working} />
        {useReading && (searchWork?.searchTopics?.length ? <details>
          <summary>查看历史资料与读取进度</summary><div ref={setReadingPanel} />
        </details> : <div ref={setReadingPanel} />)}
        {!prep && <ScreenshotObservation text={current?.screenshotText || (selected==null && state?.turns.findLast(turn=>turn.status==='ready' && turn.current && turn.screenshotText)?.screenshotText)}/>}
        {useConfirmed && <p className="yk-conversation-state">已确认 · 版本 {state.confirmed.id}</p>}
        {!useConfirmed && result && <p className="yk-conversation-state">{current.confirmedId ? '历史确认稿' : current.current ? '待教师确认' : '依据已变化，请重新起草'}</p>}
        {phase === 'prep' && draft ? <Preparation draft={draft} result={result} confirmed={useConfirmed}
          onSelectCourse={!confirmed && !busy && !working ? row => send('选择 ' + row.code + '《' + row.title + '》' + row.name) : null}
          selectedSources={selectedSources} onSelectSource={selectSource}
          adoptExercise={exerciseTurn === current?.id} onAdopt={on => setExerciseTurn(on ? current.id : null)} /> : schedule?.schedule?.length ?
          <><Schedule schedule={schedule} changes={result?.changes} labs={useConfirmed?state?.labs:[]} refresh={()=>api.getTeacherConversationV2(base)} />{selected == null && <VisualSampleReviewPanel api={api} notebookId={notebookId} mode="direction" revision={state?.confirmed?.id || current?.id} />}</> : !preview && <p className="yk-conversation-muted">发送要求后，这里会显示交付稿。</p>}
        </details>
        </div>
      </div>
      <footer hidden={!!task && task.key!=='help'}>
        {unreadVideo && <p role="status">有知识点只引用了视频网页。请回备课空间补足文字依据，再确认蓝图。</p>}
        {allowConfirm && !task && !needReview && !(preview && dialogue.pendingSummary) && <button className="v2-btn v2-btn-primary" onClick={approve}>{phase === 'prep' ? '确认备课稿' : '确认蓝图'}</button>}
        {!task && useConfirmed && onNext && (phase === 'blueprint' || (state.prepReady && !needReview && !review?.renew)) &&
          <button className="v2-btn v2-btn-primary" disabled={!!busy} onClick={async () => { setBusy('next'); setError(''); try { await onNext(state.confirmed); } catch (e) { if (active.current) setError(e.message); } finally { if (active.current) setBusy(null); } }}>{phase === 'prep' ? '交给课程蓝图' : '进入教学设计'}</button>}
      </footer>
    </section>
  </div>;
}
