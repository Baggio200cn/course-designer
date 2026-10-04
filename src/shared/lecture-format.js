'use strict';
/**
 * lecture-format.js — 课堂讲稿「专题讲义」格式的唯一实现（零依赖，主进程 / 渲染端 / 脚本共用）
 *
 * 2026-10-04 老师拍板：讲稿不再是「对着 PPT 逐页讲 + 课堂动作附栏 + 正文〔来源〕」，而是
 *   围绕一节核心内容展开的口播式专题报告（参考极客时间专栏文稿），老师能照着讲、学生课后能当文章读；
 *   来源统一放文末「参考与出处」，按板块归集，正文零标记；适用全部课程（含广纺织，老师明确同意）。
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

/** 文本是不是专题讲义格式（文末有「参考与出处」，或没有逐页 / 教师讲述标记且有 ## 小标题） */
function isTopicLecture(text) {
  const t = String(text || '');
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
 * AI 自己写的「参考与出处」整节丢弃重建（以正文就地标注为准）。
 */
function toReaderVersion(raw) {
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
  // 幂等：已是读者版（老师改过再走一遍）时，原有文末出处保留并与新标注合并；AI 自写的非规范行（解析不出来的）丢弃
  for (const e of parseEndnotes(src)) add(e.section, e.file, e.paragraph ? [e.paragraph] : []);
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
  if (!order.length) return text;
  const refLines = order.map((sec) => {
    const files = [...bySection.get(sec).entries()].map(([file, paras]) => (paras.length ? `${file} 第${compressParas(paras)}段` : file));
    return `- ${sec} —— ${files.join('；')}`;
  });
  return [text, '', '---', '', `## ${REF_TITLE}`, '', ...refLines].join(NL);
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

/** 正文各 ## 板块 → [{ title, text }]（引用核验拿板块正文当上下文） */
function sectionBodies(text) {
  const { body } = splitRefs(text);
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
  const { body } = splitRefs(text);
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
 * 确定性体检（零 AI）：给生成端的回执、确认前的审核门、批量复核共用。
 * @returns {{ chars, sections, inlineCites, endnotes, classroom:string[], studentAddress:number, anecdotes:string[], reminders:number, issues:string[] }}
 */
function auditTopicLecture(text, { adultLearners = false } = {}) {
  const t = String(text || '');
  const body = bodyOf(t).replace(/```[\s\S]*?```/g, '');   // 代码块原样引用素材，不算正文
  const issues = [];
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
  const { REMINDER_RE } = require('./ppt-design-alignment');
  const reminders = sentencesOf(body).filter((s) => REMINDER_RE.test(s)).length;
  if (reminders > 1) issues.push(`合规 / 脱敏提醒出现 ${reminders} 次（全文最多 1 次）`);
  const sections = sectionBodies(t).length;
  if (sections < 4) issues.push(`只有 ${sections} 个板块（开场 + 核心板块 + 小结至少 4 块）`);
  const endnotes = parseEndnotes(t).length;
  return { chars: bodyCharCount(t), sections, inlineCites, endnotes, classroom, studentAddress, anecdotes, reminders, issues };
}

module.exports = {
  REF_TITLE, isTopicLecture, splitRefs, parseCiteInner, toReaderVersion, parseEndnotes, sectionBodies,
  bodyOf, bodyCharCount, openingLine, auditTopicLecture, fabricationSuspects, sentencesOf, expandParas, compressParas,
};
