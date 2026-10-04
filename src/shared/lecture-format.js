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
  for (const part of String(inner || '').split(/[；;]/)) {
    const p = part.trim();
    if (!p) continue;
    if (/^课程级事实/.test(p)) { out.push({ file: '课程级事实', paragraphs: [] }); continue; }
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
  const lines = body.split(NL).map((line) => {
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
      const p = part.trim();
      if (!p) continue;
      const f = p.match(/^(.+?)\s*第\s*([\d、,，\-–~～\s]+)\s*段$/);
      if (f) expandParas(f[2]).forEach((n) => out.push({ section: m[1].trim(), file: f[1].trim(), paragraph: n }));
      else out.push({ section: m[1].trim(), file: p, paragraph: 0 });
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
 * 确定性体检（零 AI）：给生成端的回执、确认前的审核门、批量复核共用。
 * @returns {{ chars, sections, inlineCites, endnotes, classroom:string[], studentAddress:number, issues:string[] }}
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
  const studentAddress = adultLearners ? (body.match(/同学们|各位同学/g) || []).length : 0;
  if (studentAddress) issues.push(`读者是成年在职人员，正文称「同学们」${studentAddress} 处`);
  const sections = sectionBodies(t).length;
  if (sections < 4) issues.push(`只有 ${sections} 个板块（开场 + 核心板块 + 小结至少 4 块）`);
  const endnotes = parseEndnotes(t).length;
  return { chars: bodyCharCount(t), sections, inlineCites, endnotes, classroom, studentAddress, issues };
}

module.exports = {
  REF_TITLE, isTopicLecture, splitRefs, parseCiteInner, toReaderVersion, parseEndnotes, sectionBodies,
  bodyOf, bodyCharCount, openingLine, auditTopicLecture, expandParas, compressParas,
};
