require('../ark-direct-authorization')('lyu-2lessons-full-0613.js');
'use strict';
/**
 * lyu-2lessons-full-0613.js — 吕老师 2 节教学设计 docx → 8 阶段全流程真测（2026-06-13 委托）
 *
 * 路线（最大化生产保真）：用「假 ipcMain」直接运行真实 IPC handler 代码——
 *   设计导入/讲稿草稿/正式稿/测验/作业/微课/报告 全走 src/main/ipc/v2/*.handlers.js 原码；
 *   PPT 用生产 pipeline(generatePptPlanV2) + 真 seedream 配图(2560x1440) + 生产 schema 落库；
 *   导出用生产 export 模块直写桌面（绕过 GUI 存盘对话框）。
 *   artifact 全部写【真实 DB】→ 跑完后教师日志可编辑/下载（用户要求的验证点）。
 *
 * ⚠ 运行前必须关闭 Electron（JSON DB 不能两端互写）。
 * 输出：C:\Users\Zhaol\Desktop\驭课吕老师真测-0613\
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const mammoth = require('mammoth');

const R = (p) => require(path.resolve(__dirname, '../../', p));
const DatabaseManager = R('src/main/database/db-simple');
const { ImageGeneratorService } = R('src/main/services/image-generator.service');
const { InfographicCardService } = R('src/main/services/infographic-card.service');
const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
const { exportDesignWord } = R('src/main/export/design-word');
const { exportCoursePpt } = R('src/main/export/ppt');
const { exportLectureWord } = R('src/main/export/word');
const { buildQuizMarkdown } = R('src/main/export/quiz');
const { exportHomeworkWord } = R('src/main/export/homework-word');
const { exportMicroVideoWord } = R('src/main/export/micro-video-word');
const { exportReportWord } = R('src/main/export/report-export');

const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const OUT = 'C:/Users/Zhaol/Desktop/驭课吕老师真测-0613';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const TEXT_EP = 'ep-20260429110329-cgh4p';   // 备用文本端点（主端点曾被 burst 保护）
const COURSE = '服装产品传播';

const DOCX = [
  { file: 'C:/Users/Zhaol/Desktop/服装产品传播-教学设计01-开学安全教育与课程整体介绍.docx', ln: 1, topic: '开学安全教育与课程整体介绍' },
  { file: 'C:/Users/Zhaol/Desktop/服装产品传播-教学设计02-个人学习档案建立与能力图谱1.0绘制.docx', ln: 2, topic: '个人学习档案建立与能力图谱1.0绘制' },
];
// docx 头部明示：学时：理论 1 + 实践 1 = 2 节（两份一致）
const LESSON_HOURS = { theoryHours: 1, practiceHours: 1, totalHours: 2 };

const DIRS = ['1_教学设计', '2_教学课件PPT', '3_课堂讲稿', '4_在线测验', '5_课后作业', '6_微课视频', '7_教学实施报告'];
const dir = (n) => path.join(OUT, DIRS[n - 1]);
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BURST_RE = /burst|繁忙|slow down|rate limit|429|protection|系统已自动重试|TIMEOUT|超时/i;
const BACKOFFS = [20000, 45000, 90000, 180000, 300000];
async function withRetry(fn, label, max = 5) {
  let lastErr = '';
  for (let i = 1; i <= max; i++) {
    try {
      const r = await fn();
      if (r && r.success === false && BURST_RE.test(String(r.error || ''))) {
        lastErr = r.error;
      } else {
        return r;
      }
    } catch (e) {
      lastErr = e.message;
      if (!BURST_RE.test(lastErr) && i >= 2) throw e;   // 非限流错误最多重试 1 次
    }
    const wait = BACKOFFS[Math.min(i - 1, BACKOFFS.length - 1)];
    log(`  ⏳ ${label} 第${i}次受阻(${String(lastErr).slice(0, 60)})，退避 ${wait / 1000}s`);
    await sleep(wait);
  }
  throw new Error(`${label} 重试耗尽：${lastErr}`);
}

function htmlToPng(html, pngPath) {
  const htmlPath = pngPath.replace(/\.png$/, '.html');
  fs.writeFileSync(htmlPath, html, 'utf8');
  const profile = path.join(os.tmpdir(), 'yk-chrome-' + Date.now());
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
    `--user-data-dir=${profile}`, '--window-size=1280,3200',
    `--screenshot=${pngPath}`, 'file:///' + htmlPath.replace(/\\/g, '/'),
  ], { stdio: 'ignore', timeout: 60000 });
  try { fs.unlinkSync(htmlPath); } catch {}
  return fs.existsSync(pngPath) ? pngPath : null;
}

// ── 假 ipcMain：把真实 handler 收进 H 表，直接调用 ──
function loadHandlers(db) {
  const H = {};
  const fakeIpc = { handle: (name, fn) => { H[name] = fn; } };
  const deps = {
    db,
    mainWindow: null,
    ensureNotebookWorkspaceState: (n) => n,
    syncWorkflowStageAvailability: () => {},
  };
  const getDeps = () => deps;
  for (const mod of ['design', 'lesson', 'quiz', 'homework', 'micro-video', 'report']) {
    const m = R(`src/main/ipc/v2/${mod}.handlers.js`);
    (m.register || m)(fakeIpc, getDeps);
  }
  return H;
}

const AUTH = { provider: 'ark', apiKey: API_KEY, endpointId: TEXT_EP, textEndpointId: TEXT_EP };
const summary = { startedAt: new Date().toISOString(), lessons: {}, report: null, errors: [] };
const mark = (ln, k, v) => { (summary.lessons[ln] = summary.lessons[ln] || {})[k] = v; };

async function main() {
  DIRS.forEach((d) => fs.mkdirSync(path.join(OUT, d), { recursive: true }));
  const db = new DatabaseManager();
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  if (!fs.existsSync(db.dbPath)) throw new Error('找不到真实 DB');
  const H = loadHandlers(db);
  const { ArkCourseClient } = R('src/main/api/ark-course-client');
  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  const imgSvc = new ImageGeneratorService(db, { getPath: () => USER_DATA });
  const infoSvc = new InfographicCardService(db, { getPath: () => USER_DATA });

  // ── 0) 新建笔记本（参数全部来自吕老师真实素材/既有事实；minutesPerHour=45 为操作者选择，README 注明）──
  const nb = db.createNotebook({
    name: `${COURSE}（吕老师真测0613）`,
    teacher: '吕智嫔', school: '广州纺校', department: '服装系',
    semester: '2025-2026学年 第二学期', className: '23陈列与展示设计',
    totalHours: 72, hoursPerSession: 2, minutesPerHour: 45,
    textbook: '', description: '吕老师2节教学设计导入·8阶段全流程真测（2026-06-13）',
  });
  const NB = Number(nb.id);
  log(`✓ 新建笔记本 id=${NB}「${nb.name}」`);
  summary.notebookId = NB;

  const perLesson = [];   // 收集各节产物（报告用）

  for (const L of DOCX) {
    const tag = `第${L.ln}节`;
    log(`\n══════ ${tag} · ${L.topic} ══════`);
    const rawText = (await mammoth.extractRawText({ path: L.file })).value;
    const lessonMeta = { lessonNumber: L.ln, topic: L.topic, chapter: '导学模块', ...LESSON_HOURS };
    const ctx = { lessonArtifacts: {} };

    // ── ① 教学设计：忠实结构化导入（真实 handler）──
    let design = null, designArtifactId = null;
    try {
      const r = await withRetry(() => H['v2:importDesign'](null, {
        notebookId: NB, rawText, courseName: COURSE, lessonMeta: { lessonNumber: L.ln }, ...AUTH,
      }), `${tag}设计导入`);
      if (!r.success) throw new Error(r.error);
      design = r.data.design; designArtifactId = r.data.artifactId;
      db.updateArtifact(designArtifactId, { confirmed: true, status: 'generated' });
      log(`  ✓ ① 设计导入（artifact ${designArtifactId}，缺字段: ${(r.data.missingFields || []).join(',') || '无'}）`);
      mark(L.ln, 'design', 'ok');
    } catch (e) { log(`  ✗ ① 设计导入：${e.message}`); summary.errors.push(`${tag}设计:${e.message}`); mark(L.ln, 'design', e.message); }

    // ①.5 全新信息图（HTML→PNG 真字体）+ 设计 Word 导出
    let infographicPath = null;
    if (design) {
      try {
        const j = (a) => (Array.isArray(a) ? a : []).join('；');
        const dc = [
          `课程：${COURSE} · ${tag}：${L.topic}（理论1+实践1=2学时）`,
          `知识目标：${j(design.teachingObjectives?.knowledge || design.objectives?.knowledge)}`,
          `技能目标：${j(design.teachingObjectives?.skill || design.objectives?.skill)}`,
          `素养目标：${j(design.teachingObjectives?.quality || design.objectives?.quality)}`,
          `教学重点：${j(design.keyPoints)} / 难点：${j(design.difficulties)}`,
          `教学方法：${(design.methods || []).map((m) => (typeof m === 'string' ? m : m?.name)).filter(Boolean).join('、')}`,
        ].join('\n');
        const html = await withRetry(() => infoSvc.generateHtml({
          provider: 'ark', endpointId: TEXT_EP,
          promptFinal: `请把下面这份"教学设计"做成一张结构化教学信息图（卡片网格布局，全部中文、字体清晰、专业教学风格，禁止英文 key）：\n${dc}`,
          layout: 'grid_cards', visualStyle: 'professional',
        }), `${tag}信息图`);
        if (html && html.length > 200) infographicPath = htmlToPng(html, path.join(dir(1), `${tag}-教学设计信息图.png`));
        log(`  ${infographicPath ? '✓' : '✗'} ①.5 信息图：${infographicPath ? path.basename(infographicPath) : '渲染失败'}`);
      } catch (e) { log(`  ✗ ①.5 信息图：${e.message}`); summary.errors.push(`${tag}信息图:${e.message}`); }
      try {
        const p = path.join(dir(1), `${tag}-${L.topic}-教学设计.docx`);
        await exportDesignWord({ courseName: COURSE, design, outputPath: p, infographicPath });
        log(`  ✓ ① 设计 Word（${infographicPath ? '含全新信息图' : '无图'}）`);
      } catch (e) { log(`  ✗ ① 设计 Word：${e.message}`); summary.errors.push(`${tag}设计Word:${e.message}`); }
    }

    // ── ② 教学课件：生产 pipeline 规划 → 真配图 → 落库 → pptx ──
    let pages = [];
    try {
      const plan = await withRetry(() => generatePptPlanV2({
        aiClient, designContent: design, lessonMeta, lectureScript: rawText,
        courseName: COURSE, totalHours: LESSON_HOURS.totalHours, concurrency: 1,
      }), `${tag}PPT规划`);
      pages = plan.pages || [];
      log(`  · ② PPT 规划 ${pages.length} 页（2学时收敛口径），开始真配图…`);
      let done = 0;
      for (const p of pages) {
        if (!p || p.needImage === false) continue;
        const prompt = String(p.imagePrompt || '').trim()
          || `${p.title || ''}：${p.summary || ''}。职业院校服装传播课程教学场景实景插图`;
        try {
          const g = await withRetry(() => imgSvc.generateImage({
            promptFinal: prompt, model: 'seedream', sceneType: 'generic',
            notebookId: NB, taskId: `lyu0613-${NB}-${L.ln}-${p.pageNumber}`, size: '2560x1440',
          }), `${tag}P${p.pageNumber}图`, 3);
          if (g && g.imagePath) {
            p.imagePath = g.imagePath; done += 1;
            db.createArtifact({
              notebookId: NB, type: 'ppt_page_image', stage: 'ppt',
              title: `PPT页图-第${p.pageNumber}页-${p.title || ''}`,
              content: {
                pageId: String(p.id || `ppt-page-${p.pageNumber}`), pageNumber: Number(p.pageNumber) || 0,
                lessonNumber: L.ln, title: p.title || '', imagePrompt: prompt,
                imagePath: g.imagePath, imageUrl: g.imageUrl || '', imageModel: 'seedream',
              },
              format: 'json', status: 'generated', confirmed: false,
              storagePath: g.imagePath, previewText: p.title || '',
            });
          }
        } catch (e) { log(`    ✗ ${tag}P${p.pageNumber} 图：${String(e.message).slice(0, 60)}`); }
        await sleep(1500);
        if (done % 4 === 0 && done > 0) log(`    …${tag} 已配图 ${done}`);
      }
      // outline 落库（页面自包含 imagePath + 独立图 artifact 双保险）
      const outlineArt = db.createArtifact({
        notebookId: NB, type: 'ppt_outline', stage: 'ppt',
        title: `PPT页级框架 · ${tag}「${L.topic}」（${LESSON_HOURS.totalHours}学时）`,
        content: { templateKey: '', pages, pptPages: pages },
        format: 'json', status: 'generated', confirmed: true,
        metadata: {
          lessonNumber: L.ln, topic: L.topic, lessonTopic: L.topic,
          theoryHours: LESSON_HOURS.theoryHours, practiceHours: LESSON_HOURS.practiceHours,
          lessonContext: { lessonNumber: L.ln, topic: L.topic, ...LESSON_HOURS },
        },
      });
      const withImg = pages.filter((p) => p.imagePath).length;
      const pptxPath = path.join(dir(2), `${tag}-${L.topic}-${pages.length}页.pptx`);
      await exportCoursePpt({ notebook: nb, framework: null, modules: [], pptPages: pages, outputPath: pptxPath });
      log(`  ✓ ② 课件：${pages.length}页/带图${withImg}页 → ${path.basename(pptxPath)}（${Math.round(fs.statSync(pptxPath).size / 1024)}KB，artifact ${outlineArt?.id}）`);
      mark(L.ln, 'ppt', `${pages.length}页/带图${withImg}`);
      ctx.lessonArtifacts.ppt = { pages };
    } catch (e) { log(`  ✗ ② 课件：${e.message}`); summary.errors.push(`${tag}课件:${e.message}`); mark(L.ln, 'ppt', e.message); }

    // ── ③ 课堂讲稿：真实 handler 草稿 → 正式稿 ──
    let finalScript = '';
    try {
      const d = await withRetry(() => H['v2:lessonGenerateDraft'](null, {
        notebookId: NB, lessonMeta, referenceMaterials: [{ name: `${tag}教学设计原文`, content: rawText.slice(0, 6000) }], ...AUTH,
      }), `${tag}讲稿草稿`);
      if (!d.success) throw new Error(d.error);
      const draft = String(d.data?.draftScript || '').trim();
      log(`  · ③ 草稿 ${draft.length} 字 → 正式稿…`);
      const f = await withRetry(() => H['v2:lessonGenerateFormal'](null, {
        notebookId: NB, priorDraft: draft, lessonMeta, ...AUTH,
      }), `${tag}正式稿`);
      if (!f.success) throw new Error(f.error);
      finalScript = String(f.data?.finalScript || f.data?.script || '').trim() || draft;
      // handler 已落库则跳过；保险：确保存在 lecture_final artifact
      const has = (db.listArtifacts({ notebookId: NB }) || []).some((a) => a.type === 'lecture_final' && Number(a.metadata?.lessonNumber) === L.ln && a.status !== 'deleted');
      if (!has) {
        db.createArtifact({
          notebookId: NB, type: 'lecture_final', stage: 'lecture',
          title: `正式讲稿 · ${tag}「${L.topic}」`,
          content: { finalScript, lessonMeta }, format: 'markdown', status: 'generated', confirmed: true,
          metadata: { lessonNumber: L.ln, topic: L.topic, theoryHours: LESSON_HOURS.theoryHours, practiceHours: LESSON_HOURS.practiceHours },
        });
      } else {
        // 确保 confirmed（报告解锁要求）
        const a = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'lecture_final' && Number(x.metadata?.lessonNumber) === L.ln && x.status !== 'deleted');
        if (a && !a.confirmed) db.updateArtifact(a.id, { confirmed: true });
      }
      await exportLectureWord({ notebook: nb, lectureTitle: `${COURSE}·${tag}·${L.topic}`, lectureScript: finalScript, mergeReport: null, outputPath: path.join(dir(3), `${tag}-${L.topic}-课堂讲稿.docx`) });
      log(`  ✓ ③ 讲稿：正式稿 ${finalScript.length} 字 → Word`);
      mark(L.ln, 'lecture', `${finalScript.length}字`);
      ctx.lessonArtifacts.lecture = { finalScript };
    } catch (e) { log(`  ✗ ③ 讲稿：${e.message}`); summary.errors.push(`${tag}讲稿:${e.message}`); mark(L.ln, 'lecture', e.message); }

    // ── ④ 在线测验（真实 handler，按节取 PPT+讲稿）──
    try {
      const q = await withRetry(() => H['v2:quizGenerate'](null, { notebookId: NB, lessonNumber: L.ln, ...AUTH }), `${tag}测验`);
      if (!q.success) throw new Error(q.error);
      const quizSet = q.data?.quizSet || q.data?.quiz || q.data;
      // confirm（如 handler 已落库）
      const qa = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'quiz_set' && x.status !== 'deleted' && Number(x.metadata?.lessonNumber ?? x.content?.lessonMeta?.lessonNumber) === L.ln);
      if (qa && !qa.confirmed) db.updateArtifact(qa.id, { confirmed: true });
      let md;
      try { md = buildQuizMarkdown({ notebook: nb, coursePipeline: { quizSet, quiz: quizSet } }); }
      catch { md = JSON.stringify(quizSet, null, 2); }
      fs.writeFileSync(path.join(dir(4), `${tag}-${L.topic}-在线测验.md`), String(md || ''), 'utf8');
      const n = (quizSet?.questions || quizSet?.items || []).length;
      log(`  ✓ ④ 测验：${n || '?'} 题 → md`);
      mark(L.ln, 'quiz', `${n}题`);
      ctx.lessonArtifacts.quiz = quizSet;
    } catch (e) { log(`  ✗ ④ 测验：${e.message}`); summary.errors.push(`${tag}测验:${e.message}`); mark(L.ln, 'quiz', e.message); }

    // ── ⑤ 课后作业（真实 handler）──
    try {
      const h = await withRetry(() => H['v2:homeworkGenerate'](null, { notebookId: NB, lessonNumber: L.ln, ...AUTH }), `${tag}作业`);
      if (!h.success) throw new Error(h.error);
      const hwSet = h.data?.homeworkSet || h.data?.homework || h.data;
      const ha = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'homework_set' && x.status !== 'deleted' && Number(x.metadata?.lessonNumber ?? x.content?.lessonMeta?.lessonNumber) === L.ln);
      if (ha && !ha.confirmed) db.updateArtifact(ha.id, { confirmed: true });
      await exportHomeworkWord({ homeworkSet: hwSet, meta: { lessonNumber: L.ln, topic: L.topic }, version: 'student', outputPath: path.join(dir(5), `${tag}-${L.topic}-课后作业-学生版.docx`) });
      await exportHomeworkWord({ homeworkSet: hwSet, meta: { lessonNumber: L.ln, topic: L.topic }, version: 'teacher', outputPath: path.join(dir(5), `${tag}-${L.topic}-课后作业-教师版.docx`) });
      log('  ✓ ⑤ 作业：学生版+教师版 Word');
      mark(L.ln, 'homework', 'ok');
      ctx.lessonArtifacts.homework = hwSet;
    } catch (e) { log(`  ✗ ⑤ 作业：${e.message}`); summary.errors.push(`${tag}作业:${e.message}`); mark(L.ln, 'homework', e.message); }

    // ── ⑥ 微课视频提示词（真实 handler）──
    try {
      const v = await withRetry(() => H['v2:generateMicroVideo'](null, { notebookId: NB, courseName: COURSE, videoTopic: L.topic, lessonNumber: L.ln, ...AUTH }), `${tag}微课`);
      if (!v.success) throw new Error(v.error);
      const mv = v.data?.microVideo || v.data;
      const va = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'video_prompt' && x.status !== 'deleted' && Number(x.metadata?.lessonNumber ?? x.content?.lessonNumber) === L.ln);
      if (va && !va.confirmed) db.updateArtifact(va.id, { confirmed: true });
      await exportMicroVideoWord({ microVideo: mv, outputPath: path.join(dir(6), `${tag}-${L.topic}-微课视频方案.docx`), courseName: COURSE, lessonNumber: L.ln, videoTopic: L.topic });
      log(`  ✓ ⑥ 微课：${(mv?.storyboard || mv?.shots || []).length || '?'} 分镜 → Word`);
      mark(L.ln, 'video', 'ok');
      ctx.lessonArtifacts.video = mv;
    } catch (e) { log(`  ✗ ⑥ 微课：${e.message}`); summary.errors.push(`${tag}微课:${e.message}`); mark(L.ln, 'video', e.message); }

    perLesson.push({ lessonNumber: L.ln, topic: L.topic, ...ctx.lessonArtifacts });
  }

  // ── ⑦ 教学实施报告（2 节合并 · 真实 handler 勾选两节）──
  try {
    log('\n⑦ 教学实施报告（2 节合并）…');
    const r = await withRetry(() => H['v2:generateReport'](null, {
      notebookId: NB, lessonNumbers: [1, 2], selectedLessons: [1, 2], ...AUTH,
    }), '合并报告');
    if (!r.success) throw new Error(r.error);
    const report = r.data?.report || r.data;
    const ra = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'implementation_report' && x.status !== 'deleted');
    if (ra && !ra.confirmed) db.updateArtifact(ra.id, { confirmed: true });
    await exportReportWord({ report, outputPath: path.join(dir(7), '教学实施报告-第1+2节合并.docx') });
    log('  ✓ ⑦ 报告：2 节合并 → Word');
    summary.report = 'ok';
  } catch (e) { log(`  ✗ ⑦ 报告：${e.message}`); summary.errors.push(`报告:${e.message}`); summary.report = e.message; }

  summary.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, '_测试汇总.json'), JSON.stringify(summary, null, 2));
  log(`\n═══ 全流程结束 · 错误 ${summary.errors.length} 项 · 汇总 → ${path.join(OUT, '_测试汇总.json')} ═══`);
}

main().catch((e) => { console.error('[lyu0613] 致命错误：', e); process.exit(1); });
