'use strict';
/**
 * ppt-design-alignment.js — 课件对齐教学设计的确定性收口（2026-10-03 老师「1,2,3 全部修改好」；零 AI，唯一实现）
 *
 * 老师核查 FDE 第 1 节第 6 轮（设计已达标，课件仍有）：
 *   ① S5「工具适配」/ S9「架构落地」/ S12「合规使用」三页都是设计里 3 条「教学难点」的复述；合规提醒约 6 处；
 *   ② S2 标题「学习目标」实为五环节路线图，设计的三维教学目标没上课件；
 *   ③ S13 作业「形成 1 页要点文档」与设计课后作业（POC 需求 spec + 可验证交付改造方案）不一致——
 *      查实：设计的 postClass.homework 根本没切片喂给课件生成，总结页只能编。
 *
 * 规则（生成端只对非五段课程调用；广纺织产物逐字不变，铁律 6）：
 *   dropRecapPages：一页的要点覆盖了设计「教学难点」≥ 2 条（双字重合 ≥ 45%）或「教学重点」≥ max(2, 60%) 条（≥ 60%）→ 这是一页重难点复述页；
 *     整节只留第一张，后面的删掉（操作步骤 / 路线图 / 验收 / 练习 / 总结 / 谢谢 / 封面不动）。阈值用第 1 节真页面校准：复述页 3/3，其余页 ≤ 1。
 *   capReminderPoints：数据合规 / 脱敏这类提醒全课只讲一处（专讲页优先，否则第一次出现处）；其余页只删提醒那一小句（2026-10-04 收紧，见函数注释）。
 *   fixRouteTitle：路线图页标题写成「学习目标 / 教学目标」→ 改「本节流程」（它列的是环节，不是目标）。
 *   ensureObjectivesPage：课件里没有一页真正列出目标 → 用设计的知识 / 技能 / 素养目标在封面后补一页「学习目标」；有目标页但没分三维 → 改写成三维（2026-10-04）。
 *   alignHomework：总结页里写作业的那条和设计课后作业对不上（双字重合 < 30%）→ 换成设计原文。
 *   每处改动记在页上 _designFix（批量复核据此告诉老师改了什么）。
 */

const { pointSimilarity, capPoint } = require('./ppt-page-dedupe');

const PROTECTED_RE = /操作步骤|路线图|验收标准|课堂练习|动态练习|总结|谢谢|感谢|封面|封底/;
const OBJ_TITLE_RE = /学习目标|教学目标|本节目标|课程目标/;
const REMINDER_RE = /脱敏|合规|信息安全|数据出境|敏感(信息|数据)|客户真实(信息|数据)|网络安全规定/;
// 方法课中的评测规范不是数据安全提醒；只去掉明确的局部短语，保留同句真正的安全要求。
function isSafetyReminder(value) {
  const t = String(value == null ? '' : value).replace(/符合规范|合规统计要求|评测集(?:的)?(?:基础)?合规(?:性)?|评测指标(?:的)?(?:统计)?合规(?:性)?|指标统计(?:的)?合规(?:性)?|指标卫生合规(?:性)?|评测操作合规(?:性)?/g, '');
  return REMINDER_RE.test(t);
}
const REMINDER_TITLE_RE = /合规|安全|脱敏|保密/;
const HOMEWORK_RE = /作业|课后任务|上传至|提交/;
const arr = (v) => (Array.isArray(v) ? v : []);
const text = (p) => (p && typeof p === 'object' ? [p.text, p.main, p.title, p.desc].filter(Boolean).join('') : String(p == null ? '' : p));
const note = (p, msg) => { p._designFix = arr(p._designFix).concat([msg]).slice(0, 6); };

function coverage(page, list, thr) {
  const pts = arr(page && page.keyContent).map(text);
  return arr(list).filter((it) => pts.some((pt) => pointSimilarity(String(it), pt) >= thr)).length;
}
function isRecap(page, design) {
  const d = arr(design && design.difficulties); const k = arr(design && design.keyPoints);
  if (d.length >= 2 && coverage(page, d, 0.45) >= 2) return 'difficulties';
  if (k.length >= 2 && coverage(page, k, 0.6) >= Math.max(2, Math.ceil(k.length * 0.6))) return 'keyPoints';
  return '';
}

/** 返回 { pages, changes }（pages 是新数组，删页后页号重排） */
function dropRecapPages(pages, design) {
  const seen = new Set(); const changes = [];
  const out = arr(pages).filter((p) => {
    if (!p || PROTECTED_RE.test(String(p.pageType || ''))) return true;
    const kind = isRecap(p, design);
    if (!kind) return true;
    if (!seen.has(kind)) { seen.add(kind); return true; }
    changes.push({ pageNumber: p.pageNumber, title: p.title || '', kind });
    return false;
  });
  return { pages: out, changes };
}

/**
 * 2026-10-04 老师批量验收（第 1/2/3/4/8 节合规提醒 3–8 处）：旧规则「每页至少留 2 条、步骤 / 验收 / 总结页整页豁免」，
 *   提醒都挤在豁免页和 ≤2 条的页上，等于没管。新规则：
 *   ① 专讲合规的页（标题含 合规 / 安全 / 脱敏 / 保密）全课只认第一张，它就是「讲一次」的地方；
 *   ② 没有专讲页 → 全课第一次出现的那条保留；
 *   ③ 其余所有页（含步骤 / 验收 / 总结页，学习目标页除外——素养目标是设计原文）：只删提醒那一小句，
 *      要点其余内容保留（「课堂表现：考勤、参与度及合规遵守情况」→「课堂表现：考勤、参与度」）；删完不成句的整条去掉，但每页至少留 1 条。
 */
const CLAUSE_SEP_RE = /(?<=[，,；;。])/;
// 2026-10-04 讲稿实测：「涉及」的「及」被当并列连接词切开，剩「如果访谈内容涉。」——词内的及 / 和 / 与 / 并不切
const TOKEN_SEP_RE = /(、|以及|(?<![涉普波触企顾危以提论累])及|(?<![总调缓平温饱柔共])和|(?<![参给赋授])与|(?<![合吞兼归])并)/;
function stripReminder(s) {
  const out = String(s == null ? '' : s).split(CLAUSE_SEP_RE).map((clause) => {
    if (!isSafetyReminder(clause)) return clause;
    const tail = (clause.match(/[，,；;。]$/) || [''])[0];
    const toks = clause.replace(/[，,；;。]$/, '').split(TOKEN_SEP_RE);
    const kept = [];
    for (let i = 0; i < toks.length; i += 2) {
      if (isSafetyReminder(toks[i]) || !toks[i].trim()) continue;
      if (kept.length) kept.push(toks[i - 1] || '');
      kept.push(toks[i]);
    }
    const c = kept.join('').trim();
    return c.replace(/[：:]$/, '').length >= 4 ? c + tail : '';
  }).join('');
  return out.replace(/^[，,；;。、\s]+|[，,；;、\s]+$/g, '').trim();
}
function isObjectivesPage(p) { return Boolean(p) && OBJ_TITLE_RE.test(String(p.title || '')) && !/路线图/.test(String(p.pageType || '')); }

function capReminderPoints(pages) {
  const changes = [];
  const list = arr(pages).filter(Boolean);
  const dedicated = list.find((p) => REMINDER_TITLE_RE.test(String(p.title || '')) && arr(p.keyContent).some((it) => isSafetyReminder(text(it))));
  let seen = Boolean(dedicated);
  for (const p of list) {
    if (p === dedicated || isObjectivesPage(p)) continue;
    const items = arr(p.keyContent);
    const out = []; let changed = false;
    for (const it of items) {
      const t = text(it);
      if (!isSafetyReminder(t)) { out.push(it); continue; }
      if (!seen) { seen = true; out.push(it); continue; }
      changed = true;
      const st = stripReminder(t);
      changes.push({ pageNumber: p.pageNumber, removed: t, kept: st });
      if (st.length >= 6) {
        if (typeof it === 'string') out.push(st);
        else { const o = { ...it }; ['text', 'main', 'title', 'desc'].forEach((k) => { if (typeof o[k] === 'string') o[k] = stripReminder(o[k]); }); out.push(o); }
      }
    }
    if (changed && out.length) { p.keyContent = out; note(p, '删掉重复的合规提醒（全课只在一处讲）'); }
  }
  return changes;
}

function fixRouteTitle(pages) {
  const changes = [];
  for (const p of arr(pages)) {
    if (p && /路线图/.test(String(p.pageType || '')) && OBJ_TITLE_RE.test(String(p.title || ''))) {
      changes.push({ pageNumber: p.pageNumber, from: p.title, to: '本节流程' });
      note(p, `标题「${p.title}」改为「本节流程」（本页列的是教学环节，不是学习目标）`);
      p.title = '本节流程';
      if (/目标/.test(String(p.subtitle || ''))) p.subtitle = String(p.subtitle).replace(/\d+\s*项[^·｜|]*目标/, `${arr(p.keyContent).length || ''}个教学环节`).replace(/^\s*·\s*/, '');
    }
  }
  return changes;
}

function objectivesOf(design) {
  const o = (design && design.teachingObjectives) || {};
  const rows = [['知识目标', o.knowledge], ['技能目标', o.skill], ['素养目标', o.emotion]]
    .map(([k, v]) => [k, arr(v).map((x) => String(x || '').trim()).filter(Boolean)])
    .filter(([, v]) => v.length);
  return rows;
}

function objectivesPoints(rows) { return rows.map(([k, v]) => capPoint(`${k}：${v.join('；')}`)); }

/**
 * 课件里没有真正的目标页 → 封面后补一页；有目标页但没按「知识 / 技能 / 素养」三类写（2026-10-04 老师验收：9 节全是
 *   「掌握 / 理解 / 熟悉」一维）→ 把要点换成设计的三维目标原文。返回补上 / 改写的页或 null。
 */
function ensureObjectivesPage(pages, design) {
  const list = arr(pages);
  const rows = objectivesOf(design);
  const existing = list.find(isObjectivesPage);
  if (existing) {
    const pts = arr(existing.keyContent).map(text);
    const labelled = ['知识', '技能', '素养'].every((k) => pts.some((x) => x.includes(k)));
    if (labelled || rows.length < 2) return null;
    existing.keyContent = objectivesPoints(rows);
    existing.subtitle = rows.map(([k]) => k.replace('目标', '')).join(' · ') + ' 三维目标';
    note(existing, `学习目标按教学设计的${rows.map(([k]) => k.replace('目标', '')).join(' / ')}三维目标改写（原来没分维度）`);
    existing._objectivesRewritten = true;
    return existing;
  }
  if (!rows.length) return null;
  const tpl = list.find((p) => p && /知识讲解/.test(String(p.pageType || ''))) || {};
  const page = {
    pageType: '知识讲解',
    title: '学习目标',
    subtitle: rows.map(([k]) => k.replace('目标', '')).join(' · ') + ' 三维目标',
    keyContent: objectivesPoints(rows),
    speakerNotes: '先明确本节的学习目标：知识、技能、素养三个维度，学完要能做到哪些事。后面每个环节都围绕这几条展开。',
    imagePrompt: '', imageCaption: '', needImage: Boolean(tpl.needImage),
    sourceSection: 'teachingObjectives.knowledge', sourceDesignSection: 'teachingObjectives.knowledge',
    layoutType: tpl.layoutType || '', accentColor: tpl.accentColor || '', themeMode: tpl.themeMode || 'light',
    _designFix: ['本页由系统按教学设计的三维教学目标补出（课件原来没有目标页）'],
  };
  const at = list.findIndex((p) => p && /封面/.test(String(p.pageType || '')));
  list.splice(at >= 0 ? at + 1 : 0, 0, page);
  return page;
}

function homeworkOf(design) {
  return arr(design && design.postClass && design.postClass.homework).map((x) => String(x || '').trim()).filter(Boolean);
}

function alignHomework(pages, design) {
  const hw = homeworkOf(design);
  if (!hw.length) return null;
  const page = arr(pages).find((p) => p && /总结/.test(String(p.pageType || '')));
  if (!page) return null;
  const items = arr(page.keyContent);
  const idx = items.findIndex((it) => HOMEWORK_RE.test(text(it)));
  const to = capPoint(`课后作业：${hw.join('；')}`);
  if (idx >= 0) {
    const cur = text(items[idx]);
    if (hw.some((h) => pointSimilarity(h, cur) >= 0.3)) return null;
    items[idx] = to; page.keyContent = items;
    note(page, `作业改为教学设计的课后作业原文（原来写的是「${cur.slice(0, 30)}」）`);
    return { pageNumber: page.pageNumber, from: cur, to };
  }
  // 2026-10-04 第 9 节：作业写了，但两条都没带「作业」二字（学生看不出那是作业，旧规则也认不出）→ 与设计作业相近的条目合成一条「课后作业：原文」
  const like = items.map((it, i) => [i, text(it)]).filter(([, t]) => hw.some((h) => pointSimilarity(h, t) >= 0.3));
  if (like.length) {
    const first = like[0][0]; const drop = new Set(like.slice(1).map(([i]) => i));
    const from = like.map(([, t]) => t).join('；');
    page.keyContent = items.map((it, i) => (i === first ? to : it)).filter((_, i) => !drop.has(i));
    note(page, `作业条目标明「课后作业」并用教学设计原文（原来是「${from.slice(0, 30)}」，看不出是作业）`);
    return { pageNumber: page.pageNumber, from, to };
  }
  if (items.length < 5) { page.keyContent = items.concat([to]); note(page, '补上教学设计的课后作业'); return { pageNumber: page.pageNumber, from: '', to }; }
  page.keyContent = items.slice(0, items.length - 1).concat([to]);
  note(page, `总结页要点已满 5 条且没有作业：最后一条「${text(items[items.length - 1]).slice(0, 20)}」换成教学设计的课后作业`);
  return { pageNumber: page.pageNumber, from: text(items[items.length - 1]), to };
}

/**
 * 2026-10-04 老师验收：FDE 学员是在职工程师，讲者备注称「同学们」不得体（第 2/3/4/5/7 节）。
 *   只在 teaching-mode.isAdultLearners 判为成人学员时由生成端调用；改要点和讲者备注里的称呼。
 */
const ADDRESS_RULES = [[/同学们/g, '大家'], [/各位同学/g, '各位'], [/(?<![共陪])同学(?!们)/g, '学员']];
function addressAdults(pages) {
  const changes = [];
  const fix = (s) => ADDRESS_RULES.reduce((acc, [re, to]) => acc.replace(re, to), String(s));
  for (const p of arr(pages)) {
    if (!p) continue;
    let n = 0;
    if (typeof p.speakerNotes === 'string') { const t = fix(p.speakerNotes); if (t !== p.speakerNotes) { p.speakerNotes = t; n += 1; } }
    const before = arr(p.keyContent);
    const kc = before.map((it) => (typeof it === 'string' ? fix(it) : it));
    if (kc.some((x, i) => x !== before[i])) { p.keyContent = kc; n += 1; }
    if (n) changes.push({ pageNumber: p.pageNumber });
  }
  return changes;
}

/** 课件生成端一次调完；返回 { pages, report }（页号按顺序重排） */
function alignPagesToDesign(pages, design, { adultLearners = false } = {}) {
  if (!design || typeof design !== 'object') return { pages, report: null };
  const r1 = dropRecapPages(pages, design);
  let out = r1.pages;
  const reminders = capReminderPoints(out);
  const route = fixRouteTitle(out);
  const obj = ensureObjectivesPage(out, design);
  const hw = alignHomework(out, design);
  const address = adultLearners ? addressAdults(out) : [];
  out = out.map((p, i) => ({ ...p, pageNumber: i + 1 }));
  return { pages: out, report: { recapDropped: r1.changes, remindersDropped: reminders, routeRenamed: route, objectivesAdded: Boolean(obj && !obj._objectivesRewritten), objectivesRewritten: Boolean(obj && obj._objectivesRewritten), homework: hw, addressFixed: address } };
}

module.exports = { alignPagesToDesign, dropRecapPages, capReminderPoints, stripReminder, fixRouteTitle, ensureObjectivesPage, alignHomework, addressAdults, isRecap, homeworkOf, objectivesOf, REMINDER_RE, isSafetyReminder };
