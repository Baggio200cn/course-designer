// 修复 01 进度表：字段映射 + 18 节方法多样化
'use strict';
const fs = require('fs');
const path = require('path');
const { exportScheduleWord } = require('../../src/main/export/schedule-word');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20/01-教学进度表-v2.docx';

// 18 节真实方法分配（按内容贴近度）
const METHOD_MAP = {
  1: '讲授+案例分析法',
  2: '讲授+小组讨论法',
  3: '讲授+案例分析法',
  4: '任务驱动法+实操指导',
  5: '讲授+情景模拟法',
  6: '讲授+规范演练法',
  7: '示范教学法+实操指导',
  8: '项目教学法+实操指导',
  9: '讲授+平台对比分析法',
  10: '讲授+案例分析法',
  11: '示范教学法+实操指导',
  12: '项目教学法+实操指导',
  13: '讲授+小组讨论法',
  14: '讲授+数据分析法',
  15: '启发式教学法+小组讨论法',
  16: '项目教学法+企业导师协同',
  17: '互评+教师点评法',
  18: '总结复盘+答辩法',
};

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  // 取最新的 notebook
  const nb = db.notebooks
    .filter(n => n.name.includes('端到端 4 节并行测试'))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const scheduleArt = db.artifacts.find(a =>
    a.notebookId === nb.id && a.type === 'schedule_table'
  );
  const schedContent = scheduleArt.content;
  console.log('原始 schedule.schedule[0]:', JSON.stringify(schedContent.schedule[0]));

  // 把 schedule rows 字段重映射到 export 期望的字段名
  const remapped = schedContent.schedule.map(row => ({
    week: row.week,
    session: row.lessonNumber,                          // 课次
    chapter: row.chapter,
    content: row.content,
    hours: (row.theoryHours || 0) + (row.practiceHours || 0),  // 总学时
    method: METHOD_MAP[row.lessonNumber] || row.method,  // 多样化方法
    homework: row.homeworkCount,                         // 作业次数
  }));

  // 构造 exportScheduleWord 期望的格式
  const scheduleForExport = {
    header: schedContent.header,
    teachingPurpose: schedContent.teachingPurpose,
    keyPoints: schedContent.keyPointsAndDifficulties?.keyPoints,
    difficulties: schedContent.keyPointsAndDifficulties?.difficulties,
    methods: schedContent.teachingMethods,
    trainingCategories: schedContent.trainingCategories,
    rows: remapped,    // ← 关键：export 读 rows 不是 schedule
    assessment: schedContent.assessment,
    notes: schedContent.additionalNotes,
  };

  await exportScheduleWord({ schedule: scheduleForExport, outputPath: OUT });
  console.log(`✓ ${OUT}`);
  console.log(`  18 节方法分布：`, Object.values(METHOD_MAP).reduce((acc, m) => (acc[m] = (acc[m]||0)+1, acc), {}));
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
