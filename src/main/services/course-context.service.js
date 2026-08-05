/**
 * course-context.service.js — 第 0 阶段「课程资料」抽取服务（Phase-10）
 *
 * 职责：把老师上传的国标/人培方案/专业教学进程表/课标，抽取成结构化「课程语境档案」，
 *       供 schedule / design 等下游阶段作统一骨架。
 *
 * 设计要点（均来自立项文档 .claude/phases/phase-10-course-context-layer.md）：
 *   - **主产物不是"上传的文件"而是"抽取结果"** —— 这样第 0 阶段与其余 8 阶段同构：
 *     上传 → 抽取 → 老师校对确认 → 解锁下游。
 *   - **H14 延伸**：抽不到就留空 + 进 unresolved，禁止用课次标题/常识顶替（F6 事故教训）。
 *   - **风险②「错误被授予权威」对策**：每字段带 _evidence（原文片段级溯源）+ 低置信度不默认打勾，
 *     并用确定性校验核对 title 是否真能在原文里找到（AI 说来自素材 ≠ 真的来自素材）。
 *   - **风险③「分心」对策**：素材按权威度排序后再截断，保证课标完整进入。
 */
const fs = require('fs');
const path = require('path');

const PROMPT_PATH = path.join(__dirname, '../../../prompts/course-context-extract.md');

/** 素材权威度（数字越小越权威）——决定拼接顺序，从而决定截断时谁被保住 */
const KIND_RANK = {
  '课程标准': 0,
  '国家专业教学标准': 1,
  '人才培养方案': 2,
  '专业教学进程表': 3,
  '教材目录': 4,
  '其他': 5,
};

/** 注入上限：老师真实文件（327KB PDF + 673KB docx）抽取后约 2-5 万字 */
const MATERIAL_CHAR_LIMIT = 40000;

function loadPrompt() {
  return fs.readFileSync(PROMPT_PATH, 'utf8');
}

/**
 * 按权威度排序并拼接素材；超限则截断（课标因排序在前而必然完整保留）
 * @returns {{ text:string, truncated:boolean, usedChars:number, totalChars:number }}
 */
function buildMaterialText(materials = []) {
  const list = Array.isArray(materials) ? materials : [];
  const sorted = [...list].sort(
    (a, b) => (KIND_RANK[a?.kind] ?? 9) - (KIND_RANK[b?.kind] ?? 9)
  );
  const blocks = sorted.map((m) => {
    const head = `【${m?.kind || '其他'}·${m?.fileName || '未命名'}】`;
    return `${head}\n${String(m?.text || '').trim()}`;
  });
  const full = blocks.join('\n\n');
  const truncated = full.length > MATERIAL_CHAR_LIMIT;
  return {
    text: truncated ? full.slice(0, MATERIAL_CHAR_LIMIT) : full,
    truncated,
    usedChars: Math.min(full.length, MATERIAL_CHAR_LIMIT),
    totalChars: full.length,
  };
}

/**
 * 章节名溯源校验（确定性，非 AI）——Phase-10 风险② 的检测手段
 *
 * 为什么不用 AI 判官：title 按铁律必须逐字取自原文，既然逐字，子串匹配就能 100% 判定，
 * 无需 H15 校准、永不漂移。AI 判官反而会因为"看起来很像课标里的话"而放过编造。
 */
function verifyChaptersAnchored(chapters = [], materialText = '') {
  const ref = String(materialText || '');
  if (!ref) return { checked: false, total: 0, unverified: [] };
  const norm = (t) => String(t || '').replace(/[^一-龥a-zA-Z0-9]/g, '').toLowerCase();
  const refNorm = norm(ref);
  const unverified = [];
  let total = 0;
  for (const ch of Array.isArray(chapters) ? chapters : []) {
    const title = String(ch?.title || '').trim();
    if (!title) continue;               // 留空是合法的（unresolved 会记），不判
    total++;
    const tn = norm(title);
    if (tn.length < 2) continue;
    const hit = refNorm.includes(tn) || (tn.length >= 6 && refNorm.includes(tn.slice(0, 6)));
    if (!hit) unverified.push({ no: String(ch?.no || ''), title });
  }
  return { checked: true, total, unverified };
}

function parseJson(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI 未返回 JSON（找不到 { }）');
  return JSON.parse(text.slice(start, end + 1));
}

/** 归一化 + 兜底：保证下游拿到稳定结构，且**不替 AI 补任何教学内容** */
function normalizeContext(parsed = {}, meta = {}) {
  const arr = (x) => (Array.isArray(x) ? x : []);
  const str = (x) => String(x == null ? '' : x).trim();
  const numOrNull = (x) => {
    const n = Number(x);
    return Number.isFinite(n) && n > 0 ? n : null;    // H14：不填 0/4/72 之类兜底
  };
  const ev = (e) => ({
    sourceKind: str(e?.sourceKind),
    quote: str(e?.quote).slice(0, 60),
    confidence: e?.confidence === 'low' ? 'low' : (e?.confidence === 'high' ? 'high' : 'low'),
  });

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    // 2026-08-06 老师实测发现缺失：档案里没有课程名/教师/排课参数这些字段，
    //   AI 就算从报告里读到了也无处安放 → 建课表的"课程名称"永远填不上，
    //   老师看到的就是"生成按钮一直禁用"。这几项在老师的建设报告里都是明写的。
    courseName: str(parsed?.courseName),
    teacher: str(parsed?.teacher),
    school: str(parsed?.school),
    hoursPerSession: numOrNull(parsed?.hoursPerSession),
    minutesPerHour: numOrNull(parsed?.minutesPerHour),
    weeks: numOrNull(parsed?.weeks),
    sources: arr(meta.sources),
    programContext: {
      majorName: str(parsed?.programContext?.majorName),
      level: str(parsed?.programContext?.level),
      courseRole: str(parsed?.programContext?.courseRole),
      prerequisiteCourses: arr(parsed?.programContext?.prerequisiteCourses).map(str).filter(Boolean),
      followUpCourses: arr(parsed?.programContext?.followUpCourses).map(str).filter(Boolean),
      supportedJobRoles: arr(parsed?.programContext?.supportedJobRoles).map(str).filter(Boolean),
      _evidence: ev(parsed?.programContext?._evidence),
    },
    chapters: arr(parsed?.chapters).map((c) => ({
      no: str(c?.no),
      title: str(c?.title),                       // 抽不到就是空 —— 合法，勿兜底
      hours: numOrNull(c?.hours),
      practiceItems: arr(c?.practiceItems).map(str).filter(Boolean),
      _evidence: ev(c?._evidence),
    })),
    competencies: arr(parsed?.competencies).map((c) => ({
      dimension: str(c?.dimension),
      statement: str(c?.statement),
      mappedCert: str(c?.mappedCert),
      _evidence: ev(c?._evidence),
    })),
    assessment: {
      weights: (parsed?.assessment && typeof parsed.assessment.weights === 'object')
        ? parsed.assessment.weights : {},
      passLine: numOrNull(parsed?.assessment?.passLine),
      excellentLine: numOrNull(parsed?.assessment?.excellentLine),
      _evidence: ev(parsed?.assessment?._evidence),
    },
    // 2026-08-05 老师补充四项（软件/岗位/场景/教学标准）——此前档案没有这些字段，
    //   导致教学设计阶段拿不到真实软件名，AI 自己编了「学习通/思维导图/Canva/剪映」，
    //   而老师的实际清单是 Office/PS/Illustrator/Premiere/After Effects，一个都没出现。
    courseResources: {
      softwareTools: arr(parsed?.courseResources?.softwareTools).map(str).filter(Boolean),
      industryScenarios: arr(parsed?.courseResources?.industryScenarios).map(str).filter(Boolean),
      referencedStandard: str(parsed?.courseResources?.referencedStandard),
      textbook: str(parsed?.courseResources?.textbook),
      _evidence: ev(parsed?.courseResources?._evidence),
    },
    totalHours: numOrNull(parsed?.totalHours),
    theoryHours: numOrNull(parsed?.theoryHours),
    practiceHours: numOrNull(parsed?.practiceHours),
    conflicts: arr(parsed?.conflicts).map((c) => ({
      field: str(c?.field), values: str(c?.values),
      adopted: str(c?.adopted), reason: str(c?.reason),
    })),
    unresolved: arr(parsed?.unresolved).map((u) => ({
      field: str(u?.field), reason: str(u?.reason), askTeacher: str(u?.askTeacher),
    })),
  };
}

/**
 * 抽取课程语境档案
 * @param {object} p
 * @param {object} p.aiClient    - 需有 chatJson({systemPrompt,userPrompt,...})
 * @param {Array}  p.materials   - [{ kind, fileName, text }]
 * @param {object} [p.courseMeta] - { courseName, teacher, school }（仅作提示，不作事实来源）
 */
async function extract({ aiClient, materials = [], courseMeta = {} }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    return { success: false, error: '未注入有效 aiClient' };
  }
  const list = Array.isArray(materials) ? materials.filter((m) => String(m?.text || '').trim()) : [];
  if (!list.length) {
    return { success: false, error: '没有可抽取的素材——请先上传课程标准 / 人才培养方案等文件' };
  }

  const mat = buildMaterialText(list);
  if (mat.truncated) {
    console.warn(
      `[course-context] ⚠ 素材共 ${mat.totalChars} 字，超 ${MATERIAL_CHAR_LIMIT} 已截断（已按权威度排序，课程标准优先保留）。` +
      `若章节表位于靠后文件，可能提取不全，请老师在校对页补填。`
    );
  }

  const userPrompt = [
    '## 课程基本信息（仅供参考，**不是**事实来源；一切以下方素材原文为准）',
    `- 课程名：${courseMeta.courseName || '（未填）'}`,
    `- 任课教师：${courseMeta.teacher || '（未填）'}`,
    `- 学校：${courseMeta.school || '（未填）'}`,
    '',
    `## 老师上传的素材原文（共 ${list.length} 份，已按权威度排序）`,
    '```',
    mat.text,
    '```',
    '',
    '请按 system 指令抽取，输出严格 JSON。记住：抽不到就留空进 unresolved，**绝不编造**。',
  ].join('\n');

  let raw;
  try {
    raw = await aiClient.chatJson({
      systemPrompt: loadPrompt(),
      userPrompt,
      temperature: 0.1,                                   // 抽取任务要稳，不要创造
      maxTokens: Math.min(16000, Math.max(6000, 2000 + list.length * 1500)),
    });
  } catch (e) {
    return { success: false, error: `AI 调用失败：${e.message}` };
  }

  let parsed;
  try {
    parsed = parseJson(raw);
  } catch (e) {
    return { success: false, error: `解析失败：${e.message}`, raw: String(raw || '').slice(0, 500) };
  }

  const context = normalizeContext(parsed, {
    sources: list.map((m) => ({
      kind: m.kind || '其他', fileName: m.fileName || '未命名', chars: String(m.text || '').length,
    })),
  });

  // 确定性溯源校验：AI 声称来自素材的章节名，必须真能在素材里找到
  const anchorCheck = verifyChaptersAnchored(context.chapters, mat.text);
  if (anchorCheck.checked && anchorCheck.unverified.length) {
    console.warn(
      `[course-context] ⚠ 章节名溯源失败 ${anchorCheck.unverified.length}/${anchorCheck.total}：` +
      anchorCheck.unverified.map((u) => `「${u.title}」`).join('、') +
      ' —— 疑似 AI 自拟，界面将标黄待老师核对。'
    );
  }

  return {
    success: true,
    data: {
      context,
      anchorCheck,
      materialStat: { count: list.length, usedChars: mat.usedChars, totalChars: mat.totalChars, truncated: mat.truncated },
      raw,
    },
  };
}

module.exports = {
  extract,
  buildMaterialText,
  verifyChaptersAnchored,
  normalizeContext,
  KIND_RANK,
  MATERIAL_CHAR_LIMIT,
};
