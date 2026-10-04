/**
 * report-dossier.service.js — 课程成果档案（2026-08-21 报告 2.0 老师拍板）
 *
 * 定位：教学实施报告不是汇总，是"课程成果总览 + 可信度自证"。本服务把一门课
 *   的全部真实产物与质检指标收拢成一份 **dossier**（零 AI、确定性），供：
 *   ① 报告 AI 写"特色与反思"章时只用真实数字（反编造）；
 *   ② HTML/Word/PDF 导出渲染"课程血缘矩阵""各环节交付展示""附录产物清单"。
 *
 * 数据来源（全部已有资产，唯一实现）：
 *   - artifacts（各类型最新现役产物）        → matrix / samples / artifactsIndex
 *   - batch-review.service.reviewStage       → 各环节质检 ok/warn/bad（与②复核面板同源）
 *   - quality.teacherNarrationCharCount      → 讲稿口播字数
 *   - ontology.parseCitations / checkupAll   → 引用数 / 本体体检
 *   - workspace-dir.service                  → 归档文件名/目录（不创建目录）
 *   - notebook.implementationData            → 老师手填实施数据
 */
const path = require('path');
const fs = require('fs');

const STAGE_TYPES = [
  { stage: 'design', type: 'design_doc', title: '教学设计' },
  { stage: 'ppt', type: 'ppt_outline', title: '教学课件' },
  { stage: 'lecture', type: 'lecture_final', title: '课堂讲稿' },
  { stage: 'quiz', type: 'quiz_set', title: '在线测验' },
  { stage: 'homework', type: 'homework_set', title: '课后作业' },
  { stage: 'video', type: 'video_prompt', title: '微课视频' },
];
const STAGE_DIR = {
  schedule: '01-教学进度表', design: '02-教学设计', ppt: '03-教学课件', lecture: '04-课堂讲稿',
  quiz: '05-在线测验', homework: '06-课后作业', video: '07-微课视频', report: '08-教学实施报告',
};
const STAGE_EXT = { design: 'docx', ppt: 'pptx', lecture: 'docx', quiz: 'html', homework: 'docx', video: 'docx' };   // 2026-08-22 测验交付物=课堂互动 HTML

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0; };
const lnOf = (a) => num(a?.metadata?.lessonNumber) || num(a?.content?.lessonMeta?.lessonNumber) || 0;
const newer = (a, b) => new Date(a?.updatedAt || a?.createdAt || 0) - new Date(b?.updatedAt || b?.createdAt || 0);

/** 每类型按节取最新现役产物 */
function latestByLesson(artifacts, type) {
  const m = new Map();
  for (const a of artifacts) {
    if (a?.type !== type || a?.status === 'deleted') continue;
    const ln = lnOf(a);
    if (!ln) continue;
    const prev = m.get(ln);
    if (!prev || newer(a, prev) > 0) m.set(ln, a);
  }
  return m;
}

function excerpt(s, n = 160) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

/** 讲稿页级段落首页口播节选（"第 1 页"之后的教师讲述） */
function lectureExcerpt(script) {
  const s = String(script || '');
  // 2026-10-04 专题讲义：节选正文开头（不含标题 / 导语引用 / 文末出处）
  const lfx = require('../../shared/lecture-format');
  if (lfx.isTopicLecture(s)) return excerpt(lfx.bodyOf(s).split(/\r?\n/).filter((l) => l.trim() && !/^\s*>/.test(l)).join(' '), 200);
  const m = s.match(/教师讲述[:：]\*{0,2}\s*\n+([^\n]{20,})/);
  return excerpt(m ? m[1] : s.replace(/^#.*$/m, ''), 200);
}

async function buildCourseDossier({ db, notebookId, notebook: nbIn, artifacts: artsIn, workspaceRoot = '' }) {
  const notebook = nbIn || (db && typeof db.getNotebookById === 'function' ? await db.getNotebookById(notebookId) : null) || {};
  const artifacts = (artsIn || (db && typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : []) || [])
    .filter((a) => a && a.status !== 'deleted');
  const q = require('../v2/quality');
  const onto = require('../v2/ontology');
  let reviewSvc = null;
  try { reviewSvc = require('./batch-review.service'); } catch (_) { reviewSvc = null; }

  // ── 课程画像 ──
  const course = {
    name: String(notebook.name || ''),
    school: String(notebook.school || notebook.schoolFullName || ''),
    teacher: String(notebook.teacher || ''),
    className: String(notebook.className || notebook.grade || ''),
    totalHours: num(notebook.totalHours),
    semester: String(notebook.semester || ''),
    jobTargets: String(notebook.jobTargets || ''),
    softwareTools: String(notebook.softwareTools || ''),
    industryScenarios: String(notebook.industryScenarios || ''),
    learnerProfile: String(notebook.learnerProfile || ''),
    textbook: String(notebook.textbook || ''),
    materialCount: Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials.length : 0,
  };

  // ── 节清单（以教学设计为权威） ──
  const designs = latestByLesson(artifacts, 'design_doc');
  const lessonNumbers = [...designs.keys()].sort((a, b) => a - b);
  const lessons = lessonNumbers.map((ln) => {
    const d = designs.get(ln);
    const m = d?.metadata || {};
    return {
      lessonNumber: ln,
      topic: String(m.topic || d?.content?.lessonMeta?.topic || '').trim(),
      totalHours: (num(m.theoryHours) + num(m.practiceHours)) || num(m.totalHours) || num(d?.content?.lessonMeta?.totalHours),
    };
  });

  // ── 各环节质检（与②复核面板同源） ──
  const sch = artifacts.filter((a) => a.type === 'schedule_table').sort(newer).pop();
  const scheduleRows = sch?.content?.schedule || [];
  const reviewByStage = {};
  for (const { stage } of STAGE_TYPES) {
    try {
      reviewByStage[stage] = reviewSvc ? reviewSvc.reviewStage({ stage, artifacts, scheduleRows, notebook }) : { items: [], summary: { ok: 0, warn: 0, bad: 0, total: 0 } };
    } catch (_) { reviewByStage[stage] = { items: [], summary: { ok: 0, warn: 0, bad: 0, total: 0 } }; }
  }
  const reviewStatusOf = (stage, ln) => (reviewByStage[stage]?.items || []).find((it) => num(it.lessonNumber) === ln)?.status || null;

  // ── 课程血缘矩阵：9 节 × 6 类（三态：missing / generated / confirmed + 质检）──
  const perType = Object.fromEntries(STAGE_TYPES.map(({ stage, type }) => [stage, latestByLesson(artifacts, type)]));
  const matrix = {
    stages: STAGE_TYPES.map(({ stage, title }) => ({ stage, title })),
    rows: lessons.map((l) => ({
      lessonNumber: l.lessonNumber,
      topic: l.topic,
      cells: Object.fromEntries(STAGE_TYPES.map(({ stage }) => {
        const a = perType[stage].get(l.lessonNumber);
        return [stage, {
          state: !a ? 'missing' : (a.confirmed ? 'confirmed' : 'generated'),
          review: a ? reviewStatusOf(stage, l.lessonNumber) : null,
          artifactId: a?.id || null,
        }];
      })),
    })),
  };
  const cellsAll = matrix.rows.flatMap((r) => Object.values(r.cells));
  const completeness = {
    total: cellsAll.length,
    generated: cellsAll.filter((c) => c.state !== 'missing').length,
    confirmed: cellsAll.filter((c) => c.state === 'confirmed').length,
    reviewOk: cellsAll.filter((c) => c.review === 'ok').length,
  };

  // ── 各环节指标 + 示例 ──
  const ppts = perType.ppt, lectures = perType.lecture, quizzes = perType.quiz, homeworks = perType.homework, videos = perType.video;
  const pptPagesAll = [...ppts.values()].flatMap((a) => Array.isArray(a.content?.pptPages) ? a.content.pptPages.map((p) => ({ ...p, _ln: lnOf(a) })) : []);
  const pageImages = artifacts.filter((a) => a.type === 'ppt_page_image');
  const imgByKey = new Map();
  for (const im of pageImages) {
    const c = im.content || {};
    const p = String(c.imagePath || '');
    if (!p) continue;
    imgByKey.set(`${num(c.lessonNumber)}:${num(c.pageNumber)}`, p);
  }
  const pageImagePath = (p) => String(p.imagePath || '').trim() || imgByKey.get(`${p._ln}:${num(p.pageNumber)}`) || '';
  const pptImagePages = pptPagesAll.filter((p) => pageImagePath(p));

  const lectureScripts = [...lectures.entries()].map(([ln, a]) => ({ ln, a, script: String(a.content?.finalScript || a.content?.draftScript || '') }));
  const narrationChars = lectureScripts.map((x) => q.teacherNarrationCharCount(x.script));
  const pageAligned = lectureScripts.filter((x) => (x.script.match(/第\s*\d+\s*页/g) || []).length >= 3).length;
  const lfx = require('../../shared/lecture-format');   // 2026-10-04 专题讲义的出处在文末
  const citationTotal = lectureScripts.reduce((s, x) => { try { return s + (lfx.isTopicLecture(x.script) ? lfx.parseEndnotes(x.script).length : onto.parseCitations(x.script).length); } catch (_) { return s; } }, 0);

  const quizQuestions = [...quizzes.values()].reduce((s, a) => s + (Array.isArray(a.content?.questions) ? a.content.questions.length : 0), 0);
  const hwTasks = [...homeworks.values()].flatMap((a) => Array.isArray(a.content?.tasks) ? a.content.tasks : []);
  const hwMinutes = hwTasks.reduce((s, t) => s + num(t.estimatedMinutes), 0);
  const videoDur = [...videos.values()].map((a) => num(a.content?._stats?.totalDurationFromShots) || num(a.metadata?.totalDuration));
  const videoShots = [...videos.values()].reduce((s, a) => s + (Array.isArray(a.content?.storyboard) ? a.content.storyboard.length : 0), 0);

  const stageStats = {
    schedule: { present: Boolean(sch), rows: scheduleRows.length, confirmed: Boolean(sch?.confirmed) },
    design: { lessons: designs.size, confirmed: [...designs.values()].filter((a) => a.confirmed).length, review: reviewByStage.design?.summary },
    ppt: { lessons: ppts.size, pages: pptPagesAll.length, imagePages: pptImagePages.length, imageRate: pptPagesAll.length ? Math.round(pptImagePages.length / pptPagesAll.length * 100) : 0, confirmed: [...ppts.values()].filter((a) => a.confirmed).length, review: reviewByStage.ppt?.summary },
    lecture: { lessons: lectures.size, narrationCharsAvg: narrationChars.length ? Math.round(narrationChars.reduce((s, n) => s + n, 0) / narrationChars.length) : 0, narrationCharsTotal: narrationChars.reduce((s, n) => s + n, 0), pageAlignedLessons: pageAligned, citations: citationTotal, confirmed: [...lectures.values()].filter((a) => a.confirmed).length, review: reviewByStage.lecture?.summary },
    quiz: { lessons: quizzes.size, questions: quizQuestions, confirmed: [...quizzes.values()].filter((a) => a.confirmed).length, review: reviewByStage.quiz?.summary },
    homework: { lessons: homeworks.size, tasks: hwTasks.length, minutesTotal: hwMinutes, confirmed: [...homeworks.values()].filter((a) => a.confirmed).length, review: reviewByStage.homework?.summary },
    video: { lessons: videos.size, shots: videoShots, durationAvg: videoDur.length ? Math.round(videoDur.reduce((s, n) => s + n, 0) / videoDur.length) : 0, inRange: videoDur.filter((d) => d >= 60 && d <= 90).length, confirmed: [...videos.values()].filter((a) => a.confirmed).length, review: reviewByStage.video?.summary },
  };

  // 示例：课件每节 1 张首页/知识页真实 PNG（存在的文件），上限 12 张；其他环节节选卡片
  const pickPptSamples = () => {
    const out = [];
    for (const ln of lessonNumbers) {
      const a = ppts.get(ln);
      if (!a) continue;
      const pages = (Array.isArray(a.content?.pptPages) ? a.content.pptPages : []).map((p) => ({ ...p, _ln: ln }));
      const candidates = pages.filter((p) => pageImagePath(p) && p.pageType !== '封面' && p.pageType !== '谢谢');
      const pick = candidates[1] || candidates[0] || pages.find((p) => pageImagePath(p));
      if (!pick) continue;
      const ip = pageImagePath(pick);
      let exists = false; try { exists = fs.existsSync(ip); } catch (_) { exists = false; }
      out.push({ lessonNumber: ln, pageNumber: num(pick.pageNumber), title: String(pick.title || ''), pageType: String(pick.pageType || ''), imagePath: ip, exists });
      if (out.length >= 12) break;
    }
    return out;
  };
  const samples = {
    ppt: pickPptSamples(),
    design: lessonNumbers.slice(0, 9).map((ln) => {
      const d = designs.get(ln); const c = d?.content || {};
      const objs = c.teachingObjectives || {};
      return { lessonNumber: ln, topic: String(d?.metadata?.topic || ''), knowledge: (Array.isArray(objs.knowledge) ? objs.knowledge : []).slice(0, 2), phases: (Array.isArray(c.inClass?.phases) ? c.inClass.phases : []).map((p) => String(p?.phase || '')).filter(Boolean).slice(0, 5) };
    }),
    lecture: lectureScripts.map((x) => ({ lessonNumber: x.ln, excerpt: lectureExcerpt(x.script), narrationChars: q.teacherNarrationCharCount(x.script) })),
    quiz: [...quizzes.entries()].map(([ln, a]) => { const qs = Array.isArray(a.content?.questions) ? a.content.questions : []; const q1 = qs[0] || {}; return { lessonNumber: ln, count: qs.length, stem: excerpt(q1.stem, 90), options: (Array.isArray(q1.options) ? q1.options : []).map((o) => `${o.key}. ${o.text}`).slice(0, 4) }; }),
    homework: [...homeworks.entries()].map(([ln, a]) => { const ts = Array.isArray(a.content?.tasks) ? a.content.tasks : []; const t1 = ts[0] || {}; return { lessonNumber: ln, count: ts.length, title: String(t1.title || ''), deliverables: excerpt(t1.deliverables, 80), minutes: ts.reduce((s, t) => s + num(t.estimatedMinutes), 0) }; }),
    video: [...videos.entries()].map(([ln, a]) => { const c = a.content || {}; return { lessonNumber: ln, topic: String(c.videoTopic || ''), duration: num(c._stats?.totalDurationFromShots), shots: (Array.isArray(c.storyboard) ? c.storyboard : []).map((s) => ({ type: String(s.type || ''), duration: num(s.duration), desc: excerpt(s.visualDescription, 40) })).slice(0, 6) }; }),
  };

  // ── 质量与过程留痕 ──
  let ontologyReport = { checkedArtifacts: 0, violations: [] };
  try { ontologyReport = onto.checkupAll({ artifacts }); } catch (_) { /* ignore */ }
  const quality = {
    perStage: Object.fromEntries(STAGE_TYPES.map(({ stage }) => [stage, reviewByStage[stage]?.summary || { ok: 0, warn: 0, bad: 0, total: 0 }])),
    ontology: { checked: ontologyReport.checkedArtifacts, hard: ontologyReport.violations.filter((v) => v.level === 'hard').length, soft: ontologyReport.violations.filter((v) => v.level === 'soft').length },
    ledgers: readLedgers(notebookId),
  };

  // ── 附录：产物清单（文件名与目录按归档规则推导，不创建目录）──
  let root = workspaceRoot;
  // 2026-09-13 仪器修复：Web 路径下 getRoot 可能返回 Promise（electron-shim 异步解析用户目录），
  //   直接喂 path.join 报「path argument must be string, received Promise」——夜跑连续多晚稳定复现。
  try { if (!root && db) { const r = require('./workspace-dir.service').getRoot(db); root = (r && typeof r.then === 'function') ? await r : r; } } catch (_) { root = root || ''; }
  if (typeof root !== 'string') root = '';
  const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\r\n]/g, '_').trim() || '未命名';
  const courseRoot = root ? path.join(root, safeName(course.name)) : '';
  const artifactsIndex = [];
  for (const { stage, type, title } of STAGE_TYPES) {
    for (const [ln, a] of [...perType[stage].entries()].sort((x, y) => x[0] - y[0])) {
      const topic = lessons.find((l) => l.lessonNumber === ln)?.topic || String(a.metadata?.topic || '');
      const fileName = `第${String(ln).padStart(2, '0')}次课-${safeName(topic)}.${STAGE_EXT[stage]}`;
      artifactsIndex.push({ stage, stageTitle: title, type, lessonNumber: ln, title: String(a.title || ''), confirmed: Boolean(a.confirmed), updatedAt: a.updatedAt || a.createdAt || '', fileName, dir: courseRoot ? path.join(courseRoot, STAGE_DIR[stage]) : STAGE_DIR[stage] });
    }
  }
  if (sch) artifactsIndex.unshift({ stage: 'schedule', stageTitle: '教学进度表', type: 'schedule_table', lessonNumber: 0, title: String(sch.title || ''), confirmed: Boolean(sch.confirmed), updatedAt: sch.updatedAt || '', fileName: `${safeName(course.name)}-教学进度表.docx`, dir: courseRoot ? path.join(courseRoot, STAGE_DIR.schedule) : STAGE_DIR.schedule });

  // 2026-08-22 二期：知识图谱 + 覆盖矩阵（零 AI，现算；老师没建图则为 null）
  let knowledge = null;
  try {
    if (notebook.knowledgeGraph && Array.isArray(notebook.knowledgeGraph.nodes) && notebook.knowledgeGraph.nodes.length) {
      const kg = require('./knowledge-graph.service');
      const cov = kg.buildCoverageMatrix({ graph: notebook.knowledgeGraph, glossary: notebook.glossary || null, artifacts });
      const g = notebook.knowledgeGraph;
      knowledge = {
        graphVersion: g.version, builtAt: g.builtAt, confirmedAt: g.confirmedAt || '',
        stats: g.stats, prereqEdges: (g.edges || []).filter((e) => e.type === 'prereq').length,
        chain: (g.lessons || []).map((l) => ({ lessonNumber: l.lessonNumber, title: l.title, kps: (g.nodes || []).filter((n) => n.lessonNumber === l.lessonNumber && n.status !== 'rejected').map((n) => (n.teacherLabel || n.label)) })),
        coverage: { stats: cov.stats, stages: cov.stages, perLesson: cov.perLesson, rows: cov.rows.map((r) => ({ kpId: r.kpId, label: r.label, lessonNumber: r.lessonNumber, cells: Object.fromEntries(Object.entries(r.cells).map(([k, c]) => [k, { state: c.state, count: c.count }])), missing: r.missing })), gaps: cov.gaps.slice(0, 40) },
        glossary: { version: Number(notebook.glossary?.version) || 0, confirmed: (notebook.glossary?.items || []).filter((x) => x.status === 'confirmed').length },
      };
    }
  } catch (_) { knowledge = null; }

  // 2026-08-26 B1（老师反馈 F1）：各环节耗时（日历跨度口径）随档案进报告
  let stageDurations = null;
  try { stageDurations = require('./stage-duration.service').computeStageDurations(artifacts); } catch (_) { /* 不阻断 */ }
  return {
    version: '2.0',
    generatedAt: new Date().toISOString(),
    course,
    lessons,
    matrix,
    completeness,
    stageStats,
    samples,
    quality,
    stageDurations,
    implementation: notebook.implementationData || {},
    artifactsIndex,
    knowledge,
  };
}

/** 忽略/不满意台账条数（过程留痕证据；文件不存在即 0）
 *  2026-09-30 D0：台账改以 Postgres teacher_feedback 为准（按租户），JSONL 保留一版双写——这里仍数 JSONL（目录与存取模块同一处，
 *  YUKE_FEEDBACK_JSONL_DIR 可改），计数口径与改动前一致。 */
function readLedgers(notebookId) {
  const base = require('./teacher-feedback-store.service').jsonlDir();
  const count = (file) => {
    try {
      return fs.readFileSync(path.join(base, file), 'utf8').split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
        .filter((r) => r && Number(r.notebookId) === Number(notebookId)).length;
    } catch (_) { return 0; }
  };
  return { ignored: count('review-ignore-ledger.jsonl'), rejected: count('reject-ledger.jsonl') };
}

/** 供 AI 写"特色与反思"的紧凑指标文本（只给真实数字，反编造护栏在 prompt 里）*/
function dossierMetricsText(d) {
  if (!d) return '';
  const s = d.stageStats || {};
  const c = d.completeness || {};
  const lines = [
    `【课程成果档案·真实指标（只许引用这些数字，禁止编造其他数字）】`,
    `课程：${d.course?.name || ''}｜学校：${d.course?.school || ''}｜班级：${d.course?.className || ''}｜总学时：${d.course?.totalHours || 0}｜素材文件：${d.course?.materialCount || 0} 份`,
    `节数：${(d.lessons || []).length}；产物矩阵：${c.generated}/${c.total} 已生成，${c.confirmed}/${c.total} 已确认，${c.reviewOk}/${c.total} 质检通过`,
    `教学设计：${s.design?.lessons || 0} 节（已确认 ${s.design?.confirmed || 0}）`,
    `教学课件：${s.ppt?.lessons || 0} 节 · 共 ${s.ppt?.pages || 0} 页 · 配图 ${s.ppt?.imagePages || 0} 页（${s.ppt?.imageRate || 0}%）`,
    `课堂讲稿：${s.lecture?.lessons || 0} 节 · 口播合计 ${s.lecture?.narrationCharsTotal || 0} 字（均 ${s.lecture?.narrationCharsAvg || 0} 字/节）· 逐页对齐课件 ${s.lecture?.pageAlignedLessons || 0} 节 · 素材引用锚点 ${s.lecture?.citations || 0} 处`,
    `在线测验：${s.quiz?.lessons || 0} 节 · ${s.quiz?.questions || 0} 题；课后作业：${s.homework?.lessons || 0} 节 · ${s.homework?.tasks || 0} 项 · 练习量合计 ${s.homework?.minutesTotal || 0} 分钟`,
    `微课视频：${s.video?.lessons || 0} 节 · ${s.video?.shots || 0} 个分镜 · 均时长 ${s.video?.durationAvg || 0} 秒（${s.video?.inRange || 0} 节在 60-90 秒区间）`,
    `质量过程留痕：老师忽略误报 ${d.quality?.ledgers?.ignored || 0} 条、标记不满意 ${d.quality?.ledgers?.rejected || 0} 条；本体体检 hard ${d.quality?.ontology?.hard || 0} / soft ${d.quality?.ontology?.soft || 0}`,
  ];
  if (d.knowledge) {
    const k = d.knowledge; const cs = k.coverage?.stats || {};
    lines.push(`知识图谱：${k.stats?.nodes || 0} 个知识点（老师已确认 ${k.stats?.confirmed || 0}）· 术语表已确认 ${k.glossary?.confirmed || 0} 条 · 前置关系 ${k.prereqEdges || 0} 条；覆盖矩阵：五类产物全覆盖 ${cs.fullyCovered || 0} 个，有缺口 ${cs.gaps || 0} 个（${(k.coverage?.stages || []).map((s) => `${s.title} ${cs.covered?.[s.key]?.hit || 0}/${cs.covered?.[s.key]?.applicable || 0}`).join('、')}）`);
  }
  const impl = d.implementation || {};
  const implLines = Object.entries(impl).filter(([k, v]) => k !== 'attachments' && String(v || '').trim()).map(([k, v]) => `${k}=${v}`);
  lines.push(implLines.length ? `实施数据（老师手填）：${implLines.join('；')}` : '实施数据：老师尚未填写（报告相应处写"待补"，不得编造）');
  // 2026-08-21 实证附件：截图只计数（AI 看不到图），文本类给摘录供逐字引用（不推算、不外推）
  const atts = Array.isArray(impl.attachments) ? impl.attachments : [];
  if (atts.length) {
    const imgs = atts.filter((a) => a.kind === 'image');
    const txts = atts.filter((a) => String(a.excerpt || '').trim());   // 文本正文 或 截图 OCR 文字
    lines.push(`【老师上传的实证材料】截图 ${imgs.length} 张（${imgs.map((a) => a.name + (a.note ? `：${a.note}` : '')).join('；') || '无'}）；含可引用文字的材料 ${txts.length} 份`);
    let budget = 3000;
    for (const t of txts) {
      const ex = String(t.excerpt || '').slice(0, Math.min(1200, budget));
      if (!ex) continue;
      budget -= ex.length;
      lines.push(`- 《${t.name}》${t.note ? `（${t.note}）` : ''}摘录：${ex}`);
      if (budget <= 0) break;
    }
    lines.push('（实证材料只许逐字引用其中的数字与事实，不许推算、合并或外推）');
  }
  return lines.join('\n');
}

module.exports = { buildCourseDossier, dossierMetricsText, STAGE_TYPES };
