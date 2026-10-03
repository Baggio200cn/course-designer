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
 *   capReminderPoints：数据合规 / 脱敏这类提醒——标题就是讲它的页不动；其余页第一次出现保留，之后再出现删掉（每页至少留 2 条）。
 *   fixRouteTitle：路线图页标题写成「学习目标 / 教学目标」→ 改「本节流程」（它列的是环节，不是目标）。
 *   ensureObjectivesPage：课件里没有一页真正列出目标 → 用设计的知识 / 技能 / 素养目标在封面后补一页「学习目标」。
 *   alignHomework：总结页里写作业的那条和设计课后作业对不上（双字重合 < 30%）→ 换成设计原文。
 *   每处改动记在页上 _designFix（批量复核据此告诉老师改了什么）。
 */

const { pointSimilarity, capPoint } = require('./ppt-page-dedupe');

const PROTECTED_RE = /操作步骤|路线图|验收标准|课堂练习|动态练习|总结|谢谢|感谢|封面|封底/;
const OBJ_TITLE_RE = /学习目标|教学目标|本节目标|课程目标/;
const REMINDER_RE = /脱敏|合规|信息安全|数据出境|敏感(信息|数据)|客户真实(信息|数据)|网络安全规定/;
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

function capReminderPoints(pages, { minKeep = 2 } = {}) {
  const changes = []; let seen = false;
  for (const p of arr(pages)) {
    if (!p) continue;
    const items = arr(p.keyContent);
    const has = items.some((it) => REMINDER_RE.test(text(it)));
    // 专讲它的页、步骤 / 验收 / 总结等结构页：不删，只记「已经讲过」
    if (REMINDER_TITLE_RE.test(String(p.title || '')) || PROTECTED_RE.test(String(p.pageType || ''))) { if (has) seen = true; continue; }
    let kept = items.slice();
    items.forEach((it) => {
      if (!REMINDER_RE.test(text(it))) return;
      if (!seen) { seen = true; return; }
      if (kept.length > minKeep) { kept = kept.filter((x) => x !== it); changes.push({ pageNumber: p.pageNumber, removed: text(it) }); }
    });
    if (kept.length !== items.length) { p.keyContent = kept; note(p, '删掉重复的合规提醒（全课第一次出现处已讲）'); }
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

/** 课件里没有真正的目标页 → 封面后补一页；返回补上的页或 null */
function ensureObjectivesPage(pages, design) {
  const list = arr(pages);
  if (list.some((p) => p && OBJ_TITLE_RE.test(String(p.title || '')) && !/路线图/.test(String(p.pageType || '')))) return null;
  const rows = objectivesOf(design);
  if (!rows.length) return null;
  const tpl = list.find((p) => p && /知识讲解/.test(String(p.pageType || ''))) || {};
  const page = {
    pageType: '知识讲解',
    title: '学习目标',
    subtitle: rows.map(([k]) => k.replace('目标', '')).join(' · ') + ' 三维目标',
    keyContent: rows.map(([k, v]) => capPoint(`${k}：${v.join('；')}`)),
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
  if (items.length < 5) { page.keyContent = items.concat([to]); note(page, '补上教学设计的课后作业'); return { pageNumber: page.pageNumber, from: '', to }; }
  return null;
}

/** 课件生成端一次调完；返回 { pages, report }（页号按顺序重排） */
function alignPagesToDesign(pages, design) {
  if (!design || typeof design !== 'object') return { pages, report: null };
  const r1 = dropRecapPages(pages, design);
  let out = r1.pages;
  const reminders = capReminderPoints(out);
  const route = fixRouteTitle(out);
  const obj = ensureObjectivesPage(out, design);
  const hw = alignHomework(out, design);
  out = out.map((p, i) => ({ ...p, pageNumber: i + 1 }));
  return { pages: out, report: { recapDropped: r1.changes, remindersDropped: reminders, routeRenamed: route, objectivesAdded: Boolean(obj), homework: hw } };
}

module.exports = { alignPagesToDesign, dropRecapPages, capReminderPoints, fixRouteTitle, ensureObjectivesPage, alignHomework, isRecap, homeworkOf, objectivesOf, REMINDER_RE };
