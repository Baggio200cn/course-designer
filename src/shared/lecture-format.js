'use strict';
/**
 * lecture-format.js — 课堂讲稿「专题讲义」格式的唯一实现（零依赖，主进程 / 渲染端 / 脚本共用）
 *
 * 2026-10-04 老师拍板：讲稿不再是「对着 PPT 逐页讲 + 课堂动作附栏 + 正文〔来源〕」，而是
 *   围绕一节核心内容展开的口播式专题报告（参考极客时间专栏文稿），老师能照着讲、学生课后能当文章读；
 *   来源统一放文末「参考与出处」，按板块归集。2026-11-18：教师执行提示使用受控内联小字，
 *   跳过提示后的正文仍须整篇通读；阅读章节不再强制一页课件一章。
 *
 * 生成端让 AI 在正文里就地标〔来源：文件·第N段〕（就地标最准），落库前 toReaderVersion 把标注移走、按「## 板块」归集到文末；
 * 下游（字数 / 开场句 / 引用核验 / 课件导出 / 确认校验）一律用这里的函数认格式，不各写一套正则。
 */

const REF_TITLE = '参考与出处';
const REF_HEAD_RE = /^#{2,3}\s*参考与出处\s*$/m;
const INLINE_CITE_RE = /\s*〔来源：([^〕]+)〕/g;
const PAGE_MARK_RE = /(^|\n)\s*#{1,3}\s*第\s*\d+\s*页|【SLIDE-\d+】/;
// 2026-10-04 第 1 节实测：AI 把给系统的话写进了正文「（注：所有引用标注已按要求插入，系统将自动归集至文末参考与出处板块）」——整行删
const META_NOTE_RE = /^\s*[（(]?\s*注\s*[:：][^\n]*(引用|出处|来源|标注)|系统(将|会)自动(归集|移|整理|汇总)|(引用|出处|来源)标注已按要求/;
const NL = '\n';
const { teacherNoteParts, stripTeacherNotes, preserveTeacherNotes, auditTeacherNotes } = require('./lecture-notes');

/** 文本是不是专题讲义格式（文末有「参考与出处」，或没有逐页 / 教师讲述标记且有 ## 小标题） */
function isTopicLecture(text) {
  const t = stripTeacherNotes(text);
  if (!t.trim()) return false;
  if (REF_HEAD_RE.test(t)) return true;
  return !/教师讲述/.test(t) && !PAGE_MARK_RE.test(t) && /^##\s+\S/m.test(t);
}

/** 拆成正文与文末出处两段 */
function splitRefs(text) {
  const t = String(text || '');
  const m = t.match(REF_HEAD_RE);
  if (!m) return { body: t, refs: '' };
  const body = t.slice(0, m.index).replace(/\n\s*-{3,}\s*$/, '').replace(/\s+$/, '');
  return { body, refs: t.slice(m.index + m[0].length) };
}

/** 「1、2、5-7」→ [1,2,5,6,7] */
function expandParas(s) {
  const out = [];
  for (const part of String(s || '').split(/[、,，\s]+/)) {
    const r = part.match(/^(\d+)\s*[-–~～]\s*(\d+)$/);
    if (r) { const a = Number(r[1]); const b = Number(r[2]); if (b >= a && b - a < 200) for (let i = a; i <= b; i += 1) out.push(i); continue; }
    if (/^\d+$/.test(part)) out.push(Number(part));
  }
  return out;
}
/** [1,2,3,5] → 「1–3、5」 */
function compressParas(nums) {
  const s = [...new Set(nums)].sort((a, b) => a - b);
  const out = []; let i = 0;
  while (i < s.length) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j += 1;
    out.push(j - i >= 2 ? `${s[i]}–${s[j]}` : s.slice(i, j + 1).join('、'));
    i = j + 1;
  }
  return out.join('、');
}

/** 〔来源：…〕里的内容 → [{ file, paragraphs:[] }]；「课程级事实」记为 file='课程级事实' */
function parseCiteInner(inner) {
  const out = [];
  // 2026-10-04 第 1 节实测：AI 会写「01-x.md·第2段、课程级事实」「本节教学设计难点、课件·工具适配方法」——「、」后面不是数字也算分隔
  for (const part of String(inner || '').split(/[；;]|、(?=\s*[^\d\s、,，\-–~～])/)) {
    const p = part.trim();
    if (!p) continue;
    if (/^课程级事实/.test(p)) { out.push({ file: '课程级事实', paragraphs: [] }); continue; }
    // 课件 / 教学设计不是素材文件，定位不到段落——统一归为「本节课件」「本节教学设计」（不带段号）
    if (/^(本节)?(课件|PPT|ppt)/.test(p)) { out.push({ file: '本节课件', paragraphs: [] }); continue; }
    if (/^(本节)?教学设计/.test(p)) { out.push({ file: '本节教学设计', paragraphs: [] }); continue; }
    // 「x.md·第74段、第268段」切开后的「第268段」→ 接回前一个文件
    const only = p.match(/^第\s*([\d、,，\-–~～\s]+)\s*段$/);
    if (only) { const prev = out[out.length - 1]; if (prev && prev.paragraphs) prev.paragraphs.push(...expandParas(only[1])); continue; }
    const m = p.match(/^(.+?)\s*[·・]\s*第\s*([\d、,，\-–~～\s]+)\s*段$/);
    if (m) out.push({ file: m[1].trim(), paragraphs: expandParas(m[2]) });
    else out.push({ file: p, paragraphs: [] });
  }
  return out;
}

/**
 * AI 原稿（正文带〔来源〕）→ 读者版：正文去掉全部标注，文末「## 参考与出处」按 ## 板块归集。
 * 已有来源说明不能因机器无法定位而丢失；认可条目归集，其余原文保留供人工回查。
 */
function toReaderVersion(raw) {
  if (teacherNoteParts(raw).some(part => part.teacherNote)) return preserveTeacherNotes(raw, toReaderVersion);
  const src = String(raw || '').replace(/\r\n/g, NL);
  const { body } = splitRefs(src);
  let section = '开场';
  const order = []; const bySection = new Map();
  const add = (sec, file, paras) => {
    if (!bySection.has(sec)) { bySection.set(sec, new Map()); order.push(sec); }
    const m = bySection.get(sec);
    if (!m.has(file)) m.set(file, []);
    m.get(file).push(...paras);
  };
  // Recognized references merge with inline citations. Unknown reference prose
  // remains text, never an invented file/paragraph claim or a reason to delete it.
  for (const e of parseEndnotes(src)) add(e.section, e.file, e.paragraph ? [e.paragraph] : []);
  const unparsedRefs = unparsedReferenceText(src);
  let inCode = false;
  const lines = body.split(NL).filter((line) => !META_NOTE_RE.test(line)).map((line) => {
    if (/^\s*```/.test(line)) { inCode = !inCode; return line; }
    if (inCode) return line;
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) section = h[1].replace(INLINE_CITE_RE, '').trim();
    let out = line;
    for (const m of line.matchAll(/〔来源：([^〕]+)〕/g)) {
      for (const c of parseCiteInner(m[1])) add(section, c.file, c.paragraphs);
    }
    out = out.replace(INLINE_CITE_RE, '').replace(/（\s*）|\(\s*\)/g, '').replace(/\s+([。，；：！？、])/g, '$1').replace(/([。！？])\1+/g, '$1');
    return out.replace(/\s+$/, '');
  });
  const text = lines.join(NL).replace(/\n{3,}/g, NL + NL).trim();
  if (!order.length && !unparsedRefs) return text;
  const refLines = order.map((sec) => {
    const files = [...bySection.get(sec).entries()].map(([file, paras]) => (paras.length ? `${file} 第${compressParas(paras)}段` : file));
    return `- ${sec} —— ${files.join('；')}`;
  });
  return [text, '', '---', '', `## ${REF_TITLE}`, '', ...refLines,
    ...(unparsedRefs ? [...(refLines.length ? [''] : []), unparsedRefs] : [])].join(NL);
}

/** 文末出处 → [{ section, file, paragraph }]（每个段号一条；课程级事实 paragraph=0） */
function parseEndnotes(text) {
  const { refs } = splitRefs(text);
  const out = [];
  for (const line of String(refs || '').split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s*(.+?)\s*——\s*(.+)$/);   // 只认「——」：板块标题里常有连字符（probe-based）
    if (!m) continue;
    for (const part of m[2].split(/[；;]/)) {
      // 文末写法「x.md 第1、2段」→ 规范成「x.md·第1、2段」后与正文标注同一解析（混写 / 课件 / 教学设计也一并归一）
      const p = part.trim().replace(/^(.+?\S)\s+第(?=\s*\d)/, '$1·第');
      if (!p) continue;
      for (const c of parseCiteInner(p)) {
        if (c.paragraphs.length) c.paragraphs.forEach((n) => out.push({ section: m[1].trim(), file: c.file, paragraph: n }));
        else out.push({ section: m[1].trim(), file: c.file, paragraph: 0 });
      }
    }
  }
  return out;
}

function unparsedReferenceText(text) {
  const { refs } = splitRefs(text);
  return String(refs || '').split(/\r?\n/).filter(line =>
    !line.trim() || parseEndnotes(`## ${REF_TITLE}\n${line}`).length === 0).join(NL).trim();
}
function referenceAudit(text) {
  const parsedEntries = parseEndnotes(text).length;
  const unparsed = unparsedReferenceText(text);
  const unlocatedParagraphs = unparsed ? unparsed.split(/\n\s*\n/).filter(part => part.trim()).length : 0;
  return { parsedEntries, unlocatedParagraphs,
    state: unlocatedParagraphs ? (parsedEntries ? 'partially_located' : 'unlocated') : parsedEntries ? 'located' : 'absent',
    note: unlocatedParagraphs ? `文末${unlocatedParagraphs}段来源说明已保留，尚未机器定位，需人工回查；不表示无出处。` : '' };
}

/** 正文各 ## 板块 → [{ title, text }]（引用核验拿板块正文当上下文） */
function sectionBodies(text) {
  const { body } = splitRefs(stripTeacherNotes(text));
  const out = []; let cur = { title: '开场', lines: [] };
  for (const line of body.split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) { out.push(cur); cur = { title: h[1].trim(), lines: [] }; continue; }
    cur.lines.push(line);
  }
  out.push(cur);
  return out.map((s) => ({ title: s.title, text: s.lines.join(NL).trim() })).filter((s) => s.text);
}

/** 正文（不含标题行、分隔线、文末出处） */
function bodyOf(text) {
  const { body } = splitRefs(stripTeacherNotes(text));
  return body.split(/\r?\n/).filter((l) => !/^\s*#/.test(l) && !/^\s*-{3,}\s*$/.test(l)).join(NL);
}
function bodyCharCount(text) { return bodyOf(text).replace(/\s+/g, '').length; }

/** 开场句：正文第一句（跳过标题 / 导语引用 / 列表 / 代码） */
function openingLine(text) {
  for (const l of bodyOf(text).split(/\r?\n/)) {
    const t = l.trim();
    if (!t || /^[>`*-]/.test(t)) continue;
    return t.split(/[。！？!?]/)[0].trim().slice(0, 40);
  }
  return '';
}

const CLASSROOM_RES = [
  [/课堂动作|教师讲述|板书/, '课堂动作 / 板书'],
  [/给大家\s*\d+\s*分钟|计时开始|倒计时/, '课堂计时指令'],
  [/一会(儿)?(请|我们请|邀请|随机)|请\s*\d*\s*位?同学(上台)?分享|举手分享/, '课堂互动指令'],
  [/(上|下)一页|这一页|本页|第\s*\d+\s*页/, '页码 / 翻页'],
];
/**
 * 2026-10-04 第 1 节讲稿实测编造：「我上个月碰到一个中国移动的 FDE 兄弟……」「我自己试过……12 分钟」「某运营商的智慧客服项目……准确率 100%」。
 *   亲历 / 虚构案例句式（零 AI）——写成「假设 / 设想 / 假如」的假设场景放行。返回可疑句子原文。
 */
const ANECDOTE_RES = [
  /我(上个月|上周|上半年|去年|前段时间|前阵子|之前|以前|自己|亲自|曾经)[^。！？\n]{0,16}(碰到|遇到|试过|做过|带过|接触过|用过|参与|帮)/,
  /(有个|有一个|有位|一位)[^。！？\n]{0,10}(学员|同事|兄弟|朋友|客户|工程师|老师)/,
  /(真实的?|实际的?)(落地)?(例子|案例)/,
  /某(运营商|省|市|银行|企业|公司|地市|政府|政务|行业客户)[^。！？\n]{0,20}(项目|案例|团队)/,
];
function sentencesOf(body) { return String(body || '').split(/(?<=[。！？!?\n])/).map((x) => x.trim()).filter(Boolean); }
function fabricationSuspects(text) {
  const body = bodyOf(text).replace(/```[\s\S]*?```/g, '');
  return sentencesOf(body).filter((s) => !/假设|设想|假如/.test(s) && ANECDOTE_RES.some((re) => re.test(s)));
}

/**
 * 2026-10-04 广纺织第 4 节讲稿：设计写「三步法（挖掘文化内涵、匹配产品定位、提炼传播话术）」，讲稿改成
 *   「深挖内涵 / 三维拆解 / 对接需求」，丢了「匹配产品定位」，学生拿讲稿对不上课件。
 *   设计里带名字的方法「N步法 / N步走（a、b、c）」→ 步骤名必须原样出现在讲稿正文（去空白后比）。
 * @returns {Array<{ name:string, steps:string[] }>}
 */
const METHOD_RE = /([一二三四五六七八九两\d])(步法|步走|步骤)\s*[（(]([^）)]{4,80})[）)]/g;
function namedMethodsOf(designText) {
  const out = []; const seen = new Set();
  for (const m of String(designText || '').matchAll(METHOD_RE)) {
    const steps = m[3].split(/[、，,；;]|→|->/).map((x) => x.replace(/^\s*(第[一二三四五六七八九\d]步|\d[.、]?)\s*[:：]?/, '').trim()).filter((x) => x.length >= 2 && x.length <= 12);
    const name = m[1] + m[2];
    const key = name + steps.join('|');
    if (steps.length < 2 || seen.has(key)) continue;
    seen.add(key); out.push({ name, steps });
  }
  return out;
}
/** 讲稿正文里没按原名出现的方法步骤 → [{ name, steps, missing:[] }] */
function missingMethodSteps(text, methods) {
  const body = splitRefs(stripTeacherNotes(text)).body.replace(/\s+/g, '');   // 含小标题；执行备注不作为知识展开
  return (Array.isArray(methods) ? methods : []).map((m) => ({ name: m.name, steps: m.steps, missing: m.steps.filter((s) => !body.includes(s.replace(/\s+/g, ''))) }))
    .filter((m) => m.missing.length);
}

/**
 * 同上第 4 节：教学设计的学情分析漏进讲稿「我知道大家对干巴巴的理论没什么兴趣，形象思维能力强」——念给学生听不得体。
 *   生成端整句删（lecture-topic.finalize），体检兜底报。
 */
const LEARNER_PROFILE_RE = /形象思维|抽象思维(能力)?(较?弱|不足|欠缺)|学情|(中职|高职|职校)(学生|生)[^。！？\n]{0,12}(特点|特征|基础|水平)|对[^。！？\n]{0,10}理论[^。！？\n]{0,6}(没什么|没有|不感|缺乏)兴趣|理论基础(薄弱|较?弱|较?差)/;
function learnerProfileSentences(text) {
  return sentencesOf(bodyOf(text).replace(/```[\s\S]*?```/g, '')).filter((s) => LEARNER_PROFILE_RE.test(s));
}
function stripLearnerProfileTalk(text) {
  if (teacherNoteParts(text).some(part => part.teacherNote)) return preserveTeacherNotes(text, stripLearnerProfileTalk);
  const t = String(text || '');
  const hm = t.match(REF_HEAD_RE);
  const body = hm ? t.slice(0, hm.index) : t;
  const tail = hm ? t.slice(hm.index) : '';
  let inCode = false;
  const lines = body.split(NL).map((line) => {
    if (/^\s*```/.test(line)) { inCode = !inCode; return line; }
    if (inCode || /^\s*#/.test(line) || !LEARNER_PROFILE_RE.test(line)) return line;
    return line.split(/(?<=[。！？!?])/).filter((s) => !LEARNER_PROFILE_RE.test(s)).join('');
  });
  return lines.join(NL) + tail;
}

/**
 * 同上第 4 节：讲稿拿「关羽绿袍」当贯穿主例子（12 次），素材 / 设计里一次都没有，细节还讲错（直裰说成武将常服）。
 *   素材里本来的例子是王熙凤 / 诸葛亮 / 唐僧 / 梁山好汉。
 * 无据主例子 = 正文出现 ≥ 4 次、素材 + 设计 + 课件里 0 次、并且至少 2 次被当成例子引出
 *   （「比如 / 拿 / 用 / 以 / 选 / 举」后 6 字内出现，紧跟「的 / 举例 / 例子 / 作为 / 为例 / 来说 / 这个 / 元素」）。
 *   用广纺织第 4 节与 FDE 第 1 节两轮讲稿校准：前者只抓到「关羽」「绿袍」，后两者 0 误报。
 * @returns {Array<{ term:string, count:number }>}
 */
const TERM_STOP_RE = /[的了是在就你我他她它们这那个也都要会能不没有把被和与及或而但吧呢吗啊着过很再还说看让给从对为以于到上下中里来去得地之其所并且如果因为所以什么怎么一每些只用做讲拿写]/;
function unanchoredExampleTerms(text, anchorText, { minCount = 4 } = {}) {
  const anchor = String(anchorText || '').replace(/\s+/g, '');
  if (!anchor) return [];
  const body = bodyOf(text).replace(/```[\s\S]*?```/g, '');
  const cnt = new Map();
  for (const seg of body.split(/[^一-鿿]+/).flatMap((s) => s.split(TERM_STOP_RE))) {
    for (let n = 2; n <= 4; n += 1) for (let i = 0; i + n <= seg.length; i += 1) { const w = seg.slice(i, i + n); cnt.set(w, (cnt.get(w) || 0) + 1); }
  }
  const exampleHits = (w) => (body.match(new RegExp(`(比如|例如|拿|以|用|选了?|举)[^，。！？；\\n]{0,6}?${w}(?=的|举例|例子|作为|为例|来说|这个|元素)`, 'g')) || []).length;
  let cand = [...cnt].filter(([w, c]) => c >= minCount && !anchor.includes(w) && exampleHits(w) >= 2);
  cand = cand.filter(([w, c]) => !cand.some(([u, d]) => u !== w && u.includes(w) && d >= c * 0.8));
  return cand.sort((a, b) => b[1] - a[1]).map(([term, count]) => ({ term, count }));
}

/**
 * 确定性体检（零 AI）：给生成端的回执、确认前的审核门、批量复核共用。
 * @returns {{ chars, sections, inlineCites, endnotes, classroom:string[], studentAddress:number, anecdotes:string[], reminders:number, issues:string[] }}
 */
function auditTopicLecture(text, { adultLearners = false, designText = '', anchorText = '' } = {}) {
  const t = String(text || '');
  const body = bodyOf(t).replace(/```[\s\S]*?```/g, '');   // 代码块原样引用素材，不算正文
  const issues = [];
  const teacherNotes = auditTeacherNotes(t);
  issues.push(...teacherNotes.issues);
  const inlineCites = (body.match(/〔来源：/g) || []).length;
  if (inlineCites) issues.push(`正文里还有 ${inlineCites} 处〔来源〕标注（应全部归到文末）`);
  const classroom = [];
  for (const [re, label] of CLASSROOM_RES) {
    const m = body.match(re);
    if (m) classroom.push(`${label}：「${body.slice(Math.max(0, m.index - 8), m.index + m[0].length + 8).replace(/\s+/g, ' ')}」`);
  }
  if (classroom.length) issues.push(`正文里有课堂指令 / 页码：${classroom.join('；')}`);
  const studentAddress = adultLearners ? (body.match(/同学/g) || []).length : 0;   // 2026-10-04 实测「网络正常的同学」——单字「同学」也算
  if (studentAddress) issues.push(`读者是成年在职人员，正文称「同学」${studentAddress} 处`);
  const anecdotes = fabricationSuspects(t);
  if (anecdotes.length) issues.push(`疑似编造的亲历 / 案例 ${anecdotes.length} 处：${anecdotes.slice(0, 3).map((s) => `「${s.slice(0, 40)}」`).join('；')}`);
  // 合规 / 脱敏提醒全文最多一次（与课件 capReminderPoints 同一个判定正则）
  const { isSafetyReminder } = require('./ppt-design-alignment');
  const reminders = sentencesOf(body).filter((s) => isSafetyReminder(s)).length;
  if (reminders > 1) issues.push(`合规 / 脱敏提醒出现 ${reminders} 次（全文最多 1 次）`);
  const sections = sectionBodies(t).length;
  if (sections < 4) issues.push(`只有 ${sections} 个板块（开场 + 核心板块 + 小结至少 4 块）`);
  const learnerProfile = learnerProfileSentences(t);
  if (learnerProfile.length) issues.push(`教学设计的学情分析写进了讲稿 ${learnerProfile.length} 处：${learnerProfile.slice(0, 2).map((s) => `「${s.slice(0, 30)}」`).join('；')}`);
  const methodGaps = missingMethodSteps(t, namedMethodsOf(designText));
  methodGaps.forEach((m) => issues.push(`教学设计的「${m.name}」步骤名没按原样写：缺「${m.missing.join('」「')}」（设计原文：${m.steps.join('、')}）`));
  const exampleTerms = unanchoredExampleTerms(t, anchorText);
  if (exampleTerms.length) issues.push(`讲稿反复拿「${exampleTerms.slice(0, 3).map((x) => x.term).join('」「')}」举例，素材和教学设计里都没有——请换成素材里的例子`);
  const endnotes = parseEndnotes(t).length;
  return { chars: bodyCharCount(t), sections, inlineCites, endnotes, referenceAudit: referenceAudit(t), classroom, studentAddress, anecdotes, reminders, learnerProfile, methodGaps, exampleTerms, teacherNotes, issues };
}

module.exports = {
  REF_TITLE, isTopicLecture, splitRefs, parseCiteInner, toReaderVersion, parseEndnotes, sectionBodies,
  bodyOf, bodyCharCount, openingLine, auditTopicLecture, fabricationSuspects, sentencesOf, expandParas, compressParas,
  namedMethodsOf, missingMethodSteps, learnerProfileSentences, stripLearnerProfileTalk, unanchoredExampleTerms,
  teacherNoteParts, stripTeacherNotes, preserveTeacherNotes, auditTeacherNotes,
  unparsedReferenceText, referenceAudit,
};
