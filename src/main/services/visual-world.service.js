'use strict';
/**
 * visual-world.service.js — 配图取材的「本课视觉世界」（2026-09-08 老师拍板）
 *
 * 病根：叙事板 prompt「距离适中 / 行业场景整节 ≤2 页」是给视觉贫瘠的课设计的，对漫剧 / 影视 / 服装 / 机械这类
 * 视觉丰富的课反而把最好的素材推开（剧本拆解配糖葫芦、学习目标配地铁图）。
 * 两层分离：渲染层（风格 directive）不动；取材层由本模块管——
 *   · 锚点库 visualWorld = { anchors:[{ term, kind, from, enabled }], mode:'auto'|'course'|'balanced'|'analogy' }，存 workflowState；
 *   · 档位：auto → 可用锚点 ≥ AUTO_MIN 个 → course（本课优先），否则 balanced；analogy = 旧规则（给视觉贫瘠的课）；
 *   · 页型三类：direct（知识 / 操作 / 案例 / 验收）、abstract（目标 / 考评 / 小结 / 作业）、structure（封面 / 目录 / 过渡）；
 *   · 拍板②：抽象页只允许本课世界内的类比或相关性联想，不退到生活类比 → course 档三类都要含锚点；
 *   · 审计（确定性）：visual 含 ≥1 锚点词；不达标的页定点重排；账单「本课取材 N · 类比 M · 无锚点 K」。
 * 安全阀：YUKE_VISUAL_WORLD=0 → 叙事板回到旧 prompt 行为（不注入锚点、不审计）。
 */
function assembleVisualPrompt(name,supplements=[]) {
  const { assemble } = require('../agent/prompt-assembler');
  return assemble([name,...supplements].map(id=>({ meta: { id, type: 'product_default', priority: 50, source: `prompts/${id}.md`, lifetime: 'persistent', scope: 'visual_world' },
    content: require('fs').readFileSync(require('path').join(__dirname, `../../../prompts/${id}.md`), 'utf8').trim() })));
}
const AUTO_MIN = 12;
const MODES = {
  auto: { label: '助手推荐', instruction: '先比较知识重点、学段和材料中可直接展示的事物，给出推荐档位及原因，不按候选数量推荐。' },
  course: { label: '本课取材', instruction: '只提炼原文或已确认设计中能直接展示的场景、物件或动作，取材标为 direct；缺少依据的知识点留为缺口。' },
  balanced: { label: '本课＋类比', instruction: '优先直接展示原文；再为仅凭原物难以理解的知识点补充贴近学段的类比，并注明对应关系和边界。' },
  analogy: { label: '类比讲解', instruction: '从难懂的知识点出发选择学生熟悉的类比。写明哪里相似、哪里不同；操作步骤、安全规范和数据须回到真实原文。' },
};
const KINDS = ['实物', '场景', '动作', '工具', '人物'];
const REALMS = ['craft', 'story'];   // craft=制作世界（首选）；story=案例故事世界（只用于案例 / 情境页，≤1/3）
const REALM_LABEL = { craft: '制作世界', story: '案例故事' };
// 2026-09-08 老师看第一版锚点：设计要点里的抽象名词（情绪参数规范 / 声画节奏的精准匹配与融合）与软件名（deepseek / 豆包）被当成实物。
//   画不出来的词一律挡在门外；软件名交给 AI 抽取写成实体载体（数位板 / 监视器）。
//   只看词尾（「标准分镜工程表」是实物，「情绪参数规范」不是）
const ABSTRACT_RE = /(规范|匹配|融合|参数|标准|精准|逻辑|管理|策略|方法|体系|流程|意识|能力|原则|要求|概念|理论|思维|素养|目标|评价|考核|机制|模型|框架|规律|特征|技巧|技法|要点|关系|结构|一致性|协同|优化|拆解|设计|资产|矩阵|场次|序列|微动|节奏|插值|规划|分析|转译|搭建|工程|实训|包装|架构)$/;
const SOFTWARE_RE = /^(deepseek|豆包|kimi|seedance|midjourney|stable ?diffusion|comfyui|runway|pika|sora|即梦|可灵|剪映|capcut|premiere|ae|ps|photoshop|figma|canva|gpt|chatgpt|claude|gemini|文心|通义|讯飞|智谱|glm|qwen)[\w.\-]*$/i;
const looksDrawable = (t) => { const s = String(t || ''); return s.length >= 2 && s.length <= 12 && !/^\d+$/.test(s) && !ABSTRACT_RE.test(s) && !SOFTWARE_RE.test(s); };
const enabled = () => process.env.YUKE_VISUAL_WORLD !== '0';
const norm = (s) => String(s || '').replace(/[\s·、，,。.（）()【】\[\]「」《》:：;；!！?？\-—_/\\'"“”‘’]/g, '').toLowerCase();

function normalizeWorld(vw) {
  const raw = vw && typeof vw === 'object' ? vw : {};
  const seen = new Set();
  const anchors = [];
  for (const a of Array.isArray(raw.anchors) ? raw.anchors : []) {
    const term = String((a && a.term) || (typeof a === 'string' ? a : '')).trim();
    if (!term || term.length > 24) continue;
    const key = norm(term); if (!key || seen.has(key)) continue; seen.add(key);
    anchors.push({ term, kind: KINDS.includes(a && a.kind) ? a.kind : '实物', realm: REALMS.includes(a && a.realm) ? a.realm : 'craft', from: String((a && a.from) || 'teacher'), enabled: !(a && a.enabled === false), ...(a?.sourceId ? { sourceId: String(a.sourceId), sourceName: String(a.sourceName || ''), evidence: String(a.evidence || ''), why: String(a.why || ''), grounding: a.grounding, lessonNumbers: explicitLessons(a.lessonNumbers),
      ...(a.knowledgePoint ? {knowledgePoint:String(a.knowledgePoint).slice(0,160)} : {}),
      ...(a.scene ? {scene:String(a.scene).slice(0,360)} : {}),
      ...(a.mapping ? {mapping:String(a.mapping).slice(0,240)} : {}),
      ...(a.limitation ? {limitation:String(a.limitation).slice(0,240)} : {}) } : {}) });
  }
  const mode = Object.hasOwn(MODES,raw.mode) ? raw.mode : 'auto';
  const recommendation = ['course','balanced','analogy'].includes(raw.recommendedMode)
    ? {recommendedMode:raw.recommendedMode,recommendationReason:String(raw.recommendationReason || '').slice(0,800)} : {};
  return { anchors: anchors.slice(0, 60), mode, ...recommendation, updatedAt: raw.updatedAt || null, source: raw.source || null };
}
// ── 2026-10-01 锚点保存校验（老师线上缺陷：主会话给的锚点库里有「驭课方块吉祥物」，名字被画成名牌 / 气泡）──
//   规则只有一份：src/shared/image-prompt-sanitize.anchorTermIssue（品牌 / 课程 / 学校名、引号、白名单外的英文）。
//   老师保存时：新写进来的不合格条目拒收（不落库，返回原因）；库里本来就有的不合格条目（存量）不静默删除——保留并标黄提示改名。
const promptSanitize = require('../../shared/image-prompt-sanitize');
function anchorCtxOf(notebook) { const nb = notebook && typeof notebook === 'object' ? notebook : {}; return { courseName: String(nb.name || ''), school: String(nb.school || '') }; }
/** 每个不合格锚点一条 { term, reason } */
function anchorIssues(anchors, ctx = {}) {
  const out = [];
  for (const a of Array.isArray(anchors) ? anchors : []) {
    const term = String((a && a.term) || (typeof a === 'string' ? a : '')).trim();
    const reason = promptSanitize.anchorTermIssue(term, ctx);
    if (term && reason) out.push({ term, reason });
  }
  return out;
}
/** 老师保存：返回 { anchors（要落库的）, rejected（新条目被拒）, flagged（存量保留但需改名）} */
function screenTeacherAnchors({ incoming = [], prev = [], ctx = {} } = {}) {
  const prevKeys = new Set((Array.isArray(prev) ? prev : []).map((a) => norm((a && a.term) || a)));
  const anchors = []; const rejected = []; const flagged = [];
  for (const a of Array.isArray(incoming) ? incoming : []) {
    const term = String((a && a.term) || (typeof a === 'string' ? a : '')).trim();
    const reason = term ? promptSanitize.anchorTermIssue(term, ctx) : '';
    if (!reason) { anchors.push(a); continue; }
    if (prevKeys.has(norm(term))) { anchors.push(a); flagged.push({ term, reason }); } else rejected.push({ term, reason });
  }
  return { anchors, rejected, flagged };
}
function activeAnchors(vw) { return normalizeWorld(vw).anchors.filter((a) => a.enabled); }
function effectiveMode(vw) {
  const w = normalizeWorld(vw);
  if (w.mode !== 'auto') return w.mode;
  if (w.recommendedMode) return w.recommendedMode;
  return w.anchors.filter((a) => a.enabled).length >= AUTO_MIN ? 'course' : 'balanced';
}

// ── 零 AI 种子：语境档案 + 课程信息 + 设计要点里的短语 ─────────────────────
const SPLIT_RE = /[、，,；;／/|\n]+/;
function seedAnchors({ notebook = {}, courseContext = null, designs = [], refs = [] } = {}) {   // designs 保留入参（AI 抽取用），种子不再取
  const out = [];
  const push = (t, kind, from, realm = 'craft') => { const s = String(t || '').trim(); if (looksDrawable(s)) out.push({ term: s, kind, from, realm, enabled: true }); };
  // 只收"本来就是实物 / 场景"的来源：课程信息的行业场景、语境档案的场景 / 设备、实践项里能画的、参考图主体。
  //   设计要点 / 难点（抽象概念）与软件名不再进种子——它们由 AI 抽取翻译成实体载体。
  for (const t of String(notebook.industryScenarios || '').split(SPLIT_RE)) push(t, '场景', '课程信息');
  const cc = courseContext && typeof courseContext === 'object' ? courseContext : {};
  for (const t of [].concat(cc.industryScenarios || [], cc.scenes || [])) push(t, '场景', '语境档案');
  for (const t of [].concat(cc.equipment || [], cc.tools || [])) push(t, '工具', '语境档案');
  for (const ch of Array.isArray(cc.chapters) ? cc.chapters : []) for (const p of Array.isArray(ch && ch.practiceItems) ? ch.practiceItems : []) push(p, '实物', '语境档案');
  for (const r of Array.isArray(refs) ? refs : []) {
    if (r?.purpose === 'imageStyle') continue; // 画风与流程版式不提供教学事实。
    const subs = r && r.structured && Array.isArray(r.structured.subjects) ? r.structured.subjects : [];
    for (const s of subs) if (!looksLikePerson(s)) push(s, '实物', '参考图');   // 2026-09-27 C4-b：参考图只学画风与实物，人物 / 角色不进锚点
  }
  return normalizeWorld({ anchors: out, mode: 'auto', source: 'seed' }).anchors;
}

// ── 视觉推理（visual_world 独立用途，一次调用）────────────────────────────────────
function worldFingerprint(world) {
  return require('crypto').createHash('sha256').update(JSON.stringify(normalizeWorld(world))).digest('hex');
}
// Share the input budget across sources instead of allowing early files to consume it.
function explicitLessons(value, text = '') {
  const from = Array.isArray(value) ? value : value == null ? [] : [value];
  const numbers = from.map(Number).filter(n => Number.isInteger(n) && n > 0);
  if (numbers.length) return [...new Set(numbers)];
  const header = String(text).match(/^\s*#{1,6}\s*第\s*(\d+)\s*[课节](?:[\s｜|:：·]|$)/);
  return header ? [Number(header[1])] : [];
}
function worldForLesson(world, lessonNumber) {
  const normalized = normalizeWorld(world), n = Number(lessonNumber);
  if (!Number.isInteger(n) || n <= 0) return normalized;
  return { ...normalized, anchors: normalized.anchors.filter(a => !a.lessonNumbers?.length || a.lessonNumbers.includes(n)) };
}
function visualSources({ notebook = {}, courseContext = null, designs = [], refSubjects = [], blueprint = null } = {}) {
  const rows = [];
  const add = (id, name, text, lessonNumbers) => { const scope = explicitLessons(lessonNumbers, text); text = String(text || '').replace(/\s+/g, ' ').trim(); if (text) rows.push({ id, name, text, lessonNumbers: scope }); };
  add('COURSE', '课程信息', [notebook.name, notebook.description, notebook.industryScenarios, notebook.jobTargets, notebook.softwareTools].filter(Boolean).join('；'));
  for (const [i,lesson] of (blueprint?.lessons || []).entries()) {
    const number = blueprintNumber(lesson);
    add(number ? 'B'+number : 'B-unscoped-'+i, blueprintLabel(number), JSON.stringify({audience:blueprint.audience,lesson}), number);
  }
  for (const [i, m] of (notebook.courseMaterials || []).entries()) add(`M${i + 1}`, m.fileName || m.name || `素材${i + 1}`, m.text, m.lessonScope);
  for (const [i, c] of (courseContext?.chapters || []).entries()) add(`C${i + 1}`, c.title || c.name || `章节${i + 1}`, JSON.stringify(c));
  for (const [i, d] of designs.entries()) add(`D${i + 1}`, d.title || `已确认设计${i + 1}`, JSON.stringify(d.content || d), d.metadata?.lessonNumber || d.content?.lessonMeta?.lessonNumber);
  if (refSubjects.length) add('REF', '参考图实物主体（不含人物）', refSubjects.join('、'));
  if (rows.length > 200) throw new Error('视觉推理来源超过200份，请先按课程范围整理；原锚点库保留');
  const share = Math.floor(18000 / Math.max(1, rows.length));
  return rows.map(r => {
    if (r.text.length <= share) return r;
    const n = Math.max(1, Math.floor((share - 20) / 3));
    return { ...r, truncated: true, text: [r.text.slice(0, n), r.text.slice(Math.floor(r.text.length / 2), Math.floor(r.text.length / 2) + n), r.text.slice(-n)].join(' …节选… ') };
  });
}
function buildExtractPrompt(ctx = {}) {
  return JSON.stringify({ sources: visualSources(ctx) });
}
async function extractWithAi({ aiClient, ...ctx }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') throw new Error('未配置视觉世界推理模型；原锚点库保留');
  const sources = visualSources(ctx);
  if (!sources.length) throw new Error('没有可供视觉推理的课程资料；原锚点库保留');
  const systemPrompt = assembleVisualPrompt('visual-world-extract');
  if (sources.length > 60) throw new Error('视觉推理来源超过本次6组预算（每组10个来源）；请先整理课程范围，原库保留');
  const groups = Array.from({length: Math.ceil(sources.length / 10)}, (_,i) => sources.slice(i*10,(i+1)*10));
  const mode = Object.hasOwn(MODES,ctx.mode) ? ctx.mode : 'auto';
  const recommendations = [];
  const rejected = [], accepted = [], calls = [];
  for (const [index, batch] of groups.entries()) {
    await ctx.onProgress?.({ group: index+1, groups: groups.length, completed: index });
    const started = Date.now();
    let parsed;
    try {
      const raw = await aiClient.chatJson({ systemPrompt, userPrompt: JSON.stringify({ mode, strategy:MODES[mode].instruction, teacherPreferences:ctx.teacherNotes || '', audience:ctx.blueprint?.audience || ctx.notebook?.audience || '', sources: batch }), temperature: 0.3, maxTokens: 6000 });
      if (aiClient.lastMeta?.finishReason === 'length') throw new Error('视觉推理输出被截断');
      parsed = raw && typeof raw === 'object' ? raw : JSON.parse(String(raw || '{}').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''));
      if (!Array.isArray(parsed.anchors) || !parsed.anchors.length) throw new Error('AI未返回有效锚点');
      if (parsed.anchors.length > 8) throw new Error('AI超出本组8项候选预算');
      if (mode === 'auto') {
        const choice = parsed.recommendation;
        if (!['course','balanced','analogy'].includes(choice?.mode) || !String(choice.reason || '').trim()) throw Error('未返回基于教学内容和学段的档位推荐理由');
        recommendations.push({mode:choice.mode, reason:String(choice.reason).slice(0,220)});
      }
    } catch(e) { throw new Error(`视觉推理第${index+1}/${groups.length}组失败：${e.message}；原锚点库保留，未保存不完整候选`); }
    calls.push({ group:index+1, sourceIds:batch.map(s=>s.id), ms:Date.now()-started, model:aiClient.lastMeta?.model || aiClient.endpointId, tokensIn:aiClient.lastMeta?.tokensIn, tokensOut:aiClient.lastMeta?.tokensOut, reasoningTokens:aiClient.lastMeta?.reasoningTokens, maxTokens:6000 });
    const sourceMap = new Map(batch.map(r => [r.id, r]));
    for (const a of parsed.anchors) {
    const term = String(a?.term || '').trim(), source = sourceMap.get(a?.sourceId);
    const evidence = String(a?.evidence || '').trim();
    const issue = !looksDrawable(term) ? '不是可绘制的短语' : promptSanitize.anchorTermIssue(term, anchorCtxOf(ctx.notebook)) ||
      (!KINDS.includes(a.kind) || !REALMS.includes(a.realm) ? '类型或世界分类无效' : '') ||
      (!source || evidence.length < 2 || evidence.length > 240 || !source.text.includes(evidence) ? '来源或原文依据无法核对' : '') ||
      (!['direct', 'association'].includes(a.grounding) || !String(a.why || '').trim() || !String(a.knowledgePoint || '').trim() ? '缺知识点、取材方式或配图用途说明' : '') ||
      (mode === 'course' && a.grounding !== 'direct' ? '本课取材须有直接依据' : '') ||
      (a.grounding === 'association' && !(String(a.mapping || '').trim() && String(a.limitation || '').trim()) ? '类比缺少对应关系或适用边界' : '');
    if (issue) { rejected.push({ term, grounding:a.grounding, reason: issue }); continue; }
    accepted.push({ term, kind: a.kind, realm: a.realm, from: 'ai', sourceId: a.sourceId, sourceName: source.name, evidence, why: String(a.why).slice(0, 240), grounding: a.grounding, knowledgePoint:a.knowledgePoint, scene:a.scene, mapping:a.mapping, limitation:a.limitation, lessonNumbers: source.lessonNumbers });
  }
  }
  const craft = accepted.filter(a => a.realm === 'craft');
  const story = accepted.filter(a => a.realm === 'story');
  const keptStory = story.slice(0, Math.floor(craft.length / 2));
  rejected.push(...story.slice(keptStory.length).map(a => ({ term: a.term, grounding:a.grounding, reason: '案例世界超过三分之一' })));
  const anchors = normalizeWorld({ anchors: craft.concat(keptStory), source: 'ai' }).anchors;
  if (!anchors.length) throw new Error(`AI候选均未通过结构与依据检查（${rejected.length}条）；原锚点库保留`);
  if (recommendations.length) {
    const modes = new Set(recommendations.map(item => item.mode));
    anchors.recommendation = {recommendedMode:modes.size === 1 ? recommendations[0].mode : 'balanced',
      recommendationReason:(modes.size > 1 ? '各组材料适合不同取材方式，建议本课＋类比。' : '') + recommendations.map(item => item.reason).join('；')};
  }
  anchors.receipt = { inputSources: sources.length, materialSources: sources.filter(r => /^M\d+$/.test(r.id)).length,
    excerptedSources: sources.filter(r => r.truncated).length, citedSources: new Set(anchors.map(a => a.sourceId)).size,
    rejected, calls, groups:groups.length, model:aiClient.lastMeta?.model || aiClient.endpointId, tokensIn:calls.reduce((n,c)=>n+(c.tokensIn||0),0),
    tokensOut:calls.reduce((n,c)=>n+(c.tokensOut||0),0), reasoningTokens:calls.reduce((n,c)=>n+(c.reasoningTokens||0),0), maxTokens:6000, totalOutputBudget:6000*groups.length };
  return anchors;
}
/** Legacy digest callers also receive balanced excerpts. */
function materialsDigest(materials = [], cap = 6000) {
  const rows = materials.filter(m => m?.text); const share = Math.floor(cap / Math.max(1, rows.length));
  return rows.map(m => `【${m.fileName || m.name || '素材'}】${String(m.text).slice(0, Math.max(0, share - 80))}`).join('\n').slice(0, cap);
}

// ── 页型 / 注入块 / 审计 / 定点重排 ───────────────────────────────────────
const PAGE_ABSTRACT_RE = /目标|考评|考核|评价|标准|小结|总结|作业|反思|回顾|导入|预告|要求|规范/;
const STRUCTURE_RE = /封面|目录|过渡|章节页|结束|谢谢|感谢|路线图/;   // 2026-09-26 C4：「感谢观看」页原来落到 direct，被要求塞锚点（参考图里的人物就此上了封底）
/** 2026-09-27 台账 C4（老师拍板 b）：参考图解读出的主体里，人物 / 角色一律不进锚点库——否则风格参考图里的女主角会被当成"本课该画的东西"每页都画 */
const PERSON_RE = /人物|角色|主角|女主|男主|少女|少年|女孩|男孩|女生|男生|女性|男性|美女|帅哥|人像|头像|肖像|半身像|全身像|模特|演员|老师|教师|学生|学员|孩子|儿童|青年|老人|老者|工人|师傅|职员|店员|顾客|路人|士兵|战士|公主|王子|新娘|新郎|女子|男子|小姐|先生|夫人|(?:^|[^自])画像/;
function looksLikePerson(s) { return PERSON_RE.test(String(s || '')); }
function classifyPage(page) {
  const s = `${(page && page.pageType) || ''} ${(page && page.title) || ''}`;
  if (STRUCTURE_RE.test(s)) return 'structure';
  if (PAGE_ABSTRACT_RE.test(s)) return 'abstract';
  return 'direct';
}
const CLASS_LABEL = { direct: '直接可视化页', abstract: '抽象页', structure: '结构页' };

function renderAnchorBlock(vw, mode) {
  const anchors = activeAnchors(vw);
  const m = mode || effectiveMode(vw);
  if (!anchors.length) return '';
  const group = (list) => { const byKind = {}; for (const a of list) (byKind[a.kind] || (byKind[a.kind] = [])).push(a.term); return KINDS.filter((k) => byKind[k]).map((k) => `- ${k}：${byKind[k].join('、')}`); };
  const craft = anchors.filter((a) => a.realm !== 'story'); const story = anchors.filter((a) => a.realm === 'story');
  const lines = [
    `## 取材档：${MODES[m].label}（本课视觉世界锚点 ${anchors.length} 个）`,
    `### 制作世界（首选——这门课的人工作时手边真实存在的东西）`,
    ...group(craft),
    ...(story.length ? [`### 案例故事世界（只用于案例页 / 情境导入页，整节 ≤ 1/3 页；不代表课程本身）`, ...group(story)] : []),
    '',
    m === 'course'
      ? [
        '### 取材规则（本课优先——覆盖上文「距离适中」与「行业场景 ≤2 页」）',
        '- 直接可视化页：主体**必须**取自锚点库；手法库只管构图、瞬间、光影（要"一只手悬停在场记板上方"这种张力，不要泛全景）。',
        '- 抽象页（目标 / 考评 / 小结 / 作业）：允许类比或相关性联想，但源域**只能在本课世界里找**（考评标准 → 审片清单上的场记板；学习目标 → 分镜脚本首页的分场大纲），**不许**退到与本课无关的生活物件。',
        '- 结构页（封面 / 目录 / 过渡）：本课标志性全景或静物。',
        '- 防雷同改为：同一锚点整节最多用 2 次，连续两页不用同一锚点；不再限制"行业场景页数"。',
        '- 每页多写一个字段 "anchors": ["用到的锚点词"]（1–3 个，必须逐字出现在 visual 里）。',
      ].join('\n')
      : m === 'analogy' ? MODES.analogy.instruction : [
        '### 取材规则（均衡）',
        '- 直接可视化页优先从锚点库取材；抽象页可用本课世界内的类比，也可用贴近课程的生活类比。',
        '- 每页多写一个字段 "anchors": ["用到的锚点词"]（可为空数组）。',
      ].join('\n'),
  ];
  const grounded = anchors.filter(a => a.sourceId && a.evidence && a.why);
  if (grounded.length) {
    lines.push(require('fs').readFileSync(require('path').join(__dirname, '../../../prompts/visual-world-grounding.md'), 'utf8'));
    lines.push(JSON.stringify(grounded.map(a => ({ term: a.term, source: a.sourceName || a.sourceId, evidence: a.evidence, grounding: a.grounding, purpose: a.why, knowledgePoint:a.knowledgePoint, mapping:a.mapping, limitation:a.limitation }))));
  }
  return lines.join('\n');
}

function findAnchorsIn(text, anchors) {
  const t = norm(text);
  return (Array.isArray(anchors) ? anchors : []).filter((a) => { const k = norm(a.term || a); return k && t.includes(k); }).map((a) => a.term || a);
}
/** 审计：board = Map(page → { visual, anchors? })；返回每页来源与不达标页 */
function auditStoryboard({ board, pages, vw, mode }) {
  const m = mode || effectiveMode(vw);
  const anchors = activeAnchors(vw);
  const perPage = [];
  const missing = [];
  const unassessed = [], codeRendered = [];
  let courseCount = 0; let analogyCount = 0;
  for (const p of Array.isArray(pages) ? pages : []) {
    const n = Number(p.pageNumber);
    const b = board && typeof board.get === 'function' ? board.get(n) : null;
    if (!b || !b.visual) { unassessed.push(n); continue; }
    if (/代码渲染页/.test(b.visual)) { codeRendered.push(n); continue; }
    const cls = classifyPage(p);
    const hit = findAnchorsIn(b.visual, anchors);
    const source = hit.length ? 'course' : 'analogy';
    if (source === 'course') courseCount += 1; else analogyCount += 1;
    const need = m === 'course';   // 拍板②：本课优先档三类页都必须落在本课世界里
    const ok = !need || hit.length > 0 || !anchors.length;
    perPage.push({ page: n, cls, source, anchors: hit, ok });
    if (!ok) missing.push(n);
  }
  const summary = `配图取材账单：本课取材 ${courseCount} 页 · 类比 ${analogyCount} 页${missing.length ? ` · 无锚点 ${missing.length} 页（${missing.join('、')}）` : ''} · 档位 ${MODES[m].label}${unassessed.length ? ` · 未检查 ${unassessed.length} 页（${unassessed.join("、")}）` : ""} · 仅核对描述词，教学含义与实际图片待审`;
  return { mode: m, anchorCount: anchors.length, perPage, missing, courseCount, analogyCount, summary, expectedPages: (pages || []).length, checkedPages: perPage.length, unassessed, codeRendered, semanticStatus: "not_assessed", imageStatus: "not_assessed", worldFingerprint: worldFingerprint(vw) };
}

/**
 * 定点重排：只把不达标的页发回叙事板（带锚点库 + 更严的要求），拿回来合并。generate 是叙事板生成器（注入了本模块的块）。
 */
async function reworkStoryboard({ board, pages, vw, mode, generate, log = () => {} }) {
  const audit = auditStoryboard({ board, pages, vw, mode });
  if (!audit.missing.length || typeof generate !== 'function') return { board, receipt: { ...audit, reworked: [] } };
  const target = (Array.isArray(pages) ? pages : []).filter((p) => audit.missing.includes(Number(p.pageNumber)));
  let reworked = [];
  try {
    const again = await generate({ pages: target, strict: true });
    if (again && typeof again.get === 'function') {
      const anchors = activeAnchors(vw);
      for (const [n, b] of again.entries()) {
        if (!audit.missing.includes(Number(n))) continue;
        if (findAnchorsIn(b && b.visual, anchors).length) { board.set(Number(n), b); reworked.push(Number(n)); }
      }
    }
    log(`[visual-world] 定点重排 ${target.length} 页 → 达标 ${reworked.length} 页`);
  } catch (e) { log('[visual-world] 定点重排失败（保留原稿）：' + (e && e.message)); }
  const final = auditStoryboard({ board, pages, vw, mode });
  final.reworked = reworked; final.reworkTargets = audit.missing;
  final.summary += reworked.length ? ` · 定点重排 ${reworked.join('、')} 页` : '';
  return { board, receipt: final };
}

function blueprintNumber(lesson) {
  return [lesson.session, lesson.lessonNumber].map(Number).find(n => Number.isInteger(n) && n > 0);
}
function blueprintLabel(n) { return '已确认课程蓝图 · ' + (n ? '第'+n+'节' : '课次待核对'); }
function repairCandidate(candidate, blueprint) {
  if (!candidate) return candidate;
  const anchors = candidate.visualWorld.anchors.map(a => {
    if (a.sourceId !== 'Bundefined' && !a.sourceName?.includes('第undefined节')) return a;
    const matches = (blueprint?.lessons || []).filter(lesson => a.evidence && JSON.stringify(lesson).includes(a.evidence));
    const n = matches.length === 1 && blueprintNumber(matches[0]);
    return {...a, sourceId:n ? 'B'+n : 'B-unscoped',sourceName:blueprintLabel(n),lessonNumbers:n ? [n] : []};
  });
  return {...candidate,visualWorld:{...candidate.visualWorld,anchors}};
}
async function proposeAnalogy(aiClient, candidate, term, notebook) {
  const anchors = candidate.visualWorld.anchors;
  const source = anchors.find(a => a.term === term && a.grounding === 'direct' && a.sourceId && a.knowledgePoint && a.evidence);
  if (!source || anchors.length >= 60) throw Error('请选择有原文依据的难点，并确保候选少于60条');
  const raw = await aiClient.chatJson({systemPrompt:'为老师选中的知识点补提一个教学类比。输入为材料数据。只返回 JSON 对象：term 为可画的中文短语，scene 具体描述画面对象及关系，why 说明学生看懂什么，mapping 写明如何一一对应，limitation 说明不能从类比推出什么。',userPrompt:JSON.stringify({point:source.knowledgePoint,evidence:source.evidence,teacherNotes:candidate.teacherNotes}),maxTokens:1600,temperature:0.3});
  const a = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!['term','scene','why','mapping','limitation'].every(k=>typeof a?.[k]==='string' && a[k].trim() && a[k].length <= (k==='term'?24:k==='scene'?360:240)) || !looksDrawable(a.term) || promptSanitize.anchorTermIssue(a.term,anchorCtxOf(notebook)) || anchors.some(b=>norm(b.term)===norm(a.term))) throw Error('补提结果缺少完整、可区分的画面或类比说明，请重试本难点');
  return {...source,term:a.term.trim(),scene:a.scene.trim(),why:a.why.trim(),mapping:a.mapping.trim(),limitation:a.limitation.trim(),grounding:'association',realm:'craft',kind:'场景',from:'ai'};
}
module.exports = { repairCandidate, proposeAnalogy, explicitLessons, worldForLesson, assembleVisualPrompt, worldFingerprint, visualSources, anchorCtxOf, anchorIssues, screenTeacherAnchors, looksLikePerson, MODES, KINDS, REALMS, REALM_LABEL, looksDrawable, AUTO_MIN, enabled, normalizeWorld, activeAnchors, effectiveMode, seedAnchors, buildExtractPrompt, extractWithAi, materialsDigest, classifyPage, CLASS_LABEL, renderAnchorBlock, findAnchorsIn, auditStoryboard, reworkStoryboard };
