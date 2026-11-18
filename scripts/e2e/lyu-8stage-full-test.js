require('../ark-direct-authorization')('lyu-8stage-full-test.js');
/**
 * lyu-8stage-full-test.js — 充当吕老师：用真实课标 + 3 个真实讲稿素材，真实跑通 8 个阶段，
 *   每阶段输出成可审质量的文件。⚠ 大量真实豆包 API 调用（不计时间，只看质量）。
 *
 * 8 阶段：① 教学进度表 ② 教学设计 ③ 教学课件 ④ 课堂讲稿 ⑤ 在线测验 ⑥ 课后作业 ⑦ 微课视频 ⑧ 教学实施报告
 * 输出：C:\Users\Zhaol\Desktop\驭课_8阶段全流程测试_吕老师\
 */
'use strict';
const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const { ArkCourseClient } = require(path.resolve(__dirname, '../../src/main/api/ark-course-client'));
const schedSvc = require(path.resolve(__dirname, '../../src/main/services/schedule.service'));
const designSvc = require(path.resolve(__dirname, '../../src/main/services/design.service'));
const { generatePptPlan } = require(path.resolve(__dirname, '../../src/main/script/ppt-plan-generator'));
const { generateQuizFromPpt } = require(path.resolve(__dirname, '../../src/main/services/quiz.service'));
const { generateHomeworkFromLecture } = require(path.resolve(__dirname, '../../src/main/services/homework.service'));
const microSvc = require(path.resolve(__dirname, '../../src/main/services/micro-video.service'));
const reportSvc = require(path.resolve(__dirname, '../../src/main/services/report.service'));
const { parseLessonMetaFromScript } = require(path.resolve(__dirname, '../../src/main/services/lecture-importer.service'));
const { exportScheduleWord } = require(path.resolve(__dirname, '../../src/main/export/schedule-word'));
const { exportDesignWord } = require(path.resolve(__dirname, '../../src/main/export/design-word'));
const { exportMicroVideoWord } = require(path.resolve(__dirname, '../../src/main/export/micro-video-word'));
const { exportHomeworkWord } = require(path.resolve(__dirname, '../../src/main/export/homework-word'));
const { buildQuizClassroomHtml } = require(path.resolve(__dirname, '../../src/main/export/quiz-classroom-html'));
const { exportReportWord, exportReportHtml } = require(path.resolve(__dirname, '../../src/main/export/report-export'));
const { exportLectureWord } = require(path.resolve(__dirname, '../../src/main/export/word'));

const STD = 'C:/Users/Zhaol/Desktop/服装产品传播_课程标准_2026年5月更新测试稿件001.docx';
const SCRIPTS_DIR = 'C:/Users/Zhaol/Desktop/吕老师素材-解压/教学讲稿/教学讲稿';
const LESSON_FILES = [
  '服装产品传播-讲稿-第 7 节·门店陈列传播核心逻辑.docx',
  '服装产品传播-讲稿-第 8 节·服装快闪店与市集.docx',
  '服装产品传播-讲稿-第 9 节·三元聚焦——从大观园到网红店.docx',
];
const OUT = 'C:/Users/Zhaol/Desktop/驭课_8阶段全流程测试_吕老师';
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const ENDPOINT = 'ep-m-20260327105914-k629s';
const COURSE = '服装产品传播';

const DIRS = ['1_教学进度表', '2_教学设计', '3_教学课件', '4_课堂讲稿', '5_在线测验', '6_课后作业', '7_微课视频', '8_教学实施报告'];
function dir(n) { return path.join(OUT, DIRS[n - 1]); }
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

function scriptToPages(script) {
  const blocks = String(script).split(/\n{2,}/).map((s) => s.trim()).filter((s) => s.length > 20);
  const pages = []; let buf = '';
  for (const b of blocks) { buf += (buf ? '\n' : '') + b; if (buf.length >= 280) { pages.push(buf); buf = ''; } }
  if (buf) pages.push(buf);
  return pages.map((s, i) => ({ pageNumber: i + 1, title: (String(s).replace(/^[#*\s]+/, '').split(/[。\n·]/)[0] || `第${i + 1}页`).slice(0, 30), keyContent: [String(s).slice(0, 320)], speakerNotes: '' }));
}
function pptPlanToHtml(courseName, lessonNo, topic, pages) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = (pages || []).map((p) => `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;margin-bottom:10px"><div style="font-weight:700;color:#1e3a5f">P${p.pageNumber} 《${esc(p.title || '')}》</div>${Array.isArray(p.keyContent) && p.keyContent.length ? '<ul style="margin:6px 0 0 18px;line-height:1.7">' + p.keyContent.map((k) => '<li>' + esc(k) + '</li>').join('') + '</ul>' : ''}${p.speakerNotes ? '<div style="margin-top:6px;color:#64748b;font-size:13px">讲者备注：' + esc(p.speakerNotes) + '</div>' : ''}</div>`).join('');
  return `<!DOCTYPE html><html><head><meta charset=utf-8><title>${esc(courseName)} 第${lessonNo}节 PPT 页面规划</title><style>body{font-family:'Microsoft YaHei',sans-serif;background:#f1f5f9;margin:0;padding:24px;color:#374151}.wrap{max-width:900px;margin:0 auto}h1{font-size:20px}</style></head><body><div class=wrap><h1>${esc(courseName)} · 第${lessonNo}节 · ${esc(topic)} —— PPT 页面规划（${(pages || []).length} 页）</h1>${rows}</div></body></html>`;
}

async function processLesson(aiClient, file, scheduleData) {
  const lm = parseLessonMetaFromScript((await mammoth.extractRawText({ path: path.join(SCRIPTS_DIR, file) })).value) || {};
  const { value: script } = await mammoth.extractRawText({ path: path.join(SCRIPTS_DIR, file) });
  const no = lm.lessonNumber || 0;
  const topic = lm.topic || COURSE;
  const lessonMeta = { lessonNumber: no, topic, chapter: '', theoryHours: 2, practiceHours: 2, totalHours: 4, minutesPerHour: 45 };
  const tag = `第${no}节`;
  log(`▶ ${tag}·${topic} 开始`);
  const out = { lessonNumber: no, topic };

  // ② 教学设计
  try {
    const r = await designSvc.generate({ aiClient, courseName: COURSE, lessonMeta, scheduleData, courseContext: { minutesPerHour: 45, totalHours: 4, theoryHours: 2, practiceHours: 2 }, notebook: { name: COURSE, totalHours: 72 } });
    if (r.success) { out.design = r.data.product || r.data.design; await exportDesignWord({ courseName: COURSE, design: out.design, outputPath: path.join(dir(2), `${tag}-教学设计.docx`) }); log(`  ✓ ${tag} 教学设计`); }
    else log(`  ✗ ${tag} 教学设计: ${r.error}`);
  } catch (e) { log(`  ✗ ${tag} 教学设计 异常: ${e.message}`); }

  // ③ 教学课件（PPT 页面规划）
  let pptPages = scriptToPages(script);
  try {
    const r = await generatePptPlan({ aiClient, courseName: COURSE, lectureScript: script, totalHours: 4 });
    if (r && Array.isArray(r.pages) && r.pages.length) { pptPages = r.pages; out.ppt = { pages: r.pages }; }
    fs.writeFileSync(path.join(dir(3), `${tag}-PPT页面规划.html`), pptPlanToHtml(COURSE, no, topic, pptPages));
    log(`  ✓ ${tag} 教学课件(${pptPages.length}页)`);
  } catch (e) { fs.writeFileSync(path.join(dir(3), `${tag}-PPT页面规划.html`), pptPlanToHtml(COURSE, no, topic, pptPages)); log(`  ⚠ ${tag} PPT规划用讲稿切页兜底: ${e.message}`); }

  // ④ 课堂讲稿（真实素材）
  try { await exportLectureWord({ notebook: { name: COURSE }, lectureTitle: `第${no}节·${topic}`, lectureScript: script, mergeReport: null, outputPath: path.join(dir(4), `${tag}-课堂讲稿.docx`) }); log(`  ✓ ${tag} 课堂讲稿`); }
  catch (e) { fs.writeFileSync(path.join(dir(4), `${tag}-课堂讲稿.txt`), script); log(`  ⚠ ${tag} 讲稿Word失败,存txt: ${e.message}`); }

  // ⑤ 在线测验
  try {
    const r = await generateQuizFromPpt({ aiClient, lessonMeta, pptPages, lectureScript: script });
    if (r.success) { out.quiz = r.quizSet || r.data?.product; fs.writeFileSync(path.join(dir(5), `${tag}-课堂互动测验.html`), buildQuizClassroomHtml({ courseName: COURSE, lessonNumber: no, topic, quizSet: out.quiz })); log(`  ✓ ${tag} 在线测验(${out.quiz.questions.length}题)`); }
    else log(`  ✗ ${tag} 在线测验: ${r.error}`);
  } catch (e) { log(`  ✗ ${tag} 在线测验 异常: ${e.message}`); }

  // ⑥ 课后作业
  try {
    const r = await generateHomeworkFromLecture({ aiClient, lessonMeta, pptPages, lectureScript: script });
    if (r.success) { out.homework = r.homeworkSet || r.data?.product; const meta = { courseName: COURSE, lessonNumber: no, topic };
      await exportHomeworkWord({ homeworkSet: out.homework, meta, version: 'student', outputPath: path.join(dir(6), `${tag}-作业-学生版.docx`) });
      await exportHomeworkWord({ homeworkSet: out.homework, meta, version: 'teacher', outputPath: path.join(dir(6), `${tag}-作业-教师版.docx`) });
      log(`  ✓ ${tag} 课后作业(${out.homework.tasks.length}项)`); }
    else log(`  ✗ ${tag} 课后作业: ${r.error}`);
  } catch (e) { log(`  ✗ ${tag} 课后作业 异常: ${e.message}`); }

  // ⑦ 微课视频
  try {
    const r = await microSvc.generate({ aiClient, courseName: COURSE, videoTopic: topic, pptOutline: { pages: pptPages }, courseContext: { minutesPerHour: 45 } });
    if (r.success) { out.micro = r.data.product || r.data.microVideo; await exportMicroVideoWord({ microVideo: out.micro, outputPath: path.join(dir(7), `${tag}-微课视频方案.docx`), courseName: COURSE, lessonNumber: no, videoTopic: topic }); log(`  ✓ ${tag} 微课视频`); }
    else log(`  ✗ ${tag} 微课视频: ${r.error}`);
  } catch (e) { log(`  ✗ ${tag} 微课视频 异常: ${e.message}`); }

  log(`◀ ${tag} 完成`);
  return out;
}

(async () => {
  DIRS.forEach((d) => fs.mkdirSync(path.join(OUT, d), { recursive: true }));
  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: ENDPOINT });
  const t0 = Date.now();
  log('═══ 8 阶段全流程真实测试开始（充当吕老师）═══');

  // ① 教学进度表
  const stdText = (await mammoth.extractRawText({ path: STD })).value;
  log('① 教学进度表 生成中…');
  let scheduleData = null;
  try {
    const r = await schedSvc.generate({ aiClient, courseName: COURSE, courseContext: { teacher: '吕智嫔', school: '广州纺校', department: '服装系', semester: '2025-2026学年 第二学期', className: '23陈列与展示设计', totalHours: 72, hoursPerSession: 2, minutesPerHour: 45, courseGoal: stdText.slice(0, 6000) } });
    if (r.success) { scheduleData = r.data.schedule; fs.writeFileSync(path.join(dir(1), 'schedule.json'), JSON.stringify(scheduleData, null, 2));
      await exportScheduleWord({ schedule: scheduleData, outputPath: path.join(dir(1), '教学进度表.docx') });
      const chs = [...new Set((scheduleData.schedule || []).map((x) => x.chapter))];
      log(`✓ ① 教学进度表（${(scheduleData.schedule || []).length}行 · 章节 ${JSON.stringify(chs)}）`); }
    else log(`✗ ① 教学进度表: ${r.error}`);
  } catch (e) { log(`✗ ① 教学进度表 异常: ${e.message}`); }

  // ②~⑦ 三节并行
  log('②~⑦ 三节(第7/8/9节)并行：教学设计/课件/讲稿/测验/作业/微课…');
  const lessons = await Promise.all(LESSON_FILES.map((f) => processLesson(aiClient, f, scheduleData).catch((e) => ({ fatal: e.message, file: f }))));

  // ⑧ 教学实施报告（聚合 3 节）
  log('⑧ 教学实施报告 生成中（聚合 3 节产物）…');
  try {
    const lessonArtifacts = lessons.filter((l) => l && !l.fatal).map((l) => ({ designData: l.design, pptData: l.ppt, quizData: l.quiz, homeworkData: l.homework, microVideoData: l.micro, lessonNumber: l.lessonNumber, topic: l.topic }));
    const r = await reportSvc.generate({ aiClient, courseName: COURSE, scheduleData, lessonArtifacts, courseContext: { teacher: '吕智嫔', school: '广州纺校', totalHours: 72 } });
    if (r.success) { const report = r.data.product || r.data.report;
      await exportReportWord({ report, outputPath: path.join(dir(8), '教学实施报告.docx') });
      exportReportHtml({ report, outputPath: path.join(dir(8), '教学实施报告.html') });
      log('✓ ⑧ 教学实施报告'); }
    else log(`✗ ⑧ 教学实施报告: ${r.error}`);
  } catch (e) { log(`✗ ⑧ 教学实施报告 异常: ${e.message}`); }

  // 摘要
  const summary = [
    `# 驭课 8 阶段全流程真实测试 · 充当吕老师`, '',
    `课程：${COURSE} · 72 学时 · 选 3 节（第7/8/9节）`,
    `素材：真实课程标准 + 真实讲稿 3 份 · 真实豆包生成`,
    `耗时：${((Date.now() - t0) / 60000).toFixed(1)} 分钟`, '',
    `## 各阶段产物（见同目录子文件夹）`,
    `① 教学进度表/ —— 教学进度表.docx + schedule.json`,
    `② 教学设计/ —— 第7/8/9节 各一份 .docx`,
    `③ 教学课件/ —— 第7/8/9节 PPT 页面规划 .html`,
    `④ 课堂讲稿/ —— 第7/8/9节 讲稿 .docx`,
    `⑤ 在线测验/ —— 第7/8/9节 课堂互动测验 .html`,
    `⑥ 课后作业/ —— 第7/8/9节 学生版+教师版 .docx`,
    `⑦ 微课视频/ —— 第7/8/9节 微课方案 .docx`,
    `⑧ 教学实施报告/ —— 教学实施报告 .docx + .html`,
  ].join('\n');
  fs.writeFileSync(path.join(OUT, '_测试摘要.md'), summary);
  log(`═══ 全部完成 · 耗时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟 · 输出：${OUT} ═══`);
})();
