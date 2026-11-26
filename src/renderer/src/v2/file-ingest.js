/**
 * file-ingest.js — 素材文件读取的**唯一实现**（2026-08-07 抽取）
 *
 * ── 为什么必须抽出来 ──────────────────────────────────────────────────
 *   2026-08-06 我在建课弹窗的上传器里补了 xlsx / html / 图片支持，
 *   但 ⓪ 阶段的 MaterialStage 是**另一份独立实现**，没跟上 →
 *   老师在备课空间传 .xlsx 和 .html 直接失败。
 *   这正是 Phase-9 经验 1（同名副本多处定义，改一处漏一处）的第二次复现。
 *   现在两处共用本模块，再加格式只改这里。
 *
 * ── accept 属性为什么留空 ──────────────────────────────────────────────
 *   老师原话：「既然上传文件可以兼容所有，为什么上传时还有选一下'全文件'？」
 *   带 accept 的文件选择框会把不在白名单里的文件灰掉，老师必须手动切到"所有文件"
 *   才看得见自己的资料。所以**不设 accept**，不认识的格式在读取时给明确错误，
 *   而不是在选择时就把文件藏起来。
 */

// 2026-08-10 Sprint C12 数据血缘：解析器版本号随素材落库——单机版没有云端重传兜底，
//   不知道哪些素材是旧解析器读的，解析器就永远不敢升级。改动任何解析逻辑时 +1 此号。
const PARSER_VERSION = '2026-11-26.1';

// 2026-08-27 B7（审计🟡②）：素材内容指纹——FNV-1a 32 位（确定性、零依赖、够去重语义）。
//   同名同 hash=同一份；同名异 hash=老师更新了材料 → 明示下游产物基于旧版。
function contentHashOf(text) {
  let h = 0x811c9dc5;
  const t = String(text || '');
  for (let i = 0; i < t.length; i += 1) { h ^= t.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
  return ('0000000' + h.toString(16)).slice(-8);
}

const TEXT_EXT = ['txt', 'md', 'csv', 'json', 'html', 'htm', 'xml', 'log'];
const MARKUP_EXT = ['html', 'htm', 'xml'];
const IMG_EXT = ['png', 'jpg', 'jpeg', 'webp'];

const SUPPORT_HINT = [
  '当前支持：',
  '· 文档：.docx / .pdf / .ppt / .pptx / .epub（电子教材）',
  '· 表格：.xlsx / .xls / .csv',
  '· 文本：.txt / .md / .json / .html / .xml',
  '· 图片：.png / .jpg / .webp（AI 识别文字）',
  '',
  '（.doc 老格式请先另存为 .docx）',
].join(String.fromCharCode(10));

function stripMarkup(raw) {
  // 老师常把课表/总览存成网页（如「36次课标题总览.html」），去标签取正文
  return String(raw || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*\n+/g, '\n')
    .trim();
}

function extOf(name) {
  return (String(name || '').split('.').pop() || '').toLowerCase();
}

/** 扩展名 → 主进程解析器。所有入口（base64 / 磁盘路径）共用这一张分发表。 */
function pickParser(ext, api) {
  return ext === 'pdf' ? api?.readPdfContent
    : ['ppt', 'pptx'].includes(ext) ? api?.readPptxContent
      : ext === 'docx' ? api?.readDocxContent
        : ext === 'epub' ? api?.readEpubContent   // 2026-08-10 C9：电子教材基本格式
          : (ext === 'xlsx' || ext === 'xls') ? api?.readXlsxContent
            : IMG_EXT.includes(ext) ? api?.readImageContent : null;
}

/**
 * parseBase64ToText — 按扩展名把 base64 内容解析成纯文本（走主进程解析器）。
 * readFileToText 与"课程库外部文件转入素材池"共用这一个分发，不复制第二份。
 */
async function parseBase64ToText(fileName, base64, api, { maxChars = 60000, includeVisualPages = false, contentMode = 'full' } = {}) {
  const ext = extOf(fileName);
  if (TEXT_EXT.includes(ext)) {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    let text = new TextDecoder('utf-8').decode(bytes);
    if (MARKUP_EXT.includes(ext)) text = stripMarkup(text);
    return { ok: true, text };
  }
  const call = pickParser(ext, api);
  if (!call) {
    return { ok: false, error: `不支持 .${ext}${String.fromCharCode(10, 10)}${SUPPORT_HINT}` };
  }
  const r = IMG_EXT.includes(ext)
    ? await call({ base64, filename: fileName })
    : await call({ base64, filename: fileName, maxChars, includeVisualPages, contentMode });
  if (!r?.success) return { ok: false, error: `「${fileName}」解析失败：${r?.error || '未知'}` };
  return { ok: true, text: String(r.data?.text || ''), visualPages: r.data?.visualPages || null, extractionEvidence: r.data?.extractionEvidence || null, visualPreviews: r.data?.visualPreviews || null };
}

/**
 * readFileToText — 把一个 File 读成纯文本。
 * @returns {Promise<{ok:boolean, text?:string, error?:string, skipped?:boolean}>}
 *   ok=false 时 error 是**给老师看的**说明，调用方直接展示即可，不要再自己编措辞。
 */
async function readFileToText(file, api, { maxChars = 60000, includeVisualPages = false, contentMode = 'full', preserveOriginal = false } = {}) {
  if (!file) return { ok: false, error: '空文件' };
  const ext = extOf(file.name);

  // 2026-08-08 老师实测反馈：参考课件 pptx 超 20MB 被拒。
  // 20MB 是"整文件转 base64 走 IPC"的搬运护栏，不是解析能力上限——我们只提取文字，
  // 课件里的图片再大都无关。大文件改传磁盘路径（Electron 的 File 自带 .path），
  // 主进程直接读盘解析，同一条解析链。图片除外：OCR 走视觉 API，超 20MB 仍拒。
  if (file.size > 200 * 1024 * 1024) {
    return { ok: false, error: `「${file.name}」超过 200MB——这不像课程文档，请确认没拖错文件（如视频）` };
  }
  if (IMG_EXT.includes(ext) && file.size > 20 * 1024 * 1024) {
    return { ok: false, error: `「${file.name}」图片超过 20MB，文字识别不支持，请压缩后再传` };
  }

  if (TEXT_EXT.includes(ext)) {
    // 文本类直接读，不绕 base64（大文件省一次编解码）
    let text = await file.text();
    if (MARKUP_EXT.includes(ext)) text = stripMarkup(text);
    return { ok: true, text };
  }

  const call = pickParser(ext, api);
  if (!call) return { ok: false, error: `不支持 .${ext}${String.fromCharCode(10, 10)}${SUPPORT_HINT}` };
  const pl = await fileToParserPayload(file, { preserveOriginal });
  if (!pl.ok) return { ok: false, error: pl.error };
  if (pl.filePath) {
    const r = await call({ filePath: pl.filePath, filename: file.name, maxChars, includeVisualPages, contentMode });
    if (!r?.success) return { ok: false, error: `「${file.name}」解析失败：${r?.error || '未知'}` };
    return { ok: true, text: String(r.data?.text || ''), sourcePath: pl.filePath, visualPages: r.data?.visualPages || null, extractionEvidence: r.data?.extractionEvidence || null, visualPreviews: r.data?.visualPreviews || null };
  }
  const base64 = pl.base64;
  return parseBase64ToText(file.name, base64, api, { maxChars, includeVisualPages, contentMode });
}

/**
 * fileToParserPayload — 把一个 File 变成主进程解析器的取料参数：{ base64 } 或 { filePath }。
 * **全 src/renderer 唯一的整文件转码点**（2026-09-29 老师「大 PPT 参考上传一直不成功」后收口；门禁 verify-ppt-reference-gate 锁定）：
 *   · ≤20MB：FileReader 一次转 base64（不许 reduce(String.fromCharCode) 逐字节拼串——O(n²)，几十 MB 直接卡死浏览器）；
 *   · >20MB：桌面用 Electron File.path；Web 版流式传 /api/upload（货运通道，上限 200MB），拿服务器路径——
 *     base64 膨胀 1.33 倍塞进 JSON 会撞 /api/ipc 的 50MB 请求上限。
 * @returns {Promise<{ok:true, base64?:string, filePath?:string}|{ok:false, error:string}>} error 是给老师看的原话
 */
async function fileToParserPayload(file, { preserveOriginal = false } = {}) {
  if (file.size > 20 * 1024 * 1024 || (preserveOriginal && (file.path || (typeof window !== 'undefined' && window.__YUKE_WEB__)))) {
    let diskPath = String(file.path || '');
    // Web 版（2026-08-24）：浏览器出于安全设计不给磁盘路径 → 把原文件流式传到服务器
    //   （/api/upload 货运通道），拿到服务器路径后走与桌面版完全相同的 filePath 解析链。
    if (!diskPath && typeof window !== 'undefined' && window.__YUKE_WEB__) {
      const base = (window.__YUKE_WEB__ && window.__YUKE_WEB__.base) || '/yuke';
      try {
        const up = await fetch(base + '/api/upload?name=' + encodeURIComponent(file.name), { method: 'POST', credentials: 'include', body: file });
        const uj = await up.json().catch(() => null);
        if (!up.ok || !uj || !uj.path) return { ok: false, error: `「${file.name}」大文件上传失败：${(uj && uj.error) || ('HTTP ' + up.status)}——可重试一次；仍失败请检查网络` };
        diskPath = uj.path;
      } catch (e) {
        return { ok: false, error: `「${file.name}」大文件上传中断：${e.message}——网络波动可重试` };
      }
    }
    if (!diskPath) {
      // 极少数拿不到路径的来源（理论上 Electron 的选择框/拖放都有 path）
      return { ok: false, error: `「${file.name}」超过 20MB 且无法取得磁盘路径，请先压缩或拆分` };
    }
    return { ok: true, filePath: diskPath };
  }
  const base64 = await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
  return { ok: true, base64 };
}

/**
 * expandDataTransfer — 把拖放事件里的东西展开成 File 列表（含**文件夹递归**）。
 *
 * 方案A（老师拍板）：整页都是投放区，丢到哪都进素材池。这里负责"丢进来的是什么都接得住"：
 *   · 散文件 → 原样收
 *   · 文件夹 → webkitGetAsEntry 递归读到底（readEntries 每批最多 100 个，必须循环读空）
 *   · 文件夹里的图片**跳过**并列出名单（此前拍板：批量模式不做 OCR——一个文件夹里
 *     几十张图会把上传卡成幻灯片；需要哪张，老师单独拖那张进来）
 *
 * @returns {Promise<{files: File[], skippedImages: string[]}>}
 */
async function expandDataTransfer(dataTransfer, { includeFolderImages = false } = {}) {
  const files = [];
  const skippedImages = [];
  const fallback = Array.from(dataTransfer?.files || []);

  const readDir = (dirEntry) => new Promise((resolve) => {
    const reader = dirEntry.createReader();
    const all = [];
    const readBatch = () => reader.readEntries((batch) => {
      if (!batch.length) { resolve(all); return; }
      all.push(...batch);
      readBatch();
    }, () => resolve(all));
    readBatch();
  });
  const toFile = (fileEntry) => new Promise((resolve) => fileEntry.file(resolve, () => resolve(null)));

  const walk = async (entry, fromFolder) => {
    if (!entry) return;
    if (entry.isFile) {
      if (fromFolder && !includeFolderImages && IMG_EXT.includes(extOf(entry.name))) { skippedImages.push(entry.name); return; }
      const f = await toFile(entry);
      if (f) {
        if (fromFolder && includeFolderImages) Object.defineProperty(f, 'yukeRelativePath', { value: entry.fullPath.replace(/^\//, '') });
        files.push(f);
      }
    } else if (entry.isDirectory) {
      const children = await readDir(entry);
      for (const child of children) await walk(child, true);
    }
  };

  const items = Array.from(dataTransfer?.items || []);
  const entries = items
    .filter((it) => it.kind === 'file')
    .map((it) => (typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null));
  // ⚠ entries 必须在任何 await 之前一次性取完——DataTransferItem 在事件循环让出后失效
  for (const entry of entries) await walk(entry, false);

  // 兜底：个别环境 webkitGetAsEntry 不可用时退回 dataTransfer.files（拿不到文件夹内容）
  if (!files.length && !skippedImages.length) files.push(...fallback);
  return { files, skippedImages };
}

/**
 * 自动打用途标签。与后端 material-library.service.js 的 KIND_TO_TAGS / NAME_HINTS 同源，
 * 但这里是**上传即标**：老师看到的是已勾好的标签，可以改；而不是空着让系统事后猜。
 * 老师原话：「上传后的文件，机器自动打标签，哪些是全面的，哪些是缺项的一目了然」。
 */
const NAME_RULES = [
  // ⚠ 顺序即优先级，越靠前越先命中。窄规则必须排在宽规则前面。
  //   2026-08-07 实测教训：「《服装产品传播》课程建设报告.docx」曾被最后那条
  //   `/…|报告/` 误判为"举例子"——而它其实是**最权威的边界文件**（六大篇章结构在里面），
  //   同时含每节课的内容描述。误判直接导致讲稿阶段少了一份"讲内容"素材。
  //   → 结论：「报告」这个词太泛，不能单独作为分类依据。
  { re: /课程建设报告|建设报告|说课|课程简介|课程标准|课标/, kind: '课程标准', tags: ['boundary', 'content'] },
  { re: /人才培养|培养方案/, kind: '人才培养方案', tags: ['boundary'] },
  { re: /进程表|教学进程/, kind: '专业教学进程表', tags: ['boundary'] },
  { re: /专业教学标准|^\d{6}/, kind: '国家专业教学标准', tags: ['boundary'] },
  { re: /结构明细|课程结构|课次|总览|大纲/, kind: '专业教学进程表', tags: ['boundary'] },
  { re: /教材|课本|讲义|参考书|教科书/, kind: '教材原文', tags: ['content'] },
  { re: /实训|指导书|操作手册|工艺|规范|标准作业/, kind: '教材原文', tags: ['content'] },
  { re: /课件|教案|ppt|说课稿/i, kind: '其他', tags: ['style'] },
  { re: /成绩|出勤|评价|作品集|问卷|反馈表/, kind: '其他', tags: ['outcome'] },
  // 宽规则垫底：只有前面都没命中时，才按"案例类"处理
  { re: /案例|白皮书|行业报告|研究报告|分析报告|调研|数据/, kind: '其他', tags: ['example'] },
];

function autoClassify(fileName) {
  const n = String(fileName || '');
  for (const r of NAME_RULES) {
    if (r.re.test(n)) return { kind: r.kind, tags: r.tags.slice(), auto: true };
  }
  // 推不出就留空——**宁可让老师补标，也不乱标**。
  // 乱标会把无关素材注进讲稿，直接违反"可溯源、真实性"。
  return { kind: '其他', tags: [], auto: false };
}

/**
 * ingestFiles — 批量读取 + 自动分类。整批处理，单个失败不中断其余。
 * @returns {Promise<{added:Array, failed:Array<{name,error}>}>}
 */
async function ingestFiles(files, api, { maxChars = 60000, onProgress, includeVisualPages = false } = {}) {
  const added = [];
  const failed = [];
  const list = Array.from(files || []);
  for (let i = 0; i < list.length; i += 1) {
    const file = list[i];
    if (typeof onProgress === 'function') onProgress({ index: i, total: list.length, name: file.name });
    let r;
    try {
      r = await readFileToText(file, api, { maxChars, includeVisualPages, preserveOriginal: true });
    } catch (e) {
      r = { ok: false, error: `「${file.name}」读取异常：${e?.message || e}` };
    }
    if (!r.ok) { failed.push({ name: file.name, error: r.error }); continue; }
    const text = String(r.text || '');
    if (text.trim().length < 20) {
      failed.push({ name: file.name, error: `「${file.name}」读不到文字（扫描件 PDF 请改传 Word 版）` });
      continue;
    }
    const cls = autoClassify(file.name);
    added.push({
      id: `m_${Date.now()}_${added.length}_${Math.floor(i)}`,
      fileName: file.name,
      relPath: file.webkitRelativePath || '',
      // C12 血缘：原始文件磁盘路径（Electron File 自带）——解析器升级后可批量翻新存量素材
      sourcePath: String(r.sourcePath || file.path || ''),
      ...(r.sourcePath && r.extractionEvidence?.sourceSha256 ? { originalFilePath: r.sourcePath, originalFileSha256: r.extractionEvidence.sourceSha256 } : {}),
      parserVersion: PARSER_VERSION,
      contentHash: contentHashOf(text),   // B7：内容指纹
      kind: cls.kind,
      tags: cls.tags,
      autoTagged: cls.auto,
      text,
      // Only textual, hashed evidence is persisted. Preview bytes stay in the explicit read response.
      ...(r.extractionEvidence ? { extractionEvidence: r.extractionEvidence } : {}),
      chars: text.length,
      uploadedAt: new Date().toISOString(),
    });
  }
  return { added, failed };
}

export {
  readFileToText, parseBase64ToText, fileToParserPayload, expandDataTransfer, ingestFiles,
  autoClassify, stripMarkup, SUPPORT_HINT, TEXT_EXT, IMG_EXT,
};

export { contentHashOf };
