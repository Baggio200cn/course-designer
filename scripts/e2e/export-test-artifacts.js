/**
 * e2e-export-artifacts.js — 把 E2E artifacts 导出为真实交付文件
 * 不输出 .md / .json
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PROJECT_DIR = 'C:/Users/Zhaol/Desktop/course-designer';
const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20';
const NOTEBOOK_NAME_SUBSTR = '端到端 4 节并行测试';

const { exportScheduleWord } = require(path.join(PROJECT_DIR, 'src/main/export/schedule-word'));
const { exportDesignWord } = require(path.join(PROJECT_DIR, 'src/main/export/design-word'));
const { exportCoursePpt } = require(path.join(PROJECT_DIR, 'src/main/export/ppt'));
const { exportLectureWord } = require(path.join(PROJECT_DIR, 'src/main/export/word'));
const { exportReportWord } = require(path.join(PROJECT_DIR, 'src/main/export/report-export'));

// === 通用 Word 导出（用于 quiz/homework/video） ===
// 从 PROJECT_DIR 上下文加载 docx（CJS 路径解析无法解析 ESM-only 模块，需相对 require）
process.chdir(PROJECT_DIR);
const docx = require('docx');
async function exportGenericWord(title, sections, outputPath) {
  const { Document, Packer, Paragraph, HeadingLevel, TextRun, AlignmentType } = docx;
  const children = [
    new Paragraph({
      text: title,
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
    }),
    new Paragraph({ text: '' }),
  ];
  sections.forEach(sec => {
    if (sec.heading) {
      children.push(new Paragraph({
        text: sec.heading,
        heading: sec.level || HeadingLevel.HEADING_1,
      }));
    }
    if (Array.isArray(sec.lines)) {
      sec.lines.forEach(line => {
        children.push(new Paragraph({
          children: [new TextRun({ text: line, font: 'Microsoft YaHei' })],
        }));
      });
    } else if (typeof sec.text === 'string') {
      children.push(new Paragraph({
        children: [new TextRun({ text: sec.text, font: 'Microsoft YaHei' })],
      }));
    }
  });
  const doc = new Document({
    creator: '驭课 Agent E2E Test',
    title,
    sections: [{ children }],
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(outputPath, buf);
}

// === Quiz 转 docx ===
async function exportQuizToDocx(quizSet, outputPath, lessonTitle) {
  const questions = quizSet.questions || [];
  const sections = [];
  sections.push({ heading: `${lessonTitle} · 在线测验（${questions.length} 题）`, level: 'Heading1' });
  questions.forEach((q, i) => {
    const lines = [];
    lines.push(`【${q.type || '题型未标'}】${i + 1}. ${q.stem || ''}（${q.points || 0} 分）`);
    if (Array.isArray(q.options)) {
      q.options.forEach((opt, j) => {
        const letter = String.fromCharCode(65 + j);
        lines.push(`   ${letter}. ${opt}`);
      });
    }
    if (q.answer) lines.push(`【答案】${q.answer}`);
    if (q.explanation) lines.push(`【解析】${q.explanation}`);
    lines.push('');
    sections.push({ lines });
  });
  await exportGenericWord(`${lessonTitle} · 在线测验`, sections, outputPath);
}

// === Homework 转 docx ===
async function exportHomeworkToDocx(homeworkSet, outputPath, lessonTitle) {
  const tasks = homeworkSet.tasks || [];
  const sections = [];
  sections.push({ heading: `${lessonTitle} · 课后作业（${tasks.length} 道）`, level: 'Heading1' });
  tasks.forEach((t, i) => {
    const lines = [];
    lines.push(`【作业 ${i + 1}】${t.title || '未命名作业'}`);
    if (t.objective) lines.push(`目标：${t.objective}`);
    if (t.requirements) lines.push(`要求：${Array.isArray(t.requirements) ? t.requirements.join('；') : t.requirements}`);
    if (t.steps) lines.push(`步骤：${Array.isArray(t.steps) ? t.steps.join(' → ') : t.steps}`);
    if (t.deliverables) lines.push(`交付物：${Array.isArray(t.deliverables) ? t.deliverables.join('；') : t.deliverables}`);
    if (t.rubric) {
      const r = typeof t.rubric === 'object' ? JSON.stringify(t.rubric, null, 2) : t.rubric;
      lines.push(`评分标准：${r}`);
    }
    if (t.referenceAnswer) lines.push(`参考答案：${t.referenceAnswer}`);
    lines.push('');
    sections.push({ lines });
  });
  await exportGenericWord(`${lessonTitle} · 课后作业`, sections, outputPath);
}

// === Video 转 docx ===
async function exportVideoToDocx(videoData, outputPath, lessonTitle) {
  const sections = [];
  sections.push({ heading: `${lessonTitle} · 微课视频方案`, level: 'Heading1' });
  if (videoData.script) sections.push({ heading: '脚本', lines: String(videoData.script).split('\n') });
  if (videoData.shotList) {
    sections.push({ heading: '分镜表', level: 'Heading2' });
    const shots = Array.isArray(videoData.shotList) ? videoData.shotList : [];
    shots.forEach((s, i) => {
      sections.push({ lines: [
        `${i + 1}. ${s.scene || s.description || '场景'}`,
        s.duration ? `时长：${s.duration}` : '',
        s.prompt ? `即梦提示词：${s.prompt}` : '',
        s.action ? `镜头动作：${s.action}` : '',
      ].filter(Boolean) });
    });
  }
  if (videoData.editingNotes) sections.push({ heading: '剪辑思路', text: videoData.editingNotes });
  await exportGenericWord(`${lessonTitle} · 微课视频`, sections, outputPath);
}

(async () => {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('▶ 读取 DB...');
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  // 取名字匹配且 createdAt 最新的那个（防止历史旧 notebook 撞名）
  const candidates = db.notebooks.filter(n => n.name.includes(NOTEBOOK_NAME_SUBSTR))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const notebook = candidates[0];
  if (!notebook) {
    console.error('❌ 找不到笔记本：', NOTEBOOK_NAME_SUBSTR);
    process.exit(1);
  }
  const artifacts = db.artifacts.filter(a => a.notebookId === notebook.id);
  console.log(`✓ 笔记本 ID=${notebook.id} · 找到 ${artifacts.length} 个 artifacts`);

  const byTypeLessonMap = new Map();
  artifacts.forEach(a => {
    const ln = a.metadata?.lessonNumber || 0;
    byTypeLessonMap.set(`${a.type}_L${ln}`, a);
  });

  const FOUR = [2, 6, 13, 16];
  const TIMING = { startTimes: {}, endTimes: {}, durations: {} };
  const FILES_CREATED = [];

  // === Schedule (全课程) ===
  console.log('\n▶ 导出 01 教学进度表...');
  const sched = artifacts.find(a => a.type === 'schedule_table');
  if (sched) {
    const out = path.join(OUT_DIR, '01-教学进度表.docx');
    try {
      await exportScheduleWord({ schedule: sched.content, outputPath: out });
      console.log(`  ✓ ${out}`);
      FILES_CREATED.push({ stage: 'schedule', path: out, bytes: fs.statSync(out).size });
    } catch (e) {
      console.error(`  ❌ ${e.message}`);
    }
  }

  // === 4 节课的每个阶段 ===
  for (const ln of FOUR) {
    console.log(`\n▶ 第 ${ln} 节产物导出...`);

    // 02 Design
    const designArt = byTypeLessonMap.get(`design_doc_L${ln}`);
    if (designArt) {
      const out = path.join(OUT_DIR, `02-教学设计-L${ln}.docx`);
      try {
        await exportDesignWord({ courseName: notebook.name, design: designArt.content, outputPath: out });
        console.log(`  ✓ design → ${path.basename(out)}`);
        FILES_CREATED.push({ stage: 'design', lesson: ln, path: out, bytes: fs.statSync(out).size });
      } catch (e) {
        console.error(`  ❌ design L${ln}: ${e.message}`);
      }
    }

    // 03 PPT
    const pptArt = byTypeLessonMap.get(`ppt_outline_L${ln}`);
    if (pptArt) {
      const out = path.join(OUT_DIR, `03-教学课件-L${ln}.pptx`);
      try {
        await exportCoursePpt({
          notebook,
          framework: null,
          modules: [],
          pptPages: pptArt.content.pages || pptArt.content.pptPages,
          outputPath: out,
          templateKey: 'pro_minimalist',
        });
        console.log(`  ✓ ppt → ${path.basename(out)}`);
        FILES_CREATED.push({ stage: 'ppt', lesson: ln, path: out, bytes: fs.statSync(out).size });
      } catch (e) {
        console.error(`  ❌ ppt L${ln}: ${e.message}`);
      }
    }

    // 04 Lecture
    const lectArt = byTypeLessonMap.get(`lecture_final_L${ln}`);
    if (lectArt) {
      const out = path.join(OUT_DIR, `04-课堂讲稿-L${ln}.docx`);
      try {
        await exportLectureWord({
          notebook,
          lectureTitle: `第 ${ln} 节·${lectArt.metadata?.topic || ''}`,
          lectureScript: lectArt.content.finalScript || lectArt.content.draftScript,
          mergeReport: null,
          outputPath: out,
        });
        console.log(`  ✓ lecture → ${path.basename(out)}`);
        FILES_CREATED.push({ stage: 'lecture', lesson: ln, path: out, bytes: fs.statSync(out).size });
      } catch (e) {
        console.error(`  ❌ lecture L${ln}: ${e.message}`);
      }
    }

    // 05 Quiz
    const quizArt = byTypeLessonMap.get(`quiz_set_L${ln}`);
    if (quizArt) {
      const out = path.join(OUT_DIR, `05-在线测验-L${ln}.docx`);
      try {
        await exportQuizToDocx(quizArt.content, out, `第 ${ln} 节·${quizArt.metadata?.topic || ''}`);
        console.log(`  ✓ quiz → ${path.basename(out)}`);
        FILES_CREATED.push({ stage: 'quiz', lesson: ln, path: out, bytes: fs.statSync(out).size });
      } catch (e) {
        console.error(`  ❌ quiz L${ln}: ${e.message}`);
      }
    }

    // 06 Homework
    const hwArt = byTypeLessonMap.get(`homework_set_L${ln}`);
    if (hwArt) {
      const out = path.join(OUT_DIR, `06-课后作业-L${ln}.docx`);
      try {
        await exportHomeworkToDocx(hwArt.content, out, `第 ${ln} 节·${hwArt.metadata?.topic || ''}`);
        console.log(`  ✓ homework → ${path.basename(out)}`);
        FILES_CREATED.push({ stage: 'homework', lesson: ln, path: out, bytes: fs.statSync(out).size });
      } catch (e) {
        console.error(`  ❌ homework L${ln}: ${e.message}`);
      }
    }

    // 07 Video
    const videoArt = byTypeLessonMap.get(`video_prompt_L${ln}`);
    if (videoArt) {
      const out = path.join(OUT_DIR, `07-微课视频方案-L${ln}.docx`);
      try {
        await exportVideoToDocx(videoArt.content, out, `第 ${ln} 节·${videoArt.metadata?.topic || ''}`);
        console.log(`  ✓ video → ${path.basename(out)}`);
        FILES_CREATED.push({ stage: 'video', lesson: ln, path: out, bytes: fs.statSync(out).size });
      } catch (e) {
        console.error(`  ❌ video L${ln}: ${e.message}`);
      }
    }
  }

  // 08 Report
  console.log('\n▶ 导出 08 教学实施报告...');
  const reportArt = artifacts.find(a => a.type === 'implementation_report');
  if (reportArt) {
    const out = path.join(OUT_DIR, '08-教学实施报告-4节合并.docx');
    try {
      await exportReportWord({ report: reportArt.content, outputPath: out });
      console.log(`  ✓ ${out}`);
      FILES_CREATED.push({ stage: 'report', path: out, bytes: fs.statSync(out).size });
    } catch (e) {
      console.error(`  ❌ ${e.message}`);
    }
  }

  // 写出文件清单
  fs.writeFileSync(path.join(OUT_DIR, '_files-created.json'), JSON.stringify(FILES_CREATED, null, 2));
  console.log(`\n✓ 共导出 ${FILES_CREATED.length} 个真实文件`);
})().catch(e => { console.error('💥', e); process.exit(1); });
