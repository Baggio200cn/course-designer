/**
 * homework-word.js — 课后作业 Word 导出（v4.3.3 老师反馈 2026-05-31）
 *
 * 老师诉求：课后作业要能导出 Word（方便打印发给学生）。分两个版本：
 *   - 学生版（version='student'）：标题 / 类型 / 预估时长 / 作业说明 / 交付物要求 / 涉及知识点
 *   - 教师版（version='teacher'）：在学生版基础上，额外加【评分要点】+【参考资料】
 *
 * ⚠ 数据真相（H14 反编造）：homework_set.tasks 的真实字段是
 *   title / type / description / deliverables / estimatedMinutes /
 *   knowledgePoints[] / evaluationCriteria[] / referenceMaterials[]
 *   —— 没有"参考答案"字段，所以教师版不编造答案，只多给"评分要点 + 参考资料"。
 *
 * Schema 守卫：tasks 为空 → throw，不静默生成空 docx。
 */
'use strict';
// 2026-08-22 v4.7.0：页脚版本随 package.json（不再手写 v4.3.3）
const APP_VERSION = (() => { try { return require('../../../package.json').version; } catch (_) { return ''; } })();

const fs = require('fs');
const { writeFileSafe } = require('./write-safe');   // 2026-08-22 目标被 Word 占用时自动改名另存
const {
  Document, Packer, Paragraph, HeadingLevel, TextRun, AlignmentType,
} = require('docx');

const FONT_NAME = 'Microsoft YaHei';
const FONT = {
  title:        { font: FONT_NAME, size: 36, bold: true },
  sectionTitle: { font: FONT_NAME, size: 28, bold: true },
  subTitle:     { font: FONT_NAME, size: 24, bold: true },
  body:         { font: FONT_NAME, size: 22 },
  caption:      { font: FONT_NAME, size: 18, color: '666666' },
};

const TYPE_LABEL = {
  reading: '阅读', short_answer: '简答', practice: '实操', project: '项目', research: '调研',
};

function run(text, o = {}) {
  return new TextRun({
    text: String(text == null ? '' : text),
    font: o.font || FONT.body.font,
    size: o.size || FONT.body.size,
    bold: !!o.bold,
    color: o.color,
  });
}
function p(text, font = FONT.body, align = AlignmentType.LEFT) {
  return new Paragraph({ children: [run(text, font)], alignment: align, spacing: { after: 80 } });
}
function h1(text) {
  return new Paragraph({ heading: HeadingLevel.HEADING_1, children: [run(text, FONT.title)], alignment: AlignmentType.CENTER, spacing: { before: 160, after: 160 } });
}
function h2(text) {
  return new Paragraph({ heading: HeadingLevel.HEADING_2, children: [run(text, FONT.sectionTitle)], spacing: { before: 200, after: 100 } });
}
function labeled(label, value) {
  return new Paragraph({
    spacing: { after: 80 },
    children: [run(label, { ...FONT.body, bold: true }), run(value, FONT.body)],
  });
}
function bullet(text) {
  return new Paragraph({ bullet: { level: 0 }, children: [run(text, FONT.body)], spacing: { after: 40 } });
}

/** Schema 守卫 */
function assertHomeworkSchema(homeworkSet) {
  const tasks = homeworkSet && Array.isArray(homeworkSet.tasks) ? homeworkSet.tasks : null;
  if (!tasks || tasks.length === 0) {
    throw new Error('homework_set.tasks 为空，无法导出 Word（请先生成并保存作业）');
  }
}

/**
 * 构建文档 children
 * @param {Object} homeworkSet  { metadata, tasks }
 * @param {Object} meta         { courseName, lessonNumber, topic }
 * @param {'student'|'teacher'} version
 */
function buildHomeworkWordChildren(homeworkSet, meta = {}, version = 'student') {
  assertHomeworkSchema(homeworkSet);
  const isTeacher = version === 'teacher';
  const tasks = homeworkSet.tasks;
  const md = homeworkSet.metadata || {};
  const children = [];

  const verLabel = isTeacher ? '教师版（含评分要点 + 参考资料）' : '学生版';
  const lessonPart = meta.lessonNumber ? ` 第${meta.lessonNumber}节` : '';
  const topicPart = meta.topic ? `·${meta.topic}` : '';
  children.push(h1(`${meta.courseName || '课程'}${lessonPart}${topicPart} 课后作业`));
  children.push(p(verLabel, { ...FONT.subTitle, color: isTeacher ? 'B45309' : '2563EB' }, AlignmentType.CENTER));

  const totalMin = Number(md.totalEstimatedMinutes) || tasks.reduce((s, t) => s + (Number(t.estimatedMinutes) || 0), 0);
  const hours = md.estimatedHours != null ? md.estimatedHours : Math.round(totalMin / 60 * 10) / 10;
  children.push(p(`共 ${tasks.length} 项作业 · 预估总时长 ${totalMin} 分钟（约 ${hours} 小时）`, FONT.caption, AlignmentType.CENTER));

  tasks.forEach((t, i) => {
    const typeLabel = TYPE_LABEL[t.type] || t.type || '';
    children.push(h2(`作业 ${i + 1}：${t.title || '未命名'}${typeLabel ? `　【${typeLabel}】` : ''}`));
    if (t.estimatedMinutes) children.push(labeled('预估时长：', `${t.estimatedMinutes} 分钟`));
    if (t.description) children.push(labeled('作业说明：', t.description));
    if (t.deliverables) children.push(labeled('交付物要求：', t.deliverables));
    if (Array.isArray(t.knowledgePoints) && t.knowledgePoints.length) {
      children.push(p('涉及知识点：', { ...FONT.body, bold: true }));
      t.knowledgePoints.forEach((k) => children.push(bullet(k)));
    }
    // 教师版独有：评分要点 + 参考资料
    if (isTeacher) {
      if (Array.isArray(t.evaluationCriteria) && t.evaluationCriteria.length) {
        children.push(p('评分要点（教师）：', { ...FONT.body, bold: true, color: 'B45309' }));
        t.evaluationCriteria.forEach((c) => children.push(bullet(c)));
      }
      if (Array.isArray(t.referenceMaterials) && t.referenceMaterials.length) {
        children.push(p('参考资料（教师）：', { ...FONT.body, bold: true, color: 'B45309' }));
        t.referenceMaterials.forEach((r) => children.push(bullet(r)));
      }
    }
  });

  children.push(p(`—— 驭课 Agent v${APP_VERSION} 生成 ——`, { ...FONT.caption, color: '999999' }, AlignmentType.CENTER));
  return children;
}

/**
 * 导出作业 Word 到文件
 * @returns {Promise<{outputPath:string, version:string, taskCount:number}>}
 */
async function exportHomeworkWord({ homeworkSet = {}, meta = {}, version = 'student', outputPath }) {
  if (!outputPath) throw new Error('outputPath 必填');
  const children = buildHomeworkWordChildren(homeworkSet, meta, version);
  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_NAME, size: FONT.body.size } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 } } },
      children,
    }],
  });
  const buffer = await Packer.toBuffer(doc);
  const writtenPath = writeFileSafe(outputPath, buffer);
  return { outputPath: writtenPath, version, taskCount: (homeworkSet.tasks || []).length };
}

module.exports = { exportHomeworkWord, buildHomeworkWordChildren, assertHomeworkSchema };
