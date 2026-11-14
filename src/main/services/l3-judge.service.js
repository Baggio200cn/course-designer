'use strict';

/**
 * l3-judge.service.js — L3 语义质检（AI-as-judge · PPT 阶段文本项）
 *
 * 宪法依据：.claude/autopilot/VISION.md 三层裁判模型
 *   - L1/L2（verify-gate / delivery-gate）是确定性检查，抓崩溃/schema/已知坏模式；
 *   - L3 抓它们抓不了的语义缺陷：锚定漂移(G7)/环节闭环/案例编造/收尾四件套语义。
 *
 * 独立性铁律（H3/H9 精神，判者与作者分离）：
 *   1. 本模块【只判不写】——输出仅是判定 JSON，绝不生成/修补任何课件内容；
 *   2. judge prompt（prompts/l3-judge-ppt.md）与生成 prompt 完全独立，视角是"质检员"非"作者"；
 *   3. aiClient 由调用方注入，可配置与生成侧不同的 endpoint（judgeEndpointId）；
 *   4. 本模块【禁止】被 quality.js / verify-delivery-gate 依赖（那两层必须保持确定性，H3）——
 *      它的位置是"差距引擎"（离线审计/夜跑），产出喂 gap-ledger，不挡实时导出。
 *
 * 输出契约（与 rubric-ppt 对齐）：
 *   { items:[{id,pass,severity,evidence,fix_hint}×6], lessonVerdict, driftDetected, summary, _meta }
 */

const fs = require('fs');
const path = require('path');

const JUDGE_ITEM_IDS = ['J-P1', 'J-P3', 'J-P4', 'J-P6', 'J-P8', 'J-P9'];
// 判官输出预算：6 项 × (evidence ≤300 字 + fix_hint ≤200 字) ≈ 1500 token 正文，再给推理型端点留思考余量
const JUDGE_MAX_TOKENS = 6000;
// 判官客户端建议的推理档位（gap-engine / 校准脚本用它建客户端）：low = 留少量思考给语义判定，不让思考吞预算
const JUDGE_REASONING_EFFORT = 'low';

// 2026-09-28：非五段课程（设计带 phaseMode='flexible'，非广纺织）J-P1 按设计实际环节判齐，不按「四类齐」判；
//   广纺织 / 存量设计（无标记）仍用原件（逐字不变，L3 校准集不受影响）。判定只看产物标记，唯一权威 shared/teaching-mode。
const { designUsesFivePhase } = require('../../shared/teaching-mode');
function judgePromptFile(designContent) {
  return designUsesFivePhase(designContent) ? 'l3-judge-ppt.md' : 'l3-judge-ppt-flexible.md';
}
function loadJudgePrompt(designContent) {
  const p = path.join(__dirname, '../../../prompts', judgePromptFile(designContent));
  return fs.readFileSync(p, 'utf8');
}

/** 去掉字符串外的尾逗号（`,}` / `,]`）；字符串内原样保留。2026-09-29 讲稿审核复用本解析时补上 */
function stripTrailingCommas(s) {
  let out = ''; let inStr = false; let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { out += ch; if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; out += ch; continue; }
    if (ch === ',') { let j = i + 1; while (j < s.length && /\s/.test(s[j])) j++; if (s[j] === '}' || s[j] === ']') continue; }
    out += ch;
  }
  return out;
}
/**
 * 修字符串内未转义的双引号 / 裸换行（2026-09-30 教学设计「JSON 解析失败：Expected ',' or '}'」根因，finish=stop 不是截断：
 *   FDE 素材满是代码与英文引文，模型把 `出现"看起来会了实际没做"的`、`grep -c "order_items"` 这类 ASCII 双引号原样写进字符串值）。
 * 规则：字符串内遇到 `"`，看其后第一个非空白字符——是 `: } ]` / 结尾，或是 `,` 且逗号后紧跟下一个 JSON 值 / 键的开头，
 *   才当收尾引号；否则视为正文里的引号，转义成 `\"`。字符串内的裸换行 / 回车 / 制表符转成 `\n` `\r` `\t`。
 * 只在严格解析 + 去尾逗号都失败后、且调用方显式传 { repairQuotes: true } 才用——判官 / 讲稿审核不传，行为逐字不变。
 */
function repairStringQuotes(s) {
  let out = ''; let inStr = false; let esc = false;
  const isWs = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t';
  const nextNonWs = (from) => { let j = from; while (j < s.length && isWs(s[j])) j++; return j; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!inStr) { if (ch === '"') inStr = true; out += ch; continue; }
    if (esc) { esc = false; out += ch; continue; }
    if (ch === '\\') { esc = true; out += ch; continue; }
    if (ch === '\n') { out += '\\n'; continue; }
    if (ch === '\r') { out += '\\r'; continue; }
    if (ch === '\t') { out += '\\t'; continue; }
    if (ch !== '"') { out += ch; continue; }
    const j = nextNonWs(i + 1); const nx = s[j];
    let closes = j >= s.length || nx === ':' || nx === '}' || nx === ']';
    if (!closes && nx === ',') { const k = nextNonWs(j + 1); closes = k >= s.length || /["{[\]}\-0-9tfn]/.test(s[k]); }
    if (closes) { inStr = false; out += ch; } else out += '\\"';
  }
  return out;
}
function parseLenient(slice, opts = {}) {
  try { return JSON.parse(slice); } catch (e) {
    const fixed = stripTrailingCommas(slice);
    if (!opts.repairQuotes) {
      if (fixed !== slice) return JSON.parse(fixed);
      throw e;
    }
    if (fixed !== slice) { try { return JSON.parse(fixed); } catch (_) { /* 再试修引号 */ } }
    const repaired = stripTrailingCommas(repairStringQuotes(slice));
    if (repaired === slice) throw e;
    try { return JSON.parse(repaired); } catch (_) { throw e; }   // 修不好就报原始错误（位置对得上原文，便于诊断）
  }
}

/** 从 AI 回复文本里抠 JSON（与 pipeline 同风格的宽容解析）
 *  2026-09-29：讲稿审核（review.service）复用本函数（唯一宽容解析实现）；严格解析失败再试"去尾逗号"——只放宽失败路径，原来能解析的结果不变。
 *  2026-09-30：教学设计（design.service）复用本函数并传 { repairQuotes: true }（字符串内未转义引号 / 裸换行）；不传时行为逐字不变。 */
function parseJudgeJson(rawText, opts = {}) {
  // 2026-09-13 仪器修复：夜跑连续多晚「judge 回复中未找到 JSON」——模型偶尔带 ```json 围栏、
  //   前后加解释、或尾部多一个 }。原实现只取首 { 到末 }，围栏/尾巴一多就炸 → PPT L3 盲判。
  //   现在：去围栏 → 首 { 起做括号配平取第一个完整对象 → 失败再退回首尾切法；报错带回复头，便于定位。
  const text = String(rawText || '').replace(/```(?:json)?/gi, '').trim();
  const start = text.indexOf('{');
  if (start < 0) throw new Error(`judge 回复中未找到 JSON（回复头：${text.slice(0, 80)}）`);
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { try { return parseLenient(text.slice(start, i + 1), opts); } catch (_) { break; } } }
  }
  const end = text.lastIndexOf('}');
  if (end <= start) throw new Error(`judge 回复中未找到 JSON（回复头：${text.slice(0, 80)}）`);
  try { return parseLenient(text.slice(start, end + 1), opts); } catch (e) { throw new Error(`judge JSON 解析失败：${e.message}（回复头：${text.slice(0, 80)}）`); }
}

/** 压缩页面 JSON 给 judge 看（去掉与判定无关的重字段，省 token） */
function compactPagesForJudge(pages) {
  return (Array.isArray(pages) ? pages : []).map((p, i) => ({
    pageNumber: Number(p?.pageNumber) || i + 1,
    pageType: p?.pageType || '',
    title: p?.title || '',
    subtitle: p?.subtitle || '',
    keyContent: Array.isArray(p?.keyContent) ? p.keyContent : [],
    summary: p?.summary || '',
    caseExample: p?.caseExample || '',
    dataPoint: p?.dataPoint || '',
    hasDiagram: Boolean(p?.diagram && (p.diagram.diagramType || p.diagram.type)),
    hasImage: Boolean(String(p?.imagePath || p?.imageUrl || '').trim()),
  }));
}

/** 校验并规范化 judge 输出（模型漏条/加条都在这兜住） */
function normalizeJudgeResult(parsed) {
  const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
  const byId = new Map(rawItems.map((it) => [String(it?.id || '').trim(), it]));
  const items = JUDGE_ITEM_IDS.map((id) => {
    const it = byId.get(id);
    if (!it) {
      // 模型漏判某条 → 按"宁严勿宽"记 fail，证据注明系统兜底
      return { id, pass: false, severity: id === 'J-P8' || id === 'J-P9' ? '重要' : '致命',
        evidence: '（judge 输出缺失本条，按宁严勿宽记不通过）', fix_hint: '重跑 L3 判定' };
    }
    return {
      id,
      pass: it.pass === true,
      severity: ['致命', '重要', '打磨'].includes(it.severity) ? it.severity
        : (id === 'J-P8' || id === 'J-P9' ? '重要' : '致命'),
      evidence: String(it.evidence || '').slice(0, 300),
      fix_hint: String(it.fix_hint || '').slice(0, 200),
    };
  });
  const fatalFailed = items.some((it) => it.severity === '致命' && !it.pass);
  return {
    items,
    lessonVerdict: fatalFailed ? 'fail' : 'pass',
    driftDetected: parsed?.driftDetected === true,
    summary: String(parsed?.summary || '').slice(0, 120),
  };
}

/**
 * 判定一节课的 PPT（文本项）。
 * @param {object} p
 * @param {object} p.aiClient        需有 chatJson（建议注入与生成侧不同的 endpoint）
 * @param {object} p.designContent   本节教学设计 JSON（锚定依据，必传——没有锚 judge 只能判"像不像"）
 * @param {Array}  p.pages           本节 PPT 页面数组
 * @param {object} p.lessonMeta      { lessonNumber, topic, totalHours }
 * @param {string} [p.courseName]
 * @param {string} [p.nextLessonTopic] 下一讲真实标题（J-P8 预告判定依据；空=不要求预告）
 */
async function judgePptLesson({ aiClient, designContent, pages, lessonMeta = {}, courseName = '', nextLessonTopic = '' }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') throw new Error('judgePptLesson: 未注入有效 aiClient');
  if (!designContent) throw new Error('judgePptLesson: 缺教学设计原文——没有锚，judge 只能判"像不像真的"，拒绝空判');
  if (!Array.isArray(pages) || !pages.length) throw new Error('judgePptLesson: 页面为空');

  const systemPrompt = loadJudgePrompt(designContent);
  const userPrompt = [
    `## 元信息`,
    `- 课程名：${courseName || '未知'}`,
    `- 本讲主题：${lessonMeta.topic || '未知'}`,
    `- 节次/学时：第 ${lessonMeta.lessonNumber || '?'} 节 · ${lessonMeta.totalHours || '?'} 学时`,
    `- 下一讲标题：${nextLessonTopic || '（未提供——J-P8 不要求预告，但凭空编预告必挂）'}`,
    '',
    `## 教学设计原文（锚定依据，唯一事实来源）`,
    JSON.stringify(require('./product-lineage.service').withoutReceipts(designContent)).slice(0, 6000),
    '',
    `## 本节 PPT 页面（共 ${pages.length} 页）`,
    JSON.stringify(compactPagesForJudge(pages)),
    '',
    `请按 system 指令逐条判定 6 项并输出严格 JSON。`,
  ].join('\n');

  // 2026-09-15 仪器修复（夜跑 09-10 → 09-14 连续四晚判官"未找到 JSON"，trace 坐实）：
  //   判官端点是推理型模型，思考也算输出 token；原预算 2200 被思考吃光 → 正文 0 字（09-14 tokensOut=2201），
  //   或吃掉一半 → JSON 在第 345 / 671 字符截断（09-10 / 09-11）。09-13 只修了解析容错，没修预算，所以照挂。
  //   现在：预算 2200 → JUDGE_MAX_TOKENS；回复被截断 / 为空 → 抛**仪器错误**（带 finish_reason 与 token 数），
  //   不再让下游报"未找到 JSON"这种指向错误方向的话。推理档位由调用方在客户端上设（gap-engine / 校准脚本）。
  const rawText = await aiClient.chatJson({
    systemPrompt,
    userPrompt,
    temperature: 0.1,   // judge 要稳定，不要创造性
    maxTokens: JUDGE_MAX_TOKENS,
  });
  const meta = aiClient.lastMeta || null;
  if (!String(rawText || '').trim() || (meta && meta.finishReason === 'length')) {
    const e = new Error(`L3 判官仪器错误：模型输出${meta && meta.finishReason === 'length' ? '被截断（finish_reason=length）' : '为空'}`
      + (meta ? `，tokensOut=${meta.tokensOut}/${meta.maxTokens}${meta.reasoningTokens ? `（其中思考 ${meta.reasoningTokens}）` : ''}` : '')
      + '——提高预算或降低推理档位后重跑，本次判定作废');
    e.code = 'JUDGE_TRUNCATED';
    e.instrument = true;
    throw e;
  }
  const result = normalizeJudgeResult(parseJudgeJson(rawText));
  result._meta = {
    judgedAt: new Date().toISOString(),
    pageCount: pages.length,
    lessonNumber: lessonMeta.lessonNumber || null,
    promptFile: 'prompts/' + judgePromptFile(designContent),
  };
  return result;
}

module.exports = { judgePptLesson, judgePromptFile, JUDGE_ITEM_IDS, JUDGE_MAX_TOKENS, JUDGE_REASONING_EFFORT, compactPagesForJudge, normalizeJudgeResult, parseJudgeJson };
