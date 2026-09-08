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
const AUTO_MIN = 12;
const MODES = {
  auto: { label: '自动判' },
  course: { label: '本课优先' },
  balanced: { label: '均衡' },
  analogy: { label: '类比优先（旧规则）' },
};
const KINDS = ['实物', '场景', '动作', '工具'];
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
    anchors.push({ term, kind: KINDS.includes(a && a.kind) ? a.kind : '实物', from: String((a && a.from) || 'teacher'), enabled: !(a && a.enabled === false) });
  }
  const mode = MODES[raw.mode] ? raw.mode : 'auto';
  return { anchors: anchors.slice(0, 60), mode, updatedAt: raw.updatedAt || null, source: raw.source || null };
}
function activeAnchors(vw) { return normalizeWorld(vw).anchors.filter((a) => a.enabled); }
function effectiveMode(vw) {
  const w = normalizeWorld(vw);
  if (w.mode !== 'auto') return w.mode;
  return w.anchors.filter((a) => a.enabled).length >= AUTO_MIN ? 'course' : 'balanced';
}

// ── 零 AI 种子：语境档案 + 课程信息 + 设计要点里的短语 ─────────────────────
const SPLIT_RE = /[、，,；;／/|\n]+/;
function seedAnchors({ notebook = {}, courseContext = null, designs = [], refs = [] } = {}) {
  const out = [];
  const push = (t, kind, from) => { const s = String(t || '').trim(); if (s && s.length >= 2 && s.length <= 12 && !/^\d+$/.test(s)) out.push({ term: s, kind, from, enabled: true }); };
  for (const t of String(notebook.industryScenarios || '').split(SPLIT_RE)) push(t, '场景', '课程信息');
  for (const t of String(notebook.softwareTools || '').split(SPLIT_RE)) push(t, '工具', '课程信息');
  const cc = courseContext && typeof courseContext === 'object' ? courseContext : {};
  for (const t of [].concat(cc.industryScenarios || [], cc.equipment || [], cc.tools || [], cc.scenes || [])) push(t, '场景', '语境档案');
  for (const ch of Array.isArray(cc.chapters) ? cc.chapters : []) for (const p of Array.isArray(ch && ch.practiceItems) ? ch.practiceItems : []) push(p, '实物', '语境档案');
  for (const d of Array.isArray(designs) ? designs : []) {
    const c = (d && d.content) || d || {};
    for (const k of [].concat(c.keyPoints || [], c.difficulties || [])) push(k, '实物', '教学设计');
  }
  for (const r of Array.isArray(refs) ? refs : []) {
    const subs = r && r.structured && Array.isArray(r.structured.subjects) ? r.structured.subjects : [];
    for (const s of subs) push(s, '实物', '参考图');
  }
  return normalizeWorld({ anchors: out, mode: 'auto', source: 'seed' }).anchors;
}

// ── AI 抽取（extract 类用途，一次调用）────────────────────────────────────
function buildExtractPrompt({ notebook = {}, courseContext = null, designs = [], materialsDigest = '', refSubjects = [] } = {}) {
  const cc = courseContext && typeof courseContext === 'object' ? courseContext : {};
  const kps = [].concat(...(Array.isArray(designs) ? designs : []).map((d) => { const c = (d && d.content) || d || {}; return [].concat(c.keyPoints || [], c.difficulties || []); })).slice(0, 40);
  return [
    `## 课程：${notebook.name || ''}（${notebook.school || cc.school || ''} · ${notebook.className || ''}）`,
    notebook.description ? `课程简介：${String(notebook.description).slice(0, 400)}` : '',
    notebook.industryScenarios ? `行业场景：${notebook.industryScenarios}` : '',
    notebook.jobTargets ? `岗位：${notebook.jobTargets}` : '',
    notebook.softwareTools ? `工具软件：${notebook.softwareTools}` : '',
    Array.isArray(cc.chapters) && cc.chapters.length ? `章节：${cc.chapters.map((c) => c && c.title).filter(Boolean).slice(0, 20).join('；')}` : '',
    kps.length ? `教学设计要点：${kps.join('；')}` : '',
    refSubjects.length ? `老师上传的参考图里出现的主体：${refSubjects.join('；')}` : '',
    materialsDigest ? `## 备课素材节选\n${materialsDigest}` : '',
    '',
    '## 任务',
    '为这门课建一份「视觉世界锚点库」：列出 15–30 个**本课世界里可拍摄 / 可绘制的具体事物**，配图取材只从这里面取。',
    '- kind 四选一：实物（道具 / 器材 / 成品 / 文件实物）、场景（工作现场 / 教室 / 棚 / 车间）、动作（正在做的关键动作，写成"手在做什么"）、工具（软件界面之外的实体工具；软件只写其实体载体如"数位板"）。',
    '- 要具体到能画：写「分镜工程表」不写「流程」；写「场记板」不写「管理」。不要抽象名词、不要课程术语本身、不要文字 / 图表 / UI。',
    '- 参考图主体优先收录；素材里反复出现的实物优先。',
    '- 只输出 JSON：{ "anchors": [ { "term": "≤12字", "kind": "实物|场景|动作|工具", "why": "≤15字" } ] }',
  ].filter(Boolean).join('\n');
}
async function extractWithAi({ aiClient, ...ctx }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') return null;
  const systemPrompt = '你是课件配图的美术指导助理，只做「本课世界里有什么可拍摄的具体事物」的盘点。只输出 JSON。';
  const raw = await aiClient.chatJson({ systemPrompt, userPrompt: buildExtractPrompt(ctx), temperature: 0.3, maxTokens: 1500 });
  const parsed = raw && typeof raw === 'object' ? raw : JSON.parse(String(raw || '{}').replace(/^```(?:json)?/m, '').replace(/```$/m, ''));
  const list = Array.isArray(parsed && parsed.anchors) ? parsed.anchors : [];
  return normalizeWorld({ anchors: list.map((a) => ({ term: a && a.term, kind: a && a.kind, from: 'ai' })), mode: 'auto', source: 'ai' }).anchors;
}
/** 素材节选：每份素材头 1200 字 + 高频 2–4 字片段（零 AI），总 ≤ 6000 字 */
function materialsDigest(materials = [], cap = 6000) {
  const parts = [];
  for (const m of Array.isArray(materials) ? materials : []) {
    const t = String((m && m.text) || '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    parts.push(`【${(m && (m.fileName || m.name)) || '素材'}】${t.slice(0, 1200)}`);
  }
  return parts.join('\n').slice(0, cap);
}

// ── 页型 / 注入块 / 审计 / 定点重排 ───────────────────────────────────────
const ABSTRACT_RE = /目标|考评|考核|评价|标准|小结|总结|作业|反思|回顾|导入|预告|要求|规范/;
const STRUCTURE_RE = /封面|目录|过渡|章节页|结束|谢谢|路线图/;
function classifyPage(page) {
  const s = `${(page && page.pageType) || ''} ${(page && page.title) || ''}`;
  if (STRUCTURE_RE.test(s)) return 'structure';
  if (ABSTRACT_RE.test(s)) return 'abstract';
  return 'direct';
}
const CLASS_LABEL = { direct: '直接可视化页', abstract: '抽象页', structure: '结构页' };

function renderAnchorBlock(vw, mode) {
  const anchors = activeAnchors(vw);
  const m = mode || effectiveMode(vw);
  if (m === 'analogy' || !anchors.length) return '';
  const byKind = {};
  for (const a of anchors) (byKind[a.kind] || (byKind[a.kind] = [])).push(a.term);
  const lines = [
    `## 取材档：${MODES[m].label}（本课视觉世界锚点 ${anchors.length} 个）`,
    ...KINDS.filter((k) => byKind[k]).map((k) => `- ${k}：${byKind[k].join('、')}`),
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
      : [
        '### 取材规则（均衡）',
        '- 直接可视化页优先从锚点库取材；抽象页可用本课世界内的类比，也可用贴近课程的生活类比。',
        '- 每页多写一个字段 "anchors": ["用到的锚点词"]（可为空数组）。',
      ].join('\n'),
  ];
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
  let courseCount = 0; let analogyCount = 0;
  for (const p of Array.isArray(pages) ? pages : []) {
    const n = Number(p.pageNumber);
    const b = board && typeof board.get === 'function' ? board.get(n) : null;
    if (!b || !b.visual || /代码渲染页/.test(b.visual)) continue;
    const cls = classifyPage(p);
    const hit = findAnchorsIn(b.visual, anchors);
    const source = hit.length ? 'course' : 'analogy';
    if (source === 'course') courseCount += 1; else analogyCount += 1;
    const need = m === 'course';   // 拍板②：本课优先档三类页都必须落在本课世界里
    const ok = !need || hit.length > 0 || !anchors.length;
    perPage.push({ page: n, cls, source, anchors: hit, ok });
    if (!ok) missing.push(n);
  }
  const summary = `配图取材账单：本课取材 ${courseCount} 页 · 类比 ${analogyCount} 页${missing.length ? ` · 无锚点 ${missing.length} 页（${missing.join('、')}）` : ''} · 档位 ${MODES[m].label}`;
  return { mode: m, anchorCount: anchors.length, perPage, missing, courseCount, analogyCount, summary };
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

module.exports = { MODES, KINDS, AUTO_MIN, enabled, normalizeWorld, activeAnchors, effectiveMode, seedAnchors, buildExtractPrompt, extractWithAi, materialsDigest, classifyPage, CLASS_LABEL, renderAnchorBlock, findAnchorsIn, auditStoryboard, reworkStoryboard };
