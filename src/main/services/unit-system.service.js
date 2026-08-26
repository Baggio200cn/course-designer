/**
 * unit-system.service.js — 教学单位换算规则（2026-08-07 新增）
 *
 * ── 立项依据（刘老师原话，本项目最有价值的外部建议之一）────────────────────
 *   「建议在源头设定单位换算规则，不然 AI 后面自己都乱了。
 *     1、教学时间的单位设定：一个学年有两个学期，一个学期有18周，
 *        一周有两次课，一次课有两个学时
 *     2、教学内容的单位设定：册（卷）> 篇（部）> 章 > 节 > 段」
 *
 * ── 这条建议为什么重要：我们已经因为单位混乱踩过四个坑 ──────────────────
 *   · 教学设计里写「= 2 节」，实际是 2 学时           —— 学时/节 混用
 *   · 进度表"行数 ≠ 学时数"，加了「学时」列才修好      —— 次课/学时 混用
 *   · 理论/实践学时被按 50%/40% 自动拆分（已删）       —— 单位没定义只能猜
 *   · 讲稿字数三套规则并存、都不看真实课堂时长         —— 时长口径不统一
 *   源头不定义单位，下游每个阶段都会各自猜一遍，且猜得不一样。
 *
 * ── 关键设计：时间单位属学校，内容单位属课程 ────────────────────────────
 *   时间（18周/每周2次课/每次2学时/每学时40分钟）是**学校的教学管理制度**，
 *     同一所学校所有课程一致 → 存学校预设，新建课程时选一次。
 *   内容层级（篇>次课 还是 章>节）是**这门课自己的编排方式**，
 *     同一所学校里《服装产品传播》用"篇+次课"、《机器视觉技术》用"章+节" → 存课程。
 *   把两者混在一起是错的，会导致换一门课就要重设学校制度。
 *
 * ── H14 边界（重要）────────────────────────────────────────────────────
 *   预设是**数据**，不是代码里的默认值。纪律：
 *     · 老师**没有选择预设时，一个字段都不填**（不是"先填上广纺织的值再让老师改"）；
 *     · 选了预设 = 老师的显式选择，此时带出的值是老师认可的，不算编造；
 *     · 预设可增删改，广纺织只是其中一条记录，不是特殊常量。
 */

/** 内容层级的可选词表。老师从这里挑，也可以自定义。 */
const CONTENT_LEVELS = [
  { key: 'volume', label: '册', alias: ['卷'] },
  { key: 'part', label: '篇', alias: ['部'] },
  { key: 'chapter', label: '章', alias: [] },
  { key: 'section', label: '节', alias: [] },
  { key: 'lesson', label: '次课', alias: ['课次'] },
  { key: 'paragraph', label: '段', alias: [] },
];

/** 常见编排方式（老师选其一，或自定义层级组合） */
const CONTENT_PRESETS = [
  { key: 'part-lesson', label: '篇 → 次课', levels: ['part', 'lesson'], hint: '如《服装产品传播》：六大篇章 + 36 次课' },
  { key: 'chapter-section', label: '章 → 节', levels: ['chapter', 'section'], hint: '多数教材型课程' },
  { key: 'volume-chapter-section', label: '册 → 章 → 节', levels: ['volume', 'chapter', 'section'], hint: '多册教材' },
  { key: 'chapter-lesson', label: '章 → 次课', levels: ['chapter', 'lesson'], hint: '按章排课' },
];

const NUM_FIELDS = ['termsPerYear', 'weeksPerTerm', 'sessionsPerWeek', 'hoursPerSession', 'minutesPerHour'];

/**
 * normalizeTimeUnits — 规整时间换算字段。
 * **缺失一律为 0**（不是填默认值）——0 表示"老师还没给"，上层据此提示补填。
 */
function normalizeTimeUnits(raw = {}) {
  const out = {};
  NUM_FIELDS.forEach((k) => {
    const n = Number(raw[k]);
    out[k] = Number.isFinite(n) && n > 0 ? n : 0;
  });
  return out;
}

/** 由时间单位推导常用换算值。任何一环缺失 → 该项为 0 并进 missing。 */
function deriveTime(units = {}) {
  const u = normalizeTimeUnits(units);
  const missing = NUM_FIELDS.filter((k) => !u[k]);
  const sessionsPerTerm = u.weeksPerTerm && u.sessionsPerWeek ? u.weeksPerTerm * u.sessionsPerWeek : 0;
  const hoursPerTerm = sessionsPerTerm && u.hoursPerSession ? sessionsPerTerm * u.hoursPerSession : 0;
  const minutesPerSession = u.hoursPerSession && u.minutesPerHour ? u.hoursPerSession * u.minutesPerHour : 0;
  return {
    ...u,
    sessionsPerTerm,       // 一学期共几次课
    hoursPerTerm,          // 一学期共几学时
    minutesPerSession,     // 一次课多少分钟
    missing,
    complete: missing.length === 0,
  };
}

/**
 * lessonCountFromHours — 由总学时推出次课数。
 * 这是进度表"生成几次课"的唯一算法，别处不许再各算一遍。
 */
function lessonCountFromHours(totalHours, units = {}) {
  const u = normalizeTimeUnits(units);
  const total = Number(totalHours) || 0;
  if (!total || !u.hoursPerSession) return { count: 0, reason: '缺总学时或每次课学时' };
  return { count: Math.floor(total / u.hoursPerSession), reason: '' };
}

/**
 * 一致性校验：总学时 与 周数×每周次课×每次学时 对得上吗？
 * F44（2026-08-27 老师）：36 周是**学期日历长度**，不是这门课的时长——8 学时微课
 * 只占学期里约 2 周是常态，此前一律报"对不上"是把两个概念混了。现在分三种：
 *   总学时 > 学期容量  → warn（真排不下，必有一项填错）
 *   总学时 < 学期容量  → notes 中性说明（短课程，算出实际约占几周）
 *   相等              → 自洽
 */
function checkConsistency({ totalHours, units = {} } = {}) {
  const d = deriveTime(units);
  const issues = [];
  const notes = [];
  if (!d.complete) {
    issues.push({ level: 'warn', text: `换算规则不完整，缺：${d.missing.join(' / ')}。缺了下游只能靠猜。` });
  }
  const total = Number(totalHours) || 0;
  if (total && d.hoursPerTerm && total > d.hoursPerTerm) {
    issues.push({
      level: 'warn',
      text: `总学时 ${total} 超出学期容量：${d.weeksPerTerm} 周 × ${d.sessionsPerWeek} 次课/周 × `
        + `${d.hoursPerSession} 学时/次 = ${d.hoursPerTerm} 学时，排不下。请核对是哪一项填错了。`,
    });
  } else if (total && d.hoursPerTerm && total < d.hoursPerTerm) {
    const lessons = d.hoursPerSession ? Math.floor(total / d.hoursPerSession) : 0;
    const weeksUsed = lessons && d.sessionsPerWeek ? Math.ceil(lessons / d.sessionsPerWeek) : 0;
    notes.push({
      level: 'info',
      text: `本课程 ${total} 学时（${lessons} 次课），按每周 ${d.sessionsPerWeek} 次课约占 ${weeksUsed} 周`
        + `——安排在 ${d.weeksPerTerm} 周学期内的短课程，属正常，进度表按 ${weeksUsed} 周连续排课。`,
    });
  }
  return { ok: issues.length === 0, issues, notes, derived: d };
}

/** 渲染成给 AI 看的声明块。放在 prompt 靠前位置，作为全局口径。 */
function renderUnitBlock({ units = {}, content = null, totalHours = 0 } = {}) {
  const d = deriveTime(units);
  const NL = String.fromCharCode(10);
  const lines = ['## 单位换算规则（本课程的唯一口径，下文所有数字都按这个理解）'];
  if (d.complete) {
    lines.push(
      `- 1 学年 = ${d.termsPerYear} 学期；1 学期 = ${d.weeksPerTerm} 周；`
      + `1 周 = ${d.sessionsPerWeek} 次课；1 次课 = ${d.hoursPerSession} 学时；`
      + `1 学时 = ${d.minutesPerHour} 分钟`,
      `- 由此：1 学期共 ${d.sessionsPerTerm} 次课 / ${d.hoursPerTerm} 学时；1 次课 ${d.minutesPerSession} 分钟`,
    );
  } else {
    lines.push(`- ⚠ 换算规则不完整（缺 ${d.missing.join('/')}）。**遇到需要换算的地方一律留空并说明缺什么，禁止自行假设。**`);
  }
  if (totalHours) {
    const lc = lessonCountFromHours(totalHours, units);
    if (lc.count) lines.push(`- 本课程总学时 ${totalHours} → 共 ${lc.count} 次课`);
    // F44：短课程口径明示——AI 不得把课铺满整个学期
    if (lc.count && d.hoursPerTerm && Number(totalHours) < d.hoursPerTerm && d.sessionsPerWeek) {
      const weeksUsed = Math.ceil(lc.count / d.sessionsPerWeek);
      lines.push(
        `- **注意**：本课程是安排在 ${d.weeksPerTerm} 周学期内的短课程，实际只占约 ${weeksUsed} 周`
        + `——排进度表时周次从第 1 周起连续排到第 ${weeksUsed} 周即可，禁止按整学期 ${d.weeksPerTerm} 周铺满。`,
      );
    }
  }
  const levels = Array.isArray(content?.levels) ? content.levels : [];
  if (levels.length) {
    const label = (k) => (CONTENT_LEVELS.find((x) => x.key === k) || {}).label || k;
    lines.push(`- 内容层级：${levels.map(label).join(' > ')}（本课程只用这几层，不要引入其他层级词）`);
  }
  // 用词表 = 时间单位 + 本课程的内容层级，去重（内容层级里可能已含"次课"）
  const vocab = ['学时', '次课', '周'].concat(
    levels.map((k) => (CONTENT_LEVELS.find((x) => x.key === k) || {}).label || k)
  );
  lines.push(
    '',
    `⚠ 用词纪律：「${[...new Set(vocab)].join('」「')}」各有确切含义，**不得混用、不得用同义词替换**。`,
    '例：一次课 2 学时时，不可把「2 学时」写成「2 节」。',
  );
  return lines.join(NL);
}

module.exports = {
  CONTENT_LEVELS,
  CONTENT_PRESETS,
  NUM_FIELDS,
  normalizeTimeUnits,
  deriveTime,
  lessonCountFromHours,
  checkConsistency,
  renderUnitBlock,
};
