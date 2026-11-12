'use strict';
/**
 * ppt-design-review.service.js — 课件对照教学设计的 AI 审查（2026-10-03 老师「1,2,3 全部修改好」之 3；第二批「AI 语义一致性审查」）
 *
 * 为什么要 AI：FDE 第 1 节第 6 轮剩下的问题都是「课件和设计说的不一样」，换个说法规则就抓不住——
 *   S14「当堂完成环境部署」（设计放在课前任务）、S6「原型需符合 data-verify 规则」（原型是静态 HTML）、
 *   S4「12 分钟完成访谈」（设计环节 30 分钟）、讲者备注称「同学们」（学员是在职 FDE）。
 *
 * 规则（唯一实现；prompts/ppt-design-review.md）：
 *   · 生成课件时（v2:generatePptPlan 落库前）对非五段课程调一次，每节 1 次 AI 调用；广纺织不调（金样不变）。
 *   · 只报不改：把问题记到对应页的 _designReview（≤6 条），批量复核里以 warn 列出，老师确认后自己改。
 *   · 审查不可用时保留草稿，但逐页标记未完成审查，不能把调用失败当成未发现问题。
 */
const fs = require('fs');
const path = require('path');

const PROMPT_FILE = path.join(__dirname, '..', '..', '..', 'prompts', 'ppt-design-review.md');
const MAX_ISSUES = 8;
const arr = (v) => (Array.isArray(v) ? v : []);
const s = (v) => String(v == null ? '' : v).trim();

function enabled(env = process.env) { return s(env.YUKE_PPT_DESIGN_REVIEW) !== '0'; }

/** 设计摘要：只给审查需要的事实（环节 / 时长、课前、课后、目标、考核、学情） */
function designDigest(design, lessonMeta = {}, learners = '') {
  const d = design && typeof design === 'object' ? design : {};
  const lines = [`本节：第 ${lessonMeta.lessonNumber || '?'} 节「${s(lessonMeta.topic || (d.lessonMeta && d.lessonMeta.topic))}」`];
  const phases = arr(d.inClass && d.inClass.phases).length ? arr(d.inClass.phases) : arr(d.phases);
  if (phases.length) lines.push('教学环节：' + phases.map((p) => `${s(p.phase || p.name)}（${s(p.duration)}）`).join('；'));
  const pre = d.preClass || {};
  const preTasks = arr(pre.tasks).map((t) => s(t.task || t.name || t)).filter(Boolean);
  if (preTasks.length) lines.push('课前任务：' + preTasks.join('；'));
  const hw = arr(d.postClass && d.postClass.homework).map(s).filter(Boolean);
  if (hw.length) lines.push('课后作业：' + hw.join('；'));
  const o = d.teachingObjectives || {};
  ['knowledge', 'skill', 'emotion'].forEach((k) => { if (arr(o[k]).length) lines.push(`${{ knowledge: '知识目标', skill: '技能目标', emotion: '素养目标' }[k]}：${arr(o[k]).join('；')}`); });
  const comps = arr(d.assessment && d.assessment.components);
  if (comps.length) lines.push('考核：' + comps.map((c) => `${s(c.name)}${Number(c.weight) > 0 ? ` ${Number(c.weight)}%` : ''}`).join('；'));
  const lp = s(learners || d.learnerAnalysis || d.learnerProfile);   // 学情在课程信息里（notebook.learnerProfile），设计里一般没有
  if (lp) lines.push('学员：' + lp.slice(0, 200));
  phases.forEach((p) => { const t = s(p.teacherActions); if (t) lines.push(`【${s(p.phase || p.name)}·教师活动】${t.slice(0, 600)}`); });
  return lines.join('\n');
}

function pagesDigest(pages) {
  return arr(pages).map((p) => {
    const pts = arr(p && p.keyContent).map((x) => (x && typeof x === 'object' ? [x.text, x.main, x.desc].filter(Boolean).join('：') : s(x))).filter(Boolean);
    return [`P${p.pageNumber}「${s(p.title)}」${p.subtitle ? `副标题：${s(p.subtitle)}` : ''}`, ...pts.map((t) => `- ${t}`),
      p.dataPoint ? `数据与公式：${typeof p.dataPoint === 'object' ? JSON.stringify(p.dataPoint) : s(p.dataPoint)}` : '',
      p.diagram ? `图表内容：${JSON.stringify(p.diagram)}` : '',
      p.speakerNotes ? `备注：${s(p.speakerNotes)}` : ''].filter(Boolean).join('\n');
  }).join('\n\n');
}

function parseIssues(raw, pageNumbers) {
  const t = s(raw); const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return [];
  let o; try { o = JSON.parse(t.slice(a, b + 1)); } catch { return []; }
  const ok = new Set(arr(pageNumbers).map(Number));
  return arr(o && o.issues).map((it) => ({ page: Number(it && it.page), problem: s(it && it.problem).slice(0, 80), suggestion: s(it && it.suggestion).slice(0, 60) }))
    .filter((it) => ok.has(it.page) && it.problem).slice(0, MAX_ISSUES);
}

/** 审查并就地把问题记到页上；返回 issues */
async function reviewPagesAgainstDesign({ aiClient, designContent, pages, lessonMeta = {}, learners = '' } = {}) {
  if (!designContent || !arr(pages).length) return [];
  const unavailable = () => {
    for (const p of pages) p._designReview = [...new Set([
      '课件对照教学设计审查未完成，不能视为一致性通过；请复核后再确认。', ...arr(p._designReview)
    ])].slice(0, 6);
    return [];
  };
  if (!enabled() || !aiClient || typeof aiClient.chatJson !== 'function') return unavailable();
  try {
    const systemPrompt = fs.readFileSync(PROMPT_FILE, 'utf8').trim();
    const userPrompt = `## 本节教学设计（权威依据）\n${designDigest(designContent, lessonMeta, learners)}\n\n## 课件逐页内容\n${pagesDigest(pages)}`;
    const raw = await aiClient.chatJson({ systemPrompt, userPrompt, temperature: 0.1, maxTokens: 1500 });
    if (aiClient.lastMeta?.finishReason === 'length') throw new Error('审查输出被截断');
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const result = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (!result || !Array.isArray(result.issues)) throw new Error('审查未返回 issues 数组');
    const issues = parseIssues(text, arr(pages).map((p) => p.pageNumber));
    for (const it of issues) {
      const p = arr(pages).find((x) => Number(x.pageNumber) === it.page);
      if (p) p._designReview = arr(p._designReview).concat([`${it.problem}${it.suggestion ? `（建议：${it.suggestion}）` : ''}`]).slice(0, 6);
    }
    return issues;
  } catch (e) { console.warn('[ppt-design-review] 审查未完成（保留草稿并标记待复核）：' + ((e && e.message) || e)); return unavailable(); }
}

module.exports = { reviewPagesAgainstDesign, designDigest, pagesDigest, parseIssues, enabled, PROMPT_FILE };
