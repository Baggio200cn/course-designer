'use strict';
/**
 * image-prompt-sanitize.js — 出图前提示词消毒（2026-10-01 老师线上缺陷 · 老师拍板）
 *
 * 缺陷：课件封面配图里画出了中文「驭课」（对话气泡里）和巨大的英文「cwc workshops」。该页提示词：
 *   「…驭课方块吉祥物站在悬浮提示词卡片前举手讲解…，图片背景上不要出现"驭课"的中文文本字样，请用cwc workshops英文字样替代」
 * 根因四条：①显式要求画字（"请用X字样替代"）②否定句里引号包着要禁止的词（绘图模型对否定理解差，反而画出来）
 *   ③名字里带品牌词（诱导画名牌 / 气泡）④风格参考解读里带"标题 / 字体"描述。
 *
 * 本模块是这套规则的**唯一实现**（纯函数、零 AI、零 IO）：
 *   - sanitizeImageSubject：老师 / AI 写的「画什么」（page.imagePrompt）
 *   - sanitizeImageStyle：配图风格参考解读出的风格指令（globalImageStyle / 页级 referenceImageDirective）
 *   - anchorTermIssue：锚点库条目校验（visual-world.service 保存通道调用）
 * 唯一调用点：src/shared/v2-stage-helpers.js · buildPptLockedPrompt（所有课件配图都经它拼 prompt，再进 enforceNoTextInImage）。
 * 系统自己写的骨架（sceneMap、人物规则、零文字铁律、NO_TEXT_DIRECTIVE）不过本模块——那是经过多轮校准的固定文本。
 * "禁止画字"统一由末尾 NO_TEXT_DIRECTIVE 负责，所以内容里的否定句可以整句删掉。
 */

// 驭课是本产品名：它出现在老师拿到的锚点库 / 示例里（主会话给的锚点库里就有「驭课方块吉祥物」），
//   但永远不该画进任何一所学校的课件配图。学校名 / 课程名不硬编码，取自课程信息（ctx.school / ctx.courseName）。
const PRODUCT_BRAND_TERMS = Object.freeze(['驭课', 'yuke']);

// 拉丁字母词白名单（证据：广纺织 153 条真实 / 金样配图提示词里出现的拉丁 token 只有 XMind、T台、KOL、UR、LOGO、Adobe AE、PR；
//   3D / AI 等是画面里的技术形态描述而不是要画的字）。只影响锚点校验（单个拉丁词即拒）；提示词消毒只删 ≥2 个连续拉丁词的串。
const LATIN_WHITELIST = Object.freeze(['3D', '2D', 'AI', 'VR', 'AR', 'MR', 'XR', 'LED']);
const FALLBACK_SUBJECT = '页面主题相关的教学场景插画';
const ANCHOR_REJECT_HINT = '锚点只写画面里的东西，名字/文字不要写进去';

// 成对引号（内容 ≤ 40 字、不跨行）。书名号《》：本仓库里它只用来包书名 / 教材名 / 页标题（prompts/course-context-extract.md 「《服装产品传播》校本教材」、
//   design.md「《新媒体内容运营与销售》」、lecture-full-script.md「《PPT第1页标题》」），画进图就是一本印着书名的书 → 连内容一起删。
const QUOTE_RE = /"[^"\n]{0,40}"|“[^”\n]{0,40}”|‘[^’\n]{0,40}’|'[^'\n]{0,40}'|「[^」\n]{0,40}」|『[^』\n]{0,40}』|《[^》\n]{0,40}》/g;
// ≥2 个连续拉丁字母词（词可以数字开头，如「3D Studio Max」→ 3D / Studio / Max；白名单词保留，其余删）
const LATIN_RUN_RE = /[0-9]*[A-Za-z][A-Za-z0-9'’&.\-]*(?:[ \t]+[0-9]*[A-Za-z][A-Za-z0-9'’&.\-]*)+/g;
// 否定句（整句删）：否定词 + 动作（出现 / 有 / 画 / 写…），或否定词后 15 字内提到文字类东西。
//   「别」前若是 分 / 区 / 差 / 特 / 级 / 类 / 告 / 识 等则是普通词（广纺织样本「左右两侧分别播放」）。
const NEG_WORD = '(?:不要|不能|不得|不准|不可以|不可|避免|禁止|严禁|切勿|请勿|(?<![分区差特级类告识派性鉴辨离])别|(?<![切请])勿)';
const NEG_ACTION_RE = new RegExp(NEG_WORD + '(?:再|在[^，,。；;]{0,8})?(?:出现|有|带|画|写|显示|呈现|包含|含有|加入|放入|使用|印|标)');
const NEG_TEXT_RE = new RegExp(NEG_WORD + '[^，,。；;]{0,15}(?:文字|文本|字样|字母|汉字|英文|中文|标题|logo|水印|标签|字)', 'i');
// 要求画字的短句（整句删）
const TEXT_REQUEST_RE = /字样|写着|写有|写上|印着|印有|印上|刻着|刻有|题写|题字|文字(?:为|是|内容)|文案(?:为|是)|标题(?:为|是|写)|标注(?:为|着|有|上)|标语|用.{0,30}(?:替代|代替|替换)|替换(?:为|成)|改(?:为|成).{0,20}(?:字|文)/;
// 风格指令里描述文字排版的短句（整句删）；「无文字 / 没有任何文字」这类纯否定描述不是要求画字，保留。「无衬线」是字体术语，照删。
const STYLE_TYPO_RE = /标题|字体|字形|字号|字重|排版|大字|文字|文案|标语|字母|衬线|粗体|书法|艺术字|字样|logo|水印|海报字|kicker/i;
const STYLE_NEG_OK_RE = /^(?:画面)?(?:无|没有|不含|不带)(?:任何|多余)?(?:装饰)?(?:文字|字)/;

const CLAUSE_SPLIT_RE = /([，,。；;！!？?\n]+)/;
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const meaningful = (s) => String(s || '').replace(/[\s，,。；;！!？?、·：:（）()【】\-—_/]+/g, '');

/** 要从提示词里删掉的名字：产品名 + 课程名（≥4 字，连同「（…）/-…」之前的主名）+ 学校名（≥3 字）+ ctx.extraTerms */
function nameTermsOf(ctx = {}) {
  const out = new Set(PRODUCT_BRAND_TERMS);
  const add = (v, min) => { const s = String(v || '').trim(); if (s.length >= min) out.add(s); };
  for (const n of [].concat(ctx.courseName || [], ctx.courseNames || [])) {
    add(n, 4);
    add(String(n || '').split(/[（(\-—·:：|｜]/)[0], 4);
  }
  for (const s of [].concat(ctx.school || [], ctx.schools || [])) add(s, 3);
  for (const t of [].concat(ctx.extraTerms || [])) add(t, 2);
  return [...out].sort((a, b) => b.length - a.length);
}

/** 拉丁字母串里不在白名单的词 */
function nonWhitelistLatin(text) {
  return (String(text || '').match(/[A-Za-z0-9]+/g) || []).filter((tok) => (tok.match(/[A-Za-z]/g) || []).length >= 2 && !LATIN_WHITELIST.includes(tok.toUpperCase()));
}

function tidyClause(c) {
  return String(c)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/(?<=[㐀-鿿＀-￯])[ \t]+|[ \t]+(?=[㐀-鿿＀-￯])/g, '')   // 删词后中文两侧留下的空格
    .replace(/^[\s·、：:的和与及,，]+/, '')
    .replace(/[\s·、：:的和与及]+$/, '')
    .replace(/、{2,}/g, '、')
    .replace(/、(?=[，,。；;])/g, '');
}

/**
 * 核心：逐短句处理。没有任何规则命中时**原样返回输入**（广纺织回归红线：不含这些东西的提示词逐字不变）。
 * @returns {{ text: string, removed: Array<{ rule: string, text: string }>, changed: boolean }}
 */
function sanitizeClauses(input, ctx, { style = false } = {}) {
  const src = String(input == null ? '' : input);
  const removed = [];
  const names = nameTermsOf(ctx);
  const nameRe = names.length ? new RegExp(names.map(escapeRe).join('|'), 'gi') : null;
  const parts = src.split(CLAUSE_SPLIT_RE);   // [clause, delim, clause, delim, ...]
  const kept = [];
  for (let i = 0; i < parts.length; i += 2) {
    let c = parts[i]; const delim = parts[i + 1] || '';
    if (!c.trim()) { kept.push([c, delim]); continue; }
    if (NEG_ACTION_RE.test(c) || NEG_TEXT_RE.test(c)) { removed.push({ rule: '否定句（统一由末尾零文字硬约束负责）', text: c }); continue; }
    if (TEXT_REQUEST_RE.test(c)) { removed.push({ rule: '要求画字', text: c }); continue; }
    if (style && STYLE_TYPO_RE.test(c) && (/衬线/.test(c) || !STYLE_NEG_OK_RE.test(c.trim()))) { removed.push({ rule: '风格里的文字排版描述', text: c }); continue; }
    let next = c;
    next = next.replace(QUOTE_RE, (m) => { removed.push({ rule: '引号 / 书名号片段', text: m }); return ''; });
    next = next.replace(LATIN_RUN_RE, (m) => {
      const keep = m.split(/[ \t]+/).filter((w) => LATIN_WHITELIST.includes(w.toUpperCase()));
      if (keep.length === m.split(/[ \t]+/).length) return m;
      removed.push({ rule: '英文单词串', text: m });
      return keep.join(' ');
    });
    if (nameRe) next = next.replace(nameRe, (m) => { removed.push({ rule: '品牌 / 课程 / 学校名', text: m }); return ''; });
    if (next !== c) {
      next = tidyClause(next);
      if (!meaningful(next)) { removed.push({ rule: '删后为空的短句', text: c }); continue; }
    }
    kept.push([next, delim]);
  }
  if (!removed.length) return { text: src, removed, changed: false };
  let text = kept.map(([c, d], idx) => (idx === kept.length - 1 ? c + (/[。！!？?]/.test(d) ? d : '') : c + d)).join('');
  text = text.replace(/^[\s，,；;、]+/, '').replace(/[，,；;、\s]+$/, '').trim();
  return { text, removed, changed: true };
}

/**
 * 配图主体（老师 / AI 写的「画什么」）。删空时回落「页面主题相关的教学场景插画」，不报错。
 * @param {string} text
 * @param {{ courseName?: string, courseNames?: string[], school?: string, extraTerms?: string[] }} ctx
 * @returns {{ text: string, removed: Array, changed: boolean, emptied: boolean }}
 */
function sanitizeImageSubject(text, ctx = {}) {
  const raw = String(text == null ? '' : text);
  if (!raw.trim()) return { text: raw, removed: [], changed: false, emptied: false };
  const r = sanitizeClauses(raw, ctx, { style: false });
  if (r.changed && !meaningful(r.text)) return { text: FALLBACK_SUBJECT, removed: r.removed, changed: true, emptied: true };
  return { ...r, emptied: false };
}

/** 风格指令（配图风格参考解读）。删空就返回空串——由调用方回落模板默认风格。 */
function sanitizeImageStyle(text, ctx = {}) {
  const raw = String(text == null ? '' : text);
  if (!raw.trim()) return { text: raw, removed: [], changed: false, emptied: false };
  const r = sanitizeClauses(raw, ctx, { style: true });
  if (r.changed && !meaningful(r.text)) return { text: '', removed: r.removed, changed: true, emptied: true };
  return { ...r, emptied: false };
}

/**
 * 锚点条目校验：含品牌 / 课程 / 学校名、引号、白名单外的拉丁字母词 → 返回原因；合格返回 ''。
 */
function anchorTermIssue(term, ctx = {}) {
  const t = String(term || '').trim();
  if (!t) return '';
  const lower = t.toLowerCase();
  const name = nameTermsOf(ctx).find((n) => lower.includes(n.toLowerCase()));
  if (name) return `含名字「${name}」——${ANCHOR_REJECT_HINT}（改写成外观描述，如「深蓝方块小机器人」）`;
  if (/["“”‘’'「」『』《》]/.test(t)) return `含引号——${ANCHOR_REJECT_HINT}（引号里的字会被画出来）`;
  const latin = nonWhitelistLatin(t);
  if (latin.length) return `含英文「${latin.join(' ')}」——${ANCHOR_REJECT_HINT}（英文会被画成字；3D / AI 这类可以保留）`;
  return '';
}

/** 诊断日志用：一行写清删了什么（不进图） */
function describeRemoved(removed) {
  return (Array.isArray(removed) ? removed : []).map((r) => `${r.rule}：${String(r.text).slice(0, 60)}`).join(' ｜ ');
}

module.exports = {
  PRODUCT_BRAND_TERMS, LATIN_WHITELIST, FALLBACK_SUBJECT, ANCHOR_REJECT_HINT,
  sanitizeImageSubject, sanitizeImageStyle, anchorTermIssue, nameTermsOf, nonWhitelistLatin, describeRemoved,
};
