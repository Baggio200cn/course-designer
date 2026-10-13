'use strict';
/**
 * ppt-count-consistency.js — 课件页「标题 / 副标题里的数字」与「本页要点条数」一致（2026-10-01 老师拍板做；零 AI，唯一实现）
 *
 * 老师实测：第 1 节「学习目标」页副标题「3项核心能力 · 2学时当堂输出可验证POC原型」，下面 keyContent 却是 4 条。
 *
 * 规则（对所有学校生效，老师同意）：
 *   ① 只看 title / subtitle，不看 keyContent 正文（「4种状态」写在要点句里是在说内容，不是在数要点）。
 *   ② 数字 N = 阿拉伯数字或中文 一~十（两 / 二 都算 2），后接量词 项 / 个 / 条 / 大 / 种 / 点 / 步；
 *      「2学时」「45分钟」这类不是这几个量词，天然不碰。
 *   ③ 只有「明显在数本页要点」才算：
 *      a. 量词后（最多隔 2 个字的修饰）紧跟 能力 / 要点 / 目标 / 步骤 / 原则 / 方法 / 环节 / 核心 … 这类名词；或
 *      b. 句首概括（标题开头，或 · ｜ ： ， 等分隔符之后），且量词是 项 / 条 / 大 / 点 / 步（「个 / 种 / 大」后面不是上述名词时多半在数别的东西，不算：「3大国货服装广告案例」）。
 *      排除：前面是 第 / 前 / 后 / 每 / 约 / 近 / 超（序数、范围、约数）或 - ~ 至 ≥ ≤（区间 / 比较），后面是 以上 / 以内 / 多 / 余 / 左右；N = 1（「一个」多是冠词）。
 *   ④ 本页实际条数：diagram-center 版式或「操作步骤」页（或没有 keyContent）→ 数 diagram 的节点
 *      （flowchart / timeline 数 steps、checklist 数 items、cards / compare / mindmap 数 cards / columns / branches）；否则数 keyContent。
 *      数不出来（0）→ 不判。
 *   ⑤ 拿不准不改（整页不动）——用 137 页广纺织真 AI 课件（.test-run-20260517 五节 + .vid-analysis c1 + r2）校准：
 *      a. title + subtitle 里有「+ / ＋」（「3大核心知识点+1项作业+1个预习任务」= 要点是几样东西的合计）；
 *      b. 除了被认作「数要点」的数，还出现别的数量（「4类核心知识梳理，2项课后任务」「2项任务 3阶段」「4人分组·3步分析」）；
 *         时长 / 学时 / 百分比 / 秒 / 年月日不算数量（「3项核心能力 · 2学时」「掌握2项核心技能 适配15秒…」照常判）；
 *      c. 命中两个不同的数（「3大模块·12个要点」）。
 *      d. 数知识/概念要点，但列表同时包含提交作业、预习、下节预告等教学安排；
 *         渲染条数不等于知识点数，无法从这种混合列表推导正确数字，不自动改也不报确定的条数冲突。
 *   ⑥ 改法：只把数字换成实际条数，保持原写法（阿拉伯→阿拉伯；中文→中文，2 一律写「两」；实际 >10 而原文是中文 → 不改）。
 *
 * 接入（全部调这一份，别处禁止自写同一正则——verify-ppt-count-consistency 静态扫描守着）：
 *   - 生成落库前：v2:generatePptPlan（单节 / 批量 / 目标直达三条路都经这里）与 v2:regeneratePptPage → fixPagesCountMismatch（改 + 在页上记 countFix）
 *   - 批量复核：batch-review.reviewPptLesson → 读 countFix 报「已自动改为」，再跑 checkPagesCountMismatch 报残留（只报）
 *   - 导出前门禁：verify-delivery-gate.checkPptPagesForExport → checkPagesCountMismatch（warn，只报不改）
 */

const CN = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const CN_OUT = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
const NOUNS = '能力|要点|目标|步骤|原则|方法|环节|核心|任务|技能|知识点|关键|阶段|要素|策略|技巧|标准|模块|维度|特征|方面|重点|难点';
// 数字 + 量词；前后排除词在 match 后判（JS 后行断言可用，但保持可读）
const NUM_RE = /(\d{1,2}|[一二两三四五六七八九十])\s*(项|个|条|大|种|点|步)/g;
const NOUN_AFTER_RE = new RegExp(`^[\\u4e00-\\u9fa5]{0,2}?(?:${NOUNS})`);
const SENTENCE_HEAD_RE = /(^|[·•｜|:：,，;；。！？!?、\s（(【\[—])\s*$/;
const BAD_BEFORE_RE = /[第前后每约近超逾仅这那哪几\-~～至到≥≤><一二两三四五六七八九十百千]\s*$/;   // 末尾是中文数字 = 「十二」「二十」这类多位数，不在规则内
const BAD_AFTER_RE = /^\s*(?:以上|以内|以下|多|余|左右|来)/;
const HEAD_COUNTERS = new Set(['项', '条', '点', '步']);
// 「别的数量」（规则⑤b）：阿拉伯数字（后面不是时长 / 学时 / 百分比 / 日期单位）或中文数字 + 常见量词
const MEASURE_AFTER_RE = /^\s*(?:分钟|分|学时|课时|小时|时|秒|天|周|节课|%|％|年|月|日|号|K|k|px|PX)/;
const CN_QTY_RE = /[一二两三四五六七八九十](?=\s*(?:项|个|条|大|种|点|步|类|阶段|层|级|部分|方面|块|环|件|款|位|名|组|维|人|次|轮))/g;
function quantityTokens(text) {
  const s = String(text || '');
  const out = [];
  const re = /\d+(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(s))) { if (!MEASURE_AFTER_RE.test(s.slice(m.index + m[0].length))) out.push(m.index); }
  CN_QTY_RE.lastIndex = 0;
  while ((m = CN_QTY_RE.exec(s))) out.push(m.index);
  return out;
}

function numOf(tok) { return /^\d+$/.test(tok) ? Number(tok) : (CN[tok] || 0); }

/** 在一段文字里找「在数本页要点」的数字。返回 [{ index, length, token, value, counter, form }] */
function findCountClaims(text) {
  const s = String(text || '');
  const out = [];
  NUM_RE.lastIndex = 0;
  let m;
  while ((m = NUM_RE.exec(s))) {
    const token = m[1]; const counter = m[2];
    const value = numOf(token);
    if (value < 2) continue;
    const before = s.slice(0, m.index);
    const after = s.slice(m.index + m[0].length);
    if (/\d$/.test(before) || BAD_BEFORE_RE.test(before) || BAD_AFTER_RE.test(after)) continue;
    const nounHit = NOUN_AFTER_RE.test(after);
    const headHit = SENTENCE_HEAD_RE.test(before) && HEAD_COUNTERS.has(counter);
    if (!nounHit && !headHit) continue;
    out.push({ index: m.index, length: token.length, token, value, counter, form: /^\d+$/.test(token) ? 'arabic' : 'cn' });
  }
  return out;
}

const listLen = (x) => (Array.isArray(x) ? x.filter((v) => v != null && String(typeof v === 'object' ? JSON.stringify(v) : v).trim()).length : 0);
function diagramCount(d) {
  if (!d || typeof d !== 'object') return 0;
  const t = String(d.diagramType || '').toLowerCase();
  const order = /flow|timeline|step|process/.test(t) ? ['steps', 'items', 'cards', 'columns', 'branches']
    : /check/.test(t) ? ['items', 'steps', 'cards', 'columns', 'branches']
      : /compare/.test(t) ? ['columns', 'cards', 'steps', 'items', 'branches']
        : /mind/.test(t) ? ['branches', 'cards', 'steps', 'items', 'columns']
          : ['cards', 'steps', 'items', 'columns', 'branches'];
  for (const k of order) { const n = listLen(d[k]); if (n) return n; }
  return 0;
}
/**
 * 2026-10-01（成品保真 A）：条数 = 「最终渲染的条目」数——与导出 / 合成图同一份拆条规则 slide-point-plan.pointItems
 *   （只按数组元素 / 换行拆、清残渣、去空去重；不再按标点切、不再截 4 条）。改之前导出会把一条切成两条或丢掉第 5 条，
 *   这里数的和成品上看到的不是一回事；现在两边一致。仍只改 title / subtitle 里的数字，keyContent 一字不动。
 */
function keyContentCount(kc) {
  if (Array.isArray(kc) || typeof kc === 'string') return require('./slide-point-plan').pointItems(kc).length;
  return 0;
}
/** 本页实际条数（0 = 数不出来，不判）与依据字段 */
function pageItemCount(page) {
  const p = page || {};
  const kc = keyContentCount(p.keyContent);
  const dg = diagramCount(p.diagram);
  const diagramFirst = String(p.layoutType || '').toLowerCase() === 'diagram-center' || String(p.pageType || '') === '操作步骤' || !kc;
  if (diagramFirst && dg) return { count: dg, basis: 'diagram' };
  return { count: kc, basis: kc ? 'keyContent' : '' };
}

function renderNum(value, form) {
  if (form === 'arabic') return String(value);
  return value >= 1 && value <= 10 ? CN_OUT[value] : '';
}

/** 知识点总数不能用「知识 + 作业 + 预告」的混合列表条数替代。
 * 这里只识别明确的范围冲突，不尝试用关键词重新推算知识点数。
 * 操作步骤/任务数量仍走原有计数；图节点有自己的计数范围，不用旁边的文字否定它。
 */
function mixedKnowledgeScope(page, hits, basis) {
  if (basis !== 'keyContent') return false;
  const knowledgeClaim = hits.some(h => {
    const tail = h.text.slice(h.index + h.length).split(/[·｜|:：,，;；。！？!?+＋]/)[0];
    return /(?:知识点|知识|概念|要点|原则|重点|难点)/.test(tail);
  });
  if (!knowledgeClaim) return false;
  const points = require('./slide-point-plan').pointItems(page.keyContent);
  return points.some(point => {
    const text = String(point).replace(/^\s*(?:[-*•]|\d+[.、)）])\s*/, '').trim();
    return /^(?:课后作业|作业(?:要求|安排|提交)|下节(?:课)?(?:预告|预习|安排)|预习(?:任务|要求)|提交|上传|完成.*(?:作业|心得)|拓展(?:阅读|了解)|延伸(?:阅读|任务))/.test(text);
  });
}

/** 检查一页：返回 null（一致 / 不判）或 { field, from, to, counter, text, fixedText, count, basis, fixable } 列表 */
function inspectPage(page) {
  const { count, basis } = pageItemCount(page);
  if (!count) return [];
  const hits = [];
  for (const field of ['title', 'subtitle']) {
    const text = String((page && page[field]) || '');
    for (const c of findCountClaims(text)) hits.push({ field, text, ...c });
  }
  if (!hits.length) return [];
  if (mixedKnowledgeScope(page, hits, basis)) return [];
  // 拿不准不改（规则⑤）：合计式「+」/ 还有别的数量 / 命中两个不同的数
  const ti = String((page && page.title) || ''); const su = String((page && page.subtitle) || '');
  if (/[+＋]/.test(ti + su)) return [];
  if (quantityTokens(ti).length + quantityTokens(su).length > hits.length) return [];
  if (new Set(hits.map((h) => h.value)).size > 1) return [];
  const out = [];
  for (const field of ['title', 'subtitle']) {
    const fh = hits.filter((h) => h.field === field && h.value !== count);
    if (!fh.length) continue;
    const text = fh[0].text;
    let fixed = text; let fixable = true;
    for (const h of fh.slice().sort((a, b) => b.index - a.index)) {
      const rep = renderNum(count, h.form);
      if (!rep) { fixable = false; break; }
      fixed = fixed.slice(0, h.index) + rep + fixed.slice(h.index + h.length);
    }
    out.push({ field, from: fh[0].value, to: count, counter: fh[0].counter, text, fixedText: fixable ? fixed : text, count, basis, fixable });
  }
  return out;
}

const FIELD_ZH = { title: '标题', subtitle: '副标题' };
function describe(where, pageNo, m, fixed) {
  const head = `${where ? `${where} ` : ''}P${pageNo} ${FIELD_ZH[m.field]}写 ${m.from} ${m.counter}，实际 ${m.count} 条`;
  return fixed ? `${head}，已自动改为 ${m.to} ${m.counter}` : head;
}

/**
 * 生成落库前：把数字改成实际条数（只改数字），在页上记 countFix:[{field, from, to, counter, before, after}]。
 * 返回 { pages（新数组，未改的页原样）, fixes:[{ pageIndex, pageNumber, field, from, to, counter }] }
 */
function fixPagesCountMismatch(pages) {
  const list = Array.isArray(pages) ? pages : [];
  const fixes = [];
  const next = list.map((p, i) => {
    if (!p || typeof p !== 'object') return p;
    const ms = inspectPage(p).filter((m) => m.fixable);
    if (!ms.length) return p;
    const q = { ...p };
    const log = Array.isArray(p.countFix) ? p.countFix.slice() : [];
    for (const m of ms) {
      q[m.field] = m.fixedText;
      log.push({ field: m.field, from: m.from, to: m.to, counter: m.counter, before: m.text, after: m.fixedText });
      fixes.push({ pageIndex: i, pageNumber: Number(p.pageNumber) || i + 1, field: m.field, from: m.from, to: m.to, counter: m.counter });
    }
    q.countFix = log;
    return q;
  });
  return { pages: next, fixes };
}

/** 只报不改（导出前门禁 / 复核残留）：warn 级 [{ level, code:'count-mismatch', where, detail }] */
function checkPagesCountMismatch(pages, where = '') {
  const out = [];
  (Array.isArray(pages) ? pages : []).forEach((p, i) => {
    for (const m of inspectPage(p)) {
      out.push({ level: 'warn', code: 'count-mismatch', where: `${where ? `${where} ` : ''}P${Number(p && p.pageNumber) || i + 1}`, detail: `${FIELD_ZH[m.field]}写 ${m.from} ${m.counter}，实际 ${m.count} 条${m.fixable ? '' : '（原文是中文数字且超过十）'}——只报不改，请核对` });
    }
  });
  return out;
}

/** 复核用：把生成时自动改过的记录（page.countFix）转成 warn 文案「第N节 P页 副标题写 3 项，实际 4 条，已自动改为 4 项」 */
function describeAutoFixes(pages, where = '') {
  const out = [];
  (Array.isArray(pages) ? pages : []).forEach((p, i) => {
    for (const f of (p && Array.isArray(p.countFix) ? p.countFix : [])) {
      out.push(describe(where, Number(p.pageNumber) || i + 1, { field: f.field, from: f.from, to: f.to, counter: f.counter, count: f.to, fixable: true }, true));
    }
  });
  return out;
}

module.exports = { findCountClaims, pageItemCount, inspectPage, fixPagesCountMismatch, checkPagesCountMismatch, describeAutoFixes, NOUNS };
