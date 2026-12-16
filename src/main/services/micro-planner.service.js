'use strict';
// Course-bound planning. Model candidates are separate from teaching artifacts.
const crypto = require('crypto');
const { version, fields } = require('./artifact-revision.service');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const SOURCE_TYPES = { design_doc: '教学设计', ppt_outline: '课件', lecture_final: '讲稿' };
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const latest = list => [...list].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt) || Number(b.id) - Number(a.id))[0];
function text(value, label, limit = 8000) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error(`${label}为空或超过${limit}字`);
  return value.trim();
}
async function read(db, p, snapshot = null) {
  const notebookId = Number(p.notebookId), lessonNumber = Number(p.lessonNumber);
  if (!Number.isSafeInteger(notebookId) || notebookId <= 0 || !Number.isInteger(lessonNumber) || lessonNumber < 1) throw new Error('请先选择课程和课次');
  const notebook = snapshot?.notebook || await db.getNotebookById(notebookId);
  if (!notebook) throw new Error('课程不存在或无权访问');
  const artifacts = (snapshot?.artifacts || await db.getArtifactsByNotebook(notebookId)).filter(a => a.status !== 'deleted');
  const inLesson = artifacts.filter(a => Number(getArtifactLessonNumber(a)) === lessonNumber);
  const sources = Object.entries(SOURCE_TYPES).map(([type, label]) => {
    const a = latest(inLesson.filter(x => x.type === type));
    const usable = Boolean(a && a.confirmed === true && a.status === 'confirmed' && !a.dirty);
    return { type, label, id: a?.id || null, version: a ? version(a) : null, usable,
      title: a?.title || label, state: !a ? '尚未生成' : a.dirty ? '上游已改，需重新确认' : usable ? '已确认' : '待确认',
      content: usable ? a.content : null };
  });
  let blueprint = null;
  let blueprintError = '';
  try {
    blueprint = require('./teaching-plan-contract.service').readLessonBlueprint(artifacts, notebook.courseMaterials || [], lessonNumber);
  } catch (error) {
    if (!error.code) throw error;
    blueprintError = error.message;
  }
  if (blueprint || blueprintError) {
    sources.unshift({ type: 'schedule_table', label: '课程蓝图', id: blueprint?.artifact.id || null,
      version: blueprint?.version || null, usable: Boolean(blueprint), title: '本节知识点与教学活动',
      state: blueprintError || '已确认', content: blueprint?.lesson || null });
  }
  const target = latest(inLesson.filter(a => a.type === 'video_prompt')) || null;
  const session = latest(inLesson.filter(a => a.type === 'micro_planner_session')) || null;
  const sourceVersion = hash(sources.map(({ type, id, version: v, usable }) => [type, id, v, usable]));
  const clip = latest(inLesson.filter(a=>a.type==='micro_planner_clip')) || null;
  return { notebookId, lessonNumber, notebook, sources, target, session, sourceVersion, clip, blueprint, blueprintError,
    targetVersion: target ? version(target) : null };
}
function confirmedComposite(page, notebookId) {
  if (page._compositeStale || typeof page.compositeImagePath !== 'string') return '';
  const path = require('path'), fs = require('fs');
  try {
    const dir = path.resolve(require('../host/electron').app.getPath('userData'), 'generated-composites', String(notebookId));
    const file = fs.realpathSync(page.compositeImagePath);
    return path.dirname(file) === fs.realpathSync(dir) && /^composite-[\w-]+-\d+\.png$/.test(path.basename(file)) ? file : '';
  } catch { return ''; }
}
function publicState(s) {
  const ppt=s.sources.find(source=>source.type==='ppt_outline' && source.usable);
  const slideCards=(Array.isArray(ppt?.content?.pptPages)?ppt.content.pptPages:[]).slice(0,100).map((page,i)=>({number:Number(page.pageNumber)||i+1,
    compositePath:confirmedComposite(page,s.notebookId),title:String(page.title||'').slice(0,100),lines:[page.subtitle,...(Array.isArray(page.keyContent)?page.keyContent:[page.keyContent])].filter(x=>typeof x==='string' && x.trim()).slice(0,4).map(x=>x.slice(0,160))}));
  return { notebookId: s.notebookId, lessonNumber: s.lessonNumber, courseName: s.notebook.name,
    sourceVersion: s.sourceVersion, targetVersion: s.targetVersion,
    sources: s.sources.map(({ content, ...rest }) => {
      const body = content ? fields(content).map(f => `${f.label}: ${f.text}`).join('\n') : '';
      return { ...rest, preview: body.slice(0, 24000), previewTruncated: body.length > 24000 };
    }),
    target: s.target ? { id: s.target.id, confirmed: s.target.confirmed === true && s.target.status === 'confirmed' && !s.target.dirty,
      dirty: Boolean(s.target.dirty), stale: Boolean(s.target.content?._introPackage && s.target.content._introPackage.sourceVersion !== s.sourceVersion) } : null,
    currentPlan: s.target?.content || null,
    messages: s.session?.content?.messages || [], proposal: s.session?.content?.proposal || null,
    draft: s.session?.content?.draft || null, preferences: s.session?.content?.preferences || {}, receipt: s.session?.content?.receipt || null,
    canApplyReviewedNarration: Boolean(require('./micro-agent.service').reviewedNarration(s)),
    clip: require('./micro-preview-clip').describe(s), slideCards,
    directions: s.session?.content?.directions?.sourceVersion===s.sourceVersion && s.session.content.directions.targetVersion===s.targetVersion ? s.session.content.directions : null,
    sessionVersion: s.session ? version(s.session) : null };
}
function validatePlan(raw, state, durationSec) {
  if (!raw || typeof raw !== 'object') throw new Error('没有返回完整制作方案');
  if (![30, 45, 60, 90].includes(durationSec)) throw new Error('请选择30、45、60或90秒片头');
  if (!Array.isArray(raw.shots) || raw.shots.length < 2 || raw.shots.length > 15) throw new Error('分镜需要2–15个镜头');
  const allowed = new Set(state.sources.filter(s => s.usable).map(s => String(s.id)));
  const shots = raw.shots.map((shot, i) => {
    const seconds = Number(shot.seconds);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > durationSec) throw new Error(`第${i + 1}镜时长无效`);
    if (!['teacher', 'slide', 'ai', 'jojo'].includes(shot.method)) throw new Error(`第${i + 1}镜制作方式无效`);
    if (shot.method === 'ai' && seconds > 10) throw new Error('AI镜头本次规划每段不超过10秒；实际生成还需核对平台能力');
    if (!Array.isArray(shot.sources) || !shot.sources.length || shot.sources.some(id => !allowed.has(String(id)))) throw new Error(`第${i + 1}镜缺少本节已确认的来源`);
    return { id: i + 1, seconds, method: shot.method,
      visual: text(shot.visual, '画面描述', 2000), narration: text(shot.narration, '口播', 2000),
      prompt: shot.method === 'ai' || shot.method === 'jojo' ? text(shot.prompt, '镜头提示词', 3000) : '',
      sources: [...new Set(shot.sources.map(String))],
      review: text(shot.review, '专业核对说明', 1200) };
  });
  if (shots.reduce((n, s) => n + s.seconds, 0) !== durationSec) throw new Error('分镜总时长与所选片头时长不一致，候选未保存');
  return { schemaVersion: 1, title: text(raw.title, '标题', 200), goal: text(raw.goal, '教学用途', 1200),
    durationSec, shots, teacherTasks: Array.isArray(raw.teacherTasks) ? raw.teacherTasks.slice(0, 12).map(t => text(t, '制作待办', 1000)) : [] };
}
function toVideo(plan, s) {
  const prompts = plan.shots.filter(x => ['ai', 'jojo'].includes(x.method));
  return { courseTitle: s.notebook.name, videoTopic: plan.title, durationSec: plan.durationSec,
    lessonNumber: s.lessonNumber, lessonMeta: { lessonNumber: s.lessonNumber },
    _introPackage: { ...plan, sourceVersion: s.sourceVersion, sources: s.sources.map(({ content, ...rest }) => rest),
      createdAt: new Date().toISOString(), videoModelFamily: 'Seedance 2.0', videoGenerated: false, quality: 'teacher-review-required' },
    narrationScript: { intro: { text: '', duration: 0 }, body: plan.shots.map(x => ({ section: `镜头${x.id}`, narration: x.narration, duration: x.seconds })), outro: { text: '', duration: 0 } },
    storyboard: plan.shots.map(x => ({ shotNumber: x.id, duration: x.seconds, method: x.method, type: 'content', visualDescription: x.visual, linkedNarration: x.narration, sourceIds: x.sources, review: x.review })),
    jimengPrompts: prompts.map(x => ({ shotNumber: x.id, duration: x.seconds, method: x.method, prompt: x.prompt, aspectRatio: '16:9' })),
    shootingGuide: { equipmentRecommendation: [], presenterTips: plan.teacherTasks.join('\n') },
    editingGuide: { rhythm: '按分镜时轴合成；字幕时间是草稿，需按实际录音校准。' },
    _stats: { totalDurationFromShots: plan.durationSec, shotCount: plan.shots.length, promptCount: prompts.length, durationInRange: true, generatedAt: new Date().toISOString() } };
}
// Manual changes are allowed only on shot fields the teacher actually edited.
// Never interpret an altered client copy as the unchanged, reviewed proposal.
function checkPlanCopy(plan,proposal,state,p){
  if(!proposal.interactive&&!p.interactive)return;
  const same=require('node:util').isDeepStrictEqual;
  if(same(plan,proposal.plan))return;
  const allowed=new Set(Array.isArray(p.manualFields)?p.manualFields:[]);
  if(!allowed.size||!state.session||p.sessionVersion!==version(state.session))
    throw Error('提交内容与当前候选不一致，请刷新后核对手动改动。');
  const copy=structuredClone(proposal.plan);
  for(const [i,shot] of copy.shots.entries()){
    for(const field of ['visual','narration','prompt']){
      if(allowed.has(shot.id+'/'+field))shot[field]=plan.shots[i]?.[field];
    }
  }
  if(!same(plan,copy))throw Error('提交内容超出本轮手动修改的位置，原稿已保留。');
}
async function chat(db, p, client, runtime = {}) {
  const before = await read(db, p);
  if (p.sourceVersion !== before.sourceVersion) throw new Error('课件或讲稿已变化，请刷新来源后再讨论');
  if ((p.sessionVersion || null) !== (before.session ? version(before.session) : null)) throw new Error('对话已更新，请刷新再继续');
  const message = text(p.message, '讨论要求', 4000);
  const newScreenshot = require('./conversation-screenshot.service').clean(p.screenshotText);
  const screenshotText = newScreenshot || before.session?.content?.messages?.findLast(row => row.screenshotText)?.screenshotText;
  const mode = p.mode === 'plan' ? 'plan' : p.mode === 'agent' ? 'agent' : 'discuss';
  if (before.blueprintError) throw new Error(before.blueprintError);
  if (mode === 'plan' && !before.sources.filter(s => ['ppt_outline', 'lecture_final'].includes(s.type)).every(s => s.usable)) throw new Error('请先确认本节课件与讲稿，再生成制作包');
  const durationSec = Number(p.durationSec) || 60;
  if (![30, 45, 60, 90].includes(durationSec)) throw new Error('片头时长无效');
  // Stored revision snapshots are for teachers, not repeated model context.
  const legacyRequest = () => {
  const history = (before.session?.content?.messages || []).slice(-12).map(({ role, text }) => ({ role, text }));
  const sources = before.sources.filter(s => s.usable).map(({ content, ...s }) => {
    const body = fields(content).map(f => `${f.label}: ${f.text}`).join('\n');
    return { ...s, excerpt: body.slice(0, 24000), truncated: body.length > 24000 };
  });
  const fs = require('fs'), path = require('path');
  const systemPrompt = require('../agent/prompt-assembler').assemble([{ meta: { type: 'product_default', id: 'micro-intro-planner', priority: 50, source: 'prompts/micro-intro-planner.md', lifetime: 'task', scope: 'global' },
    content: fs.readFileSync(path.join(__dirname, '../../../prompts/micro-intro-planner.md'), 'utf8') }]);
  return client.chatJson({ systemPrompt, userPrompt: JSON.stringify({ mode, durationSec, course: before.notebook.name, lessonNumber: before.lessonNumber, sources, currentPlan, history, screenshotObservation: screenshotText, message }), maxTokens: mode === 'plan' ? 12000 : 4000, temperature: 0.3, responseFormat: true });
  };
  const handoff=mode==='agent' && p.dialogueVersion===2
    ? await require('./confirmed-handoff.service').readHandoff(db,before.notebook,
      {notebookId:before.notebookId,stage:'video',lessonNumber:before.lessonNumber},message,'') : null;
  const previousProposal = before.session?.content?.proposal;
  const reusableProposal = previousProposal && previousProposal.sourceVersion === before.sourceVersion && previousProposal.targetVersion === before.targetVersion && !previousProposal.appliedArtifactId ? previousProposal : null;
  if (p.draftPlan && !reusableProposal) throw new Error('待修改候选已过期，请刷新后重新策划');
  const currentPlan = p.draftPlan ? validatePlan(p.draftPlan, before, reusableProposal.plan.durationSec)
    : reusableProposal?.plan || (!before.target?.dirty && before.target?.content?._introPackage?.sourceVersion === before.sourceVersion ? before.target.content._introPackage : null);
  if(p.draftPlan&&p.dialogueVersion===2)checkPlanCopy(currentPlan,reusableProposal,before,{...p,interactive:true});
  // Real clients use the bounded native tool loop. The legacy JSON contract remains for older test adapters.
  const agentResult = mode==='agent' && p.dialogueVersion===2 ? await require('./micro-understanding.service').converse({state:before,handoff,message,durationSec,currentPlan,client,mode,runtime,validatePlan,screenshotText},p.approvalId,p.reviewNarration) : typeof client.chatAgent === 'function' ? await require('./micro-agent.service').run({ state: before, message, durationSec, currentPlan, client, mode, runtime, validatePlan, screenshotText, sampleStyle: p.sampleStyle }) : null;
  const raw = agentResult ? { reply:agentResult.reply, plan:agentResult.draft.plan } : await legacyRequest();
  if (client.lastMeta?.finishReason === 'length') throw new Error('策划回复被截断，未作为完整方案保存');
  const data = typeof raw === 'string' ? JSON.parse(raw.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')) : raw;
  const discussion = require('../../shared/teacher-turn-policy').explicitRead(message);
  if (discussion && (agentResult?.edited || mode==='plan'))throw Error('本轮只审核，没有保存任何视频修改。');
  const rawReply = text(data?.reply, '策划回复', 10000);
  const reply=agentResult?.edited||mode==='plan'?rawReply:require('./discussion-safety.service').checkedDiscussion(rawReply,'video');
  const plan = agentResult ? (agentResult.edited && data.plan ? validatePlan(data.plan, before, agentResult?.receipt.route==='scoped_edit' ? currentPlan.durationSec : durationSec) : null) : mode === 'plan' ? validatePlan(data.plan, before, durationSec) : null;
  if (await runtime.cancelled?.()) throw require('../api/request-utils').makeCancelledError();
  const now = await read(db, p);
  if (now.sourceVersion !== before.sourceVersion || now.targetVersion !== before.targetVersion || (now.session ? version(now.session) : null) !== (before.session ? version(before.session) : null)) throw new Error('讨论期间来源或方案已变化，未写入旧版本候选，请刷新');
  const proposal = plan ? { id: crypto.randomUUID(), plan, ...(p.dialogueVersion===2?{interactive:true}:{}), sourceVersion: now.sourceVersion, targetVersion: now.targetVersion, ...(p.batchRequestId ? { batchRequestId: p.batchRequestId } : {}),
    provider: client.lastMeta?.provider || '', model: client.lastMeta?.model || client.endpointId || '', createdAt: new Date().toISOString() } : agentResult?.edited ? null : reusableProposal || null;
  const content = { messages: [...(before.session?.content?.messages || []), { role: 'user', text: message, ...(newScreenshot ? { screenshotText: newScreenshot } : {}) },
    { role: 'assistant', text: reply, ...(agentResult?.edited ? { result: { id: agentResult.draft.id, plan: agentResult.draft.plan, draft: agentResult.draft } } : plan ? { result: proposal } : {}),
      ...(agentResult ? { actions: agentResult.receipt.events.filter(e => e.phase === 'action' || e.phase === 'warning').map(e => e.text) } : {}) }].slice(-80), proposal,
    directions: agentResult?.directions || before.session?.content?.directions || null,
    ...(agentResult ? { draft: agentResult.edited ? agentResult.draft : before.session?.content?.draft || null, preferences: agentResult.preferences, receipt: agentResult.receipt } : {}) };
  if (now.session) await db.updateArtifact(now.session.id, { content }, { expectedRevision: version(now.session) });
  else await db.createArtifact({ notebookId: now.notebookId, type: 'micro_planner_session', stage: 'video', title: `第${now.lessonNumber}节微课策划对话`, content, confirmed: false, status: 'draft', metadata: { lessonNumber: now.lessonNumber } });
  const persisted = await read(db, p);
  if (agentResult?.edited && (!persisted.session || !require('node:util').isDeepStrictEqual(persisted.session.content?.draft,JSON.parse(JSON.stringify(agentResult.draft))) ||
      (proposal && persisted.session.content?.proposal?.id !== proposal.id)))
    throw Error('未读回本轮修改的片头草稿，请重新读取后核对。');
  return publicState(persisted);
}
async function apply(db,p){
  return require('./teacher-execution.service').serialize(db,p.notebookId,()=>adopt(db,p));
}
async function adopt(db, p) {
  const s = await read(db, p), proposal = s.session?.content?.proposal;
  if (p.accepted !== true || !proposal || proposal.id !== p.proposalId) throw new Error('请先核对差异，再明确采用当前候选');
  if (proposal.appliedArtifactId || s.target?.metadata?.microPlannerProposalId === proposal.id) {
    if (!s.target || (proposal.appliedArtifactId && s.target.id!==proposal.appliedArtifactId) ||
        s.target.metadata?.microPlannerProposalId!==proposal.id || s.sourceVersion!==proposal.sourceVersion ||
        (proposal.appliedVersion && version(s.target)!==proposal.appliedVersion))
      throw Error('已采用的内容或来源发生变化，请重新核对当前版本。');
    if(p.plan&&!require('node:util').isDeepStrictEqual(validatePlan(p.plan,s,proposal.plan.durationSec),proposal.plan))
      throw new Error('重试的内容与已经保存的版本不同，请刷新核对。');
    return {artifactId:s.target.id,alreadyApplied:true};
  }
  if (s.sourceVersion !== proposal.sourceVersion || s.targetVersion !== proposal.targetVersion) throw new Error('课件、讲稿或微课方案已变化，候选已过期，请重新讨论');
  const adoptedPlan = validatePlan(p.plan || proposal.plan, s, proposal.plan.durationSec);
  checkPlanCopy(adoptedPlan,proposal,s,p);
  const content = toVideo(adoptedPlan, s);
  if (typeof db.markDownstreamDirty === 'function') await db.markDownstreamDirty(s.notebookId, 'video', 'teacher-adopt-micro-intro');
  let artifact;
  if (s.target) artifact = await db.updateArtifact(s.target.id, { content, confirmed: false, dirty: false, status: 'draft',
    metadata: { ...s.target.metadata, lessonNumber: s.lessonNumber, microPlannerProposalId: proposal.id } }, { expectedRevision: s.targetVersion });
  else artifact = await db.createArtifact({ notebookId: s.notebookId, type: 'video_prompt', stage: 'video', title: `第${s.lessonNumber}节微课片头：${content.videoTopic}`, content, confirmed: false, status: 'draft', metadata: { lessonNumber: s.lessonNumber, microPlannerProposalId: proposal.id } });
  const artifactId = s.target?.id || artifact?.id;
  const saved=(await read(db,p)).target;
  if (saved?.id!==artifactId || saved.metadata?.microPlannerProposalId!==proposal.id) throw Error('候选未能核实，请重新读取微课正文。');
  const receipt=require('./teacher-execution.service').verified(saved,JSON.parse(JSON.stringify(content)),s.targetVersion);
  // Re-read result is the receipt even if an old dialog remains open.
  await db.updateArtifact(s.session.id, { content: { ...s.session.content, proposal: { ...proposal, plan: adoptedPlan, appliedArtifactId: artifactId, appliedVersion:receipt.version }, previousPlan: s.target?.content || null } }, { expectedRevision: version(s.session) });
  return { artifactId, receipt, message: '已保存为本节微课片头草稿，请回到课程审阅并确认。' };
}
module.exports = { read, publicState, chat, apply, validatePlan, toVideo };
