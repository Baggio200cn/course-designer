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
const { reconcileExplicit } = require('./course-context-explicit');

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
  const parsed = JSON.parse(text.slice(start, end + 1));
  // Empty array items are a malformed extraction, not evidence of missing facts.
  for (const key of ['chapters', 'competencies', 'unresolved']) {
    if (Array.isArray(parsed[key]) && parsed[key].some(item => !item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length === 0)) {
      throw new Error(`AI 返回的 ${key} 含空白或无效条目，不能视为抽取完成`);
    }
  }
  return parsed;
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
async function extractSingle({ aiClient, materials = [], courseMeta = {} }) {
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

  if (aiClient.purpose === 'course_context' && list.length === 1) parsed = reconcileExplicit(parsed, list[0]);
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

// ═══════════════════════════════════════════════════════════════════════════
//  多文件：一文件一调用并行抽取 + 确定性合并（2026-09-08 老师拍板「A+B」的 B）
//
//  为什么：单次调用把所有文件拼成一段，最多 4 万字直接截断（靠后的文件读不到），
//  输出 1.6 万 token 要五分钟。改成每份文件各抽各的（同一份 system prompt，用户段只给这一份），
//  4 路并行；合并由代码按 prompt 里已经写明的权威度表裁决——高权威已有的信息不被低权威覆盖，
//  数值矛盾以高权威为准并写进 conflicts。这不是新口径，是把 prompt 让 AI 做的裁决搬到代码里做，
//  可测、不漂移。单文件仍走原路（逐字不变）。安全阀：YUKE_CTX_PER_FILE=0 回到单次调用。
// ═══════════════════════════════════════════════════════════════════════════
const PER_FILE_CONCURRENCY = 4;   // 与上游全局闸门 MAX_INFLIGHT=4 对齐，再大只是排队

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  async function lane() { while (cursor < items.length) { const i = cursor++; out[i] = await fn(items[i], i); } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  return out;
}

function sortByAuthority(list) {
  return list.map((m, i) => ({ m, i })).sort((a, b) => ((KIND_RANK[a.m?.kind] ?? 9) - (KIND_RANK[b.m?.kind] ?? 9)) || (a.i - b.i)).map((x) => x.m);
}

/** 抽一份文件（同一份 system prompt；用户段只给这一份，并说明其余各份另行抽取后合并） */
async function extractOne({ aiClient, material, index, total, courseMeta = {} }) {
  const kind = material?.kind || '其他';
  const fileName = material?.fileName || '未命名';
  const single = buildMaterialText([material]);
  const userPrompt = [
    '## 课程基本信息（仅供参考，**不是**事实来源；一切以下方素材原文为准）',
    `- 课程名：${courseMeta.courseName || '（未填）'}`,
    `- 任课教师：${courseMeta.teacher || '（未填）'}`,
    `- 学校：${courseMeta.school || '（未填）'}`,
    '',
    `## 老师上传的素材原文（共 ${total} 份，本次只给第 ${index + 1} 份：【${kind}·${fileName}】；其余各份另行抽取后按权威度合并）`,
    '```',
    single.text,
    '```',
    '',
    '请按 system 指令抽取，输出严格 JSON。本份没写到的字段留空进 unresolved，**绝不编造**，也不要用常识补别的文件里才有的信息。',
  ].join('\n');
  const raw = await aiClient.chatJson({ systemPrompt: loadPrompt(), userPrompt, temperature: 0.1, maxTokens: 6000 });
  const parsed = aiClient.purpose === 'course_context' ? reconcileExplicit(parseJson(raw), material) : parseJson(raw);
  const chars = String(material?.text || '').length;
  return {
    kind, fileName, chars, raw,
    context: normalizeContext(parsed, { sources: [{ kind, fileName, chars }] }),
    usedChars: single.usedChars, totalChars: single.totalChars, truncated: single.truncated,
  };
}

const _norm = (t) => String(t || '').replace(/[^一-龥a-zA-Z0-9]/g, '').toLowerCase();
const _filled = (v) => (Array.isArray(v) ? v.length > 0 : (typeof v === 'number' ? Number.isFinite(v) && v > 0 : (v != null && String(v).trim() !== '')));
const _get = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
function _pathParts(field) { return String(field || '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean); }

/**
 * 确定性合并（perFile 已按权威度排好序）。规则 = prompt 里的权威度表：
 *   标量/数值：权威度最高的非空值；其他文件有不同的非空值 → conflicts
 *   列表：并集去重（按去标点小写比较），权威度高的在前
 *   章节：取权威度最高、有篇名的那份的章节结构；别的文件同名章补学时/实训项目；结构不同 → conflicts
 *   unresolved：合并后仍为空的字段才保留（去重）；引用不存在的章节的条目丢弃
 */
function mergeContexts(perFile) {
  const files = Array.isArray(perFile) ? perFile.filter((f) => f && f.context) : [];
  const conflicts = [];
  const pickScalar = (path) => {
    let adopted = null; let src = null; const seen = [];
    for (const f of files) {
      const v = _get(f.context, path);
      if (!_filled(v)) continue;
      if (adopted === null) { adopted = v; src = f; }
      seen.push({ kind: f.kind, v });
    }
    const distinct = [...new Set(seen.map((s) => String(s.v)))];
    if (distinct.length > 1) conflicts.push({ field: path, values: seen.map((s) => `${s.kind}=${s.v}`).join(' / '), adopted: String(adopted), reason: `多份素材不一致，按权威度采用「${src.kind}」` });
    return { value: adopted, src };
  };
  const unionArr = (path) => {
    const out = []; const seen = new Set();
    for (const f of files) for (const v of (_get(f.context, path) || [])) { const k = _norm(v); if (!k || seen.has(k)) continue; seen.add(k); out.push(v); }
    return out;
  };
  const blockEvidence = (block, fields) => {
    const f = files.find((x) => fields.some((p) => _filled(_get(x.context, `${block}.${p}`))));
    if (!f) return { sourceKind: '', quote: '', confidence: 'low' };
    const ev = _get(f.context, `${block}._evidence`) || {};
    return { ...ev, sourceKind: ev.sourceKind || f.kind };
  };

  // 章节
  const withTitles = files.filter((f) => (f.context.chapters || []).some((c) => c.title));
  const chapSrc = withTitles[0] || files.find((f) => (f.context.chapters || []).length) || null;
  const chapters = chapSrc ? chapSrc.context.chapters.map((c) => ({ ...c, practiceItems: [...(c.practiceItems || [])], _evidence: { ...(c._evidence || {}), sourceKind: (c._evidence && c._evidence.sourceKind) || chapSrc.kind } })) : [];
  for (const f of files) {
    if (f === chapSrc) continue;
    const cs = f.context.chapters || [];
    if (!cs.length) continue;
    const theirs = cs.filter((c) => c.title).map((c) => _norm(c.title));
    const mine = chapters.filter((c) => c.title).map((c) => _norm(c.title));
    const same = theirs.length > 0 && theirs.length === mine.length && theirs.every((t, i) => t === mine[i]);
    if (!same && theirs.length) conflicts.push({ field: 'chapters', values: `${chapSrc.kind}=${chapters.length} 章 / ${f.kind}=${cs.length} 章`, adopted: chapSrc.kind, reason: '章节结构以权威度更高的素材为准（另一份的篇名/章数不同）' });
    for (const c of chapters) {
      const m = cs.find((x) => (c.title && x.title && _norm(x.title) === _norm(c.title)) || (!c.title && x.no && x.no === c.no));
      if (!m) continue;
      if (c.hours == null && m.hours != null) c.hours = m.hours;
      for (const p of (m.practiceItems || [])) if (!c.practiceItems.some((q) => _norm(q) === _norm(p))) c.practiceItems.push(p);
    }
  }

  // 能力项：并集去重
  const competencies = []; const compSeen = new Set();
  for (const f of files) for (const c of (f.context.competencies || [])) { const k = _norm(c.dimension + '|' + c.statement); if (!k || compSeen.has(k)) continue; compSeen.add(k); competencies.push({ ...c, _evidence: { ...(c._evidence || {}), sourceKind: (c._evidence && c._evidence.sourceKind) || f.kind } }); }

  // 考核权重：权威度最高的非空对象
  const wSrc = files.find((f) => f.context.assessment && f.context.assessment.weights && Object.keys(f.context.assessment.weights).length);
  const weights = wSrc ? wSrc.context.assessment.weights : {};
  if (wSrc) for (const f of files) { if (f === wSrc) continue; const w = f.context.assessment && f.context.assessment.weights; if (w && Object.keys(w).length && JSON.stringify(w) !== JSON.stringify(weights)) conflicts.push({ field: 'assessment.weights', values: `${wSrc.kind}=${JSON.stringify(weights)} / ${f.kind}=${JSON.stringify(w)}`, adopted: wSrc.kind, reason: '按权威度采用' }); }

  const merged = {
    courseName: pickScalar('courseName').value, teacher: pickScalar('teacher').value, school: pickScalar('school').value,
    hoursPerSession: pickScalar('hoursPerSession').value, minutesPerHour: pickScalar('minutesPerHour').value, weeks: pickScalar('weeks').value,
    programContext: {
      majorName: pickScalar('programContext.majorName').value, level: pickScalar('programContext.level').value, courseRole: pickScalar('programContext.courseRole').value,
      prerequisiteCourses: unionArr('programContext.prerequisiteCourses'), followUpCourses: unionArr('programContext.followUpCourses'), supportedJobRoles: unionArr('programContext.supportedJobRoles'),
      _evidence: blockEvidence('programContext', ['majorName', 'level', 'courseRole', 'prerequisiteCourses', 'followUpCourses', 'supportedJobRoles']),
    },
    chapters,
    competencies,
    assessment: { weights, passLine: pickScalar('assessment.passLine').value, excellentLine: pickScalar('assessment.excellentLine').value, _evidence: blockEvidence('assessment', ['weights', 'passLine', 'excellentLine']) },
    courseResources: {
      softwareTools: unionArr('courseResources.softwareTools'), industryScenarios: unionArr('courseResources.industryScenarios'),
      referencedStandard: pickScalar('courseResources.referencedStandard').value, textbook: pickScalar('courseResources.textbook').value,
      _evidence: blockEvidence('courseResources', ['softwareTools', 'industryScenarios', 'referencedStandard', 'textbook']),
    },
    totalHours: pickScalar('totalHours').value, theoryHours: pickScalar('theoryHours').value, practiceHours: pickScalar('practiceHours').value,
    conflicts: files.flatMap((f) => f.context.conflicts || []).concat(conflicts),
    unresolved: [],
  };
  // unresolved：合并后仍为空才保留；引用不存在的章节（别的文件的章节结构）的条目丢弃；按 field 去重
  const seenU = new Set();
  for (const f of files) for (const u of (f.context.unresolved || [])) {
    const parts = _pathParts(u.field);
    if (!parts.length) continue;
    const parent = parts.length > 1 ? parts.slice(0, -1).reduce((a, k) => (a == null ? undefined : a[k]), merged) : merged;
    if (parent === undefined || parent === null) continue;
    const leaf = parent[parts[parts.length - 1]];
    if (_filled(leaf)) continue;
    if (seenU.has(u.field)) continue;
    seenU.add(u.field);
    merged.unresolved.push(u);
  }
  return merged;
}

async function extractPerFile({ aiClient, materials, courseMeta = {}, onProgress }) {
  const sorted = sortByAuthority(materials);
  const t0 = Date.now();
  let completed = 0, failed = 0;
  const report = async () => {
    if (onProgress) await onProgress({ step: completed, total: sorted.length,
      text: `素材读取：已处理 ${completed}/${sorted.length} 份，失败 ${failed} 份` });
  };
  await report();
  const results = await mapLimit(sorted, PER_FILE_CONCURRENCY, async (m, i) => {
    const t1 = Date.now();
    try { const r = await extractOne({ aiClient, material: m, index: i, total: sorted.length, courseMeta }); return { ok: true, r, ms: Date.now() - t1 }; }
    catch (e) { failed++; return { ok: false, kind: m.kind || '其他', fileName: m.fileName || '未命名', error: e.message || String(e), ms: Date.now() - t1 }; }
    finally { completed++; await report(); }
  });
  const bad = results.filter((x) => !x.ok);
  if (bad.length) {
    // H14：少抽一份不能装作抽全了——整单失败并点名，老师重试即可（各份独立，重试只是再来一次并行）
    return { success: false, error: `${bad.length} 份素材抽取失败：` + bad.map((b) => `【${b.kind}·${b.fileName}】${b.error}`).join('；') };
  }
  const perFile = results.map((x) => x.r);
  const merged = mergeContexts(perFile);
  const context = normalizeContext(merged, { sources: perFile.map((f) => ({ kind: f.kind, fileName: f.fileName, chars: f.chars })) });
  const allText = perFile.map((f) => String(sorted.find((m) => (m.fileName || '未命名') === f.fileName && (m.kind || '其他') === f.kind)?.text || '')).join('\n\n');
  const anchorCheck = verifyChaptersAnchored(context.chapters, allText);
  if (anchorCheck.checked && anchorCheck.unverified.length) {
    console.warn(`[course-context] ⚠ 章节名溯源失败 ${anchorCheck.unverified.length}/${anchorCheck.total}：` + anchorCheck.unverified.map((u) => `「${u.title}」`).join('、') + ' —— 疑似 AI 自拟，界面将标黄待老师核对。');
  }
  return {
    success: true,
    data: {
      context, anchorCheck,
      materialStat: {
        count: perFile.length, usedChars: perFile.reduce((s, f) => s + f.usedChars, 0), totalChars: perFile.reduce((s, f) => s + f.totalChars, 0), truncated: perFile.some((f) => f.truncated),
        mode: 'per-file', concurrency: PER_FILE_CONCURRENCY, ms: Date.now() - t0,
        perFile: perFile.map((f, i) => ({ kind: f.kind, fileName: f.fileName, chars: f.chars, truncated: f.truncated, ms: results[i].ms })),
      },
      raw: perFile.map((f) => `【${f.kind}·${f.fileName}】\n${f.raw}`).join('\n\n'),
    },
  };
}

/**
 * 抽取课程语境档案（入口不变）
 *   单文件 → 原单次调用路径（逐字不变）；多文件 → 一文件一调用并行 + 确定性合并（YUKE_CTX_PER_FILE=0 关闭）
 */
async function extract({ aiClient, materials = [], courseMeta = {}, perFile, onProgress } = {}) {
  const list = Array.isArray(materials) ? materials.filter((m) => String(m?.text || '').trim()) : [];
  const usePerFile = perFile === undefined ? (process.env.YUKE_CTX_PER_FILE !== '0') : Boolean(perFile);
  if (list.length >= 2 && usePerFile && aiClient && typeof aiClient.chatJson === 'function') {
    return extractPerFile({ aiClient, materials: list, courseMeta, onProgress });
  }
  const r = await extractSingle({ aiClient, materials, courseMeta });
  if (r && r.success && r.data && r.data.materialStat) r.data.materialStat.mode = 'single';
  return r;
}

module.exports = {
  extract,
  extractSingle,
  mergeContexts,
  buildMaterialText,
  verifyChaptersAnchored,
  normalizeContext,
  KIND_RANK,
  MATERIAL_CHAR_LIMIT,
};
