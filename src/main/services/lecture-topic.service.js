'use strict';
/**
 * 课堂讲稿：PPT 页序为结构，素材池“讲内容”为事实依据。
 * 2026-11-06 老师更新要求：先预审资料和框架，再生成通俗演讲稿，
 * 对话修订后由老师确认。替代 2026-10-04“不按页写”的旧结构约定。
 */
const fs = require('fs');
const path = require('path');
const lf = require('../../shared/lecture-format');

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v == null ? '' : typeof v === 'string' ? v : (v.text || v.name || v.content || JSON.stringify(v)));

/** 旧调用兼容接口；新生成与对话禁止据总学时推字数，改用显式 speechBudget。 */
function charBudget(hours) {
  const h = Math.max(1, Number(hours) || 1);
  return { target: h * 3000, min: h * 2500, max: h * 4000 };
}

function policyFragment() {
  return { meta:{id:'lecture-policy',type:'product_default',priority:65,source:'prompts/lecture-policy.md',lifetime:'single_call',scope:'lecture'},
    content:fs.readFileSync(path.join(__dirname, '../../../prompts/lecture-policy.md'), 'utf8') };
}
function speechBudgetText(budget) {
  const b=budget || {}, positive=v=>Number.isFinite(Number(v)) && Number(v)>0;
  if (b.status !== 'ready' || !positive(b.speakingMinutes) || !positive(b.rateCharsPerMinute) || !positive(b.targetChars))
    return '【讲述时间待补】尚无有效的讲授/口播时间预算。不得把全课时长或学时直接折算为口播字数；先写清楚必要内容，不凑字数。待补：'+arr(b.gaps).map(str).join('；');
  const lines=[`口播/讲授预算 ${b.speakingMinutes} 分钟，编稿语速假设 ${b.rateCharsPerMinute} 字/分钟，目标约 ${b.targetChars} 字。该预算不是实际试读时长，不要求凑字数。`];
  if (positive(b.minChars) && positive(b.maxChars)) lines.push(`参考范围 ${b.minChars}–${b.maxChars} 字；知识密集处减慢、保留停顿。`);
  if (positive(b.totalMinutes)) lines.push(`全课共 ${b.totalMinutes} 分钟，含非口播活动，不全部换算。`);
  arr(b.allocation).forEach(x=>lines.push(`- ${str(x.name)}：环节共 ${Number(x.minutes)||0} 分钟，其中讲授 ${x.speakingMinutes == null ? '待分配' : Number(x.speakingMinutes)} 分钟；其余为活动、演示或讨论。`));
  arr(b.assumptions).forEach(x=>lines.push(`假设：${str(x)}`));
  return lines.join('\n');
}
function systemPromptOf({ title, hours, adultLearners, speechBudget }) {
  const tpl = fs.readFileSync(path.join(__dirname, '../../../prompts/lecture-topic.md'), 'utf8');
  const address = adultLearners
    ? '读者是成年在职人员：称呼用"你""我们""各位"，不用"同学们""同学"。'
    : '读者是学生：称呼用"你""我们""同学们"都可以，但不要每段都喊"同学们"。';
  const content = tpl.replace(/\{\{TITLE\}\}/g, title).replace(/\{\{ADDRESS_RULE\}\}/g, address)
    .replace(/\{\{SPEECH_BUDGET\}\}/g, speechBudgetText(speechBudget));
  return require('../agent/prompt-assembler').assemble([policyFragment(),{ meta:{id:'lecture-topic',type:'product_default',priority:60,source:'prompts/lecture-topic.md',lifetime:'single_call',scope:'lecture'}, content }]);
}

/** 讲稿标题：保留「第 N 节 · 主题 · 课堂讲稿」（迁移 007 / 讲稿导入按它认节次与主题） */
function titleOf({ courseName, lessonNumber, topic }) {
  return `${courseName || '课程'} · 第 ${Number(lessonNumber) || 1} 节 · ${topic || '本节'} · 课堂讲稿`;
}

/** 教学设计 → 讲稿骨架（目标 / 重点 / 难点 / 环节要点 / 作业） */
function designBackboneText(design) {
  const d = design && typeof design === 'object' ? design : {};
  const o = d.teachingObjectives || {};
  const lines = ['## 【本节教学设计】（讲稿骨架：核心板块必须覆盖全部重点和难点）'];
  const dims = [['知识目标', o.knowledge], ['技能目标', o.skill], ['素养目标', o.emotion || o.quality]];
  dims.forEach(([k, v]) => { const xs = arr(v).map(str).filter(Boolean); if (xs.length) lines.push(`- ${k}：${xs.join('；')}`); });
  const kp = arr(d.keyPoints).map(str).filter(Boolean);
  const df = arr(d.difficulties).map(str).filter(Boolean);
  if (kp.length) lines.push('- 教学重点：', ...kp.map((x, i) => `  ${i + 1}. ${x}`));
  if (df.length) lines.push('- 教学难点：', ...df.map((x, i) => `  ${i + 1}. ${x}`));
  const phases = arr(d.inClass && d.inClass.phases);
  if (phases.length) {
    lines.push('- 课堂环节要点（只取内容，不写课堂指令和时长）：');
    phases.forEach((p) => {
      const content = [p.content, p.teacherActivity, p.teacherActions, p.studentActions, p.keyContent].map(str).filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 260);
      lines.push(`  · ${str(p.name || p.phase || '环节')}：${content}`);
    });
  }
  const hw = arr(d.postClass && d.postClass.homework).map(str).filter(Boolean);
  if (hw.length) lines.push(`- 课后作业（思考题可呼应，但不要照抄成课堂布置）：${hw.join('；')}`);
  // 2026-10-04 广纺织第 4 节：三步法被讲稿改名丢步——设计里带名字的方法单列出来，步骤名原样用
  const methods = lf.namedMethodsOf(designTextOf(d));
  if (methods.length) lines.push('- 设计里带名字的方法（讲稿里步骤名一字不改、不增删、不换顺序）：', ...methods.map((m) => `  · ${m.name}：${m.steps.join(' → ')}`));
  return lines.join('\n');
}

/** 设计全文（找带名字的方法用；与 anchorTextOf 里的设计同一份序列化） */
function designTextOf(design) { try { return JSON.stringify(design || ''); } catch (_) { return ''; } }

/** 课件提纲保留全部页序；事实另取讲内容素材。 */
function pptDigestText(pages) {
  const list = arr(pages).filter(Boolean);
  if (!list.length) return '';
  return ['## 【本节课件提纲】（按课件顺序展开；课件决定顺序，素材决定事实）',
    ...list.map((p,i) => `- P${p.pageNumber || i+1} ${str(p.title)}：${arr(p.keyContent).map(str).filter(Boolean).join('；')}`)].join('\n');
}

/**
 * 下一讲预告素材（2026-08-20 九节审计靶3「下节预告 9 节全缺 / 编造」沿用到专题讲义）：
 *   同库 design_doc 序列按节次取下一节主题；取不到 = 本节是已排课的最后一节 → 明示收官，不许编。
 */
function nextLessonText(artifacts, lessonNumber) {
  try {
    const next = arr(artifacts)
      .filter((a) => a && a.type === 'design_doc' && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === Number(lessonNumber) + 1)
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
    const topic = String((next && next.metadata && next.metadata.topic) || '').trim();
    return topic
      ? `## 【下一讲】\n下一讲主题：「${topic}」——「小结」末尾用一两句自然预告，不展开内容。`
      : '## 【下一讲】\n本节是当前已排课的最后一讲（或下一讲的教学设计还没生成）——「小结」按阶段收官写，不要编造下一讲主题。';
  } catch (_) { return ''; }
}

/** AI 原稿 → 读者版 + 体检回执 */
/**
 * 无据数字（2026-10-04 第 1 节实测：「12 分钟」「不超过 15 分钟」「3 天 / 200 多个场景 / 5 分钟 / 准确率 100%」都是编的）。
 *   quality.unanchoredRiskNumbers 只查 万 / 亿 / 元 / % / 周 / 年，查不到时长与次数——讲稿另起一份：
 *   正文里「数字 + 时长 / 倍数 / 次数 / 百分比 / 金额」在本节素材 + 教学设计 + 课程级事实 + 课件里找不到（去空白后比）→ 无据。
 *   写成「假设 / 设想 / 假如」的句子放行；代码块不查。
 */
const NUM_RE = /(\d+(?:\.\d+)?)\s*(分钟|小时|天|周|个月|年|倍|%|％|万|亿|元|多个场景|个场景|次)/g;
function unsupportedNumbers(text, anchorText) {
  const anchor = String(anchorText || '').replace(/\s+/g, '');
  if (!anchor) return [];
  const out = []; const seen = new Set();
  for (const s of lf.sentencesOf(lf.bodyOf(text).replace(/```[\s\S]*?```/g, ''))) {
    if (/假设|设想|假如/.test(s)) continue;
    for (const m of s.matchAll(NUM_RE)) {
      const unit = m[2] === '％' ? '%' : m[2];
      if (anchor.includes(m[1] + unit) || anchor.includes(m[1] + unit.replace(/^多个/, '个'))) continue;
      const token = m[1] + unit;
      if (seen.has(s + token)) continue;
      seen.add(s + token);
      out.push({ token, sentence: s });
    }
  }
  return out;
}

/** 核对依据：本节素材（按节限定）+ 教学设计 + 课程级事实 + 课件页 */
function anchorTextOf({ notebook = {}, designData = null, pptPages = [], lessonNumber = 0 } = {}) {
  let mats = arr(notebook && notebook.courseMaterials);
  try { mats = require('./textbook-retrieval.service').materialsForLesson(mats, lessonNumber); } catch (_) { /* 全量兜底 */ }
  const j = (v) => { try { return JSON.stringify(v || ''); } catch (_) { return ''; } };
  return [mats.map((m) => String((m && m.text) || '')).join('\n'), j(designData), j(notebook && notebook.courseFacts), j(pptPages), derivedFactsText(notebook, designData)].join('\n');
}

/**
 * 有据但不以「数字 + 单位」字样出现在依据里的事实（2026-10-05 建评测时用真实成品校准发现）：
 *   考核权重在设计 / 课程级事实里存的是数字（weight: 30），课件写「课堂参与占 30%」会被判成无据；
 *   每学时分钟数与本节总时长（2 学时 × 60 分钟 = 120 分钟）同理。把它们补成「30%」「60分钟」「120分钟」字样。
 */
function derivedFactsText(notebook, designData) {
  const out = [];
  const comps = [].concat(arr(designData && designData.assessment && designData.assessment.components), arr(notebook && notebook.courseFacts && notebook.courseFacts.assessment && notebook.courseFacts.assessment.components));
  comps.forEach((c) => { const w = Number(String(c && c.weight).replace('%', '')); if (w > 0) out.push(`${w}%`); });
  const mph = Number(notebook && notebook.minutesPerHour) || 0;
  const hours = Number(designData && designData.lessonMeta && designData.lessonMeta.totalHours) || 0;
  if (mph > 0) { out.push(`${mph}分钟`); if (hours > 0) out.push(`${hours * mph}分钟`); }
  return out.join(' ');
}

/**
 * 可疑处清单：亲历 / 虚构案例 + 无据数字（按句去重）；
 *   2026-10-04 广纺织第 4 节起再加两类整篇级问题（sentence 为空）：设计方法步骤名没照原样写、反复拿素材里没有的东西举例。
 */
function suspectsOf(raw, anchorText, { designText = '' } = {}) {
  const map = new Map();
  lf.fabricationSuspects(raw).forEach((s) => map.set(s, '编造的亲历或虚构案例'));
  unsupportedNumbers(raw, anchorText).forEach((x) => { if (!map.has(x.sentence)) map.set(x.sentence, `数字「${x.token}」在素材 / 设计里找不到`); });
  const out = [...map.entries()].map(([sentence, reason]) => ({ sentence, reason }));
  lf.missingMethodSteps(raw, lf.namedMethodsOf(designText)).forEach((m) => out.push({ sentence: '', reason: `教学设计的「${m.name}」是：${m.steps.join(' → ')}。讲稿讲这个方法的地方，步骤名改成和设计一字不差（现在缺「${m.missing.join('」「')}」），步数和顺序也照设计` }));
  const terms = lf.unanchoredExampleTerms(raw, anchorText);
  if (terms.length) out.push({ sentence: '', reason: `讲稿反复拿「${terms.slice(0, 3).map((x) => x.term).join('」「')}」举例，素材和教学设计里都没有（细节容易讲错）。把这些例子换成【本节教学设计】里出现过的例子，换不了就删掉那段展开；新例子只写设计里写到的内容，不补充形制、纹样、出处等细节` });
  return out;
}

/**
 * Legacy entry point retained for callers. Its former second model call had no
 * page evidence or shared lecture policy, so it could undo the first draft's
 * source/order guarantees. Keep the draft and expose review work instead.
 * Teacher-requested revisions use lessonChatPatch with the current evidence.
 */
async function repairSuspects({ raw, suspects }) {
  const pending = arr(suspects);
  return {
    raw, repaired: false, before: pending.length,
    reviewRequired: pending.length > 0,
    reason: pending.length ? '发现可疑内容，未自动二次改写；请核对来源后通过教师对话修订，当前草稿仍待审核。' : '',
    issues: pending.map(x => ({ sentence: str(x.sentence), reason: str(x.reason) })),
  };
}

/**
 * 合规 / 脱敏提醒全文只留第一处（2026-10-04 第三轮验收：第 1 节讲稿开场 / 2.1 / 2.3 / 3.1 / 小结各提一次，共 5 次）。
 *   之后的句子只删提醒那一小句（与课件 capReminderPoints 同一个 stripReminder），删完不成句的整句去掉；标题、代码块、文末出处不动。
 */
function capReminders(script) {
  if (lf.teacherNoteParts(script).some(part => part.teacherNote)) return lf.preserveTeacherNotes(script, capReminders);
  const { REMINDER_RE, stripReminder } = require('../../shared/ppt-design-alignment');
  // 只处理文末出处之前的正文；出处部分原样拼回（不重建，避免改动空行）
  const s0 = String(script || '');
  const hm = s0.match(/^#{2,3}\s*参考与出处\s*$/m);
  const body = hm ? s0.slice(0, hm.index) : s0;
  const tail = hm ? s0.slice(hm.index) : '';
  let seen = false; let inCode = false;
  const lines = body.split('\n').map((line) => {
    if (/^\s*```/.test(line)) { inCode = !inCode; return line; }
    if (inCode || /^\s*#/.test(line) || !REMINDER_RE.test(line)) return line;
    return line.split(/(?<=[。！？!?])/).map((s) => {
      if (!REMINDER_RE.test(s)) return s;
      if (!seen) { seen = true; return s; }
      const st = stripReminder(s).replace(/[，,；;、\s]+$/, '');
      // 讲稿是连贯文章：删完只剩不到 4 成、或只剩引导语（「……之前」「注意：」「如果……」）的半句 → 整句删，不留半截话
      const core = st.replace(/[。！？!?]$/, '');
      if (core.length < 6 || core.length < s.length * 0.4 || /(之前|之后|以前|时候|时|注意|如下)[：:]?$|[：:]$|如果[^，。]*$/.test(core)) return '';
      return /[。！？!?]$/.test(st) ? st : st + '。';
    }).join('');
  });
  return lines.join('\n') + tail;
}

/** Structural evidence only: matching headings does not establish semantic coverage. */
function auditPageOrder(script, pptPages = [], { legacyHeadingMode = false } = {}) {
  const normalize = s => str(s).normalize('NFKC').replace(/\s+/g, '').replace(/[：:，,。.!！?？、·—–\-「」『』“”"'（）()]/g, '');
  const expected = arr(pptPages).map(p => normalize(p && p.title)).filter(Boolean);
  if (!expected.length) return { status: 'not_checked', expected: 0, headings: 0, issues: [] };
  const body = lf.splitRefs(lf.stripTeacherNotes(script)).body.replace(/```[\s\S]*?```/g, '');
  const explicitLegacy = legacyHeadingMode || /^##[\t ]+第\s*\d+\s*页/m.test(body);
  const headings = [...body.matchAll(/^##[\t ]+(.+?)[\t ]*#*[\t ]*\r?$/gm)].map(m => normalize(explicitLegacy
    ? m[1].replace(/^第\s*\d+\s*页\s*[·・:：—-]?\s*/, '').replace(/[（(]约\s*\d+\s*分钟[）)]\s*$/, '') : m[1]));
  // Natural chapters are reading structure, not a slide-number index. Keep
  // exact-title candidates for review without claiming semantic coverage.
  const exactOrder = headings.length === expected.length && expected.every((title, index) => headings[index] === title);
  if (!explicitLegacy && !exactOrder) {
    const sections = lf.sectionBodies(script);
    return { status: 'needs_content_review', expected: expected.length, headings: headings.length, issues: [],
      coverageStatus: 'not_semantically_verified',
      sourcePages: arr(pptPages).map((page, index) => ({ pageNumber: Number(page?.pageNumber) || index + 1, title: str(page?.title),
        candidateSections: page?.title ? sections.filter(section => normalize(section.title + section.text).includes(normalize(page.title))).map(section => section.title) : [] })),
      limitation: '自然分章不要求一页一章；精确文字命中仅是回查候选，关键概念、案例和方法是否完整展开仍需整篇复核' };
  }
  const issues = [];
  const remaining = headings.slice();
  const missing = [];
  expected.forEach((title, i) => {
    const at = remaining.indexOf(title);
    if (at < 0) missing.push(i + 1); else remaining.splice(at, 1);
  });
  if (missing.length) issues.push(`讲稿缺少对应课件标题：${missing.map(n => `P${n}`).join('、')}；请逐页核查内容是否遗漏`);
  if (headings.length !== expected.length) issues.push(`讲稿主章节 ${headings.length} 个，课件 ${expected.length} 页；请检查合并、遗漏或额外重复章节`);
  if (!missing.length && expected.some((title, i) => headings[i] !== title)) issues.push('讲稿标题顺序与课件不一致，需按课件顺序修订');
  return { status: issues.length ? 'needs_revision' : 'matched', expected: expected.length, headings: headings.length, missingPages: missing, issues,
    limitation: '仅核对标题结构；事实、解释去重、完整展开及新手理解仍需全篇审阅' };
}

function finalize(raw, { adultLearners = false, anchorText = '', designText = '', pptPages = [] } = {}) {
  // 2026-10-04 广纺织第 4 节：学情分析的话（形象思维 / 对理论没兴趣）整句删
  const script = lf.stripLearnerProfileTalk(capReminders(lf.toReaderVersion(String(raw || '').replace(/^```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/, ''))));
  const audit = lf.auditTopicLecture(script, { adultLearners, designText, anchorText });
  audit.pageOrder = auditPageOrder(script, pptPages);
  audit.issues.push(...audit.pageOrder.issues);
  const nums = unsupportedNumbers(lf.stripTeacherNotes(script), anchorText);
  audit.unsupportedNumbers = nums.map((x) => x.token);
  if (nums.length) audit.issues.push(`无据数字 ${nums.length} 处：${[...new Set(nums.map((x) => x.token))].slice(0, 6).join('、')}（素材 / 设计里找不到）`);
  return { script, audit };
}

/** 确认前的审核元数据：程序体检不代表语义正确，零告警也需教师审阅 */
function qualityMetaOf(audit) {
  const hard = arr(audit && audit.issues);
  const sourceNotice = audit?.referenceAudit?.note || '';
  return {
    reviewKind: 'topic-audit',
    reviewSkipped: true,
    reviewSkipReason: (hard.length ? `自动核查发现：${hard.join('；')}` : audit?.pageOrder?.status === 'needs_content_review'
      ? '讲稿按问题自然分章；请核对课件知识、案例及方法是否完整展开，程序未认定语义覆盖通过'
      : '程序检查未发现问题，仍需教师核对事实、讲述顺序和通俗程度') + (sourceNotice ? '；' + sourceNotice : ''),
    topicAudit: audit || null,
  };
}

/** 别节专有名词禁写（与设计端同一判定 textbook-retrieval.foreignTermsOf）——讲稿 user prompt 用 */
function foreignTermsText(materials, lessonNumber) {
  try {
    const terms = require('./textbook-retrieval.service').foreignTermsOf(materials, lessonNumber, { limit: 15 });
    return terms.length ? `## 【别节专有名词，本节不要写】\n以下工具 / 项目名只出现在本课程其他节的素材里，本节素材没有：${terms.join('、')}——讲稿里不要提（开场回顾上一节、小结预告下一节除外）。` : '';
  } catch (_) { return ''; }
}

module.exports = { policyFragment, speechBudgetText, charBudget, systemPromptOf, titleOf, designBackboneText, designTextOf, pptDigestText, nextLessonText, foreignTermsText, unsupportedNumbers, anchorTextOf, suspectsOf, repairSuspects, capReminders, auditPageOrder, finalize, qualityMetaOf };
