'use strict';
/**
 * teacher-prefs.service.js — 老师偏好记忆（课程级）· 2026-09-30 课程会话重构 D1 · 方案 §2.5
 *
 * 存哪：notebook.teacherPrefs = { v: 1, items: [...] }（两个数据后端 createNotebook 白名单都有这个字段，verify-db-pg-parity 覆盖）。
 * 条目：{ id, text（≤120 字，祈使句）, stages: ['ppt'] | ['*'], lessonScope: null | [n…],
 *         source: { kind: intake|sample_edit|sample_reject|steer|reject_ledger|manual, lessonNumber, stage, artifactId, reasons, at },
 *         status: proposed|active|retired, hits, createdAt, updatedAt }
 *
 * 规则（全部确定性、零 AI）：
 *   · 规范化去重：NFKC（全半角统一）→ 小写 → 去标点 / 符号 / 空白，相同即重复；
 *     否则字二元组 Jaccard ≥ 0.8 视为同义——合并成一条：保留新的文字与来源、hits + 1（已生效的不降级）。
 *     只和同一作用范围（环节 + 节次）的、没停用的条目比。
 *   · 注入上限（2026-09-30 部署准备改口径）：**按链算**——任一次注入（某节 × 某环节）实际会进入该链的生效条目 ≤ 10 条、
 *     整块（含标题）≤ 600 字；全课生效总数另设宽上限 60 条防失控。超出的留在提议（proposed），列表里提示原因。
 *     原口径（D1）是"全部生效条目拼成一块"算（最坏情况：全都注入同一条链）——按节 steer 的条目永远不会同时进同一条链却占名额，
 *     老师 9 节课各 steer 两次就撞 PREFS_LIMIT（D2 遗留①）。
 *   · 语义冲突（两条意思相反）不自动判——列表里全部列出，由老师停用其中一条。
 *   · 老师点「不满意」勾的原因 → 规范句：prompts/teacher-prefs/reject-reasons.md 的确定性映射表（H5），生成 proposed 条目。
 *   · D2（2026-09-30）一句话引导：原话 + 勾的原因（同一张映射表）→ composeSteerText 合成一条文字，由课程会话写成按节的**生效**偏好
 *     （lessonScope=[该节]、stages=[该环节]、来源 steer）——重做时经同一个注入口带进该环节 prompt，不改任何生成器签名。
 *
 * 注入（唯一入口 prefsBlock，只被 knowledge-graph.contextInjectionText 调用）：
 *   块标题 prompts/teacher-prefs/block-header.md；每条带【环节】标签；只注入 active；按环节过滤（stages 含 '*' 或本链环节）；
 *   按节偏好（lessonScope）只在那几节注入；retired / proposed 不注入；**一条都没有 → 返回 ''**（广纺织金样逐字不变）。
 * 本文件除 load / save / propose 三个薄 IO 函数外全是纯函数（入参不改）。
 */
const fs = require('fs');
const path = require('path');

const MAX_TEXT = 120;
const MAX_ACTIVE = 10;            // 每条链（节 × 环节）实际注入的生效条目上限
const MAX_BLOCK_CHARS = 600;      // 每条链注入块（含标题）字数上限
const MAX_ACTIVE_TOTAL = 60;      // 全课生效总数的宽上限（防失控）
const SYN_JACCARD = 0.8;
const STAGES = Object.freeze(['design', 'ppt', 'lecture', 'quiz', 'homework', 'video']);
const STATUSES = Object.freeze(['proposed', 'active', 'retired']);
const SOURCE_KINDS = Object.freeze(['intake', 'sample_edit', 'sample_reject', 'steer', 'reject_ledger', 'manual']);
const STAGE_LABEL = Object.freeze({ '*': '全部环节', design: '教学设计', ppt: '课件', lecture: '讲稿', quiz: '测验', homework: '作业', video: '微课' });

const PROMPT_DIR = path.join(__dirname, '../../../prompts/teacher-prefs');
let _header = null;
function blockHeader() {
  if (_header === null) _header = fs.readFileSync(path.join(PROMPT_DIR, 'block-header.md'), 'utf8').replace(/\r\n/g, '\n').trim();
  return _header;
}
let _reasonMap = null;
/** 不满意原因码 → 规范句（prompts/teacher-prefs/reject-reasons.md 里「- 原因码：规范句」逐行） */
function rejectReasonMap() {
  if (_reasonMap === null) {
    const map = {};
    const text = fs.readFileSync(path.join(PROMPT_DIR, 'reject-reasons.md'), 'utf8').replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, '');
    for (const line of text.split('\n')) {
      const m = /^-\s*([a-z][a-z-]*)：(.+)$/.exec(line.trim());
      if (m) map[m[1]] = m[2].trim();
    }
    _reasonMap = Object.freeze(map);
  }
  return _reasonMap;
}

// ── 规范化 / 相似度 ──────────────────────────────────────────────────────────
/** 去重键：NFKC（全角 → 半角）→ 小写 → 去掉标点、符号、空白 */
function normKey(text) {
  return String(text == null ? '' : text).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]/gu, '');
}
function bigrams(key) {
  const s = String(key || '');
  if (s.length < 2) return new Set(s ? [s] : []);
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}
function jaccard(a, b) {
  const A = bigrams(normKey(a)); const B = bigrams(normKey(b));
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}
/** 展示用文字：去首尾空白、合并连续空白、去掉开头的列表符号 */
function cleanText(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().replace(/^[-*•·]\s*/, '').trim();
}
function clip(text, n = MAX_TEXT) {
  const s = cleanText(text);
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

// ── 条目规整 ────────────────────────────────────────────────────────────────
function normStages(v) {
  const arr = (Array.isArray(v) ? v : (v == null || v === '' ? [] : [v])).map((x) => String(x).trim());
  if (!arr.length || arr.includes('*')) return ['*'];
  const out = STAGES.filter((s) => arr.includes(s));
  return out.length ? out : ['*'];
}
function normLessonScope(v) {
  if (v == null || v === '') return null;
  const arr = (Array.isArray(v) ? v : [v]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const uniq = [...new Set(arr)].sort((a, b) => a - b);
  return uniq.length ? uniq : null;
}
function normSource(s, nowFn) {
  const o = s && typeof s === 'object' ? s : {};
  return {
    kind: SOURCE_KINDS.includes(o.kind) ? o.kind : 'manual',
    lessonNumber: Number(o.lessonNumber) > 0 ? Number(o.lessonNumber) : null,
    stage: o.stage ? String(o.stage) : null,
    artifactId: Number(o.artifactId) > 0 ? Number(o.artifactId) : null,
    reasons: (Array.isArray(o.reasons) ? o.reasons : []).map(String).slice(0, 6),
    at: o.at ? String(o.at) : nowFn(),
  };
}
/**
 * 库里读出的条目 → 合法条目（坏条目丢弃；文字超长按 120 字截）。
 *   时间只在缺字段时才取（注入路径每条链都读偏好——不无谓取时间：金样捕获器是单调假钟，多取一次时间报告耗时就变）。
 */
function normalizeItem(raw, now = null) {
  if (!raw || typeof raw !== 'object') return null;
  const text = clip(raw.text);
  if (!text || !normKey(text)) return null;
  let ts = now;
  const nowFn = () => (ts || (ts = new Date().toISOString()));
  return {
    id: String(raw.id || ''),
    text,
    stages: normStages(raw.stages),
    lessonScope: normLessonScope(raw.lessonScope),
    source: normSource(raw.source, nowFn),
    status: STATUSES.includes(raw.status) ? raw.status : 'proposed',
    hits: Math.max(1, Math.floor(Number(raw.hits) || 1)),
    createdAt: raw.createdAt ? String(raw.createdAt) : nowFn(),
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : (raw.createdAt ? String(raw.createdAt) : nowFn()),
  };
}
const emptyPrefs = () => ({ v: 1, items: [] });
/** notebook.teacherPrefs → { v:1, items }（缺 / 坏 → 空；id 缺的补上稳定 id） */
function readPrefs(notebook) {
  const raw = notebook && notebook.teacherPrefs;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return emptyPrefs();
  const items = [];
  raw.items.forEach((x, i) => { const it = normalizeItem(x); if (it) { if (!it.id) it.id = `p${i + 1}`; items.push(it); } });
  return { v: 1, items };
}
const scopeKey = (it) => `${it.stages.slice().sort().join('|')}#${(it.lessonScope || []).join(',')}`;

// ── 注入块 ──────────────────────────────────────────────────────────────────
function tagOf(it) {
  const st = it.stages.includes('*') ? STAGE_LABEL['*'] : it.stages.map((s) => STAGE_LABEL[s] || s).join('/');
  return `【${st}${it.lessonScope ? '·本节' : ''}】`;
}
const lineOf = (it) => `- ${tagOf(it)}${it.text}`;
/** 给定条目（已过滤、按顺序）→ 块文字；逐条加，超过 10 条或整块超 600 字的不加 */
function blockOf(items) {
  const header = blockHeader();
  const lines = [];
  let len = header.length;
  for (const it of items) {
    if (lines.length >= MAX_ACTIVE) break;
    const l = lineOf(it);
    if (len + 1 + l.length > MAX_BLOCK_CHARS) continue;
    lines.push(l); len += 1 + l.length;
  }
  return lines.length ? [header, ...lines].join('\n') : '';
}
/** 这一条在本链（环节 stage、第 lessonNumber 节）要不要注入 */
function appliesTo(it, { stage = null, lessonNumber = 0 } = {}) {
  if (it.status !== 'active') return false;
  if (!(it.stages.includes('*') || (stage && it.stages.includes(stage)))) return false;
  if (it.lessonScope && !it.lessonScope.includes(Number(lessonNumber) || 0)) return false;
  return true;
}
/**
 * 注入块（唯一入口；knowledge-graph.contextInjectionText 末尾调用）。没有适用的生效偏好 → ''。
 * @param {Object} notebook  库里取的课程（含 teacherPrefs）
 * @param {{ stage: string, lessonNumber: number }} at
 */
function prefsBlock(notebook, at = {}) {
  const prefs = readPrefs(notebook);
  if (!prefs.items.length) return '';
  return blockOf(prefs.items.filter((it) => appliesTo(it, at)));
}

// ── 上限（按链算：某节 × 某环节实际会注入的条目）────────────────────────────
/** 一条链（环节 stage、第 lessonNumber 节）实际注入的生效条目数与块字数（与 prefsBlock 同一个 appliesTo 过滤） */
function chainLoad(items, stage, lessonNumber) {
  const act = items.filter((it) => appliesTo(it, { stage, lessonNumber }));
  return { stage, lessonNumber: Number(lessonNumber) || 0, count: act.length, chars: act.length ? [blockHeader(), ...act.map(lineOf)].join('\n').length : 0 };
}
/** 生效条目里出现过的节次 + 0（0 代表"没有任何按节条目的节"：那些节注入的只有不限节的条目，结果都一样） */
function lessonUniverse(items) {
  const s = new Set([0]);
  for (const it of items) if (it.status === 'active' && it.lessonScope) for (const n of it.lessonScope) s.add(n);
  return [...s].sort((a, b) => a - b);
}
/** 条目 it 会进入的全部链：环节（'*' = 六个环节）× 节次（按节条目 = 那几节；不限节 = 全部节次） */
function chainsOf(it, items) {
  const stages = it.stages.includes('*') ? STAGES : it.stages.filter((s) => STAGES.includes(s));
  const lessons = it.lessonScope ? it.lessonScope : lessonUniverse(items);
  const out = [];
  for (const st of stages) for (const n of lessons) out.push([st, n]);
  return out;
}
/** 一组链里条数最多 / 字数最多的那条 */
function worstOf(items, chains) {
  let byCount = null; let byChars = null;
  for (const [st, n] of chains) {
    const c = chainLoad(items, st, n);
    if (!byCount || c.count > byCount.count) byCount = c;
    if (!byChars || c.chars > byChars.chars) byChars = c;
  }
  return { byCount: byCount || { stage: null, lessonNumber: 0, count: 0, chars: 0 }, byChars: byChars || { stage: null, lessonNumber: 0, count: 0, chars: 0 } };
}
const chainName = (c) => `${c.lessonNumber ? `第 ${c.lessonNumber} 节` : '不限节'}·${STAGE_LABEL[c.stage] || c.stage}`;
/** 全课所有链里最满的那条（面板显示用） */
function worstChain(items) {
  const chains = [];
  for (const st of STAGES) for (const n of lessonUniverse(items)) chains.push([st, n]);
  return worstOf(items, chains);
}
/** 兼容旧导出：全部生效条目拼成一块的字数（D1 口径；现在只作参考，不再用于判上限） */
function activeBlockChars(items) {
  const act = items.filter((it) => it.status === 'active');
  if (!act.length) return 0;
  return [blockHeader(), ...act.map(lineOf)].join('\n').length;
}
function limitsOf(prefs) {
  const items = prefs.items;
  const activeCount = items.filter((it) => it.status === 'active').length;
  const w = worstChain(items);
  return {
    maxActive: MAX_ACTIVE, maxBlockChars: MAX_BLOCK_CHARS, maxActiveTotal: MAX_ACTIVE_TOTAL, maxText: MAX_TEXT,
    activeCount,                       // 全课生效总数（上限 maxActiveTotal）
    chainCount: w.byCount.count,       // 最满的一条链实际注入几条（上限 maxActive）
    blockChars: w.byChars.chars,       // 最满的一条链注入块几字（上限 maxBlockChars）
    worstChain: w.byCount.count ? { stage: w.byCount.stage, lessonNumber: w.byCount.lessonNumber, label: chainName(w.byCount) } : null,
    full: activeCount >= MAX_ACTIVE_TOTAL,
  };
}
/**
 * items 里 id 这条（已按 active 放进 items）会不会让它进入的某条链超上限；checkTotal 时再看全课总数。超 → 原因文字。
 *   只看这条会进入的链：它不进的链不因它变化。
 */
function limitProblem(items, id, { checkTotal = true, prefix = '' } = {}) {
  const it = items.find((x) => x.id === id);
  if (!it || it.status !== 'active') return null;
  if (checkTotal) {
    const n = items.filter((x) => x.status === 'active').length;
    if (n > MAX_ACTIVE_TOTAL) return `全课生效偏好已有 ${MAX_ACTIVE_TOTAL} 条（全课上限）——这条先留在提议里；停用几条不再需要的再采纳`;
  }
  const w = worstOf(items, chainsOf(it, items));
  if (w.byCount.count > MAX_ACTIVE) return `${prefix}「${chainName(w.byCount)}」这条链生效偏好会到 ${w.byCount.count} 条（每条链上限 ${MAX_ACTIVE} 条）——这条先留在提议里；停用这一节这一环节的一条再采纳`;
  if (w.byChars.chars > MAX_BLOCK_CHARS) return `${prefix}「${chainName(w.byChars)}」这条链生效偏好整块会到 ${w.byChars.chars} 字（每条链上限 ${MAX_BLOCK_CHARS} 字）——这条先留在提议里；停用或改短一条再采纳`;
  return null;
}
/** 把 id 这条设成 active 是否超上限（超 → 返回原因文字） */
function activationProblem(items, id) {
  const next = items.map((it) => (it.id === id ? { ...it, status: 'active' } : it));
  return limitProblem(next, id);
}

// ── 纯函数编辑（入参不改；返回新 prefs）──────────────────────────────────────
class PrefsError extends Error { constructor(code, message) { super(message); this.code = code; } }
let _seq = 0;
function newId(now) { _seq = (_seq + 1) % 1e6; return `tp_${Date.parse(now || new Date().toISOString()).toString(36)}_${_seq.toString(36)}`; }

/** 找同义 / 重复（只比没停用的、同一作用范围的） */
function findSimilar(items, cand, exceptId = null) {
  let best = null;
  const key = normKey(cand.text);
  for (const it of items) {
    if (it.status === 'retired' || it.id === exceptId || scopeKey(it) !== scopeKey(cand)) continue;
    if (normKey(it.text) === key) return { item: it, how: 'duplicate', score: 1 };
    const j = jaccard(it.text, cand.text);
    if (j >= SYN_JACCARD && (!best || j > best.score)) best = { item: it, how: 'synonym', score: j };
  }
  return best;
}

/**
 * 加一条（或并入同义条目）。
 * @param {{ text, stages, lessonScope, status, source }} input
 * @param {{ now?, strict? }} opts  strict（老师手填）：超 120 字报错；否则（自动提议）截到 120 字
 * @returns {{ prefs, item, action: 'added'|'merged', mergedFrom?, notice? }}
 */
function addItem(prefs0, input = {}, { now = new Date().toISOString(), strict = false } = {}) {
  const prefs = { v: 1, items: (prefs0 && Array.isArray(prefs0.items) ? prefs0.items : []).map((x) => ({ ...x })) };
  const rawText = cleanText(input.text);
  if (!rawText || !normKey(rawText)) throw new PrefsError('EMPTY_TEXT', '偏好内容是空的');
  if (strict && rawText.length > MAX_TEXT) throw new PrefsError('TEXT_TOO_LONG', `一条偏好最多 ${MAX_TEXT} 字（现在 ${rawText.length} 字）——拆成两条或写短些`);
  const wantStatus = STATUSES.includes(input.status) ? input.status : 'proposed';
  const cand = normalizeItem({ id: newId(now), text: rawText, stages: input.stages, lessonScope: input.lessonScope, source: input.source, status: 'proposed', hits: 1, createdAt: now, updatedAt: now }, now);
  const sim = findSimilar(prefs.items, cand);
  let item; let action; let mergedFrom = null;
  if (sim) {
    const idx = prefs.items.findIndex((x) => x.id === sim.item.id);
    item = { ...sim.item, text: cand.text, source: cand.source, hits: sim.item.hits + 1, updatedAt: now };   // 保留新的、hits + 1；状态不降级
    prefs.items[idx] = item;
    action = 'merged'; mergedFrom = { id: sim.item.id, text: sim.item.text, how: sim.how, score: Math.round(sim.score * 100) / 100 };
  } else {
    item = cand; prefs.items.push(item); action = 'added';
  }
  let notice = null;
  if (wantStatus === 'active' && item.status !== 'active') {
    notice = activationProblem(prefs.items, item.id);
    if (!notice) { item.status = 'active'; prefs.items[prefs.items.findIndex((x) => x.id === item.id)] = item; }
  } else if (wantStatus === 'retired' && action === 'added') {
    item.status = 'retired';
  }
  return { prefs, item, action, ...(mergedFrom ? { mergedFrom } : {}), ...(notice ? { notice } : {}) };
}

/** 改状态：采纳（active，受上限约束）/ 停用（retired）/ 退回提议（proposed） */
function setStatus(prefs0, id, status, { now = new Date().toISOString() } = {}) {
  if (!STATUSES.includes(status)) throw new PrefsError('BAD_STATUS', `状态只能是 ${STATUSES.join(' / ')}`);
  const items = prefs0.items.map((x) => ({ ...x }));
  const idx = items.findIndex((x) => x.id === id);
  if (idx < 0) throw new PrefsError('NOT_FOUND', '没有这条偏好（可能已被删除，刷新一下）');
  if (status === 'active' && items[idx].status !== 'active') {
    const p = activationProblem(items, id);
    if (p) throw new PrefsError('PREFS_LIMIT', p);
  }
  items[idx] = { ...items[idx], status, updatedAt: now };
  return { prefs: { v: 1, items }, item: items[idx] };
}

/** 改写（文字 / 环节 / 节次）；改写后若与别的条目重复 → 报错（不静默合并老师正在改的那条） */
function rewrite(prefs0, id, patch = {}, { now = new Date().toISOString() } = {}) {
  const items = prefs0.items.map((x) => ({ ...x }));
  const idx = items.findIndex((x) => x.id === id);
  if (idx < 0) throw new PrefsError('NOT_FOUND', '没有这条偏好（可能已被删除，刷新一下）');
  const text = patch.text === undefined ? items[idx].text : cleanText(patch.text);
  if (!text || !normKey(text)) throw new PrefsError('EMPTY_TEXT', '偏好内容是空的');
  if (text.length > MAX_TEXT) throw new PrefsError('TEXT_TOO_LONG', `一条偏好最多 ${MAX_TEXT} 字（现在 ${text.length} 字）`);
  const next = { ...items[idx], text,
    stages: patch.stages === undefined ? items[idx].stages : normStages(patch.stages),
    lessonScope: patch.lessonScope === undefined ? items[idx].lessonScope : normLessonScope(patch.lessonScope),
    updatedAt: now };
  const dup = findSimilar(items, next, id);
  if (dup && dup.how === 'duplicate') throw new PrefsError('DUPLICATE', `和已有的一条重复：「${dup.item.text}」`);
  items[idx] = next;
  if (next.status === 'active') {
    // 改写可能改了文字长短 / 环节 / 节次 → 按改后会进入的链重判（条数与字数；全课总数不变不再判）
    const p = limitProblem(items, id, { checkTotal: false, prefix: '改完后' });
    if (p) throw new PrefsError('PREFS_LIMIT', p);
  }
  return { prefs: { v: 1, items }, item: next };
}

function removeItem(prefs0, id) {
  const items = prefs0.items.filter((x) => x.id !== id);
  if (items.length === prefs0.items.length) throw new PrefsError('NOT_FOUND', '没有这条偏好（可能已被删除，刷新一下）');
  return { prefs: { v: 1, items } };
}

// ── 不满意原因 → 提议（确定性映射，零 AI）──────────────────────────────────
/**
 * @param {{ reasons, note, stage, lessonNumber, artifactId, kind, lessonScope }} r
 * @returns {Array<{ text, stages, lessonScope, status:'proposed', source }>}  顺序 = 原因勾选顺序（映射表外的原因码跳过），老师原话最后
 */
function rejectReasonPrefs({ reasons = [], note = '', stage = null, lessonNumber = null, artifactId = null, kind = 'reject_ledger', lessonScope = null, at = null } = {}) {
  const map = rejectReasonMap();
  const stages = STAGES.includes(stage) ? [stage] : ['*'];
  const src = (extra) => ({ kind: SOURCE_KINDS.includes(kind) ? kind : 'reject_ledger', lessonNumber, stage, artifactId, reasons: (Array.isArray(reasons) ? reasons : []).map(String).slice(0, 6), ...(at ? { at } : {}), ...extra });
  const out = [];
  const seen = new Set();
  for (const code of (Array.isArray(reasons) ? reasons : [])) {
    const t = map[String(code)];
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push({ text: t, stages, lessonScope, status: 'proposed', source: src({}) });
  }
  const own = clip(note);
  if (own && normKey(own)) out.push({ text: own, stages, lessonScope, status: 'proposed', source: src({}) });
  return out;
}

/**
 * 一句话引导（2026-09-30 D2）：老师原话 + 勾的原因（按上面同一张映射表转规范句）合成**一条**偏好文字（零 AI）。
 *   原话在前，原因规范句随后（规范化后与已有部分相同的不重复），用「；」连接；整条 ≤ 120 字：
 *   原话本身超 120 字 → TEXT_TOO_LONG（不截老师的话——截了重做时 prompt 里就没有这句话）；原因句放不下的丢掉并回报 dropped。
 *   只点原因不写字 → 只用规范句；都没有（或只勾 other）→ text=''（纯重做，不写偏好）。入参不改。
 * @returns {{ text: string, dropped: string[] }}
 */
function composeSteerText({ note = '', reasons = [] } = {}) {
  const map = rejectReasonMap();
  const own = cleanText(note);
  if (own.length > MAX_TEXT) throw new PrefsError('TEXT_TOO_LONG', `一句话最多 ${MAX_TEXT} 字（现在 ${own.length} 字）——写短些，或拆成两次`);
  const parts = own && normKey(own) ? [own] : [];
  const keys = new Set(parts.map(normKey));
  const dropped = [];
  for (const code of (Array.isArray(reasons) ? reasons : [])) {
    const t = map[String(code)];
    if (!t || keys.has(normKey(t))) continue;
    if ([...parts, t].join('；').length > MAX_TEXT) { dropped.push(t); continue; }
    parts.push(t); keys.add(normKey(t));
  }
  return { text: parts.join('；'), dropped };
}

// ── 薄 IO（经现有 db 接口：getNotebookById / updateNotebook；两个后端同名）──────────
async function loadPrefs(db, notebookId) {
  const nb = await db.getNotebookById(Number(notebookId));
  if (!nb) throw new PrefsError('NOT_FOUND', '课程不存在');
  return { notebook: nb, prefs: readPrefs(nb) };
}
async function savePrefs(db, notebookId, prefs) {
  return await db.updateNotebook(Number(notebookId), { teacherPrefs: { v: 1, items: prefs.items } });
}
/** 一次写入若干条提议（自动来源：超 120 字截断）；返回 { added, merged, items } */
async function proposeMany(db, notebookId, inputs = [], { now = new Date().toISOString() } = {}) {
  const list = (Array.isArray(inputs) ? inputs : []).filter((x) => x && cleanText(x.text));
  if (!list.length) return { added: 0, merged: 0, items: [] };
  const { prefs: p0 } = await loadPrefs(db, notebookId);
  let prefs = p0; let added = 0; let merged = 0; const items = [];
  for (const input of list) {
    const r = addItem(prefs, { ...input, status: 'proposed' }, { now });
    prefs = r.prefs; items.push(r.item);
    if (r.action === 'added') added++; else merged++;
  }
  await savePrefs(db, notebookId, prefs);
  return { added, merged, items };
}

/** 列表载荷（通道 v2:teacherPrefsList / Save 共用） */
function listPayload(prefs) {
  const lim = limitsOf(prefs);
  const act = prefs.items.filter((it) => it.status === 'active');
  return {
    prefs: { v: 1, items: prefs.items },
    limits: lim,
    preview: blockOf(act),   // 全部生效条目拼成的块（各链实际只注入适用的那几条；每条链 ≤10 条 ≤600 字另算，见 limits）
    note: '偏好之间意思相反时系统不自动判断——请停用其中一条；与课程事实冲突时以课程事实为准。',
  };
}

module.exports = {
  MAX_TEXT, MAX_ACTIVE, MAX_BLOCK_CHARS, MAX_ACTIVE_TOTAL, SYN_JACCARD, STAGES, STATUSES, SOURCE_KINDS, STAGE_LABEL, PrefsError,
  normKey, jaccard, bigrams, cleanText, normalizeItem, readPrefs, emptyPrefs,
  prefsBlock, blockOf, appliesTo, lineOf, blockHeader, limitsOf, activationProblem, limitProblem, chainLoad, chainsOf, worstChain, activeBlockChars,
  addItem, setStatus, rewrite, removeItem, findSimilar,
  rejectReasonMap, rejectReasonPrefs, composeSteerText,
  loadPrefs, savePrefs, proposeMany, listPayload,
};
