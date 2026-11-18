require('../ark-direct-authorization')('v450-ch2-batch-2to8.js');
'use strict';
/**
 * v450-ch2-batch-2to8.js — 机器视觉第2章 · 阶段②-⑧ 批量真测（2026-07-13 v4.5.0 版本测试）
 *
 * 前提：阶段① 已在装机版 UI 真手点完成（进度表已确认，notebook 已存在）。
 * 路线：假 ipcMain 跑真实 handlers + 真豆包 API + 真 seedream 配图，全部写真实 DB
 *   ——跑完后在装机版前端逐阶段打开真产物录第二段演示（用户拍板方案）。
 * 并行原则：阶段为主序（先做完所有节的设计 → 所有节 PPT → …），对齐"多节批量"哲学。
 *
 * ⚠ 运行前必须关闭 Electron（JSON DB 不能两端互写）。
 * 输出：C:\Users\Zhaol\Desktop\v4.5.0版本测试集\_产物暂存\（质检后分拣进 合格素材/）
 */

const fs = require('fs');
const path = require('path');

const R = (p) => require(path.resolve(__dirname, '../../', p));
const DatabaseManager = R('src/main/database/db-simple');
const { ImageGeneratorService } = R('src/main/services/image-generator.service');
const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
const { exportDesignWord } = R('src/main/export/design-word');
const { exportCoursePpt } = R('src/main/export/ppt');
const { exportLectureWord } = R('src/main/export/word');
const { buildQuizClassroomHtml } = R('src/main/export/quiz-classroom-html');
const { exportHomeworkWord } = R('src/main/export/homework-word');
const { exportMicroVideoWord } = R('src/main/export/micro-video-word');
const { exportReportWord } = R('src/main/export/report-export');
const { ArkCourseClient } = R('src/main/api/ark-course-client');

const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const OUT = 'C:/Users/Zhaol/Desktop/v4.5.0版本测试集/_产物暂存';
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const TEXT_EP = 'ep-20260429110329-cgh4p';
const COURSE = '机器视觉技术（第2章·光学与成像基础）';
const CH2_MD = 'C:/Users/Zhaol/Desktop/王院项目素材15112024/教材素材/机器视觉教材改编09112025/新教材正文/第2章_光学与成像基础.md';

// 5 节课（与已确认进度表严格一致；理论/实训拆分按授课方式）
const LESSONS = [
  { ln: 1, topic: '针孔成像与透镜成像·工业光源四大金刚', secs: ['2.1', '2.2'], theoryHours: 2, practiceHours: 0 },
  { ln: 2, topic: '明暗场与光源颜色·镜头焦距选型与三角平衡', secs: ['2.2', '2.3'], theoryHours: 2, practiceHours: 0 },
  { ln: 3, topic: '工业相机与传感器·实训三相机参数实操', secs: ['2.4', '2.7'], theoryHours: 1, practiceHours: 1 },
  { ln: 4, topic: '实训一·四种光源打光对比实验', secs: ['2.5'], theoryHours: 0, practiceHours: 2 },
  { ln: 5, topic: '实训二·镜头选型计算器', secs: ['2.6'], theoryHours: 0, practiceHours: 2 },
];

const DIRS = ['2_教学设计', '3_教学课件PPT', '4_课堂讲稿', '5_在线测验', '6_课后作业', '7_微课视频', '8_教学实施报告'];
const dir = (n) => path.join(OUT, DIRS[n - 2]);
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BURST_RE = /burst|繁忙|slow down|rate limit|429|protection|系统已自动重试|TIMEOUT|超时/i;
const BACKOFFS = [20000, 45000, 90000, 180000, 300000];
async function withRetry(fn, label, max = 5) {
  let lastErr = '';
  for (let i = 1; i <= max; i++) {
    try {
      const r = await fn();
      if (r && r.success === false && BURST_RE.test(String(r.error || ''))) { lastErr = r.error; }
      else return r;
    } catch (e) {
      lastErr = e.message;
      if (!BURST_RE.test(lastErr) && i >= 2) throw e;
    }
    const wait = BACKOFFS[Math.min(i - 1, BACKOFFS.length - 1)];
    log(`  ⏳ ${label} 第${i}次受阻(${String(lastErr).slice(0, 60)})，退避 ${wait / 1000}s`);
    await sleep(wait);
  }
  throw new Error(`${label} 重试耗尽：${lastErr}`);
}

// 第2章正文按小节切片（讲稿参考素材用）
function chapterSlices() {
  const txt = fs.readFileSync(CH2_MD, 'utf8');
  const parts = txt.split(/\n(?=#{2,3}\s*2\.\d)/);
  const bySec = {};
  for (const p of parts) {
    const m = p.match(/^#{2,3}\s*(2\.\d)/);
    if (m) bySec[m[1]] = (bySec[m[1]] || '') + p;
  }
  return (secs) => secs.map((s) => bySec[s] || '').join('\n\n').slice(0, 9000) || txt.slice(0, 9000);
}

function loadHandlers(db) {
  const H = {};
  const fakeIpc = { handle: (name, fn) => { H[name] = fn; } };
  const deps = { db, mainWindow: null, ensureNotebookWorkspaceState: (n) => n, syncWorkflowStageAvailability: () => {} };
  const getDeps = () => deps;
  for (const mod of ['design', 'lesson', 'quiz', 'homework', 'micro-video', 'report']) {
    const m = R(`src/main/ipc/v2/${mod}.handlers.js`);
    (m.register || m)(fakeIpc, getDeps);
  }
  return H;
}

const AUTH = { provider: 'ark', apiKey: API_KEY, endpointId: TEXT_EP, textEndpointId: TEXT_EP };
const summary = { startedAt: new Date().toISOString(), notebookId: null, stages: {}, errors: [] };
const mark = (stage, ln, v) => { (summary.stages[stage] = summary.stages[stage] || {})[`L${ln}`] = v; };

async function main() {
  DIRS.forEach((d) => fs.mkdirSync(path.join(OUT, d), { recursive: true }));
  const db = new DatabaseManager();
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  if (!fs.existsSync(db.dbPath)) throw new Error('找不到真实 DB');

  // 定位阶段① UI 建好的笔记本
  const raw = JSON.parse(fs.readFileSync(db.dbPath, 'utf8'));
  const nbRow = (raw.notebooks || []).filter((n) => String(n.name || '').startsWith('机器视觉技术')).sort((a, b) => b.id - a.id)[0];
  if (!nbRow) throw new Error('找不到「机器视觉技术」笔记本——先完成阶段① UI 测试');
  const NB = Number(nbRow.id);
  const nb = db.getNotebookById(NB);
  const hasSched = (db.listArtifacts({ notebookId: NB }) || []).some((a) => a.type === 'schedule_table' && a.confirmed);
  if (!hasSched) throw new Error('进度表未确认');
  log(`✓ 目标笔记本 id=${NB}「${nb.name}」（进度表已确认）`);
  summary.notebookId = NB;

  const H = loadHandlers(db);
  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  const imgSvc = new ImageGeneratorService(db, { getPath: () => USER_DATA });
  const slice = chapterSlices();
  const designs = {}, pagesByLn = {}, scriptsByLn = {};

  // ══ 阶段② 教学设计 ×5（批量：先做完所有节）══
  log('\n══ 阶段② 教学设计 ×5（批量）══');
  for (const L of LESSONS) {
    try {
      const r = await withRetry(() => H['v2:generateDesign'](null, {
        notebookId: NB, courseName: COURSE,
        lessonMeta: { lessonNumber: L.ln, topic: L.topic, totalHours: 2, theoryHours: L.theoryHours, practiceHours: L.practiceHours },
        ...AUTH,
      }), `L${L.ln}设计`);
      if (!r.success) throw new Error(r.error);
      designs[L.ln] = r.data?.design || r.data?.product || r.data;
      const aid = r.data?.artifactId;
      if (aid) db.updateArtifact(aid, { confirmed: true, status: 'generated' });
      await exportDesignWord({ courseName: COURSE, design: designs[L.ln], outputPath: path.join(dir(2), `第${L.ln}节-${L.topic}-教学设计.docx`) });
      log(`  ✓ ② L${L.ln} 设计 + Word（artifact ${aid}）`);
      mark('design', L.ln, 'ok');
    } catch (e) { log(`  ✗ ② L${L.ln}：${e.message}`); summary.errors.push(`L${L.ln}设计:${e.message}`); mark('design', L.ln, e.message); }
  }

  // ══ 阶段③ 教学课件 ×5（规划→真配图→落库→pptx，走导出门禁）══
  log('\n══ 阶段③ 教学课件 ×5（批量+真配图）══');
  for (const L of LESSONS) {
    if (!designs[L.ln]) { log(`  ⸚ ③ L${L.ln} 无设计，跳过`); mark('ppt', L.ln, 'skip:无设计'); continue; }
    try {
      const lessonMeta = { lessonNumber: L.ln, topic: L.topic, totalHours: 2, theoryHours: L.theoryHours, practiceHours: L.practiceHours };
      const plan = await withRetry(() => generatePptPlanV2({
        aiClient, designContent: designs[L.ln], lessonMeta, courseName: COURSE, totalHours: 2, concurrency: 1,
        minutesPerHour: Number(nb.minutesPerHour) || 45,
      }), `L${L.ln}PPT规划`);
      const pages = plan.pages || [];
      log(`  · ③ L${L.ln} 规划 ${pages.length} 页，配图中…`);
      let done = 0;
      for (const p of pages) {
        if (!p || p.needImage === false || !String(p.imagePrompt || '').trim()) continue;
        try {
          const g = await withRetry(() => imgSvc.generateImage({
            promptFinal: String(p.imagePrompt).trim(), model: 'seedream', sceneType: 'generic',
            notebookId: NB, taskId: `v450ch2-${NB}-${L.ln}-${p.pageNumber}`, size: '2560x1440',
          }), `L${L.ln}P${p.pageNumber}图`, 3);
          if (g && g.imagePath) {
            p.imagePath = g.imagePath; done += 1;
            db.createArtifact({
              notebookId: NB, type: 'ppt_page_image', stage: 'ppt',
              title: `PPT页图-第${p.pageNumber}页-${p.title || ''}`,
              content: { pageId: String(p.id || `ppt-page-${p.pageNumber}`), pageNumber: Number(p.pageNumber) || 0, lessonNumber: L.ln, title: p.title || '', imagePrompt: p.imagePrompt, imagePath: g.imagePath, imageUrl: g.imageUrl || '', imageModel: 'seedream' },
              format: 'json', status: 'generated', confirmed: false, storagePath: g.imagePath, previewText: p.title || '',
            });
          }
        } catch (e) { log(`    ✗ L${L.ln}P${p.pageNumber} 图：${String(e.message).slice(0, 60)}`); }
        await sleep(1500);
      }
      db.createArtifact({
        notebookId: NB, type: 'ppt_outline', stage: 'ppt',
        title: `PPT页级框架 · 第${L.ln}节「${L.topic}」（2学时）`,
        content: { templateKey: '', pages, pptPages: pages },
        format: 'json', status: 'generated', confirmed: true,
        metadata: { lessonNumber: L.ln, topic: L.topic, lessonTopic: L.topic, theoryHours: L.theoryHours, practiceHours: L.practiceHours, lessonContext: { lessonNumber: L.ln, topic: L.topic, totalHours: 2, theoryHours: L.theoryHours, practiceHours: L.practiceHours } },
      });
      const pptxPath = path.join(dir(3), `第${L.ln}节-${L.topic}-${pages.length}页.pptx`);
      await exportCoursePpt({ notebook: nb, framework: null, modules: [], pptPages: pages, outputPath: pptxPath });
      log(`  ✓ ③ L${L.ln}：${pages.length}页/带图${done} → ${path.basename(pptxPath)}（${Math.round(fs.statSync(pptxPath).size / 1024)}KB）`);
      mark('ppt', L.ln, `${pages.length}页/图${done}`);
      pagesByLn[L.ln] = pages;
    } catch (e) { log(`  ✗ ③ L${L.ln}：${e.message}`); summary.errors.push(`L${L.ln}课件:${e.message}`); mark('ppt', L.ln, e.message); }
  }

  // ══ 阶段④ 课堂讲稿 ×5（草稿→正式稿，参考=第2章正文对应小节）══
  log('\n══ 阶段④ 课堂讲稿 ×5（批量）══');
  for (const L of LESSONS) {
    try {
      const lessonMeta = { lessonNumber: L.ln, topic: L.topic, totalHours: 2, theoryHours: L.theoryHours, practiceHours: L.practiceHours };
      const d = await withRetry(() => H['v2:lessonGenerateDraft'](null, {
        notebookId: NB, lessonMeta,
        referenceMaterials: [{ name: `第2章正文·${L.secs.join('+')}`, content: slice(L.secs) }], ...AUTH,
      }), `L${L.ln}讲稿草稿`);
      if (!d.success) throw new Error(d.error);
      const draft = String(d.data?.draftScript || '').trim();
      const f = await withRetry(() => H['v2:lessonGenerateFormal'](null, { notebookId: NB, priorDraft: draft, lessonMeta, ...AUTH }), `L${L.ln}正式稿`);
      if (!f.success) throw new Error(f.error);
      const finalScript = String(f.data?.finalScript || f.data?.script || '').trim() || draft;
      const a = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'lecture_final' && Number(x.metadata?.lessonNumber) === L.ln && x.status !== 'deleted');
      if (a) { if (!a.confirmed) db.updateArtifact(a.id, { confirmed: true }); }
      else db.createArtifact({ notebookId: NB, type: 'lecture_final', stage: 'lecture', title: `正式讲稿 · 第${L.ln}节「${L.topic}」`, content: { finalScript, lessonMeta }, format: 'markdown', status: 'generated', confirmed: true, metadata: { lessonNumber: L.ln, topic: L.topic, theoryHours: L.theoryHours, practiceHours: L.practiceHours } });
      await exportLectureWord({ notebook: nb, lectureTitle: `${COURSE}·第${L.ln}节·${L.topic}`, lectureScript: finalScript, mergeReport: null, outputPath: path.join(dir(4), `第${L.ln}节-${L.topic}-课堂讲稿.docx`) });
      log(`  ✓ ④ L${L.ln}：正式稿 ${finalScript.length} 字 → Word`);
      mark('lecture', L.ln, `${finalScript.length}字`);
      scriptsByLn[L.ln] = finalScript;
    } catch (e) { log(`  ✗ ④ L${L.ln}：${e.message}`); summary.errors.push(`L${L.ln}讲稿:${e.message}`); mark('lecture', L.ln, e.message); }
  }

  // ══ 阶段⑤ 在线测验 ×5 ══
  log('\n══ 阶段⑤ 在线测验 ×5（批量）══');
  for (const L of LESSONS) {
    try {
      const q = await withRetry(() => H['v2:quizGenerate'](null, { notebookId: NB, lessonNumber: L.ln, ...AUTH }), `L${L.ln}测验`);
      if (!q.success) throw new Error(q.error);
      const quizSet = q.data?.quizSet || q.data?.quiz || q.data;
      const qa = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'quiz_set' && x.status !== 'deleted' && Number(x.metadata?.lessonNumber ?? x.content?.lessonMeta?.lessonNumber) === L.ln);
      if (qa && !qa.confirmed) db.updateArtifact(qa.id, { confirmed: true });
      fs.writeFileSync(path.join(dir(5), `第${L.ln}节-${L.topic}-课堂测验.html`), buildQuizClassroomHtml({ courseName: COURSE, lessonNumber: L.ln, topic: L.topic, quizSet }), 'utf8');
      log(`  ✓ ⑤ L${L.ln}：${(quizSet?.questions || []).length} 题 → 互动 HTML`);
      mark('quiz', L.ln, `${(quizSet?.questions || []).length}题`);
    } catch (e) { log(`  ✗ ⑤ L${L.ln}：${e.message}`); summary.errors.push(`L${L.ln}测验:${e.message}`); mark('quiz', L.ln, e.message); }
  }

  // ══ 阶段⑥ 课后作业 ×5 ══
  log('\n══ 阶段⑥ 课后作业 ×5（批量）══');
  for (const L of LESSONS) {
    try {
      const h = await withRetry(() => H['v2:homeworkGenerate'](null, { notebookId: NB, lessonNumber: L.ln, ...AUTH }), `L${L.ln}作业`);
      if (!h.success) throw new Error(h.error);
      const hwSet = h.data?.homeworkSet || h.data?.homework || h.data;
      const ha = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'homework_set' && x.status !== 'deleted' && Number(x.metadata?.lessonNumber ?? x.content?.lessonMeta?.lessonNumber) === L.ln);
      if (ha && !ha.confirmed) db.updateArtifact(ha.id, { confirmed: true });
      await exportHomeworkWord({ homeworkSet: hwSet, meta: { courseName: COURSE, lessonNumber: L.ln, topic: L.topic }, version: 'student', outputPath: path.join(dir(6), `第${L.ln}节-作业-学生版.docx`) });
      await exportHomeworkWord({ homeworkSet: hwSet, meta: { courseName: COURSE, lessonNumber: L.ln, topic: L.topic }, version: 'teacher', outputPath: path.join(dir(6), `第${L.ln}节-作业-教师版.docx`) });
      log(`  ✓ ⑥ L${L.ln}：学生版+教师版 Word`);
      mark('homework', L.ln, 'ok');
    } catch (e) { log(`  ✗ ⑥ L${L.ln}：${e.message}`); summary.errors.push(`L${L.ln}作业:${e.message}`); mark('homework', L.ln, e.message); }
  }

  // ══ 阶段⑦ 微课视频 ×5 ══
  log('\n══ 阶段⑦ 微课视频 ×5（批量）══');
  for (const L of LESSONS) {
    try {
      const v = await withRetry(() => H['v2:generateMicroVideo'](null, { notebookId: NB, courseName: COURSE, videoTopic: L.topic, lessonNumber: L.ln, ...AUTH }), `L${L.ln}微课`);
      if (!v.success) throw new Error(v.error);
      const mv = v.data?.microVideo || v.data;
      const va = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'video_prompt' && x.status !== 'deleted' && Number(x.metadata?.lessonNumber ?? x.content?.lessonNumber) === L.ln);
      if (va && !va.confirmed) db.updateArtifact(va.id, { confirmed: true });
      await exportMicroVideoWord({ microVideo: mv, outputPath: path.join(dir(7), `第${L.ln}节-微课视频方案.docx`), courseName: COURSE, lessonNumber: L.ln, videoTopic: L.topic });
      log(`  ✓ ⑦ L${L.ln}：${(mv?.storyboard || mv?.shots || []).length || '?'} 分镜 → Word`);
      mark('video', L.ln, 'ok');
    } catch (e) { log(`  ✗ ⑦ L${L.ln}：${e.message}`); summary.errors.push(`L${L.ln}微课:${e.message}`); mark('video', L.ln, e.message); }
  }

  // ══ 阶段⑧ 教学实施报告（5 节合并）══
  log('\n══ 阶段⑧ 教学实施报告（5 节合并）══');
  try {
    const r = await withRetry(() => H['v2:generateReport'](null, { notebookId: NB, lessonNumbers: [1, 2, 3, 4, 5], selectedLessons: [1, 2, 3, 4, 5], ...AUTH }), '合并报告');
    if (!r.success) throw new Error(r.error);
    const report = r.data?.report || r.data;
    const ra = (db.listArtifacts({ notebookId: NB }) || []).find((x) => x.type === 'implementation_report' && x.status !== 'deleted');
    if (ra && !ra.confirmed) db.updateArtifact(ra.id, { confirmed: true });
    await exportReportWord({ report, outputPath: path.join(dir(8), '教学实施报告-第1-5节合并.docx') });
    log('  ✓ ⑧ 报告：5 节合并 → Word');
    summary.stages.report = 'ok';
  } catch (e) { log(`  ✗ ⑧ 报告：${e.message}`); summary.errors.push(`报告:${e.message}`); summary.stages.report = e.message; }

  summary.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, '_批量测试汇总.json'), JSON.stringify(summary, null, 2));
  log(`\n═══ ②-⑧ 批量结束 · 错误 ${summary.errors.length} 项 ═══`);
}
main().catch((e) => { console.error(e); process.exit(1); });
