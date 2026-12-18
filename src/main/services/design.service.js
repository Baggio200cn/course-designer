/**
 * design.service.js — 教学设计生成服务（驭课 Agent v4.0.0 / Phase-9 C-2）
 *
 * 职责：
 *   接收课程进度表 + 课程上下文，调 AI 生成符合中职规范的教学设计文档（整门课级别）。
 *   含：教学目标 / 重点难点 / 教学方法 / 课前课中课后 / 信息化 / 考核权重 / 思政元素
 *
 * 约束：
 *   - 使用 prompts/design.md 作为 system prompt（H5）
 *   - 不修改 quality.js / contracts.js（H1 / H3）
 *   - assessment.components 的 weight 总和必须 = 100，否则视为生成失败
 *   - inClass.phases：广纺织课程严格 5 段（五段法）；其它课程由 AI 自拟 3-6 个环节（2026-09-28）
 *
 * 数据流：
 *   IPC handler (v2:generateDesign) → 本 service.generate(...) → AI chatJson →
 *     parseDesignJson → normalizeDesign → db.createArtifact (type='design_doc', stage='design')
 */

const fs = require('fs');
const path = require('path');
// 2026-09-28：五段法只用于广纺织课程——判定的唯一权威
const { isFivePhaseCourse } = require('../../shared/teaching-mode');

const PROMPT_DIR = path.join(__dirname, '../../../prompts');

function loadPrompt(name) {
  return fs.readFileSync(path.join(PROMPT_DIR, `${name}.md`), 'utf8').trim();
}

// ── JSON 解析 ────────────────────────────────────────────────────────────────
// 2026-09-30 FDE 第 2 节设计「JSON 解析失败：Expected ',' or '}' after property value」根因（真 API 复现 3/6，
//   原文冻结于 scripts/e2e/fixtures/design-reply-fde-l2.json）：**字符串内未转义的 ASCII 双引号**——
//   素材里满是代码与英文引文，模型写出 `出现"看起来会了实际没做"的`、`grep -c "order_items"`；finish_reason=stop，
//   tokensOut≈3500/12000，不是截断，也不是尾逗号。修法（设计 prompt 一字不动——广纺织回归红线）：
//     ① 先走原解析（逐字保留）：原来能解的回复，结果与改动前完全相同；
//     ② 失败才走 l3-judge.parseJudgeJson（唯一宽容解析：围栏 / 括号配平 / 尾逗号）+ repairQuotes（字符串内未转义引号 / 裸换行）；
//     ③ finish_reason=length 一律判"被截断"作废（不拿半截设计落库）；
//     ④ 解析失败只重试生成一次（同一请求），两次都失败才报错，错误带原因 + 回复尾巴（≤230 字）。AI 调用异常不重试（行为未变）。
const { parseJudgeJson } = require('./l3-judge.service');
const DESIGN_MAX_ATTEMPTS = 2;   // 首次 + 解析失败重试 1 次

/** 改动前的解析，逐字保留（合法回复走这里，产物与改动前逐字相同） */
function parseDesignJsonStrict(rawText) {
  if (!rawText) throw new Error('AI 返回内容为空');
  const trimmed = String(rawText).trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end < start) {
    throw new Error('AI 未返回合法 JSON 对象');
  }
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch (e) {
    throw new Error(`JSON 解析失败：${e.message}`);
  }
}

/**
 * 解析一次设计回复。meta = 客户端 lastMeta（可缺；contentChars 与回复长度对不上视为别次调用的旧值，不用）。
 * 失败抛错，message 即原因。
 */
function parseDesignJson(rawText, meta = null) {
  const raw = String(rawText || '');
  const m = (meta && typeof meta === 'object' && (meta.contentChars === undefined || meta.contentChars === raw.length)) ? meta : null;
  if (m && m.finishReason === 'length') {
    throw new Error(`被截断（finish_reason=length，tokensOut=${m.tokensOut}/${m.maxTokens}）`);
  }
  if (!raw.trim()) throw new Error('AI 返回内容为空');
  let strictErr;
  try { return parseDesignJsonStrict(raw); } catch (e) { strictErr = e; }
  let obj;
  try { obj = parseJudgeJson(raw, { repairQuotes: true }); } catch (_) { throw strictErr; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('顶层不是 JSON 对象');
  return obj;
}

/** 回复尾巴（压空白），写进错误信息 */
function replyTail(text, n) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(-n);
}

/**
 * 调 AI 生成设计 JSON：解析失败只重试一次（同一请求）。AI 调用异常直接抛（调用方包成「AI 调用失败」，不重试）。
 * @returns {{ ok: true, parsed, raw, attempts, parseFailures } | { ok: false, error, raw, attempts, parseFailures }}
 */
async function chatDesignJson(aiClient, request) {
  const parseFailures = [];
  let lastRaw = '';
  for (let attempt = 1; attempt <= DESIGN_MAX_ATTEMPTS; attempt++) {
    const raw = await aiClient.chatJson(request);
    lastRaw = String(raw || '');
    const meta = aiClient.lastMeta && typeof aiClient.lastMeta === 'object' ? { ...aiClient.lastMeta } : null;
    try {
      return { ok: true, parsed: parseDesignJson(raw, meta), raw, attempts: attempt, parseFailures };
    } catch (e) {
      const reason = String(e && e.message || e).slice(0, 120);
      parseFailures.push({
        attempt, reason, chars: lastRaw.length,
        finishReason: meta ? meta.finishReason : null, tokensOut: meta ? meta.tokensOut : null, maxTokens: meta ? meta.maxTokens : request.maxTokens,
        head: lastRaw.slice(0, 200), tail: lastRaw.slice(-200),
      });
      console.warn(`[design.service] 设计回复解析失败（第 ${attempt}/${DESIGN_MAX_ATTEMPTS} 次）：${reason}；回复 ${lastRaw.length} 字，尾「${replyTail(lastRaw, 80)}」`);
    }
  }
  const last = parseFailures[parseFailures.length - 1] || {};
  const error = `JSON 解析失败：教学设计回复共 ${parseFailures.length} 次均无法解析（末次：${last.reason || '未知'}；回复尾「${replyTail(last.tail, 60)}」）`.slice(0, 230);
  return { ok: false, error, raw: lastRaw.slice(0, 500), attempts: parseFailures.length, parseFailures };
}

// ── 数据规整 + 兜底 ─────────────────────────────────────────────────────────

const REQUIRED_PHASES = ['导入新课', '知识讲授', '实操练习', '互查反馈', '总结升华'];

/**
 * Phase-9.5（2026-05-10）：lessonMeta 学时校验
 * 规则：
 *   - 总学时 (totalHours) ∈ [1, 4]，支持 0.5 步进
 *   - theoryHours + practiceHours = totalHours（允许小数：0.5/1/1.5/2/2.5/3/3.5/4）
 *   - 不符合 → 返回 warnings 数组（但不阻断生成）
 */
function validateLessonHours(theoryHours, practiceHours) {
  const warnings = [];
  const theory = Number(theoryHours) || 0;
  const practice = Number(practiceHours) || 0;
  const total = +(theory + practice).toFixed(2);

  // 检查总学时范围
  if (total < 1) warnings.push(`总学时 ${total} < 1，建议至少 1 学时`);
  if (total > 4) warnings.push(`总学时 ${total} > 4，超过单节课上限（大模型 token 限制）`);
  // 检查 0.5 步进（即必须是 0.5 的倍数）
  const isHalfStep = (v) => Math.abs(v * 2 - Math.round(v * 2)) < 0.001;
  if (!isHalfStep(theory)) warnings.push(`理论学时 ${theory} 不是 0.5 的倍数（仅支持 0.5/1/1.5/2/...）`);
  if (!isHalfStep(practice)) warnings.push(`实践学时 ${practice} 不是 0.5 的倍数`);

  return { theory, practice, total, warnings, valid: warnings.length === 0 };
}

function normalizeLessonMeta(meta, ctx = {}) {
  const m = meta || {};
  const hourCheck = validateLessonHours(m.theoryHours, m.practiceHours);
  return {
    lessonNumber: Number(m.lessonNumber) || ctx.lessonNumber || 1,
    topic: String(m.topic || ctx.topic || '').trim(),
    chapter: String(m.chapter || ctx.chapter || '').trim(),
    weekRange: String(m.weekRange || ctx.weekRange || '').trim(),
    theoryHours: hourCheck.theory,
    practiceHours: hourCheck.practice,
    totalHours: hourCheck.total,
    hoursWarnings: hourCheck.warnings,
    hoursValid: hourCheck.valid,
  };
}

function normalizeDesign(parsed, ctx = {}) {
  const safe = parsed || {};

  // 节课元信息（Phase-9.5：本节教学设计的"哪一节"）
  const lessonMeta = normalizeLessonMeta(safe.lessonMeta || ctx.lessonMeta, ctx);

  // 教学目标三类
  const objectives = safe.teachingObjectives || {};
  const teachingObjectives = {
    knowledge: arr(objectives.knowledge, 4),
    skill: arr(objectives.skill ?? objectives.skills, 4),
    emotion: arr(objectives.emotion ?? objectives.literacy, 4),
  };

  // 重点难点
  const keyPoints = arr(safe.keyPoints, 5);
  const difficulties = arr(safe.difficulties, 5);

  // 教学方法
  let teachingMethods = Array.isArray(safe.teachingMethods) ? safe.teachingMethods : [];
  teachingMethods = teachingMethods
    .filter((m) => m && (typeof m === 'object' || typeof m === 'string'))
    .map((m) => typeof m === 'string'
      ? { name: m, desc: '', applicable: '' }
      : {
          name: String(m.name || '').trim(),
          desc: String(m.desc || '').trim(),
          applicable: String(m.applicable || '').trim(),
        })
    .filter((m) => m.name)
    .slice(0, 8);
  if (teachingMethods.length === 0) {
    teachingMethods = [{ name: '讲授法', desc: '系统讲解知识点', applicable: '理论部分' }];
  }

  // 教学资源
  const res = safe.teachingResources || {};
  const teachingResources = {
    textbook: String(res.textbook || ctx.textbook || '').trim(),
    supplementary: arr(res.supplementary, 5),
    platform: String(res.platform || '学习通').trim(),
    softwareTools: arr(res.softwareTools, 8),
    venues: arr(res.venues, 5),
  };

  // 课前/课中/课后
  const pre = safe.preClass || {};
  const preClass = {
    tasks: arr(pre.tasks, 8),
    expectedOutcome: String(pre.expectedOutcome || '').trim(),
  };

  // 2026-09-28（老师反馈：除广纺织外不采用五段法）：环节结构按课程分两种模式——
  //   五段模式（广纺织，ctx.fivePhase === true）：下方原逻辑逐字保留，严格 5 段 + 启授创展拓；
  //   非五段模式（其它课程 / 判定不出）：忠实保留 AI（或老师原文）给的环节名与顺序，只清洗空项、上限 8。
  //   判定只在 src/shared/teaching-mode.js 做，这里只认调用方传进来的布尔值。
  const fivePhase = ctx.fivePhase === true;
  const phases = fivePhase
    ? normalizeFivePhases(safe.inClass?.phases)
    : normalizeFlexiblePhases(safe.inClass?.phases);

  // 吕老师反馈(2026-06)：教学设计"逻辑闭环图"里 5 段环节用时加起来 ≠ 本节总时长（AI 各段独立估、不守恒）。
  //   校正：解析 AI 各段用时(取区间中点)，按相对权重缩放到精确加总 = 本节总分钟数，末段吃余数保证恒等。
  //   AI 没给有效数字时，用 5 段法标准百分比兜底(导入10/讲授25/实操40/反馈15/总结10)。
  //   2026-09-28 非五段模式：AI 没给有效数字时按环节数**均分**。这不违反 H14——H14 禁的是硬编码
  //   教学参数（学时/分钟数/页数…）；这里的总分钟数仍来自老师配置（学时 × 1 学时分钟数），
  //   均分只是"把老师给定的总数分到 AI 自拟的 N 个环节上"的守恒重分配规则，不引入任何新数字。
  const _totalMin = Number(ctx.totalMin) || 0;
  if (_totalMin > 0 && phases.length) {
    const parseMin = (s) => {
      const m = String(s || '').match(/(\d+)\s*[-~到至]?\s*(\d+)?/);
      if (!m) return 0;
      const a = Number(m[1]) || 0, b = Number(m[2]) || a;
      return Math.round((a + b) / 2);
    };
    let raw = phases.map((p) => parseMin(p.duration));
    let sumRaw = raw.reduce((s, x) => s + x, 0);
    if (sumRaw <= 0) {
      raw = fivePhase
        ? [0.10, 0.25, 0.40, 0.15, 0.10].map((pct) => _totalMin * pct)
        : phases.map(() => 1);   // 非五段：按环节数均分（守恒重分配，见上方 H14 说明）
      sumRaw = raw.reduce((s, x) => s + x, 0) || 1;
    }
    let acc = 0;
    phases.forEach((p, i) => {
      let m;
      if (i === phases.length - 1) m = Math.max(1, _totalMin - acc);   // 末段吃余数 → 各段精确加总 = 总分钟数
      else { m = Math.max(1, Math.round(_totalMin * raw[i] / sumRaw)); acc += m; }
      p.duration = `${m} 分钟`;
    });
  }

  const post = safe.postClass || {};
  const postClass = {
    homework: arr(post.homework, 6),
    feedback: String(post.feedback || '').trim(),
    platforms: arr(post.platforms, 5),
  };

  // 信息化
  const info = safe.informatization || {};
  const informatization = {
    platform: String(info.platform || '学习通').trim(),
    tools: arr(info.tools, 6),
    purpose: String(info.purpose || '').trim(),
    industryPlatforms: arr(info.industryPlatforms, 5),
  };

  // 考核权重 —— 强校验：总和必须 = 100
  const assessment = safe.assessment || {};
  let components = Array.isArray(assessment.components) ? assessment.components : [];
  components = components
    .filter((c) => c && c.name)
    .map((c) => ({
      name: String(c.name).trim(),
      weight: Number(c.weight) || 0,
      criteria: String(c.criteria || '').trim(),
    }))
    .filter((c) => c.weight > 0)
    .slice(0, 5);

  // 权重和必须 = 100；若不是，按比例归一化
  const totalWeight = components.reduce((s, c) => s + c.weight, 0);
  if (totalWeight > 0 && totalWeight !== 100) {
    components = components.map((c) => ({
      ...c,
      weight: Math.round((c.weight / totalWeight) * 100),
    }));
    // 再次校正凑足 100（解决四舍五入误差）
    const newSum = components.reduce((s, c) => s + c.weight, 0);
    if (newSum !== 100 && components.length > 0) {
      components[0].weight += (100 - newSum);
    }
  }

  // 兜底：components 为空 → 默认配置
  if (components.length === 0) {
    components = [
      { name: '日常表现', weight: 30, criteria: '考勤 + 课堂参与' },
      { name: '项目作品', weight: 40, criteria: '实训作品质量' },
      { name: '考试评价', weight: 30, criteria: '期末考试' },
    ];
  }

  const finalAssessment = {
    approach: String(assessment.approach || '').trim() || '过程考核为主，终结性评价为辅',
    components,
  };
  if (ctx.candidateAuthority) {
    const confirmed = ctx.candidateAuthority.confirmedAssessment;
    const approved = Array.isArray(confirmed?.components) ? confirmed.components.filter(c => c?.name) : [];
    const qualitative = text => String(text || '').replace(/[（(][^（）()]*\d+(?:\.\d+)?\s*[%％][^（）()]*[）)]/g, '')
      .replace(/(?:权重|占比|占|计分比例)\s*[:：]?\s*\d+(?:\.\d+)?\s*[%％]/g, '')
      .replace(/\d+(?:\.\d+)?\s*[%％]/g, '').trim();
    finalAssessment.approach = approved.length
      ? confirmed.approach || '依据已确认的课程考核框架。'
      : '依据课堂表现与任务产物进行评价。正式考核权重待教师确定。';
    finalAssessment.components = approved.length ? approved.map(c => ({
      name: c.name, criteria: c.criteria || '',
      ...(c.weight != null && c.weight !== '' && Number.isFinite(Number(c.weight)) ? { weight: Number(c.weight) } : {}),
    })) : (Array.isArray(assessment.components) ? assessment.components : []).filter(c => c?.name).slice(0, 5)
      .map(c => ({ name: qualitative(c.name), criteria: qualitative(c.criteria) }))
      .filter(c => c.name);
    components = finalAssessment.components;
  }

  // 思政元素
  const ideologicalElements = arr(safe.ideologicalElements, 6);

  return {
    // Phase-9.5：节课元信息（本份设计对应"哪一节课"）
    lessonMeta,
    teachingObjectives,
    keyPoints,
    difficulties,
    teachingMethods,
    teachingResources,
    preClass,
    // 非五段产物打标 phaseMode='flexible'（下游拿不到课程上下文时据此选文案）；五段产物不写，保持与改动前逐字一致
    inClass: fivePhase ? { phases } : { phases, phaseMode: 'flexible' },
    postClass,
    informatization,
    assessment: finalAssessment,
    ideologicalElements,
    _stats: {
      objectivesCount:
        teachingObjectives.knowledge.length +
        teachingObjectives.skill.length +
        teachingObjectives.emotion.length,
      methodsCount: teachingMethods.length,
      assessmentTotalWeight: ctx.candidateAuthority && !components.some(c => c.weight != null)
        ? null : components.reduce((s, c) => s + (c.weight ?? 0), 0),
      ideologicalCount: ideologicalElements.length,
      lessonTotalHours: lessonMeta.totalHours,
      lessonHoursWarnings: lessonMeta.hoursWarnings,
      generatedAt: new Date().toISOString(),
    },
  };
}

// 五段模式：原「严格 5 段，按 REQUIRED_PHASES 顺序兜底」逻辑，逐字搬出（广纺织回归红线，勿改）
function normalizeFivePhases(rawPhases) {
  // inClass.phases —— 严格 5 段，按 REQUIRED_PHASES 顺序兜底
  const inClassPhases = Array.isArray(rawPhases) ? rawPhases : [];
  const phasesByName = {};
  inClassPhases.forEach((p) => {
    if (p && p.phase) phasesByName[String(p.phase).trim()] = p;
  });
  // 2026-05-15 v4.1.4：phase 名称带前缀（启/授/创/展/拓）也认作合法（向后兼容老数据）
  const phasesByPrefix = {};
  inClassPhases.forEach((p) => {
    if (!p?.phase) return;
    const trimmed = String(p.phase).trim();
    // 去掉前缀 "启·" "授·" "创·" "展·" "拓·" 取核心名
    const core = trimmed.replace(/^[启授创展拓]\s*[·．\.]\s*/, '');
    phasesByPrefix[core] = p;
    phasesByPrefix[trimmed] = p;     // 也按原名映射
  });
  return REQUIRED_PHASES.map((requiredName, idx) => {
    const p = phasesByPrefix[requiredName] || phasesByName[requiredName] || {};
    // 2026-05-15 v4.1.4：evaluation → designIntent 重命名，含向后兼容
    //   优先用新字段 designIntent；老数据还在 evaluation 里 → 自动迁移
    const designIntent = String(p.designIntent || p.evaluation || '').trim();
    // 推荐 phase 名（带动作前缀，与 prompt 对齐）
    const RECOMMENDED_PREFIXES = ['启', '授', '创', '展', '拓'];
    const displayPhase = String(p.phase || '').trim() || `${RECOMMENDED_PREFIXES[idx] || ''}·${requiredName}`;
    return {
      phase: displayPhase,
      duration: String(p.duration || '—').trim(),
      teacherActions: String(p.teacherActions || '').trim(),
      studentActions: String(p.studentActions || '').trim(),
      designIntent,                                 // 2026-05-15 v4.1.4：新字段
      evaluation: designIntent,                     // 2026-05-15 v4.1.4：保留 evaluation 别名供下游兼容
    };
  });
}

// 非五段模式（2026-09-28）：忠实保留环节名与顺序；只清洗空项（无名且无任何内容）、上限 8；
//   不注入任何固定环节名或「启·」类前缀。字段别名（teacherActivity/studentActivity/intent）
//   一并接住——导入老师原文时常见这种写法，丢了就是静默丢内容。
const MAX_FLEXIBLE_PHASES = 8;
function normalizeFlexiblePhases(rawPhases) {
  const list = Array.isArray(rawPhases) ? rawPhases : [];
  return list
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const designIntent = String(p.designIntent || p.evaluation || p.intent || '').trim();
      return {
        phase: String(p.phase || p.name || '').trim(),
        duration: String(p.duration || '—').trim(),
        teacherActions: String(p.teacherActions || p.teacherActivity || '').trim(),
        studentActions: String(p.studentActions || p.studentActivity || '').trim(),
        designIntent,
        evaluation: designIntent,                   // 与五段模式同 shape：下游 Word 导出兼容
      };
    })
    .filter((p) => p.phase || p.teacherActions || p.studentActions || p.designIntent)
    .slice(0, MAX_FLEXIBLE_PHASES)
    .map((p, i) => (p.phase ? p : { ...p, phase: `环节 ${i + 1}` }));
}

// 数组工具
function arr(value, maxLen) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v) => v != null && String(v).trim().length > 0)
    .map((v) => String(v).trim())
    .slice(0, maxLen);
}

// ── 主入口：生成 ────────────────────────────────────────────────────────

/**
 * 生成教学设计（Phase-9.5：单节课 ≤4 学时）
 *
 * @param {Object} params
 * @param {Object} params.aiClient        - AI 客户端
 * @param {string} params.courseName
 * @param {Object} params.lessonMeta      - 节课元信息（必填）：lessonNumber/topic/chapter/theoryHours/practiceHours/weekRange
 * @param {Object} [params.scheduleData]  - 上游进度表
 * @param {Object} [params.courseContext] - 课程上下文
 */
/**
 * v4.3.3 Codex Round 10 P1.1（2026-05-19）：resolveCourseContext 工具
 *   优先级：显式 courseContext > notebook 字段 > 空值
 *   minutesPerHour 仍必填（不允许回 45/90 默认值）— H14 反模板化
 */
function resolveCourseContext({ notebook = null, courseContext = {} } = {}) {
  const merged = { ...(courseContext || {}) };
  if (notebook && typeof notebook === 'object') {
    // 列举所有用到的字段，notebook 优先级低于 courseContext
    const FIELDS = [
      'minutesPerHour', 'totalHours', 'hoursPerSession',
      'school', 'teacher', 'semester', 'className', 'textbook',
      'industryScenarios', 'jobTargets', 'learnerProfile', 'softwareTools',
      'normPack',   // C2（2026-09-30）：课程规范包快照（老师显式选包才有）→ 五段 / 自拟环节判定可达
    ];
    FIELDS.forEach((k) => {
      if (merged[k] === undefined || merged[k] === null || merged[k] === '') {
        if (notebook[k] !== undefined && notebook[k] !== null && notebook[k] !== '') {
          merged[k] = notebook[k];
        }
      }
    });
  }
  return merged;
}

function buildScheduleHint(scheduleData, lessonNumber) {
  if (scheduleData) {
    const chapters = [];
    const seen = new Set();
    (scheduleData.schedule || []).forEach((row) => {
      if (row.chapter && !seen.has(row.chapter)) {
        chapters.push(row.chapter);
        seen.add(row.chapter);
      }
    });
    // ══════════════════════════════════════════════════════════════════════
    // 2026-08-06 根因修复：本节在进度表里那一行，必须整行喂给 AI。
    //   旧代码只从整张进度表里提了一个 chapter 列表（"一 / 二 / 三…"），
    //   老师写在结构表里的这些全被扔掉：
    //     · content        课次标题（刚在上一站从 xlsx 抢回来的）
    //     · chapterTitle   篇名（带思政主线，如「观潮篇：追时代·赶潮流·练技能」）
    //     · materialDetail 具体教学内容说明 ← 老师亲手写的、信息量最大的一列
    //     · method         老师指定的授课方式
    //     · homework       作业次数
    //   结果就是：进度表阶段千辛万苦锚定住的内容，到教学设计阶段 AI 又开始自由发挥。
    //   同一个病晚一站再犯——教训是：**上游修好的字段，要沿着链路逐站确认有没有被消费**。
    const _n = Number(lessonNumber) || 0;
    const _row = (scheduleData.schedule || []).find((r) => Number(r?.session) === _n) || null;
    const basis = require('./teaching-plan-contract.service').basisForLesson(scheduleData.teachingPlan, _n);
    const rowLines = [];
    if (_row) {
      rowLines.push('', `### 本节在老师进度表里的原始记录（第 ${_n} 次课）—— 这是本节内容的唯一依据`);
      if (_row.chapterTitle) rowLines.push(`- 所属篇章：${_row.chapterTitle}`);
      if (_row.content) rowLines.push(`- 课次标题（**逐字沿用，不得改写**）：${_row.content}`);
      if (_row.materialDetail) rowLines.push(`- 老师写的具体教学内容说明：${_row.materialDetail}`);
      if (_row.method) rowLines.push(`- 老师指定的授课方式（**必须沿用**）：${_row.method}`);
      if (Number(_row.homework) > 0) rowLines.push(`- 本节作业次数：${_row.homework}`);
      if (_row.hours) rowLines.push(`- 本节学时：${_row.hours}`);
      if (_row.durationMinutes) rowLines.push(`- 本节实际时长：${_row.durationMinutes} 分钟`);
      rowLines.push(
        '',
        '⚠ 铁律：本节教学内容必须落在上面「具体教学内容说明」划定的范围内展开——',
        '你的工作是把这段说明**细化成可执行的课堂环节**，不是另起炉灶重新定主题。',
        '授课方式沿用老师指定的那套，不要换成你认为更好的。',
      );
    } else if (_n > 0) {
      rowLines.push('', `（进度表里没有第 ${_n} 次课的记录，请严格按上方"本节主题"展开，不要引入进度表里没有的主题）`);
    }

    return [
      '## 上游进度表参考',
      `章节：${chapters.join(' / ') || '（未分章节）'}`,
      scheduleData.experimentTopics?.length ? `实训类目：${scheduleData.experimentTopics.join(' / ')}` : '',
      scheduleData.objective ? `进度表的整体目标：${scheduleData.objective}` : '',
      ...rowLines,
      basis ? '## 老师确认的本节知识点、出处和验收安排\n' + JSON.stringify(basis) : '',
    ].filter(Boolean).join('\n');
  }
  return '';
}

function designFailure(stage, error, parseFailures = []) {
  const message = String(error?.message || error?.error || error || '');
  const known = /\b(?:MOMA_(?:UPSTREAM|RESPONSE|TRUNCATED)|TIMEOUT|NETWORK_ERROR|QUOTA_EXCEEDED|GENERATION_CANCELLED|CWC_DESIGN_WRONG_LESSON)\b/;
  const code = String(error?.code || '').match(known)?.[0] || message.match(known)?.[0] || ({
    boot: 'DESIGN_BOOT_FAILED', prepare: 'DESIGN_PREPARATION_FAILED', ai: 'DESIGN_PROVIDER_FAILED',
    parse: 'DESIGN_JSON_INVALID', normalize: 'DESIGN_NORMALIZE_FAILED', save: 'DESIGN_SAVE_FAILED',
    readback: 'DESIGN_READBACK_FAILED',
  })[stage] || 'DESIGN_FAILED';
  const diagnostic = { stage, code };
  const status = Number(error?.statusCode || error?.status || message.match(/\bHTTP\s+(\d{3})\b/i)?.[1]);
  if (Number.isInteger(status) && status >= 400 && status <= 599) diagnostic.httpStatus = status;
  if (parseFailures.length) diagnostic.attempts = parseFailures.map(attempt => ({
    attempt: Number(attempt.attempt) || 0,
    responseChars: Number(attempt.chars) || 0,
    truncated: attempt.finishReason === 'length',
  }));
  return diagnostic;
}

function refreshCourseTitles(value, scheduled, history = []) {
  const titles = new Map(scheduled.map(r => [r.lesson, r.title]));
  const known = new Set(titles.values());
  const aliases = history.filter(Boolean).map(row => [String(row.title || '').trim(), titles.get(Number(row.session ?? row.lessonNumber))])
    .filter(([before, after]) => before.length > 3 && after && !known.has(before))
    .sort(([a], [b]) => b.length - a.length);
  function replace(item) {
    if (typeof item === 'string') return aliases.reduce((text, [before, after]) => text.replaceAll(before, after), item);
    if (Array.isArray(item)) return item.map(replace);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, part]) => [key, replace(part)]));
    return item;
  }
  return replace(value);
}

async function generate({ aiClient, courseName, lessonMeta = {}, scheduleData = null, courseContext = {}, notebook = null, teacherInstruction = '', courseMaterials = [], candidateAuthority = null }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    return { success: false, error: '未提供有效的 AI 客户端（缺少 chatJson 方法）' };
  }
  if (!courseName) {
    return { success: false, error: '课程名（courseName）不能为空' };
  }
  if (!lessonMeta.topic) {
    return { success: false, error: '本节主题（lessonMeta.topic）不能为空' };
  }

  // v4.3.3 Codex Round 10 P1.1：自动从 notebook 兜底取 courseContext 字段
  //   这样 caller 直接传 { notebook } 就能跑，不再必须显式构造 courseContext
  courseContext = resolveCourseContext({ notebook, courseContext });

  // Phase-9.5：学时校验（警告但不阻断）
  const hourCheck = validateLessonHours(lessonMeta.theoryHours, lessonMeta.practiceHours);
  if (hourCheck.warnings.length > 0) {
    console.warn('[design.service] lesson hours warnings:', hourCheck.warnings.join(' / '));
  }

  // 2026-09-28：五段法仅限广纺织（school / 课程名 / course-profile 判定，见 shared/teaching-mode）
  const fivePhase = isFivePhaseCourse({ school: courseContext.school, courseName, domain: courseContext.domain, normPack: courseContext.normPack });
  // 五段课程沿用 design.md（逐字不变）；其它课程用 design-flexible.md（环节自拟，无五段模板）
  const savedPrompt = loadPrompt(fivePhase ? 'design' : 'design-flexible');
  const systemPrompt = candidateAuthority ? savedPrompt.split('\n')
    .filter(line => !line.includes('weight 总和'))
    .join('\n').replace(/"weight": \d+,\s*/g, '') : savedPrompt;
  const scheduled = (scheduleData?.schedule || []).map(r => ({
    lesson: Number(r.session), title: String(r.content || r.topic || r.title || '').trim(),
  }));
  const priorTitle = scheduled.find(r => r.lesson === Number(lessonMeta.lessonNumber) - 1)?.title;
  const nextTitle = scheduled.find(r => r.lesson === Number(lessonMeta.lessonNumber) + 1)?.title;
  // T8 修复（2026-05-17）：1 学时 = N 分钟由老师按学校标准配置，无兜底（H14 反模板化）
  const minutesPerHour = Number(courseContext.minutesPerHour) || 0;
  if (minutesPerHour <= 0) {
    return { success: false, error: '尚未确认每学时分钟数。请在备课空间告诉助手每学时多少分钟，确认后再核对课程蓝图。' };
  }
  const scheduleRow = scheduleData?.schedule?.find(row => Number(row.session) === Number(lessonMeta.lessonNumber));
  const scheduledMinutes = scheduleRow?.durationMinutes;
  const hasScheduledMinutes = Number.isSafeInteger(scheduledMinutes) && scheduledMinutes > 0;
  const totalMin = hasScheduledMinutes ? scheduledMinutes : hourCheck.total * minutesPerHour;
  const approved = scheduleData?.teachingPlan?.lessons?.find(l=>Number(l.session)===Number(lessonMeta.lessonNumber));
  const practiceMinutes = approved?.activities?.filter(a=>a.kind==='practice').reduce((sum,a)=>sum+Number(a.minutes),0);
  const allocation = Number.isFinite(practiceMinutes) && approved.minutes===totalMin
    ? `本节共 ${totalMin} 分钟，其中学员实操 ${practiceMinutes} 分钟。严格按已确认蓝图逐项保留活动时长，不按学时平均拆分。` : '';

  const ctxLines = [
    `课程名称：${courseName}`,
    courseContext.school ? `学校：${courseContext.school}` : '',   // T7：删硬编码"广州纺校"
    '',
    '## 【本节定位 - 重要】',
    `本节序号：第 ${lessonMeta.lessonNumber || 1} 节`,
    `本节主题：${lessonMeta.topic}`,
    lessonMeta.chapter ? `对应章节：${lessonMeta.chapter}` : '',
    lessonMeta.weekRange ? `周次范围：${lessonMeta.weekRange}` : '',
    allocation || `本节学时：理论 ${hourCheck.theory} + 实践 ${hourCheck.practice} = ${hourCheck.total} 学时${hasScheduledMinutes ? `（进度表指定本节实际时长：${totalMin} 分钟）` : `（按 1 学时 = ${minutesPerHour} 分钟换算 = ${totalMin} 分钟）`}`,
    `⚠ 重要：本课程 1 学时 = ${minutesPerHour} 分钟（学校标准，不要假设 45 或 90）`,
    fivePhase
      ? '⚠ 本设计仅覆盖【这一节课】，不要写整门课的内容！教学目标 / 重难点 / 5 段法 / 考核都围绕本节展开。'
      : '⚠ 本设计仅覆盖【这一节课】，不要写整门课的内容！教学目标 / 重难点 / 教学环节 / 考核都围绕本节展开。',
    '',
    courseContext.totalHours ? `（整门课总学时：${courseContext.totalHours}，仅供参考；本设计只针对上面这一节）` : '',
    courseContext.textbook ? `教材：${courseContext.textbook}` : '',
    // 2026-10-04 老师验收：第 1 节设计的教学资源把整门课工具（tau2-bench 属第 2 节）全抄了进去，讲稿跟着讲。
    //   非五段课程：这是整门课的工具清单，本节只写本节素材 / 任务实际用到的；广纺织原句一字不动（铁律 6）
    courseContext.softwareTools
      ? (fivePhase
        ? `软件工具（**只能用这些，禁止出现清单外的工具名**）：${courseContext.softwareTools}`
        : `整门课的软件工具清单（**只能从中选，禁止出现清单外的工具名**；本节的教学资源 / 信息化工具只写本节素材和本节任务实际用到的那几个，不要把整张清单都抄进本节）：${courseContext.softwareTools}`)
      : '',
    // 2026-10-04 第三轮验收：prompt 里「只写本节用到的」仍拦不住（第 8、9 节设计照写第 2 节的 tau2-bench）→ 按素材数据算出别节专有名词，点名禁写（非五段课程）
    (() => {
      if (fivePhase) return '';
      try {
        const terms = require('./textbook-retrieval.service').foreignTermsOf(courseMaterials, lessonMeta.lessonNumber, { limit: 15 });
        return terms.length ? `以下是本课程其他节素材专有的工具 / 项目名，本节素材里没有，**不要写进本节**（相邻节的回顾 / 预告除外）：${terms.join('、')}` : '';
      } catch (_) { return ''; }
    })(),
    courseContext.jobTargets ? `面向岗位：${courseContext.jobTargets}` : '',
    courseContext.industryScenarios ? `行业场景：${courseContext.industryScenarios}` : '',
    courseContext.learnerProfile ? `学情：${courseContext.learnerProfile}` : '',
    courseContext.referencedStandard ? `对标教学标准：${courseContext.referencedStandard}` : '',
    // 2026-08-21 本体 v2 一期（INV8）：课程级事实块（考核框架/平台/身份/篇章 只许引用）
    courseContext.courseFactsText ? `\n${courseContext.courseFactsText}` : '',
  ].filter(Boolean);

  // 如有进度表，把章节结构 + 实训类目作为参考喂给 AI
  let scheduleHint = '';
  scheduleHint = buildScheduleHint(scheduleData, lessonMeta.lessonNumber);

  // ══════════════════════════════════════════════════════════════════════
  // 2026-08-07（B 项）：从**教师备课空间**按本节主题检索素材。
  //   优先级：'content'（教材原文，用来把内容说明细化成课堂环节）
  //         + 'example'（行业案例/数据，用来做导入情境与实操案例）
  //   为什么不是把素材全塞进来：36 节课每节都从几十份素材里取，塞全量必然触发
  //   "分心"（该用的被稀释）和"混淆"（把隔壁章节写进本节）。所以按节确定性检索。
  //   每段带出处，并要求 AI 在正文标注 —— 老师强调的"可溯源、真实性"落点。
  // ══════════════════════════════════════════════════════════════════════
  // ══ 2026-08-07 单位声明注入（刘老师：「在源头设定单位换算规则，不然 AI 后面自己都乱了」）══
  //   老师选了学校预设后，notebook 上带 termsPerYear/weeksPerTerm/sessionsPerWeek 等字段；
  //   把它们渲染成统一口径块放进 prompt 靠前位置。没选预设 → 块内明示「缺什么、禁止自行假设」。
  let _unitBlock = '';
  try {
    const { renderUnitBlock } = require('./unit-system.service');
    _unitBlock = renderUnitBlock({
      units: courseContext.units || {},
      content: courseContext.contentLevels || null,
      totalHours: Number(courseContext.totalHours) || 0,
    });
  } catch (e) { console.warn('[design.service] 单位声明渲染失败：' + e.message); }

  let materialBlock = '';
  let supplied = [];
  try {
    const retrieval = require('./textbook-retrieval.service');
    const hit = await retrieval.retrieveForLessonAsync(courseMaterials, {
      topic: lessonMeta.topic || '',
      keyPoints: [],
      difficulties: [],
      phaseName: '',
      lessonNumber: Number(lessonMeta.lessonNumber) || 0,   // 2026-10-03 老师拍板 A：别节编号素材不参与（设计是课件的上游，串节从这里开始）
    }, { maxChars: 2200, purposes: ['content', 'example'] });
    if (hit.ok && hit.passages.length) {
      supplied = require('./product-lineage.service').suppliedPassages(courseMaterials, hit.passages, { lessonNumber: Number(lessonMeta.lessonNumber) || 0 });
      const NL = String.fromCharCode(10);
      materialBlock = [
        '## 备课空间素材节选（本节相关，来自老师自己上传的资料）',
        '',
        ...hit.passages.map((x) => `【${x.source} · 第${x.index}段】${x.text}`),
        '',
        '使用规则：',
        '1. 教学环节的**具体内容、案例、数据**优先从上面这些段落里取，用你的话组织。',
        '2. 用到哪一段，就在该处标注 〔来源：文件名·第N段〕，方便老师复核。',
        '3. 上面没有的具体数据/品牌/案例**一律不许自己补**——编出来的会以"有依据"的样子',
        '   混进产物，是最难被发现的错误。',
      ].join(NL);
    }
  } catch (e) {
    if (require('./material-use-projection.service').isDecisionError(e)) throw e;
    console.warn('[design.service] 素材检索失败，按无素材继续：' + e.message);
  }

  // 老师意见注入（2026-08-05）：老师对上一版不满意时写的那句话。
  //   **置于 prompt 最前且标为最高优先级** —— 它不是聊天，是本次生成的硬约束。
  //   来源：老师追问「机器认为合格但我不满意，如何补救」的第二条补救路径。
  const _ins = String(teacherInstruction || '').trim();
  const instructionBlock = _ins
    ? ['## ⚠ 老师对上一版的修改要求（**最高优先级，必须满足**）', _ins,
       '若与下方通用规则冲突，以老师要求为准；但仍不得编造素材里没有的数据。', ''].join(String.fromCharCode(10))
    : '';

  const userPrompt = [
    instructionBlock,
    _unitBlock,
    '## 课程基础信息',
    ctxLines.join('\n'),
    '',
    scheduleHint,
    '',
    materialBlock,
    materialBlock ? '' : null,
    '## 任务',
    `基于以上信息，生成【这一节课】（第 ${lessonMeta.lessonNumber || 1} 节「${lessonMeta.topic}」）的教学设计 JSON。`,
    allocation || `本节总时长 ${hourCheck.total} 学时 ≈ ${totalMin} 分钟（理论 ${hourCheck.theory} + 实践 ${hourCheck.practice}）。`,
    '',
    '严格遵守：',
    '- 本设计仅覆盖【本节课】，不要写整学期内容',
    ...(fivePhase
      ? [
        '- inClass.phases 必须 5 段（导入新课/知识讲授/实操练习/互查反馈/总结升华）',
        `- 5 段法总时长约等于 ${totalMin} 分钟（教学过程加起来 = 本节时长）`,
      ]
      : [
        '- inClass.phases 由你按本节内容与老师进度表指定的授课方式自拟 3-6 个教学环节，环节名自定、贴合本节真实活动；不要套用任何固定环节模板或单字动作前缀',
        `- 各环节时长加起来 = ${totalMin} 分钟（教学过程加起来 = 本节时长）`,
      ]),
    candidateAuthority ? '- 教材或老师给出分段时间表时逐段采用；35 分钟的自主实操须包含教师巡视或中间检查。'
      : '- 单段时长 ≤ 30 分钟（学生注意力极限，超过必须拆分）',
    ...(candidateAuthority ? [
      '- 课程考核权重只可由软件从已确认课程考核框架写入。输出 assessment.components 仅写 name 与可观察的定性 criteria。全文禁止设定、推断或举例任何考核占比、计分比例或权重数字。',
      `- 课程衔接的唯一依据是已确认课表。上一节：${priorTitle || '无'}。下一节：${nextTitle || '无，本节作课程收束'}。旧教材、旧资料中的课程标题与衔接一律不用。若回顾上一节或预告下一节，逐字使用这里的标题。`,
    ] : ['- assessment.components 的 weight 总和必须 = 100']),
    '- ideologicalElements 必须 2-4 条',
    `- preClass.tasks 是【本节】课前任务，不是整学期；postClass.homework 是【本节】课后`,
    '',
    '## 严格输出要求',
    '只返回 JSON 对象，以 { 开头，以 } 结尾。不需要 lessonMeta 字段（前端会注入）。',
  ].filter(Boolean).join('\n');

  // 2026-09-30：解析失败只重试一次（见文件头 chatDesignJson）；请求参数与改动前逐字相同
  let got;
  try {
    got = await chatDesignJson(aiClient, {
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      // 2026-08-05 压测实证：固定 6000 会把五段法的教师/学生活动写到一半截断
      //   （老师看到「结合中职」「揭示课题与任务」这类半截话）。
      //   单节完整产物实测约 6500 字符≈4000+token，加 JSON 结构冗余需更高上限。
      maxTokens: 12000,
    });
  } catch (e) {
    return { success: false, error: `AI 调用失败：${e.message}`,
      ...(candidateAuthority ? { diagnostic: designFailure('ai', e) } : {}) };
  }
  if (!got.ok) {
    return { success: false, error: got.error, raw: got.raw, parseAttempts: got.attempts, parseFailures: got.parseFailures,
      ...(candidateAuthority ? { diagnostic: designFailure('parse', got.error, got.parseFailures) } : {}) };
  }
  const rawText = got.raw;
  const parsed = candidateAuthority ? refreshCourseTitles(got.parsed, scheduled, candidateAuthority.historicalLessons) : got.parsed;

  const design = normalizeDesign(parsed, {
    textbook: courseContext.textbook,
    // Phase-9.5：把节课元信息传给 normalize（无论 AI 是否输出，都以前端传入为准）
    lessonMeta,
    // 吕老师反馈(2026-06)：逻辑闭环图"环节用时总数对不上"——把本节总分钟数传入，校正 5 段用时精确加总
    totalMin,
    fivePhase,   // 2026-09-28：非广纺织课程保留 AI 自拟环节，不再重排成 5 段
    candidateAuthority,
  });
  if (allocation) {
    Object.assign(design.lessonMeta,{minutesPerHour,durationMinutes:totalMin,practiceMinutes});
  }
  if (candidateAuthority && nextTitle) {
    const next = `下一节课为《${nextTitle}》。`;
    if (!design.postClass.feedback.includes(nextTitle)) design.postClass.feedback = [design.postClass.feedback, next].filter(Boolean).join('\n');
  }

  // v4.3.3 Codex Round 10 P1.2：data.product 是新主路径 · design 保留作 legacy alias
  return { success: true, data: { product: design, design, supplied, raw: rawText, parseAttempts: got.attempts, parseFailures: got.parseFailures } };
}

// ── 导入已有教学设计：忠实结构化（不是生成）────────────────────────────────
//   老师反馈(2026-06-07)：手里已有做好的教学设计 docx/文本，从设计阶段无从下手——
//   只能重填基础信息 + AI 生成。本函数让老师"导入已有设计"：把原文忠实转成结构化产物，
//   不编造、缺字段留空（老师补）。复用 normalizeDesign 保证产物 shape 与 generate() 完全一致，
//   下游 PPT/讲稿取数无差异。systemPrompt 走 prompts/design-import.md（H5）。
async function structureFromText({ aiClient, courseName, rawText, lessonMeta = {}, courseContext = {}, notebook = null }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    return { success: false, error: '未提供有效的 AI 客户端（缺少 chatJson 方法）' };
  }
  if (!courseName) {
    return { success: false, error: '课程名（courseName）不能为空' };
  }
  const text = String(rawText || '').trim();
  if (text.length < 50) {
    return { success: false, error: '教学设计正文过短（<50 字），请确认上传/粘贴的内容完整' };
  }

  courseContext = resolveCourseContext({ notebook, courseContext });
  // 2026-09-28：导入同样按课程分流——广纺织对齐 5 段（原行为），其它课程忠实保留原文环节
  const fivePhase = isFivePhaseCourse({ school: courseContext.school, courseName, domain: courseContext.domain, normPack: courseContext.normPack });
  const systemPrompt = loadPrompt(fivePhase ? 'design-import' : 'design-import-flexible');
  const userPrompt = [
    `## 课程名称\n${courseName}`,
    lessonMeta.topic ? `\n## 本节主题（老师已指定，以此为准）\n${lessonMeta.topic}` : '',
    lessonMeta.totalHours ? `本节学时：${lessonMeta.totalHours}` : '',
    '\n## 老师已有的教学设计原文（忠实结构化，不要编造）\n',
    text.slice(0, 12000),
  ].filter(Boolean).join('\n');

  // 2026-09-30：与生成同口径——解析失败只重试一次、截断作废、宽容解析（请求参数逐字不变）
  let got;
  try {
    got = await chatDesignJson(aiClient, { systemPrompt, userPrompt, temperature: 0.1, maxTokens: 6000 });
  } catch (e) {
    return { success: false, error: `AI 调用失败：${e.message}` };
  }
  if (!got.ok) {
    return { success: false, error: got.error, raw: got.raw, parseAttempts: got.attempts, parseFailures: got.parseFailures };
  }
  const raw = got.raw;
  const parsed = got.parsed;

  // 合并 lessonMeta：老师表单显式填的优先，其余用 AI 从原文提取的（忠实）
  const aiMeta = parsed.lessonMeta || {};
  const mergedMeta = {
    ...aiMeta,
    ...Object.fromEntries(Object.entries(lessonMeta).filter(([, v]) => v !== '' && v != null)),
  };

  // 时长校正：仅当有学时 + 学校 1 学时分钟数时才精确重分配；否则保留原文 duration（忠实优先）
  const minutesPerHour = Number(courseContext.minutesPerHour) || 0;
  const totalHoursNum = Number(mergedMeta.totalHours) || 0;
  const totalMin = (minutesPerHour > 0 && totalHoursNum > 0) ? totalHoursNum * minutesPerHour : 0;

  const design = normalizeDesign(parsed, { textbook: courseContext.textbook, lessonMeta: mergedMeta, totalMin, fivePhase });

  // 标记导入来源 + 缺字段提示（供前端标红让老师补）
  const missing = [];
  if (!(design.ideologicalElements || []).filter(Boolean).length) missing.push('思政元素');
  const comps = design.assessment?.components || [];
  if (!comps.length || comps.every((c) => !Number(c.weight))) missing.push('考核权重');
  //   2026-09-28：同时认 teacherActions（normalize 的真实输出字段）；五段导入该字段恒为空，结果与改动前一致
  if ((design.inClass?.phases || []).some((p) => !String(p.teacherActions || p.teacherActivity || '').trim())) missing.push('部分教学环节内容');

  return {
    success: true,
    data: { product: design, design, raw, importedFromText: true, missingFields: missing, parseAttempts: got.attempts, parseFailures: got.parseFailures },
  };
}

// ── 自检 ────────────────────────────────────────────────────────────────────

function selfCheck() {
  const checks = [];

  checks.push({
    name: 'prompts/design.md 可加载',
    pass: (() => {
      try {
        const p = loadPrompt('design');
        return typeof p === 'string' && p.length > 500;
      } catch {
        return false;
      }
    })(),
  });

  checks.push({
    name: 'parseDesignJson 处理合法 JSON',
    pass: (() => {
      try {
        const r = parseDesignJson('{"foo":"bar"}');
        return r.foo === 'bar';
      } catch {
        return false;
      }
    })(),
  });

  checks.push({
    name: 'parseDesignJson 处理 markdown 包裹',
    pass: (() => {
      try {
        const r = parseDesignJson('```json\n{"foo":"bar"}\n```');
        return r.foo === 'bar';
      } catch {
        return false;
      }
    })(),
  });

  // 2026-09-28：「严格 5 段 / 顺序固定」是广纺织（五段法课程）专属语义——显式带五段上下文
  checks.push({
    name: 'normalizeDesign inClass.phases 严格 5 段（广纺织五段模式）',
    pass: (() => {
      const r = normalizeDesign({ inClass: { phases: [{ phase: '导入新课', duration: '10' }] } }, { fivePhase: true });
      return r.inClass.phases.length === 5 && r.inClass.phaseMode === undefined;
    })(),
  });

  checks.push({
    name: 'normalizeDesign phases 顺序固定（广纺织五段模式）',
    pass: (() => {
      // AI 输出顺序乱了，应按 REQUIRED_PHASES 重排
      const r = normalizeDesign({
        inClass: {
          phases: [
            { phase: '总结升华', duration: '5' },
            { phase: '导入新课', duration: '10' },
          ],
        },
      }, { fivePhase: true });
      return r.inClass.phases[0].phase === '导入新课' && r.inClass.phases[4].phase === '总结升华';
    })(),
  });

  checks.push({
    name: 'normalizeDesign 非五段模式保留 AI 自拟环节原名原序 + 时长守恒',
    pass: (() => {
      const r = normalizeDesign({
        inClass: { phases: [
          { phase: '需求澄清', duration: '20' }, { phase: '方案演示', duration: '30' },
          { phase: '动手实操', duration: '30' }, { phase: '复盘', duration: '10' },
        ] },
      }, { totalMin: 90 });
      const ps = r.inClass.phases;
      const sum = ps.reduce((s, p) => s + (parseInt(p.duration, 10) || 0), 0);
      return ps.map((p) => p.phase).join('/') === '需求澄清/方案演示/动手实操/复盘'
        && sum === 90 && r.inClass.phaseMode === 'flexible';
    })(),
  });

  checks.push({
    name: 'normalizeDesign weight 总和归一化为 100',
    pass: (() => {
      const r = normalizeDesign({
        assessment: {
          components: [
            { name: 'A', weight: 30 },
            { name: 'B', weight: 40 },
            { name: 'C', weight: 50 },  // 总和 120
          ],
        },
      });
      const sum = r.assessment.components.reduce((s, c) => s + c.weight, 0);
      return sum === 100;
    })(),
  });

  checks.push({
    name: 'normalizeDesign 缺 components 时给默认',
    pass: (() => {
      const r = normalizeDesign({});
      return r.assessment.components.length >= 3 &&
        r.assessment.components.reduce((s, c) => s + c.weight, 0) === 100;
    })(),
  });

  checks.push({
    name: 'normalizeDesign 空数组字段不崩溃',
    pass: (() => {
      try {
        normalizeDesign({});
        return true;
      } catch {
        return false;
      }
    })(),
  });

  checks.push({
    name: 'normalizeDesign teachingMethods 兜底',
    pass: (() => {
      const r = normalizeDesign({ teachingMethods: [] });
      return r.teachingMethods.length >= 1;
    })(),
  });

  checks.push({
    name: 'normalizeDesign 教学方法字符串数组也接受',
    pass: (() => {
      const r = normalizeDesign({ teachingMethods: ['案例法', '任务驱动'] });
      return r.teachingMethods.length === 2 && r.teachingMethods[0].name === '案例法';
    })(),
  });

  checks.push({
    name: 'normalizeDesign _stats 含核心数字',
    pass: (() => {
      const r = normalizeDesign({});
      return typeof r._stats?.assessmentTotalWeight === 'number' &&
        r._stats.assessmentTotalWeight === 100;
    })(),
  });

  const passed = checks.filter((c) => c.pass).length;
  return { total: checks.length, passed, checks };
}

module.exports = {
  generate,
  structureFromText,   // 2026-06-07：导入老师已有教学设计（忠实结构化）
  selfCheck,
  REQUIRED_PHASES,
  validateLessonHours,    // Phase-9.5：供前端/handler 学时校验复用
  normalizeLessonMeta,
  resolveCourseContext,   // v4.3.3 Codex Round 10 P1.1：供其他 service / handler 复用
  DESIGN_MAX_ATTEMPTS,
  _internal: { parseDesignJson, parseDesignJsonStrict, chatDesignJson, normalizeDesign, loadPrompt },
};

module.exports.buildScheduleHint = buildScheduleHint;
module.exports.designFailure = designFailure;
module.exports.refreshCourseTitles = refreshCourseTitles;

function projectCourseContext(content) {
  const resources = content?.courseResources || {};
  const program = content?.programContext || {};
  const joined = value => Array.isArray(value) ? value.filter(Boolean).join('、') : '';
  return {
    softwareTools: joined(resources.softwareTools),
    industryScenarios: joined(resources.industryScenarios),
    textbook: resources.textbook || '',
    jobTargets: joined(program.supportedJobRoles),
    totalHours: content?.totalHours ? Number(content.totalHours) : null,
    prerequisiteCourses: joined(program.prerequisiteCourses),
    referencedStandard: resources.referencedStandard || '',
  };
}
module.exports.projectCourseContext = projectCourseContext;
