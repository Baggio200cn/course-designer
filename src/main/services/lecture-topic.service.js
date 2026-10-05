'use strict';
/**
 * lecture-topic.service.js — 课堂讲稿「专题讲义」生成端（2026-10-04 老师拍板；格式规则唯一实现在 shared/lecture-format）
 *
 * 老师：「讲稿不是针对课件每一页做解释，应该是围绕一节课核心内容的展开报告，只不过是口播形式；
 *        每个来源标注在文案最后作为备注，不要出现在讲稿过程中；是老师和学生课后可以流畅阅读的素材。」
 *   参考范本：极客时间专栏文稿；适用全部课程（含广纺织，老师明确同意，铁律 6 对讲稿格式的例外）。
 *
 * 输入权重：教学设计（重难点 / 目标 / 作业 = 骨架）> 素材（事实唯一来源）> 课程级事实 > 课件提纲（只核对覆盖，不按页写）。
 * 逐页讲稿形式已取消（老师 2026-10-04「现在就删」）：旧逐页生成链路、按页证据包、来源返工、并行分组、9 维审改与应急开关一并删除。
 */
const fs = require('fs');
const path = require('path');
const lf = require('../../shared/lecture-format');

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v == null ? '' : typeof v === 'string' ? v : (v.text || v.name || v.content || JSON.stringify(v)));

/** 字数口径：每学时 3000 字（2500–4000）；2 学时 ≈ 6000，与样板（正文约 6500 汉字）同档 */
function charBudget(hours) {
  const h = Math.max(1, Number(hours) || 1);
  return { target: h * 3000, min: h * 2500, max: h * 4000 };
}

function systemPromptOf({ title, hours, adultLearners }) {
  const b = charBudget(hours);
  const tpl = fs.readFileSync(path.join(__dirname, '../../../prompts/lecture-topic.md'), 'utf8');
  const address = adultLearners
    ? '读者是成年在职人员：称呼用"你""我们""各位"，不用"同学们""同学"。'
    : '读者是学生：称呼用"你""我们""同学们"都可以，但不要每段都喊"同学们"。';
  return tpl.replace(/\{\{TITLE\}\}/g, title).replace(/\{\{ADDRESS_RULE\}\}/g, address)
    .replace(/\{\{TARGET_CHARS\}\}/g, String(b.target)).replace(/\{\{MIN_CHARS\}\}/g, String(b.min))
    .replace(/\{\{MAX_CHARS\}\}/g, String(b.max)).replace(/\{\{HOURS\}\}/g, String(Number(hours) || 1));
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
      const content = [p.content, p.teacherActivity, p.keyContent].map(str).filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 260);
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

/** 课件提纲（只用来核对覆盖，不按页写） */
function pptDigestText(pages) {
  const list = arr(pages).filter((p) => p && !/封面|谢谢|感谢|封底/.test(String(p.pageType || '')));
  if (!list.length) return '';
  return ['## 【本节课件提纲】（只用来核对"该讲的点有没有漏"，**不要按页写、不要提页码**）',
    ...list.map((p) => `- ${str(p.title)}：${arr(p.keyContent).map(str).filter(Boolean).slice(0, 3).join('；').slice(0, 120)}`)].join('\n');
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
 * 定点改写一轮（老师 2026-10-04 拍板「禁编造 + 自动核查 + 定点改写」）：只改可疑句，其余一字不动；
 *   改坏（缩水超 30% / 板块变少）就不采用，保留原稿交给体检标出。
 * @returns {Promise<{ raw:string, repaired:boolean, before:number }>}
 */
async function repairSuspects({ aiClient, raw, suspects, designBackbone = '' }) {
  if (!aiClient || !arr(suspects).length) return { raw, repaired: false, before: 0 };
  const systemPrompt = [
    '你是讲稿修订助手。下面列出的问题都要改：带引号的是没有素材依据的句子（编造的亲历、虚构的客户案例、或素材里找不到的数字），不带引号的是整篇级问题。',
    '句子逐句处理：直接删掉；或改写成不带具体数字、不冒充亲历的表述；需要举例时改成明确的假设（"假设你要……"）。',
    '整篇级问题按说明改，只动相关段落。',
    '其余内容一字不动；保留全部〔来源：…〕标注与 Markdown 标题结构；不要新增素材和教学设计里没有的数字、案例、史实细节。',
    '只输出修订后的讲稿全文，不要任何解释。',
  ].join('\n');
  const userPrompt = ['## 要处理的问题', ...suspects.map((x, i) => (x.sentence ? `${i + 1}. 「${x.sentence}」——${x.reason}` : `${i + 1}. ${x.reason}`)),
    ...(designBackbone ? ['', designBackbone] : []), '', '## 讲稿全文', raw].join('\n');
  let out = '';
  try { out = String(await aiClient.chatJson({ systemPrompt, userPrompt, temperature: 0.2, maxTokens: 12000, asText: true }) || '').trim(); } catch (_) { return { raw, repaired: false, before: suspects.length }; }
  const secs = (t) => (String(t).match(/^##\s+/mg) || []).length;
  if (out.length < raw.length * 0.7 || secs(out) < secs(raw)) return { raw, repaired: false, before: suspects.length };
  return { raw: out, repaired: true, before: suspects.length };
}

/**
 * 合规 / 脱敏提醒全文只留第一处（2026-10-04 第三轮验收：第 1 节讲稿开场 / 2.1 / 2.3 / 3.1 / 小结各提一次，共 5 次）。
 *   之后的句子只删提醒那一小句（与课件 capReminderPoints 同一个 stripReminder），删完不成句的整句去掉；标题、代码块、文末出处不动。
 */
function capReminders(script) {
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

function finalize(raw, { adultLearners = false, anchorText = '', designText = '' } = {}) {
  // 2026-10-04 广纺织第 4 节：学情分析的话（形象思维 / 对理论没兴趣）整句删
  const script = lf.stripLearnerProfileTalk(capReminders(lf.toReaderVersion(String(raw || '').replace(/^```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/, ''))));
  const audit = lf.auditTopicLecture(script, { adultLearners, designText, anchorText });
  const nums = unsupportedNumbers(script, anchorText);
  audit.unsupportedNumbers = nums.map((x) => x.token);
  if (nums.length) audit.issues.push(`无据数字 ${nums.length} 处：${[...new Set(nums.map((x) => x.token))].slice(0, 6).join('、')}（素材 / 设计里找不到）`);
  return { script, audit };
}

/** 确认前的审核元数据：确定性体检就是这类讲稿的审核（没有硬伤 = 审过；有硬伤 = 老师知情后再确认） */
function qualityMetaOf(audit) {
  const hard = arr(audit && audit.issues);
  return {
    reviewKind: 'topic-audit',
    reviewSkipped: hard.length > 0,
    reviewSkipReason: hard.length ? `自动核查发现：${hard.join('；')}` : '',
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

module.exports = { charBudget, systemPromptOf, titleOf, designBackboneText, designTextOf, pptDigestText, nextLessonText, foreignTermsText, unsupportedNumbers, anchorTextOf, suspectsOf, repairSuspects, capReminders, finalize, qualityMetaOf };
