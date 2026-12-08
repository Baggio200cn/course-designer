const rt = require('../../shared/reference-theme');
/**
 * ppt-pipeline-v2.js — PPT 双阶段生成 pipeline
 *
 * 历史：
 *   - 2026-05-15 v4.1.4 重构问题二：双阶段（讲稿大纲 → 逐页详情），替代单阶段全文生成
 *   - 2026-05-16 v4.2.0 Phase A'-3：design-first 重构
 *       工作流顺序改成 schedule → design → PPT → 讲稿 → video → report
 *       PPT 直接基于教学设计生成（不再基于讲稿），讲稿在 PPT 之后写
 *
 * 输入接口（向后兼容）：
 *   ✅ 推荐（v4.2.0+）：designContent + lessonMeta —— 按 sourceDesignSection 切片
 *   🪦 兼容（v4.1.x）：lectureScript —— 按 sourceSection 文本锚点切片
 *
 * 双阶段：
 *   阶段 1：教学设计 → AI 生成 page 大纲（pageType + title + sourceDesignSection），轻量 ~1500 token
 *   阶段 2：FOR EACH page (并发 4)：
 *     - 从 design 取对应 sourceDesignSection 字段（如 phases.授-讲授）的具体内容
 *     - 喂给 AI 生成单页详细 schema：keyContent + speakerNotes + dataPoint + caseExample + interactionPrompt + imagePrompt
 *
 * H 约束遵守：
 *   - H1: 不动 contracts.js
 *   - H3: 不在 quality.js 调用 AI
 *   - H5: prompt 在 prompts/ppt-outline.md + ppt-page-detail.md
 *   - H8: 不新增依赖（用内置 Promise 控制并发）
 */

const fs = require('fs');
const path = require('path');
// 吕老师视频0506 根治：内容图（思维导图/流程图/对比/卡片）走结构化数据→代码渲染，不走文生图
const { isContentDiagram } = require('../services/diagram-renderer.service');
// rubric-ppt P2 双空心（2026-06-26）：生成侧与门禁用同一把"空心"尺（单一真相源）
const { pageIsHollow, ANCHOR_EXEMPT_RE } = require('../../../scripts/verify-delivery-gate');
// 秒停（2026-06-10）：取消时让 CANCELLED 穿透"每页失败走兜底"，中止整节生成
const { isGenerationCancelled, makeCancelledError } = require('../api/request-utils');
const { stopsBatch } = require('../../shared/ai-failure-policy');

const PROMPT_DIR = path.join(__dirname, '../../../prompts');

const { designUsesFivePhase, pptLayoutByPageType } = require('../../shared/teaching-mode');   // 2026-09-28

function loadPrompt(name) {
  return fs.readFileSync(path.join(PROMPT_DIR, `${name}.md`), 'utf8').trim();
}

// ── JSON 解析（含截断修复）────────────────────────────────────────────────
function parseJsonFromText(text) {
  let cleaned = String(text || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('未找到 JSON 对象边界');
  return JSON.parse(cleaned.slice(start, end + 1));
}

// ── 简单 Promise 并发限制（无依赖）────────────────────────────────────────
async function withConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  let providerFailure = null;

  async function worker() {
    while (true) {
      if (providerFailure) return;
      const i = idx++;
      if (i >= items.length) return;
      try {
        results[i] = { ok: true, value: await fn(items[i], i) };
      } catch (e) {
        if (stopsBatch(e)) providerFailure = e;
        results[i] = { ok: false, error: e.message || String(e) };
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  if (providerFailure) throw providerFailure;
  return results;
}

// ── 把讲稿按章节锚点切片 ─────────────────────────────────────────────────
/**
 * 给定讲稿全文 + 章节标题列表，返回 { [章节标题]: 该章节正文段落 }
 *
 * 策略：
 *   1. 找到讲稿中每个章节标题出现的位置（用正则匹配，宽松：忽略前缀空格、【】、星号等装饰）
 *   2. 章节正文 = 从该章节标题位置到下一章节标题位置之间的文本
 *   3. 找不到锚点时，返回讲稿前 1500 字作为兜底
 */
function _sliceLectureBySection(lectureScript, sectionTitles) {
  const text = String(lectureScript || '');
  const slices = {};

  if (!Array.isArray(sectionTitles) || sectionTitles.length === 0) {
    return slices;
  }

  // 找每个章节标题的位置
  const positions = sectionTitles
    .map((title) => {
      const cleanTitle = String(title || '').trim();
      if (!cleanTitle) return null;
      // 在讲稿中找该标题（去掉【】等装饰）
      // 匹配方式：标题字串出现在行首或前面是非中文字符
      const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'i');
      const m = text.match(re);
      return m ? { title: cleanTitle, pos: m.index } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.pos - b.pos);

  // 切片
  for (let i = 0; i < positions.length; i++) {
    const start = positions[i].pos;
    const end = i + 1 < positions.length ? positions[i + 1].pos : text.length;
    slices[positions[i].title] = text.slice(start, end).trim();
  }
  return slices;
}

// ── 2026-05-16 v4.2.0 Phase A'-3：把教学设计按 sourceDesignSection 切片 ──────
/**
 * 根据 design.content 与 lessonMeta，返回 { [sourceDesignSection]: 该字段的具体内容字符串 }
 *
 * 映射关系与 prompts/ppt-outline.md 中 sourceDesignSection 枚举严格对齐：
 *   lessonMeta / teachingObjectives.knowledge / teachingObjectives.skill / teachingObjectives.emotion
 *   keyPoints / difficulties / teachingMethods
 *   phases.启-导入 / phases.授-讲授 / phases.创-实操 / phases.展-反馈 / phases.拓-总结
 *   assessment / ideologicalElements
 *
 * 每个 slice 是给阶段 2 单页详情生成的"素材源"，AI 据此提炼 keyContent / dataPoint / caseExample。
 */
function _renderPhaseSlice(p, phaseName) {
  return [
    `【${phaseName}】${p.duration ? `（${p.duration}）` : ''}`,
    p.teacherActions ? `教师动作：${p.teacherActions}` : '',
    p.studentActions ? `学生动作：${p.studentActions}` : '',
    p.designIntent ? `设计意图：${p.designIntent}` : '',
    p.itEnabler ? `信息化手段：${p.itEnabler}` : '',
    p.materials ? `所需素材：${p.materials}` : '',
  ].filter(Boolean).join('\n');
}

// ── 2026-09-28 非五段课程：按设计实际的 N 个教学环节组织课件 ───────────────
//   key 形如 phases.环节1..N（与 prompts/ppt-outline-flexible.md 表格同源；序号 = 设计里的环节顺序）
const FLEX_PHASE_KEY_PREFIX = 'phases.环节';
/** 非五段设计的环节清单：[{ index, key, name, duration, phase }]（跳过无名环节，序号连续） */
function flexPhaseList(designContent) {
  const phases = Array.isArray(designContent?.inClass?.phases) ? designContent.inClass.phases : [];
  return phases
    .map((p) => ({ p, name: String((p && (p.phase || p.name)) || '').trim() }))
    .filter((x) => x.name)
    .map((x, i) => ({ index: i + 1, key: `${FLEX_PHASE_KEY_PREFIX}${i + 1}`, name: x.name, duration: String(x.p.duration || ''), phase: x.p }));
}
/** AI 偶尔写成 phases.1 / 环节1 / phases.环节 1 → 归一成 phases.环节1（超出 1..n 的原样返回） */
function normalizeFlexSectionKey(key, n) {
  const m = String(key || '').trim().match(/^(?:phases?\s*[.．]\s*)?(?:环节)?\s*(\d+)$/);
  if (!m) return String(key || '').trim();
  const i = Number(m[1]);
  return i >= 1 && i <= n ? `${FLEX_PHASE_KEY_PREFIX}${i}` : String(key || '').trim();
}

/** 大纲页对设计环节的覆盖：covered/missing 为环节名；legacyKeyPages = 锚到 phases.启-导入 等五槽 key 的页码 */
function summarizeFlexPhaseCoverage(pages, flexPhases) {
  const list = Array.isArray(pages) ? pages : [];
  const keys = new Set(list.map((p) => String(p.sourceDesignSection || '')));
  // 环节 i 没有页直接锚 phases.环节i，但它前后两个环节的页之间夹着知识类页（keyPoints / difficulties / teachingObjectives.* 等，
  //   ppt-outline-flexible.md 允许讲授型环节的知识点页这样锚）→ 记为「按位置承载」，与真缺页区分开
  const posOf = (k) => list.map((p, i) => (String(p.sourceDesignSection || '') === k ? i : -1)).filter((i) => i >= 0);
  const CONTENT_KEY_RE = /^(keyPoints|difficulties|teachingObjectives\.|teachingMethods|assessment)/;
  const coveredByPosition = [];
  flexPhases.forEach((x, idx) => {
    if (keys.has(x.key)) return;
    const before = flexPhases.slice(0, idx).flatMap((y) => posOf(y.key));
    const after = flexPhases.slice(idx + 1).flatMap((y) => posOf(y.key));
    const lo = before.length ? Math.max(...before) : -1;
    const hi = after.length ? Math.min(...after) : list.length;
    if (list.slice(lo + 1, hi).some((p) => CONTENT_KEY_RE.test(String(p.sourceDesignSection || '')))) coveredByPosition.push(x.name);
  });
  return {
    covered: flexPhases.filter((x) => keys.has(x.key)).map((x) => x.name),
    coveredByPosition,
    missing: flexPhases.filter((x) => !keys.has(x.key) && !coveredByPosition.includes(x.name)).map((x) => x.name),
    legacyKeyPages: list.filter((p) => /^phases\.[启授创展拓]-/.test(String(p.sourceDesignSection || ''))).map((p) => p.pageNumber),
  };
}

function _sliceDesignBySection(designContent, lessonMeta = {}) {
  const slices = {};
  if (!designContent || typeof designContent !== 'object') return slices;

  // ── lessonMeta ────────────────────────────────────────────────────────
  const lm = { ...(designContent.lessonMeta || {}), ...lessonMeta };
  const totalH = (Number(lm.theoryHours) || 0) + (Number(lm.practiceHours) || 0);
  slices['lessonMeta'] = [
    `节课编号：第 ${lm.lessonNumber || 1} 节`,
    `节课主题：${lm.topic || '本节课'}`,
    `学时：${totalH || lm.totalHours || '?'} 学时（理论 ${lm.theoryHours || 0} + 实操 ${lm.practiceHours || 0}）`,
    lm.classInfo ? `班级：${lm.classInfo}` : '',
    lm.classroom ? `教学场所：${lm.classroom}` : '',
  ].filter(Boolean).join('\n');

  // ── teachingObjectives 三维拆分 ───────────────────────────────────────
  const obj = designContent.teachingObjectives || {};
  if (Array.isArray(obj.knowledge) && obj.knowledge.length) {
    slices['teachingObjectives.knowledge'] = '【知识目标】\n' + obj.knowledge.map((x) => `- ${x}`).join('\n');
  }
  if (Array.isArray(obj.skill) && obj.skill.length) {
    slices['teachingObjectives.skill'] = '【技能目标】\n' + obj.skill.map((x) => `- ${x}`).join('\n');
  }
  if (Array.isArray(obj.emotion) && obj.emotion.length) {
    slices['teachingObjectives.emotion'] = '【素养目标】\n' + obj.emotion.map((x) => `- ${x}`).join('\n');
  }

  // ── keyPoints / difficulties ─────────────────────────────────────────
  if (Array.isArray(designContent.keyPoints) && designContent.keyPoints.length) {
    slices['keyPoints'] = '【教学重点】\n' + designContent.keyPoints.map((x) => `- ${x}`).join('\n');
  }
  if (Array.isArray(designContent.difficulties) && designContent.difficulties.length) {
    slices['difficulties'] = '【教学难点】\n' + designContent.difficulties.map((x) => `- ${x}`).join('\n');
  }

  // ── teachingMethods ──────────────────────────────────────────────────
  if (Array.isArray(designContent.teachingMethods) && designContent.teachingMethods.length) {
    slices['teachingMethods'] = '【教学方法】\n' + designContent.teachingMethods.map((m, i) => {
      const parts = [`${i + 1}. ${m.name || ''}`];
      if (m.desc) parts.push(`：${m.desc}`);
      if (m.applicable) parts.push(`（适用：${m.applicable}）`);
      if (m.example) parts.push(`\n   示例：${m.example}`);
      return parts.join('');
    }).join('\n');
  }

  // ── inClass.phases 5 段法 ────────────────────────────────────────────
  // 节课 design 的 phases 数组里每一项 p.phase 可能写成"启-导入"/"启"/"导入"/"启·导入"...
  // 用模糊正则识别归类到 5 个 key 之一；多段命中同一 key 时合并。
  const phases = Array.isArray(designContent.inClass?.phases) ? designContent.inClass.phases : [];
  const phaseRules = [
    { key: 'phases.启-导入', re: /启|导入/ },
    { key: 'phases.授-讲授', re: /授|讲授|讲解/ },
    { key: 'phases.创-实操', re: /创|实操|实践|操作/ },
    { key: 'phases.展-反馈', re: /展|反馈|互查|展示|点评/ },
    { key: 'phases.拓-总结', re: /拓|总结|拓展|延伸|收束/ },
  ];
  // 2026-09-28（老师拍板「后面的教学板块内容逻辑也不采用五段法」）：非五段设计（phaseMode='flexible'）
  //   不再归进 5 个槽——设计有 N 个环节就切 N 组，key = phases.环节1..N（与 ppt-outline-flexible.md 同源），
  //   课件页面按这 N 个环节组织。广纺织/存量设计（无标记）走下方原五槽逻辑，逐字不变（对不上关键词仍跳过）。
  if (!designUsesFivePhase(designContent)) {
    flexPhaseList(designContent).forEach(({ key, name, phase }) => { slices[key] = _renderPhaseSlice(phase, name); });
  } else {
    phases.forEach((p) => {
      const phaseName = String(p.phase || '').trim();
      if (!phaseName) return;
      const match = phaseRules.find((r) => r.re.test(phaseName));
      if (!match) return;
      const text = _renderPhaseSlice(p, phaseName);
      if (slices[match.key]) slices[match.key] += '\n\n' + text;
      else slices[match.key] = text;
    });
  }

  // ── assessment ───────────────────────────────────────────────────────
  const assess = designContent.assessment || {};
  if (Array.isArray(assess.components) && assess.components.length || assess.criteria) {
    const lines = ['【考核维度】'];
    if (Array.isArray(assess.components)) {
      assess.components.forEach((c) => {
        // 2026-08-18 老师拍板：设计没写权重就不写数字（留给老师手动确认），不许显示 0% 或编数
        const w = Number(c.weight);
        const head = Number.isFinite(w) && w > 0
          ? `- ${c.name || ''}（权重 ${w}%）`
          : `- ${c.name || ''}（权重待老师确认，页面不写具体百分比）`;
        const detail = c.criteria || c.desc || '';
        lines.push(detail ? `${head}：${detail}` : head);
      });
    }
    if (assess.criteria) lines.push(`【判分标准】${assess.criteria}`);
    if (assess.method) lines.push(`【考核方式】${assess.method}`);
    slices['assessment'] = lines.join('\n');
  }

  // ── ideologicalElements ──────────────────────────────────────────────
  if (Array.isArray(designContent.ideologicalElements) && designContent.ideologicalElements.length) {
    slices['ideologicalElements'] = '【思政元素】\n' + designContent.ideologicalElements.map((x) => `- ${x}`).join('\n');
  }

  return slices;
}

/**
 * 把 design.content 摊平成一段 markdown，供阶段 1（大纲生成）AI 阅读用
 * 与阶段 2 的 slices 不同：阶段 1 需要一次性看到全貌做结构规划
 */
function _buildDesignDigestForOutline(designContent, lessonMeta = {}) {
  if (!designContent || typeof designContent !== 'object') return '';
  const slices = _sliceDesignBySection(designContent, lessonMeta);
  if (!designUsesFivePhase(designContent)) {
    // 2026-09-28 非五段：环节按设计原序排在重难点 / 方法之后（与五段版的位置一致），有几个列几个
    const order = ['lessonMeta', 'teachingObjectives.knowledge', 'teachingObjectives.skill', 'teachingObjectives.emotion',
      'keyPoints', 'difficulties', 'teachingMethods',
      ...flexPhaseList(designContent).map((x) => x.key),
      'assessment', 'ideologicalElements'];
    const out = ['## 本节教学设计（design.content）— PPT 选材唯一依据'];
    order.forEach((key) => { if (slices[key]) out.push('', `### sourceDesignSection: ${key}`, slices[key]); });
    return out.join('\n');
  }
  const sectionsOrder = [
    'lessonMeta',
    'teachingObjectives.knowledge',
    'teachingObjectives.skill',
    'teachingObjectives.emotion',
    'keyPoints',
    'difficulties',
    'teachingMethods',
    'phases.启-导入',
    'phases.授-讲授',
    'phases.创-实操',
    'phases.展-反馈',
    'phases.拓-总结',
    'assessment',
    'ideologicalElements',
  ];
  const lines = ['## 本节教学设计（design.content）— PPT 选材唯一依据'];
  sectionsOrder.forEach((key) => {
    if (slices[key]) {
      lines.push('');
      lines.push(`### sourceDesignSection: ${key}`);
      lines.push(slices[key]);
    }
  });
  return lines.join('\n');
}

/**
 * 阶段 1：生成 PPT 大纲（pageType + title + sourceDesignSection）
 *
 * @returns {Promise<{ pages: Array, raw: Object }>}
 */
async function generateOutline({
  aiClient,
  // 2026-05-16 v4.2.0 Phase A'-3：design-first 输入（优先）
  designContent = null,
  lessonMeta = {},
  // 兼容旧 v4.1.x lecture-based 输入
  lectureScript = '',
  courseName,
  totalHours,
  modules,
  lectureSections = [],
  lectureSectionSummary = '',
  courseTheme = null,
  externalReferences = [],   // 2026-05-15 v4.1.4：老师上传的外部参考 PPT/素材
  courseMaterials = [],      // 2026-08-09 Sprint C1：备课空间素材（审计 N-3：此前全流程唯一读不到素材的阶段）
  blueprintText = '',
}) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    throw new Error('未提供有效的 AI 客户端');
  }

  const hasDesign = designContent && typeof designContent === 'object'
    && (designContent.teachingObjectives || designContent.inClass || designContent.keyPoints);
  if (!hasDesign && !String(lectureScript || '').trim()) {
    throw new Error('design 与 lecture 都为空，无法生成 PPT 大纲');
  }

  // 2026-09-28：非五段设计（非广纺织）用按环节组织版大纲 prompt；广纺织/存量设计用原件（逐字不变）
  const flexPhases = (hasDesign && !designUsesFivePhase(designContent)) ? flexPhaseList(designContent) : null;
  const systemPrompt = loadPrompt(flexPhases ? 'ppt-outline-flexible' : 'ppt-outline');
  const modulesSummary = (modules || []).map((m, i) =>
    `模块${i + 1}：${m.name || ''}（${(m.knowledgePoints || []).length}个知识点）`
  ).join('；') || '（无模块信息）';

  // ── 选材区块：design-first 优先，lecture fallback ────────────────────
  let sourceBlock;
  if (hasDesign) {
    sourceBlock = _buildDesignDigestForOutline(designContent, lessonMeta);
  } else {
    const sectionAnchorBlock = lectureSections.length
      ? '## 讲稿章节锚点（sourceSection 必须严格选下方之一）\n' +
        lectureSections.slice(0, 12).map((s, i) =>
          `- ${s.heading || `章节${i + 1}`}${(s.keyPoints || []).length ? `（关键点：${s.keyPoints.slice(0, 2).join('、')}）` : ''}`
        ).join('\n')
      : (lectureSectionSummary ? `## 讲稿章节锚点\n${lectureSectionSummary}` : '');
    sourceBlock = [
      sectionAnchorBlock,
      '',
      '## 🪦 兼容模式：讲稿全文（v4.1.x 老数据，无 design 时使用）',
      String(lectureScript).slice(0, 10000),
    ].filter(Boolean).join('\n');
  }

  // 2026-05-15 v4.1.4：把老师上传的外部参考 PPT/素材也注入到 prompt
  // 2026-08-08 修正：**只注入老师已确认的参考**。此前未确认的（pending/analyzed）
  //   也被塞进 prompt，与界面「已确认 N 份参考，将注入生成」的承诺不符——
  //   人在环的意义就是"没点确认的不生效"（配图三条生成路径早已只认 confirmed，此处对齐）。
  let externalRefBlock = '';
  const confirmedRefs = Array.isArray(externalReferences)
    ? externalReferences.filter((r) => r && r.confirmed && r.purpose !== 'imageStyle')
    : [];
  if (confirmedRefs.length > 0) {
    const refLines = confirmedRefs.map((r, i) => {
      const head = r.kind === 'file' ? `📎 文件：${r.filename || '参考材料'}`
        : r.kind === 'url' ? `🔗 网页：${r.filename || r.sourceUrl || '来源'}`
          : r.kind === 'pool' ? `📦 备课空间素材：${r.filename || ''}`
            : r.kind === 'image' ? `🖼 参考图：${r.filename || ''}` : '📝 老师粘贴的参考';
      const purposeLabel = (r.purpose || 'content') === 'style'
        ? '风格参考（学版式/详略/配色，绝不抄其文字内容）'
        : r.purpose === 'imageStyle'
          ? '配图风格（页面配图的画面气质向它看齐）'
          : '内容素材（可引用其中真实数据/案例）';
      // 2026-06 人在环：老师确认过解读 → 优先用 digest（更可控、老师可见可改），否则回退原始内容
      const confirmedDigest = String(r.digest || '').trim();
      // 2026-09-08 来源契约（形式源不贡献事实）：风格 / 配图风格参考只给解读摘要与版式建议，**正文一律剥掉**——
      //   此前没解读就回退原文 1500 字，参考 PPT 里的案例 / 数据会渗进正文。内容素材参考仍给正文。
      const isForm = (r.purpose || 'content') === 'style' || r.purpose === 'imageStyle';
      const ts = r.templateSuggestion && typeof r.templateSuggestion === 'object' ? r.templateSuggestion : null;
      const sourceText = String(r.content || '');
      const excerpt = String(r.sourceEvidence?.excerpt || '').trim();
      const factualText = excerpt && sourceText.includes(excerpt) ? excerpt : sourceText.slice(0, 1500);
      const body = !isForm ? (factualText || '原文待补，不能据此编写事实或数据。') : confirmedDigest
        ? `（老师已确认的解读结论，请据此对齐）${confirmedDigest}`
        : isForm
          ? (ts ? `（未解读；版式建议：${ts.templateKey || ''} ${ts.accentColor || ''} ${String(ts.reason || '').slice(0, 120)}）` : '（未解读：仅作版式 / 详略参考，不提供任何文字内容）')
          : String(r.content || '').slice(0, 1500);
      return `【参考 ${i + 1} · ${purposeLabel}】${head}\n${body}`;
    }).join('\n\n');
    externalRefBlock = [
      '## 🎯 老师上传的外部参考 PPT/素材（重要——用来指导本次 PPT 的风格 + 内容方向）',
      '',
      '老师提供的下方参考材料代表了 ta 想要的 PPT 形态——你需要在以下方面对齐：',
      '- 内容的详略：参考 PPT 每页有多少要点、举不举具体案例',
      '- 章节切分：参考 PPT 是按"模块/单元"还是按"步骤/环节"切',
      '- 案例风格：参考 PPT 是否含实拍图/示意图/数据对比',
      '- 互动设计：参考 PPT 是否有思考题/对话框/课堂任务',
      '',
      refLines,
      '',
    ].join('\n');
  }
  // 可核查的注入痕迹（老师问「参考到底用了没」——终端一行日志即为证据，不用猜）
  console.log(`[ppt-plan] 外部参考注入：已确认 ${confirmedRefs.length} 份`
    + (Array.isArray(externalReferences) && externalReferences.length > confirmedRefs.length
      ? `（另有 ${externalReferences.length - confirmedRefs.length} 份未确认，不注入）` : ''));

  // ── 2026-08-09 Sprint C1：备课空间素材检索（大纲级）────────────────────
  //   审计 N-3 证实：PPT 是全流程唯一读不到老师真实素材的阶段——"广纺织那张脸"
  //   不是模型记住了谁，是没有素材时任何学校都长同一张脸。
  //   与讲稿同一套确定性检索（textbook-retrieval，唯一实现），按本节主题+重难点取段。
  let materialBlock = '';
  let evidencePacks = null;   // 2026-09-08 来源契约：按知识点的证据包（替代整块素材节选）
  // v4.8 第③批（P1-4）：教材回执——没素材 / 零命中都要说清楚，不再是黑箱
  let textbookReceipt = { materials: 0, eligibleFiles: 0, matchedFiles: 0, matchedSegments: 0, chars: 0, candidates: 0, dropped: 0, reason: '备课空间没有素材' };
  try {
    if (Array.isArray(courseMaterials) && courseMaterials.length) {
      const tr = require('../services/textbook-retrieval.service');
      const kp = []
        .concat(Array.isArray(designContent?.keyPoints) ? designContent.keyPoints : [])
        .concat(Array.isArray(designContent?.difficulties) ? designContent.difficulties : [])
        .map((k) => String(k || '')).filter(Boolean);
      const sc = require('../services/source-contract.service');
      const _topic = String(lessonMeta?.topic || designContent?.lessonMeta?.topic || '');
      const _ln = Number(lessonMeta?.lessonNumber || designContent?.lessonMeta?.lessonNumber) || 0;
      if (sc.enabled() && designContent) {
        // 2026-09-08 来源契约（老师拍板）：证据贴着它要支撑的知识点装配，不再堆成一大块；素材原文 > 设计陈述
        evidencePacks = await sc.buildDesignEvidencePacks({ materials: courseMaterials, designContent, topic: _topic, lessonNumber: _ln });
        materialBlock = sc.renderDesignEvidencePacks(evidencePacks.packs);
        const segs = evidencePacks.packs.reduce((s, p) => s + p.passages.length, 0);
        textbookReceipt = { ...textbookReceipt, materials: courseMaterials.length, matchedSegments: segs, chars: evidencePacks.stats.chars, mode: 'evidence-packs', reason: segs ? '' : '按知识点检索均未命中' };
        console.log(`[ppt-pipeline-v2] 证据包(按知识点)：${evidencePacks.stats.itemsWithEvidence}/${evidencePacks.stats.items} 个知识点有证据 · ${segs} 段`);
      } else {
        const hit = await tr.retrieveForLessonAsync(courseMaterials, {
          topic: _topic,
          keyPoints: kp,
          // Graph 直连（2026-08-10）：按课命名文件（第06课_xxx.md）整篇入围，叙事段/数字锚点不再被关键词打分挤掉
          lessonNumber: _ln,
        }, { purposes: ['content', 'example'], maxChars: 2200 });
        textbookReceipt = hit.receipt || textbookReceipt;
        if (hit.ok && hit.passages.length) {
          materialBlock = tr.renderTextbookBlock(hit, { usage: 'ppt', phaseName: '整节排页' });
          console.log(`[ppt-pipeline-v2] 素材检索(大纲级)：命中 ${hit.passages.length} 段`);
        } else {
          console.log(`[ppt-pipeline-v2] 素材检索(大纲级)：未命中（${hit.reason || '无对口素材'}）——按教学设计生成`);
        }
      }
    }
  } catch (e) { if (require('../services/material-use-projection.service').isDecisionError(e)) throw e; console.warn('[ppt-pipeline-v2] 素材检索失败(不阻断)：' + e.message); }

  // 2026-09-08 来源契约：页数由内容预算决定（知识点 / 重难点 / 实操步骤 / 有证据的知识点），不按学时套
  const _scB = require('../services/source-contract.service');
  const pageBudget = (_scB.enabled() && designContent) ? _scB.contentPageBudget(designContent, { totalHours: Number(totalHours) || 1, evidenceItems: evidencePacks ? evidencePacks.stats.itemsWithEvidence : 0, ...(flexPhases ? { fivePhase: false } : {}) }) : null;
  // 2026-09-28 非五段：把本节 N 个环节显式列成清单（页面按此顺序组织；sourceDesignSection 只能用清单里的 key）
  const flexPhaseBlock = flexPhases && flexPhases.length
    ? [`## 本节教学环节（共 ${flexPhases.length} 个 · 课件页面按此顺序组织，每个环节至少 1 页；不要套五段模板）`,
      ...flexPhases.map((x) => `${x.index}. \`${x.key}\` = ${x.name}${x.duration ? `（${x.duration}）` : ''}`)].join('\n')
    : '';
  const userPrompt = [
    blueprintText,
    courseTheme ? `## 老师确认的视觉主题\n${JSON.stringify(courseTheme)}` : '',
    `## 课程信息`,
    `- 课程名：${courseName || '未命名课程'}`,
    `- 学时：${totalHours || 1}`,
    `- 模块：${modulesSummary}`,
    '',
    pageBudget ? pageBudget.line : '',
    flexPhaseBlock,
    pageBudget ? '' : '',
    externalRefBlock,
    materialBlock,
    sourceBlock,
  ].filter(Boolean).join('\n');

  const rawText = await aiClient.chatJson({
    systemPrompt,
    userPrompt,
    temperature: 0.2,
    disableThinking: true,
    maxTokens: 2500,   // 大纲 JSON ~25 页 × 50 token ≈ 1500，给足缓冲
  });

  const parsed = parseJsonFromText(rawText);
  const pagesRaw = Array.isArray(parsed.pages) ? parsed.pages : [];

  // 2026-05-15 v4.1.4：AI 大纲可能出现重复页（"验收标准"等多次），主动去重
  // 2026-05-16 v4.2.0：兼容 sourceDesignSection（design-first）+ sourceSection（旧 lecture-based）
  //   策略：(pageType + title + section) 三元组完全相同视为重复，保留首次出现
  //         "验收标准" / "课堂练习" / "操作步骤" 等内容型 pageType 也按 (pageType + section) 去重
  const seen = new Set();
  // 2026-08-03 P1 双档实验：知识讲解/课堂练习 移出宽松去重——精讲档（10-12 页）同一环节字段
  // 合法拆多页（P5-P7 讲授均来自 phases.授-讲授，老师定稿实证），宽松键会把它们误折叠成 1 页。
  // 标题相同的真重复仍被上方 (pageType+title+section) 严格键拦截。
  const DEDUP_BY_TYPE_AND_SECTION = new Set(['验收标准', '操作步骤', '案例展示']);
  const pages = [];
  let droppedCount = 0;
  for (let i = 0; i < pagesRaw.length; i++) {
    const p = pagesRaw[i];
    const pageType = String(p.pageType || '知识讲解');
    const title = String(p.title || `第${i + 1}页`).slice(0, 30);
    // v4.2.0：AI 返回 sourceDesignSection，回退到 sourceSection 兼容旧 prompt
    const _sdsRaw = String(p.sourceDesignSection || p.sourceSection || '').trim();
    const sourceDesignSection = flexPhases ? normalizeFlexSectionKey(_sdsRaw, flexPhases.length) : _sdsRaw;
    // 兼容字段：保留 sourceSection 以让下游旧代码（exports / 渲染）继续工作
    const sourceSection = sourceDesignSection;

    // 关键页型一律保留（不去重）
    const KEEP_ALWAYS = ['封面', '路线图', '总结收束', '谢谢', '动态练习'];
    if (!KEEP_ALWAYS.includes(pageType)) {
      const keyStrict = `${pageType}||${title}||${sourceDesignSection}`;
      if (seen.has(keyStrict)) { droppedCount++; continue; }
      if (DEDUP_BY_TYPE_AND_SECTION.has(pageType) && sourceDesignSection) {
        const keyLoose = `${pageType}||${sourceDesignSection}`;
        if (seen.has(keyLoose)) { droppedCount++; continue; }
        seen.add(keyLoose);
      }
      seen.add(keyStrict);
    }
    pages.push({ pageType, title, sourceSection, sourceDesignSection });
  }
  if (droppedCount > 0) {
    console.log(`[ppt-pipeline-v2] AI 大纲去重：剔除 ${droppedCount} 张重复页，最终 ${pages.length} 页`);
  }

  // v4.3.3 Codex Round 10 P1.3：确定性写入 pageNumber（不依赖下游 normalizer 推断）
  //   raw.pages 也用同一份引用，避免数据漂移
  pages.forEach((p, i) => { p.pageNumber = Number(p.pageNumber) || i + 1; });
  if (parsed && Array.isArray(parsed.pages)) {
    parsed.pages = pages;
  }

  // 2026-09-28 非五段：环节覆盖回执（哪个设计环节没有页承载 / 页锚到了五槽旧 key）——只记录不改页，可核查
  const phaseCoverage = flexPhases ? summarizeFlexPhaseCoverage(pages, flexPhases) : null;
  if (phaseCoverage) {
    console.log(`[ppt-pipeline-v2] 教学环节覆盖：${phaseCoverage.covered.length}/${flexPhases.length} 个环节直接锚页`
      + (phaseCoverage.coveredByPosition.length ? `，${phaseCoverage.coveredByPosition.length} 个按位置承载（${phaseCoverage.coveredByPosition.join('、')}）` : '')
      + (phaseCoverage.missing.length ? `（缺：${phaseCoverage.missing.join('、')}）` : '')
      + (phaseCoverage.legacyKeyPages.length ? `；⚠ ${phaseCoverage.legacyKeyPages.length} 页锚到五槽旧 key` : ''));
  }

  return { pages, raw: parsed, textbookReceipt, pageBudget: (typeof pageBudget !== 'undefined' && pageBudget) ? { min: pageBudget.min, max: pageBudget.max, K: pageBudget.K, D: pageBudget.D, P: pageBudget.P } : null, ...(phaseCoverage ? { phaseCoverage } : {}) };
}

/**
 * 阶段 2：为单页 PPT 生成详细内容
 *
 * @returns {Promise<Object>} 完整 page 对象
 */


/**
 * 2026-05-16 v4.1.4 Phase 2：兜底 layoutType
 *   AI 没返回或返回不合法时，按 pageType 默认推断
 */
const VALID_LAYOUT_TYPES = new Set([
  'hero', 'two-column', 'image-bleed', 'diagram-center', 'quote', 'table', 'bullet-list',
]);
function defaultLayoutTypeFor(pageType, keyContentCount = 0, layoutByPageType = null) {
  // Preserve the course's diagram/photo semantics, never a palette or full-bleed styling default.
  const m = layoutByPageType && typeof layoutByPageType === 'object' ? layoutByPageType : pptLayoutByPageType(true);
  const value = m[String(pageType || '').trim()];
  return VALID_LAYOUT_TYPES.has(value) ? value : 'bullet-list';
}
function defaultThemeModeFor(pageType, layoutType, theme) {
  const rgb = String(theme?.background || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(rgb)) return '';
  return (parseInt(rgb.slice(0,2),16)*.2126 + parseInt(rgb.slice(2,4),16)*.7152 + parseInt(rgb.slice(4,6),16)*.0722) < 128 ? 'dark' : 'light';
}

// rubric-ppt P2（2026-06-26）：空心判定——结构页（封面/概览/过渡/感谢）豁免，
//   代码渲染 diagram 豁免（内容在 diagram.data），其余页实质要点 <2 = 空心。
//   0613 真测两种失败模式：a1"一句话重复三遍"、a2"全图+一句图注"，都在这一判定下现形。
function isHollowDetail(page, detail) {
  const isStructural = ANCHOR_EXEMPT_RE.test(String(page?.pageType || '') + String(page?.title || ''));
  if (isStructural) return false;
  if (isContentDiagram(detail?.diagram)) return false;
  return pageIsHollow(detail);
}

// 空心重试的升级指令（第二枪必须打实，否则标记 _hollow 进"需重试"隔离）
const HOLLOW_ESCALATION_NOTE = [
  `## ⚠️ 质检驳回重写（上一稿被判"空心页"：keyContent 只是标题/副标题的复述，信息增量为零）`,
  `- keyContent 必须 ≥3 条互不重复的**具体**内容：知识点/操作步骤/数据/案例/注意事项，每条 25-60 字完整叙事句（与信息形态规则一致）；`,
  `- 禁止任何一条复述本页 title/subtitle 或与之近似；`,
  `- 有素材切片时每条须能在切片中找到依据；全图氛围页也一样——图只管氛围，要点不能少。`,
].join('\n');

// D6 修复（2026-07-13 v4.5.0 版本测试）：限流感知退避。
//   批量场景持续调用会把限流窗口耗尽，此前页详情撞 burst 后立即走兜底空页——
//   一个 L3 课件尾部 4 页连续兜底、被导出门禁两次拦截。改为：识别 burst 类错误时
//   退避 30s×n 再试（至多 3 次），非限流错误不重试（保持快速失败）。退避期间响应秒停。
const BURST_ERROR_RE = /burst|繁忙|slow down|rate limit|429|protection|系统已自动重试|TIMEOUT|超时/i;
const BURST_BACKOFFS_MS = [30000, 60000, 120000];
async function callWithBurstBackoff(fn, label) {
  let lastErr = null;
  for (let attempt = 0; attempt <= BURST_BACKOFFS_MS.length; attempt++) {
    if (attempt > 0) {
      const wait = BURST_BACKOFFS_MS[attempt - 1];
      console.warn(`[ppt-pipeline-v2] ${label} 撞限流（${String(lastErr && lastErr.message).slice(0, 50)}），退避 ${wait / 1000}s 后第 ${attempt} 次重试`);
      const step = 1000;
      for (let waited = 0; waited < wait; waited += step) {
        if (isGenerationCancelled()) throw makeCancelledError();
        await new Promise((r) => setTimeout(r, step));
      }
    }
    try {
      return await fn();
    } catch (e) {
      if (e && e.code === 'GENERATION_CANCELLED') throw e;
      if (stopsBatch(e)) throw e;
      if (!BURST_ERROR_RE.test(String(e && e.message))) throw e;   // 非限流错误：快速失败走原兜底
      lastErr = e;
    }
  }
  throw lastErr;
}

/**
 * generateVisualStoryboard — 方案A 视觉叙事板（2026-08-27 老师拍板）。
 * 逐页写 imagePrompt 之前，一次调用为整节设计"每页一个意象"——只有整节一次看完
 * 才可能查重和编排节奏（反雷同变量C 的 usedImageMotifs 在并发下各页互相看不见，
 * 防线天然失效——P3/P4 连续机房图的机制根因）。失败返回 null，不阻断（回落现行为）。
 */
/**
 * pickMetaphorLibrary — 从 prompts/metaphor-library.md 按课程领域挑选隐喻条目（F58 一期 108 条）。
 * 节头 `<!-- match: 正则 -->` 与课程信息匹配：通用节（match .*）恒注入，命中领域节追加。
 * 库文件缺失/解析失败返回 ''（叙事板照常生成，只是没有库参考）。
 */
function pickMetaphorLibrary(matchText) {
  try {
    const raw = loadPrompt('metaphor-library');
    if (!raw || raw.length < 200) return '';
    const text = String(matchText || '');
    const sections = raw.split(/^## /m).slice(1);
    const picked = [];
    for (const sec of sections) {
      const m = sec.match(/<!--\s*match:\s*(.+?)\s*-->/);
      if (!m) continue;
      let hit = false;
      try { hit = new RegExp(m[1]).test(text); } catch (_) { hit = false; }
      if (!hit) continue;
      const title = sec.split('\n')[0].trim();
      const items = sec.split('\n').filter((l) => /^\d+\.\s/.test(l.trim()));
      if (items.length) picked.push(`### ${title}\n${items.join('\n')}`);
    }
    return picked.join('\n');
  } catch (_) { return ''; }
}

async function generateVisualStoryboard({ aiClient, pages, courseName, lessonTopic, courseContext = {}, visualWorld = null, strict = false, overviewPages = pages, completedBoard = null, courseScenes = [] }) {
  try {
    if (!aiClient || !Array.isArray(pages) || !pages.length) return null;
    const systemPrompt = require('../services/visual-world.service').assembleVisualPrompt('ppt-visual-storyboard',courseContext.pageTeachingUses?['ppt-teaching-scene']:[]);
    if (!systemPrompt || systemPrompt.length < 100) return null;
    // 2026-09-08 老师拍板：取材层按「本课视觉世界」——course 档不再注入生活类比的隐喻库，balanced 档两者都给
    const vwSvc = require('../services/visual-world.service');
    const vwOn = vwSvc.enabled() && visualWorld && vwSvc.activeAnchors(visualWorld).length > 0;
    const vwMode = vwOn ? vwSvc.effectiveMode(visualWorld) : 'analogy';
    const anchorBlock = vwOn ? vwSvc.renderAnchorBlock(visualWorld, vwMode) : '';
    // F58：按课程领域注入隐喻库（课程名+主题+行业场景+岗位+工具 拼成匹配文本）
    const libBlock = vwMode === 'course' ? '' : pickMetaphorLibrary([
      courseName, lessonTopic, courseContext.industryScenarios, courseContext.jobTargets, courseContext.softwareTools,
    ].filter(Boolean).join(' '));
    const userPrompt = [
      `## 课程：${courseName || ''} · 本节主题：${lessonTopic || ''}`,
      (courseContext.audience || courseContext.learnerProfile)
        ? '适用对象：' + (courseContext.audience || courseContext.learnerProfile) + '。说明画面怎样帮助这群学员理解本页内容，并按他们的阅读水平选择对象、细节和信息量。'
        : '',
      courseContext.boundaries ? '教师确认的内容边界，应用到画面、道具与选图说明：' + courseContext.boundaries : '',
      `## 本节完整概览（用于前后衔接，当前组之外不要输出）`,
      ...overviewPages.map((p) => `${p.pageNumber || '?'}. 【${p.pageType || ''}】${p.title || ''}${vwOn ? `（${vwSvc.CLASS_LABEL[vwSvc.classifyPage(p)]}）` : ''}`),
      `## 本次仅输出页号：${pages.map(p => p.pageNumber).join('、')}` ,
      completedBoard?.size ? `## 已编排画面（不可重复主体，保留全节节奏）\n${JSON.stringify([...completedBoard].map(([page,b]) => ({page, method:b.method, visual:b.visual, teachingUse:b.teachingUse, anchors:b.anchors})))}` : '',
      JSON.stringify({ pageEvidence: pages.map(p => ({ page: p.pageNumber, content: String(p.visualSourceContent || p.keyContent || p.summary || '').slice(0, 1200) })) }),
      courseContext.pageTeachingUses ? JSON.stringify({ approvedDesignBasedPurposes:pages.map(p=>({page:p.pageNumber,...courseContext.pageTeachingUses[p.pageNumber]})) }) : '',
      anchorBlock,
      courseScenes.length ? '以下是其他课次已安排的画面与用途，仅供对照，不可当作本节事实来源。选择能解释本页知识点的对象与动作；仅更换拍摄角度仍雷同时，换一种表现教学关系的场景。同一工作对象确实需要再次出现时，在 concept 写清本节的新用途或状态。不得为了差异编造设备、数据或业务事实。\n' + JSON.stringify({otherLessonVisuals:courseScenes}) : '',
      strict ? '\n### ⚠ 这是定点重排：上一轮这几页的 visual 没有落在本课世界里。每页必须逐字用到 1–3 个锚点词，写进 anchors 字段。' : '',
      libBlock ? `\n## 隐喻库参考（第一期精选——优先选用或化用；有更贴合本页概念的自创意象也欢迎）\n${libBlock}` : '',
    ].filter(Boolean).join('\n');
    const raw = await aiClient.chatJson({
      systemPrompt, userPrompt, temperature: 0.7,
      disableThinking: true,
      maxTokens: aiClient.purpose === 'visual_world' ? 6000 : 2000,
    });
    if (aiClient.lastMeta?.finishReason === 'length') throw new Error('视觉叙事板输出截断，未当作完整画面方案');
    const parsed = (raw && typeof raw === 'object') ? raw : JSON.parse(String(raw || '{}').replace(/^```(?:json)?/m, '').replace(/```$/m, ''));
    const board = Array.isArray(parsed?.board) ? parsed.board : null;
    if (!board || !board.length) return null;
    const byPage = new Map();
    for (const b of board) {
      const n = Number(b.page);
      if (n && String(b.visual || '').trim()) byPage.set(n, { method: String(b.method || ''), concept: String(b.concept || ''), visual: String(b.visual).trim(), hook: String(b.hook || ''), anchors: Array.isArray(b.anchors) ? b.anchors.map(String).slice(0, 3) : [],
        ...(courseContext.pageTeachingUses?.[n]?.needsDrawablePurpose ? {teachingUse:String(b.teachingUse||'').trim().slice(0,1200)} : {}) });
    }
    return byPage.size ? byPage : null;
  } catch (e) {
    if (stopsBatch(e)) throw e;
    console.warn('[ppt-pipeline-v2] 视觉叙事板本组未获有效方案：' + e.message);
    return null;
  }
}

/** Bounded groups, whole-lesson context, then the existing provenance check. */
async function generateStoryboardAudited({ aiClient, pages, courseName, lessonTopic, courseContext = {}, visualWorld = null, log = (m) => console.log(m), allowPartial = false, onProgress, overviewPages = pages, courseScenes = [] }) {
  const vwSvc = require('../services/visual-world.service');
  const { runStoryboardBatches } = require('../services/storyboard-batches');
  const requested = new Set(pages.map(p => Number(p.pageNumber)));
  const retained = new Map(overviewPages.filter(p => !requested.has(Number(p.pageNumber)) && p.imagePrompt?.trim())
    .map(p => [Number(p.pageNumber), { visual: p.imagePrompt, method: p.visualReview?.method || '',
      ...(courseContext.pageTeachingUses?{teachingUse:p.visualReview?.teachingUse||'',anchors:(p.visualReview?.sources||[]).map(s=>s.term).filter(Boolean)}:{}) }]));
  const result = await runStoryboardBatches({ pages, onProgress, generate: (sub, completedBoard) =>
    generateVisualStoryboard({ aiClient, pages: sub, overviewPages, completedBoard: new Map([...retained, ...completedBoard]), courseName, lessonTopic, courseContext, visualWorld, courseScenes }) });
  if (result.failure && !allowPartial) throw new Error(result.failure.message);
  const board = result.board;
  const audit = vwSvc.auditStoryboard({ board, pages, vw: visualWorld });
  const callReceipt = { groups: result.groups, incomplete: !!result.failure || result.missingPages.length > 0, missingPages: result.missingPages, failure: result.failure };
  if (result.failure || !board.size || !(vwSvc.enabled() && visualWorld && vwSvc.activeAnchors(visualWorld).length)) {
    return { board, receipt: { ...audit, ...callReceipt } };
  }
  let correctionReceipt = null, correctionError = null;
  const generate = async ({ pages: sub, strict }) => {
    let correction;
    try { correction = await runStoryboardBatches({ pages: sub, generate: (part, done) =>
      generateVisualStoryboard({ aiClient, pages: part, overviewPages, completedBoard: new Map([...retained, ...board, ...done]), courseName, lessonTopic, courseContext, visualWorld, strict, courseScenes }) });
    } catch (e) { correctionError = e; throw e; }
    correctionReceipt = { groups: correction.groups, missingPages: correction.missingPages, failure: correction.failure };
    return correction.board;
  };
  const r = await vwSvc.reworkStoryboard({ board, pages, vw: visualWorld, generate, log });
  if (correctionError) throw correctionError;
  if (correctionReceipt?.failure && !allowPartial) throw new Error(correctionReceipt.failure.message);
  r.receipt = { ...r.receipt, ...callReceipt, correction: correctionReceipt };
  if (correctionReceipt?.failure) { r.receipt.failure = correctionReceipt.failure; r.receipt.incomplete = true; }
  log('[ppt-pipeline-v2] ' + r.receipt.summary);
  return r;
}

async function generateOnePageDetail({
  aiClient,
  page,                    // { pageType, title, sourceSection, sourceDesignSection }
  sectionExcerpt,          // 该 page 对应的素材（design slice 或 讲稿段落）
  courseName,
  totalHours,
  courseContext = {},
  mainAccentColor = '',
  courseTheme = null,
  escalationNote = '',     // 空心重试第二枪的升级指令（首轮为空）
  lessonTopic = '',        // G7 生成侧修复（2026-07-04）：本讲主题——此前只有课程名，
                           //   模型不知道本讲讲什么 → 总结页写成课程级泛化话术（L3 judge 两次抓到的漂移根因）
  courseMaterials = [],    // 2026-08-09 Sprint C1：页面级素材检索（按本页标题聚焦取段）
  lessonNumber = 0,        // 2026-08-10 Graph 直连：按课命名文件整篇入围检索
  usedPassageKeys = null,  // 2026-08-10 跨页去重：整节共享的"已用素材段"集合（防多页同质）
  usedImageMotifs = null,  // 2026-08-14 反雷同变量C：整节共享的"已用画面主体"集合（防配图撞意象）
  storyboardEntry = null,  // 方案A：叙事板给本页指定的意象 { method, concept, visual, hook }
  storyboardOthers = '',   // 方案A：本节其余页意象一览（禁撞车参照）
  fivePhase = true,        // 2026-09-28：false = 非五段设计（非广纺织）→ 按本节教学环节组织版 prompt；默认 true 保持原行为
  layoutByPageType = null, // 2026-10-01：规范包 ppt.layoutByPageType（页型 → 默认版式）；null = 按 fivePhase 取内置包
}) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    throw new Error('未提供有效的 AI 客户端');
  }

  const systemPrompt = loadPrompt(fivePhase ? 'ppt-page-detail' : 'ppt-page-detail-flexible') + '\n' + loadPrompt('ppt-reference-theme');

  // ── Sprint C1 页面级素材检索：确定性、零 AI ──────────────────────────
  //   变体3（两轮重考实证）：改**白名单**——只给真正吃案例/数据的页型注入素材块。
  //   变体1/2 对全部内容页注入时，导入/素养/任务页只能命中弱相关段落，无关文本
  //   稀释注意力 → 这些页大面积空心（重试 6→8，基线才 0-2）。弱锚页保持原样 prompt。
  const MATERIAL_PAGE_TYPES = ['知识讲解', '操作步骤', '验收标准', '课堂练习', '动态练习'];
  let pageMaterialBlock = '';
  const suppliedMaterials = [];
  let lineageMaterials = [];
  try {
    if (Array.isArray(courseMaterials) && courseMaterials.length
      && MATERIAL_PAGE_TYPES.includes(String(page.pageType || ''))) {
      const tr = require('../services/textbook-retrieval.service');
      const hit = await tr.retrieveForLessonAsync(courseMaterials, {
        topic: String(lessonTopic || ''),
        keyPoints: [String(page.title || ''), String(page.summary || '')].filter(Boolean),
        lessonNumber: Number(lessonNumber) || 0,   // Graph 直连：按课文件整篇入围
      }, {
        purposes: ['content', 'example'], maxChars: 1200,
        excludeKeys: usedPassageKeys || undefined,   // 跨页去重：别的页用过的段不再拿
      });
      if (hit.ok && hit.passages.length) {
        suppliedMaterials.push(...hit.passages.map(p => ({ source: p.source, index: p.index, excerpt: String(p.text || p.content || '').slice(0, 400) })));
        pageMaterialBlock = tr.renderTextbookBlock(hit, { usage: 'ppt', phaseName: page.title || '本页' });
        lineageMaterials = require('../services/product-lineage.service').suppliedPassages(courseMaterials, hit.passages, { lessonNumber: Number(lessonNumber) || 0 });
        // 认领本页用到的段落——后续页不再重复注入同一案例（老师审计：惨案连出 3 页）
        if (usedPassageKeys instanceof Set) {
          hit.passages.forEach((p) => usedPassageKeys.add(`${p.source}#${p.index}`));
        }
      }
    }
  } catch (error) { if (require('../services/material-use-projection.service').isDecisionError(error)) throw error; /* 其它检索失败维持原行为 */ }

  const contextLines = [];
  if (courseContext.softwareTools) contextLines.push(`软件工具：${courseContext.softwareTools}`);
  if (courseContext.jobTargets) contextLines.push(`岗位：${courseContext.jobTargets}`);
  if (courseContext.industryScenarios) contextLines.push(`行业场景：${courseContext.industryScenarios}`);
  if (courseContext.boundaries) contextLines.push(`教师确认的内容边界：${courseContext.boundaries}`);
  if (courseContext.learnerProfile) contextLines.push(`学情：${courseContext.learnerProfile}`);
  // 2026-08-21 本体 v2 一期（INV8）：课程级事实（考核框架/平台/身份）只许引用不许自定义
  if (courseContext.courseFactsText) contextLines.push(courseContext.courseFactsText);

  const sourceDesignSection = page.sourceDesignSection || page.sourceSection || '';
  const isDesignFirst = Boolean(page.sourceDesignSection);

  const userPrompt = [
    courseTheme ? `## 老师确认的视觉主题\n${JSON.stringify(courseTheme)}` : '',
    `## 课程信息`,
    `- 课程名：${courseName || '未命名课程'}`,
    // G7 反漂移（2026-07-04）：本讲主题必须显式在场——否则模型只认课程名，
    //   内容退化成整门课通用话术（"回顾服装产品传播核心要点"式漂移，L3 judge 两次实锤）
    lessonTopic ? `- **本讲主题：${lessonTopic}**（本页所有内容必须扣住本讲；凡"放到本课程任何一节都成立"的泛化句一律禁止）` : '',
    `- 学时：${totalHours || 1}`,
    contextLines.length ? `- 上下文：${contextLines.join(' | ')}` : '',
    `- 整门课主 accentColor（mainAccentColor）：${mainAccentColor}`,
    '',
    `## 本页元信息（已由第一阶段确定，保持一致）`,
    `- pageType：${page.pageType}`,
    `- title：${page.title}`,
    `- sourceDesignSection：${sourceDesignSection}`,
    `- sourceSection（兼容字段，与 sourceDesignSection 同值）：${sourceDesignSection}`,
    '',
    sectionExcerpt
      ? [
          isDesignFirst
            ? `## 本页对应的教学设计字段内容（v4.2.0 素材来源——detail 细节必须由此提炼）`
            : `## 本页对应的讲稿章节原文（详细化的依据）`,
          sectionExcerpt.slice(0, 2000),
        ].join('\n')
      // 簇P0-1（Codex 第2轮 2026-06-07）：缺锚点时禁止"自由发挥"——那正是第2节
      //   "本页围绕课堂目标进行结构化讲解"占位页的根因。改为：紧扣 title + 真实课程上下文，
      //   宁可少写具体点，也禁止输出空话占位；并由下面的"反占位铁律"统一兜。
      : [
          `## 本页无明确教学设计字段锚点`,
          `- 只允许围绕「title=${page.title}」+ 上方真实课程信息展开，写**具体、可教**的内容点；`,
          `- 严禁用"围绕课堂目标进行结构化讲解 / 组织内容讲解"这类空话占位；`,
          `- 若你确实缺乏可写的具体素材，keyContent 宁可只给 2-3 条最确定的要点，也不要编造或灌水。`,
        ].join('\n'),
    '',
    pageMaterialBlock,
    // 2026-08-14 反雷同变量C（跨页意象去重）：AI 每页独立生成互不知情——run2 实测
    //   三个知识讲解页全撞"裂纹玻璃窗"。与素材 usedPassageKeys 同款机制：把本节已用
    //   画面主体传给后续页，禁止重复。
    // 方案A（2026-08-27 老师拍板）：叙事板指定的本页意象——imagePrompt 必须以它为画面主体展开
    storyboardEntry ? [
      `## 🎬 本页视觉意象（叙事板已为整节统一编排，imagePrompt **必须以此为画面主体**展开细化）`,
      `- 手法：${storyboardEntry.method}${storyboardEntry.concept ? ` · 概念内核：${storyboardEntry.concept}` : ''}`,
      `- 意象：${storyboardEntry.visual}`,
      storyboardEntry.hook ? `- 好奇点（讲解时揭晓）：${storyboardEntry.hook}` : '',
      `- 你的任务：把这个意象展开成完整 imagePrompt（补构图/光线/氛围细节，保持画面无任何文字）。`,
    ].filter(Boolean).join('\n') : '',
    storyboardOthers ? `## 本节其余页的意象一览（imagePrompt 禁止与它们撞主体）\n${storyboardOthers}` : '',
    (usedImageMotifs instanceof Set && usedImageMotifs.size)
      ? [
          `## ⚠ 本节其他页已使用的画面主体（imagePrompt 禁止再以这些为主体，必须换一个意象）`,
          ...[...usedImageMotifs].map((m) => `- ${m}`),
        ].join('\n')
      : '',
    // 簇P0-1：反占位铁律（无论有无锚点都生效）——导出前质检门禁会按同款关键词硬拦不让导出。
    `## 反占位铁律（必须遵守）`,
    `- ❌ 禁止出现："本页围绕课堂目标进行结构化讲解""围绕课堂目标组织内容讲解""结构化讲解"等空话；`,
    `- ❌ 禁止与本节 title/主题无关的内容（如安全课不得写"传播渠道/海报投放"，档案课不得写"陈列传播"）；`,
    `- ✅ keyContent 每条都要是落到本节主题的**具体知识点/操作步骤/案例**，不是泛泛的教学动作描述。`,
    '',
    escalationNote,
    suppliedMaterials.length ? [
      '本页可用出处编号。只有直接采用并支持本页具体内容的片段才填入 sourceNumbers（整数数组），没有采用则返回空数组。',
      ...suppliedMaterials.map(({source, index}, i) => (i + 1) + '：' + source + '·第' + index + '段'),
    ].join('\n') : '',
    `请生成本页的完整 JSON 详情。其中 layoutType / accentColor / themeMode 三字段按 system prompt 的决策表填写：`,
    `  - layoutType：从 hero / two-column / image-bleed / diagram-center / quote / table / bullet-list 七选一`,
    `  - accentColor：采用已确认主题强调色 ${mainAccentColor}`,
    `  - themeMode：按已确认背景的明暗填写，不按页型覆盖主题`,
  ].filter(Boolean).join('\n');

  const rawText = await aiClient.chatJson({
    systemPrompt,
    userPrompt,
    temperature: 0.3,
    disableThinking: true,
    maxTokens: 1500,
  });

  const parsed = parseJsonFromText(rawText);

  // 合并 + 兜底
  //   pageType/title/section 由阶段 1 决定，阶段 2 不允许改写——避免"谢谢"页被误改成其他类型
  // Codex审计④（2026-06）：keyContent 常带 "1." / "2." / "• 3、" 行首枚举符 → 渲染层再加编号 = 双重编号污染。
  //   单一卡点：解析层统一剥行首枚举符（数字./顿号/圆点/破折号），编号交给渲染器决定。
  //   仅剥"项目符号"或"数字+分隔符(./、/))"，绝不裸吃数字（避免误删"3类传播"的 3）
  const stripEnum = (s) => {
    const t = String(s);
    const out = t.replace(/^[\s>]*(?:[•·▸◦\-—]\s*)?(?:\d{1,2}[.、)）]\s*)?/, '').trim();
    return out || t.trim();
  };
  // 2026-08-10 C15 契约对齐：prompt 要求 25-60 字完整叙事句，此处旧的 slice(0,30) 会把句子
  //   拦腰砍断（老师实测：'加gette' / '改' 等半句，数字锚点全在被砍掉的后半句里）。
  //   上限放到 70（60 字 + 缓冲），仅防 AI 失控灌水，不再参与"信息形态"裁决。
  // 2026-10-03 老师核查 FDE 第 1 节 S6 第 1 条止于「……挖掘模糊」：70 字硬切仍会拦腰截断——改为 120 字内在标点处断开
  //   （唯一实现 shared/ppt-page-dedupe.capPoint；导出端本来就会缩字号 → 两栏 → 续页）
  const keyContent = Array.isArray(parsed.keyContent)
    ? parsed.keyContent.filter(Boolean).map((x) => require('../../shared/ppt-page-dedupe').capPoint(stripEnum(x))).filter(Boolean).slice(0, 5)
    : [];

  // 2026-05-16 v4.1.4 Phase 2：layoutType / accentColor / themeMode 兜底
  let layoutType = String(parsed.layoutType || '').trim().toLowerCase();
  const _layoutMap = layoutByPageType || pptLayoutByPageType(fivePhase);
  if (!VALID_LAYOUT_TYPES.has(layoutType)) {
    layoutType = defaultLayoutTypeFor(page.pageType, keyContent.length, _layoutMap);
  }
  let accentColor = courseTheme?.accentColor || '';
  if (accentColor && !/^#[0-9A-Fa-f]{6}$/.test(accentColor)) accentColor = '';  // 非法 hex → 走主色
  let themeMode = defaultThemeModeFor(page.pageType, layoutType, courseTheme);
  if (themeMode !== 'light' && themeMode !== 'dark') {
    themeMode = defaultThemeModeFor(page.pageType, layoutType, courseTheme);
  }

  // 吕老师视频0506 根治：内容图（mindmap/flowchart/compare/cards）→ 结构化数据走代码渲染。
  //   有效 diagram 时强制清空 imagePrompt（不走文生图），由 diagram-renderer 出清晰中文图。
  let diagram = (parsed.diagram && typeof parsed.diagram === 'object') ? parsed.diagram : null;
  let hasDiagram = isContentDiagram(diagram);

  // 簇A（2026-06 吕老师bug1）：文档/证书/表格/数据/分析类主题页 → seedream 会画一堆乱码假字。
  //   一律不走文生图：若 AI 仍给了文档型 imagePrompt 且没 diagram，则把 keyContent 转成 cards
  //   代码渲染（真实字体、零乱码）。证书/能力表/数据榜单等再也不会出乱码配图。
  // 2026-06-08（理想课件对照）：只拦"画面本身就是文字/图表/单据"的页 → 代码渲染（真字体零乱码）。
  //   收窄：删掉 档案/文档/数据/统计/分析/评估/图谱/量表/维度/档位 等"概念/主题词"——
  //   这些页完全可以配【无文字实景/实物/人物】AI 图（理想案例 deck3/4 正是如此，零乱码且丰富），
  //   过去一刀切转 cards 反而破坏了配图丰富度与语义匹配。真·表格/图表/证书/榜单才转代码。
  const DOC_SUBJECT_RE = /证书|奖状|表彰|榜单|名单|表格|报表|台账|问卷|量规|评分表|评估表|能力表|清单|界面截图|表单|证件|单据|柱状图|折线图|饼图|雷达图|思维导图|流程图|看板|信息图|图表|二维码/;
  const looksDocImage = !hasDiagram
    && DOC_SUBJECT_RE.test(String(parsed.imagePrompt || '') + ' ' + String(page.title || ''));
  if (looksDocImage && keyContent.length) {
    diagram = {
      diagramType: 'cards',
      title: String(page.title || parsed.title || '').slice(0, 24),
      cards: keyContent.slice(0, 6).map((k) => ({ title: String(k).slice(0, 20), points: [] })),
    };
    hasDiagram = isContentDiagram(diagram);
    console.log(`[ppt-pipeline-v2] 簇A：P「${page.title}」文档型 imagePrompt → 转 cards 代码渲染（防乱码）`);
  }

  // 配图重平衡B（2026-06-08·学理想课件 deck3）：单一实物主体页 → 抠图对象模式。
  //   出图时画"单主体 + 纯净浅色背景"，生图后去背景→透明抠图，渲染层摆到主题底色面板上
  //   （像服装陈列/古画陈列）。仅当本页配的是实景图(非diagram)且主体是可孤立实物时启用。
  let finalImagePrompt = hasDiagram ? '' : String(parsed.imagePrompt || '').slice(0, 200);
  // 配图重平衡B（2026-06-08 真机校准）：抠图只对"单一可孤立主体"页有效——多物体的全景/实景
  //   场景图去背会残留杂物(像四宫格composite那样脏)。所以严格区分：
  //   命中单主体词 且 不含场景群物词 才走抠图；否则就是普通实景图(走A)。
  const SINGLE_SUBJECT_RE = /单品|样衣特写|一件[^，。]*(服|衣|裙|裤|鞋|包)|单一主体|主体特写|产品特写|实物特写|模特身着|人物肖像|一幅(古画|画作)|一件(展品|文物|绣品)/;
  const SCENE_RE = /全景|实景|室内|场景|工作室|教室|课堂|实训室|现场|环境|空间|陈列室|车间|店内|桌面散落|整齐摆放|围坐|分组/;
  let cutoutMode = false;
  if (finalImagePrompt && !hasDiagram
      && SINGLE_SUBJECT_RE.test(finalImagePrompt + ' ' + String(page.title || ''))
      && !SCENE_RE.test(finalImagePrompt)) {
    cutoutMode = true;
    if (!/纯净|纯色背景|浅灰背景|白色背景|studio|棚拍|抠图/.test(finalImagePrompt)) {
      finalImagePrompt = `${finalImagePrompt}，单一主体居中、纯净浅灰背景、产品摄影棚柔光、主体边缘清晰`.slice(0, 200);
    }
    console.log(`[ppt-pipeline-v2] B：P「${page.title}」单一主体 → 抠图对象模式（生图后去背景）`);
  }

  // 反雷同变量C：认领本页画面主体（前15字≈主体短语），后续页禁止重复
  if (usedImageMotifs instanceof Set && String(finalImagePrompt || '').trim()) {
    usedImageMotifs.add(String(finalImagePrompt).slice(0, 15));
  }
  const citedPassages = Array.isArray(parsed.sourceNumbers) ? [...new Set(parsed.sourceNumbers)]
    .filter(number => Number.isSafeInteger(number) && number > 0 && number <= suppliedMaterials.length)
    .slice(0, 5).map(number => suppliedMaterials[number - 1]) : [];
  const summary = [page.summary, ...citedPassages.map(({ source, index }) => `〔来源：${source}·第${index}段〕`)]
    .filter(Boolean).join(' ');
  return {
    courseTheme,
    ...(summary ? { summary } : {}),
    _lineageMaterials: lineageMaterials,
    referenceReceipt: { version: 1, themeSource: courseTheme?.sourceName || '', themeFingerprint: courseTheme?.fingerprint || '', themeRules: courseTheme ? { layout: courseTheme.layout, density: courseTheme.density, marginPercent: courseTheme.marginPercent } : null, materialSources: suppliedMaterials, designSection: sourceDesignSection, status: '待核对', unmet: suppliedMaterials.length ? ['引用准确性与专业正确性待人工核对'] : ['本页无独立素材命中；仅依据上游设计，事实仍需核对'] },
    pageType: String(page.pageType || parsed.pageType),
    title: String(page.title || parsed.title).slice(0, 30),
    subtitle: String(parsed.subtitle || '').slice(0, 60),
    keyContent,
    speakerNotes: String(parsed.speakerNotes || '').slice(0, 300),
    dataPoint: String(parsed.dataPoint || '').slice(0, 80),
    caseExample: String(parsed.caseExample || '').slice(0, 100),
    interactionPrompt: String(parsed.interactionPrompt || '').slice(0, 80),
    imagePrompt: finalImagePrompt,
    // 配图重平衡B：抠图对象模式标记（生图后去背景 + 渲染层摆主题底色面板）
    cutoutMode,
    // 2026-06 吕老师：配图底部中文图注（概要解释配图主题）。由 Canvas 真实字体叠加 → 零乱码，
    //   图片本身仍守零文字铁律。AI 没给则留空，由合成层兜底为页标题。
    imageCaption: String(parsed.imageCaption || '').slice(0, 24),
    diagram: hasDiagram ? diagram : null,
    needImage: parsed.needImage !== false,
    // 双字段并存：sourceSection 兼容旧渲染 / sourceDesignSection 新流程权威字段
    sourceSection: sourceDesignSection,
    sourceDesignSection,
    // 2026-05-16 v4.1.4 Phase 2 新增字段
    layoutType,
    accentColor: courseTheme?.accentColor || accentColor,     // '' = 走主色；hex = 单页强调色
    themeMode,
  };
}

/**
 * 主入口：双阶段生成 PPT 完整页面规划
 *
 * @param {Object} params 同原 generatePptPlan 参数（向后兼容）
 * @returns {Promise<{ pages, rawPlan, pageCount, pipeline: 'v2-two-stage' }>}
 */
async function generatePptPlanV2(params) {
  const {
    // 2026-05-16 v4.2.0 Phase A'-3：design-first 主输入
    designContent = null,
    lessonMeta = {},
    // 兼容 v4.1.x：lecture-based 输入
    lectureScript = '',
    courseName,
    totalHours = 1,
    modules = [],
    aiClient,
    prevPages = [],
    lectureSections = [],
    lectureSectionSummary = '',
    courseContext = {},
    externalReferences = [],    // 2026-05-15 v4.1.4：老师上传的外部参考 PPT/素材
    courseMaterials = [],       // 2026-08-09 Sprint C1：备课空间素材（大纲级+页面级两级检索）
    nextLessonTopic = '',       // G8（2026-07-04）：下一讲真实标题（handler 从 schedule/design 取；空=不注入）
    concurrency = 4,           // 第二阶段并发上限
    onProgress = null,          // 2026-05-15 P2-5：进度回调 (event) => void
    sourceMode = null,          // 2026-09-08 来源契约三档（课程设置里选；null=均衡）
    storyboardAiClient = null,
    textDraftOnly = false,
    courseScenes = [],
    visualWorld = null,         // 2026-09-08 本课视觉世界（配图取材锚点库；null=旧规则）
    adultLearners = false,      // 2026-10-04 学员是成年在职人员（handler 用 teaching-mode.isAdultLearners 判；讲者备注不称「同学们」）
    pptLayoutByPageType: layoutByPageTypeParam = null,   // 2026-10-01 规范包 ppt.layoutByPageType（handler 按课程取）；null = 按设计标记取内置包
  } = params;
  const selectedTheme = params.courseTheme || rt.resolveReferenceTheme(externalReferences);
  const courseTheme = textDraftOnly === true && !selectedTheme ? null : rt.requireTheme(selectedTheme);
  // Content references participate in the same per-page retrieval as preparation materials.
  // Style references are never admitted as factual sources.
  const pageMaterials = [...courseMaterials];
  for (const r of externalReferences.filter(r => r?.confirmed && (r.purpose || 'content') === 'content')) {
    const text = String(r.content || '').trim();
    if (text && !pageMaterials.some(m => m.text === text)) pageMaterials.push({ kind: '其他', fileName: r.filename || r.sourceUrl || '内容参考', text, purpose: 'content', tags: ['example'] });
  }



  // 进度推送辅助
  const emit = (phase, payload) => {
    if (typeof onProgress === 'function') {
      try { onProgress({ phase, ...payload }); } catch (_) { /* ignore */ }
    }
  };

  const hasDesign = designContent && typeof designContent === 'object'
    && (designContent.teachingObjectives || designContent.inClass || designContent.keyPoints);
  const mode = hasDesign ? 'design-first' : 'lecture-fallback';
  // 2026-09-28：非五段设计（phaseMode='flexible'，非广纺织）→ 课件按设计实际的 N 个环节组织（大纲 / 单页 / 路线图摘要）
  const _flexDesign = Boolean(hasDesign && !designUsesFivePhase(designContent));
  const _layoutMap = layoutByPageTypeParam || pptLayoutByPageType(!_flexDesign);
  console.log(`[ppt-pipeline-v2] 输入模式：${mode}（design=${hasDesign ? 'Y' : 'N'} / lecture=${lectureScript ? 'Y' : 'N'}）`);

  // 能力边界 B1（2026-07-06 老师定标）：教学环节 phases 与教学目标【同时缺失】= 必须拒，
  //   显式报错让老师补素材，禁止编造教学内容硬出一套 PPT（H14 精神：缺就报，不许猜）。
  //   只缺其一 = 可生成，console.warn 标注缺失（差距引擎收割；prompt 缺锚规则兜内容质量）。
  if (hasDesign) {
    const phasesObj = designContent.inClass?.phases ?? designContent.phases;
    const noPhases = !phasesObj || (Array.isArray(phasesObj) ? phasesObj.length === 0 : Object.keys(phasesObj).length === 0);
    const to = designContent.teachingObjectives || {};
    const noObjectives = !String(to.knowledge || '').trim() && !String(to.skill || '').trim() && !String(to.emotion || '').trim()
      && !(Array.isArray(to) && to.length);
    if (noPhases && noObjectives) {
      throw new Error('教学设计缺少「教学环节」和「教学目标」，无法生成课件——请老师先补全教学设计（缺一不可编造）');
    }
    if (noPhases) console.warn(`[ppt-pipeline-v2] ⚠ ${NO_PHASES_WARN}，已按现有素材生成（内容以目标/重难点为锚）`);
    if (noObjectives) console.warn('[ppt-pipeline-v2] ⚠ 教学设计缺教学目标，已按现有素材生成（内容以环节/重难点为锚）');
  }

  // ── 阶段 1：生成大纲 ──────────────────────────────────────────────────
  await emit('outline-start', { totalHours, mode });
  console.log(`[ppt-pipeline-v2] 阶段 1：生成 ${totalHours} 学时课程的 PPT 大纲…`);
  const outline = await generateOutline({
    aiClient,
    designContent, lessonMeta,           // v4.2.0 design-first
    lectureScript,                       // v4.1.x 兼容
    courseName, totalHours, modules,
    lectureSections, lectureSectionSummary,
    externalReferences, courseTheme,
    courseMaterials,                     // Sprint C1：大纲级素材检索
    blueprintText: courseContext.blueprintText,
  });
  // 秒停：大纲阶段被取消 → 直接中止
  if (isGenerationCancelled()) throw makeCancelledError();
  // 2026-09-06（准则 4 静默反模式绝育）：AI 大纲 0 页以前静默往下走，到 confirm 才报"页级框架不能为空"，错误离现场 200 秒——这里就炸
  if (!outline.pages.length) throw new Error('AI 大纲返回 0 页（模型没按 JSON 给出 pages，或教学设计内容不足）——请重试；反复出现请检查该节教学设计是否有教学环节');
  console.log(`[ppt-pipeline-v2] 大纲完成：${outline.pages.length} 页`);
  await emit('outline-done', { totalPages: outline.pages.length });

  // ── 准备素材切片（design 优先，lecture 兜底）──────────────────────────
  let sectionSlices = {};
  if (hasDesign) {
    sectionSlices = _sliceDesignBySection(designContent, lessonMeta);
    const sliceKeys = Object.keys(sectionSlices);
    console.log(`[ppt-pipeline-v2] design 切片：${sliceKeys.length} 个字段命中 (${sliceKeys.join(', ')})`);
  } else {
    const sectionTitles = outline.pages.map((p) => p.sourceSection).filter(Boolean);
    sectionSlices = _sliceLectureBySection(lectureScript, sectionTitles);
    console.log(`[ppt-pipeline-v2] 讲稿切片：${Object.keys(sectionSlices).length} 个章节命中`);
  }

  // 2026-06-08（C 主题配色）：按【本节主题】选主色——安全课沉稳蓝/国风文化朱红/档案青绿…，
  //   不再整门课一个固定粉。lessonMeta.topic 优先，回退课程名关键词。
  const mainAccentColor = courseTheme?.accentColor || '';
  console.log(`[ppt-pipeline-v2] 本节主色：${mainAccentColor}（主题：${lessonMeta?.topic || courseName}）`);

  // ── 阶段 1.5：视觉叙事板（方案A · 2026-08-27 老师拍板）────────────────
  //   整节一次编排"每页一个意象"——并发逐页生成互相看不见，只有这里能查重和排节奏。
  //   两种版式模式（广纺织/跟随参考）共用：意象决定"画什么"，模板决定"什么风格"。
  // Text drafts go straight from outline to page copy. Visual planning has its own teacher review.
  const { board: storyboard, receipt: visualReceipt } = textDraftOnly
    ? { board: null, receipt: null }
    : await generateStoryboardAudited({
    courseScenes,
    aiClient: storyboardAiClient || aiClient,
    pages: outline.pages.map((p, i) => ({ pageNumber: p.pageNumber || i + 1, pageType: p.pageType, title: p.title, visualSourceContent: sectionSlices[p.sourceDesignSection || p.sourceSection] || p.keyContent || p.summary || '' })),
    courseName,
    lessonTopic: String(lessonMeta?.topic || ''),
    courseContext,   // F58：隐喻库按领域匹配注入
    visualWorld: require('../services/visual-world.service').worldForLesson(visualWorld, lessonMeta?.lessonNumber),     // 2026-09-08 本课视觉世界：course 档强制锚点 + 审计 + 定点重排
  });
  if (storyboard) console.log(`[ppt-pipeline-v2] 叙事板完成：${storyboard.size} 页意象已编排`);
  const storyboardOthersFor = (pageNumber) => {
    if (!storyboard) return '';
    return [...storyboard.entries()]
      .filter(([n]) => n !== Number(pageNumber))
      .map(([n, b]) => `- P${n}：${b.visual.slice(0, 40)}`)
      .join('\n');
  };

  // ── 阶段 2：并发生成每页详情 ─────────────────────────────────────────
  console.log(`[ppt-pipeline-v2] 阶段 2：并发 ${concurrency} 路生成每页详情…`);
  await emit('detail-start', { totalPages: outline.pages.length, concurrency });

  let completedCount = 0;
  // 跨页去重：整节共享"已用素材段"集合。检索是各页任务的同步前缀（首个 await 之前），
  //   JS 单线程下天然串行，无竞态；先跑的页先认领段落。
  const usedPassageKeys = new Set();
  const usedImageMotifs = new Set();   // 2026-08-14 反雷同变量C：本节已用画面主体
  const results = await withConcurrency(outline.pages, concurrency, async (page, idx) => {
    // v4.2.0：design-first 优先按 sourceDesignSection 取片，向下兼容 sourceSection
    const sliceKey = page.sourceDesignSection || page.sourceSection || '';
    const designParts = [];
    if (sectionSlices[sliceKey]) designParts.push({ key: sliceKey, limit: 2000 });
    let excerpt = sectionSlices[sliceKey] || '';
    // G8：总结收束页追加"下节预告"真实素材——prompt 只在素材里真有下节信息时才写预告，
    //   这里喂的是 handler 从 schedule/design 取到的真标题（取不到 nextLessonTopic 为空=不注入）。
    if (nextLessonTopic && String(page.pageType || '').includes('总结收束')) {
      excerpt = `${excerpt}\n\n【下节预告素材（来自真实进度表/教学设计，可写入下节预告）】下一节主题：${nextLessonTopic}`;
    }
    // 2026-10-02 老师核查第1节：致谢页没拿到下节标题只能编（「核心命令实操」与总结页「选对模型」矛盾）——非五段课程致谢页同样喂真标题（广纺织 prompt 原样）
    // 2026-10-03 设计的课后作业原来没切片喂给课件（总结页只能编）——非五段课程总结页带上设计原文
    if (_flexDesign && /总结/.test(String(page.pageType || ''))) {
      const _hw = require('../../shared/ppt-design-alignment').homeworkOf(designContent);
      if (_hw.length) {
        designParts.push({ key: 'homework' });
        excerpt = `${excerpt}\n\n【本节课后作业（教学设计原文，写作业只能照此写，不得另编）】\n${_hw.map((h, i) => `${i + 1}. ${h}`).join('\n')}`;
      }
    }
    if (_flexDesign && /谢谢|感谢/.test(String(page.pageType || ''))) {
      excerpt = `${excerpt}\n\n【致谢页写作约束】${nextLessonTopic ? `若写下节预告，只能写真实进度表里的下一节：${nextLessonTopic}；` : '没有下节信息，不写下节预告；'}不要编造平台名称、答疑时效、助教安排等素材里没有的承诺。`;
    }
    // J-P1（2026-07-06 晨报稳定缺陷·与 G7 同型根因）：路线图页锚点只有"启-导入"切片，
    //   模型看不见其余环节 → 概览只列 1 条。把五段法全部切片的摘要喂给它（给信息，不喊口号）。
    if (String(page.pageType || '').includes('路线图') && _flexDesign) {
      // 2026-09-28 非五段：按设计实际的 N 个环节给摘要（有几个列几个，不凑 ≥4、不套五段）
      const brief = flexPhaseList(designContent)
        .map((x) => (sectionSlices[x.key] ? String(sectionSlices[x.key]).slice(0, 200) : ''))   // 切片首行已是「【环节名】（时长）」
        .filter(Boolean).join('\n');
      designParts.push(...flexPhaseList(designContent).filter(x => sectionSlices[x.key]).map(x => ({ key: x.key, limit: 200 })));
      if (brief) excerpt = `${excerpt}\n\n【本节全部教学环节摘要（路线图页必须按顺序逐环节列出并带时间，环节名照搬）】\n${brief}`;
    } else if (String(page.pageType || '').includes('路线图')) {
      const phaseKeys = ['phases.启-导入', 'phases.授-讲授', 'phases.创-实操', 'phases.展-反馈', 'phases.拓-总结'];
      designParts.push(...phaseKeys.filter(key => sectionSlices[key]).map(key => ({ key, limit: 200 })));
      const brief = phaseKeys
        .map((k) => (sectionSlices[k] ? `【${k.split('.')[1]}】${String(sectionSlices[k]).slice(0, 200)}` : ''))
        .filter(Boolean).join('\n');
      if (brief) excerpt = `${excerpt}\n\n【本节全部教学环节摘要（路线图页必须逐环节列出 ≥4 条并带时间）】\n${brief}`;
    }
    // 秒停：已取消则不再发起本页生成，快速失败（后面整体抛 CANCELLED 中止整节）
    if (isGenerationCancelled()) throw makeCancelledError();
    try {
      // D6：撞限流不再立即兜底——退避重试（callWithBurstBackoff）
      let detail = await callWithBurstBackoff(() => generateOnePageDetail({
        aiClient, page,
        sectionExcerpt: excerpt,
        courseName, totalHours, courseContext,
        mainAccentColor, courseTheme,
        lessonTopic: String(lessonMeta?.topic || ''),   // G7 反漂移：每页都知道本讲讲什么
        courseMaterials,                                // Sprint C1：页面级素材检索
        lessonNumber: Number(lessonMeta?.lessonNumber) || 0,   // Graph 直连
        usedPassageKeys,                                // 跨页去重
        usedImageMotifs,                                // 反雷同变量C：跨页意象去重
        storyboardEntry: storyboard ? storyboard.get(Number(page.pageNumber || idx + 1)) || null : null,   // 方案A
        storyboardOthers: storyboardOthersFor(page.pageNumber || idx + 1),
        fivePhase: !_flexDesign,
        layoutByPageType: _layoutMap,
      }), `第 ${idx + 1} 页详情`);
      // rubric-ppt P2：产出后就地质检——空心页带升级指令重试 1 次，仍空心则标记 _hollow
      //   计入 failedCount（批量质量隔离标"需重试"，导出门禁 checkEchoPages 二道拦截）。
      if (isHollowDetail(page, detail)) {
        console.warn(`[ppt-pipeline-v2] 第 ${idx + 1} 页「${page.title}」空心（实质要点<2），升级指令重试 1 次`);
        if (isGenerationCancelled()) throw makeCancelledError();
        detail = await callWithBurstBackoff(() => generateOnePageDetail({
          aiClient, page,
          sectionExcerpt: excerpt,
          courseName, totalHours, courseContext,
          mainAccentColor, courseTheme,
          escalationNote: HOLLOW_ESCALATION_NOTE,
          lessonTopic: String(lessonMeta?.topic || ''),
          courseMaterials: pageMaterials,
          lessonNumber: Number(lessonMeta?.lessonNumber) || 0,   // Graph 直连
          usedPassageKeys,                                       // 跨页去重
          usedImageMotifs,                                       // 反雷同变量C
          storyboardEntry: storyboard ? storyboard.get(Number(page.pageNumber || idx + 1)) || null : null,   // 方案A
          storyboardOthers: storyboardOthersFor(page.pageNumber || idx + 1),
          fivePhase: !_flexDesign,
          layoutByPageType: _layoutMap,
        }), `第 ${idx + 1} 页空心重试`);
        if (isHollowDetail(page, detail)) {
          detail._hollow = true;
          console.warn(`[ppt-pipeline-v2] 第 ${idx + 1} 页重试后仍空心，标记 _hollow（不静默交付）`);
        }
      }
      completedCount++;
      await emit('detail-page-done', { current: completedCount, total: outline.pages.length, pageTitle: page.title });
      const supplied = excerpt.slice(0, 2000);
      const sections = designParts.flatMap(({ key, limit }) => {
        const candidate = key === 'homework'
          ? require('../../shared/ppt-design-alignment').homeworkOf(designContent).map((h, i) => (i + 1) + '. ' + h).join('\n')
          : String(sectionSlices[key] || '').slice(0, limit);
        const position = candidate ? excerpt.indexOf(candidate) : -1;
        if (position < 0 || position >= supplied.length) return [];
        const available = supplied.length - position;
        return [{ key, limit: candidate.length > available ? available : limit }];
      });
      return { ...detail, _lineageDesignParts: sections };
    } catch (e) {
      if (stopsBatch(e)) throw e;
      console.warn(`[ppt-pipeline-v2] 第 ${idx + 1} 页详情生成失败：${e.message}，使用兜底`);
      completedCount++;
      await emit('detail-page-done', { current: completedCount, total: outline.pages.length, pageTitle: page.title, error: e.message });
      const fallbackLayout = defaultLayoutTypeFor(page.pageType, 0, _layoutMap);
      return {
        pageType: page.pageType,
        title: page.title,
        subtitle: '',
        keyContent: [],
        speakerNotes: excerpt.slice(0, 200) || '（素材切片缺失，建议手动补充）',
        dataPoint: '',
        caseExample: '',
        interactionPrompt: '',
        imagePrompt: `${courseName || '课程'}相关教学场景图，${page.title}`,
        needImage: true,
        sourceSection: sliceKey,
        sourceDesignSection: sliceKey,
        layoutType: fallbackLayout,
        accentColor: '',
        themeMode: defaultThemeModeFor(page.pageType, fallbackLayout),
        _generateError: e.message,
      };
    }
  });

  // 秒停：本节生成期间被取消 → 直接中止整节（不落任何兜底页，交由上层标记"已停止"）
  if (isGenerationCancelled()) throw makeCancelledError();
  let pages = results.map((r) => r.ok ? r.value : r);   // 2026-10-03 let：对齐教学设计会删复述页 / 补目标页
  // failedCount 由三部分组成：
  //   (a) withConcurrency 内部失败（极少，因为 generateOnePageDetail 自己 catch 了）
  //   (b) 返回值里带 _generateError 标记（兜底页）
  //   (c) 返回值里带 _hollow 标记（空心页重试后仍空心，rubric-ppt P2）
  const failedCount = results.filter((r) => !r.ok || r.value?._generateError || r.value?._hollow).length;
  console.log(`[ppt-pipeline-v2] 完成：${pages.length} 页（失败 ${failedCount} 页走兜底）`);

  // 合并 prevPages 的图片（若有，保留老师手工调整过的配图）
  if (Array.isArray(prevPages) && prevPages.length > 0) {
    pages.forEach((p, i) => {
      if (prevPages[i]?.imageDataUri && !p.imageDataUri) {
        p.imageDataUri = prevPages[i].imageDataUri;
        p.imagePrompt = prevPages[i].imagePrompt || p.imagePrompt;
      }
    });
  }

  // 2026-10-03 老师导出被拦「封面缺具体课程主题（当前="课程封面"）」：封面标题是占位词 → 用本节主题（与导出门禁同一份规则；只改占位词，正常标题不动）
  try {
    const fc = require('../../../scripts/verify-delivery-gate').fillGenericCoverTitle(pages, lessonMeta && lessonMeta.topic);
    if (fc.changed) console.log(`[ppt-pipeline-v2] 封面标题「${fc.from}」是占位词 → 用本节主题「${fc.to}」`);
  } catch (e) { console.warn('[ppt-pipeline-v2] 封面标题补齐失败（放行）：' + e.message); }
  // 2026-10-02 页间一致性确定性收口（唯一实现 shared/ppt-closing-consistency）：收尾页下节预告对齐进度表；同一环节多页只留第一页时长。
  //   只对非五段课程（广纺织产物与改动前逐字一致，铁律 6）
  if (_flexDesign) {
    const _cc = require('../../shared/ppt-closing-consistency');
    const _prev = _cc.alignNextLessonPreview(pages, { nextLessonTopic, currentTopic: (lessonMeta && lessonMeta.topic) || '' });
    const _dur = _cc.dedupeSectionDurations(pages);
    if (_prev.length) console.log(`[ppt-pipeline-v2] 下节预告对齐进度表：改 ${_prev.length} 处（${_prev.map((c) => `P${c.pageNumber}.${c.field}`).join('、')}）`);
    if (_dur.length) console.log(`[ppt-pipeline-v2] 同一环节只留第一页时长：${_dur.map((c) => `P${c.pageNumber}`).join('、')}`);
    // 2026-10-03 跨页去重（唯一实现 shared/ppt-page-dedupe）：讲解页里与前面页重复的要点删掉（步骤 / 验收 / 总结页不动，每页至少留 2 条）
    const _dd = require('../../shared/ppt-page-dedupe').dedupeAcrossPages(pages);
    if (_dd.length) console.log(`[ppt-pipeline-v2] 跨页去重：删 ${_dd.length} 条（${_dd.map((c) => `P${c.pageNumber}≈P${c.like.pageNumber}`).join('、')}）`);
    // 2026-10-03 课件对齐教学设计（唯一实现 shared/ppt-design-alignment）：重难点复述页只留一张、合规提醒只讲一次、路线图不冒充学习目标、
    //   没有目标页就按设计三维目标补、总结页作业用设计课后作业原文
    try {
      const _al = require('../../shared/ppt-design-alignment').alignPagesToDesign(pages, designContent, { adultLearners });
      if (_al.report) {
        pages = _al.pages;
        const rp = _al.report;
        console.log(`[ppt-pipeline-v2] 对齐教学设计：删复述页 ${rp.recapDropped.length}（${rp.recapDropped.map((c) => c.title).join('、')}）· 删重复合规提醒 ${rp.remindersDropped.length} · 路线图改名 ${rp.routeRenamed.length} · 补目标页 ${rp.objectivesAdded ? 1 : 0} · 目标改三维 ${rp.objectivesRewritten ? 1 : 0} · 作业对齐 ${rp.homework ? 1 : 0} · 称呼改成人 ${(rp.addressFixed || []).length}`);
      }
    } catch (e) { console.warn('[ppt-pipeline-v2] 对齐教学设计失败（放行）：' + e.message); }
    // 2026-10-04 第三轮验收：第 1 节 S4 副标题「12 分钟产出可评审 spec 初稿」——数字是编的（素材 / 设计都没有）。
    //   副标题按「·」分段，带无据数字的那一段删掉；要点里的不自动删（交批量复核 PPT-unsupported-numbers + AI 先修）。
    //   核对依据与讲稿同一份（lecture-topic.anchorTextOf：本节素材 + 设计）
    try {
      const lt = require('../services/lecture-topic.service');
      const anchor = lt.anchorTextOf({ notebook: { courseMaterials }, designData: designContent, lessonNumber: lessonMeta && lessonMeta.lessonNumber });
      let dropped = 0;
      for (const p of pages) {
        if (!p || typeof p.subtitle !== 'string' || !/\d/.test(p.subtitle)) continue;
        const segs = p.subtitle.split(/\s*[·｜|]\s*/);
        const keep = segs.filter((s) => !lt.unsupportedNumbers(s, anchor).length);
        if (keep.length === segs.length) continue;
        dropped += segs.length - keep.length;
        p._designFix = [...(Array.isArray(p._designFix) ? p._designFix : []), `副标题删去无据数字：「${segs.filter((s) => !keep.includes(s)).join(' · ').slice(0, 30)}」（素材 / 设计里找不到）`].slice(0, 6);
        p.subtitle = keep.join(' · ');
      }
      if (dropped) console.log(`[ppt-pipeline-v2] 副标题删去无据数字 ${dropped} 段`);
    } catch (e) { console.warn('[ppt-pipeline-v2] 无据数字核查失败（放行）：' + e.message); }
  } else if (hasDesign) {
    // 2026-10-04 广纺织第 4 节核查（老师拍板「只加检查和确定性修正」，生成 prompt 一字不动）：
    //   ① 致谢页「下节课我们将学习服装传播核心要素」与总结页 / 进度表「服装文学传播」矛盾 → 同一个 alignNextLessonPreview 收口；
    //   ② 学习目标页只列了知识目标 → 同一个 ensureObjectivesPage 按设计三维目标改写。其余对齐规则仍只对非五段课程。
    try {
      const _prev = require('../../shared/ppt-closing-consistency').alignNextLessonPreview(pages, { nextLessonTopic, currentTopic: (lessonMeta && lessonMeta.topic) || '' });
      if (_prev.length) {
        _prev.forEach((c) => { const p = pages.find((x) => x && x.pageNumber === c.pageNumber); if (p) p._designFix = [...(Array.isArray(p._designFix) ? p._designFix : []), `下节预告改成进度表的下一节「${nextLessonTopic}」（原来写的是「${String(c.from).slice(0, 30)}」）`].slice(0, 6); });
        console.log(`[ppt-pipeline-v2] 五段：下节预告对齐进度表 ${_prev.length} 处`);
      }
      const obj = require('../../shared/ppt-design-alignment').ensureObjectivesPage(pages, designContent);
      if (obj) { pages = pages.map((p, i) => ({ ...p, pageNumber: i + 1 })); console.log(`[ppt-pipeline-v2] 五段：学习目标页${obj._objectivesRewritten ? '改写为三维' : '按设计补出'}`); }
    } catch (e) { console.warn('[ppt-pipeline-v2] 五段确定性修正失败（放行）：' + e.message); }
  }

  await emit('detail-all-done', { totalPages: pages.length, failedCount });

  // P6 删除（2026-05-18）：动态练习页插入整段下线
  //   v4.3 七阶段工作流：PPT 阶段只产 PPT；练习题独立到「⑤ 课堂互动测验 + 作业」stage
  //   老师反馈："在线测试题环节+课后作业环节，放置在后面。这里没有这个模块啦"
  //   原 v4.2 代码已不再触发（默认 SKIP），但保留代码影响阅读 → 整段删除
  let exerciseInserted = false;
  let exerciseError = null;
  if (false) {  // 永不进入
    try {
      await emit('exercise-start', {});
      const { generateDynamicExercise } = require('../services/ppt-dynamic-exercise.service');
      console.log(`[ppt-pipeline-v2] 🎯 开始生成动态练习页（${pages.length} 页教学内容作为出题素材）`);
      const exerciseStartTime = Date.now();

      const exerciseResult = await generateDynamicExercise({
        aiClient,
        pages,
        courseName,
        totalHours,
      });

      const exerciseElapsed = Date.now() - exerciseStartTime;
      console.log(`[ppt-pipeline-v2] ✅ 动态练习页生成完成（耗时 ${exerciseElapsed}ms，共 ${exerciseResult.exercises?.length || 0} 题）`);

      const exercisePage = exerciseResult.exercisePage;
      // 找到"谢谢"页位置，把 exercisePage 插在它前面；若没找到，追加到末尾
      const thanksIdx = pages.findIndex((p) =>
        String(p.pageType || '').includes('谢谢') ||
        String(p.title || '').includes('谢谢') ||
        String(p.title || '').toLowerCase().includes('thank')
      );
      if (thanksIdx >= 0) {
        pages.splice(thanksIdx, 0, exercisePage);
        console.log(`[ppt-pipeline-v2] 📌 动态练习页插入到第 ${thanksIdx + 1} 位（"谢谢"页前）`);
      } else {
        pages.push(exercisePage);
        console.log(`[ppt-pipeline-v2] 📌 动态练习页追加到末尾（未找到"谢谢"页）`);
      }
      exerciseInserted = true;
      await emit('exercise-done', { exerciseCount: exercisePage.exercises?.length || 0 });
    } catch (exErr) {
      if (stopsBatch(exErr)) throw exErr;
      exerciseError = exErr.message;
      console.error(`[ppt-pipeline-v2] ❌ 动态练习页生成失败：${exErr.message}`);
      console.error(`[ppt-pipeline-v2]    失败原因详情：`, exErr.stack || exErr);
      console.warn(`[ppt-pipeline-v2]    主流程不阻断，将插入"失败提示页"让老师看到`);
      await emit('exercise-failed', { error: exErr.message });

      // 2026-05-16 v4.1.4 Q4：插入失败诊断 placeholder 页，不让老师以为消失了
      const placeholderPage = {
        pageType: '动态练习',
        title: '课堂动态练习（生成失败，可手动重试）',
        subtitle: 'AI 出题失败 · 请点页面下方"重试"按钮',
        keyContent: [
          `失败原因：${exErr.message}`,
          '常见原因 1：AI 返回 JSON 格式不合法',
          '常见原因 2：AI 输出 0 道题（讲稿内容过短）',
          '解决方案 1：在 PPT 阶段点"重新规划页面"重试',
          '解决方案 2：检查讲稿内容是否足够丰富（≥ 3000 字）',
        ],
        speakerNotes: `AI 动态练习生成失败：${exErr.message}。老师可手动在此页编辑题目，或在 PPT 阶段重新规划。`,
        dataPoint: '',
        caseExample: '',
        interactionPrompt: '本页生成失败，请联系老师手动补充题目',
        imagePrompt: '',
        needImage: false,
        sourceSection: '动态练习（失败）',
        layoutType: 'bullet-list',
        accentColor: '#DC2626',   // 红色警示
        themeMode: 'light',
        exercises: [],            // 空数组，前端"练习题 (0)"标签会触发警示
        exerciseHtml: '',
        _generationFailed: true,
        _failureReason: exErr.message,
      };
      const thanksIdx = pages.findIndex((p) =>
        String(p.pageType || '').includes('谢谢')
      );
      if (thanksIdx >= 0) {
        pages.splice(thanksIdx, 0, placeholderPage);
      } else {
        pages.push(placeholderPage);
      }
      console.warn(`[ppt-pipeline-v2]    已插入失败诊断 placeholder（红色警示色）`);
    }
  }

  await emit('all-done', { totalPages: pages.length, exerciseInserted });

  // v4.3.3 Codex Round 10 P1.3：最终 return 前再做一次 pageNumber 确定性写入
  //   保险：即使上游 page detail 生成漏掉，最终输出 100% 有 pageNumber
  pages.forEach((p, i) => { p.pageNumber = Number(p.pageNumber) || i + 1; });

  // 2026-09-08 来源契约：课件审计（知识点覆盖 / 内容页引用率 / 页数是否在内容预算内）——只出账单，不返工
  let sourceReceipt = null;
  try {
    const _scA = require('../services/source-contract.service');
    if (_scA.enabled()) sourceReceipt = _scA.auditPptPages({ pages, designContent: (typeof designContent !== 'undefined' ? designContent : null), mode: _scA.modeOf({ sourceMode }), pageBudget: (outline && outline.pageBudget) || null });
    if (sourceReceipt) console.log('[ppt-pipeline-v2] ' + sourceReceipt.summary);
  } catch (e) { console.warn('[ppt-pipeline-v2] 来源审计失败（不阻断）：' + e.message); }

  return {
    pages,
    rawPlan: { pages, mainAccentColor, courseTheme, sourceReceipt, visualReceipt: (typeof visualReceipt !== 'undefined' ? visualReceipt : null), pageBudget: (outline && outline.pageBudget) || null, ...(outline && outline.phaseCoverage ? { phaseCoverage: outline.phaseCoverage } : {}) },   // rawPlan.pages 同引用，避免漂移；phaseCoverage 仅非五段课程有
    pageCount: pages.length,
    pipeline: 'v2-two-stage',
    sourceReceipt,
    pageBudget: (outline && outline.pageBudget) || null,
    textbookReceipt: (outline && outline.textbookReceipt) || null,   // v4.8 第③批（P1-4）
    ...(outline && outline.phaseCoverage ? { phaseCoverage: outline.phaseCoverage } : {}),   // 2026-09-28 非五段：设计环节覆盖回执
    mode,                  // 'design-first' | 'lecture-fallback'
    failedCount,
    exerciseInserted,
    // 2026-05-16 v4.1.4 Phase 2：返回整门课主色给前端，用于"AI 自主决定"模式下统一渲染
    mainAccentColor,
  };
}

// ── 自检 ────────────────────────────────────────────────────────────────
function selfCheck() {
  const checks = [];

  checks.push({
    name: 'prompts/ppt-outline.md + ppt-page-detail.md 可加载',
    pass: (() => {
      try {
        return loadPrompt('ppt-outline').length > 100 && loadPrompt('ppt-page-detail').length > 100;
      } catch { return false; }
    })(),
  });

  // 章节切片测试（旧 lecture-based）
  checks.push({
    name: '_sliceLectureBySection 按锚点切片',
    pass: (() => {
      const text = '【开场导入】这是开场内容。\n【模块 1】模块一内容。\n【总结收束】结束语。';
      const titles = ['开场导入', '模块 1', '总结收束'];
      const slices = _sliceLectureBySection(text, titles);
      return Object.keys(slices).length === 3 && slices['开场导入']?.includes('开场内容');
    })(),
  });

  // 2026-05-16 v4.2.0 Phase A'-3：design-first 切片测试
  checks.push({
    name: '_sliceDesignBySection 按 design 字段切片',
    pass: (() => {
      const design = {
        lessonMeta: { lessonNumber: 3, topic: '路径动画', theoryHours: 1, practiceHours: 1 },
        teachingObjectives: {
          knowledge: ['理解路径动画原理', '掌握关键帧设置'],
          skill: ['能独立完成路径动画案例'],
          emotion: ['培养细节意识'],
        },
        keyPoints: ['路径绑定', '关键帧节奏'],
        difficulties: ['缓动函数选择'],
        teachingMethods: [{ name: '案例驱动', desc: '从真实案例反推原理' }],
        inClass: {
          phases: [
            { phase: '启-导入', duration: '5min', teacherActions: '播放案例', studentActions: '观察' },
            { phase: '授-讲授', duration: '20min', teacherActions: '演示步骤', studentActions: '跟练' },
            { phase: '创-实操', duration: '30min', teacherActions: '巡场指导', studentActions: '独立完成' },
            { phase: '展-反馈', duration: '15min', teacherActions: '组织互评', studentActions: '展示作品' },
            { phase: '拓-总结', duration: '10min', teacherActions: '点评升华', studentActions: '反思' },
          ],
        },
        assessment: { components: [{ name: '作品完成度', weight: 40 }, { name: '路径准确度', weight: 30 }] },
        ideologicalElements: ['工匠精神'],
      };
      const slices = _sliceDesignBySection(design);
      return slices['lessonMeta']?.includes('路径动画')
        && slices['teachingObjectives.knowledge']?.includes('关键帧')
        && slices['keyPoints']?.includes('路径绑定')
        && slices['phases.启-导入']?.includes('播放案例')
        && slices['phases.授-讲授']?.includes('演示步骤')
        && slices['phases.创-实操']?.includes('巡场')
        && slices['phases.展-反馈']?.includes('互评')
        && slices['phases.拓-总结']?.includes('点评')
        && slices['assessment']?.includes('作品完成度')
        && slices['ideologicalElements']?.includes('工匠精神');
    })(),
  });

  // 并发控制测试
  checks.push({
    name: 'withConcurrency 并发限制',
    pass: (async () => {
      const items = [1, 2, 3, 4, 5];
      const results = await withConcurrency(items, 2, async (n) => n * 2);
      return results.every((r) => r.ok) && results.map((r) => r.value).join() === '2,4,6,8,10';
    }),
  });

  return checks;
}

// 2026-10-05 夜跑 E1 考题按这句话认「缺环节已标注」：2026-09-29 文案从「缺五段法」改成「缺教学环节」后，考卷里写死的旧正则认不出，
//   连挂两次假红灯。文案只在这里定义，考卷 require 它（门禁 verify-eval-instruments 锁住）。
const NO_PHASES_WARN = '教学设计缺教学环节';

module.exports = {
  generatePptPlanV2,
  NO_PHASES_WARN,
  generateOutline,
  generateVisualStoryboard,   // F59：存量课件"仅重排意象"复用（唯一实现）
  generateStoryboardAudited,  // 2026-09-08 叙事板 + 取材审计 + 定点重排（规划与「AI 重排」共用）
  generateStoryboardAudited,  // 2026-09-08 叙事板 + 取材审计 + 定点重排（规划与「AI 重排」共用）
  generateStoryboardAudited,  // 2026-09-08 叙事板 + 取材审计 + 定点重排（规划与「AI 重排」共用）
  withConcurrency,            // 2026-09-08 叙事板 4 路并行用；此前只在 _internal 里 → handler 解构到 undefined，「AI 重排」报 withConcurrency is not a function
  pickMetaphorLibrary,
  // 2026-05-16 v4.1.4 Phase 2 暴露给 export / 前端 / verify

  defaultLayoutTypeFor,
  defaultThemeModeFor,
  VALID_LAYOUT_TYPES,
  generateOnePageDetail,
  selfCheck,
  _internal: {
    _sliceLectureBySection,
    _sliceDesignBySection,            // 2026-05-16 v4.2.0 Phase A'-3
    flexPhaseList,                    // 2026-09-28 非五段：按设计 N 个环节组织课件
    normalizeFlexSectionKey,
    summarizeFlexPhaseCoverage,
    _buildDesignDigestForOutline,     // 2026-05-16 v4.2.0 Phase A'-3
    withConcurrency,
    parseJsonFromText,
    loadPrompt,
  },
};
