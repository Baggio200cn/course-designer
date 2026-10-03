'use strict';
/**
 * image-text-check.service.js — 配图出图后查「图里有没有画出字」，有字自动重画一次（2026-10-02 老师拍板「要做」）
 *
 * 为什么：零文字铁律 + 出图前消毒（image-prompt-sanitize）管住了提示词，但出图模型仍会自己往标牌 / 卡片 / 气泡 / 屏幕上画字——
 *   FDE 第 1 节成品：S1「技能」、S6「WONT」、S8「Skill」、S9「PFITRIIII」、S10「WOCK / EWOCK / PREET」。提示词端已无可删，只能出图后看图。
 *
 * 规则（唯一实现；服务端出图卡点 v2:generatePptPageCandidates 调 checkAndRedraw）：
 *   ① 只查文生图（代码渲染的流程图本来就要有中文字，不查）。
 *   ② 视觉模型只回答一件事：画面里有没有被画出来的文字（汉字 / 拼音 / 英文字母或单词——含拼错的似是而非词 / 数字 / 标签上的字）；
 *      角落里「AI生成」类合规水印、示意文字的灰色横线、✓ 勾、图标不算。
 *   ③ 有字 → 带「上一张画出了『…』，这次所有标牌 / 卡片 / 屏幕 / 纸张 / 气泡画成空白或纯图形」重画一次，重画的图再查一次：
 *      没字 → 用重画的；还有字 → 选字少的那张，并标 stillText（批量运行单记一条提醒，老师可改提示词后单页重画）。
 *   ④ 全程 best-effort：没配视觉模型 / 调用失败 / 返回看不懂 → 当作没查（checked:false），用原图，绝不阻断出图。
 *   ⑤ 费用：每张图多 1 次视觉调用；有字的图再多 1 张出图 + 1 次视觉调用。环境变量 YUKE_IMAGE_TEXT_CHECK=0 可整体关闭。
 */

const TEXT_CHECK_SYS = [
  '你是课件配图质检员，只检查一件事：画面里有没有被画出来的文字。',
  '只输出 JSON：{"hasText":true或false,"texts":["看到的字，最多5条，每条≤12字"]}',
  '算文字：任何汉字、拼音、英文字母或单词（包括拼错的、似是而非的，如 WONT、PFITRIIII）、数字或百分比、标牌 / 卡片 / 气泡 / 屏幕 / 纸面上能辨认的字符。',
  '不算文字：画面角落里「AI生成」之类的合规水印；示意文字的灰色横线；✓ 勾选符号、箭头、图标、纯装饰线条与色块。',
].join('\n');

function enabled(env = process.env) { return String(env.YUKE_IMAGE_TEXT_CHECK || '').trim() !== '0'; }

/** 解析视觉模型回答；看不懂 → null（当作没查） */
function parseTextCheck(raw) {
  const s = String(raw || '');
  const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let o; try { o = JSON.parse(s.slice(a, b + 1)); } catch { return null; }
  if (!o || typeof o.hasText !== 'boolean') return null;
  const texts = (Array.isArray(o.texts) ? o.texts : []).map((t) => String(t == null ? '' : t).trim().slice(0, 12))
    .filter((t) => t && !/^AI\s*生成$/i.test(t)).slice(0, 5);
  return { hasText: o.hasText && (texts.length > 0 || !Array.isArray(o.texts)), texts };
}

function redrawHint(texts) {
  const seen = (Array.isArray(texts) ? texts : []).filter(Boolean).slice(0, 5);
  return `【重画要求】上一张图里画出了文字${seen.length ? `「${seen.join('、')}」` : ''}。这一次画面里任何物体上都不能出现字母、单词、数字或汉字：标牌、卡片、便签、气泡、屏幕、纸张一律画成空白，或用纯图形 / 图标代替。`;
}

/** 查一张图：{ checked, hasText, texts, error? } */
async function checkImageForText(imagePath, { aiClient, fs = require('fs') } = {}) {
  try {
    if (!aiClient || typeof aiClient.chatVision !== 'function') return { checked: false, hasText: false, texts: [], error: '未配置视觉模型' };
    if (!imagePath || !fs.existsSync(imagePath)) return { checked: false, hasText: false, texts: [], error: '图片文件不存在' };
    const fmt = /\.jpe?g$/i.test(imagePath) ? 'jpeg' : (/\.webp$/i.test(imagePath) ? 'webp' : 'png');
    const raw = await aiClient.chatVision({ systemPrompt: TEXT_CHECK_SYS, userPrompt: '检查这张配图。', imageData: fs.readFileSync(imagePath).toString('base64'), imageFormat: fmt, temperature: 0, maxTokens: 200 });
    const r = parseTextCheck(raw);
    if (!r) return { checked: false, hasText: false, texts: [], error: '视觉模型回答无法解析' };
    return { checked: true, hasText: r.hasText, texts: r.texts };
  } catch (e) {
    return { checked: false, hasText: false, texts: [], error: String((e && e.message) || e).slice(0, 200) };
  }
}

/**
 * 编排（纯逻辑，门禁可直接喂假 check / redraw）：
 * @param {{ selected: object, check: (img) => Promise<{checked,hasText,texts}>, redraw: (hint) => Promise<object|null> }} p
 * @returns {Promise<{ selected: object, textCheck: object }>}
 */
async function checkAndRedraw({ selected, check, redraw }) {
  const textCheck = { checked: false, hadText: false, texts: [], retried: false, stillText: false, textsAfter: [] };
  if (!selected || selected.isDiagram) return { selected, textCheck };
  const first = await check(selected).catch(() => ({ checked: false }));
  textCheck.checked = Boolean(first && first.checked);
  if (!textCheck.checked || !first.hasText) return { selected, textCheck };
  textCheck.hadText = true; textCheck.texts = first.texts || [];
  let again = null;
  try { again = await redraw(redrawHint(textCheck.texts)); } catch { again = null; }
  if (!again) { textCheck.stillText = true; return { selected, textCheck }; }
  textCheck.retried = true;
  const second = await check(again).catch(() => ({ checked: false }));
  if (second && second.checked && !second.hasText) return { selected: again, textCheck };
  textCheck.stillText = Boolean(second && second.checked);
  textCheck.textsAfter = (second && second.texts) || [];
  // 重画后还有字（或没查成）：选字少的那张；一样多用重画的（带了去字要求）
  const keepFirst = textCheck.stillText && (textCheck.textsAfter.length > textCheck.texts.length);
  return { selected: keepFirst ? selected : again, textCheck };
}

/** 视觉客户端：与 OCR（v2:readImageOcr）同一条路（provider-config），取不到返回 null */
async function visionClientFor(db) {
  try {
    const { resolveProviderConfig, createAiClientByConfig } = require('../api/provider-config');
    const config = await resolveProviderConfig({ payload: {}, db });
    if (!config || !config.apiKey || !config.endpointId) return null;
    const c = createAiClientByConfig(config);
    return c && typeof c.chatVision === 'function' ? c : null;
  } catch { return null; }
}

module.exports = { TEXT_CHECK_SYS, enabled, parseTextCheck, redrawHint, checkImageForText, checkAndRedraw, visionClientFor };
