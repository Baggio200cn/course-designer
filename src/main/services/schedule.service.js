/**
 * schedule.service.js — 教学进度表生成服务（驭课 Agent v4.0.0 / Phase-9）
 *
 * 职责：
 *   接收课程基础信息（课程名 / 教师 / 总学时 / 教材 / 班级），
 *   调 AI 生成符合广东省中职规范的教学进度表（按周次排课），
 *   支持自动写入 artifact 数据库 + 自动 syncWorkflowStageAvailability 解锁下游 design 阶段。
 *
 * 约束：
 *   - 使用 prompts/schedule.md 作为 system prompt（H5）
 *   - 不修改 quality.js / contracts.js（H1 / H3）
 *   - 单文件 service，无副作用
 *
 * 数据流：
 *   IPC handler (v2:generateSchedule) → 本 service.generate(...) → AI chatJson →
 *     parseScheduleJson → db.createArtifact (type='schedule_table', stage='schedule') →
 *     返回前端展示
 *
 *   IPC handler (v2:confirmSchedule) → 本 service.confirm(...) → db.updateArtifact (confirmed=true) →
 *     contracts.computeUnlockedStages 自然解锁 design
 */

const fs = require('fs');
const path = require('path');

const PROMPT_DIR = path.join(__dirname, '../../../prompts');

function loadPrompt(name) {
  return fs.readFileSync(path.join(PROMPT_DIR, `${name}.md`), 'utf8').trim();
}

// ── JSON 解析工具 ─────────────────────────────────────────────────────────────

function parseScheduleJson(rawText) {
  if (!rawText) throw new Error('AI 返回内容为空');
  const trimmed = String(rawText).trim();
  // 去 markdown 代码块包裹
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  // 取第一个 { 到最后一个 }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end < start) {
    throw new Error('AI 未返回合法 JSON 对象');
  }
  const jsonText = candidate.slice(start, end + 1);
  try {
    return JSON.parse(jsonText);
  } catch (e) {
    throw new Error(`JSON 解析失败：${e.message}`);
  }
}

// 2026-05-15 v4.1.3：引入字段别名归一化（兼容 DeepSeek/ChatGPT/文心 等外部 AI 的命名）
const aliasResolver = require('./schedule-alias-resolver');

/**
 * 2026-05-15 老师反馈 4.1 加固：宽容 JSON 解析
 *
 * 老师在 UI"JSON 编辑模式"手改进度表后，常见错误：
 *   - 中文引号 "" '' 误当成 JSON 字符串引号
 *   - 行尾遗留逗号（如 "key": "value",})
 *   - 注释行（双斜杠 或 块注释）残留
 *   - 误删字段大括号
 *   - 字段名用了外部 AI 的命名（如 metadata / teachingMethod / homeworkCount）
 *
 * 策略：宽容修正 + 字段别名归一化 + 失败时返回精确行列定位
 *
 * @returns {{
 *   data?: Object, error?: string, line?: number, column?: number,
 *   repaired?: boolean, aliasesUsed?: string[], importWarnings?: string[]
 * }}
 */
function tolerantParseSchedule(rawText) {
  if (!rawText || !String(rawText).trim()) {
    return { error: '内容为空' };
  }

  const original = String(rawText);

  // 先尝试严格 parse（如果用户没改坏，最快路径）
  try {
    const obj = parseScheduleJson(original);
    // 2026-05-15 v4.1.3：parse 成功后做别名归一化（兼容外部 AI 命名）
    const aliasResult = aliasResolver.importWithAliases(obj);
    return {
      data: aliasResult.data,
      repaired: false,
      aliasesUsed: aliasResult.aliasesUsed,
      importWarnings: aliasResult.warnings,
    };
  } catch (strictErr) {
    // 失败 → 进入宽容修正流程
    let candidate = original;

    // 1) 去 markdown 代码块
    const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) candidate = fenced[1];

    // 2) 取第一个 { 到最后一个 }
    const s = candidate.indexOf('{');
    const e = candidate.lastIndexOf('}');
    if (s < 0 || e < s) {
      return { error: '未找到 JSON 对象结构（缺少 { 或 }）' };
    }
    candidate = candidate.slice(s, e + 1);

    // 3) 中文引号 → 英文双引号（"" '' → ""）
    candidate = candidate
      .replace(/[“”]/g, '"')   // " " → "
      .replace(/[‘’]/g, '"');  // ' ' → "  （JSON 不支持单引号，统一转双引号）

    // 4) 去单行注释（// xxx）和块注释（/* xxx */）
    candidate = candidate
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

    // 5) 去尾逗号（,} 或 ,])
    candidate = candidate.replace(/,(\s*[}\]])/g, '$1');

    // 6) 重试 parse + alias 归一化
    try {
      const parsed = JSON.parse(candidate);
      const aliasResult = aliasResolver.importWithAliases(parsed);
      return {
        data: aliasResult.data,
        repaired: true,
        aliasesUsed: aliasResult.aliasesUsed,
        importWarnings: aliasResult.warnings,
      };
    } catch (repairErr) {
      // 解析位置信息（如果是 SyntaxError，msg 通常含 position N）
      const posMatch = String(repairErr.message).match(/position\s+(\d+)/i);
      let line = 1, column = 1;
      if (posMatch) {
        const pos = Number(posMatch[1]);
        const before = candidate.slice(0, pos);
        line = (before.match(/\n/g) || []).length + 1;
        column = before.length - Math.max(0, before.lastIndexOf('\n')) - 1;
        column = column < 1 ? 1 : column;
      }
      return {
        error: `JSON 仍无法解析（已尝试自动修复）：${repairErr.message}`,
        line, column,
      };
    }
  }
}

/**
 * 2026-05-15 老师反馈 4.1 加固：手编后的对象 normalize 兜底
 *
 * 老师在 UI JSON 模式下可能：
 *   - 删了下游需要的字段（如 evaluation / methods）
 *   - 粘贴了外部 AI 的命名（metadata / teachingMethod / homeworkCount）
 *
 * 调用此函数自动 alias 归一化 + 补齐合法结构，避免下游崩。
 *
 * @param {Object} rawObj   - 解析后的对象（来自 tolerantParseSchedule.data 或直接粘贴）
 * @param {Object} ctx      - 上下文（teacher/className/totalHours 等老师输入）
 * @returns {Object}        - 标准化后的 schedule，附带 _importAudit
 */
function normalizeFromUserEdit(rawObj, ctx = {}) {
  // 2026-05-15 v4.1.3：先做 alias 归一化（防止外部 AI 命名）
  const aliasResult = aliasResolver.importWithAliases(rawObj || {});
  // D1 修复（2026-07-13）：老师手输/手改路径强制 strictHours——学时冲突显式报错，禁止静默缩放
  const normalized = normalizeSchedule(aliasResult.data, { ...ctx, strictHours: true });
  // 把 import 审计也附在结果上
  if (aliasResult.aliasesUsed.length > 0 || aliasResult.warnings.length > 0) {
    normalized._importAudit = {
      aliasesUsed: aliasResult.aliasesUsed,
      warnings: aliasResult.warnings,
    };
  }
  return normalized;
}

// ── 素材确定性抽取 + 修复（2026-08-06 新增）────────────────────────────────────
//
// 立项原因（老师实测事故）：36 次课的标题，AI 一条不落全部改写（对上 0/36），
//   「第4次课 服装历史传播」被写成「职业档案素材收集指导」，连内容都错位。
//   篇名「使命/问道/匠心/观潮/造物/启程」全丢，退化成"一二三四五六"；
//   篇章课次分配也被均分成 6/6/6/6/6/6（老师报告写的是 3/6/6/8/10/3）。
//
// 为什么用正则抽取而不是再叫一次 AI：
//   老师的素材里这些信息是**明文列着的**（「第1次课 课程介绍与安全教育」
//   「（一）使命篇（3次课）」）。既然是明文，就用确定性代码取回来——
//   零 token、零漂移、可逐条验证。再叫 AI 抽一次只是把同一个风险再赌一遍。

/** 从素材抽出「第N次课 → 标题」。支持标题同行 / 换行两种排版。 */
function extractLessonTitlesFromMaterials(refText) {
  const text = String(refText || '');
  const out = new Map();
  const clean = (s) => String(s || '')
    .replace(/^[\s：:、.．\-—·]+/, '')
    // 同一行里可能连着写了下一条（「第4次课 服装历史传播 第5次课 …」），在下一个"第N次课"处截断
    .split(/第\s*\d{1,3}\s*次课/)[0]
    .split(/[，。；;\t]/)[0]
    .trim();

  // ① 逐行：标题可能跟在同一行，也可能落到下一行（HTML 转文本常见）
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].trim().match(/^第\s*(\d{1,3})\s*次课(.*)$/);
    if (!m) continue;
    const n = Number(m[1]);
    let t = clean(m[2]);
    if (!t) {
      for (let j = i + 1; j < Math.min(i + 3, lines.length); j += 1) {
        const nx = lines[j].trim();
        if (nx && !/^第\s*\d{1,3}\s*次课/.test(nx)) { t = clean(nx); break; }
      }
    }
    if (n >= 1 && t && t.length <= 40 && !out.has(n)) out.set(n, t);
  }

  // ② 整段是一大行时（HTML 抽取常把全文压成一行）走全局匹配兜底
  if (out.size < 3) {
    const g = /第\s*(\d{1,3})\s*次课[\s：:、.．\-—·]*([^第\n，。；]{2,30})/g;
    let mm = g.exec(text);
    while (mm) {
      const n = Number(mm[1]);
      const t = clean(mm[2]);
      if (n >= 1 && t && !out.has(n)) out.set(n, t);
      mm = g.exec(text);
    }
  }
  return out;
}

/**
 * extractScheduleTableFromMaterials — 直接解析老师上传的「课程结构明细表」。
 *
 * 2026-08-06 老师第二轮实测的根本教训：
 *   老师反馈「授课章节、教学内容、授课方式、作业次数，跟素材比都是错的」。
 *   一查素材——`服装产品传播 课程结构明细表.xlsx` 里 36 行**全都写死了**：
 *     周次｜课次｜章节(篇名)｜章｜标题｜具体教学内容说明｜学时｜授课方式｜作业次数｜…
 *   这四列没有一列该由 AI 来写。让 AI "生成"老师已经写好的东西，
 *   就是在用一个会漂移的过程去替换一份确定的事实——错了是必然，对了才是偶然。
 *
 * 所以：**素材里有这张表，就直接用这张表**，AI 只负责素材里真没有的叙述性内容
 * （教学目的 / 重点难点 / 教学方法总述）。
 *
 * 输入是 system:readXlsxContent 产出的「单元格 | 单元格」行文本，天然可解析。
 * 表头按**名称**匹配而不是按列序号——不同老师的表列顺序不一样。
 *
 * @returns {{rows:Array, headerMap:Object}|null} 认不出表结构就返回 null，绝不猜
 */
function extractScheduleTableFromMaterials(refText) {
  const lines = String(refText || '').split(/\r?\n/);
  const splitCells = (l) => l.split('|').map((c) => c.trim());
  // 表头别名——覆盖常见叫法，认不出的列直接忽略
  const ALIAS = {
    week: ['周次', '教学周', '周'],
    session: ['课次', '次课', '序号', '课时序'],
    chapterTitle: ['章节', '篇名', '模块', '单元'],
    chapter: ['章', '篇', '章序'],
    content: ['标题', '课次标题', '教学内容', '课题'],
    detail: ['具体教学内容说明', '内容说明', '教学内容说明', '内容概要'],
    hours: ['学时', '课时'],
    method: ['授课方式', '教学方法', '教学方式'],
    homework: ['作业次数', '作业'],
    // ══════════════════════════════════════════════════════════════════
    // 2026-08-07：这几列决定**每个阶段该产出几份**，不是装饰信息。
    //   老师原话：「课后作业实际上是 2 个（请看截图）」——他从结构表的
    //   「作业次数」列数出来的：第 1–9 次课里只有 2 次有作业。
    //   而我们的批量是"每节产一份"，跑 9 节会产 9 份作业，其中 7 份是废的。
    //   → 产出数量必须由老师的表决定，不能由节次数决定。
    // ══════════════════════════════════════════════════════════════════
    microVideo: ['数字人微课', '微课', '微课视频'],
    caseCount: ['案例', '案例数'],
    triTeach: ['三师同堂'],
    recording: ['实训录制', '录制'],
  };

  let headerIdx = -1;
  let map = null;
  for (let i = 0; i < lines.length && headerIdx < 0; i += 1) {
    const cells = splitCells(lines[i]);
    if (cells.length < 5) continue;
    const m = {};
    cells.forEach((c, ci) => {
      if (!c) return;
      for (const key of Object.keys(ALIAS)) {
        if (m[key] !== undefined) continue;
        // 精确等于优先；「章节」和「章」要分清，所以不做包含匹配
        if (ALIAS[key].includes(c)) { m[key] = ci; return; }
      }
    });
    // 必须同时认出"课次"和"标题"才算表头——否则是普通段落，不是表
    if (m.session !== undefined && m.content !== undefined) { headerIdx = i; map = m; }
  }
  if (headerIdx < 0) return null;

  const rows = [];
  let lastChapterTitle = '';
  let lastChapter = '';
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const cells = splitCells(lines[i]);
    if (cells.length < 3) continue;
    const pick = (k) => (map[k] === undefined ? '' : String(cells[map[k]] ?? '').trim());
    const session = Number(pick('session'));
    if (!Number.isFinite(session) || session <= 0) continue;
    // 篇名/章号只在每篇第一行写，其余行空 → 向下继承（这是原表的排版习惯，不是编造）
    const ct = pick('chapterTitle'); if (ct) lastChapterTitle = ct;
    const ch = pick('chapter'); if (ch) lastChapter = ch;
    const hw = pick('homework');
    // "/" "—" "-" 在老师表里表示"没有"，不是数字 0 之外的含义
    const cnt = (k) => {
      const v = pick(k);
      if (v === '' || v === '/' || v === '—' || v === '-') return 0;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : (v ? 1 : 0);   // 非数字但非空（如"第一集"）计 1
    };
    rows.push({
      week: Number(pick('week')) || undefined,
      session,
      chapter: lastChapter,
      chapterTitle: lastChapterTitle,
      content: pick('content'),
      detail: pick('detail'),
      hours: Number(pick('hours')) || undefined,
      method: pick('method'),
      // 「/」在老师表里表示"没有作业"，不是数字 0 之外的意思——统一成 0
      homework: (hw === '' || hw === '/' || hw === '—' || hw === '-') ? 0 : (Number(hw) || 0),
      microVideo: cnt('microVideo'),
      caseCount: cnt('caseCount'),
      triTeach: cnt('triTeach'),
      recording: cnt('recording'),
    });
  }
  if (rows.length < 3) return null;

  // 章序号补全：老师的表里「一/二/三」那一列**表头是空的**（实测：周次|课次|章节| |标题|…），
  //   按名称匹配认不出来 → chapter 全空。这时按**篇名首次出现的顺序**推导章序号。
  //   这是从老师自己的数据里推的顺序，不是编造。
  if (!rows.some((r) => r.chapter)) {
    const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const order = [];
    rows.forEach((r) => { if (r.chapterTitle && !order.includes(r.chapterTitle)) order.push(r.chapterTitle); });
    rows.forEach((r) => {
      const i = order.indexOf(r.chapterTitle);
      if (i >= 0) r.chapter = CN[i] || String(i + 1);
    });
  }
  return { rows, headerMap: map };
}

/**
 * applyMaterialScheduleTable — 用老师表里的行**覆盖** AI 生成的行。
 * 只覆盖表里确实有值的字段；表里没有的（如老师没填授课方式）保留 AI 的，并在 report 里说明。
 */
function applyMaterialScheduleTable(schedule, refText) {
  const parsed = extractScheduleTableFromMaterials(refText);
  const report = { used: false, matched: 0, fields: {}, missingSessions: [] };
  if (!parsed) return { schedule, report };
  const rows = Array.isArray(schedule?.schedule) ? schedule.schedule : [];
  if (!rows.length) return { schedule, report };

  const bySession = new Map(parsed.rows.map((r) => [r.session, r]));
  const bump = (f) => { report.fields[f] = (report.fields[f] || 0) + 1; };

  const next = rows.map((r) => {
    const src = bySession.get(Number(r?.session));
    if (!src) { report.missingSessions.push(r?.session); return r; }
    report.matched += 1;
    const out = { ...r };
    if (src.week) { if (Number(out.week) !== src.week) bump('week'); out.week = src.week; }
    if (src.chapter) { if (out.chapter !== src.chapter) bump('chapter'); out.chapter = src.chapter; }
    if (src.chapterTitle) { if (out.chapterTitle !== src.chapterTitle) bump('chapterTitle'); out.chapterTitle = src.chapterTitle; }
    if (src.content) { if (out.content !== src.content) bump('content'); out.content = src.content; }
    if (src.hours) { if (Number(out.hours) !== src.hours) bump('hours'); out.hours = src.hours; }
    if (src.method) { if (out.method !== src.method) bump('method'); out.method = src.method; }
    if (src.homework !== undefined) { if (Number(out.homework) !== src.homework) bump('homework'); out.homework = src.homework; }
    // 产出决定列：直接带过去（老师表里写了几份就是几份）
    ['microVideo', 'caseCount', 'triTeach', 'recording'].forEach((k) => {
      if (src[k] !== undefined) { if (Number(out[k]) !== src[k]) bump(k); out[k] = src[k]; }
    });
    // 老师写的"具体教学内容说明"比标题信息量大得多，留给下游教学设计当依据
    if (src.detail) out.materialDetail = src.detail;
    return out;
  });
  report.used = true;
  return { schedule: { ...schedule, schedule: next }, report };
}

/** 从素材抽出篇章计划：[{ title:'使命篇', count:3 }, …]，按出现顺序去重。 */
function extractChapterPlanFromMaterials(refText) {
  const text = String(refText || '');
  const seen = new Set();
  const plan = [];
  const re = /([一-龥]{1,8}篇)\s*[（(]?\s*(\d{1,2})\s*次课/g;
  let m = re.exec(text);
  while (m) {
    const title = m[1];
    const count = Number(m[2]);
    if (title && count > 0 && !seen.has(title)) { seen.add(title); plan.push({ title, count }); }
    m = re.exec(text);
  }
  return plan;
}

/**
 * repairScheduleAnchoring — 用素材原文覆盖被 AI 改写的课次标题 / 篇名 / 篇章归属。
 * 只改能在素材里明确找到对应项的行；找不到的原样保留并在 report 里列出，绝不猜。
 */
function repairScheduleAnchoring(schedule, refText) {
  const rows = Array.isArray(schedule?.schedule) ? schedule.schedule : [];
  const titles = extractLessonTitlesFromMaterials(refText);
  const plan = extractChapterPlanFromMaterials(refText);
  const report = { lessonsFixed: 0, chaptersFixed: 0, unmatched: [], planUsed: plan, planWarnings: [] };
  if (!rows.length || (!titles.size && !plan.length)) return { schedule, report };

  // 篇章边界：按素材里的次课数累加，得到每一次课属于第几篇。
  //
  // 2026-08-06 实测踩到的坑：老师两份素材对同一篇的叫法不一致
  //   （36次课标题总览.html 写「见己篇」，课程建设报告.docx 写「使命篇」），
  //   抽取器两个都收 → 篇章次课合计 39 ≠ 实际 36。这次是碰巧多出来的那篇排在最后
  //   没影响映射，但只要它排在前面，整张表的篇章归属就会整体错位。
  //   所以这里**按实际课次数截断**，并把多出来的篇名当作"素材内部冲突"报给老师，
  //   由老师决定用哪个叫法——不替老师猜。
  const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const sessionCount = rows.reduce((mx, r) => Math.max(mx, Number(r?.session) || 0), 0) || rows.length;
  const chapterOf = new Map();
  if (plan.length) {
    const planSum = plan.reduce((a, p) => a + p.count, 0);
    let n = 1;
    const used = [];
    for (let idx = 0; idx < plan.length && n <= sessionCount; idx += 1) {
      const p = plan[idx];
      used.push(p);
      for (let k = 0; k < p.count && n <= sessionCount; k += 1, n += 1) {
        chapterOf.set(n, { chapter: CN[used.length - 1] || String(used.length), chapterTitle: p.title });
      }
    }
    if (planSum !== sessionCount) {
      const dropped = plan.slice(used.length).map((p) => `${p.title}(${p.count}次课)`);
      report.planWarnings.push(
        `素材里抽到的篇章次课合计 ${planSum}，与实际 ${sessionCount} 次课对不上` +
        (dropped.length ? `；已按顺序截断，未采用：${dropped.join('、')}` : '') +
        '。常见原因是两份素材对同一篇用了不同叫法，请核对篇名后手工统一。'
      );
      report.planUsed = used;
    }
  }

  const next = rows.map((r) => {
    const s = Number(r?.session);
    const out = { ...r };
    if (titles.has(s)) {
      const want = titles.get(s);
      if (String(out.content || '').trim() !== want) { out.content = want; report.lessonsFixed += 1; }
    } else if (Number.isFinite(s)) {
      report.unmatched.push(s);
    }
    if (chapterOf.has(s)) {
      const c = chapterOf.get(s);
      if (out.chapterTitle !== c.chapterTitle || String(out.chapter) !== c.chapter) {
        out.chapter = c.chapter;
        out.chapterTitle = c.chapterTitle;
        report.chaptersFixed += 1;
      }
    }
    return out;
  });
  return { schedule: { ...schedule, schedule: next }, report };
}

/**
 * sanitizeHeaderAgainstMaterials — 清掉表头里"素材没有却被填上"的内容。
 * 拦的是老师实测抓到的两条：
 *   ① 总学时写成「72（理论 36 + 实训 32 + 考核 4）」——报告全文搜不到这三个数（H14）
 *   ② 教材栏填了「2025年中等职业教育…专业教学标准」——那是**标准**不是教材
 */
function sanitizeHeaderAgainstMaterials(schedule, refText) {
  const warnings = [];
  const h = { ...(schedule?.header || {}) };
  const normText = String(refText || '').replace(/[^一-龥\d]/g, '');

  const tb = String(h.textbook || '').trim();
  if (tb && /(专业教学标准|课程标准|专业标准|教学标准)/.test(tb)) {
    h.referencedStandard = tb;
    h.textbook = '';
    warnings.push(`「教材」栏填的是标准文件（${tb}），已移到「参考标准」并留空教材——请老师补填真实教材，或保持空白。`);
  }

  const th = String(h.totalHours || '');
  const bd = th.match(/[（(][^）)]*(理论|实训|实践|考核)[^）)]*[）)]/);
  if (bd) {
    const key = bd[0].replace(/[^一-龥\d]/g, '');
    if (!normText.includes(key)) {
      h.totalHours = th.replace(bd[0], '').trim();
      warnings.push(`总学时里的分解「${bd[0]}」在素材里查无出处，已删除（H14 禁止编造教学参数）——理论/实践学时请老师手填。`);
    }
  }
  return { header: h, warnings };
}

/** 考核评价骨架：素材没有权重时也把表格搭出来，让老师手填。绝不预填任何数字（H14）。 */
function ensureEvaluationSkeleton(schedule) {
  const ev = { ...(schedule?.evaluation || {}) };
  if (!Array.isArray(ev.components)) ev.components = [];
  if (!ev.weights || typeof ev.weights !== 'object') ev.weights = {};
  // 只补齐结构，不塞考核项、不塞权重——填什么由老师决定
  return { ...schedule, evaluation: ev };
}

// ── Schedule 数据校验 + 兜底 ──────────────────────────────────────────────────

/**
 * verifyChapterTitleAnchoring — 篇名素材溯源校验（2026-08-05 立项 · Phase-10 风险② 的检测手段）
 *
 * 为什么用确定性校验而不是 AI 判官：
 *   篇名（chapterTitle）按 prompt 铁律**必须逐字取自老师素材**。既然是逐字，
 *   就能用子串匹配 100% 判定，无需 AI、无需 H15 校准、永不漂移——比判官更强。
 *
 * 它拦的正是 Phase-10 立项文档写的最危险风险：
 *   「AI 抽错 + 老师顺手确认 → 错误带着"来自素材"的血统进入全链，
 *     比 AI 随口猜的错误更难发现，因为下游判官会认为有素材依据＝可信」。
 *   有了本校验，"编造的篇名"在写进产物前就会被标出来。
 *
 * @returns {{checked:boolean, total:number, unverified:Array<{chapter:string,chapterTitle:string}>}}
 */
function verifyContentAnchoring(scheduleRows, referenceText) {
  const rows = Array.isArray(scheduleRows) ? scheduleRows : [];
  const ref = String(referenceText || '').trim();
  if (!ref) return { checked: false, total: 0, rewritten: [], aiDrafted: [], sourceHasLessonTitles: false };
  const norm = (t) => String(t || '').replace(/[^一-龥a-zA-Z0-9]/g, '').toLowerCase();
  const refNorm = norm(ref);
  // 2026-08-27 F37（老师实测死锁）：素材里**根本没有**「第N次课」课次结构时（如整理稿/
  //   参考资料类素材），AI 必须自拟标题——这与 2026-08-06 事故（素材里有标题被 AI 篡改）
  //   是两种性质。前者只提示、由老师确认拍板；后者仍硬拦。
  const sourceHasLessonTitles = /第\s*[0-9０-９一二三四五六七八九十]{1,3}\s*次\s*课/.test(ref);
  const mismatched = [];
  let total = 0;
  for (const r of rows) {
    const c = String(r?.content || '').trim();
    if (!c || /^\[/.test(c)) continue;          // 占位行不判
    total++;
    const cn = norm(c);
    if (cn.length < 3) continue;
    // 逐字沿用 → 整串必然出现在素材里。找不到＝AI 改写过（或素材本无结构时＝AI 起草）。
    if (!refNorm.includes(cn)) mismatched.push({ session: r.session, content: c });
  }
  return {
    checked: true, total, sourceHasLessonTitles,
    rewritten: sourceHasLessonTitles ? mismatched : [],   // 硬拦：素材有标题被改写
    aiDrafted: sourceHasLessonTitles ? [] : mismatched,   // 软提示：素材无课次结构，AI 起草
  };
}

function verifyChapterTitleAnchoring(scheduleRows, referenceText) {
  const rows = Array.isArray(scheduleRows) ? scheduleRows : [];
  const ref = String(referenceText || '').trim();
  if (!ref) return { checked: false, total: 0, unverified: [] };   // 无素材 → 篇名本就该为空，不判

  // 归一化：去掉一切标点/空白/全半角差异，只比字
  const norm = (t) => String(t || '')
    .replace(/[^一-龥a-zA-Z0-9]/g, '')
    .toLowerCase();
  const refNorm = norm(ref);
  // F37（2026-08-27）：与 verifyContentAnchoring 同理——素材里根本没有「XX篇」
  //   篇章结构时，AI 起草的篇名只提示不硬拦（老师确认即拍板）。
  const sourceHasChapterTitles = /[一-龥]{1,8}篇/.test(ref);

  const seen = new Set();
  const mismatched = [];
  let total = 0;
  for (const r of rows) {
    const title = String(r?.chapterTitle || '').trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    total++;
    const tn = norm(title);
    if (tn.length < 2) continue;
    // 命中判据：整串在素材里；或（长标题）前 6 字主干在素材里
    //   —— 老师素材常写"使命篇：立规矩·负责任·建档案"，AI 可能只取"使命篇"，两者都算命中。
    const hit = refNorm.includes(tn) || (tn.length >= 6 && refNorm.includes(tn.slice(0, 6)));
    if (!hit) mismatched.push({ chapter: String(r.chapter || ''), chapterTitle: title });
  }
  return {
    checked: true, total, sourceHasChapterTitles,
    unverified: sourceHasChapterTitles ? mismatched : [],
    aiDrafted: sourceHasChapterTitles ? [] : mismatched,
  };
}

function normalizeSchedule(parsed, ctx = {}) {
  const safe = parsed || {};
  const header = safe.header || {};
  const evaluation = safe.evaluation || {};

  // T7 修复（2026-05-17）：反编造铁律——禁止用任何硬编码学时兜底
  //   旧逻辑 `|| 72` 在老师没填时静默把所有课变 72 学时（编造）。
  //   现在：优先用 AI 输出 → 老师 ctx 输入 → 缺失则保持 0 让上层显式报错。
  const totalHours = Number(header.totalHours) || Number(ctx.totalHours) || 0;
  // 2026-08-06 H14：删除"按 50%/40% 自动拆分"。老师原话：
  //   「理论/实践学时划分，老师没有提供，可以保持空白，由老师手填」。
  //   自动拆出来的 36/32 看上去像有依据，实际是我们乘出来的——这正是最危险的一类编造：
  //   缺失被伪装成已确定。缺就是 0，由界面提示老师补。
  const theoryHours = Number(header.theoryHours) || 0;
  const practiceHours = Number(header.practiceHours) || 0;
  const examHours = Number(header.examHours) || Math.max(0, totalHours - theoryHours - practiceHours);
  // T8 修复（2026-05-17）：1 学时 = N 分钟由老师按学校标准配置，无兜底
  const minutesPerHour = Number(header.minutesPerHour) || Number(ctx.minutesPerHour) || 0;

  // 2026-08-06 H14：删除硬编码兜底。**任何课程缺 school 都会被填成"广州纺校"**，
  //   别的学校老师拿到的进度表会印着我们学校的名字。空是合法值，由老师在表头补填。
  const school = String(header.school || ctx.school || '').trim();

  // 2026-05-15 v4.1.4：每次课学时数（用户指定）
  //   - ctx.hoursPerSession：老师在 UI 选的
  //   - safe.header.hoursPerSession：已存进度表里带的（兼容老数据）
  //   - 若都没有，回算 totalHours / schedule.length（老数据修复）
  let hoursPerSession = Number(ctx.hoursPerSession) || Number(header.hoursPerSession) || 0;

  // schedule 数组校验
  // 2026-05-15 v4.1.2：调整过滤策略——
  //   旧：content 为空就丢弃整行，会让老师 JSON 编辑时 content 漏改一两个就被吃掉
  //   新：保留行结构，content 为空时填占位文字（让老师看到"哪一行漏了"）
  let schedule = Array.isArray(safe.schedule) ? safe.schedule : [];
  schedule = schedule
    .map((row, i) => {
      // T4 修复（2026-05-17）+ T6 修复（2026-05-17）：chapter 标准化 + idempotent
      //   ① AI 经常给 '一'/'一（续）'/'一（实训）'/'第一章'/'1' 等 5 种变体，
      //      下游按 chapter 聚合会把同章拆 N 份。这里拆成 chapter（主章号）+ chapterSub（副标签）。
      //   ② idempotent 保证：第二次 normalize 一份已标准化的数据时，
      //      不能把 chapterSub/chapterDisplay 清空（否则老数据走 saveSchedule 时副字段会丢）。
      //   规则：优先复用已有 chapterSub/chapterDisplay；只在缺失时从 rawChapter 解析。
      const rawChapter = String(row?.chapter || '').trim();
      const existingSub = String(row?.chapterSub || '').trim();
      const existingDisplay = String(row?.chapterDisplay || '').trim();
      // 老师反馈（2026-05-31 三轮 · B-LV-03）：AI 常把子标签用"·"接在章节号后（"三·渠道篇"），
      //   旧逻辑只剥【括号】子标签，导致"三·渠道篇""三·线下…"成两个不同主章号 → 章节速览出现两个"三"。
      //   修法：先剥括号子标签，再把"章节号 · 子标签"里的章节号单独抽出（仅当前缀是可识别章节号才拆，
      //   避免把"门店陈列·实训"这种具名章节误拆）。
      let _workChapter = rawChapter;
      let _parsedSub = '';
      const _parenMatch = _workChapter.match(/[（(]([^）)]+)[）)]\s*$/);
      if (_parenMatch) { _parsedSub = _parenMatch[1].trim(); _workChapter = _workChapter.replace(/[（(][^）)]+[）)]\s*$/, '').trim(); }
      // 老师反馈(2026-06-01)：分隔符补「、」——"五、结业篇"这类用顿号的，旧正则不拆，
      //   chapterMain 整个变成"五、结业篇"导致预览章节列文字穿出单元格。补 、 后拆成"五"+"结业篇"。
      const _sepMatch = _workChapter.match(/^([一二三四五六七八九十百零〇\d]{1,4}|导学|结业|总复习|期末|实训\d*|模块\d*|第[一二三四五六七八九十\d]+章?)\s*[·•・、\-—]\s*(.+)$/);
      if (_sepMatch) { if (!_parsedSub) _parsedSub = _sepMatch[2].trim(); _workChapter = _sepMatch[1].trim(); }
      const chapterMain = _workChapter.replace(/^第/, '').replace(/章$/, '').trim();
      const chapterSub = existingSub || _parsedSub;
      // ── F6 修复（2026-08-04 老师反馈：六个篇名被丢弃，改用课次标题顶替）──────────────
      //   chapterTitle = 章节名（篇名），**独立于历史的 chapterSub**（后者混用 续/实训 等标记，
      //   且承载着 5-31/6-01 两轮老师反馈的修复，不动它以免回归）。
      //   取值优先级（三种场景都正确）：
      //     ① 老师在章节格手输"一·问道篇"→ 解析值优先，保证手改能覆盖旧值；
      //     ② AI 按新 prompt 输出 chapterTitle → 直接采用；
      //     ③ 二次 normalize（幂等）→ chapter 已是干净"一"，解析值空，沿用上轮 chapterTitle。
      //   素材无篇名时 AI 按 H14 留空 → 这里也为空 → UI 回退首行内容并提示补填，绝不编造。
      const _MARKER = /^(续|实训\d*|复习|总复习|考核|期末)$/;      // 这些是行标记不是篇名
      const _parsedTitle = (_parsedSub && !_MARKER.test(_parsedSub)) ? _parsedSub : '';
      const chapterTitle = _parsedTitle || String(row?.chapterTitle || '').trim();
      const chapterDisplay = existingDisplay
        || (chapterSub && !rawChapter.includes('（') && !rawChapter.includes('(')
            ? `${chapterMain}（${chapterSub}）`
            : rawChapter);
      const durationMinutes = ctx.strictHours && row?.durationMinutes != null && row.durationMinutes !== ''
        ? Number(row.durationMinutes) : null;
      if (durationMinutes !== null && (!Number.isSafeInteger(durationMinutes) || durationMinutes <= 0)) {
        throw new Error(`第 ${i + 1} 行实际时长须为正整数分钟。`);
      }
      return {
        ...(durationMinutes !== null ? { durationMinutes } : {}),
        week: Number(row?.week) || i + 1,
        session: Number(row?.session) || i + 1,
        chapter: chapterMain,         // T4：聚合字段（'一'/'二'/...）
        chapterSub,                   // T4：副标签（'续'/'实训'/...）
        chapterTitle,                 // F6：章节名（篇名），素材没有则为 '' —— 空是合法值，勿兜底编造
        chapterDisplay,               // T4 + T6：UI 原样显示（'一（实训）'）
        content: String(row?.content || '').trim() || `[第 ${i + 1} 行内容缺失，请补充]`,
        ...Object.fromEntries(['goal','keyPoints','difficulties'].filter(k => typeof row?.[k] === 'string' && row[k].trim()).map(k => [k, row[k].trim()])),
        hours: Number(row?.hours) || hoursPerSession || 0,   // T7：禁止硬编码兜底 4，上层校验
        method: String(row?.method || '讲授').trim(),
        homework: Number(row?.homework) || 0,
        // 2026-05-17 v4.2.0 Step 1.6：保留 AI 输出的"为什么选这套"理由 + 其他候选组合，供 UI 💡 按钮显示
        _methodReasoning: row?._methodReasoning ? String(row._methodReasoning).trim().slice(0, 200) : '',
        methodAlternatives: Array.isArray(row?.methodAlternatives)
          ? row.methodAlternatives.filter(Boolean).map(String).slice(0, 4)
          : [],
      };
    })
    .sort((a, b) => a.week - b.week || a.session - b.session);

  // 老师反馈（2026-05-31 三轮 · B-LV-01/02）：空 chapter（显示"—"）/ 单字碎片（如"音"）回填——
  //   章节是连续的，缺失行继承上一行的主章号（首行无上文则用"一"）。这是数据修复，不是编造章节内容。
  let _chapterBackfilled = 0;
  let _lastChapterMain = '';
  for (const r of schedule) {
    const cm = String(r.chapter || '').trim();
    // 碎片判定：空 OR 单字且不是中文数字/阿拉伯数字（"音""导""学"这类截断）
    const isFragment = !cm || (cm.length === 1 && !/^[一二三四五六七八九十零〇\d]$/.test(cm));
    if (isFragment) {
      const inherit = _lastChapterMain || '一';
      r.chapter = inherit;
      if (!String(r.chapterDisplay || '').trim() || String(r.chapterDisplay).trim().length <= 1) {
        r.chapterDisplay = r.chapterSub ? `${inherit}（${r.chapterSub}）` : inherit;
      }
      _chapterBackfilled += 1;
    } else {
      _lastChapterMain = cm;
    }
  }
  if (_chapterBackfilled > 0) {
    console.warn(`[schedule.service] B-LV-01/02：回填 ${_chapterBackfilled} 行空/碎片章节（继承上一行主章号）`);
  }

  // 2026-05-15 v4.1.4：若没有 hoursPerSession，从老数据回算 + 写回 header（选项 B：自动回塑）
  if (!hoursPerSession && schedule.length > 0 && Number(totalHours) > 0) {
    const computed = Number(totalHours) / schedule.length;
    // 只在能精确除（无小数尾巴）时回算，避免错误污染
    if (Number.isFinite(computed) && computed > 0) {
      hoursPerSession = +computed.toFixed(2);
      console.log(`[schedule.service] 老数据回塑：hoursPerSession = ${hoursPerSession}（${totalHours} / ${schedule.length}）`);
    }
  }

  // 2026-05-15：学时守恒检查 + 自动校正
  const computedTotalHours = schedule.reduce((s, r) => s + (Number(r.hours) || 0), 0);
  const targetTotalHours = Number(totalHours) || 0;
  const hoursMismatch = targetTotalHours > 0 && Math.abs(computedTotalHours - targetTotalHours) > 0.01;
  if (hoursMismatch && schedule.length > 0 && ctx.strictHours) {
    // D1 修复（2026-07-13 v4.5.0 版本测试）：老师手输/手改路径（saveSchedule→normalizeFromUserEdit）
    //   学时冲突必须显式报错拒存——此前走下面的比例缩放，把老师填的 3 静默改成 2.5（违背 H14 精神）。
    //   比例缩放只保留给 AI 生成输出的清洗路径（ctx.strictHours 未置位）。
    const rowDesc = schedule.map((r, i) => `第${i + 1}行=${Number(r.hours) || 0}`).join('、');
    const err = new Error(
      `学时冲突：明细合计 ${computedTotalHours} 学时 ≠ 表头总学时 ${targetTotalHours}（${rowDesc}）。` +
      `请修改对应行或表头后再保存——系统不会自动改你填的学时。`
    );
    err.code = 'HOURS_CONFLICT';
    err.detail = {
      computedTotalHours,
      targetTotalHours,
      rowHours: schedule.map((r) => Number(r.hours) || 0),
    };
    throw err;
  }
  if (hoursMismatch && schedule.length > 0) {
    // 学时不守恒——按比例缩放（保住总学时一致），并打 warning（仅 AI 输出清洗路径）
    const ratio = targetTotalHours / computedTotalHours;
    schedule = schedule.map((r) => ({
      ...r,
      // T7：禁止硬编码兜底；缩放只对已有学时的行做；hours=0 的行不参与缩放
      hours: r.hours > 0 ? Math.round(Number(r.hours) * ratio * 2) / 2 : 0,
    }));
    // 缩放后小数误差可能仍存在，最后一行兜底
    const afterScale = schedule.reduce((s, r) => s + r.hours, 0);
    const delta = targetTotalHours - afterScale;
    if (Math.abs(delta) > 0.01 && schedule.length > 0) {
      schedule[schedule.length - 1].hours = Math.max(0.5, schedule[schedule.length - 1].hours + delta);
    }
    console.warn(`[schedule.service] 学时不守恒：AI 输出合计 ${computedTotalHours} ≠ 目标 ${targetTotalHours}，已按比例缩放`);
  }

  // 老师反馈（2026-06-01）：进度表抬头"总学时 72（理论 28 + 实训 44 + 考核 4）"三者之和 76 ≠ 72。
  //   根因：AI 给的 theory/practice/exam 各自独立、从不校验是否等于 totalHours，且常与真实行内容不符
  //   （本例真实"实训/项目"行仅 28h，AI 却写 44）。
  //   修法（H14 反编造）：当三者之和 ≠ 总学时时，丢弃 AI 拆分，从**真实 schedule 行**派生——
  //     考核/实训学时按行内容关键词统计，理论 = 总 − 实训 − 考核，保证恒等总学时且贴合表格真实内容。
  let reconTheory = theoryHours;
  let reconPractice = practiceHours;
  let reconExam = examHours;
  const _breakdownSum = reconTheory + reconPractice + reconExam;
  // D3 修复（2026-07-13 v4.5.0 版本测试）：AI 生成路径（非 strictHours）**一律**按真实行派生拆分——
  //   此前只在"和≠总学时"才派生，AI 编 理论4+实训4+考核2（恰好=10）就漏过，考核凭空多 2 学时。
  //   老师手输路径（strictHours，header 即老师输入）保留原兜底：和不等才派生。
  const _splitCorrections = [];
  const _mustDerive = totalHours > 0 && schedule.length > 0
    && (!ctx.strictHours || Math.abs(_breakdownSum - totalHours) > 0.01);
  if (_mustDerive) {
    const _h = (r) => Number(r.hours) || 0;
    const _txt = (r) => `${r?.content || ''} ${r?.method || ''} ${r?.chapterSub || ''} ${r?.chapter || ''}`;
    const _isExam = (r) => /考核|考试|期末|结业|测评|答辩|路演|互评|验收|检测|成果评价/.test(_txt(r));
    const _isPractice = (r) => !_isExam(r) && /实训|实操|实践|项目|实战|工作坊|制作|方案设计|物料|调研/.test(_txt(r));
    const _examRows = schedule.filter(_isExam).reduce((s, r) => s + _h(r), 0);
    const _practiceRows = schedule.filter(_isPractice).reduce((s, r) => s + _h(r), 0);
    reconExam = Math.min(_examRows, totalHours);
    reconPractice = Math.min(_practiceRows, totalHours - reconExam);
    reconTheory = Math.max(0, totalHours - reconPractice - reconExam);
    // D3：AI 给的拆分与真实行派生不一致 → 记进编造审计（此前守卫对这三个字段无感知，报"0 处"）
    [['theoryHours', theoryHours, reconTheory], ['practiceHours', practiceHours, reconPractice], ['examHours', examHours, reconExam]]
      .forEach(([f, aiVal, derived]) => {
        if (Math.abs(Number(aiVal) - derived) > 0.01) {
          _splitCorrections.push({ field: f, aiValue: String(aiVal), correctedTo: String(derived) });
        }
      });
    console.warn(`[schedule.service] 学时拆分 理论${theoryHours}/实训${practiceHours}/考核${examHours}（和=${_breakdownSum}）→ 按真实行派生为 理论${reconTheory}/实训${reconPractice}/考核${reconExam}（总学时 ${totalHours}）`);
  }

  // 2026-05-15 老师反馈 4.3 加固：反编造断言
  //   ↓ 问题：旧逻辑 `header.teacher || ctx.teacher` 在 AI 编造时（如返回"张静"）会优先 AI，
  //     掩盖老师真实输入。修法：**输入非空时强制覆盖 AI 输出**（assertion guard）。
  // 2026-05-15 P2-6 加固：把"AI 编了什么、被强制覆盖了什么"收集成 audit 数组返回，
  //   供前端绿色提示条显示"系统已修正 AI 编造的 X 字段"。
  const fabricationCorrections = [..._splitCorrections];   // D3：学时拆分覆盖并入编造审计
  const safeUserField = (fieldName, ctxVal, aiVal, fallback = '') => {
    const ctxClean = String(ctxVal || '').trim();
    const aiClean = String(aiVal || '').trim();
    if (ctxClean) {
      // 老师有输入：必须用输入。若 AI 输出非空且不同 → 记录被覆盖的编造值
      if (aiClean && aiClean !== ctxClean) {
        fabricationCorrections.push({
          field: fieldName,
          aiValue: aiClean,
          correctedTo: ctxClean,
        });
      }
      return ctxClean;
    }
    return aiClean || fallback;
  };
  const finalTeacher = safeUserField('teacher', ctx.teacher, header.teacher);
  const finalClassName = safeUserField('className', ctx.className, header.className);
  const finalSemester = safeUserField('semester', ctx.semester, header.semester);
  const finalTextbook = safeUserField('textbook', ctx.textbook, header.textbook);
  // 2026-05-15 v4.1.4：courseName 也走反编造断言（之前 AI 会偷偷改老师填的课程名）
  const finalCourseName = safeUserField('courseName', ctx.courseName, header.courseName) || '课程';
  // department 也加（虽然非必填，但老师填了就不应被 AI 改）
  const finalDepartment = safeUserField('department', ctx.department, header.department);
  // 审计日志（保留）+ 返回给上层（新增）
  fabricationCorrections.forEach((c) => {
    console.warn(`[schedule.service] AI 编造 ${c.field}="${c.aiValue}"，已强制覆盖回输入"${c.correctedTo}"`);
  });
  return {
    header: {
      courseName: finalCourseName,                    // 2026-05-15 v4.1.4：走反编造断言
      teacher: finalTeacher,
      school,
      department: finalDepartment,                    // 2026-05-15 v4.1.4：走反编造断言
      semester: finalSemester,
      className: finalClassName,
      textbook: finalTextbook,
      totalHours,
      theoryHours: reconTheory,                       // 2026-06-01：派生后保证 理论+实训+考核 === 总学时
      practiceHours: reconPractice,
      examHours: reconExam,
      hoursPerSession,                                // 2026-05-15 v4.1.4：每次课学时数
      minutesPerHour,                                 // T8 修复（2026-05-17）：1 学时 = N 分钟（老师按学校标准配）
    },
    // 2026-05-15 P2-6 + T2 修复（2026-05-17）：审计永不返 null（防止静默跳过被误读为"无编造"）
    _fabricationAudit: {
      status: fabricationCorrections.length > 0 ? 'corrected' : 'no_corrections_needed',
      corrections: fabricationCorrections,
      count: fabricationCorrections.length,
      checkedFields: ['courseName', 'teacher', 'school', 'department', 'semester', 'className', 'textbook', 'theoryHours', 'practiceHours', 'examHours'],   // D3：拆分三字段纳入守卫
      auditedAt: new Date().toISOString(),
    },
    objective: String(safe.objective || '').trim(),
    keyPoints: Array.isArray(safe.keyPoints) ? safe.keyPoints.filter(Boolean).map(String).slice(0, 6) : [],
    difficulties: Array.isArray(safe.difficulties) ? safe.difficulties.filter(Boolean).map(String).slice(0, 6) : [],
    methods: Array.isArray(safe.methods) ? safe.methods.filter(Boolean).map(String).slice(0, 8) : ['讲授法'],
    experimentTopics: Array.isArray(safe.experimentTopics) ? safe.experimentTopics.filter(Boolean).map(String).slice(0, 6) : [],
    evaluation: {
      approach: String(evaluation.approach || '').trim(),
      components: Array.isArray(evaluation.components) ? evaluation.components.filter(Boolean).map(String) : ['考勤', '作业', '课堂表现'],
      weights: typeof evaluation.weights === 'object' && evaluation.weights ? evaluation.weights : {},
    },
    schedule,
    additionalNotes: String(safe.additionalNotes || '').trim(),
    // T3 修复（2026-05-17）：expectedRowCount 旧实现误把"总学时"当"应有行数"，
    //   会让下游"rowCount===expectedRowCount"断言永远 false。
    //   正确：expectedRowCount = sessionCount = totalHours / hoursPerSession（即"次课数"），
    //   并把"总学时"另存到 expectedTotalHours，命名清楚不再撞。
    _stats: (() => {
      const expectedRow = hoursPerSession > 0 ? Math.floor(totalHours / hoursPerSession) : null;
      const actualTotal = schedule.reduce((s, r) => s + (Number(r.hours) || 0), 0);
      return {
        scheduleRowCount: schedule.length,
        expectedRowCount: expectedRow,
        rowCountMatch: expectedRow == null ? null : (schedule.length === expectedRow),
        expectedTotalHours: totalHours,
        actualTotalHours: actualTotal,
        totalHoursMatch: Math.abs(actualTotal - totalHours) < 0.01,
        hoursPerSession,
        chapterUniqueCount: new Set(schedule.map(r => r.chapter).filter(Boolean)).size,  // T4 配套：标准化后的章数
        generatedAt: new Date().toISOString(),
      };
    })(),
  };
}

// ── 主入口：生成 ──────────────────────────────────────────────────────────────

/**
 * 生成教学进度表
 *
 * @param {Object} params
 * @param {Object} params.aiClient        - AI 客户端（必须有 chatJson 方法）
 * @param {string} params.courseName      - 课程名
 * @param {Object} [params.courseContext] - 课程上下文（可选）
 *   @param {string} courseContext.teacher       - 教师姓名
 *   @param {string} courseContext.school        - 学校简称（缺失留空，H14 禁止默认值）
 *   @param {number} courseContext.totalHours    - 总学时
 *   @param {string} courseContext.textbook      - 教材
 *   @param {string} courseContext.className     - 班级
 *   @param {string} courseContext.semester      - 学期
 *   @param {string} courseContext.courseGoal    - 课程目标描述
 *   @param {string} courseContext.softwareTools - 软件工具
 *   @param {string} courseContext.jobTargets    - 岗位
 *   @param {string} courseContext.industryScenarios - 行业场景
 * @returns {Promise<{ success: boolean, data?: { schedule: Object, raw: string }, error?: string }>}
 */
async function generate({ aiClient, courseName, courseContext = {} }) {
  if (!aiClient || typeof aiClient.chatJson !== 'function') {
    return { success: false, error: '未提供有效的 AI 客户端（缺少 chatJson 方法）' };
  }
  if (!courseName) {
    return { success: false, error: '课程名（courseName）不能为空' };
  }

  const systemPrompt = loadPrompt('schedule');

  // 2026-05-15 v4.1.4：必须有 hoursPerSession（无默认值，强制老师提供）
  const hoursPerSession = Number(courseContext.hoursPerSession) || 0;
  if (!hoursPerSession || hoursPerSession <= 0) {
    return {
      success: false,
      error: '缺少"每次课学时数"。请到「⓪ 备课空间 → 课程基本信息」填写（如 2 或 4 学时/次），选学校预设可一次带出。',
    };
  }
  const totalH = Number(courseContext.totalHours) || 0;
  if (!totalH || totalH <= 0) {
    return { success: false, error: '缺少总学时——AI 应从老师上传的课程标准 rawText 里识别，未识别到时由老师 UI 补填' };
  }
  // T8 修复（2026-05-17）：minutesPerHour 必填（无兜底）
  const minutesPerHour = Number(courseContext.minutesPerHour) || 0;
  if (!minutesPerHour || minutesPerHour <= 0) {
    return { success: false, error: '缺少"1 学时分钟数"。请到「⓪ 备课空间 → 课程基本信息」填写学校标准（如 40 / 45 / 50），选学校预设可一次带出。' };
  }
  const sessionCount = Math.floor(totalH / hoursPerSession);
  if (sessionCount < 1) {
    return { success: false, error: `总学时(${totalH}) 必须大于每次课学时(${hoursPerSession})` };
  }

  // T7+T8：删除"学校：广州纺校"硬编码兜底；school 为空时 AI 应基于 rawText 识别
  const contextLines = [
    `课程名称：${courseName}`,
    courseContext.teacher ? `教师姓名：${courseContext.teacher}` : '',
    courseContext.school ? `学校：${courseContext.school}` : '',
    courseContext.department ? `教学部：${courseContext.department}` : '',
    courseContext.semester ? `学期：${courseContext.semester}` : '',
    courseContext.className ? `班级：${courseContext.className}` : '',
    courseContext.textbook ? `教材：${courseContext.textbook}` : '',
    `总学时：${totalH}`,
    courseContext.theoryHours ? `理论学时：${courseContext.theoryHours}` : '',
    courseContext.practiceHours ? `实践学时：${courseContext.practiceHours}` : '',
    `每次课学时：${hoursPerSession}（铁律：每行 hours 必须 === ${hoursPerSession}）`,
    `每学时分钟数：${minutesPerHour}（铁律：所有 duration 字段按此换算，不要假设 45 或 90）`,  // T8
    `应生成行数：${sessionCount}（= ${totalH} / ${hoursPerSession}）`,
    courseContext.courseGoal ? `课程目标：${courseContext.courseGoal}` : '',
    courseContext.softwareTools ? `软件工具：${courseContext.softwareTools}` : '',
    courseContext.jobTargets ? `面向岗位：${courseContext.jobTargets}` : '',
    courseContext.industryScenarios ? `行业场景：${courseContext.industryScenarios}` : '',
  ].filter(Boolean);

  // ── F6 根因修复（2026-08-04）：此前 userPrompt **完全没有素材入口** ──────────────
  //   实测发现：contextLines 只有 17 个元数据短字段（课程名/教师/学时/岗位…），
  //   AI 从来没见过老师的课程标准原文，章节结构只能靠"猜"——
  //   老师给的六个篇名（使命篇/问道篇/…）因此必然丢失（F6 事故的真根因）。
  //   现打通素材通道：courseContext.referenceText = 老师上传的课标/人培方案/专业教学进程表正文。
  //   H14：没有素材就不注入本段，AI 按规则把 chapterTitle 留空（由老师补填），**绝不编造**。
  const _refText = String(courseContext.referenceText || '').trim();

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
  } catch (e) { console.warn('[schedule.service] 单位声明渲染失败：' + e.message); }
  // 2026-08-05 量纲实测立项：老师真实素材（327KB PDF + 673KB docx）抽取后约 2-5 万字，
  //   原 20000 字上限会把靠后的章节表截掉 → 篇名又丢一次（F6 复发）。提到 4 万字，
  //   并在真发生截断时**显式告警**（此前静默截断，出了问题查不到）。
  const MATERIAL_CHAR_LIMIT = 40000;
  if (_refText.length > MATERIAL_CHAR_LIMIT) {
    console.warn(
      `[schedule] ⚠ 素材原文 ${_refText.length} 字，超过 ${MATERIAL_CHAR_LIMIT} 字上限已截断 —— ` +
      `若章节表位于文档靠后位置，篇名可能提取不全。建议老师只上传含章节结构的核心章节，或在界面补填篇名。`
    );
  }
  const _materialBlock = _refText
    ? ['## 老师提供的课程素材原文（**权威来源，优先于任何推测**）',
       '⚠ 章节名（篇名）/学时分配/实训项目**必须逐字从下面原文提取**，禁止改写或用课次标题顶替。',
       '',
       '**多份素材冲突时的裁决顺序（2026-08-05 审计新增）**——每份素材以【类型·文件名】开头，按此优先级取值：',
       '1. **课程标准** —— 章节结构 / 篇名 / 章节学时的**第一权威**，与其他文件冲突时以它为准；',
       '2. **国家专业教学标准** —— 课程定位、总学时、能力要求的依据；',
       '3. **人才培养方案** —— 本课在专业中的位置、先修/后续课程；',
       '4. **专业教学进程表** —— 开课学期、周学时安排；',
       '5. 教材目录 / 其他 —— 仅作补充参考。',
       '⚠ 若高优先级素材里已有该信息，**不要**用低优先级素材覆盖它；',
       '   若两者数值矛盾（如总学时不一致），**以高优先级为准**，并在 `_conflictNote` 字段说明冲突详情供老师核对。',
       '```',
       _refText.slice(0, MATERIAL_CHAR_LIMIT),
       '```',
       '']
    : ['## 素材说明',
       '⚠ 老师**未提供**课程标准等素材原文 → 章节名（chapterTitle）一律留空字符串，',
       '   由老师在界面补填。**严禁**用课次标题/教学内容/自造短语顶替（H14 反编造铁律）。',
       ''];

  const userPrompt = [
    _unitBlock,
    '## 课程基础信息',
    contextLines.join('\n'),
    '',
    ..._materialBlock,
    '## 任务',
    '基于以上信息，生成符合广东省中职规范的教学进度表 JSON。',
    '【关键铁律】',
    `  schedule[] 必须有 **${sessionCount} 行**`,
    `  每行 hours **必须严格等于 ${hoursPerSession}**（无差错，禁止 AI 自行调整）`,
    `  合计学时必须 === ${totalH}`,
    '  header.hoursPerSession 字段必须填 ' + hoursPerSession,
    '',
    '## 严格输出要求',
    '只返回 JSON 对象，以 { 开头，以 } 结尾，可被 JSON.parse() 解析。',
  ].join('\n');

  let rawText;
  try {
    rawText = await aiClient.chatJson({
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      // 2026-08-05 量纲实测立项：原固定 6000 对 36 行够用，但 144 学时/2 学时一次 = 72 行时
      //   输出会被截断成半截 JSON（解析失败 → 整个进度表生成失败）。改为按实际行数动态计算：
      //   每行约 180 token（含 _methodReasoning 与 methodAlternatives）+ 表头/考核权重固定开销。
      maxTokens: Math.min(16000, Math.max(6000, 1500 + sessionCount * 180)),
    });
  } catch (e) {
    return { success: false, error: `AI 调用失败：${e.message}` };
  }

  let parsed;
  try {
    parsed = parseScheduleJson(rawText);
  } catch (e) {
    return { success: false, error: e.message, raw: String(rawText || '').slice(0, 500) };
  }

  const schedule = normalizeSchedule(parsed, {
    courseName,
    teacher: courseContext.teacher,
    school: courseContext.school,
    totalHours: courseContext.totalHours,
    textbook: courseContext.textbook,
    className: courseContext.className,
    semester: courseContext.semester,
    department: courseContext.department,
    // 2026-05-15 v4.1.4：每次课学时（生成阶段必填，传给 normalize 做严格校验）
    hoursPerSession,
    minutesPerHour,    // T8：1 学时 = N 分钟（老师按学校标准配，service 严格校验）
  });

  // ── 2026-08-06 第二轮修复：素材里有「课程结构明细表」就直接用它覆盖 ───────────
  //   老师原话：「授课章节、教学内容、授课方式、作业次数，根据老师提供的素材比较，都是错误的」。
  //   这四列在老师的 xlsx 里逐行写死。让 AI 生成老师已经写好的东西，错是必然、对是偶然。
  //   所以这里在返回前先做一次确定性覆盖——AI 只保留素材里真没有的叙述性内容。
  let _tableApplied = { used: false, matched: 0, fields: {}, missingSessions: [] };
  let _work = schedule;
  try {
    const r = applyMaterialScheduleTable(schedule, _refText);
    _work = r.schedule;
    _tableApplied = r.report;
    if (_tableApplied.used) {
      console.log(
        `[schedule] ✅ 已按老师《课程结构明细表》覆盖 ${_tableApplied.matched} 行；` +
        `修正字段：${Object.entries(_tableApplied.fields).map((e) => e[0] + '×' + e[1]).join('、') || '无差异'}`
      );
    }
  } catch (e) {
    console.warn('[schedule] 结构表解析失败，保留 AI 结果：' + e.message);
  }
  // 表里没有的课次（或压根没有表）再用「第N次课 标题」明文兜一层
  const _rep = repairScheduleAnchoring(_work, _refText);
  _work = _rep.schedule;

  // ── 溯源校验（Phase-10 风险②检测）──────────────────────────────────────
  //   2026-08-06 调整执行顺序：校验必须跑在**确定性覆盖之后**。
  //   否则量的是 AI 的原始输出、给老师看的是修好的表，两者对不上——
  //   红条会为已经修好的问题报警，老师白改一遍。校验永远量最终产物。
  const _anchorCheck = verifyChapterTitleAnchoring(_work?.schedule, _refText);
  const _contentCheck = verifyContentAnchoring(_work?.schedule, _refText);
  if (_contentCheck.checked && _contentCheck.rewritten.length) {
    console.warn(
      `[schedule] ⚠ 课次标题被改写 ${_contentCheck.rewritten.length}/${_contentCheck.total} 条（已过确定性覆盖仍未对上）：` +
      _contentCheck.rewritten.slice(0, 6).map((x) => `第${x.session}次「${x.content}」`).join('、')
    );
  }
  if (_anchorCheck.checked && _anchorCheck.unverified.length) {
    console.warn(
      `[schedule] ⚠ 篇名溯源失败 ${_anchorCheck.unverified.length}/${_anchorCheck.total} 条：` +
      _anchorCheck.unverified.map((u) => `「${u.chapterTitle}」(第${u.chapter}章)`).join('、')
    );
  }

  // 2026-08-06：表头反编造清洗（教材≠标准 / 学时分解无出处即删）
  const _hdr = sanitizeHeaderAgainstMaterials(_work, _refText);
  let _out = ensureEvaluationSkeleton({ ..._work, header: _hdr.header });

  // 2026-08-06 硬门槛：改写不再只 console.warn 放行。
  //   老师实测：36 个课次标题被 AI 全部改写，警告只进了终端日志，老师完全看不到，
  //   带着"来自素材"的血统一路进了下游。现在把结论回给前端，由 UI 拦住确认按钮。
  const _repairable = extractLessonTitlesFromMaterials(_refText).size > 0
    || extractChapterPlanFromMaterials(_refText).length > 0;
  const _blocking = (_contentCheck.checked && _contentCheck.rewritten.length > 0)
    || (_anchorCheck.checked && _anchorCheck.unverified.length > 0);

  return {
    success: true,
    data: {
      schedule: _out,
      raw: rawText,
      anchorCheck: _anchorCheck,
      contentCheck: _contentCheck,
      headerWarnings: _hdr.warnings,
      // UI 用这两个字段决定：是否弹红条 + 是否禁用「保存并确认」+ 是否显示「按原标题重排」
      anchorBlocking: _blocking,
      anchorRepairable: _repairable,
      // 2026-08-06：确定性覆盖战报——老师能看到哪几列是按你的表改的
      materialTableApplied: _tableApplied,
      // 2026-08-06：没有任何素材依据时必须显式告知。此前静默生成，
      //   老师以为 AI 读了他上传的文件，实际全是推测——这正是本次事故里最伤的一环。
      noMaterials: !_refText,
    },
  };
}

// ── 自检（轻量，无网络）────────────────────────────────────────────────────────

function selfCheck() {
  const checks = [];

  checks.push({
    name: 'prompts/schedule.md 可加载',
    pass: (() => {
      try {
        const p = loadPrompt('schedule');
        return typeof p === 'string' && p.length > 200;
      } catch {
        return false;
      }
    })(),
  });

  checks.push({
    name: 'parseScheduleJson 处理 markdown 包裹',
    pass: (() => {
      try {
        const r = parseScheduleJson('```json\n{"foo":"bar"}\n```');
        return r.foo === 'bar';
      } catch {
        return false;
      }
    })(),
  });

  checks.push({
    name: 'parseScheduleJson 处理纯 JSON',
    pass: (() => {
      try {
        const r = parseScheduleJson('{"foo":"bar"}');
        return r.foo === 'bar';
      } catch {
        return false;
      }
    })(),
  });

  checks.push({
    name: 'parseScheduleJson 空输入抛错',
    pass: (() => {
      try {
        parseScheduleJson('');
        return false;
      } catch {
        return true;
      }
    })(),
  });

  checks.push({
    // 2026-08-06 H14：本条自检原来断言"学校默认广州纺校"——它守的正是被 H14 禁止的行为，
    //   删掉兜底后这条自检自己就成了违规的守护者。反转为"缺失时必须留空"。
    name: 'normalizeSchedule 学校缺失时留空（H14 禁止填示例校名）',
    pass: (() => {
      const r = normalizeSchedule({});
      return r.header.school === '';
    })(),
  });

  checks.push({
    name: 'normalizeSchedule schedule 按 week 排序',
    pass: (() => {
      const r = normalizeSchedule({
        schedule: [
          { week: 3, content: 'C' },
          { week: 1, content: 'A' },
          { week: 2, content: 'B' },
        ],
      });
      return r.schedule.length === 3 && r.schedule[0].week === 1 && r.schedule[2].week === 3;
    })(),
  });

  checks.push({
    name: 'normalizeSchedule 缺 content 字段保留占位（2026-05-15 v4.1.2 策略变更）',
    pass: (() => {
      const r = normalizeSchedule({ schedule: [{ week: 1, content: '' }] });
      // 旧策略：过滤掉 → length=0
      // 新策略：保留行 + 填占位文字 → length=1 + content 含"缺失"
      return r.schedule.length === 1
        && typeof r.schedule[0].content === 'string'
        && r.schedule[0].content.includes('缺失');
    })(),
  });

  checks.push({
    // 2026-08-06：本条原断言 totalHours 兜底 72，而 T7 早已删掉该兜底（H14）——
    //   自检自己过期了却一直没人跑，所以没被发现。反转为"缺失必须为 0"。
    name: 'normalizeSchedule totalHours 缺失时为 0（H14 禁止兜底 72）',
    pass: (() => {
      const r = normalizeSchedule({}, {});
      return r.header.totalHours === 0 && r.header.theoryHours === 0 && r.header.practiceHours === 0;
    })(),
  });

  checks.push({
    name: 'normalizeSchedule courseName 走 ctx 优先',
    pass: (() => {
      const r = normalizeSchedule({ header: {} }, { courseName: '测试课' });
      return r.header.courseName === '测试课';
    })(),
  });

  const passed = checks.filter((c) => c.pass).length;
  return { total: checks.length, passed, checks };
}

module.exports = {
  verifyContentAnchoring,
  verifyChapterTitleAnchoring,
  // 2026-08-06 硬门槛配套：确定性抽取 + 修复 + 反编造清洗
  extractLessonTitlesFromMaterials,
  extractScheduleTableFromMaterials,
  applyMaterialScheduleTable,
  extractChapterPlanFromMaterials,
  repairScheduleAnchoring,
  sanitizeHeaderAgainstMaterials,
  ensureEvaluationSkeleton,
  generate,
  selfCheck,
  // 2026-05-15 加固 4.1：暴露宽容解析 + 用户编辑 normalize，供 saveSchedule handler 调用
  tolerantParseSchedule,
  normalizeFromUserEdit,
  // 暴露内部工具供 verify 测试
  _internal: { parseScheduleJson, normalizeSchedule, loadPrompt },
};
