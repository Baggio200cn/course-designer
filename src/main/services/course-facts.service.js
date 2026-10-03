/**
 * course-facts.service.js — 课程级事实（CourseFacts，本体 v2 一期 · 2026-08-21 老师拍板 4：A+B 混合）
 *
 * 课程级事实 = 全课统一、各节只许引用不许自定义的东西：
 *   考核框架 / 作业平台 / 职业身份（学生画像+岗位） / 篇章结构 / 每节学时与安排（来自进程表）/ 术语表版本
 * 来源与权威（拍板 3）：进程表（结构化行，权威 4）> 建设报告（权威 3）> notebook 档案字段；老师在界面改定后为最终版。
 * 本文件零 AI：解析 + 合并 + 生成注入文本；AI 草稿抽取（从建设报告抽考核/平台）在 handler 层一次性做。
 */

const num = (x) => { const n = Number(String(x || '').replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : 0; };

/** 解析《课程结构明细表》xlsx 文本（每行 " | " 分列；首个含"课次"的行为表头）*/
function parseScheduleMaterial(text) {
  // 2026-09-26 台账 C3：也认 Markdown / 制表符画的表（│ 或 | 分隔、首尾竖线），表头「课时」也算
  const SEP = / *[|│] */;
  const lines = String(text || '').split(/\r?\n/).map((x) => x.trim().replace(/^[|│]|[|│]$/g, '').trim()).filter((x) => x && SEP.test(x) && !/^[-:| │]+$/.test(x));
  const headerIdx = lines.findIndex((l) => /课次|次课|课时/.test(l));
  if (headerIdx < 0) return { headers: [], rows: [] };
  const headers = lines[headerIdx].split(SEP).map((h) => h.trim());
  const col = (names) => headers.findIndex((h) => names.some((n) => h.includes(n)));
  const C = {
    week: col(['周次']), session: col(['课次', '次课', '课时']), chapter: col(['章节']), title: col(['标题']), content: col(['教学内容', '内容']),
    part: col(['篇章']), hours: col(['学时']), method: col(['授课方式', '方法']), homework: col(['作业']), microVideo: col(['微课']),
    caseCol: col(['案例']), threeTeachers: col(['三师']), recording: col(['录制']),
  };
  const rows = [];
  // xlsx 合并单元格：篇章/章节/周次只在每组第一行出现，后续行为空 → 向下填充（forward-fill）
  let lastPart = '', lastChapter = '', lastWeek = '';
  for (const l of lines.slice(headerIdx + 1)) {
    const cells = l.split(SEP).map((c) => c.trim());
    const session = C.session >= 0 ? num(cells[C.session]) : 0;
    if (!session) continue;
    const get = (k) => (C[k] >= 0 ? String(cells[C[k]] || '') : '');
    if (get('part')) lastPart = get('part');
    if (get('chapter')) lastChapter = get('chapter');
    if (get('week')) lastWeek = get('week');
    rows.push({
      week: get('week') || lastWeek, session, chapter: get('chapter') || lastChapter, title: get('title'), content: get('content'), part: get('part') || lastPart,
      hours: num(get('hours')), method: get('method'), homeworkCount: num(get('homework')) || (/[✓√是有]/.test(get('homework')) ? 1 : 0),
      microVideo: get('microVideo'), case: get('caseCol'), threeTeachers: get('threeTeachers'), recording: get('recording'),
    });
  }
  return { headers, rows };
}

/** 从进程表行推导篇章结构：篇章 → [节次] */
function partsFromRows(rows) {
  const m = new Map();
  for (const r of rows) { const p = String(r.part || r.chapter || '').trim(); if (!p) continue; if (!m.has(p)) m.set(p, []); m.get(p).push(r.session); }
  return [...m.entries()].map(([name, sessions]) => ({ name, sessions }));
}

/**
 * 组装 CourseFacts 草稿（确定性部分）。AI 抽取的 assessment/platform 草稿由 handler 合并进来。
 * @param {object} notebook
 * @param {object} [opts] { scheduleMaterialText, existing(已保存的 facts), glossaryVersion }
 */
function buildCourseFactsDraft(notebook, opts = {}) {
  const nb = notebook || {};
  const sched = parseScheduleMaterial(opts.scheduleMaterialText || (nb.courseMaterials || []).find((m) => /进程表|结构明细表|进度表/.test(String(m.fileName || '') + String(m.kind || '')))?.text || '');
  const existing = opts.existing && typeof opts.existing === 'object' ? opts.existing : {};
  const draft = {
    version: (Number(existing.version) || 0) + 1,
    confirmed: false,
    course: {
      name: String(nb.name || ''),
      school: String(nb.school || nb.schoolFullName || ''),
      totalHours: num(nb.totalHours),
      className: String(nb.className || nb.grade || ''),
      semester: String(nb.semester || ''),
    },
    // 职业身份：学生画像 + 岗位（全课统一的"你们是谁/将来做什么"）
    identity: {
      learnerProfile: String(existing.identity?.learnerProfile || nb.learnerProfile || ''),
      jobTargets: String(existing.identity?.jobTargets || nb.jobTargets || ''),
      roleLine: String(existing.identity?.roleLine || ''),   // 如"未来的服装陈列师/时尚编辑"，老师改定
    },
    platform: String(existing.platform || ''),          // 作业/资料平台，如"学习通"（AI 草稿或老师填）
    tools: String(existing.tools || nb.softwareTools || ''),
    // 考核框架：全课统一一套（老师拍板：可改定）
    assessment: existing.assessment && Array.isArray(existing.assessment.components) && existing.assessment.components.length
      ? existing.assessment
      : { approach: '', components: [] },
    // 篇章结构与每节安排（进程表权威）
    parts: partsFromRows(sched.rows),
    lessons: sched.rows.map((r) => ({ session: r.session, week: r.week, part: r.part, chapter: r.chapter, title: r.title, hours: r.hours, method: r.method, homeworkCount: r.homeworkCount, microVideo: r.microVideo, case: r.case, threeTeachers: r.threeTeachers, recording: r.recording })),
    glossaryVersion: Number(opts.glossaryVersion) || 0,
    sources: { scheduleMaterial: sched.rows.length ? '专业教学进程表' : '', headers: sched.headers },
    updatedAt: new Date().toISOString(),
  };
  return draft;
}

/** 注入文本：所有生成 prompt 共用同一块（只许引用、不许自定义）*/
function courseFactsText(facts, lessonNumber) {
  if (!facts || typeof facts !== 'object') return '';
  const lines = ['【课程级事实（全课统一 · 只许引用，不许自定义或改写）】'];
  const c = facts.course || {};
  lines.push(`课程：${c.name || ''}｜学校：${c.school || ''}｜班级：${c.className || ''}｜总学时：${c.totalHours || ''}${c.semester ? `｜学期：${c.semester}` : ''}`);
  if (facts.identity?.roleLine || facts.identity?.jobTargets) lines.push(`学生身份/岗位：${facts.identity.roleLine || ''}${facts.identity.jobTargets ? `（面向岗位：${facts.identity.jobTargets}）` : ''}`);
  if (facts.platform) lines.push(`作业/资料平台：${facts.platform}（提到平台一律用这个名字）`);
  if (facts.tools) lines.push(`软件工具：${facts.tools}`);
  const comps = facts.assessment?.components || [];
  if (comps.length) lines.push(`考核框架（全课统一，不许另编权重）：${comps.map((x) => `${x.name} ${x.weight != null && x.weight !== '' ? x.weight + '%' : ''}${x.criteria ? `（${x.criteria}）` : ''}`).join('；')}${facts.assessment.approach ? `；总体：${facts.assessment.approach}` : ''}`);
  else lines.push('考核框架：老师尚未确定——产物中只写考核维度，不写具体百分比（写"权重以老师课堂公布为准"）');
  if (Array.isArray(facts.parts) && facts.parts.length) lines.push(`篇章结构：${facts.parts.map((p) => `${p.name}（第${p.sessions.join('、')}次课）`).join('；')}`);
  const ln = Number(lessonNumber) || 0;
  if (ln && Array.isArray(facts.lessons)) {
    const cur = facts.lessons.find((l) => l.session === ln);
    const prev = facts.lessons.find((l) => l.session === ln - 1);
    const next = facts.lessons.find((l) => l.session === ln + 1);
    if (cur) lines.push(`本节（第${ln}次课）进程表安排：标题「${cur.title}」· 篇章 ${cur.part || cur.chapter || ''} · ${cur.hours} 学时 · ${cur.method || ''}${cur.homeworkCount ? ` · 作业 ${cur.homeworkCount} 次` : ''}${cur.microVideo ? ` · 微课：${cur.microVideo}` : ''}${cur.case ? ` · 案例：${cur.case}` : ''}`);
    if (prev) lines.push(`上一节：第${prev.session}次课「${prev.title}」`);
    if (next) lines.push(`下一节：第${next.session}次课「${next.title}」（末尾预告用这个主题，不许编）`);
    else if (cur) lines.push('本节是进程表最后一次课：按课程收官处理，不编下节主题');
  }
  return lines.join('\n');
}

/**
 * 已知教学平台名单 —— 唯一实现（2026-08-25 F13）。
 * 此前在 batch-review.service.js / ppt-coverage-fix.service.js 各存一份副本，
 * 判定逻辑也各写一遍，导致同一个 bug 要修三处（"函数同名多处副本"教训第三次应验）。
 */
const KNOWN_PLATFORMS = ['学习通', '职教云', '智慧职教', '超星', '雨课堂', '课程实训平台', '云班课', '钉钉', '企业微信'];

/**
 * 文本里与课程级事实平台**真正冲突**的平台名。
 *
 * 关键：互为子串的两个名字视为同一平台的简称/全称，不算冲突。
 *   实例（老师 2026-08-25 实测）：facts.platform = "智慧职教MOOC学院"，课件写"智慧职教"。
 *   旧判定「p !== platform && text.includes(p)」恒为真 —— 因为写成全称后仍然 includes 简称，
 *   于是复核端天天报假阳性、补漏端的 rewrite 永远通不过校验（死锁）。
 *
 * @param {string} text 待检文本
 * @param {string} platform courseFacts.platform
 * @returns {string[]} 真正冲突的平台名（去重、保持名单顺序）
 */
function conflictingPlatforms(text, platform) {
  const s = String(text || '');
  const std = String(platform || '').trim();
  if (!std || !s) return [];
  return KNOWN_PLATFORMS.filter((p) => {
    if (p === std) return false;
    if (std.includes(p) || p.includes(std)) return false;   // 简称 ⊂ 全称 → 同一平台
    return s.includes(p);
  });
}

/**
 * 这段文本是否在谈"考核/成绩权重"——决定百分比该不该按考核框架校验。
 * 与复核端 INV8-assessment-unset 同一口径：课件里"完播率 80%"这类教学数据不该被当成考核权重。
 */
function isAssessmentContext(text) { return /考核|评价|成绩|占比|权重/.test(String(text || '')); }

/** 文本里的百分比数字（5–99，去重）——"100%"是合计口径不算 */
function percentsIn(text) {
  return [...new Set([...String(text || '').matchAll(/(\d{1,3})\s*%/g)].map((m) => m[1]))]
    .filter((w) => Number(w) < 100 && Number(w) >= 5);
}

/**
 * outOfFrameworkPcts — 考核语境内的"框架外百分比"（F56 · 2026-08-27 唯一实现，
 * batch-review INV8-assessment 与 ppt-coverage-fix factsIssues 同口径调用）。
 *
 * 老师实测误报：课件内容数据"RAG 失败 73% 源于检索"被当成考核权重报"框架外 73%"，
 * AI 补漏被要求修它、改了就是破坏内容——第一遍不敢动。旧口径＝全文任意百分比。
 * 新口径三条：
 *   ① 只统计「考核/评价/成绩/占比/权重」±60 字窗口内的百分比（内容数据不进）；
 *   ② 框架权重 + 各项 criteria 里写明的细分百分比（如"出勤10%"）都算框架内；
 *   ③ 窗口含"以(老师)?课堂公布为准"免责句 → 放行。
 * 框架未定权重时返回 null（那是 assessment-unset 分支的事，不归本函数）。
 */
function outOfFrameworkPcts(text, facts) {
  const comps = facts?.assessment?.components || [];
  const inFrame = new Set(comps.map((c) => String(c.weight)).filter((w) => w && w !== 'null' && w !== 'undefined'));
  if (!inFrame.size) return null;
  for (const c of comps) {
    for (const m of String(c.criteria || '').matchAll(/(\d{1,3})\s*%/g)) inFrame.add(m[1]);
  }
  const s = String(text || '');
  const found = [];
  for (const m of s.matchAll(/(\d{1,3})\s*%/g)) {
    const w = m[1];
    if (inFrame.has(w) || Number(w) >= 100 || Number(w) < 5) continue;
    const win = s.slice(Math.max(0, m.index - 60), m.index + 60);
    if (isAssessmentContext(win) && !/以(老师)?课堂公布为准/.test(win)) found.push(w);
  }
  return [...new Set(found)];
}

/**
 * duplicatedWeightDimensions — 权重语义错位检测（F76 · 2026-08-27 老师实测第4/8页）。
 *
 * 现象：讲稿先正确引用课程级权重（"随堂实操任务占50%、上线值班卡占30%、出勤占20%"），
 * 紧接着又把**同一批数字**套到自编维度上（"课堂表现占30%、实操作品占50%、课后作业占20%"）
 * ——数字有据但维度错位，同页两套权重，比纯编造更隐蔽（unanchoredRiskNumbers 查不出，
 * 因为数字确实在事实块里；outOfFrameworkPcts 也查不出，因为数字在框架内）。
 *
 * 判据（确定性）：同一权重值对应 ≥2 个语义不同的维度名 → 疑似错位。
 * 只在课程级事实已确认权重时检查；返回 [] 表示无异常。
 */
function duplicatedWeightDimensions(text, facts) {
  const comps = (facts && facts.assessment && facts.assessment.components) || [];
  const weights = new Set(comps.map((c) => String(c.weight)).filter((w) => w && w !== 'null' && w !== 'undefined'));
  if (!weights.size) return [];
  const byWeight = new Map();
  for (const m of String(text || '').matchAll(/([一-龥]{2,12})[，,、]?\s*(?:占|占比)\s*(\d{1,3})\s*%/g)) {
    const name = m[1].replace(/^(首先是|然后是|最后是|第[一二三四五]个是|也就是|其中)/, '').trim();
    const w = m[2];
    if (!weights.has(w)) continue;                       // 只看框架内的权重值
    if (!byWeight.has(w)) byWeight.set(w, new Set());
    byWeight.get(w).add(name);
  }
  const out = [];
  for (const [w, names] of byWeight) {
    if (names.size >= 2) out.push({ weight: w, dimensions: [...names] });
  }
  return out;
}

/** 课程级事实是否已定考核权重（框架内有任一非空权重） */
function hasFrameworkWeights(facts) {
  const comps = (facts && facts.assessment && facts.assessment.components) || [];
  return comps.some((c) => c && c.weight !== '' && c.weight != null && String(c.weight) !== 'null' && String(c.weight) !== 'undefined');
}

/**
 * 课程级事实已确认、但考核权重还没定时：文本里「考核语境 60 字窗口内」的百分比（免责句放行）。
 * 不归本分支（未确认 / 已定权重）返回 null。口径即复核端 F15③（全文 AND 改窗口共现）。
 */
function unsetAssessmentPcts(text, facts) {
  if (!facts || !facts.confirmed || hasFrameworkWeights(facts)) return null;
  const s = String(text || '');
  const found = [];
  for (const m of s.matchAll(/(\d{1,3})\s*%/g)) {
    const w = m[1];
    if (Number(w) >= 100 || Number(w) < 5) continue;
    const win = s.slice(Math.max(0, m.index - 60), m.index + 60);
    if (/考核|评价|成绩|权重/.test(win) && !/以(老师)?课堂公布为准/.test(win)) found.push(w);
  }
  return [...new Set(found)];
}

/**
 * assessmentIssue — 一段文本的「考核百分比与课程级事实不符」判定（2026-10-04 唯一入口）。
 * 复核 INV8-assessment / INV8-assessment-unset、补漏修复端 factsIssues、rewrite 改后校验 三处同调。
 * 老师实测第 8 节「补漏/对齐」结果「不符页 1 → 1」：修复端还是旧口径（整页有百分比 AND 整页有考核字样），
 * 页里写了"权重以老师课堂公布为准"、另有内容数据"80% 请求是重复问题"照判不符——AI 怎么改都过不了，按钮一直亮。
 * @returns {{ kind:'assessment'|'assessment-unset', found:string[] } | null}
 */
function assessmentIssue(text, facts) {
  const out = outOfFrameworkPcts(text, facts);
  if (out && out.length) return { kind: 'assessment', found: out };
  const un = unsetAssessmentPcts(text, facts);
  if (un && un.length) return { kind: 'assessment-unset', found: un };
  return null;
}

module.exports = {
  parseScheduleMaterial, partsFromRows, buildCourseFactsDraft, courseFactsText,
  KNOWN_PLATFORMS, conflictingPlatforms, isAssessmentContext, percentsIn, outOfFrameworkPcts,
  duplicatedWeightDimensions, hasFrameworkWeights, unsetAssessmentPcts, assessmentIssue,
};
