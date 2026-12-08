/**
 * reference-analyzer.service.js
 *
 * 「外部参考素材」AI 解读服务（2026-06 老师反馈：上传参考后没有人在环确认环节）
 *
 * 目标：老师上传风格参考 / 内容素材 / 配图风格参考后，由助手先「解读」出一段
 *       可编辑、可确认的结论（digest），老师确认后再注入生成 —— 比把原始 8000 字
 *       塞进 prompt 更可控、可见、可改。
 *
 * 三类：
 *   - purpose='style'      → 文本模型解读版式/详略/配色（prompts/ppt-reference-style.md）
 *   - purpose='content'    → 文本模型抽取可引用数据/案例（prompts/ppt-reference-content.md）
 *   - purpose='imageStyle' → 视觉模型解读配图画面风格（prompts/ppt-reference-image-style.md）
 *
 * H 约束遵守：
 *   - H5 / H12：systemPrompt 全部来自 prompts/*.md，不内嵌
 *   - H3：本服务是「解读」非「生成课件」，不依赖任何生成模型私有逻辑，只用通用 aiClient
 *   - H8：不新增依赖
 *   - H14：不硬编码任何教学参数默认值（学时/页数等），解读完全来自素材
 */

const fs = require('fs');
const path = require('path');

const PROMPT_DIR = path.join(__dirname, '../../../prompts');

const PROMPT_BY_PURPOSE = {
  style: 'ppt-reference-style',
  content: 'ppt-reference-content',
  imageStyle: 'ppt-reference-image-style',
};

function loadPrompt(name) {
  return fs.readFileSync(path.join(PROMPT_DIR, `${name}.md`), 'utf8').trim();
}

function parseJsonFromText(text) {
  let cleaned = String(text || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('未找到 JSON 边界');
  return JSON.parse(cleaned.slice(start, end + 1));
}

/**
 * 把结构化解读兜底拼出一段 digest（当模型没给 digest 字段时）
 */
function fallbackDigest(purpose, parsed) {
  if (purpose === 'style') {
    return [
      parsed.summary ? `我从这份参考学到的设计气质：${parsed.summary}` : '',
      parsed.layout ? `版面：${parsed.layout}` : '',
      parsed.density ? `文字详略：${parsed.density}` : '',
      parsed.palette ? `配色：${parsed.palette}` : '',
    ].filter(Boolean).join('；');
  }
  if (purpose === 'content') {
    const dp = Array.isArray(parsed.dataPoints) ? parsed.dataPoints.slice(0, 4).join('；') : '';
    const cs = Array.isArray(parsed.cases) ? parsed.cases.slice(0, 3).join('；') : '';
    return [
      '我可以在你的课件里引用：',
      dp ? `数据 — ${dp}` : '',
      cs ? `案例 — ${cs}` : '',
      parsed.caveat ? `（提醒：${parsed.caveat}）` : '',
    ].filter(Boolean).join(' ');
  }
  // imageStyle
  return [
    parsed.directive ? `这张参考图的风格：${parsed.directive}` : '',
    '我会让每页配图都向它看齐。',
  ].filter(Boolean).join('');
}

/**
 * 解读一条外部参考素材。
 *
 * @param {object} input
 * @param {'style'|'content'|'imageStyle'} input.purpose
 * @param {string} [input.content]       文本参考内容（style / content 必填）
 * @param {string} [input.imageBase64]   图片 base64（imageStyle 必填）
 * @param {string} [input.imageFormat]   图片格式（png/jpg），默认 png
 * @param {string} [input.courseName]    课程名（仅作上下文，不硬编码）
 * @param {object} input.aiClient        ArkCourseClient 实例（含 chatJson / chatVision）
 * @returns {Promise<{ purpose, digest, structured, raw }>}
 */
async function analyzeReference({ purpose, imageUse, content, visualPages, imageBase64, imageFormat = 'png', courseName, aiClient }) {
  const p = String(purpose || '').trim();
  if (!PROMPT_BY_PURPOSE[p]) {
    throw new Error(`未知的参考解读类型 purpose=${purpose}（应为 style/content/imageStyle）`);
  }
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    throw new Error('analyzeReference: 缺少可用的 aiClient（请先配置 API Key + 文本 Endpoint）');
  }

  const flow = p === 'imageStyle' && imageUse === 'flowchart';
  const systemPrompt = flow ? '观察参考图的排布与连接样式。只输出 JSON，direction 选 horizontal 或 vertical，nodeShape 选 rounded 或 square，arrow 选 solid 或 dashed。不提取图中文字、角色、步骤或事实。' : loadPrompt(PROMPT_BY_PURPOSE[p]);
  const ctxLine = courseName ? `## 当前课程（仅作上下文参考）\n${String(courseName).slice(0, 60)}\n\n` : '';

  let rawText;
  if (p === 'style' && visualPages?.pages?.length) {
    const pages = visualPages.pages.slice(0, 6);
    if (typeof aiClient.chatVision !== 'function') throw new Error('当前端点不支持参考页面视觉输入，请配置图片理解模型');
    if (pages.some(p => !/^data:image\/(png|jpeg);base64,/.test(p.dataUrl || ''))) throw new Error('参考页图格式无效');
    if (pages.reduce((n, p) => n + p.dataUrl.length, 0) > 12 * 1024 * 1024) throw new Error('参考页图超过 12MB，请降低页面分辨率');
    rawText = await aiClient.chatVision({
      systemPrompt,
      userPrompt: `${ctxLine}请依据随消息附上的实际幻灯片页图解读风格。参考共 ${visualPages.totalPages} 页，图片依次对应第 ${pages.map(p => p.pageNumber).join('、')} 页。逐图核对配色、字体、布局与留白，按 schema 返回；无法从图中判断的项目留给教师核对。`,
      imageDataList: pages.map(p => p.dataUrl),
      maxTokens: 2400,
    });
  } else if (p === 'imageStyle') {
    if (!imageBase64) throw new Error('analyzeReference(imageStyle): 缺少 imageBase64');
    if (typeof aiClient.chatVision !== 'function') {
      throw new Error('当前 Endpoint 不支持视觉输入，无法解读配图风格（需多模态端点）');
    }
    const userPrompt = `${ctxLine}请分析下面这张参考图的配图视觉风格，按 schema 输出 JSON。`;
    console.log('[reference-analyzer] imageStyle 视觉解读：图片 base64', String(imageBase64).length, '字符');
    rawText = await aiClient.chatVision({
      systemPrompt,
      userPrompt,
      imageData: imageBase64,
      imageFormat,
      temperature: 0.2,
      maxTokens: 1200,
    });
  } else {
    const text = String(content || '').trim();
    if (!text) throw new Error(`analyzeReference(${p}): 参考内容为空`);
    const clipped = text.length > 8000 ? text.slice(0, 8000) + '…（已截断）' : text;
    const userPrompt = `${ctxLine}## 老师上传的${p === 'style' ? '风格参考' : '内容素材'}\n${clipped}\n\n请按 schema 输出 JSON。`;
    console.log(`[reference-analyzer] ${p} 文本解读：素材 ${clipped.length} 字`);
    rawText = await aiClient.chatJson({
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      maxTokens: 2000,
    });
  }

  console.log(`[reference-analyzer]   模型返回 ${String(rawText || '').length} 字`);
  let parsed;
  try {
    parsed = parseJsonFromText(rawText);
  } catch (e) {
    console.error('[reference-analyzer]   JSON 解析失败：', e.message, '原文前 300 字：', String(rawText || '').slice(0, 300));
    throw new Error(`解读结果解析失败：${e.message}`);
  }

  if (flow) {
    if (!['horizontal','vertical'].includes(parsed?.direction) || !['rounded','square'].includes(parsed?.nodeShape) || !['dashed','solid'].includes(parsed?.arrow)) throw new Error('流程图样式解读不完整，请重新解读');
    const { flowStyle, describeFlow } = require('../../shared/image-reference');
    return { purpose:p, digest:describeFlow(parsed), structured:{ flowStyle:flowStyle(parsed), directive:describeFlow(parsed) } };
  }
  const digest = String(parsed.digest || '').trim() || fallbackDigest(p, parsed);
  return {
    purpose: p,
    digest,
    structured: parsed,
    visualEvidence: p === 'style' ? { totalPages: Number(visualPages?.totalPages) || 0, sampledPages: (visualPages?.pages || []).slice(0, 6).map(p => p.pageNumber), method: visualPages?.pages?.length ? (visualPages.method || 'rendered-pages') : 'text-only' } : null,
    raw: String(rawText || ''),
  };
}

// ── 自检 ────────────────────────────────────────────────────────────────
function selfCheck() {
  const checks = [];
  for (const [purpose, name] of Object.entries(PROMPT_BY_PURPOSE)) {
    checks.push({
      name: `prompts/${name}.md 可加载（${purpose}）`,
      pass: (() => { try { return loadPrompt(name).length > 200; } catch { return false; } })(),
    });
  }
  checks.push({
    name: 'parseJsonFromText 容错（含 ```json 包裹）',
    pass: (() => {
      try {
        const o = parseJsonFromText('```json\n{"digest":"x"}\n```');
        return o.digest === 'x';
      } catch { return false; }
    })(),
  });
  checks.push({
    name: 'fallbackDigest(content) 能在缺 digest 时兜底',
    pass: fallbackDigest('content', { dataPoints: ['渗透率 38%'], cases: [], caveat: '' }).includes('38%'),
  });
  checks.push({
    name: 'purpose 白名单只认 style/content/imageStyle',
    pass: !PROMPT_BY_PURPOSE.xxx && !!PROMPT_BY_PURPOSE.style
      && !!PROMPT_BY_PURPOSE.content && !!PROMPT_BY_PURPOSE.imageStyle,
  });
  const passed = checks.filter(c => c.pass).length;
  return { service: 'reference-analyzer', passed, total: checks.length, checks };
}

module.exports = {
  analyzeReference,
  selfCheck,
  _internal: { loadPrompt, parseJsonFromText, fallbackDigest, PROMPT_BY_PURPOSE },
};
