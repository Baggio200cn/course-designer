const fs = require('fs');
const path = require('path');
const { postJsonWithRetry, downloadWithTimeout } = require('../api/request-utils');

const MIN_IMAGE_PIXELS = 3686400;
const SIZE_PRESETS = [
  { width: 2560, height: 1440, ratio: 16 / 9 },
  { width: 2304, height: 1728, ratio: 4 / 3 },
  { width: 2048, height: 2048, ratio: 1 },
  { width: 1728, height: 2304, ratio: 3 / 4 },
  { width: 1440, height: 2560, ratio: 9 / 16 }
];

function sanitizeFileName(value) {
  return String(value || 'image')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 80);
}

function normalizeImageResponse(payload) {
  const dataItem = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (dataItem?.url) {
    return { imageUrl: dataItem.url, imageBase64: null };
  }
  if (dataItem?.b64_json) {
    return { imageUrl: null, imageBase64: dataItem.b64_json };
  }

  const content = payload?.choices?.[0]?.message?.content || '';
  const urlMatch = String(content).match(/https?:\/\/\S+/i);
  if (urlMatch) {
    return { imageUrl: urlMatch[0], imageBase64: null };
  }

  return { imageUrl: null, imageBase64: null };
}

async function postJson(url, apiKey, body, retries = 2, expectedProvider = 'ark') {
  return postJsonWithRetry(url, apiKey, body, { retries, expectedProvider });
}

function roundUpToStep(value, step = 64) {
  return Math.ceil(Number(value || 0) / step) * step;
}

function upscaleImageSize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '';
  const ratio = width / height;
  const preset = SIZE_PRESETS
    .slice()
    .sort((a, b) => Math.abs(a.ratio - ratio) - Math.abs(b.ratio - ratio))[0];

  if (preset && Math.abs(preset.ratio - ratio) <= 0.18 && preset.width >= width && preset.height >= height) {
    return `${preset.width}x${preset.height}`;
  }

  const scale = Math.sqrt(MIN_IMAGE_PIXELS / (width * height));
  const nextWidth = Math.min(4096, roundUpToStep(width * scale));
  const nextHeight = Math.min(4096, roundUpToStep(height * scale));
  if (nextWidth * nextHeight < MIN_IMAGE_PIXELS) {
    if (nextWidth <= nextHeight) {
      return `${Math.min(4096, roundUpToStep(nextWidth * 1.1))}x${nextHeight}`;
    }
    return `${nextWidth}x${Math.min(4096, roundUpToStep(nextHeight * 1.1))}`;
  }
  return `${nextWidth}x${nextHeight}`;
}

function normalizeImageSize(sizeInput) {
  const raw = String(sizeInput || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d+)\s*x\s*(\d+)$/i);
  if (!match) return '';
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '';
  if (width < 1024 || height < 1024) return '';
  if (width > 4096 || height > 4096) return '';
  if (width * height < MIN_IMAGE_PIXELS) {
    return upscaleImageSize(width, height);
  }
  return `${width}x${height}`;
}

function normalizeImageGenerationError(error, endpointId, model) {
  const message = String(error?.message || '').trim();
  if (!message) return error;
  if (message.includes('image generation is only supported by certain models')) {
    return new Error(`当前图片 Endpoint 不支持图像生成：${endpointId}。请在 API 配置里为 ${model} 填写可用的图片生成 Endpoint。`);
  }
  if (/parameter [`'"]?size[`'"]?.*not valid|image size must be at least\s*(\d+)\s*pixels/i.test(message)) {
    return new Error(`图片生成失败：当前图片尺寸不符合接口要求。系统已切换到更大的默认尺寸，请重试；如果仍失败，请检查图片 Endpoint 是否限制固定尺寸。详情：${message}`);
  }
  return error;
}

// 老师反馈(吕老师视频0506)：文生图（seedream）渲染中文必出乱码（思维导图/知识结构图里全是似字非字）。
//   单一卡点：对每条出图 prompt 强制追加"纯画面·禁止任何文字"硬约束，并剥离 prompt 里"思维导图/图表/表格/标签"
//   这类会诱导模型画字的词。知识内容由 PPT 真实文本框 / HTML 信息图承载，不烧进图。
const NO_TEXT_DIRECTIVE = ' 。【硬性出图要求】画面为纯实景或纯插画，严禁出现任何文字、汉字、字母、数字、标签、表格、思维导图、流程图、信息图、图表、水印或 logo（strictly no text, no words, no Chinese characters, no letters, no numbers, no labels, no tables, no charts, no diagrams, no infographic, no mind map, no watermark, no logo）。';
function enforceNoTextInImage(prompt) {
  let p = String(prompt || '').trim();
  // 剥离会诱导模型画文字的词，避免"画一张含 XX/YY 的思维导图"这类提示
  p = p.replace(/思维导图|知识导图|知识结构图|结构图|流程图|信息图|关系图|架构图|柱状图|饼图|折线图|数据可视化|可视化图表|图表|表格|文字标注|文字标签|标题文字|讲解叠加|层级表/g, '相关教学场景实景');
  if (/严禁出现任何文字|strictly no text/i.test(p)) return p; // 已含约束则不重复
  return p + NO_TEXT_DIRECTIVE;
}

class ImageGeneratorService {
  constructor(db, appRef) {
    this.db = db;
    this.app = appRef;
    this.baseURL = 'https://ark.cn-beijing.volces.com/api/v3';
  }

  async getEndpointByModel(model) {
    const modelName = model || 'seedream';
    const aliases = {
      seedream: ['ark_endpoint_structure_image', 'ark_endpoint_seedream', 'ark_endpoint_glm'],
      doubao_image: ['ark_endpoint_generic_image', 'ark_endpoint_doubao_image', 'ark_endpoint_doubao']
    };
    const configured = await this.db.getApiKey('ark_endpoint_image');
    if (configured) return configured;
    const aliasKeys = aliases[modelName] || [];
    for (const key of aliasKeys) {
      const value = await this.db.getApiKey(key);
      if (value) return value;
    }

    return (
      await this.db.getApiKey(`ark_endpoint_${modelName}_image`) ||
      await this.db.getApiKey(`ark_endpoint_${modelName}`) ||
      await this.db.getApiKey('ark_endpoint') ||
      null
    );
  }

  async getApiKey() {
    return await this.db.getApiKey('ark');
  }

  async saveImageToDisk({ imageUrl, imageBase64, prompt, model, sceneType, notebookId }) {
    // 2026-08-05 老师反馈「不要总是自动存储在 C 盘，造成 C 盘压力过大」：
    //   配图是 C 盘压力的真正大头（23 节课的图很可观），让它跟随老师自选的工作目录。
    //   读不到设置时回落原 userData 路径（零回归：老数据仍在原处可读）。
    let outputDir;
    try {
      const ws = require('./workspace-dir.service');
      const root = await ws.getRoot(this.db);
      // 2026-08-23 老师复盘暴露：配图原先落在存放根目录下的 _生成图片（根目录一换就串课）——改为按课程分目录
      //   <root>/<课程名>/_生成图片；拿不到课程名时回落根目录（零回归）
      let courseSeg = '';
      try { const nb = notebookId && this.db && typeof this.db.getNotebookById === 'function' ? await this.db.getNotebookById(Number(notebookId)) : null; if (nb && nb.name) courseSeg = String(nb.name).replace(/[\\/:*?"<>|\r\n]/g, '_').trim(); } catch (_) { courseSeg = ''; }
      outputDir = courseSeg ? path.join(root, courseSeg, '_生成图片') : path.join(root, '_生成图片');
    } catch (_) {
      outputDir = path.join(this.app.getPath('userData'), 'generated-images');
    }
    fs.mkdirSync(outputDir, { recursive: true });
    const stamp = Date.now();
    const baseName = sanitizeFileName(`${sceneType}-${stamp}-${require('crypto').randomUUID()}-${model}`);
    const filePath = path.join(outputDir, `${baseName}.png`);

    if (imageBase64) {
      fs.writeFileSync(filePath, Buffer.from(imageBase64, 'base64'));
      return { filePath, sourceUrl: null };
    }

    if (imageUrl) {
      try {
        // 2026-09-19：带超时的下载（裸 fetch 无时限，夜跑配图单曾在这里卡死 9 小时）
        const response = await downloadWithTimeout(imageUrl, { timeoutMs: 60000, retries: 2 });
        if (!response.ok) {
          return { filePath: '', sourceUrl: imageUrl, downloadError: `Download image failed (${response.status})` };
        }
        fs.writeFileSync(filePath, response.buffer);
        return { filePath, sourceUrl: imageUrl, downloadError: null };
      } catch (error) {
        return {
          filePath: '',
          sourceUrl: imageUrl,
          downloadError: String(error?.message || 'Download image failed')
        };
      }
    }

    throw new Error(`No image returned for prompt: ${String(prompt || '').slice(0, 80)}`);
  }

  async generateImage({ promptFinal, model, sceneType, notebookId, taskId, size, referenceImage, retries = 2, onlyProvider }) {
    const provider = await require('../api/provider-selection').selectedProvider(this.db);
    if (onlyProvider && provider !== onlyProvider) throw new Error('当前图片服务商与本任务要求不符，请配置 ' + onlyProvider + ' 后再生成。');
    const isMoma = provider === 'moma';
    const apiKey = isMoma ? await this.db.getApiKey('moma') : await this.getApiKey();
    if (!apiKey) {
      throw new Error(`请先配置 ${isMoma ? 'MoMA' : 'Ark'} API Key`);
    }
    const endpointId = isMoma ? await this.db.getApiKey('moma_model_image') : await this.getEndpointByModel(model);
    const baseURL = isMoma ? require('../api/moma-config').MOMA_BASE_URL : this.baseURL;
    if (!endpointId) {
      throw new Error(`请先配置 ${isMoma ? 'MoMA 图片模型' : 'Ark 图片端点'}`);
    }

    let response;
    try {
      // 2026-06-10 修「配图全失败」：端点模型升级到 doubao-seedream-4.5，要求 ≥3,686,400 像素。
      //   旧兜底 1792x1024(=1,835,008) 低于下限 → InvalidParameter 全军覆没。
      //   非结构化默认改 2560x1440(=3,686,400, 16:9, 已真机验证可出图)；结构化 2048x2048(=4,194,304) 本就达标。
      const normalizedSize = normalizeImageSize(size) || (sceneType === 'structured' ? '2048x2048' : '2560x1440');
      const body = {
        model: endpointId,
        // 老师反馈(吕老师视频0506)：seedream 文生图无法正确渲染中文 → 思维导图/知识结构图里全是乱码假字。
        //   根因：文生图模型是"画像素"不是"渲染字体"，中文必然乱码。
        //   彻底修法（单一卡点）：所有 T2I 出图一律强制"纯画面、禁止任何文字"，文字内容交给 PPT 真实文本框 / HTML 渲染。
        prompt: enforceNoTextInImage(String(promptFinal || '').trim())
      };
      if (isMoma && endpointId === 'seedream-5.0-lite') {
        Object.assign(body, { style: 'vivid', size: '2K', quality: 'standard', n: 1 });
      } else if (normalizedSize) {
        body.size = normalizedSize;
      }
      // ── 2026-08-10 图生图（老师批准）：seedream 4.x 的 images/generations 原生支持
      //    image 参数（参考图）。同一端点、无新依赖：不支持该参数的旧端点会报 400，
      //    捕获后去掉 image 重试一次回退纯文生图——参考图永远不该让配图整体失败。
      let refDataUri = '';
      if (referenceImage && (referenceImage.filePath || referenceImage.base64)) {
        try {
          const b64 = referenceImage.base64
            || fs.readFileSync(referenceImage.filePath).toString('base64');
          const ext = String(referenceImage.filePath || '').toLowerCase();
          const mime = ext.endsWith('.jpg') || ext.endsWith('.jpeg') ? 'image/jpeg'
            : ext.endsWith('.webp') ? 'image/webp' : 'image/png';
          refDataUri = `data:${mime};base64,${b64}`;
          body.image = refDataUri;
          // 2026-08-11 模仿强度增强（老师方案A配套）→ 2026-08-14 内容隔离升级：
          //   老师实测"严格参照"导致内容泄漏——参考图里的 MEMORY ENGINE 装置、数据面板、
          //   英文标题被原样搬进厨房场景。风格迁移必须与内容隔离：只学画法，不搬物体。
          body.prompt += referenceImage.purpose==='edit' ? '\n以输入原图为编辑对象，保留老师没有要求修改的对象、画风和构图。' : '\n画风参照参考图：只学习其线条、配色、笔触与质感。'
            + '但画面内容只能来自上文的场景描述——严禁把参考图中的任何物体、装置、图标、'
            + '文字、标题、数据面板搬进画面；参考图里出现的文字元素一律不得出现在生成图中。';
        } catch (refErr) {
          if (referenceImage.purpose==='edit') throw refErr;
          console.warn('[image-gen] 参考图读取失败，回退纯文生图：' + refErr.message);
        }
      }
      try {
        response = await postJson(`${baseURL}/images/generations`, apiKey, body, 0, provider);
      } catch (imgErr) {
        if (referenceImage?.purpose!=='edit' && refDataUri && /\b400\b/.test(String(imgErr.message)) && /(?:unsupported|not supported|不支持).{0,30}(?:reference|image|参考图)|(?:reference|image|参考图).{0,30}(?:unsupported|not supported|不支持)/i.test(String(imgErr.message))) {
          console.warn('[image-gen] 带参考图请求失败（' + String(imgErr.message || '').slice(0, 120)
            + '），去掉参考图回退纯文生图重试一次');
          delete body.image;
          response = await postJson(`${baseURL}/images/generations`, apiKey, body, 0, provider);
        } else {
          throw imgErr;
        }
      }
    } catch (error) {
      throw normalizeImageGenerationError(error, endpointId, model);
    }

    const parsed = normalizeImageResponse(response);
    const saved = await this.saveImageToDisk({
      imageUrl: parsed.imageUrl,
      imageBase64: parsed.imageBase64,
      prompt: promptFinal,
      model,
      sceneType,
      notebookId
    });

    const resource = saved.filePath
      ? await (async () => {
        const stat = fs.statSync(saved.filePath);
        return await this.db.createResource({
          notebookId: notebookId || null,
          originalName: path.basename(saved.filePath),
          name: path.basename(saved.filePath),
          sourcePath: saved.sourceUrl || null,
          storagePath: saved.filePath,
          type: 'image',
          size: stat.size,
          tags: ['AI生成', model || 'unknown', sceneType || 'generic'],
          stage: sceneType === 'schedule' ? 'schedule' : sceneType === 'structured' ? 'framework' : 'ppt',
          category: sceneType === 'structured' ? '信息图' : '教学插图'
        });
      })()
      : null;

    return {
      taskId,
      provider,
      model,
      endpointId,
      sceneType,
      promptFinal,
      size: normalizeImageSize(size) || (sceneType === 'structured' ? '2048x2048' : null),
      imagePath: saved.filePath || '',
      imageUrl: saved.sourceUrl || null,
      resourceId: resource?.id || null,
      downloadError: saved.downloadError || null,
      createdAt: new Date().toISOString()
    };
  }

  /**
   * 内容图渲染（吕老师视频0506 根治）：结构化 diagram 数据 → 真实字体 HTML/SVG → PNG。
   *   不调文生图，中文 100% 清晰、零乱码。返回结构与 generateImage 对齐，便于 PPT 管线统一消费。
   * @param {Object} p { diagram, renderHtmlToPngBuffer(注入Electron离屏渲染), notebookId, taskId, sceneType }
   */
  async renderDiagram({ diagram, courseTheme, flowStyle, renderHtmlToPngBuffer, notebookId, taskId, sceneType = 'ppt' }) {
    if (typeof renderHtmlToPngBuffer !== 'function') {
      throw new Error('renderDiagram: 未注入 renderHtmlToPngBuffer（Electron 离屏渲染），无法渲染内容图');
    }
    const { buildDiagramHtml } = require('./diagram-renderer.service');
    // 2026-10-01 老师拍板 E：课件页（ppt）流程图不画自带标题（页顶已有标题条），并按内容高度渲染——
    //   原来固定 1280×840，4 步流程只占上 60%，下方大片留白；renderHtmlToPngBuffer 取 max(给定高度, 内容高度)，给一个很小的下限即按内容裁。
    const isPpt = sceneType === 'ppt';
    const html = buildDiagramHtml(diagram, { showTitle: !isPpt, courseTheme, flowStyle });
    const pngBuffer = await renderHtmlToPngBuffer(html, 1280, isPpt ? 240 : 840);
    const saved = await this.saveImageToDisk({
      imageBase64: Buffer.from(pngBuffer).toString('base64'),
      prompt: `[内容图] ${diagram?.title || diagram?.center || diagram?.diagramType || ''}`,
      model: 'diagram-render',
      sceneType,
      notebookId
    });
    const resource = saved.filePath
      ? await (async () => {
        const stat = fs.statSync(saved.filePath);
        return await this.db.createResource({
          notebookId: notebookId || null,
          originalName: path.basename(saved.filePath),
          name: path.basename(saved.filePath),
          sourcePath: null,
          storagePath: saved.filePath,
          type: 'image',
          size: stat.size,
          tags: ['代码渲染', '内容图', String(diagram?.diagramType || 'diagram')],
          stage: 'ppt',
          category: '内容图'
        });
      })()
      : null;
    return {
      taskId,
      model: 'diagram-render',
      sceneType,
      promptFinal: `[内容图渲染:${diagram?.diagramType || 'diagram'}]`,
      imagePath: saved.filePath || '',
      imageUrl: null,
      resourceId: resource?.id || null,
      downloadError: saved.downloadError || null,
      isDiagram: true,
      createdAt: new Date().toISOString()
    };
  }
}

module.exports = {
  ImageGeneratorService,
  normalizeImageSize,
  enforceNoTextInImage,   // 老师反馈(吕老师视频0506)：导出供门禁断言"出图禁文字"
  NO_TEXT_DIRECTIVE       // 2026-10-01：verify-image-prompt-sanitize 断言消毒后末尾仍是这条硬约束
};
