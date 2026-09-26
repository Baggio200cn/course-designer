/**
 * micro-video.service.js — 微课视频整套方案生成服务（驭课 Agent v4.0.0 / Phase-9 C-3）
 *
 * 职责：
 *   接收课程上下文 + PPT 大纲，生成微课视频完整方案：
 *     - 旁白脚本（intro/body[]/outro）
 *     - 分镜表（5-6 个镜头）
 *     - 即梦提示词（每镜头独立，9:16 竖屏）
 *     - 拍摄说明（设备/场地/光线/录音）
 *     - 剪辑思路（节奏/转场/音乐/字幕）
 *
 * 与 v3.x 差异：
 *   v3.x 仅 4 段即梦提示词（薄）
 *   v4.0.0 升级为 5 大块完整方案（厚）
 *
 * 关键校验：
 *   - storyboard.length === jimengPrompts.length
 *   - duration 总和 90-150 秒（片头导入视频），每镜 ≤15 秒（2026-08-26 老师拍板）
 *   - aspectRatio 默认 9:16
 *   - style 三选一
 */

const fs = require('fs');
const path = require('path');

const PROMPT_DIR = path.join(__dirname, '../../../prompts');

function loadPrompt(name) {
  return fs.readFileSync(path.join(PROMPT_DIR, `${name}.md`), 'utf8').trim();
}

const ALLOWED_STYLES = ['写实教学风', '扁平卡通风', '国风简约'];
const ALLOWED_TYPES = ['intro', 'content', 'demo', 'closeup', 'outro'];
const MIN_DURATION = 90;    // 2026-08-26 老师拍板：片头导入视频 1 分半起
const MAX_DURATION = 150;   // 2 分半封顶
const MAX_SHOT_DURATION = 15;   // AI 视频单段生成上限——分镜必须切成 ≤15s 片段

// ── JSON 解析 ───────────────────────────────────────────────────────────

function parseMicroVideoJson(rawText) {
  if (!rawText) throw new Error('AI 返回内容为空');
  const trimmed = String(rawText).trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('AI 未返回合法 JSON 对象');
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch (e) {
    throw new Error(`JSON 解析失败：${e.message}`);
  }
}

// ── 数据规整 + 兜底 ──────────────────────────────────────────────────────

function normalizeMicroVideo(parsed, ctx = {}) {
  const safe = parsed || {};
  // F19：兜底风格跟随用户所选（不再一律写实教学风）
  const fallbackStyle = ALLOWED_STYLES.includes(ctx.style) ? ctx.style : '写实教学风';

  // ── narrationScript ──
  const ns = safe.narrationScript || {};
  const narrationScript = {
    intro: {
      text: String(ns.intro?.text || '本微课带你快速掌握核心要点。').trim(),
      duration: Number(ns.intro?.duration) || 10,
      tone: String(ns.intro?.tone || '提问式').trim(),
    },
    body: Array.isArray(ns.body)
      ? ns.body
          .filter((b) => b && (b.narration || b.section))
          .map((b, i) => ({
            section: String(b.section || `知识点 ${i + 1}`).trim(),
            narration: String(b.narration || '').trim(),
            duration: Number(b.duration) || 15,
          }))
          .slice(0, 5)
      : [],
    outro: {
      text: String(ns.outro?.text || '欢迎留言交流。').trim(),
      duration: Number(ns.outro?.duration) || 10,
      callToAction: String(ns.outro?.callToAction || '动手实践一下').trim(),
    },
  };

  // 至少一个 body 段
  if (narrationScript.body.length === 0) {
    narrationScript.body.push({
      section: '核心知识',
      narration: '请补充本节核心讲解。',
      duration: 30,
    });
  }

  // ── storyboard 5-6 个镜头 ──
  let storyboard = Array.isArray(safe.storyboard) ? safe.storyboard : [];
  storyboard = storyboard
    .filter((s) => s && s.shotNumber)
    .map((s, i) => ({
      shotNumber: Number(s.shotNumber) || i + 1,
      duration: Number(s.duration) || 15,
      type: ALLOWED_TYPES.includes(s.type) ? s.type : 'content',
      visualDescription: String(s.visualDescription || '').trim(),
      cameraAngle: String(s.cameraAngle || '中景').trim(),
      props: Array.isArray(s.props) ? s.props.filter(Boolean).map(String) : [],
      lighting: String(s.lighting || '柔光').trim(),
      linkedNarration: String(s.linkedNarration || '').trim(),
    }))
    .sort((a, b) => a.shotNumber - b.shotNumber);

  // ── jimengPrompts —— 必须与 storyboard 一一对应 ──
  // F19：每镜 ≤15 秒硬约束——超限镜头夹到 15s 并计数（供复核层提示重拆镜）
  let shotsOver15 = 0;
  storyboard = storyboard.map((s2) => {
    if (Number(s2.duration) > MAX_SHOT_DURATION) { shotsOver15 += 1; return { ...s2, duration: MAX_SHOT_DURATION }; }
    return s2;
  });
  let jimengPrompts = Array.isArray(safe.jimengPrompts) ? safe.jimengPrompts : [];
  jimengPrompts = jimengPrompts
    .filter((p) => p && p.shotNumber)
    .map((p, i) => ({
      shotNumber: Number(p.shotNumber) || i + 1,
      prompt: String(p.prompt || '').trim(),
      duration: Math.min(MAX_SHOT_DURATION, Number(p.duration) || 15),
      aspectRatio: ['9:16', '16:9', '1:1'].includes(p.aspectRatio) ? p.aspectRatio : '9:16',
      style: ALLOWED_STYLES.includes(p.style) ? p.style : fallbackStyle,
      negativePrompt: String(p.negativePrompt || '').trim(),
    }))
    .sort((a, b) => a.shotNumber - b.shotNumber);

  // 强校验：storyboard.length 必须等于 jimengPrompts.length
  if (storyboard.length === 0) {
    storyboard = [
      { shotNumber: 1, duration: 60, type: 'content', visualDescription: '主讲教师对镜头讲述', cameraAngle: '中景', props: [], lighting: '柔光', linkedNarration: 'body[0]' },
    ];
  }
  if (jimengPrompts.length === 0) {
    jimengPrompts = storyboard.map((s) => ({
      shotNumber: s.shotNumber,
      prompt: `${s.visualDescription}，${s.cameraAngle}，${s.lighting}，竖屏 9:16 教学风`,
      duration: s.duration,
      aspectRatio: '9:16',
      style: fallbackStyle,
      negativePrompt: '',
    }));
  }

  // 数量不一致时按 storyboard 为准补齐 jimengPrompts
  if (jimengPrompts.length < storyboard.length) {
    const existingShotNums = new Set(jimengPrompts.map((p) => p.shotNumber));
    storyboard.forEach((s) => {
      if (!existingShotNums.has(s.shotNumber)) {
        jimengPrompts.push({
          shotNumber: s.shotNumber,
          prompt: `${s.visualDescription}，${s.cameraAngle}，${s.lighting}，竖屏 9:16`,
          duration: s.duration,
          aspectRatio: '9:16',
          style: fallbackStyle,
          negativePrompt: '',
        });
      }
    });
    jimengPrompts.sort((a, b) => a.shotNumber - b.shotNumber);
  }

  // ── shootingGuide ──
  const sg = safe.shootingGuide || {};
  const shootingGuide = {
    equipmentRecommendation: Array.isArray(sg.equipmentRecommendation) && sg.equipmentRecommendation.length > 0
      ? sg.equipmentRecommendation.filter(Boolean).map(String).slice(0, 6)
      : ['手机（iPhone 13+ 或类似）', '三脚架 + 手机夹', '领夹麦克风'],
    location: String(sg.location || '实训室白墙背景').trim(),
    lightingTips: String(sg.lightingTips || '顺光为主，避免逆光').trim(),
    soundTips: String(sg.soundTips || '使用领夹麦，距离嘴 15cm').trim(),
    presenterTips: String(sg.presenterTips || '眼神看镜头，自然停顿').trim(),
  };

  // ── editingGuide ──
  const eg = safe.editingGuide || {};
  const editingGuide = {
    rhythm: String(eg.rhythm || '开头快 → 中间稳 → 结尾收').trim(),
    transitions: Array.isArray(eg.transitions) ? eg.transitions.filter(Boolean).map(String).slice(0, 5) : ['横向滑动', '渐隐切换'],
    music: {
      type: String(eg.music?.type || '轻快电子').trim(),
      volume: String(eg.music?.volume || '人声前置，BGM -20dB').trim(),
    },
    subtitles: {
      style: String(eg.subtitles?.style || '白底黑字方块字幕，置于画面下 1/4').trim(),
      keyPoints: String(eg.subtitles?.keyPoints || '关键名词强调出现').trim(),
    },
    platforms: Array.isArray(eg.platforms) ? eg.platforms.filter(Boolean).map(String) : ['抖音', '视频号', '学习通'],
  };

  // ── 计算总时长 + 校验 ──
  const totalDurationFromShots = storyboard.reduce((s, sh) => s + sh.duration, 0);
  // 2026-09-26 夜测 N2（17 次复现）：模型声称 120 秒但镜头合计只有 70–90 秒，Word 里印的总时长和分镜对不上、L2 校验必挂。
  //   镜头才是真内容（每镜 ≤15s 硬约束），总时长以镜头合计为准；模型声称值留在 _stats.declaredDuration 备查。prompt 不动（2026-07-28 老师拍板）。
  const modelDeclared = Number(safe.duration) || null;
  const declaredDuration = totalDurationFromShots > 0 ? totalDurationFromShots : (modelDeclared || 0);

  // 2026-08-26 F24：平台甄别 sanitize——AI 判定为主，缺失/非法时确定性规则兜底（老师拍板①）
  const paRaw = safe.platformAdvice || {};
  let platformAdvice = {
    target: paRaw.target === 'jojo' ? 'jojo' : (paRaw.target === 'jimeng' ? 'jimeng' : ''),
    reason: String(paRaw.reason || '').trim().slice(0, 120),
    mixNote: String(paRaw.mixNote || '').trim().slice(0, 120),
  };
  if (!platformAdvice.target) {
    try {
      const { inferPlatformAdvice } = require('../../shared/micro-video-prompts');
      platformAdvice = inferPlatformAdvice({ videoTopic: safe.videoTopic, narrationScript, storyboard });
    } catch (_) {
      platformAdvice = { target: 'jimeng', reason: '内容以场景叙事为主（默认）', mixNote: '', inferred: true };
    }
  }

  return {
    courseTitle: String(safe.courseTitle || ctx.courseName || '微课').trim(),
    videoTopic: String(safe.videoTopic || '本节核心要点').trim(),
    // v4.3.3 Codex Round 10 P2.1：明确单位 · durationSec 是新主路径
    //   duration 保留作 legacy alias（v4.4.0 起可只读 durationSec）
    durationSec: declaredDuration,
    duration: declaredDuration,             // legacy alias
    targetAudience: String(safe.targetAudience || ctx.audience || '中职学生').trim(),
    narrationScript,
    storyboard,
    jimengPrompts,
    shootingGuide,
    editingGuide,
    platformAdvice,   // F24：{target:'jimeng'|'jojo', reason, mixNote}（AI 判定或规则兜底）
    _stats: { declaredDuration: modelDeclared,
      shotCount: storyboard.length,
      promptCount: jimengPrompts.length,
      totalDurationFromShots,
      durationInRange: totalDurationFromShots >= MIN_DURATION && totalDurationFromShots <= MAX_DURATION,
      shotsOver15,   // F19：夹前超过 15s 的镜头数（>0 说明 AI 没按单段上限拆镜）
      shotPromptMatch: storyboard.length === jimengPrompts.length,
      generatedAt: new Date().toISOString(),
    },
  };
}

// ── 主入口：生成 ────────────────────────────────────────────────────────

/**
 * 生成微课视频整套方案
 *
 * @param {Object} params
 * @param {Object} params.aiClient
 * @param {string} params.courseName
 * @param {string} [params.videoTopic] - 本微课主题（如"服装海报排版四原则速览"）
 * @param {Object} [params.pptOutline] - 上游 PPT 大纲（用于让 AI 知道讲什么）
 * @param {Object} [params.courseContext]
 * @returns {Promise<{ success: boolean, data?: { microVideo: Object, raw: string }, error?: string }>}
 */
async function generate({ aiClient, courseName, videoTopic = '', pptOutline = null, courseContext = {} , courseMaterials = [], style = '' }) {
  // 2026-08-26 F19：风格真正接线——此前前端下拉根本没传进来，AI 自己随机选
  const videoStyle = ALLOWED_STYLES.includes(style) ? style : '写实教学风';
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    return { success: false, error: '未提供有效的 AI 客户端' };
  }
  if (!courseName) {
    return { success: false, error: '课程名（courseName）不能为空' };
  }

  const systemPrompt = loadPrompt('micro-video');

  // 上游 PPT 大纲（若有）
  let pptHint = '';
  if (pptOutline && Array.isArray(pptOutline.pptPages)) {
    const titles = pptOutline.pptPages
      .slice(0, 8)
      .map((p, i) => `${i + 1}. ${p.title || '页面'}`)
      .join('\n');
    pptHint = ['## 上游 PPT 大纲', titles].join('\n');
  }

  const ctxLines = [
    `课程名称：${courseName}`,
    `视频风格：${videoStyle}（全部镜头统一，画面描述与即梦提示词按本风格的视觉语言规范贯彻）`,
    videoTopic ? `本微课主题：${videoTopic}` : '',
    courseContext.softwareTools ? `软件工具：${courseContext.softwareTools}` : '',
    courseContext.jobTargets ? `面向岗位：${courseContext.jobTargets}` : '',
    courseContext.audience ? `授课对象：${courseContext.audience}` : '',
    courseContext.industryScenarios ? `行业场景：${courseContext.industryScenarios}` : '',
    courseContext.courseFactsText ? `\n${courseContext.courseFactsText}` : '',   // 2026-08-21 INV8 课程级事实
  ].filter(Boolean);

  // ══ 2026-08-07（B 项）：接教师备课空间。微课脚本的画面案例优先取老师素材（真实品牌/数据），旁白知识点以教材为准。
  //   确定性检索（零 AI 筛选），逐段带出处；检索不到 → 不注入、不阻断（H14：不硬凑）。
  let _materialBlock = '';
  try {
    const _retrieval = require('./textbook-retrieval.service');
    const _hit = await _retrieval.retrieveForLessonAsync(courseMaterials, {
      topic: String(videoTopic || ''),
      keyPoints: [], difficulties: [], phaseName: '',
    }, { maxChars: 1800, purposes: ["example","content"] });
    if (_hit.ok && _hit.passages.length) {
      const NL = String.fromCharCode(10);
      _materialBlock = [
        '## 备课空间素材节选（本节相关，来自老师上传的资料）',
        ..._hit.passages.map((x) => '【' + x.source + ' · 第' + x.index + '段】' + x.text),
        '',
        '使用规则：具体数据/案例/知识点**优先从上面取**，用到即标注〔来源：文件名·第N段〕；',
        '上面没有的**不许自己补**——编出来的会带着"有依据"的假象混进产物。',
      ].join(NL);
    }
  } catch (e) { console.warn('[micro-video.service.js] 素材检索失败，按无素材继续：' + e.message); }

  // ══ F60（2026-08-27 老师拍板）：微课分镜接隐喻库——与 PPT 叙事板同一套创意机制。
  //   微课单次调用生成全部分镜，同调用内即可查重排节奏，不需要 PPT 的两段式。
  //   pickMetaphorLibrary 复用 pipeline 唯一实现（按课程领域挑选注入）。
  let _metaphorBlock = '';
  try {
    const { pickMetaphorLibrary } = require('../script/ppt-pipeline-v2');
    const lib = pickMetaphorLibrary([
      courseName, videoTopic, courseContext.industryScenarios, courseContext.jobTargets, courseContext.softwareTools,
    ].filter(Boolean).join(' '));
    if (lib) {
      _metaphorBlock = [
        '## 分镜画面创意规则（一镜一意象——防"全片同一场景"雷同）',
        '- 每个镜头的画面描述与提示词必须以一个**独立的视觉意象**为主体：从本镜要表达的概念出发，',
        '  问"这个概念在物理世界里像什么日常事物"（要求：学生 3 秒可解读；先制造"为什么是这个？"的',
        '  好奇、旁白揭晓；意象与主题距离适中——太近无惊喜、太远无法解码）',
        '- 连续两镜禁止同类场景（如连续机房/连续办公室）；行业通用场景全片最多 2 镜；同一隐喻手法全片最多 2 次',
        '- 可从下面隐喻库选用或化用（更贴合本镜概念的自创意象也欢迎）：',
        lib,
      ].join('\n');
    }
  } catch (e) { console.warn('[micro-video.service.js] 隐喻库注入失败，按无库继续：' + e.message); }

  const userPrompt = [
    _materialBlock,
    _metaphorBlock,
    '## 课程基础信息',
    ctxLines.join('\n'),
    '',
    pptHint,
    '',
    '## 任务',
    '基于以上信息，生成 90-150 秒**片头导入视频**完整方案 JSON（提取本节 2-3 个核心知识点，只点题不展开）。',
    '严格遵守：',
    '- storyboard 6-10 个镜头，每镜 duration ≤ 15 秒（AI 视频单段上限），总和 90-150 秒',
    '- jimengPrompts 与 storyboard 一一对应（数量相等）',
    '- aspectRatio 默认 16:9（教室大屏）',
    `- 全部镜头 style 统一填「${videoStyle}」，画面贯彻该风格视觉语言`,
    '',
    '## 严格输出',
    '只返回 JSON 对象，以 { 开头，} 结尾。',
  ].filter(Boolean).join('\n');

  let rawText;
  try {
    rawText = await aiClient.chatJson({
      systemPrompt,
      userPrompt,
      temperature: 0.4,  // 视频创意稍高
      maxTokens: 6000,
    });
  } catch (e) {
    return { success: false, error: `AI 调用失败：${e.message}` };
  }

  let parsed;
  try {
    parsed = parseMicroVideoJson(rawText);
  } catch (e) {
    return { success: false, error: e.message, raw: String(rawText || '').slice(0, 500) };
  }

  const microVideo = normalizeMicroVideo(parsed, {
    courseName,
    audience: courseContext.audience,
    style: videoStyle,   // F19：兜底风格＝用户所选
  });

  // v4.3.3 Codex Round 10 P1.2：data.product 主路径 · microVideo 作 legacy alias
  return { success: true, data: { product: microVideo, microVideo, raw: rawText } };
}

// ── 自检 ────────────────────────────────────────────────────────────────

function selfCheck() {
  const checks = [];

  checks.push({
    name: 'prompts/micro-video.md 可加载',
    pass: (() => {
      try { return loadPrompt('micro-video').length > 500; } catch { return false; }
    })(),
  });

  checks.push({
    name: 'parseMicroVideoJson 处理 markdown 包裹',
    pass: (() => {
      try { return parseMicroVideoJson('```json\n{"foo":"bar"}\n```').foo === 'bar'; } catch { return false; }
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo 兜底 storyboard 至少 1',
    pass: (() => {
      const r = normalizeMicroVideo({});
      return r.storyboard.length >= 1;
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo storyboard.length 必须 === jimengPrompts.length',
    pass: (() => {
      const r = normalizeMicroVideo({
        storyboard: [
          { shotNumber: 1, duration: 10 },
          { shotNumber: 2, duration: 15 },
          { shotNumber: 3, duration: 20 },
        ],
        jimengPrompts: [
          { shotNumber: 1, prompt: 'p1' },
        ],
      });
      return r.storyboard.length === r.jimengPrompts.length;
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo style 三选一兜底',
    pass: (() => {
      const r = normalizeMicroVideo({
        jimengPrompts: [{ shotNumber: 1, style: '油画风' }],  // 非法
        storyboard: [{ shotNumber: 1 }],
      });
      return r.jimengPrompts[0].style === '写实教学风';
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo aspectRatio 默认 9:16',
    pass: (() => {
      const r = normalizeMicroVideo({
        jimengPrompts: [{ shotNumber: 1 }],
        storyboard: [{ shotNumber: 1 }],
      });
      return r.jimengPrompts[0].aspectRatio === '9:16';
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo type 五选一兜底',
    pass: (() => {
      const r = normalizeMicroVideo({
        storyboard: [{ shotNumber: 1, type: '不存在的类型' }],
      });
      return r.storyboard[0].type === 'content';
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo body 至少 1 段',
    pass: (() => {
      const r = normalizeMicroVideo({});
      return r.narrationScript.body.length >= 1;
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo _stats 含核心字段',
    pass: (() => {
      const r = normalizeMicroVideo({
        storyboard: [{ shotNumber: 1, duration: 30 }, { shotNumber: 2, duration: 30 }],
        jimengPrompts: [{ shotNumber: 1 }, { shotNumber: 2 }],
      });
      return typeof r._stats?.shotCount === 'number' &&
        typeof r._stats?.totalDurationFromShots === 'number' &&
        r._stats.shotPromptMatch === true;
    })(),
  });

  checks.push({
    name: 'normalizeMicroVideo duration 90-150 秒标记 + 每镜 ≤15s 夹紧',
    pass: (() => {
      const mk = (k) => Array.from({ length: k }, (_, i) => ({ shotNumber: i + 1, duration: 15 }));
      const r1 = normalizeMicroVideo({ storyboard: mk(8), jimengPrompts: mk(8) });     // 120s → in range
      const r2 = normalizeMicroVideo({ storyboard: mk(2), jimengPrompts: mk(2) });     // 30s → 不达标
      const r3 = normalizeMicroVideo({
        storyboard: [{ shotNumber: 1, duration: 70 }], jimengPrompts: [{ shotNumber: 1, duration: 70 }],
      });   // 单镜 70s → 夹到 15 且 shotsOver15=1
      return r1._stats.durationInRange === true && r2._stats.durationInRange === false
        && r3.storyboard[0].duration === 15 && r3._stats.shotsOver15 === 1;
    })(),
  });

  const passed = checks.filter((c) => c.pass).length;
  return { total: checks.length, passed, checks };
}

module.exports = {
  generate,
  selfCheck,
  ALLOWED_STYLES,
  ALLOWED_TYPES,
  MIN_DURATION,
  MAX_DURATION,
  _internal: { parseMicroVideoJson, normalizeMicroVideo, loadPrompt },
};
