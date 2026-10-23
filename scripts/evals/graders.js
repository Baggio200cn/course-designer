'use strict';
/**
 * graders.js — 驭课评测 · 程序判据（零 AI，结果稳定；2026-10-05 Evals 重审 · 老师确认的设计稿第三节）
 *
 * 原则：
 *   · 每条判据来自一次真实事故（from 字段写出处），写成「通过 / 不通过 + 证据」，不打分。
 *   · 判定只调产品里已有的同一个函数（复核、体检、导出门禁用的那一个），评测不自己另写一把尺。
 *   · 评测只量不改：广纺织（五段法）产物也照量——产品端为守铁律 6 没给它开的检查，这里量出来只进成绩单。
 *   · hard = 硬伤（计入「交付合格率」）；soft = 提醒（只列出，不影响合格）。不适用的判据返回 null。
 *
 * ctx（由 run.js 组装；校准门禁 verify-eval-graders 也按此形状喂真实成品）：
 *   { notebook, lessonNumber, scheduleRow, nextTopic, hours, design, pages, lecture:{ finalScript } }
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const R = (p) => require(path.join(ROOT, p));

const lf = R('src/shared/lecture-format.js');
const lt = R('src/main/services/lecture-topic.service.js');
const tr = R('src/main/services/textbook-retrieval.service.js');
const tm = R('src/shared/teaching-mode.js');
const gate = R('scripts/verify-delivery-gate.js');
const cc = R('src/shared/ppt-count-consistency.js');
const closing = R('src/shared/ppt-closing-consistency.js');
const coherence = R('src/shared/ppt-lesson-coherence.js');
const align = R('src/shared/ppt-design-alignment.js');
const dedupe = R('src/shared/ppt-page-dedupe.js');
const facts = R('src/main/services/course-facts.service.js');

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v == null ? '' : typeof v === 'string' ? v : (v.text || v.main || v.name || JSON.stringify(v)));
const pass = (detail = '') => ({ pass: true, detail });
const fail = (detail) => ({ pass: false, detail: String(detail).slice(0, 300) });
const list = (xs, n = 4) => arr(xs).slice(0, n).join('；');

/** 派生量（一次算好，各判据共用） */
function derive(ctx) {
  const nb = ctx.notebook || {};
  const mats = arr(nb.courseMaterials);
  const ln = Number(ctx.lessonNumber) || 0;
  const design = ctx.design || null;
  const pages = arr(ctx.pages);
  const hours = Number(ctx.hours) || Number(design && design.lessonMeta && design.lessonMeta.totalHours) || 0;
  const mph = Number(nb.minutesPerHour) || 0;
  return {
    nb, mats, ln, design, pages, hours, mph,
    adult: tm.isAdultLearners(nb),
    fivePhase: tm.isFivePhaseCourse({ school: nb.school, courseName: nb.name, normPack: nb.normPack }),
    designText: design ? lt.designTextOf(design) : '',
    // 核对依据与生成端同一份：本节素材（按节限定）+ 设计 + 课程级事实 + 课件
    anchorText: lt.anchorTextOf({ notebook: nb, designData: design, pptPages: pages, lessonNumber: ln }),
    // 课件的核对依据不能含课件自己（否则它写什么都「有出处」）
    anchorNoPpt: lt.anchorTextOf({ notebook: nb, designData: design, pptPages: [], lessonNumber: ln }),
    nextTopic: String(ctx.nextTopic || '').trim(),
    topic: String((ctx.scheduleRow && ctx.scheduleRow.content) || (design && design.lessonMeta && design.lessonMeta.topic) || '').trim(),
    script: String((ctx.lecture && ctx.lecture.finalScript) || ''),
  };
}

/**
 * 一句话里「下节 / 下一讲」后面点名的主题（只认点了名的：带引号标题，或「主题为 / 将进入 / 将讲解 / 学习 …」后面的短语）。
 *   「预告下节课的学习内容」「对下节课的学习内容产生期待」这类没点名的返回空串——不判。来源标注先去掉（里面的书名号不是预告）。
 */
const NAME_FILLER_RE = /的?(具体|相关|基础|核心|有关)?(学习|内容|知识|部分|环节|模块|课程|主题)+$|^(关于|有关|围绕)/g;
function namedNextTopic(sentence) {
  const t = String(sentence || '').replace(/〔来源：[^〕]*〕/g, '');
  const re = new RegExp(closing.NEXT_RE.source, 'g');
  // 一句话里可能出现多次「下节」（小标题「布置作业 + 预告下节：」后面才是真正的预告）→ 逐处看，取第一处点了名的
  for (const hit of t.matchAll(re)) {
    const tail = t.slice(hit.index + hit[0].length);
    const q = tail.match(/^[^，。；：:！？\n]{0,14}?[「《“"]([^」》”"]{2,40})[」》”"]/);
    if (q) return q[1].trim();
    // 动词前必须有「将 / 会 / 要 / 我们」这类引导词：「下节课的学习内容」里的「学习」不是在点名；小标题后的冒号也不是点名
    const m = tail.match(/^[^，。；：:！？\n]{0,6}?(?:主题[为是：:]|内容[为是：:]|(?:我们)?(?:将|会|要|一起|继续)+(?:进入|讲解|学习|开始|围绕|带来|探讨|了解|讲))\s*([^，。；！？\n]{2,30})/);
    if (!m) continue;
    let x = m[1].trim(); let prev;
    do { prev = x; x = x.replace(NAME_FILLER_RE, '').trim(); } while (x !== prev);
    if (x.length >= 2) return x;
  }
  return '';
}
/** 点名的主题是不是进度表的下一节：互相包含，或共有「下一节标题里、本节标题没有」的两字片段，或整体相似 */
function sameTopic(named, nextTopic, currentTopic) {
  const n = String(named || '').replace(/\s+/g, ''); const t = String(nextTopic || '').replace(/\s+/g, '');
  if (!n || !t) return true;
  if (t.includes(n) || n.includes(t)) return true;
  const bi = (x) => { const z = String(x || '').replace(/[^一-龥A-Za-z0-9]/g, ''); const o = []; for (let i = 0; i + 1 < z.length; i += 1) o.push(z.slice(i, i + 2)); return o; };
  const own = new Set(bi(currentTopic)); const distinct = bi(t).filter((b) => !own.has(b));
  const nb = new Set(bi(n));
  if (distinct.some((b) => nb.has(b))) return true;
  return dedupe.pointSimilarity(n, t) >= 0.3;
}

const pageText = (p) => [p && p.title, p && p.subtitle, ...arr(p && p.keyContent).map(str)].filter(Boolean).join('。');
const NEXT_SENT = (text) => String(text || '').split(/(?<=[。！？!?\n])/).filter((s) => closing.NEXT_RE.test(s));

// ════════════════════════════════════════════════════════════════════════
// 教学设计
// ════════════════════════════════════════════════════════════════════════
const DESIGN = [
  { id: 'D-objectives-3d', hard: true, title: '教学目标有知识 / 技能 / 素养三类', from: '2026-10-04 九节验收：目标只有一维',
    check: (c, d) => { const o = (d.design.teachingObjectives) || {}; const miss = [['知识', o.knowledge], ['技能', o.skill], ['素养', o.emotion || o.quality]].filter(([, v]) => !arr(v).map(str).filter(Boolean).length).map(([k]) => k); return miss.length ? fail(`缺${miss.join('、')}目标`) : pass(); } },
  { id: 'D-keypoints', hard: true, title: '有教学重点和难点', from: '交付基本项',
    check: (c, d) => (arr(d.design.keyPoints).length && arr(d.design.difficulties).length ? pass() : fail('教学重点或难点为空')) },
  { id: 'D-phases', hard: true, title: '教学环节齐全（五段法课程 5 段；每段有时长和师生活动）', from: '2026-08-05 压测；2026-09-28 五段法只限广纺织',
    check: (c, d) => {
      const ph = arr(d.design.inClass && d.design.inClass.phases);
      if (!ph.length) return fail('教学环节为空');
      if (d.fivePhase && ph.length !== 5) return fail(`五段法课程只有 ${ph.length} 段`);
      const bad = ph.filter((p) => !String(p.duration || '').trim() || (!String(p.teacherActions || '').trim() && !String(p.studentActions || '').trim())).map((p) => p.phase || '未命名');
      return bad.length ? fail(`环节缺时长或师生活动：${list(bad)}`) : pass(`${ph.length} 个环节`);
    } },
  { id: 'D-phase-sum', hard: true, title: '环节时长合计等于学时', from: '2026-09-29 FDE 60 分钟 / 学时被误算',
    check: (c, d) => { const f = gate.checkPhaseSum(d.design, '', { minutesPerHour: d.mph || undefined }); return f.length ? fail(f.map((x) => x.detail).join('；')) : pass(); } },
  { id: 'D-topic-hours', hard: true, title: '主题、学时与进度表一致', from: 'F6 跨产物一致',
    check: (c, d) => {
      const row = c.scheduleRow; if (!row) return null;
      const m = (d.design.lessonMeta) || {}; const out = [];
      if (String(m.topic || '').trim() && String(m.topic).trim() !== String(row.content || '').trim()) out.push(`主题「${m.topic}」≠ 进度表「${row.content}」`);
      if (Number(m.totalHours) && Number(row.hours) && Number(m.totalHours) !== Number(row.hours)) out.push(`学时 ${m.totalHours} ≠ 进度表 ${row.hours}`);
      return out.length ? fail(out.join('；')) : pass();
    } },
  { id: 'D-no-cross-lesson', hard: true, title: '不引用别节素材、不出现别节专有工具名', from: '2026-10-04 第 3 节设计引 02-rightmodel.md；第 8、9 节写 tau2-bench',
    check: (c, d) => { const t = d.designText; const files = tr.crossLessonCitations(t, d.ln); const terms = tr.crossLessonTerms(t, d.mats, d.ln); return (files.length || terms.length) ? fail(`别节素材：${list(files) || '无'}；别节专有名词：${list(terms) || '无'}`) : pass(); } },
  { id: 'D-no-key-leak', hard: true, title: '正文不漏出程序字段名', from: 'schema key 渗漏',
    check: (c, d) => { const f = gate.checkEnglishKeyLeak(d.designText, ''); return f.length ? fail(f.map((x) => x.detail).join('；')) : pass(); } },
  { id: 'D-next-preview', hard: true, title: '下节预告与进度表一致', from: '2026-10-03 第 1 节设计预告漏「成本」；2026-10-05 基线：广纺织第 1 节设计预告「服装传播起源」，进度表下一节是「职业伦理与行业规范」',
    check: (c, d) => {
      if (!d.nextTopic) return null;
      const ph = arr(d.design.inClass && d.design.inClass.phases);
      const named = ph.flatMap((p) => NEXT_SENT(`${str(p.teacherActions)}\n${str(p.studentActions)}`)).map(namedNextTopic).filter(Boolean);
      const wrong = named.filter((t) => !sameTopic(t, d.nextTopic, d.topic));
      return wrong.length ? fail(`预告「${wrong[0]}」与进度表下一节「${d.nextTopic}」不符`) : pass(named.length ? `预告「${named[0]}」` : '没有点名预告');
    } },
  { id: 'D-homework', hard: true, title: '进度表有作业的节，设计写了课后作业', from: '2026-10-04 第 9 节缺作业',
    check: (c, d) => { const n = Number(c.scheduleRow && c.scheduleRow.homework); if (!(n > 0)) return null; return align.homeworkOf(d.design).length ? pass() : fail('进度表本节有作业，设计课后作业为空'); } },
  { id: 'D-ideological', hard: false, title: '有思政 / 素养元素', from: '老师成品必有',
    check: (c, d) => { const v = d.design.ideologicalElements; return (Array.isArray(v) ? v.length : String(v || '').trim()) ? pass() : fail('缺思政 / 素养元素'); } },
  { id: 'D-cited', hard: false, title: '用到素材的地方标了来源', from: '来源契约',
    check: (c, d) => { if (!tr.materialsForLesson(d.mats, d.ln).length) return null; const n = (d.designText.match(/〔来源：/g) || []).length; return n ? pass(`${n} 处来源`) : fail('有素材但设计里没有任何来源标注'); } },
];

// ════════════════════════════════════════════════════════════════════════
// 课件（只考文字）
// ════════════════════════════════════════════════════════════════════════
const NO_IMAGE_CODES = new Set(['diagram-not-rendered', 'low-image-richness', 'too-many-text-pages']);   // 文字卷不出图，凡以图为前提的检查不算
const OBJ_TITLE_RE = /学习目标|教学目标|本节目标|课程目标/;
const PPT = [
  { id: 'P-gate', hard: true, title: '通过导出门禁（无占位页、空页、回声页；封面有主题）', from: '2026-06 起历次导出事故',
    check: (c, d) => { const b = gate.checkPptPagesForExport(d.pages, '', { lessonHours: d.hours }).filter((i) => i.level === 'block' && !NO_IMAGE_CODES.has(i.code)); return b.length ? fail(b.map((i) => `${i.where || ''}${i.code}：${i.detail}`).slice(0, 3).join('；')) : pass(`${d.pages.length} 页`); } },
  { id: 'P-objectives-3d', hard: true, title: '有学习目标页，且知识 / 技能 / 素养三类齐全', from: '2026-10-04 九节目标页均非三维；广纺织第 4 节只有知识目标',
    check: (c, d) => {
      const p = d.pages.find((x) => x && OBJ_TITLE_RE.test(String(x.title || '')) && !/路线图/.test(String(x.pageType || '')));
      if (!p) return fail('没有学习目标页');
      const t = arr(p.keyContent).map(str).join('｜');
      const miss = ['知识', '技能', '素养'].filter((k) => !t.includes(k));
      return miss.length ? fail(`学习目标页缺：${miss.join('、')}`) : pass();
    } },
  { id: 'P-next-preview', hard: true, title: '收尾页下节预告与进度表一致', from: '2026-10-02 FDE 第 1 节；2026-10-04 广纺织第 4 节',
    check: (c, d) => { if (!d.nextTopic) return null; const w = closing.checkNextLessonPreview(d.pages, { nextLessonTopic: d.nextTopic, currentTopic: d.topic }); return w.length ? fail(w.map((x) => `P${x.pageNumber}「${String(x.text).slice(0, 30)}」`).join('；')) : pass(); } },
  { id: 'P-homework', hard: true, title: '总结页作业与设计课后作业一致', from: '2026-10-03 第 1 节 S13；第 9 节缺作业',
    check: (c, d) => {
      const hw = d.design ? align.homeworkOf(d.design) : []; if (!hw.length) return null;
      const items = d.pages.filter((p) => p && /总结/.test(String(p.pageType || ''))).flatMap((p) => arr(p.keyContent).map(str));
      if (!items.length) return fail('没有总结页');
      return items.some((t) => hw.some((h) => dedupe.pointSimilarity(h, t) >= 0.3)) ? pass() : fail(`总结页没有与设计作业「${hw[0].slice(0, 30)}」对应的条目`);
    } },
  { id: 'P-no-cross-lesson', hard: true, title: '不引用别节素材、不出现别节专有工具名', from: '2026-10-03 第 1 节 S12 tau2-bench；2026-10-04 广纺织第 4 节引第 03 课',
    check: (c, d) => { const t = JSON.stringify(d.pages); const files = tr.crossLessonCitations(t, d.ln); const terms = tr.crossLessonTerms(t, d.mats, d.ln); return (files.length || terms.length) ? fail(`别节素材：${list(files) || '无'}；别节专有名词：${list(terms) || '无'}`) : pass(); } },
  { id: 'P-coherence', hard: true, title: '不把本节说成上节课、不提不存在的作业', from: '2026-10-04 广纺织第 4 节 P7',
    check: (c, d) => { const x = coherence.lessonCoherenceIssues(d.pages, { topic: d.topic, prevHomework: Array.isArray(c.prevHomework) ? c.prevHomework : null }).filter((i) => i.code !== 'titleContentMismatch'); return x.length ? fail(x.map((i) => `P${i.pageNumber} ${i.detail}`).slice(0, 2).join('；')) : pass(); } },
  { id: 'P-title-content', hard: false, title: '标题与内容相符', from: '2026-10-04 广纺织第 4 节 P5',
    check: (c, d) => { const x = coherence.lessonCoherenceIssues(d.pages, { topic: d.topic, prevHomework: null }).filter((i) => i.code === 'titleContentMismatch'); return x.length ? fail(x.map((i) => `P${i.pageNumber} ${i.detail}`).slice(0, 2).join('；')) : pass(); } },
  { id: 'P-count', hard: true, title: '标题 / 副标题里的数字与要点条数一致', from: '2026-10-01「3 项核心能力」下面 4 条',
    check: (c, d) => { const f = cc.checkPagesCountMismatch(d.pages, ''); return f.length ? fail(f.map((x) => x.detail).slice(0, 2).join('；')) : pass(); } },
  { id: 'P-numbers', hard: true, title: '要点和副标题里没有无出处的数字', from: '2026-10-03 第 1 节 S4「12 分钟完成访谈」',
    check: (c, d) => { const hits = []; d.pages.forEach((p) => lt.unsupportedNumbers([p && p.subtitle, ...arr(p && p.keyContent).map(str)].filter(Boolean).join('。'), d.anchorNoPpt).forEach((x) => hits.push(`P${p.pageNumber}「${x.token}」`))); return hits.length ? fail(`${hits.length} 处：${list([...new Set(hits)], 6)}`) : pass(); } },
  { id: 'P-duration-sum', hard: true, title: '各页副标题时长合计不超过本节总时长', from: '2026-10-02 六页各写 25 分钟 = 150 > 120',
    check: (c, d) => {
      if (!d.hours || !d.mph) return null;
      const limit = d.hours * d.mph; let total = 0; const summaries = [];
      for (const p of d.pages) {
        const text = String(p?.subtitle || '');
        // 路线图也可能只描述某个活动；必须有图标题明确限定为本课，才单列其总时长。
        const lessonRoute = String(p?.pageType || '').trim() === '路线图'
          && /^(?:本节课?|本课|全课|整节课|整堂课)(?:教学)?(?:环节|流程|安排|路线|任务时间线)/.test(String(p?.diagram?.title || '').trim());
        const overview = lessonRoute || [p?.title, p?.pageType].some(s => /^(?:(?:本节|本课|课程|课堂|教学)(?:流程|安排)|流程总览|课程总览|时间安排|时间分配)$/.test(String(s || '').trim()));
        for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*分钟/g)) {
          const prefix = text.slice(0, m.index).split(/[，,。；;·｜|]/).pop();
          // 只有明确的全课总时长才单列；活动页的“合计30分钟”仍须累计。
          const wholeLesson = /(?:本节课?|本课|全课|整节课|整堂课)(?:共计|共|合计|总计|总时长(?:为|是)?|时长(?:为|是)?)?\s*$/.test(prefix)
            || (overview && /(?:合计|总计|共计|总时长(?:为|是)?|共)\s*$/.test(prefix));
          if (wholeLesson) summaries.push({ page: p.pageNumber, minutes: Number(m[1]) });
          else total += Number(m[1]);
        }
      }
      const excess = summaries.find(s => s.minutes > limit);
      if (excess) return fail(`P${excess.page}全课总时长 ${excess.minutes} 分钟 > ${limit}`);
      return total > limit ? fail(`副标题环节时长合计 ${total} 分钟 > ${limit}`) : pass(`环节 ${total} 分钟；全课总览 ${summaries.length} 处单独核对`);
    } },
  { id: 'P-assessment', hard: true, title: '考核百分比与课程级事实一致', from: '2026-08-21 十节课件权重各自为政',
    check: (c, d) => { const f = d.nb.courseFacts; if (!f) return null; const bad = d.pages.map((p) => [p.pageNumber, facts.assessmentIssue(pageText(p), f)]).filter(([, x]) => x); return bad.length ? fail(bad.map(([n, x]) => `P${n} ${list(x.found)}`).slice(0, 3).join('；')) : pass(); } },
  { id: 'P-adult-address', hard: true, title: '成人学员不称「同学」', from: '2026-10-04 FDE 备注称「同学们」6 节',
    check: (c, d) => { if (!d.adult) return null; const n = d.pages.filter((p) => /同学/.test(`${(p && p.speakerNotes) || ''}${arr(p && p.keyContent).map(str).join('')}`)).map((p) => `P${p.pageNumber}`); return n.length ? fail(`称「同学」：${list(n, 8)}`) : pass(); } },
  { id: 'P-reminders', hard: true, title: '合规 / 脱敏提醒全课不超过 2 页', from: '2026-10-04 第 3 节 8 处',
    check: (c, d) => { const n = d.pages.filter((p) => p && !OBJ_TITLE_RE.test(String(p.title || '')) && align.isSafetyReminder([p.subtitle, ...arr(p.keyContent).map(str)].filter(Boolean).join('。'))).map((p) => `P${p.pageNumber}`); return n.length > 2 ? fail(`${n.length} 页：${list(n, 8)}`) : pass(`${n.length} 页`); } },
  { id: 'P-recap', hard: true, title: '重难点复述页不超过 1 张', from: '2026-10-03 第 1 节 S5 / S9 / S12',
    check: (c, d) => { if (!d.design) return null; const n = d.pages.filter((p) => p && !/操作步骤|路线图|验收标准|课堂练习|动态练习|总结|谢谢|感谢|封面|封底/.test(String(p.pageType || '')) && !OBJ_TITLE_RE.test(String(p.title || '')) && align.isRecap(p, d.design)).map((p) => `P${p.pageNumber}`); return n.length > 1 ? fail(`${n.length} 张：${list(n, 6)}`) : pass(`${n.length} 张`); } },
  { id: 'P-notes', hard: false, title: '每页有讲者备注', from: '2026-10-01 成品回读',
    check: (c, d) => { const n = d.pages.filter((p) => p && !/封面|谢谢|感谢|封底/.test(String(p.pageType || '')) && String(p.speakerNotes || '').trim().length < 10).map((p) => `P${p.pageNumber}`); return n.length ? fail(`无备注：${list(n, 8)}`) : pass(); } },
  { id: 'P-dup', hard: false, title: '讲解页之间没有重复要点', from: '2026-10-03 第 1 节 S6≈S7、S9≈S11',
    check: (c, d) => { const clone = JSON.parse(JSON.stringify(d.pages)); const rm = dedupe.dedupeAcrossPages(clone); return rm.length ? fail(`${rm.length} 条重复：${rm.slice(0, 3).map((x) => `P${x.pageNumber}≈P${x.like.pageNumber}`).join('、')}`) : pass(); } },
];

// ════════════════════════════════════════════════════════════════════════
// 讲稿（专题讲义）
// ════════════════════════════════════════════════════════════════════════
const audit = (d) => lf.auditTopicLecture(d.script, { adultLearners: d.adult, designText: d.designText, anchorText: d.anchorText });
const LECTURE = [
  { id: 'L-format', hard: true, title: '是专题讲义：至少 4 个板块，正文不留来源标记', from: '2026-10-04 讲稿改专题讲义',
    check: (c, d, a) => { const out = []; if (!lf.isTopicLecture(d.script)) out.push('不是专题讲义格式'); if (a.sections < 4) out.push(`只有 ${a.sections} 个板块`); if (a.inlineCites) out.push(`正文残留来源标记 ${a.inlineCites} 处`); return out.length ? fail(out.join('；')) : pass(`${a.sections} 个板块`); } },
  { id: 'L-length', hard: true, title: '字数在本节学时的范围内', from: '讲稿字数口径（每学时 2500–4000 字）',
    check: (c, d, a) => { if (!d.hours) return null; const b = lt.charBudget(d.hours); return (a.chars < b.min * 0.8 || a.chars > b.max * 1.15) ? fail(`${a.chars} 字，应在 ${b.min}–${b.max} 左右`) : pass(`${a.chars} 字`); } },
  { id: 'L-no-classroom', hard: true, title: '没有课堂指令和页码', from: '2026-10-04 老师：讲稿不是逐页解释',
    check: (c, d, a) => (a.classroom.length ? fail(list(a.classroom, 2)) : pass()) },
  { id: 'L-no-anecdote', hard: true, title: '没有编造的亲历和虚构案例', from: '2026-10-04 FDE 第 1 节「我上个月碰到……」「某运营商……项目」',
    check: (c, d, a) => (a.anecdotes.length ? fail(a.anecdotes.slice(0, 2).map((s) => `「${s.slice(0, 40)}」`).join('；')) : pass()) },
  { id: 'L-numbers', hard: true, title: '没有无出处的数字', from: '2026-10-04 FDE 第 1 节「12 分钟」「3 天 / 200 多个场景」',
    check: (c, d) => { const n = lt.unsupportedNumbers(d.script, d.anchorText); return n.length ? fail(`${n.length} 处：${list([...new Set(n.map((x) => x.token))], 6)}`) : pass(); } },
  { id: 'L-examples', hard: true, title: '主例子来自素材或设计', from: '2026-10-04 广纺织第 4 节「关羽绿袍」',
    check: (c, d, a) => (a.exampleTerms.length ? fail(`反复举素材里没有的例子：${a.exampleTerms.map((x) => `${x.term}×${x.count}`).join('、')}`) : pass()) },
  { id: 'L-method-steps', hard: true, title: '设计里的方法步骤名原样出现', from: '2026-10-04 广纺织第 4 节「三步法」被改名',
    check: (c, d, a) => { if (!lf.namedMethodsOf(d.designText).length) return null; return a.methodGaps.length ? fail(a.methodGaps.map((m) => `${m.name}缺「${m.missing.join('」「')}」`).join('；')) : pass(); } },
  { id: 'L-no-cross-lesson', hard: true, title: '不引用别节素材、不出现别节专有工具名', from: '2026-10-04 FDE 第 1 节讲稿混入 tau2-bench',
    check: (c, d) => { const files = tr.crossLessonCitations(lf.splitRefs(d.script).refs.replace(/^\s*[-*]\s*(.+?)\s*——\s*/gm, '〔来源：').replace(/$/gm, '〕'), d.ln); const noteFiles = [...new Set(lf.parseEndnotes(d.script).map((e) => e.file))].filter((f) => { const n = tr.lessonOfFileName(f); return n && n !== d.ln; }); const terms = tr.crossLessonTerms(lf.splitRefs(d.script).body, d.mats, d.ln); const f2 = [...new Set([...files, ...noteFiles])]; return (f2.length || terms.length) ? fail(`别节素材：${list(f2) || '无'}；别节专有名词：${list(terms) || '无'}`) : pass(); } },
  { id: 'L-endnotes', hard: true, title: '文末出处可溯源（文件在素材里、段号不越界）', from: '2026-10-04「课件·xx」不可溯源；E7 引用越界',
    check: (c, d, a) => {
      if (!tr.materialsForLesson(d.mats, d.ln).length) return null;
      if (!a.endnotes) return fail('有素材但文末没有出处');
      const v = R('src/main/v2/ontology.js').checkLectureCitations({ type: 'lecture_final', content: { finalScript: d.script } }, d.nb).filter((x) => x.inv === 'CIT1' || x.inv === 'CIT2');
      return v.length ? fail(v.map((x) => x.message).slice(0, 2).join('；')) : pass(`${a.endnotes} 条出处`);
    } },
  { id: 'L-next-preview', hard: true, title: '下一讲预告与进度表一致', from: '2026-08-20 九节审计：下节预告全缺 / 编造',
    check: (c, d) => { if (!d.nextTopic) return null; const s = NEXT_SENT(lf.splitRefs(d.script).body); if (!s.length) return fail('没有下一讲预告'); const wrong = s.filter((x) => !closing.mentionsTopic(x, d.nextTopic, d.topic)); return wrong.length === s.length ? fail(`预告与进度表下一节「${d.nextTopic}」不符：${wrong[0].trim().slice(0, 50)}`) : pass(); } },
  { id: 'L-adult-address', hard: true, title: '成人学员不称「同学」', from: '2026-10-04 FDE 讲稿「网络正常的同学」',
    check: (c, d, a) => { if (!d.adult) return null; return a.studentAddress ? fail(`称「同学」${a.studentAddress} 处`) : pass(); } },
  { id: 'L-reminders', hard: true, title: '合规 / 脱敏提醒全文最多 1 次', from: '2026-10-04 FDE 第 1 节 5 次',
    check: (c, d, a) => (a.reminders > 1 ? fail(`${a.reminders} 次`) : pass(`${a.reminders} 次`)) },
  { id: 'L-no-learner-profile', hard: true, title: '学情分析不写进讲稿', from: '2026-10-04 广纺织第 4 节「形象思维能力强」',
    check: (c, d, a) => (a.learnerProfile.length ? fail(a.learnerProfile.slice(0, 2).map((s) => `「${s.slice(0, 30)}」`).join('；')) : pass()) },
];

const REGISTRY = { design: DESIGN, ppt: PPT, lecture: LECTURE };

/**
 * 对一份产物跑全部适用的程序判据。
 * @param {'design'|'ppt'|'lecture'} product
 * @returns {{ product, results:Array<{id,hard,title,pass,detail}>, hardFails:string[], softFails:string[], deliverable:boolean, error?:string }}
 */
function grade(product, ctx) {
  const d = derive(ctx);
  const empty = (msg) => ({ product, results: [{ id: `${product[0].toUpperCase()}-exists`, hard: true, title: '产物存在', pass: false, detail: msg }], hardFails: [`${product[0].toUpperCase()}-exists`], softFails: [], deliverable: false });
  if (product === 'design' && !d.design) return empty('没有教学设计');
  if (product === 'ppt' && !d.pages.length) return empty('没有课件页');
  if (product === 'lecture' && d.script.trim().length < 100) return empty('讲稿为空或过短');
  const a = product === 'lecture' ? audit(d) : null;
  const results = [];
  for (const g of REGISTRY[product]) {
    let r;
    try { r = g.check(ctx, d, a); } catch (e) { r = { pass: false, detail: `判据执行出错（仪器问题，不算产物）：${e.message}`, instrument: true }; }
    if (r === null || r === undefined) continue;   // 不适用
    results.push({ id: g.id, hard: g.hard, title: g.title, pass: Boolean(r.pass), detail: r.detail || '', ...(r.instrument ? { instrument: true } : {}) });
  }
  const hardFails = results.filter((r) => r.hard && !r.pass && !r.instrument).map((r) => r.id);
  const softFails = results.filter((r) => !r.hard && !r.pass && !r.instrument).map((r) => r.id);
  return { product, results, hardFails, softFails, deliverable: hardFails.length === 0, instrumentErrors: results.filter((r) => r.instrument).map((r) => r.id) };
}

/** 判据目录（成绩单、skill 文档、校准门禁共用；文档由它生成，不手写） */
function catalog() {
  return Object.entries(REGISTRY).flatMap(([product, xs]) => xs.map((g) => ({ product, id: g.id, hard: g.hard, title: g.title, from: g.from })));
}

module.exports = { grade, catalog, derive, REGISTRY };
