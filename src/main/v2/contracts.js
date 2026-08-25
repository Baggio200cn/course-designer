/**
 * contracts.js — Stage 依赖链定义（驭课 Agent v4.0.0 / Phase-9）
 *
 * 【H1 例外审计】
 * 本文件在 v3.x 期间是"只读"的（H1 硬约束）。
 * 2026-05-09 Baggio 显式批准例外：4 阶段 → 6 阶段架构升级。
 * 详见 .claude/notes/2026-05-09-phase9-h1-exception.md
 *
 * 【6 阶段依赖链（驭课 Agent v4.0.0）】
 *   schedule → design → ppt → lecture → quiz → homework → video → report
 *   （v4.3.3 H1 例外 · 8 阶段架构 · 2026-05-18 落地）
 *
 *   - schedule（教学进度表）：18 周排课表（按周次 × 6 列）
 *   - design（教学设计）：课前/课中/课后 + 信息化 + 考核权重
 *   - ppt（教学课件）：页级规划 + 一键批量配图
 *   - lecture（课堂讲稿）：A/B/C → 正式稿（含 Phase-8.5 五段式 / 9 维审核）
 *   - quiz（在线测验）：每页 PPT 末尾 1-2 道题 + 章节末综合题
 *   - homework（课后作业）：基于讲稿要点 + PPT 骨架的作业题
 *   - video（微课视频）：脚本 + 分镜 + 即梦提示词 + 拍摄说明 + 剪辑思路
 *   - report（教学实施报告）：AI 汇总上游 7 阶段产物 + 老师手填反思
 *
 * 【与旧 v3.x 的差异】
 *   - 旧：framework → lecture → ppt → video（4 阶段）
 *   - 旧的 framework 已拆分：原"教学框架文档"的"教学进度"小节升级为独立 schedule，
 *     其余教学目标/教学方法/课前课中课后等下沉到 design 阶段
 *   - 旧的 framework_json / framework_preview_md artifact_type 在新版数据库中不再使用
 *     （数据已按 Phase-9 用户许可全部清空）
 *
 * 【Stage 依赖原则】
 *   - 上一阶段必须 confirmed=true 才能解锁下一阶段
 *   - schedule 是起点（无前置）
 *   - report 需要上游 7 阶段（schedule/design/ppt/lecture/quiz/homework/video）按本节实际生成情况汇总
 */

// ── 8 阶段链（v4.3.3 H1 例外 · 2026-05-18） ──────────────────────────────────
//   旧顺序：schedule → design → PPT → 讲稿 → video → report（6 阶段）
//   新顺序：schedule → design → PPT → 讲稿 → quiz → homework → video → report（8 阶段）
//
//   新增：
//     - quiz（在线测验）：每页 PPT 末尾 1-2 道题 + 章节末综合题
//     - homework（课后作业）：基于讲稿要点 + PPT 骨架的作业题
//
//   pedagogical 因果：先讲完再练再考再总结，符合教学闭环
// ── H1 第 3 次例外（2026-08-05 · Phase-10）：8 阶段 → 9 阶段 ──────────────────
//   批准依据：DECISIONS 2026-08-04「Phase-10 立项：B 方案 + H1 第 3 次例外获批」。
//   新增起点 material（课程资料）：老师上传国标/人培方案/专业教学进程表/课标，
//   AI 抽取成「课程语境档案 course_context」，老师逐项校对确认后解锁 schedule。
//   为什么必须进阶段链而不是做成附属上传：老师的真实工作是"把已有专业级文件逐层落实
//   到 8 份产物"，素材若只是附属参考，就无法被校对、无法被追溯、错了也无人负责。
//   ⚠ material 可跳过（老师手上暂无课标时），跳过后行为与 v4.6.x 完全一致。
const STAGE_ORDER = ['material', 'schedule', 'design', 'ppt', 'lecture', 'quiz', 'homework', 'video', 'report'];

// 每个阶段需要的前置 artifact（按 stage + type 联合查找）
const STAGE_REQUIREMENTS = {
  // material 是新起点，无前置（Phase-10）
  // ⚠ schedule 刻意**不**声明 material 为硬前置：老师可跳过课程资料直接建课
  //    （立项文档风险①：做成"不传课标不让开始"＝试用即死）。
  //    素材有则用、无则 AI 按 H14 留空由老师补填——这是软依赖，不是门禁。
  design: [
    { type: 'schedule_table', stage: 'schedule' }
  ],
  ppt: [
    { type: 'design_doc', stage: 'design' }
  ],
  lecture: [
    { type: 'design_doc', stage: 'design' },
    { type: 'ppt_outline', stage: 'ppt' }
  ],
  // v4.3.3：在线测验依赖讲稿 + PPT
  quiz: [
    { type: 'lecture_final', stage: 'lecture' },
    { type: 'ppt_outline', stage: 'ppt' }
  ],
  // v4.3.3：课后作业依赖讲稿（与 quiz 平行）
  homework: [
    { type: 'lecture_final', stage: 'lecture' }
  ],
  // 微课视频保留旧依赖：只需讲稿（quiz/homework 可跳过）
  video: [
    { type: 'lecture_final', stage: 'lecture' }
  ],
  // 实施报告需要前 7 阶段全部完成
  report: [
    { type: 'schedule_table', stage: 'schedule' },
    { type: 'design_doc', stage: 'design' },
    { type: 'ppt_outline', stage: 'ppt' },
    { type: 'lecture_final', stage: 'lecture' },
    { type: 'quiz_set', stage: 'quiz' },
    { type: 'homework_set', stage: 'homework' },
    // 2026-08-26 H1 例外（老师拍板 F19③）：微课是报告前最后一个按节环节，
    //   "单节确认就解锁报告"会让老师带着一堆未确认微课误入收尾——
    //   改为该阶段现存每一份按节产物都已确认（＝复核面板「全部确认」后）才解锁。
    { type: 'video_prompt', stage: 'video', scope: 'all-lessons' }
  ]
};

// 仅供向后兼容：旧 v3.x 4 阶段引用（已废弃，新代码不要依赖）
const STAGE_ORDER_LEGACY_V3 = ['framework', 'lecture', 'ppt', 'video'];

// ── 工具函数 ─────────────────────────────────────────────────────────────────

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function isArtifactConfirmed(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.confirmed !== true) return false;
  return ['confirmed', 'exported', 'review_needed'].includes(String(item.status || ''));
}

function findLatestConfirmedArtifact(artifacts = [], requirement = {}) {
  return asArray(artifacts)
    .filter((item) => item.type === requirement.type && item.stage === requirement.stage && isArtifactConfirmed(item))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0] || null;
}

/**
 * 前置是否满足（2026-08-26 H1 例外·老师批准）：
 *   默认语义不变（存在一份已确认即满足）；requirement.scope==='all-lessons' 时，
 *   要求该 type/stage 现存的**每个节次的最新一份产物都已确认**（至少一节）——
 *   对应操作路径：批量复核面板「全部确认」。无节次号的旧产物归入 0 号组一并判定。
 */
function requirementSatisfied(artifacts = [], requirement = {}) {
  if (requirement.scope !== 'all-lessons') {
    return Boolean(findLatestConfirmedArtifact(artifacts, requirement));
  }
  const live = asArray(artifacts).filter((item) => item
    && item.type === requirement.type && item.stage === requirement.stage
    && String(item.status || '') !== 'deleted');
  if (!live.length) return false;
  const latestByLesson = new Map();
  live.forEach((item) => {
    const ln = Number(item.metadata?.lessonNumber) || 0;
    const prev = latestByLesson.get(ln);
    if (!prev || new Date(item.updatedAt || item.createdAt) > new Date(prev.updatedAt || prev.createdAt)) {
      latestByLesson.set(ln, item);
    }
  });
  return [...latestByLesson.values()].every((item) => isArtifactConfirmed(item));
}

// ── 解锁状态计算 ──────────────────────────────────────────────────────────────

/**
 * 根据当前 artifacts 计算解锁的阶段列表
 *
 * v4.0.0：起点是 schedule（不再是 framework）
 *
 * @param {Array} artifacts - 笔记本的全部 artifacts
 * @returns {Array<string>} 已解锁的阶段名（如 ['schedule', 'design', 'lecture']）
 */
function computeUnlockedStages(artifacts = []) {
  // Phase-10：material（课程资料）与 schedule 都是"永远解锁"的起点。
  //   material 可跳过 → 不能让它成为 schedule 的硬前置，否则老师没传课标就卡死（立项风险①）。
  const unlocked = ['material', 'schedule'];

  // ══ 2026-08-07（Kimi 审计 G-1 · 用户批准的 H1 例外）═══════════════════════
  //   旧实现按 STAGE_ORDER 数组位置线性遍历——能算对纯属"依赖恰好都指向数组前方"。
  //   一旦某条依赖指向数组后方（如给 video 加对 quiz 的依赖），线性遍历就静默算错。
  //   现改为：遍历顺序由 STAGE_REQUIREMENTS 依赖图做 Kahn 拓扑排序推导，
  //   与数组位置彻底解耦；有环时抛错（环 = 配置错误，宁可炸，不要哑）。
  //   判定逻辑（逐 artifact 查已确认产物）一字未动——零行为回归。
  const nodes = STAGE_ORDER.slice(2);
  const inDeg = {};
  const outEdges = {};
  nodes.forEach((st) => { inDeg[st] = 0; outEdges[st] = []; });
  nodes.forEach((st) => {
    (STAGE_REQUIREMENTS[st] || []).forEach((req) => {
      // 只统计"非起点阶段 → 阶段"的边；起点（material/schedule）永远已解锁，不构成排序约束
      if (nodes.includes(req.stage)) {
        outEdges[req.stage].push(st);
        inDeg[st] += 1;
      }
    });
  });
  const queue = nodes.filter((st) => inDeg[st] === 0);
  const topo = [];
  while (queue.length) {
    const st = queue.shift();
    topo.push(st);
    outEdges[st].forEach((next) => {
      inDeg[next] -= 1;
      if (inDeg[next] === 0) queue.push(next);
    });
  }
  if (topo.length !== nodes.length) {
    const stuck = nodes.filter((st) => !topo.includes(st));
    throw new Error('STAGE_REQUIREMENTS 存在循环依赖，无法解锁：' + stuck.join(' / '));
  }

  topo.forEach((stage) => {
    const requirements = STAGE_REQUIREMENTS[stage] || [];
    const satisfied = requirements.every((requirement) => requirementSatisfied(artifacts, requirement));
    if (satisfied) unlocked.push(stage);
  });
  return unlocked;
}

// ── Stage 转换合法性校验 ──────────────────────────────────────────────────────

function validateStageTransition({ targetStage, artifacts = [] } = {}) {
  const safeStage = String(targetStage || '').trim();
  const unlockedStages = computeUnlockedStages(artifacts);

  if (!safeStage) {
    return {
      allowed: false,
      unlockedStages,
      blockingIssues: ['目标阶段不能为空'],
      sourceArtifacts: []
    };
  }
  if (!STAGE_ORDER.includes(safeStage)) {
    return {
      allowed: false,
      unlockedStages,
      blockingIssues: [`未知阶段：${safeStage}（v4.0.0 只接受：${STAGE_ORDER.join(' / ')}）`],
      sourceArtifacts: []
    };
  }

  // schedule 是起点，永远允许进入
  if (safeStage === 'schedule') {
    return {
      allowed: true,
      unlockedStages,
      blockingIssues: [],
      sourceArtifacts: []
    };
  }

  if (!unlockedStages.includes(safeStage)) {
    const requirements = STAGE_REQUIREMENTS[safeStage] || [];
    const missing = requirements
      .filter((requirement) => !requirementSatisfied(artifacts, requirement))
      .map((requirement) => `${requirement.stage}/${requirement.type}${requirement.scope === 'all-lessons' ? '（需该阶段所有节次全部确认）' : ''}`);
    return {
      allowed: false,
      unlockedStages,
      blockingIssues: [`阶段 ${safeStage} 尚未满足前置产物：${missing.join('、')}`],
      sourceArtifacts: []
    };
  }

  // 收集源 artifact 的 blockingIssues
  const sourceArtifacts = (STAGE_REQUIREMENTS[safeStage] || [])
    .map((requirement) => findLatestConfirmedArtifact(artifacts, requirement))
    .filter(Boolean);
  const blockingIssues = sourceArtifacts
    .flatMap((item) => asArray(item.blockingIssues))
    .map((item) => String(item || '').trim())
    .filter(Boolean);

  return {
    allowed: blockingIssues.length === 0,
    unlockedStages,
    blockingIssues,
    sourceArtifacts
  };
}

// ── 单一来源 · stage → 主要 artifact type（v4.3.3 Codex #1+#3 收口） ───────────
//   force-unlock / workbench / sessionContext 都必须从这取，不再各自硬编码
const STAGE_PRIMARY_TYPE = {
  material: 'course_context',       // Phase-10：课程语境档案（AI 抽取 + 老师校对的结构化结果）
  schedule: 'schedule_table',
  design:   'design_doc',
  ppt:      'ppt_outline',
  lecture:  'lecture_final',
  quiz:     'quiz_set',
  homework: 'homework_set',
  video:    'video_prompt',          // 注意：真实是 video_prompt，旧 micro_video_plan 已废
  report:   'implementation_report',
};

// 中文标题（多处用，统一）
const STAGE_TITLE = {
  material: '课程资料',
  schedule: '教学进度表',
  design:   '教学设计',
  ppt:      '教学课件',
  lecture:  '课堂讲稿',
  quiz:     '在线测验',
  homework: '课后作业',
  video:    '微课视频',
  report:   '教学实施报告',
};

// v4.3.3 Codex Round 5 #5（2026-05-18）：单一来源 · artifact type → 显示标签
//   workbench / 教师日志 / 历史 modal 等多处用，全部 require 这个常量
const ARTIFACT_TYPE_LABEL = {
  // schedule
  schedule_table:        '📅 教学进度表',
  schedule_export_word:  '📅 进度表 Word',
  // design
  design_doc:            '🎯 教学设计',
  design_infographic:    '🎯 设计信息图',
  design_export_word:    '🎯 设计 Word',
  // ppt
  ppt_outline:           '📊 PPT 大纲',
  ppt_page_image:        '📊 PPT 页图',
  ppt_export_file:       '📊 PPT 文件',
  // lecture
  lecture_drafts:        '🎤 讲稿草稿',
  lecture_final:         '🎤 正式讲稿',
  lecture_export_word:   '🎤 讲稿 Word',
  // quiz (v4.3.3 新)
  quiz_set:              '📝 在线测验',
  // homework (v4.3.3 新)
  homework_set:          '📚 课后作业',
  // video（v4.3.3 主类型是 video_prompt，micro_video_plan 是 legacy alias）
  video_prompt:          '🎬 微课视频方案',
  micro_video_plan:      '🎬 微课视频方案（老）',  // legacy 兼容
  // report
  implementation_report: '📝 实施报告',
};

// v4.3.3 Codex Round 5 #5：stage → 所有相关 artifact types（含 legacy alias）
//   workbench 用于 stage 分组展示
const ARTIFACT_TYPES_BY_STAGE = {
  material: ['course_context'],
  schedule: ['schedule_table', 'schedule_export_word'],
  design:   ['design_doc', 'design_infographic', 'design_export_word'],
  ppt:      ['ppt_outline', 'ppt_page_image', 'ppt_export_file'],
  lecture:  ['lecture_final', 'lecture_drafts', 'lecture_export_word'],
  quiz:     ['quiz_set'],
  homework: ['homework_set'],
  // video: 新主类型 video_prompt，老 micro_video_plan 作为 legacy alias
  video:    ['video_prompt', 'micro_video_plan'],
  report:   ['implementation_report'],
};

module.exports = {
  STAGE_ORDER,
  STAGE_ORDER_LEGACY_V3,    // 暴露旧 4 阶段供需要的代码读（不要写入）
  STAGE_REQUIREMENTS,
  STAGE_PRIMARY_TYPE,       // v4.3.3 新增 · 单一来源
  STAGE_TITLE,              // v4.3.3 新增 · 单一来源
  ARTIFACT_TYPE_LABEL,      // v4.3.3 Codex Round 5 #5 新增 · 单一来源
  ARTIFACT_TYPES_BY_STAGE,  // v4.3.3 Codex Round 5 #5 新增 · 单一来源
  computeUnlockedStages,
  validateStageTransition,
  isArtifactConfirmed,
  findLatestConfirmedArtifact
};
