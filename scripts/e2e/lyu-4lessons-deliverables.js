require('../ark-direct-authorization')('lyu-4lessons-deliverables.js');
/**
 * lyu-4lessons-deliverables.js — 吕老师 4 节真实正式稿 · 并行生成测验+作业 · 输出可检查成品
 *
 * 验证 2026-05-31 两轮老师反馈在 4 个真实素材上是否跑通：
 *   ① 文件名"第7-10节·主题"被正确识别（不再错位到第1-4节）
 *   ② 测验 3-5 题、以讲稿核心内容为依据
 *   ③ 课后作业能生成、能导出 Word（学生版/教师版）
 *
 * 输出（供老师检查质量）：C:\Users\Zhaol\Desktop\吕老师4节-测验作业核验\
 *   第N节-课堂测验.html / 第N节-作业-学生版.docx / 第N节-作业-教师版.docx
 *
 * ⚠ 真实豆包 API 调用（8 次：4 节 × 测验+作业）。Ark Key 用内置默认。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { ArkCourseClient } = require(path.resolve(__dirname, '../../src/main/api/ark-course-client'));
const { parseLessonMetaFromFilename } = require(path.resolve(__dirname, '../../src/main/services/lecture-importer.service'));
const { generateQuizFromPpt, resolveQuizCount } = require(path.resolve(__dirname, '../../src/main/services/quiz.service'));
const { generateHomeworkFromLecture } = require(path.resolve(__dirname, '../../src/main/services/homework.service'));
const { buildQuizClassroomHtml } = require(path.resolve(__dirname, '../../src/main/export/quiz-classroom-html'));
const { exportHomeworkWord } = require(path.resolve(__dirname, '../../src/main/export/homework-word'));

const SRC_DIR = 'C:/Users/Zhaol/Desktop/吕老师素材-解压/教学讲稿/教学讲稿';
const FILES = [
  '服装产品传播-讲稿-第 7 节·门店陈列传播核心逻辑.docx',
  '服装产品传播-讲稿-第 8 节·服装快闪店与市集.docx',
  '服装产品传播-讲稿-第 9 节·三元聚焦——从大观园到网红店.docx',
  '服装产品传播-讲稿-第 10 节·快闪店陈列设计方案.docx',
];
const OUT_DIR = 'C:/Users/Zhaol/Desktop/吕老师4节-测验作业核验';
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const ENDPOINT = 'ep-m-20260327105914-k629s';
const COURSE = '服装产品传播';

// 把讲稿正文切成"页"，给出题/作业当 pptPages（标题取每段首句）
function scriptToPages(script) {
  const blocks = String(script).split(/\n{2,}/).map((s) => s.trim()).filter((s) => s.length > 20);
  const pages = [];
  let buf = '';
  for (const b of blocks) {
    buf += (buf ? '\n' : '') + b;
    if (buf.length >= 280) { pages.push(buf); buf = ''; }
  }
  if (buf) pages.push(buf);
  return pages.map((s, i) => ({
    pageNumber: i + 1,
    title: (s.replace(/^[#*\s]+/, '').split(/[。\n·]/)[0] || `第${i + 1}页`).slice(0, 30),
    keyContent: [s.slice(0, 320)],
    speakerNotes: '',
  }));
}

async function processLesson(aiClient, file) {
  const lm = parseLessonMetaFromFilename(file);
  const mammoth = require('mammoth');
  const { value: script } = await mammoth.extractRawText({ path: path.join(SRC_DIR, file) });
  const pptPages = scriptToPages(script);
  const lessonMeta = { lessonNumber: lm.lessonNumber, topic: lm.topic, chapter: '', theoryHours: 0, practiceHours: 0 };
  const pred = resolveQuizCount(lessonMeta, {});

  const [quizRes, hwRes] = await Promise.all([
    generateQuizFromPpt({ aiClient, lessonMeta, pptPages, lectureScript: script }).catch((e) => ({ success: false, error: e.message })),
    generateHomeworkFromLecture({ aiClient, lessonMeta, pptPages, lectureScript: script }).catch((e) => ({ success: false, error: e.message })),
  ]);

  const quizSet = quizRes.success ? (quizRes.quizSet || quizRes.data?.product) : null;
  const homeworkSet = hwRes.success ? (hwRes.homeworkSet || hwRes.data?.product) : null;
  const meta = { courseName: COURSE, lessonNumber: lm.lessonNumber, topic: lm.topic };

  // 落成品
  if (quizSet?.questions?.length) {
    fs.writeFileSync(path.join(OUT_DIR, `第${lm.lessonNumber}节-课堂测验.html`),
      buildQuizClassroomHtml({ courseName: COURSE, lessonNumber: lm.lessonNumber, topic: lm.topic, quizSet }));
  }
  if (homeworkSet?.tasks?.length) {
    await exportHomeworkWord({ homeworkSet, meta, version: 'student', outputPath: path.join(OUT_DIR, `第${lm.lessonNumber}节-作业-学生版.docx`) });
    await exportHomeworkWord({ homeworkSet, meta, version: 'teacher', outputPath: path.join(OUT_DIR, `第${lm.lessonNumber}节-作业-教师版.docx`) });
  }

  return {
    file, lessonNumber: lm.lessonNumber, topic: lm.topic, scriptChars: script.length, pages: pptPages.length,
    predicted: pred.totalQuestions,
    quizCount: quizSet?.questions?.length || 0,
    quizTypes: quizSet ? quizSet.questions.reduce((m, q) => (m[q.type] = (m[q.type] || 0) + 1, m), {}) : {},
    quizError: quizRes.success ? null : quizRes.error,
    hwCount: homeworkSet?.tasks?.length || 0,
    hwError: hwRes.success ? null : hwRes.error,
  };
}

(async () => {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log('═══ 吕老师 4 节真实正式稿 · 并行测验+作业核验 ═══\n');
  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: ENDPOINT });
  const t0 = Date.now();
  // 4 节并行（每节内部 测验+作业 也并行 → 共 8 个真实调用）
  const results = await Promise.all(FILES.map((f) => processLesson(aiClient, f).catch((e) => ({ file: f, fatal: e.message }))));
  console.log(`（总耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s）\n`);

  for (const r of results) {
    console.log(`── 第${r.lessonNumber}节 · ${r.topic} ──`);
    if (r.fatal) { console.log(`  ❌ 异常：${r.fatal}\n`); continue; }
    console.log(`  讲稿 ${r.scriptChars} 字 · 切 ${r.pages} 页 · 预期题量 ${r.predicted}`);
    console.log(`  测验：${r.quizError ? '❌ ' + r.quizError : `${r.quizCount} 题 ${r.quizCount >= 3 && r.quizCount <= 5 ? '✅(3-5)' : '⚠'} · ${Object.entries(r.quizTypes).map(([t, n]) => t + '×' + n).join(' ')}`}`);
    console.log(`  作业：${r.hwError ? '❌ ' + r.hwError : `${r.hwCount} 项 ${r.hwCount > 0 ? '✅' : '⚠'}`}`);
    console.log('');
  }
  console.log(`📁 成品已输出：${OUT_DIR}`);
  fs.writeFileSync(path.join(OUT_DIR, '_核验摘要.json'), JSON.stringify(results, null, 2));
})();
