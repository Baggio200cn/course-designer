'use strict';
/**
 * ppt-coverage-fix.service.js — 课件知识点补漏（INV9 的 AI 修复端，2026-08-22）
 *
 * 老师问：「检查出了课件有知识点被遗漏，但是如何让老师在精修中去修改呢」
 * 闭环：复核 INV9 →「🧩 AI 补漏」→ 本文件算缺口 + 组 prompt（prompts/ppt-coverage-fix.md，H5）
 *        → AI 只输出 ops（extend 现有页 / insert 新页）→ 本文件确定性校验 + 应用 → 落库未确认
 *        → 老师在单节精修区看到"新增·补漏"角标页，改/确认 → 批量配图补新页的图。
 * 本文件不调 AI（组 prompt / 校验 / 应用都是确定性的），AI 调用在 handler。
 */
const kg = require('./knowledge-graph.service');
const cf = require('./course-facts.service');   // 2026-08-25 F13：平台/考核口径的唯一实现

const MAX_INSERT = 3;
const PAGE_FIELDS = ['pageType', 'title', 'subtitle', 'keyContent', 'speakerNotes', 'dataPoint', 'caseExample', 'interactionPrompt', 'imagePrompt', 'needImage', 'sourceSection', 'layoutType', 'accentColor', 'themeMode'];

function pagesOf(artifact) { const c = artifact?.content || {}; return Array.isArray(c.pptPages) ? c.pptPages : (Array.isArray(c.pages) ? c.pages : []); }

/** 算本节缺失知识点（与复核 INV9 同一命中算法）*/
function missingKnowledgePoints(artifact, notebook) {
  const ln = Number(artifact?.metadata?.lessonNumber) || Number(artifact?.content?.lessonMeta?.lessonNumber) || Number(artifact?.content?.lessonContext?.lessonNumber) || 0;
  const nodes = kg.activeNodes(notebook?.knowledgeGraph, ln);
  const gItems = notebook?.glossary?.items || [];
  const all = kg.unitsOf('ppt', artifact).map((u) => kg.normLite(u.text)).join('\n');   // 与复核同一轻归一（normalizeTerm 会削掉修饰词）
  return nodes.filter((n) => !kg.keysFor(n, gItems).some((k) => kg.textHit(all, k)))
    .map((n) => ({ id: n.id, label: kg.labelOf(n), source: (n.sourceTexts || [])[0] || '', kinds: n.kinds || [] }));
}

/**
 * 三期 #5：课件里与课程级事实不符的页（INV8）——考核百分比不在框架内 / 框架未定却写了百分比 / 平台名不符
 * @returns [{ pageNumber, kind:'assessment'|'assessment-unset'|'platform', found:[], detail }]
 */
function factsIssues(artifact, notebook) {
  const facts = notebook?.courseFacts; if (!facts) return [];
  return pagesOf(artifact).flatMap((p) => pageFactsIssues(p, facts));
}

/**
 * 单页的课程级事实不符项。考核百分比走 cf.assessmentIssue（2026-10-04 唯一入口，与复核 INV8 同一把尺）——
 * 此前这里是旧口径「整页有百分比 AND 整页有考核字样」，复核早已改成 60 字窗口 + 免责句放行：
 * 老师实测第 8 节「不符页 1 → 1」，AI 写了"权重以老师课堂公布为准"仍判不符，按钮修完一直亮。
 */
function pageFactsIssues(p, facts) {
  if (!facts) return [];
  const text = kg.flatText(p);
  const out = [];
  const comps = facts.assessment?.components || [];
  const a = cf.assessmentIssue(text, facts);
  if (a && a.kind === 'assessment') out.push({ pageNumber: Number(p.pageNumber), kind: 'assessment', found: a.found, detail: `P${p.pageNumber} 考核语境中出现框架外百分比 ${a.found.map((w) => w + '%').join('、')}（框架：${comps.map((c) => `${c.name} ${c.weight}%`).join('、')}）` });
  if (a && a.kind === 'assessment-unset') out.push({ pageNumber: Number(p.pageNumber), kind: 'assessment-unset', found: a.found, detail: `P${p.pageNumber} 写了考核百分比 ${a.found.map((w) => w + '%').join('、')}，但课程级事实尚未确定考核权重` });
  if (facts.platform) {
    const others = cf.conflictingPlatforms(text, facts.platform);
    if (others.length) out.push({ pageNumber: Number(p.pageNumber), kind: 'platform', found: others, detail: `P${p.pageNumber} 平台名「${others.join('、')}」≠ 课程级事实「${facts.platform}」` });
  }
  return out;
}

/** rewrite 可改的字段：要点 + 口播 + 这几个正文字段（标题 / 排版 / 配图不动）——2026-10-04 旧百分比藏在副标题/数据点里时，只换要点改不干净 */
const REWRITE_TEXT_FIELDS = ['subtitle', 'dataPoint', 'caseExample', 'interactionPrompt'];

function buildUserPrompt({ courseName, lessonMeta, missing, pages, injection, issues = [] }) {
  const lines = [
    `## 课程信息`, `- 课程名：${courseName || ''}`,
    `- 本节：第${lessonMeta?.lessonNumber || '?'}节「${lessonMeta?.topic || ''}」${lessonMeta?.totalHours ? `（${lessonMeta.totalHours} 学时）` : ''}`,
    '',
    injection ? `## 课程级事实与本节知识层（只许引用）\n${injection}` : '',
    '',
    missing.length ? `## 缺失的知识点清单（关键输入 · coversKp 逐字用这里的原文）` : '',
    ...missing.map((m, i) => `${i + 1}. ${m.label}${m.source ? `（教学设计原句：${m.source}）` : ''}`),
    issues.length ? '' : '',
    issues.length ? `## 与课程级事实不符的页（用 rewrite op 改，coversIssue 填 "P<页号>:<kind>"）` : '',
    ...issues.map((x, i) => `${i + 1}. P${x.pageNumber}:${x.kind} —— ${x.detail}`),
    // 2026-10-04：不符页给全文——旧百分比/平台名常藏在副标题、数据点里，只看要点摘要的 AI 改不干净（第 8 节「不符页 1 → 1」）
    issues.length ? '' : '',
    issues.length ? `## 不符页全文（rewrite 要把下面每个字段里的问题都改掉；副标题/数据点/案例/互动提示有问题时，用 rewrite 的 fields 给出改后全文）` : '',
    ...[...new Set(issues.map((x) => Number(x.pageNumber)))].map((pn) => {
      const p = pages.find((y) => Number(y.pageNumber) === pn) || {};
      const kc = (Array.isArray(p.keyContent) ? p.keyContent : []).map((k) => kg.flatText(k)).join('；');
      return [`- P${pn} 标题：${p.title || ''}`, p.subtitle ? `  副标题(subtitle)：${kg.flatText(p.subtitle)}` : '', `  要点(keyContent)：${kc}`, p.speakerNotes ? `  口播(speakerNotes)：${kg.flatText(p.speakerNotes).slice(0, 600)}` : '',
        ...REWRITE_TEXT_FIELDS.filter((f) => f !== 'subtitle' && p[f]).map((f) => `  ${f}：${kg.flatText(p[f]).slice(0, 300)}`)].filter(Boolean).join('\n');
    }),
    '',
    `## 现有课件页面（共 ${pages.length} 页）`,
    ...pages.map((p) => `- P${p.pageNumber} [${p.pageType || ''}] ${p.title || ''}｜要点：${(Array.isArray(p.keyContent) ? p.keyContent : []).slice(0, 4).join('；').slice(0, 120)}｜layout=${p.layoutType || ''}`),
    '',
    `请输出 ops JSON（每个缺失知识点恰好一个 extend/insert op；每个不符页恰好一个 rewrite op；优先 extend；新增页 ≤ ${Math.min(MAX_INSERT, Math.max(1, missing.length))}）。`,
  ];
  return lines.filter((l) => l !== '').join('\n');
}

function parseOps(raw) {
  if (raw && typeof raw === 'object') return raw;
  const cleaned = String(raw || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const s = cleaned.indexOf('{'); const e = cleaned.lastIndexOf('}');
  return JSON.parse(cleaned.slice(s, e + 1));
}

/** 确定性校验：op 形状 / 页号存在 / coversKp 在清单内 / 新页字段齐 / 新增数上限 */
function validateOps(parsed, pages, missing, { issues = [], facts = null } = {}) {
  const ops = Array.isArray(parsed?.ops) ? parsed.ops : null;
  if (!ops) return { ok: false, reason: 'AI 未返回 ops 数组' };
  const pageNos = new Set(pages.map((p) => Number(p.pageNumber)));
  const labels = new Set(missing.map((m) => m.label));
  const issueKeys = new Set(issues.map((x) => `P${x.pageNumber}:${x.kind}`));
  const covered = new Set();
  let inserts = 0;
  const clean = [];
  const fixedIssues = new Set();
  // 2026-08-25 F13：坏 op 不再连坐 —— 记下来跳过，好 op 照常应用（详见文件头注释）
  const rejected = [];
  const drop = (reason) => { rejected.push(reason); };
  for (const op of ops) {
    if (op && op.op === 'rewrite') {
      // 三期 #5：对齐课程级事实——只许改 issues 里点名的页；改完不许再出现框架外百分比/框架未定时不许出现百分比；平台名只许用事实里的
      const key = String(op.coversIssue || '').trim();
      if (!issueKeys.has(key)) { drop(`rewrite 指向不在不符清单内的页（${key || '空'}）`); continue; }
      const pn = Number(String(key).match(/^P(\d+)/)?.[1]);
      if (!pageNos.has(pn)) { drop(`rewrite 指向不存在的页 P${pn}`); continue; }
      const kc = (Array.isArray(op.keyContent) ? op.keyContent : []).map((x) => String(x || '').trim()).filter(Boolean);
      const notes = String(op.speakerNotes || '').trim();
      if (!kc.length) { drop(`rewrite P${pn} 没给新的 keyContent`); continue; }
      const src = op.fields && typeof op.fields === 'object' ? op.fields : op;
      const fields = {};
      REWRITE_TEXT_FIELDS.forEach((f) => { if (typeof src[f] === 'string') fields[f] = src[f].trim(); });
      // 2026-10-04：改后校验 = 把改动套到整页上，用与复核同一把尺（pageFactsIssues → cf.assessmentIssue）复检。
      //   旧实现只查 AI 新给的要点+口播：副标题/数据点里残留的旧百分比查不到，落库后复核照报，「不符页 1 → 1」。
      const orig = pages.find((p) => Number(p.pageNumber) === pn) || {};
      const sim = { ...orig, keyContent: kc.slice(0, 8), ...(notes ? { speakerNotes: notes } : {}), ...fields };
      const left = pageFactsIssues(sim, facts).filter((x) => `P${pn}:${x.kind}` === key || !issueKeys.has(`P${pn}:${x.kind}`));
      if (left.length) {
        const x = left[0];
        const where = ['title', 'subtitle', 'keyContent', 'speakerNotes', 'dataPoint', 'caseExample', 'interactionPrompt']
          .filter((f) => x.found.some((w) => kg.flatText(sim[f]).includes(x.kind === 'platform' ? w : `${w}%`) || (x.kind !== 'platform' && kg.flatText(sim[f]).includes(`${w} %`))));
        const fieldTip = where.length ? `（在 ${where.join('/')} 里）` : '';
        if (x.kind === 'platform') drop(`rewrite P${pn} 仍含非课程级事实的平台名「${x.found.join('、')}」${fieldTip}`);
        else drop(`rewrite P${pn} 改后仍有${x.kind === 'assessment' ? '框架外' : '考核语境的'}百分比 ${x.found.join('/')}%${fieldTip}`);
        continue;
      }
      clean.push({ op: 'rewrite', pageNumber: pn, coversIssue: key, keyContent: kc.slice(0, 8), speakerNotes: notes, fields });
      fixedIssues.add(key);
      continue;
    }
    const kps = (Array.isArray(op?.coversKp) ? op.coversKp : []).map((x) => String(x || '').trim()).filter((x) => labels.has(x));
    if (!kps.length) { drop(`op 的 coversKp 不在缺失清单内（${JSON.stringify(op?.coversKp || []).slice(0, 60)}）`); continue; }
    if (op.op === 'extend') {
      if (!pageNos.has(Number(op.pageNumber))) { drop(`extend 指向不存在的页 P${op.pageNumber}`); continue; }
      const add = (Array.isArray(op.keyContentAdd) ? op.keyContentAdd : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 3);
      const notes = String(op.speakerNotesAdd || '').trim();
      if (!add.length && !notes) { drop(`extend P${op.pageNumber} 既没加要点也没加口播`); continue; }
      clean.push({ op: 'extend', pageNumber: Number(op.pageNumber), coversKp: kps, keyContentAdd: add, speakerNotesAdd: notes });
    } else if (op.op === 'insert') {
      inserts += 1;
      if (inserts > MAX_INSERT) { drop(`新增页超过 ${MAX_INSERT} 页上限，多出的已丢弃`); continue; }
      const after = Number(op.afterPageNumber);
      if (!pageNos.has(after)) { drop(`insert 的 afterPageNumber P${after} 不存在`); continue; }
      const pg = op.page && typeof op.page === 'object' ? op.page : null;
      if (!pg || !String(pg.title || '').trim() || !(Array.isArray(pg.keyContent) && pg.keyContent.filter(Boolean).length >= 2)) { drop(`新页缺标题或要点不足 2 条（after P${after}）`); continue; }
      const page = {};
      PAGE_FIELDS.forEach((f) => { page[f] = pg[f] !== undefined ? pg[f] : (f === 'needImage' ? true : (f === 'keyContent' ? [] : '')); });
      page.pageType = String(page.pageType || '知识讲解'); page.layoutType = String(page.layoutType || 'two-column'); page.needImage = page.needImage !== false;
      clean.push({ op: 'insert', afterPageNumber: after, coversKp: kps, page });
    } else {
      drop(`未知 op：${op?.op}`); continue;
    }
    kps.forEach((k) => covered.add(k));
  }
  // 一个都没通过才算失败——把逐条原因带出去，前端和日志都要看得见
  if (!clean.length) return { ok: false, reason: rejected.length ? rejected.join('；') : 'AI 没给出任何可用的修改', rejected };
  const uncovered = [...labels].filter((l) => !covered.has(l));
  const unfixedIssues = [...issueKeys].filter((k) => !fixedIssues.has(k));
  return { ok: true, ops: clean, uncovered, unfixedIssues, rejected, note: String(parsed?.note || '') };
}

/** 应用：extend 追加不覆盖；insert 插在 afterPageNumber 之后并整体重排 pageNumber；新页带 _coverageFix 角标 */
function applyOps(pages, ops, { stamp = Date.now() } = {}) {
  const list = pages.map((p) => ({ ...p }));
  const extended = []; const inserted = []; const rewritten = [];
  for (const op of ops.filter((o) => o.op === 'rewrite')) {
    const p = list.find((x) => Number(x.pageNumber) === op.pageNumber); if (!p) continue;
    p.keyContent = op.keyContent.slice();
    if (op.speakerNotes) p.speakerNotes = op.speakerNotes;
    Object.entries(op.fields || {}).forEach(([f, v]) => { if (REWRITE_TEXT_FIELDS.includes(f)) p[f] = v; });
    p._factsFix = { ...(p._factsFix || {}), at: new Date(stamp).toISOString(), issue: op.coversIssue };
    rewritten.push({ pageNumber: op.pageNumber, issue: op.coversIssue });
  }
  for (const op of ops.filter((o) => o.op === 'extend')) {
    const p = list.find((x) => Number(x.pageNumber) === op.pageNumber); if (!p) continue;
    const kc = Array.isArray(p.keyContent) ? p.keyContent.slice() : [];
    // 近似重复（相似度 ≥0.85）跳过——老师实测反复点「AI 补漏」把同一要点叠了 5 条
    const sim = require('./material-annotate.service').similarity; const nl = kg.normLite;
    op.keyContentAdd.forEach((k) => { if (!kc.some((x) => x === k || sim(nl(x), nl(k)) >= 0.85)) kc.push(k); });
    p.keyContent = kc;
    if (op.speakerNotesAdd) p.speakerNotes = [String(p.speakerNotes || '').trim(), op.speakerNotesAdd].filter(Boolean).join('\n');
    p._coverageFix = { ...(p._coverageFix || {}), extendedAt: new Date(stamp).toISOString(), coversKp: [...new Set([...((p._coverageFix || {}).coversKp || []), ...op.coversKp])] };
    extended.push({ pageNumber: op.pageNumber, coversKp: op.coversKp, added: op.keyContentAdd.length });
  }
  // insert：按 afterPageNumber 降序插，避免位移互相影响；同一 after 多页按给定顺序
  const ins = ops.filter((o) => o.op === 'insert').map((o, i) => ({ ...o, _i: i })).sort((a, b) => b.afterPageNumber - a.afterPageNumber || b._i - a._i);
  ins.forEach((op, k) => {
    const idx = list.findIndex((x) => Number(x.pageNumber) === op.afterPageNumber);
    const id = `ppt-kfix-${stamp}-${ins.length - k}`;
    const page = { id, pageKey: id, ...op.page, _coverageFix: { insertedAt: new Date(stamp).toISOString(), coversKp: op.coversKp, afterPageNumber: op.afterPageNumber } };
    list.splice(idx + 1, 0, page);
    inserted.push({ afterPageNumber: op.afterPageNumber, title: page.title, coversKp: op.coversKp, id });
  });
  // 重排 pageNumber；记录旧→新映射（给页图位移用）
  const shifts = [];
  list.forEach((p, i) => { const np = i + 1; const old = Number(p.pageNumber) || 0; if (old && old !== np && !String(p.id || '').startsWith('ppt-kfix-')) shifts.push({ from: old, to: np }); p.pageNumber = np; });
  inserted.forEach((x) => { const p = list.find((y) => y.id === x.id); x.pageNumber = p ? p.pageNumber : 0; });
  return { pages: list, extended, inserted, rewritten, shifts };
}

/**
 * 页图位移：byLnPage 以 (节次:页号) 为主键，插页后旧页号后移，图也得跟着改号，否则新页顶着旧页的图。
 * 从大到小改，避免撞号。
 */
async function shiftPageImages(db, notebookId, lessonNumber, shifts) {
  if (!shifts.length || !db || typeof db.listArtifacts !== 'function') return 0;
  const imgs = (await db.listArtifacts({ notebookId, type: 'ppt_page_image', stage: 'ppt' }) || []).filter((a) => a && a.status !== 'deleted' && Number(a.content?.lessonNumber) === Number(lessonNumber));
  const map = new Map(shifts.map((s) => [s.from, s.to]));
  let n = 0;
  const ordered = imgs.map((a) => ({ a, pn: Number(a.content?.pageNumber) || 0 })).filter((x) => map.has(x.pn)).sort((x, y) => y.pn - x.pn);
  for (const { a, pn } of ordered) {
    try { await db.updateArtifact(a.id, { content: { ...(a.content || {}), pageNumber: map.get(pn), _shiftedFrom: pn } }); n += 1; } catch (e) { console.warn(`[ppt-coverage-fix] 页图改号失败 #${a.id}：${e.message}`); }
  }
  return n;
}

/**
 * 本节「AI 补漏/对齐」此刻能修什么（2026-10-04：复核面板按钮只在 total>0 时亮）。
 * 与 handler 用同一对函数算——按钮亮 ⇔ 点了真有东西可修；修不动的（如 INV8-weight-dup）不再让按钮常亮。
 * @returns {{ missing: string[], issues: string[], total: number }}
 */
function fixableSummary(artifact, notebook) {
  let missing = [];
  try { if (notebook?.knowledgeGraph?.nodes?.length) missing = missingKnowledgePoints(artifact, notebook).map((m) => m.label); } catch (_) { missing = []; }
  const iss = factsIssues(artifact, notebook);
  // codes 与复核 finding.code 对齐（INV9-coverage / INV8-<kind>），复核 handler 据此扣掉老师点过「忽略」的项
  return { missing, issues: iss.map((x) => x.detail), codes: iss.map((x) => `INV8-${x.kind}`), total: missing.length + iss.length };
}

module.exports = { MAX_INSERT, PAGE_FIELDS, REWRITE_TEXT_FIELDS, pagesOf, missingKnowledgePoints, factsIssues, pageFactsIssues, fixableSummary, buildUserPrompt, parseOps, validateOps, applyOps, shiftPageImages };
