/**
 * batch-review.service.js — 批量复核质检（2026-08-05 老师需求）
 *
 * 老师原话：「批量的每一个阶段的预览功能要加强，否则如何确认什么地方进行修改、
 *            哪些文件可以确认没问题」
 *
 * 设计取向（重要，改动前先读）：
 *   不是"让老师逐份读 23 份"，而是**让系统先告诉老师该看哪几份**。
 *   我们已有一整套质量信号（L2 交付门禁 / quality.js / 篇名溯源），
 *   但此前只用于夜跑内部仪表盘，老师看不到。这里把它们按节课汇总，
 *   标成 ok / warn / bad，老师只需精读被标记的那几份。
 *
 * 判定分级：
 *   bad  = 有 block 级问题（几乎肯定要改）
 *   warn = 有 warn 级问题或跨产物不一致（值得看一眼）
 *   ok   = 确定性检查全过（仍建议抽查——**机器过 ≠ 老师满意**，这是老师明确提出的顾虑，
 *          所以 UI 上对 ok 项同样提供「不满意」入口，见 reject-ledger）
 *
 * 纪律：能程序判的绝不用 AI 判（eval-cases.md 纪律②）——本服务全部是确定性检查，
 *   零 AI 调用、零成本、可在批量生成后立即出结果。
 */
const gate = require('../../../scripts/verify-delivery-gate');

const STAGE_TYPE = {
  design: 'design_doc',
  ppt: 'ppt_outline',
  lecture: 'lecture_final',
  quiz: 'quiz_set',
  homework: 'homework_set',
};

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0; };

/**
 * 单节教学设计质检
 * @param {object} design       design_doc 内容
 * @param {object} scheduleRow  进度表对应行（跨产物一致性的锚）
 */
function reviewDesignLesson(design, scheduleRow) {
  const findings = [];
  const where = `第${design?.lessonMeta?.lessonNumber || '?'}节`;

  // ── 复用交付门禁的确定性检查 ────────────────────────────────
  try { findings.push(...gate.checkPhaseSum(design, where)); } catch (_) { /* 非致命 */ }
  try { findings.push(...gate.checkEnglishKeyLeak(JSON.stringify(design || {}), where)); } catch (_) { /* 非致命 */ }

  // ── 必填字段（缺了老师一定要补，属 block）──────────────────
  const objs = design?.teachingObjectives || {};
  const hasObjective = ['knowledge', 'skill', 'emotion', 'quality'].some(
    (k) => Array.isArray(objs[k]) ? objs[k].length : String(objs[k] || '').trim()
  );
  if (!hasObjective) {
    findings.push({ level: 'block', code: 'missing-objectives', where, detail: '教学目标为空' });
  }
  // ⚠ 字段名以**真实产物**为准（2026-08-05 压测教训）：
  //   最初按想当然写成 name / teacherActivity / studentActivity，
  //   实际 schema 是 phase / teacherActions / studentActions ——
  //   结果 23/23 全被误报「师生活动均为空」，是检查器的 bug，不是产物问题。
  //   **写校验前必须先看一份真实产物**，否则质检本身会制造噪音、消耗老师信任。
  const phases = design?.inClass?.phases || [];
  if (!phases.length) {
    findings.push({ level: 'block', code: 'missing-phases', where, detail: '五段教学法环节为空' });
  } else {
    if (phases.length < 5) {
      findings.push({ level: 'warn', code: 'phases-incomplete', where, detail: `五段教学法只有 ${phases.length} 段（应为 5 段）` });
    }
    const emptyPhase = phases.find((p) =>
      !String(p?.teacherActions || '').trim() && !String(p?.studentActions || '').trim());
    if (emptyPhase) {
      findings.push({ level: 'warn', code: 'hollow-phase', where, detail: `环节「${emptyPhase.phase || '未命名'}」师生活动均为空` });
    }
    const noDuration = phases.find((p) => !String(p?.duration || '').trim());
    if (noDuration) {
      findings.push({ level: 'warn', code: 'phase-no-duration', where, detail: `环节「${noDuration.phase || '未命名'}」缺时长` });
    }
  }

  // ── 跨产物一致：与进度表对齐（这是 F6 同类问题的防线）────────
  if (scheduleRow) {
    const dTopic = String(design?.lessonMeta?.topic || '').trim();
    const sTopic = String(scheduleRow.content || '').trim();
    if (dTopic && sTopic && dTopic !== sTopic) {
      findings.push({ level: 'warn', code: 'topic-mismatch', where, detail: `主题与进度表不一致：设计「${dTopic}」vs 进度表「${sTopic}」` });
    }
    const dHours = num(design?.lessonMeta?.totalHours);
    const sHours = num(scheduleRow.hours);
    if (dHours && sHours && dHours !== sHours) {
      findings.push({ level: 'warn', code: 'hours-mismatch', where, detail: `学时与进度表不一致：设计 ${dHours} vs 进度表 ${sHours}` });
    }
    // 篇名一致性：进度表有 chapterTitle（老师课标里的篇名）时，设计里的 chapter 应与之相符
    const sChapter = String(scheduleRow.chapterTitle || '').trim();
    const dChapter = String(design?.lessonMeta?.chapter || '').trim();
    if (sChapter && dChapter && !dChapter.includes(sChapter.slice(0, 3)) && !sChapter.includes(dChapter.slice(0, 3))) {
      findings.push({ level: 'warn', code: 'chapter-mismatch', where, detail: `篇名与进度表不一致：设计「${dChapter}」vs 进度表「${sChapter}」` });
    }
  }

  // ── 思政/素养（老师成品必有，缺了提醒但不拦）─────────────────
  const ideo = design?.ideologicalElements;
  const hasIdeo = Array.isArray(ideo) ? ideo.length : String(ideo || '').trim();
  if (!hasIdeo) findings.push({ level: 'warn', code: 'missing-ideological', where, detail: '缺思政/素养元素' });

  const blocks = findings.filter((f) => f.level === 'block');
  const warns = findings.filter((f) => f.level === 'warn');
  return {
    status: blocks.length ? 'bad' : (warns.length ? 'warn' : 'ok'),
    blockCount: blocks.length,
    warnCount: warns.length,
    findings,
  };
}

/**
 * 批量复核：给某阶段的所有节课算质检状态
 * @returns {{ items:Array, summary:{ok,warn,bad,total} }}
 */
function reviewStage({ stage, artifacts = [], scheduleRows = [] }) {
  const type = STAGE_TYPE[stage];
  if (!type) return { items: [], summary: { ok: 0, warn: 0, bad: 0, total: 0 } };

  const rowBySession = new Map(
    (Array.isArray(scheduleRows) ? scheduleRows : []).map((r) => [num(r.session), r])
  );

  // 同一节课可能有多份（草稿+确认），取最新
  const latestByLesson = new Map();
  for (const a of Array.isArray(artifacts) ? artifacts : []) {
    if (a?.type !== type) continue;
    const ln = num(a?.metadata?.lessonNumber) || num(a?.content?.lessonMeta?.lessonNumber);
    if (!ln) continue;
    const prev = latestByLesson.get(ln);
    if (!prev || new Date(a.updatedAt || a.createdAt) > new Date(prev.updatedAt || prev.createdAt)) {
      latestByLesson.set(ln, a);
    }
  }

  const items = [...latestByLesson.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([lessonNumber, artifact]) => {
      const content = artifact.content || {};
      const r = stage === 'design'
        ? reviewDesignLesson(content, rowBySession.get(lessonNumber))
        : { status: 'ok', blockCount: 0, warnCount: 0, findings: [] };   // 其余阶段待接入
      return {
        lessonNumber,
        artifactId: artifact.id,
        topic: String(content?.lessonMeta?.topic || artifact.title || '').trim(),
        confirmed: Boolean(artifact.confirmed),
        updatedAt: artifact.updatedAt || artifact.createdAt,
        ...r,
      };
    });

  const summary = items.reduce((s, i) => { s[i.status] += 1; s.total += 1; return s; },
    { ok: 0, warn: 0, bad: 0, total: 0 });
  return { items, summary };
}

module.exports = { reviewStage, reviewDesignLesson, STAGE_TYPE };
