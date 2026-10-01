'use strict';
/**
 * source-contract.service.js — 来源契约（2026-09-08 老师拍板，讨论稿 .claude/candidates/2026-09-08-来源权重设计.md）
 *
 * 推翻「prompt 里写百分比 = 权重」。权重 = 四件可执行的事：
 *   ① 分角色：骨架源（课件←教学设计；讲稿←课件逐页）/ 事实源（素材 + 课程级事实）/ 形式源 / 约束源；
 *   ② 证据贴着它要支撑的那一项装配（课件按知识点、讲稿按课件页），预算按要写多少反推；
 *   ③ 生成后审计：结构覆盖 / 事实引用率 / 无据陈述（默认标黄，老师手改）；
 *   ④ 来源账单：老师看得见这节是素材写的还是模型写的。
 * 三档：textbook（≥80%，缺素材留白）/ balanced（默认 ≥60%）/ free（不设下限）。本期只出账单 + 标黄，定点返工下一期。
 * 事实冲突裁决（老师拍板）：素材原文 > 课程级事实 > 教学设计陈述 > 模型常识。
 * 安全阀：YUKE_SOURCE_CONTRACT=0 → 全部回到旧装配（一整块素材节选）。
 */
const NL = '\n';
const MODES = {
  textbook: { label: '以教材为本', minCitationRate: 0.8, blankWhenUnsupported: true },
  balanced: { label: '均衡', minCitationRate: 0.6, blankWhenUnsupported: false },
  free: { label: '自由发挥', minCitationRate: 0, blankWhenUnsupported: false },
};
const DEFAULT_MODE = 'balanced';
function enabled() { return process.env.YUKE_SOURCE_CONTRACT !== '0'; }
function modeOf(workflowState) { const m = workflowState && workflowState.sourceMode; return MODES[m] ? m : DEFAULT_MODE; }
const norm = (s) => String(s || '').replace(/[^一-龥a-zA-Z0-9]/g, '').toLowerCase();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const keyContentOf = (p) => (Array.isArray(p && p.keyContent) ? p.keyContent : String((p && p.keyContent) || '').split('\n')).map((s) => String(s || '').trim()).filter(Boolean);

// ── 讲稿：按课件页装配证据包 ─────────────────────────────────────────────
/**
 * 每页一查：查询 = 页标题 + 要点；预算 = 分钟 × 25 字 × 60%（300–900 字）；跨页去重。
 * @returns {{ byPage: Map<number, Array>, stats: { pages, pagesWithEvidence, passages, chars, mode } }}
 */
async function buildLectureEvidencePacks({ materials, pages, topic, lessonNumber, minutesPerPage = 4, retrieve }) {
  const tr = retrieve ? { retrieveForLessonAsync: retrieve } : require('./textbook-retrieval.service');
  const byPage = new Map(); const used = new Set();
  let passages = 0; let chars = 0; let mode = 'keyword';
  const list = Array.isArray(pages) ? pages : [];
  const budget = clamp(Math.round(minutesPerPage * 25 * 0.6), 300, 900);
  for (const p of list) {
    const n = Number(p && p.pageNumber) || 0; if (!n) continue;
    const kps = [String((p && p.title) || '')].concat(keyContentOf(p)).filter(Boolean);
    try {
      const hit = await tr.retrieveForLessonAsync(materials, { topic: String(topic || ''), keyPoints: kps, lessonNumber: Number(lessonNumber) || 0 }, { purposes: ['content', 'example'], maxChars: budget, minPassages: 1, excludeKeys: used });
      if (hit && hit.ok && hit.passages.length) {
        byPage.set(n, hit.passages); passages += hit.passages.length; chars += hit.chars || 0;
        hit.passages.forEach((x) => used.add(`${x.source}#${x.index}`));
        if (hit.receipt && hit.receipt.mode === 'hybrid') mode = 'hybrid';
      }
    } catch (_) { /* 单页检索失败不阻断 */ }
  }
  return { byPage, stats: { pages: list.length, pagesWithEvidence: byPage.size, passages, chars, mode, budgetPerPage: budget } };
}

const EVIDENCE_RULES = [
  '## 📎 证据使用规则（来源契约）',
  '- 每页口播的知识性展开（定义 / 参数 / 步骤 / 案例 / 数据）**只用该页下面的证据**，用口语重讲，不照读。',
  '- 用了哪段就在该处标 `〔来源：文件名·第N段〕`。没有证据的页只讲课件页上已有的要点，**不要补充没有出处的事实**。',
  '- 证据与课件页要点冲突时，以**素材原文**为准，并在讲稿里提示老师核对。',
].join(NL);

/** 把证据行插进 serializePptPagesForLecture 生成的骨架：每个「▶ Pn」块末尾追加该页证据；onlyPages 限定只插这些页 */
function injectEvidenceIntoSkeleton(skeleton, byPage, onlyPages = null) {
  if (!byPage || !byPage.size) return skeleton;
  const lines = String(skeleton || '').split(NL);
  const out = []; let cur = 0;
  const flush = () => {
    if (!cur) return;
    if (onlyPages && !onlyPages.has(cur)) { cur = 0; return; }
    const ev = byPage.get(cur);
    if (ev && ev.length) {
      out.push('  📎 本页证据（展开只用这些）：');
      for (const p of ev) out.push(`    〔来源：${p.source}·第${p.index}段〕${String(p.text).slice(0, 320)}`);
    }
    cur = 0;
  };
  for (const ln of lines) {
    const m = ln.match(/^▶ P(\d+)\b/);
    if (m) { flush(); cur = Number(m[1]); out.push(ln); continue; }
    if (cur && ln.trim() === '') { flush(); out.push(ln); continue; }
    out.push(ln);
  }
  flush();
  return out.join(NL) + NL + NL + EVIDENCE_RULES;
}

// ── 课件：按教学设计知识点装配证据包 + 内容预算 ──────────────────────────
async function buildDesignEvidencePacks({ materials, designContent, topic, lessonNumber, retrieve, totalCap = 4000 }) {
  const tr = retrieve ? { retrieveForLessonAsync: retrieve } : require('./textbook-retrieval.service');
  const d = designContent || {};
  const items = [].concat((d.keyPoints || []).map((k) => ({ kind: '知识点', text: String(k || '') })), (d.difficulties || []).map((k) => ({ kind: '重难点', text: String(k || '') }))).filter((x) => x.text.trim());
  const packs = []; const used = new Set(); let chars = 0;
  for (const it of items) {
    if (chars >= totalCap) break;
    try {
      const hit = await tr.retrieveForLessonAsync(materials, { topic: String(topic || ''), keyPoints: [it.text], lessonNumber: Number(lessonNumber) || 0 }, { purposes: ['content', 'example'], maxChars: Math.min(600, totalCap - chars), minPassages: 1, excludeKeys: used });
      if (hit && hit.ok && hit.passages.length) { packs.push({ ...it, passages: hit.passages }); chars += hit.chars || 0; hit.passages.forEach((x) => used.add(`${x.source}#${x.index}`)); }
      else packs.push({ ...it, passages: [] });
    } catch (_) { packs.push({ ...it, passages: [] }); }
  }
  return { packs, stats: { items: items.length, itemsWithEvidence: packs.filter((p) => p.passages.length).length, chars } };
}
function renderDesignEvidencePacks(packs) {
  const withEv = (packs || []).filter((p) => p.passages && p.passages.length);
  if (!withEv.length) return '';
  const lines = ['## 📎 证据包（按知识点；本节案例 / 数据 / 参数的唯一来源）'];
  for (const p of withEv) {
    lines.push(`### ${p.kind}：${p.text}`);
    for (const x of p.passages) lines.push(`【${x.source} · 第${x.index}段】${String(x.text).slice(0, 320)}`);
  }
  lines.push('', '使用规则：讲授页的案例 / 数据只从对应知识点的证据里取，出处写进 speakerNotes `〔来源：文件名·第N段〕`；证据里没有的**宁可不写不要编**；证据与教学设计陈述冲突时以证据（素材原文）为准。');
  return lines.join(NL);
}
/**
 * 内容预算 → 目标页数区间（页数由内容决定，不按学时套）。
 * 规则来自 ppt-outline 的分页法：导入 1–2、讲授一点一页（K+D）、实操 1–3、互评 1、总结 1；结果落进学时的合理区间。
 */
function contentPageBudget(designContent, { totalHours = 2, evidenceItems = 0, fivePhase = true } = {}) {
  const d = designContent || {};
  const K = (d.keyPoints || []).filter(Boolean).length;
  const D = (d.difficulties || []).filter(Boolean).length;
  const phases = (d.inClass && Array.isArray(d.inClass.phases)) ? d.inClass.phases : [];
  const practice = phases.find((p) => /练|实操|实训|做|操作/.test(String((p && (p.phase || p.name)) || '')));
  const P = practice ? clamp(String((practice.steps && practice.steps.length) || (practice.teacherActions || '').split(/[；;。\n]/).filter(Boolean).length || 1), 1, 3) : 1;
  const teach = clamp(K + D, 2, 6);
  const target = 2 + teach + P + 2;
  const hourMin = totalHours <= 1 ? 7 : totalHours <= 2 ? 9 : 15;
  const hourMax = totalHours <= 1 ? 10 : totalHours <= 2 ? 16 : 20;
  const min = clamp(target - 1, hourMin, hourMax); const max = clamp(target + 2, hourMin, hourMax);
  // 2026-09-28：非五段课程（fivePhase=false，非广纺织）括号里不再列「导入/讲授/实操/互评/总结」五段配比，改为按本节教学环节分配；
  //   页数区间算法不变（仍由知识点 / 重难点 / 实操步骤决定）。广纺织（默认 true）逐字不变。
  const split = fivePhase
    ? `（导入 1–2 / 讲授 ${teach} / 实操 ${P} / 互评 1 / 总结 1）`
    : `（按本节 ${phases.length || '各'} 个教学环节分配：讲授型环节按知识点逐点约 ${teach} 页，动手型环节约 ${P} 页，每个环节至少 1 页）`;
  const line = `## 📐 本节内容预算（页数由此决定，不按学时套固定页数）${NL}- 知识点 ${K} 个、重难点 ${D} 个、实操步骤 ${P} 步、有证据的知识点 ${evidenceItems} 个 → **目标 ${min}–${max} 页**${split}。内容多就多、少就少；连续多节页数完全相同要回头检查是不是套了模板。`;
  return { K, D, P, teach, target, min, max, line };
}

// ── 审计 ─────────────────────────────────────────────────────────────────
const CITE_RE = /〔来源：[^〕]+〕/g;
const NON_CONTENT_RE = /封面|目录|导入|引入|课程回顾|总结|小结|作业|预告|谢谢|结束|课堂练习|互动/;   // 结构页：无素材依据也不留白
const NUM_RE = /(\d+(?:\.\d+)?)\s*(%|％|学时|分钟|课时|页|个|元|万|亿|mm|cm|m|kg|g|V|W|Hz|℃|°|倍|次|人|年|天|小时|秒)/g;
function splitLectureSections(script) {
  const s = String(script || ''); const re = /^##\s*第\s*(\d+)\s*页[^\n]*$/gm; const idx = []; let m;
  while ((m = re.exec(s))) idx.push({ n: Number(m[1]), at: m.index, end: m.index + m[0].length, heading: m[0] });
  // 2026-10-01 加 title（段首「## 第 N 页 · 《页标题》」里的页标题）——导出讲者备注按页认讲稿段用；n / body 不变
  return idx.map((h, i) => ({ n: h.n, title: ((/《([^》]+)》/.exec(h.heading) || [])[1] || '').trim(), body: s.slice(h.end, i + 1 < idx.length ? idx[i + 1].at : s.length) }));
}
/**
 * 讲稿审计（确定性，零 AI）：页页对应 / 要点覆盖 / 引用率 / 无据数字（标黄）。
 * @returns {{ script, receipt }}
 */
function auditLectureScript({ script, pages, byPage, materialsText = '', extraText = '', mode = DEFAULT_MODE, mark = true }) {
  const list = Array.isArray(pages) ? pages : [];
  const sections = splitLectureSections(script);
  const have = new Set(sections.map((x) => x.n));
  const missingPages = list.map((p) => Number(p.pageNumber)).filter((n) => n && !have.has(n));
  const known = norm(materialsText) + norm(extraText) + norm(list.map((p) => [p.title, ...keyContentOf(p), p.dataPoint || ''].join(' ')).join(' '));
  let covered = 0; let kpTotal = 0; let citedPages = 0; const unsupported = [];
  let out = String(script || '');
  for (const sec of sections) {
    const page = list.find((p) => Number(p.pageNumber) === sec.n);
    const bodyN = norm(sec.body);
    if (page) { const kps = keyContentOf(page); kpTotal += kps.length; covered += kps.filter((k) => norm(k) && bodyN.includes(norm(k).slice(0, 12))).length; }
    if ((sec.body.match(CITE_RE) || []).length) citedPages += 1;
    let m; const re = new RegExp(NUM_RE.source, 'g');
    while ((m = re.exec(sec.body))) {
      const token = norm(m[0]);
      if (!known.includes(token) && !known.includes(norm(m[1]))) unsupported.push({ page: sec.n, text: m[0].trim() });
    }
  }
  if (mark && unsupported.length) {
    const seen = new Set();
    for (const u of unsupported) { if (seen.has(u.text)) continue; seen.add(u.text); out = out.replace(u.text, `${u.text}〔⚠无据·请核对〕`); }
  }
  const pagesWithEvidence = byPage ? byPage.size : 0;
  const citationRate = sections.length ? citedPages / sections.length : 0;
  const receipt = {
    kind: 'lecture', mode, modeLabel: MODES[mode].label,
    pages: list.length, sections: sections.length, missingPages,
    keyCoverage: kpTotal ? Number((covered / kpTotal).toFixed(2)) : null,
    pagesWithEvidence, citedPages, citationRate: Number(citationRate.toFixed(2)),
    unsupported: unsupported.slice(0, 40), unsupportedCount: unsupported.length, marked: Boolean(mark && unsupported.length),
    pass: missingPages.length === 0 && citationRate >= MODES[mode].minCitationRate,
  };
  receipt.summary = `来源账单：页页对应 ${sections.length}/${list.length}${missingPages.length ? `（缺 ${missingPages.join('、')}）` : ''} · 要点覆盖 ${receipt.keyCoverage == null ? '—' : Math.round(receipt.keyCoverage * 100) + '%'} · 有证据的页 ${pagesWithEvidence} · 标了出处的页 ${citedPages}/${sections.length}（${Math.round(citationRate * 100)}%，${MODES[mode].label}档要求 ≥${Math.round(MODES[mode].minCitationRate * 100)}%）· 无据数字 ${unsupported.length} 处${unsupported.length ? '已标黄' : ''}`;
  return { script: out, receipt };
}
/** 课件审计：知识点覆盖（设计每个知识点在某页标题 / 要点里出现）+ 内容页引用率（speakerNotes 有出处） */
function auditPptPages({ pages, designContent, contentTypes = ['知识讲解', '操作步骤', '验收标准', '课堂练习', '案例展示'], mode = DEFAULT_MODE, pageBudget = null }) {
  const list = Array.isArray(pages) ? pages : [];
  const d = designContent || {};
  const kps = [].concat(d.keyPoints || [], d.difficulties || []).map((k) => String(k || '')).filter(Boolean);
  const pageText = list.map((p) => norm([p.title, p.subtitle, ...keyContentOf(p), p.summary, p.speakerNotes].join(' ')));
  const kpCovered = kps.filter((k) => { const n = norm(k).slice(0, 12); return n && pageText.some((t) => t.includes(n)); });
  const content = list.filter((p) => contentTypes.includes(String(p.pageType || '')));
  const cited = content.filter((p) => CITE_RE.test(String(p.speakerNotes || '')) || CITE_RE.test(String(p.summary || '')));
  CITE_RE.lastIndex = 0;
  const citationRate = content.length ? cited.length / content.length : 0;
  const receipt = {
    kind: 'ppt', mode, modeLabel: MODES[mode].label, pages: list.length,
    keyPoints: kps.length, keyPointsCovered: kpCovered.length, keyPointsMissing: kps.filter((k) => !kpCovered.includes(k)),
    contentPages: content.length, citedPages: cited.length, citationRate: Number(citationRate.toFixed(2)),
    pageBudget: pageBudget ? { min: pageBudget.min, max: pageBudget.max } : null,
    inBudget: pageBudget ? (list.length >= pageBudget.min && list.length <= pageBudget.max) : null,
    pass: kps.length === kpCovered.length && citationRate >= MODES[mode].minCitationRate,
  };
  receipt.summary = `来源账单：知识点覆盖 ${kpCovered.length}/${kps.length} · 内容页标了出处 ${cited.length}/${content.length}（${Math.round(citationRate * 100)}%，${MODES[mode].label}档要求 ≥${Math.round(MODES[mode].minCitationRate * 100)}%）· 页数 ${list.length}${pageBudget ? `（内容预算 ${pageBudget.min}–${pageBudget.max}）` : ''}`;
  return receipt;
}

// ── 课程级事实源（2026-09-09 老师反馈）────────────────────────────────────
// 病根：老师在「课件参考」里确认的 4 条**内容素材**，只有课件环节读得到——讲稿 / 测验 / 作业
//   都只读 notebook.courseMaterials，作用域被 UI 位置绑死了。按来源契约，风格 / 配图风格是形式源
//   （只对课件有意义），而**内容素材是事实源**，与备课空间素材同级，应对所有内容生成环节生效。
/** 已确认的内容素材参考 → material 形状（可直接并进 courseMaterials，走同一套证据包与来源标注） */
function refsAsMaterials(workflowState) {
  const refs = workflowState && Array.isArray(workflowState.pptExternalReferences) ? workflowState.pptExternalReferences : [];
  const out = [];
  for (const r of refs) {
    if (!r || !r.confirmed) continue;
    if ((r.purpose || 'content') !== 'content') continue;   // 形式源（style / imageStyle）不贡献事实
    const text = String(r.content || '').trim() || String(r.digest || '').trim();   // 原文优先；抓不到正文时用解读兜底
    if (text.length < 20) continue;
    const name = String(r.filename || '').trim() || '课件参考素材';
    out.push({ id: `ref:${r._rid || name}`, fileName: name, name, kind: '课件参考·内容素材', text, chars: text.length, _fromPptRef: true });
  }
  return out;
}
/** 课程素材池 = 备课空间素材 + 已确认的内容素材参考（按 fileName 去重，备课空间优先） */
function mergeCourseMaterials(courseMaterials, workflowState) {
  const base = Array.isArray(courseMaterials) ? courseMaterials : [];
  const seen = new Set(base.map((m) => String((m && (m.fileName || m.name)) || '').trim()).filter(Boolean));
  return base.concat(refsAsMaterials(workflowState).filter((m) => !seen.has(m.fileName)));
}

// ── 定点返工（第 3 步）──────────────────────────────────────────────────
/**
 * 只重写不达标的页：缺页 ∪（引用率不够时）有证据却没标出处的页（最多 4 页，只做一轮）。
 * 以教材为本档：重写后仍无证据的页留白「素材不足」而不是编。返回新稿 + 最终账单（含 reworked / blanked）。
 */
async function reworkLectureScript({ script, pages, byPage, audit, mode = DEFAULT_MODE, aiClient, systemPrompt, skeletonBase, restParts = [], totalMinutes = 90, materialsText = '', extraText = '', log = () => {} }) {
  const list = Array.isArray(pages) ? pages : [];
  const m = MODES[mode] || MODES[DEFAULT_MODE];
  const sections = splitLectureSections(script);
  const bySec = new Map(sections.map((s) => [s.n, s]));
  const targets = new Set(audit.missingPages || []);
  if (audit.citationRate < m.minCitationRate && byPage && byPage.size) {
    const need = Math.ceil(m.minCitationRate * Math.max(1, sections.length)) - (audit.citedPages || 0);
    const cand = sections.filter((s) => byPage.has(s.n) && !CITE_RE.test(s.body)).map((s) => s.n);
    CITE_RE.lastIndex = 0;
    for (const n of cand.slice(0, Math.max(0, Math.min(4, need)))) targets.add(n);
  }
  const targetList = [...targets].filter((n) => list.some((p) => Number(p.pageNumber) === n)).sort((a, b) => a - b);
  let out = String(script || ''); let reworked = [];
  if (targetList.length && aiClient && typeof aiClient.chatJson === 'function') {
    const skel = injectEvidenceIntoSkeleton(skeletonBase || '', byPage || new Map(), new Set(targetList));
    const minutes = Math.round(totalMinutes * targetList.length / Math.max(1, list.length));
    const userPrompt = [skel, '', '## 🔁 定点重写（来源契约审计未过）', `- 只重写第 ${targetList.join('、')} 页，每页一段，标题格式「## 第 N 页 · 《…》」，页号沿用骨架 P 号；其他页一个字都不写。`, `- 这几页约 ${minutes} 分钟、≈ ${minutes * 25} 字。展开**只用该页下面的证据**，用到就标 \`〔来源：文件名·第N段〕\`；没有证据的页只讲课件要点，不补事实。`, targetList.includes(1) ? '- 含第 1 页：写开场。' : '- 不写开场。', targetList.includes(Number(list[list.length - 1].pageNumber)) ? '- 含末页：写收尾。' : '- 不写收尾。', ''].concat(restParts.filter(Boolean)).join(NL).slice(0, 30000);
    try {
      const text = String(await aiClient.chatJson({ systemPrompt, userPrompt, temperature: 0.5, maxTokens: Math.min(12000, 2000 + targetList.length * 900), asText: true }) || '');
      const got = splitLectureSections(text);
      for (const g of got) if (targets.has(g.n)) { bySec.set(g.n, { n: g.n, body: g.body, head: (text.match(new RegExp(`^##\\s*第\\s*${g.n}\\s*页[^\\n]*$`, 'm')) || [''])[0] }); reworked.push(g.n); }
      log(`[source-contract] 定点重写 ${targetList.length} 页 → 拿回 ${reworked.length} 页`);
    } catch (e) { log('[source-contract] 定点重写失败（保留原稿）：' + (e && e.message)); }
  }
  // 以教材为本：仍无证据且无出处的**内容页**留白（导入 / 封面 / 总结 / 作业这类结构页本来就不该有素材依据，不留白）
  const blanked = [];
  if (m.blankWhenUnsupported) {
    for (const p of list) {
      if (NON_CONTENT_RE.test(`${p.pageType || ''} ${p.title || ''}`)) continue;
      const n = Number(p.pageNumber); const s = bySec.get(n);
      const hasEv = byPage && byPage.has(n);
      const blank = `${NL}〔素材不足：本页在备课空间里没有找到依据，未生成正文——请补充素材后重新生成，或手写。〕${NL}`;
      if (!s) { if (!hasEv) { bySec.set(n, { n, body: blank }); blanked.push(n); } continue; }   // 重写也没拿回的缺页：无据就留白
      const cited = CITE_RE.test(s.body); CITE_RE.lastIndex = 0;
      if (!hasEv && !cited) { bySec.set(n, { ...s, body: blank }); blanked.push(n); }
    }
  }
  if (reworked.length || blanked.length) {
    const headOf = (n) => { const s = bySec.get(n); if (s && s.head) return s.head; const m2 = out.match(new RegExp(`^##\\s*第\\s*${n}\\s*页[^\\n]*$`, 'm')); const p = list.find((x) => Number(x.pageNumber) === n); return m2 ? m2[0] : `## 第 ${n} 页 · 《${(p && p.title) || ''}》`; };
    const title = (out.match(/^#\s[^\n]*$/m) || [''])[0];
    out = [title].concat(list.map((p) => Number(p.pageNumber)).filter((n) => bySec.has(n)).map((n) => `${headOf(n)}${NL}${String(bySec.get(n).body).replace(/^\n+/, '')}`)).filter(Boolean).join(NL + NL);
  }
  const final = auditLectureScript({ script: out, pages: list, byPage, materialsText, extraText, mode, mark: true });
  final.receipt.reworked = reworked; final.receipt.blankedPages = blanked; final.receipt.reworkTargets = targetList;
  final.receipt.summary += reworked.length ? ` · 定点重写 ${reworked.join('、')} 页` : ''; final.receipt.summary += blanked.length ? ` · 留白 ${blanked.join('、')} 页（素材不足）` : '';
  return { script: final.script, receipt: final.receipt };
}

module.exports = { refsAsMaterials, mergeCourseMaterials, reworkLectureScript, MODES, DEFAULT_MODE, enabled, modeOf, buildLectureEvidencePacks, injectEvidenceIntoSkeleton, buildDesignEvidencePacks, renderDesignEvidencePacks, contentPageBudget, auditLectureScript, auditPptPages, splitLectureSections, EVIDENCE_RULES };
