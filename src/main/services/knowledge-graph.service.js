'use strict';
/**
 * knowledge-graph.service.js — 本体 v2 二期：知识图谱 / 覆盖矩阵 / 衔接链 / 生成侧注入（2026-08-22）
 *
 * 老师拍板（2026-08-21）：
 *   1) 知识点 = 一道题能单独考的最小单位；设计里的复合句拆成 1-3 条；拆分由系统提议、老师过目。
 *   5) 内部用稳定 id；6) 所有新规则先"提醒"不拦。
 * 二期路 B：不重跑教学设计——从老师已确认的 design_doc 里确定性抽取知识点（零 AI），老师在设计阶段过目。
 *
 * 本文件零 AI（与 quality.js 同纪律）。数据落在 notebook.knowledgeGraph：
 *   { version, builtAt, nodes:[{id,label,teacherLabel?,lessonNumber,kinds[],sourceTexts[],termIds[],status,alsoIn[]}],
 *     edges:[{type:'prereq'|'next',from,to,via?}], lessons:[{lessonNumber,title,kpIds[]}], stats }
 */
const crypto = require('crypto');
const annotate = require('./material-annotate.service');
const factsSvc = require('./course-facts.service');

const STAGES = ['ppt', 'lecture', 'quiz', 'homework', 'video'];
const STAGE_TYPE = { ppt: 'ppt_outline', lecture: 'lecture_final', quiz: 'quiz_set', homework: 'homework_set', video: 'video_prompt' };
const STAGE_TITLE = { ppt: '课件', lecture: '讲稿', quiz: '测验', homework: '作业', video: '微课' };

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function norm(s) { return annotate.normalizeTerm(s); }
// 覆盖命中用轻归一：只去标点/空白，不去修饰词——normalizeTerm 会把「常用手法」削成「手法」（<4 字）导致永远不命中（老师实测 P4 已补仍报缺）
function normLite(s) { return String(s || '').replace(/〔[^〕]*〕/g, '').replace(/[\s·:：,，。、;；!！?？"“”'‘’《》（）()]/g, '').trim(); }
function kpIdOf(label) { return 'kn-' + crypto.createHash('sha1').update(norm(label)).digest('hex').slice(0, 12); }
function cleanObjective(s) { return String(s || '').replace(/〔[^〕]*〕/g, '').replace(/[。；;，,]+$/, '').trim(); }
function lessonOf(a) { return num(a?.metadata?.lessonNumber) || num(a?.content?.lessonMeta?.lessonNumber); }

/** 取每节最新现役产物（confirmed 优先，其次 updatedAt）*/
function latestByLesson(artifacts, type) {
  const m = new Map();
  for (const a of artifacts || []) {
    if (!a || a.type !== type || a.status === 'deleted') continue;
    const ln = lessonOf(a); if (!ln) continue;
    const p = m.get(ln);
    const newer = !p || (Boolean(a.confirmed) && !p.confirmed) || (Boolean(a.confirmed) === Boolean(p.confirmed) && new Date(a.updatedAt || 0) > new Date(p.updatedAt || 0));
    if (newer) m.set(ln, a);
  }
  return m;
}

/** 把对象里所有字符串拼成一段文本（页/题/任务/分镜通用），深度 ≤3 */
function flatText(v, depth = 0) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (depth > 3) return '';
  if (Array.isArray(v)) return v.map((x) => flatText(x, depth + 1)).join('\n');
  // _coverageFix.coversKp 计入：补过的页对该知识点视为已覆盖（幂等，不会被反复补）
  if (typeof v === 'object') return Object.keys(v).filter((k) => k === '_coverageFix' || !/^(id|_|image|img|base64|src|url)/i.test(k)).map((k) => flatText(v[k], depth + 1)).join('\n');
  return '';
}

/** 命中规则与 annotateConcepts 同源：全名或 ≥70% 前缀子串 */
function textHit(textN, key) {
  const k = normLite(key);
  if (k.length < 4) return false;
  if (textN.includes(k) || textN.includes(k.slice(0, Math.max(6, Math.floor(k.length * 0.7))))) return true;
  // 长短语（≥6 字）：二元组覆盖率 ≥0.65 也算命中（"服装陈列实训室的核心安全操作规范" 在讲稿里不会逐字出现，但其二元组几乎都在）
  if (k.length < 6) return false;
  const grams = []; for (let i = 0; i < k.length - 1; i++) { const g = k.slice(i, i + 2); if (!/[的与和及之]/.test(g)) grams.push(g); }
  if (grams.length < 3) return false;
  if (!textN.includes(grams[0])) return false;   // 头词（主题词）必须在：'非遗的传播逻辑' 不能被'历代服饰复原的传播逻辑'命中（门禁抓到）
  const hit = grams.filter((g) => textN.includes(g)).length;
  return hit / grams.length >= 0.65;
}

/** ① 从一份教学设计提议本节知识点（零 AI）*/
function proposeKnowledgePoints(design) {
  const c = design?.content || {};
  const out = [];
  const push = (raw, kind) => {
    const text = cleanObjective(raw);
    if (!text || annotate.isSkillSentence(text)) return;   // 技能句整句排除（'能独立搭建…'剥掉动词后会漏进来——门禁抓到）
    for (const a of annotate.atomize(text)) {
      const label = cleanObjective(a);
      if (!label || label.length < 4 || label.length > 30 || annotate.isSkillSentence(label)) continue;
      // 同节去重：相似度 ≥0.8 视为同一知识点，合并来源与类型
      const dup = out.find((o) => annotate.similarity(norm(o.label), norm(label)) >= 0.8);
      if (dup) { if (!dup.kinds.includes(kind)) dup.kinds.push(kind); if (!dup.sourceTexts.includes(text)) dup.sourceTexts.push(text); continue; }
      out.push({ label, kinds: [kind], sourceTexts: [text], maybeSkill: /^(设计|结合|通过|精准|运用|应用|完成|独立|实际|开展|撰写|制定|搭建)/.test(label) });
    }
  };
  (c.teachingObjectives?.knowledge || []).forEach((x) => push(x, 'knowledge'));
  (c.keyPoints || c.keyPointsAndDifficulties?.keyPoints || []).forEach((x) => push(x, 'keypoint'));
  (c.difficulties || c.keyPointsAndDifficulties?.difficulties || []).forEach((x) => push(x, 'difficulty'));
  // 每节 ≤10 条：知识目标 > 重点 > 难点
  const rank = (o) => (o.kinds.includes('knowledge') ? 0 : o.kinds.includes('keypoint') ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b)).slice(0, 10);
}

/** 知识点 ↔ 术语表：标签包含术语（或术语包含标签）即挂上 */
function termIdsFor(label, glossaryItems) {
  const l = norm(label); const ids = [];
  for (const g of glossaryItems || []) {
    if (g.status !== 'confirmed') continue;
    const surfaces = [g.prefLabel, ...(g.altLabels || [])].map(norm).filter((s) => s.length >= 4);
    if (surfaces.some((s) => l.includes(s) || s.includes(l) || annotate.similarity(s, l) >= 0.8)) ids.push(g.id);
  }
  return ids;
}

/** ② 建图：设计（每节最新）+ 术语表 + 课程级事实 → nodes/edges/lessons；保留老师已有的确认/否决/改名 */
function buildKnowledgeGraph({ designs = [], glossary = null, courseFacts = null, existing = null } = {}) {
  const gItems = glossary?.items || [];
  const prev = new Map(((existing && existing.nodes) || []).map((n) => [n.id, n]));
  const nodes = new Map();
  const lessons = [];
  const sorted = designs.slice().sort((a, b) => lessonOf(a) - lessonOf(b));
  for (const d of sorted) {
    const ln = lessonOf(d); if (!ln) continue;
    const title = String(d.content?.lessonMeta?.topic || d.title || '').trim();
    const kpIds = [];
    for (const p of proposeKnowledgePoints(d)) {
      const id = kpIdOf(p.label);
      const ex = nodes.get(id);
      if (ex) { if (ex.lessonNumber !== ln && !ex.alsoIn.includes(ln)) ex.alsoIn.push(ln); p.kinds.forEach((k) => { if (!ex.kinds.includes(k)) ex.kinds.push(k); }); kpIds.push(id); continue; }
      const old = prev.get(id);
      nodes.set(id, {
        id, label: p.label, teacherLabel: old?.teacherLabel || '', lessonNumber: ln, kinds: p.kinds, sourceTexts: p.sourceTexts, maybeSkill: Boolean(p.maybeSkill),
        termIds: termIdsFor(old?.teacherLabel || p.label, gItems),
        status: old && ['confirmed', 'rejected'].includes(old.status) ? old.status : 'proposed',
        alsoIn: [],
      });
      kpIds.push(id);
    }
    lessons.push({ lessonNumber: ln, title, kpIds });
  }
  // 老师确认过、但这次设计里抽不到的节点（设计被改了）：保留并标 orphan，让老师决定
  for (const [id, old] of prev) { if (!nodes.has(id) && old.status === 'confirmed') nodes.set(id, { ...old, orphan: true }); }
  const nodeList = [...nodes.values()].sort((a, b) => a.lessonNumber - b.lessonNumber);
  // 边：节次顺序 + 前置（共享术语 / 标签相近，只指向更早的节，每节点 ≤3 条、优先最近的节）
  const edges = [];
  const lns = lessons.map((l) => l.lessonNumber);
  for (let i = 0; i + 1 < lns.length; i++) edges.push({ type: 'next', from: `L${lns[i]}`, to: `L${lns[i + 1]}` });
  const active = nodeList.filter((n) => n.status !== 'rejected');
  for (const b of active) {
    const cands = [];
    for (const a of active) {
      if (a.id === b.id || a.lessonNumber >= b.lessonNumber) continue;
      const sharedTerm = a.termIds.find((t) => b.termIds.includes(t));
      const sim = annotate.similarity(norm(a.teacherLabel || a.label), norm(b.teacherLabel || b.label));
      if (sharedTerm || sim >= 0.6) cands.push({ a, via: sharedTerm || 'similar', dist: b.lessonNumber - a.lessonNumber, sim });
    }
    cands.sort((x, y) => x.dist - y.dist || y.sim - x.sim).slice(0, 3).forEach((c) => edges.push({ type: 'prereq', from: c.a.id, to: b.id, via: c.via }));
  }
  const stats = {
    lessons: lessons.length, nodes: nodeList.length,
    proposed: nodeList.filter((n) => n.status === 'proposed').length,
    confirmed: nodeList.filter((n) => n.status === 'confirmed').length,
    rejected: nodeList.filter((n) => n.status === 'rejected').length,
    withTerm: nodeList.filter((n) => n.termIds.length).length,
    orphan: nodeList.filter((n) => n.orphan).length,
    prereqEdges: edges.filter((e) => e.type === 'prereq').length,
    avgPerLesson: lessons.length ? Math.round((nodeList.length / lessons.length) * 10) / 10 : 0,
  };
  return { version: (num(existing?.version) || 0) + 1, builtAt: new Date().toISOString(), confirmedAt: existing?.confirmedAt || '', glossaryVersion: num(glossary?.version), nodes: nodeList, edges, lessons, stats };
}

/** 老师改定后落库前清洗（status / teacherLabel）*/
function applyTeacherEdits(graph, edits = []) {
  const byId = new Map((graph?.nodes || []).map((n) => [n.id, n]));
  for (const e of edits) {
    const n = byId.get(String(e.id)); if (!n) continue;
    if (['proposed', 'confirmed', 'rejected'].includes(e.status)) n.status = e.status;
    if (typeof e.teacherLabel === 'string') n.teacherLabel = e.teacherLabel.trim();
  }
  const nodes = [...byId.values()];
  return { ...graph, nodes, confirmedAt: new Date().toISOString(), stats: { ...(graph.stats || {}), proposed: nodes.filter((n) => n.status === 'proposed').length, confirmed: nodes.filter((n) => n.status === 'confirmed').length, rejected: nodes.filter((n) => n.status === 'rejected').length } };
}

function labelOf(n) { return (n.teacherLabel || n.label || '').trim(); }
function activeNodes(graph, ln) { return (graph?.nodes || []).filter((n) => n.status !== 'rejected' && (n.lessonNumber === ln || (n.alsoIn || []).includes(ln))); }
function keysFor(node, glossaryItems) {
  const keys = [labelOf(node)];
  for (const t of node.termIds || []) { const g = (glossaryItems || []).find((x) => x.id === t); if (g) keys.push(g.prefLabel, ...(g.altLabels || [])); }
  return [...new Set(keys.filter((k) => normLite(k).length >= 4))];
}

/** 某阶段产物的"可计数单元"文本列表（页/段/题/任务/分镜）*/
function unitsOf(stage, artifact) {
  const c = artifact?.content || {};
  if (stage === 'ppt') return (c.pptPages || c.pages || []).map((p, i) => ({ ref: `P${p.pageNumber || i + 1}`, text: flatText(p) }));
  if (stage === 'lecture') return String(c.finalScript || c.draftScript || '').split(/\n{2,}|(?=\n?(?:第\s*\d+\s*页|【第\s*\d+\s*页】|P\d+[：:]))/).filter((x) => x.trim()).map((t, i) => ({ ref: `段${i + 1}`, text: t }));
  if (stage === 'quiz') return (c.questions || []).map((q, i) => ({ ref: q.id || `q${i + 1}`, text: flatText(q) }));
  if (stage === 'homework') return (c.tasks || []).map((t, i) => ({ ref: t.id || `hw${i + 1}`, text: flatText(t) }));
  if (stage === 'video') { const u = (c.storyboard || []).map((s, i) => ({ ref: `镜${i + 1}`, text: flatText(s) })); if (c.narrationScript) u.push({ ref: '口播', text: flatText(c.narrationScript) }); return u; }
  return [];
}

/** ③ 覆盖矩阵：知识点 × 5 类产物（只统计该节已有产物的阶段；没产物=n/a 不算缺口）*/
function buildCoverageMatrix({ graph, glossary = null, artifacts = [] } = {}) {
  const gItems = glossary?.items || [];
  const latest = {}; STAGES.forEach((s) => { latest[s] = latestByLesson(artifacts, STAGE_TYPE[s]); });
  const unitCache = new Map();
  const unitsFor = (stage, ln) => { const k = `${stage}:${ln}`; if (!unitCache.has(k)) { const a = latest[stage].get(ln); unitCache.set(k, a ? unitsOf(stage, a).map((u) => ({ ...u, n: normLite(u.text) })) : null); } return unitCache.get(k); };
  const rows = [];
  for (const n of (graph?.nodes || []).filter((x) => x.status !== 'rejected')) {
    const keys = keysFor(n, gItems);
    const lns = [n.lessonNumber, ...(n.alsoIn || [])];
    const cells = {};
    for (const s of STAGES) {
      let units = null; const where = [];
      for (const ln of lns) { const u = unitsFor(s, ln); if (!u) continue; units = units || []; u.forEach((x) => { if (keys.some((k) => textHit(x.n, k))) where.push(x.ref); }); }
      cells[s] = units === null ? { state: 'na', count: 0, where: [] } : { state: where.length ? 'hit' : 'miss', count: where.length, where: where.slice(0, 6) };
    }
    const applicable = STAGES.filter((s) => cells[s].state !== 'na');
    const missing = applicable.filter((s) => cells[s].state === 'miss');
    rows.push({ kpId: n.id, label: labelOf(n), lessonNumber: n.lessonNumber, status: n.status, kinds: n.kinds, cells, applicable, missing });
  }
  const stats = { kpTotal: rows.length, covered: {}, fullyCovered: 0, gaps: 0 };
  STAGES.forEach((s) => { const app = rows.filter((r) => r.cells[s].state !== 'na'); stats.covered[s] = { applicable: app.length, hit: app.filter((r) => r.cells[s].state === 'hit').length }; });
  stats.fullyCovered = rows.filter((r) => r.applicable.length && !r.missing.length).length;
  stats.gaps = rows.filter((r) => r.missing.length).length;
  const gaps = rows.filter((r) => r.missing.length).map((r) => ({ kpId: r.kpId, label: r.label, lessonNumber: r.lessonNumber, missing: r.missing.map((s) => STAGE_TITLE[s]) }));
  const perLesson = (graph?.lessons || []).map((l) => { const rs = rows.filter((r) => r.lessonNumber === l.lessonNumber); return { lessonNumber: l.lessonNumber, title: l.title, kp: rs.length, fullyCovered: rs.filter((r) => r.applicable.length && !r.missing.length).length, gaps: rs.filter((r) => r.missing.length).length }; });
  return { builtAt: new Date().toISOString(), stages: STAGES.map((s) => ({ key: s, title: STAGE_TITLE[s] })), rows, stats, gaps, perLesson };
}

/** ④ 注入文本：本节知识点 + 本节术语 + 衔接链（供六条生成链路）*/
function lessonKnowledgeText(notebook, lessonNumber, opts = {}) {
  const graph = notebook?.knowledgeGraph; const ln = num(lessonNumber);
  if (!graph || !Array.isArray(graph.nodes) || !graph.nodes.length || !ln) return '';
  const gItems = notebook?.glossary?.items || [];
  const lines = [];
  const cur = activeNodes(graph, ln).sort((a, b) => (a.status === 'confirmed' ? 0 : 1) - (b.status === 'confirmed' ? 0 : 1));
  if (cur.length) {
    lines.push('【本节知识点（来自老师已确认的教学设计 · 每条都要讲到/考到；不许换主题、不许漏条）】');
    cur.forEach((n, i) => lines.push(`${i + 1}. ${labelOf(n)}${n.status === 'confirmed' ? '' : '（老师待过目）'}`));
  }
  // 术语：本节首现的 + 本节知识点挂到的，≤12
  const termIds = new Set(cur.flatMap((n) => n.termIds || []));
  const terms = gItems.filter((g) => g.status === 'confirmed' && (g.firstLesson === ln || termIds.has(g.id))).slice(0, 12);
  if (terms.length) lines.push(`【本节术语表（正式名 · 别名一律改写为正式名）】${terms.map((g) => `${g.prefLabel}${(g.altLabels || []).length ? `（别名：${g.altLabels.slice(0, 3).join('/')}）` : ''}`).join('；')}`);
  // 衔接链
  const facts = notebook?.courseFacts;
  const titleOf = (k) => (facts?.lessons || []).find((l) => l.session === k)?.title || (graph.lessons || []).find((l) => l.lessonNumber === k)?.title || '';
  const prevN = activeNodes(graph, ln - 1).slice(0, 3); const nextN = activeNodes(graph, ln + 1).slice(0, 3);
  const link = [];
  if (prevN.length) link.push(`上一节（第${ln - 1}次课「${titleOf(ln - 1)}」）的知识点：${prevN.map(labelOf).join('、')}——开头回顾只许引用这几条`);
  else if (ln === 1 || !(graph.lessons || []).some((l) => l.lessonNumber === ln - 1)) link.push('本节没有上一节：开头不写"上节课我们…"');
  if (nextN.length) link.push(`下一节（第${ln + 1}次课「${titleOf(ln + 1)}」）的知识点：${nextN.map(labelOf).join('、')}——末尾预告只许用这个，不许编`);
  if (link.length) lines.push(`【衔接链】${link.join('；')}`);
  // 三期：跨节开场雷同（审计：第4/8节开场前 20 字相同）——把其他节已用开场句列出来禁复用
  const used = usedOpenings(opts.artifacts || [], ln).slice(0, 12);
  if (used.length) lines.push(`【已用开场句（其他节已用，本节禁止复用、禁止只改几个字）】${used.map((u) => `第${u.lessonNumber}节「${u.opening}」`).join('；')}`);
  return lines.join('\n');
}

/** 讲稿开场句（"教师讲述"后的第一句，≤40 字）——复核 INV11 与注入"禁复用"共用同一实现 */
function openingLineOf(script) {
  const s = String(script || '');
  // 2026-10-04 专题讲义：开场句 = 正文第一句（跳过标题 / 导语引用），否则会退回 # 标题行，INV11 开场雷同检查失效
  const lfx = require('../../shared/lecture-format');
  if (lfx.isTopicLecture(s)) return lfx.openingLine(s);
  const m = s.match(/教师讲述[:：]\*{0,2}\s*\n+\s*([^\n]{4,80})/) || s.match(/^\s*([^\n]{4,80})/);
  if (!m) return '';
  return m[1].replace(/^[\s*>#-]+/, '').split(/[。！？!?]/)[0].trim().slice(0, 40);
}
/** 其他节已用的开场句（给注入：禁复用；给复核：INV11）*/
function usedOpenings(artifacts, exceptLesson) {
  const out = [];
  for (const [ln, a] of latestByLesson(artifacts || [], 'lecture_final')) {
    if (Number(ln) === Number(exceptLesson)) continue;
    const o = openingLineOf(a?.content?.finalScript || a?.content?.draftScript || '');
    if (o) out.push({ lessonNumber: Number(ln), opening: o });
  }
  return out;
}

/**
 * 学校教学规范块（C3 · 2026-09-30 课程会话重构方案 §2.4）：课程规范包快照的 extraRules（老师显式选包时落成文字）。
 *   为空（没选包 / 广纺织 / 通用包）→ ''，对注入结果零影响（广纺织金样逐字不变，verify-norm-golden）。
 *   块标题放 prompts/norm-packs/extra-rules-block.md（H5）；规则文字来自包数据（内置包的文字在 prompts/norm-packs/<id>/*.md，
 *   管理员新建的包存平台表 norm_packs）。取规则只经 shared/teaching-mode.normExtraRulesOf（单一入口）。
 */
let _rulesHeader = null;
function normRulesBlock(notebook) {
  const rules = require('../../shared/teaching-mode').normExtraRulesOf(notebook || {});
  if (!rules.length) return '';
  if (_rulesHeader === null) {
    _rulesHeader = require('fs').readFileSync(require('path').join(__dirname, '../../../prompts/norm-packs/extra-rules-block.md'), 'utf8').replace(/\r\n/g, '\n').trim();
  }
  return [_rulesHeader, ...rules.map((r) => `- ${r}`)].join('\n');
}

/**
 * 六条生成链路统一注入：课程级事实 + 本节知识层 + 学校教学规范（C3，为空不输出）+ 老师偏好（D1，为空不输出）
 * @param {Object} opts  { artifacts?（讲稿：其他节开场句）, stage?（本链环节：design / ppt / lecture / quiz / homework / video——
 *   D1 老师偏好按环节过滤；不传只注入「全部环节」的偏好）,
 *   prefsLessonNumber?（D2：只给老师偏好的「按节」过滤用的本节节次——课件 / 测验两处调用传的 lessonNumber 历来是 0
 *   〔generatePptPlan 按 designId 取设计、测验按课件 metadata 取 lessonMeta，都不带节次〕，按节偏好在那两条链上永远对不上；
 *   只修偏好这一处，不动前三块用的 lessonNumber——否则课程事实 / 本节知识层的注入也会变，广纺织金样与存量课 prompt 都会动）}
 */
function contextInjectionText(notebook, lessonNumber, opts = {}) {
  const parts = [];
  try { parts.push(factsSvc.courseFactsText(notebook?.courseFacts, lessonNumber)); } catch (_) { /* ignore */ }
  try { parts.push(lessonKnowledgeText(notebook, lessonNumber, opts)); } catch (_) { /* ignore */ }
  try { parts.push(normRulesBlock(notebook)); } catch (_) { /* ignore */ }
  // D1（2026-09-30 · 方案 §2.5）：老师偏好块放最后；没有适用的生效偏好 → ''（广纺织金样逐字不变，verify-teacher-prefs）
  try { parts.push(require('./teacher-prefs.service').prefsBlock(notebook, { stage: (opts && opts.stage) || null, lessonNumber: Number((opts && opts.prefsLessonNumber) || lessonNumber) || 0 })); } catch (_) { /* ignore */ }
  return parts.filter(Boolean).join('\n\n');
}

/** ⑤ 质检软条款（提示级）：INV9 覆盖（本节知识点在本产物里未出现）+ INV10 衔接（讲稿开头未回顾上一节）*/
function knowledgeCoverageChecks(stage, artifact, notebook, where, opts = {}) {
  const out = [];
  const graph = notebook?.knowledgeGraph; if (!graph || !STAGES.includes(stage)) return out;
  const ln = lessonOf(artifact); if (!ln) return out;
  const gItems = notebook?.glossary?.items || [];
  const nodes = activeNodes(graph, ln); if (!nodes.length) return out;
  const units = unitsOf(stage, artifact).map((u) => normLite(u.text));
  const all = units.join('\n');
  const miss = nodes.filter((n) => !keysFor(n, gItems).some((k) => textHit(all, k)));
  // 2026-08-26 F30：video 是「片头导入视频」（F19 定位）——只提取 2-3 个核心知识点，
  //   不应要求全覆盖。改为：覆盖数 >= min(2, 总数) 即达标；完全没碰知识点才提示。
  if (stage === 'video') {
    const hit = nodes.length - miss.length;
    if (hit >= Math.min(2, nodes.length)) return out;
    out.push({ level: 'info', code: 'INV9-coverage', where, fixable: false, detail: `微课片头仅覆盖 ${hit} 个知识点（建议至少点到 2 个核心知识点作导入锚点；片头定位不要求全覆盖）` });
    return out;
  }
  if (miss.length) out.push({ level: 'info', code: 'INV9-coverage', where, fixable: false, detail: `本节 ${nodes.length} 个知识点中 ${miss.length} 个在${STAGE_TITLE[stage]}里未出现：${miss.slice(0, 4).map(labelOf).join('、')}${miss.length > 4 ? ' 等' : ''}（提示级：知识点来自教学设计，${stage === 'quiz' ? '没考到' : '没讲到'}就是漏项）` });
  if (stage === 'lecture') {
    const prevN = activeNodes(graph, ln - 1);
    if (prevN.length) {
      const head = all.slice(0, Math.max(600, Math.floor(all.length * 0.15)));
      const hit = prevN.some((n) => keysFor(n, gItems).some((k) => textHit(head, k)));
      if (!hit) out.push({ level: 'info', code: 'INV10-link', where, fixable: true, detail: `讲稿开头未回顾上一节知识点（上一节：${prevN.slice(0, 3).map(labelOf).join('、')}）（提示级：衔接链要求开头引用其中至少一条）` });
    }
    // 三期：末尾预告必须点到下一节真实主题（审计：第1节末页未出现「命名之道」）
    const facts = notebook?.courseFacts;
    const nextTitle = (facts?.lessons || []).find((l) => l.session === ln + 1)?.title || (graph.lessons || []).find((l) => l.lessonNumber === ln + 1)?.title || '';
    const nextN = activeNodes(graph, ln + 1);
    if (nextTitle || nextN.length) {
      const tail = all.slice(Math.max(0, all.length - Math.max(600, Math.floor(all.length * 0.15))));
      const tHit = (nextTitle && textHit(tail, nextTitle)) || nextN.some((n) => keysFor(n, gItems).some((k) => textHit(tail, k)));
      if (!tHit) out.push({ level: 'info', code: 'INV10-next', where, fixable: true, detail: `讲稿末尾未预告下一节${nextTitle ? `「${nextTitle}」` : ''}${nextN.length ? `（下一节知识点：${nextN.slice(0, 3).map(labelOf).join('、')}）` : ''}（提示级：衔接链要求末尾点名下一节真实主题）` });
    }
    // 三期：跨节开场雷同（INV11）——与其他节开场前 20 字相同
    const mine = openingLineOf(artifact?.content?.finalScript || artifact?.content?.draftScript || '');
    if (mine && opts.artifacts) {
      const clash = usedOpenings(opts.artifacts, ln).find((u) => u.opening.slice(0, 20) === mine.slice(0, 20));
      if (clash) out.push({ level: 'info', code: 'INV11-opening', where, fixable: true, detail: `开场句与第${clash.lessonNumber}节相同：「${mine.slice(0, 24)}…」（提示级：每节开场要有本节特点，不许套模板）` });
    }
  }
  return out;
}

module.exports = {
  STAGES, STAGE_TYPE, STAGE_TITLE,
  proposeKnowledgePoints, buildKnowledgeGraph, applyTeacherEdits, buildCoverageMatrix,
  lessonKnowledgeText, contextInjectionText, normRulesBlock, knowledgeCoverageChecks,
  latestByLesson, unitsOf, flatText, textHit, keysFor, labelOf, activeNodes, normLite, openingLineOf, usedOpenings,
};
