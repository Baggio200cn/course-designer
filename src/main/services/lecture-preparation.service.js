'use strict';
// PPT controls order; tagged source materials control facts. This is retrieval evidence,
// not a semantic claim that a page is correct or that the teacher has approved it.
const crypto = require('crypto');
const {isArtifactConfirmed}=require('../v2/contracts');
const retrieval = require('./textbook-retrieval.service');
const library = require('./material-library.service');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const list = (v) => Array.isArray(v) ? v : [];
const text = (v) => typeof v === 'string' ? v : String(v?.text || v?.content || v?.name || '');
const hash = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ROLES = {content:'知识正文',example:'案例素材',boundary:'边界约束'};
const materialsForRole=(materials,role)=>materials.filter(m=>{
  const tags=library.deriveTags(m);
  // Multi-tag teaching text already has a knowledge budget; it must not consume
  // the separate slots reserved for standalone cases and constraints.
  return tags.includes(role)&&(role==='content'||!tags.includes('content'));
});
function materialPlan(notebook, artifacts, lessonNumber) {
  const all = list(notebook?.courseMaterials).filter(m => String(m.text || '').trim());
  const eligible = m => library.deriveTags(m).some(t => ROLES[t]);
  const selected = new Set(retrieval.materialsForLesson(all.filter(eligible), Number(lessonNumber)));
  const dependencies = [], warnings = [], visited = new Set();
  const corpus = [latest(artifacts,'ppt_outline',lessonNumber),latest(artifacts,'design_doc',lessonNumber)]
    .filter(a=>a && isArtifactConfirmed(a) && !a.dirty).map(a=>JSON.stringify(a.content));
  const names = m => {
    const name = String(m.fileName || '').split(/[\\/]/).pop();
    const stem = name.replace(/\.[^.]+$/, '').replace(/^\d+[-_.]/,'');
    const heading=String(m.text).match(/^#\s+([^\r\n]+)/m)?.[1] || '';
    const ids = heading.match(/\b[A-Z][A-Z0-9]*(?:-[A-Za-z0-9]+){2,}\b/g) || [];
    return [name,stem,...ids].filter(v=>v.length>=6);
  };
  // Only dependencies of this lesson's selected sources are traversed. A style-only
  // document is never traversed or promoted to factual evidence.
  for (let pass=0;pass<=all.length;pass++) {
    const inputs = [...corpus,...[...selected].map(m=>String(m.text))];
    let added=false;
    for (const m of all) {
      if(selected.has(m)||visited.has(m))continue;
      const refs=names(m).filter(n=>inputs.some(t=>t.includes(n)));
      if(!refs.length)continue;
      visited.add(m);
      const ambiguous=all.filter(other=>other!==m&&names(other).some(n=>refs.includes(n))).length>0;
      const heading=String(m.text).match(/^#\s*第\s*(\d+)\s*[课节讲]/m);
      const reason=ambiguous?'同名依赖不唯一':!eligible(m)?'用途不匹配（仅风格参考或未标记内容用途）':heading&&Number(heading[1])!==Number(lessonNumber)?'依赖为其他课次正文，需核对跨课使用':'';
      if(reason){warnings.push({source:m.fileName,reference:refs[0],reason,action:'请在备课对话中说明这份资料是知识正文、案例还是边界，核对助手建议后确认交接，再刷新预审。'});continue;}
      selected.add(m);dependencies.push({source:m.fileName,reference:refs[0],reason:'本节已选资料明确引用的共享依赖（文件编号不作为课次）'});added=true;
    }
    if(!added)break;
  }
  return {materials:[...selected],dependencies,warnings};
}
function collectSources(hits, materials) {
  const out=new Map();
  for(const [role,hit] of Object.entries(hits))for(const s of list(hit?.passages)) {
    if(!list(s.hits).some(h=>h!=='章节邻域'&&h!=='本节直连文件'))continue;
    const key=JSON.stringify([s.source,s.index,s.text]);
    const doc=materials.find(m=>m.fileName===s.source);
    const declaration=String(doc?.text||'').split(/\r?\n/).filter(l=>/^>/.test(l)&&/合成|模拟|不代表|不是真实|不是.+真实|只读观察/.test(l)).slice(0,3).join('\n').slice(0,700);
    if(out.has(key)){out.get(key).roles.push(role);continue;}
    out.set(key,{source:s.source,index:s.index,text:s.text,roles:[role],declaredRoles:doc?library.deriveTags(doc):[role],sourceDeclaration:declaration,evidenceNature:declaration?'沿用来源声明，不能推定为实测或已确认':'性质未声明；不得自行推定真实、合成或已确认'});
  }
  return [...out.values()];
}
function latest(items, type, lessonNumber) {
  return list(items).filter(a => a.type === type && a.status !== 'deleted' && getArtifactLessonNumber(a) === Number(lessonNumber))
    .sort((a,b) => (Date.parse(b.createdAt)||0) - (Date.parse(a.createdAt)||0) || Number(b.id) - Number(a.id))[0] || null;
}
function scheduleTiming(artifacts, lessonNumber) {
  const context = require('./lecture-context.service');
  const schedule = require('./teaching-plan-contract.service').latestBlueprint(artifacts) || context.latest(artifacts, 'schedule_table');
  if (!context.valid(schedule)) return null;
  const minutes = list(schedule.content?.schedule).find(row => Number(row.session) === Number(lessonNumber))?.durationMinutes;
  return Number.isSafeInteger(minutes) && minutes > 0 ? { artifactId: schedule.id, minutes } : null;
}
function timingMismatch(timingBasis, budget) {
  return timingBasis && budget.totalMinutes != null && Math.abs(budget.totalMinutes - timingBasis.minutes) > 0.01;
}
function buildPreparation({ notebook, artifacts, lessonNumber, speechOptions, sourceMaterials = notebook?.courseMaterials || [] }, retrievedPages) {
  const ppt = latest(artifacts, 'ppt_outline', lessonNumber);
  const design = latest(artifacts, 'design_doc', lessonNumber);
  const pages = list(ppt?.content?.pptPages).length ? ppt.content.pptPages : list(ppt?.content?.pages);
  const plan=materialPlan(notebook,artifacts,lessonNumber), materials=plan.materials;
  const pptVersion = hash([ppt?.id,require('./product-lineage.service').withoutReceipts(ppt?.content)]);
  const supplements = list(artifacts).filter(a => a.type === 'lecture_page_source' && a.status !== 'deleted' &&
    getArtifactLessonNumber(a) === Number(lessonNumber) && a.content?.pptVersion === pptVersion);
  const blocking = [];
  const lectureContext = require('./lecture-context.service');
  let blueprint;
  try {
    blueprint = require('./teaching-plan-contract.service').readLessonBlueprint(artifacts, sourceMaterials, lessonNumber);
  } catch (error) { blocking.push(error.message); }
  if (!ppt || !pages.length) blocking.push('本节还没有课件，请先生成并确认本节课件。');
  else if (!isArtifactConfirmed(ppt) || ppt.dirty) blocking.push('本节课件尚未确认或上游已变，请先审阅并重新确认课件。');
  if (!design || !isArtifactConfirmed(design) || design.dirty) blocking.push('本节教学设计尚未确认或需要复核。');
  if (!materials.some(m=>library.deriveTags(m).includes('content')) && !supplements.some(a=>a.content.role==='content')) blocking.push('本节缺少“讲内容”素材，请在备课对话中与助手确认本节教学正文，或在讲稿中补充并采用知识正文。');
  const outline = pages.map((p, i) => {
    const rawContent = p.keyContent || p.bullets;
    const content = (Array.isArray(rawContent) ? rawContent : rawContent ? [rawContent] : []).map(text).filter(Boolean);
    const hits = retrievedPages ? retrievedPages[i] || {} : Object.fromEntries(Object.keys(ROLES).map(role=>[role,retrieval.retrieveForLesson(materialsForRole(materials,role), pageQuery(p, 0), pageOptions(pages.length,role))]));
    const sources = collectSources(hits,materials);
    for (const {content:source} of supplements.filter(a=>a.content.pageNumber === (Number(p.pageNumber) || i+1))) {
      sources.push({source:source.name,index:1,text:source.text,roles:[source.role],sourceDeclaration:source.url || source.name,
        evidenceNature:source.nature + '。教师选定用途：' + source.use});
    }
    const hasKnowledge = sources.some(s=>s.roles.includes('content'));
    return { pageNumber: Number(p.pageNumber) || i + 1, title: text(p.title) || `第${i+1}页`, content,
      speakingPlan: '结合全篇，首次实质讲解的术语、概念或方法用白话和有出处的例子讲清；前文已解释的只简短承接，不重复定义、步骤和类比。本页展开新应用、条件或易错点，再衔接下一页。',
      sources, retrievalMode:Object.values(hits).some(h=>h.receipt?.mode==='hybrid')?'hybrid':'keyword', status: hasKnowledge ? 'retrieved' : 'missing',
      request: hasKnowledge ? '' : `请补充“${text(p.title) || content[0] || '本页主题'}”的概念定义、步骤或可核对实例（教材节选、操作手册正文或官方资料链接）；案例和边界约束不能代替缺失的知识正文。` };
  });
  const timingBasis = scheduleTiming(artifacts, lessonNumber);
  const basis = { ...(timingBasis ? { timingBasis } : {}), ...(blueprint ? { blueprintVersion: blueprint.version } : {}), courseFacts:notebook?.courseFacts || null, context:require('./lecture-context.service').build({notebook,artifacts,lessonNumber}), ppt: { id:ppt?.id, content:require('./product-lineage.service').withoutReceipts(ppt?.content), confirmed:ppt?.confirmed, dirty:ppt?.dirty }, design: { id:design?.id, content:require('./product-lineage.service').withoutReceipts(design?.content), confirmed:design?.confirmed, dirty:design?.dirty }, materials:materials.map(m => ({name:m.fileName,text:m.text,tags:library.deriveTags(m)})), dependencies:plan.dependencies,warnings:plan.warnings};
  const evidence = outline.map(p => ({ pageNumber:p.pageNumber, sources:p.sources }));
  // Persist the exact evidence separately. Retrieval ordering can vary without any teacher edit.
  const legacySourceFingerprint = hash({ ...basis, evidence });
  const evidenceFingerprint = hash(evidence);
  const speechBudget = require('./lecture-speech-budget.service').build(design?.content || {}, speechOptions);
  if (timingMismatch(timingBasis, speechBudget)) {
    blocking.push(`进度表指定本节 ${timingBasis.minutes} 分钟，教学设计合计 ${speechBudget.totalMinutes} 分钟。请先修订并确认教学设计。`);
  }
  const contextDetails = lectureContext.buildDetails({notebook,artifacts,lessonNumber});
  const lineage = require('./lecture-lineage.service').capture({notebook, ppt, design, materials, outline,
    context:contextDetails.text, rules:contextDetails.rules});
  if (lineage && blueprint) lineage.blueprint = {
    artifactId: blueprint.artifact.id, version: blueprint.version, pointIds: blueprint.lesson.points.map(point => point.id),
  };
  const sourceVersions = {
    timingBasis: hash([timingBasis, require('./confirmed-timing.service').timing(artifacts, lessonNumber, notebook).minutesPerHour]),
    blueprintVersion: hash(blueprint ? [blueprint.artifact.id, blueprint.version] : null),
    courseFacts: lineage.courseFactsHash,
    context: hash([notebook?.name, lineage.contextHash, lineage.rulesHash]),
    ppt: hash(lineage.upstream.find(a => a.type === 'ppt_outline') || null),
    design: hash(lineage.upstream.find(a => a.type === 'design_doc') || null),
    materials: hash(lineage.materials.map(m => JSON.stringify([m.key, m.name, m.hash])).sort()),
    dependencies: hash(plan.dependencies.map(d => JSON.stringify(d)).sort()),
    warnings: hash(plan.warnings.map(w => JSON.stringify(w)).sort()),
  };
  if (supplements.length) sourceVersions.lectureSources = hash(supplements.map(a=>[a.id,a.content]).sort((a,b)=>a[0]-b[0]));
  const sourceFingerprint = hash(sourceVersions);
  const approval = latest(artifacts,'lecture_framework_approval',lessonNumber)?.content;
  const approvedFramework = approval?.fingerprint === sourceFingerprint ? approval : null;
  return { lessonNumber:Number(lessonNumber), pptVersion, approvedFramework, sourceFingerprint, sourceVersions, evidenceFingerprint, legacySourceFingerprint, speechBudget, lineage, pptArtifactId:ppt?.id || null, materialCount:materials.length, materialRoles:Object.fromEntries(Object.keys(ROLES).map(r=>[r,materials.filter(m=>library.deriveTags(m).includes(r)).length])), dependencies:plan.dependencies,sourceWarnings:plan.warnings, blocking, outline,
    gaps:outline.filter(p => p.status === 'missing'), note:'段落命中仅表示检索到候选依据，不代表知识正确性已通过。未命中页必须补料或在草稿保留待补说明。' };
}
function pageQuery(page, lessonNumber) {
  const raw = page.keyContent || page.bullets;
  return {lessonNumber:Number(lessonNumber),topic:text(page.title),keyPoints:(Array.isArray(raw) ? raw : raw ? [raw] : []).map(text).filter(Boolean)};
}
function pageOptions(pageCount,role='content') {
  return {strict:true,purposes:[role],maxChars:Math.max(250,Math.min(1600,Math.floor((role==='content'?20000:6000) / Math.max(1,pageCount)))),minPassages:2};
}
// Offline fixtures and deterministic keyword-only diagnostics. Production uses prepareAsync.
function prepare(args) { return buildPreparation(args); }
async function prepareAsync(args) {
  const ppt = latest(args.artifacts, 'ppt_outline', args.lessonNumber);
  const design = latest(args.artifacts, 'design_doc', args.lessonNumber);
  const pages = list(ppt?.content?.pptPages).length ? ppt.content.pptPages : list(ppt?.content?.pages);
  const materials = materialPlan(args.notebook,args.artifacts,args.lessonNumber).materials;
  const valid = require('./lecture-context.service').valid;
  const timingBasis = scheduleTiming(args.artifacts, args.lessonNumber);
  if (!pages.length || !valid(ppt) || !valid(design) || !materialsForRole(materials, 'content').length ||
      (timingBasis && timingMismatch(timingBasis, require('./lecture-speech-budget.service').build(design.content, args.speechOptions)))) {
    return buildPreparation(args, []);
  }
  const hits = new Array(pages.length);
  let next = 0;
  // Bound simultaneous query embeddings; the retrieval layer reuses stored material vectors
  // and cached query embeddings. Its provider guard disables Ark embeddings in MoMA mode.
  async function worker() {
    while (next < pages.length) {
      const i = next++;
      hits[i]={};
      for(const role of Object.keys(ROLES))hits[i][role] = await retrieval.retrieveForLessonAsync(materialsForRole(materials,role), pageQuery(pages[i], 0), pageOptions(pages.length,role));
    }
  }
  await Promise.all(Array.from({length:Math.min(2,pages.length)}, () => worker()));
  // Each generation retains the exact per-page passages supplied to its prompt.
  return buildPreparation(args, hits);
}
function render(preparation) {
  // Keep every retrieved paragraph, but transmit repeated evidence only once.
  // Page references retain their own role instead of promoting a case to knowledge.
  const evidence=new Map(), documents=new Map();
  const sourceKey=s=>JSON.stringify([s.source,s.index,s.text]);
  for(const p of preparation.outline)for(const s of p.sources){
    const key=sourceKey(s);
    if(!evidence.has(key))evidence.set(key,{...s,id:'E'+(evidence.size+1),roles:[...s.roles]});
    else evidence.get(key).roles=[...new Set([...evidence.get(key).roles,...s.roles])];
    const docKey=JSON.stringify([s.source,s.sourceDeclaration,s.evidenceNature]);
    if(!documents.has(docKey))documents.set(docKey,s);
  }
  return ['## 讲授时间与字数测算（不是知识正确性验收）', JSON.stringify(preparation.speechBudget || {status:'missing'}),
    '讲授分钟未分配时，不得把课堂总分钟全部当作口播时间，不宣称稿件满足时长；先提出清楚标记的时间分配建议。',
    '来源用途：知识正文用于解释知识；案例必须保留原文真实/合成/候选性质；边界约束用于限制表述，不能编成案例事实。风格参考不作为事实。来源有文本不等于内容完整、专业正确或老师已确认。',
    ...(preparation.sourceWarnings||[]).map(w=>`【依赖待核对，不得假装已取得正文】${w.source}：${w.reason}；引用标识 ${w.reference}。${w.action}`),
    '## 讲稿框架与逐页来源（必须按此顺序展开）', ...preparation.outline.map(p =>
      [`### 对照P${p.pageNumber}：${p.title}`,`教学内容：${p.content.join('；')}`,`讲述策略：${p.speakingPlan}`,
       `检索方式：${p.retrievalMode === 'hybrid' ? '语义与关键词混合检索' : '关键词检索'}（候选依据仍需核对）`,
       ...Object.keys(ROLES).map(role=>{const refs=p.sources.filter(s=>s.roles.includes(role)).map(s=>evidence.get(sourceKey(s)).id);return refs.length?`${ROLES[role]}依据：${refs.join('、')}（见下方原文）`:''}).filter(Boolean),
       ...(p.status==='missing'||!p.sources.length?[`【待补素材】${p.request}。不得用案例或模型常识填补缺失知识正文。`]:[])].join('\n')),
    '## 来源文件性质（对下方该文件所有段落生效）',
    ...[...documents.values()].map(s=>`【${s.source}】\n${s.sourceDeclaration?'来源性质声明：'+s.sourceDeclaration+'\n':''}${s.evidenceNature}`),
    '## 唯一来源段落字典（逐页引用必须对应原文，不因复用改变用途）',
    ...[...evidence.values()].map(s=>`[${s.id}]【${s.roles.map(r=>ROLES[r]).join(' / ')}｜${s.source} · 第${s.index}段】\n${s.text}`)
  ].join('\n\n');
}

async function load(db, notebookId, lessonNumber, { snapshotOnly = false, speechOptions } = {}) {
  const stored = await db.getNotebookById(Number(notebookId));
  if (!stored) throw new Error('课程不存在');
  const notebook = { ...stored };
  const sourceMaterials = notebook.courseMaterials || [];
  const artifacts = await db.listArtifacts({ notebookId:Number(notebookId) });
  if (typeof db.getWorkflowState === 'function') {
    const wf = await db.getWorkflowState(Number(notebookId));
    if (wf) notebook.courseMaterials = require('./source-contract.service').mergeCourseMaterials(notebook.courseMaterials, wf);
  }
  const inputs = { notebook, artifacts, lessonNumber, sourceMaterials, speechOptions };
  return { notebook, artifacts, preparation:snapshotOnly ? buildPreparation(inputs, []) : await prepareAsync(inputs) };
}
// This receipt describes retrieval completeness, never semantic correctness.
function retrievalReceipt(preparation) {
  const gaps = list(preparation.gaps);
  const sourceWarnings = list(preparation.sourceWarnings);
  const blocking = list(preparation.blocking);
  const outline = list(preparation.outline);
  const reasons = [...blocking];
  if (!outline.length) reasons.push('尚无课件页可核对');
  if (gaps.length) reasons.push(`${gaps.length}页尚缺对应素材，草稿保留待补说明`);
  if (sourceWarnings.length) reasons.push(`${sourceWarnings.length}项引用依赖待核对，不能视为资料齐全`);
  return {
    ok:reasons.length===0,
    status:reasons.length ? 'needs_review' : 'retrieved',
    semanticVerified:false,
    passages:outline.reduce((n,p)=>n+p.sources.length,0),
    chars:outline.reduce((n,p)=>n+p.sources.reduce((m,x)=>m+x.text.length,0),0),
    reason:reasons.join('；'),
    sourceWarnings:sourceWarnings.map(w=>({...w})),
    sourceFingerprint:preparation.sourceFingerprint,
  };
}
function matchesFingerprint(preparation, recorded) {
  return Boolean(recorded && (recorded === preparation.sourceFingerprint || recorded === preparation.legacySourceFingerprint));
}
module.exports = { matchesFingerprint, prepare, prepareAsync, render, load, latest, retrievalReceipt };
