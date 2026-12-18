/**
 * design-word.js — 教学设计 Word 导出（驭课 Agent v4.0.0 / Phase-9 C-2）
 *
 * 输出结构：
 *   ① 标题
 *   ② 教学目标（知识/技能/素养 三类）
 *   ③ 教学重点 / 难点
 *   ④ 教学方法表（方法 / 描述 / 适用环节）
 *   ⑤ 教学资源（教材 / 平台 / 软件工具 / 场地）
 *   ⑥ 课前任务
 *   ⑦ 课中 5 段法教学过程表（环节 / 时长 / 教师 / 学生 / 评价）
 *   ⑧ 课后作业 + 反馈
 *   ⑨ 信息化手段
 *   ⑩ 考核评价（4 项权重 = 100）
 *   ⑪ 思政元素
 */

const fs = require('fs');
const { writeFileSafe } = require('./write-safe');   // 2026-08-22 目标被 Word 占用时自动改名另存
const path = require('path');
const {
  Document, Packer, Paragraph, HeadingLevel, TextRun, ImageRun,
  Table, TableRow, TableCell, WidthType, AlignmentType,
  VerticalAlign, BorderStyle, ShadingType, PageOrientation,
} = require('docx');

const { designUsesFivePhase, phaseTerm } = require('../../shared/teaching-mode');

const FONT_NAME = 'Microsoft YaHei';
const FONT = {
  title: { font: FONT_NAME, size: 36, bold: true },
  sectionTitle: { font: FONT_NAME, size: 28, bold: true },
  subTitle: { font: FONT_NAME, size: 24, bold: true },
  body: { font: FONT_NAME, size: 22 },
  tableHead: { font: FONT_NAME, size: 22, bold: true },
};
const BORDER = { style: BorderStyle.SINGLE, size: 1, color: 'BBBBBB' };
const BORDERS = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };

function styledRun(text, override = {}) {
  return new TextRun({
    text: String(text == null ? '' : text),
    font: override.font || FONT.body.font,
    size: override.size || FONT.body.size,
    bold: override.bold || false,
    color: override.color || undefined,
  });
}
function p(text, override = {}, alignment = AlignmentType.LEFT) {
  return new Paragraph({
    alignment,
    children: [styledRun(text, override)],
    spacing: { before: 60, after: 60 },
  });
}
function cell(text, override = {}, opts = {}) {
  return new TableCell({
    borders: BORDERS,
    width: opts.width ? { size: opts.width, type: WidthType.DXA } : undefined,
    shading: opts.shading ? { fill: opts.shading, type: ShadingType.CLEAR } : undefined,
    margins: { top: 80, bottom: 80, left: 120, right: 120 },
    verticalAlign: VerticalAlign.CENTER,
    children: [new Paragraph({
      alignment: opts.align || AlignmentType.LEFT,
      children: [styledRun(text, override)],
    })],
  });
}
function arr(v) { return Array.isArray(v) ? v : []; }

/**
 * 主导出函数
 * @param {Object} params
 * @param {string} params.courseName
 * @param {Object} params.design
 * @param {string} params.outputPath
 * @param {string} [params.infographicPath]  AI 生成的 PNG 信息图绝对路径，可空
 */
async function exportDesignWord({ courseName, design, outputPath, infographicPath = null }) {
  if (!design || typeof design !== 'object') throw new Error('design 内容为空');
  if (!outputPath) throw new Error('outputPath 必填');

  const children = [];

  // ── ① 标题（2026-05-17 修复：加上节课具体内容）─────────────
  // 从 design.lessonMeta 读节课信息，组合为 "{课程名} · 第 N 节·{topic} · 教学设计"
  const lm = (design.lessonMeta && typeof design.lessonMeta === 'object') ? design.lessonMeta : {};
  const titleParts = [String(courseName || '课程')];
  if (lm.lessonNumber) titleParts.push(`第 ${lm.lessonNumber} 节`);
  if (lm.topic) titleParts.push(String(lm.topic));
  const titleText = `${titleParts.join(' · ')} · 教学设计`;
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [styledRun(titleText, FONT.title)],
    spacing: { before: 100, after: 100 },
  }));
  // 副标题：章节 / 周次范围 / 学时（让 docx 顶部一眼看出"哪节课"）
  const subParts = [];
  if (lm.chapter) subParts.push(`章节：${lm.chapter}`);
  if (lm.weekRange) subParts.push(`周次：${lm.weekRange}`);
  const theoryH = Number(lm.theoryHours) || 0;
  const practiceH = Number(lm.practiceHours) || 0;
  // 2026-08-05 老师实测发现：单位写成「节」是错的——理论1+实践1 是 **2 学时**，不是 2 节课。
  //   「节」指课次（第 23 节课），「学时」是时长单位，两者混用会让老师看不懂课表。
  if (theoryH + practiceH > 0) subParts.push(`学时：理论 ${theoryH} + 实践 ${practiceH} = ${theoryH + practiceH} 学时`);
  if (subParts.length > 0) {
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [styledRun(subParts.join('  ·  '), { ...FONT.body, size: 22 })],
      spacing: { before: 0, after: 200 },
    }));
  }

  // ── 信息图（2026-05-17 修复：读 PNG 实际宽高按比例缩放，不再硬编码 600×840 强制变形）──
  if (infographicPath && fs.existsSync(infographicPath)) {
    try {
      const ext = path.extname(infographicPath).toLowerCase().replace('.', '') || 'png';
      const imgBuffer = fs.readFileSync(infographicPath);
      const imgType = ext === 'jpg' ? 'jpeg' : ext;  // docx 库只接受 jpeg

      // 读 PNG 实际宽高（PNG 文件头：bytes 16-23 是 width/height，big-endian uint32）
      let naturalW = 1200, naturalH = 800;   // 默认兜底
      if (imgType === 'png' && imgBuffer.length > 24) {
        naturalW = imgBuffer.readUInt32BE(16);
        naturalH = imgBuffer.readUInt32BE(20);
      }
      // ── 尺寸修复（2026-08-05 老师反馈「图的尺寸 + 排版留空白页」）──────────────
      //   旧逻辑：宽固定 720px、高不设上限。两处都错：
      //     ① 720px = 7.5in，而本文档 A4 纵向 + 边距 1080twips(0.75in) 的内容区只有
      //        (11906-2160)/1440 = 6.77in ≈ 650px —— 宽度就已超出 11%；
      //     ② 高度无上限：magazine 风信息图常见 0.66:1 竖版，按 720 宽算出高约 1090px，
      //        而内容区高只有 (16838-2160)/1440 = 10.19in ≈ 978px。图放不进一页，
      //        叠加 keepLines:true（不许跨页）→ Word 把整张图推到下一页，
      //        **前一页剩余部分就成了老师看到的空白页**。
      //   新逻辑：先按内容区宽度缩放，若高度仍超一页则改按高度反算宽度，保证「整图必进一页」。
      const MAX_W = 650;   // A4 内容区宽 6.77in × 96dpi
      const MAX_H = 920;   // 内容区高 978px 扣掉标题段与行距余量，防刚好顶满被挤到下页
      let targetWidth = Math.min(MAX_W, naturalW || MAX_W);
      let targetHeight = Math.round(targetWidth * naturalH / naturalW);
      if (targetHeight > MAX_H) {
        targetHeight = MAX_H;
        targetWidth = Math.round(MAX_H * naturalW / naturalH);
      }

      // C1 修复（2026-05-17）：title + 图 用 keepNext / keepLines 绑定，避免标题孤悬在上页底部
      //   keepNext=true → 标题段必须和下一段（图）放同一页
      //   keepLines=true → 单段内不允许跨页（保险）
      children.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        children: [styledRun('教学设计概览（AI 信息图）', FONT.sectionTitle)],
        spacing: { before: 60, after: 60 },
        keepNext: true,
        keepLines: true,
      }));
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new ImageRun({
          type: imgType,
          data: imgBuffer,
          transformation: { width: targetWidth, height: targetHeight },
          altText: { title: '教学设计信息图', description: `AI 生成（PNG 原图 ${naturalW}×${naturalH}）`, name: 'design-infographic' },
        })],
        keepLines: true,
      }));
      children.push(p('', FONT.body));
      console.log(`[design-word] 信息图嵌入：原图 ${naturalW}×${naturalH} → docx ${targetWidth}×${targetHeight}`
        + `（比例 ${(naturalW / naturalH).toFixed(2)}:1 不变形；限内 ${MAX_W}×${MAX_H}，保证整图不跨页）`);
    } catch (e) {
      console.error('[design-word] 嵌入信息图失败：', e.message);
    }
  }

  // ── ② 教学目标 ─────────────────────────────────────
  const goals = design.teachingObjectives || design.objective || {};
  const obj = {...goals, skill: goals.skill ?? goals.skills, emotion: goals.emotion ?? goals.literacy};
  if (arr(obj.knowledge).length || arr(obj.skill).length || arr(obj.emotion).length) {
    children.push(p('一、教学目标', FONT.sectionTitle));
    if (arr(obj.knowledge).length) {
      children.push(p('知识目标', FONT.subTitle));
      arr(obj.knowledge).forEach((k) => children.push(p(`  • ${k}`, FONT.body)));
    }
    if (arr(obj.skill).length) {
      children.push(p('技能目标', FONT.subTitle));
      arr(obj.skill).forEach((k) => children.push(p(`  • ${k}`, FONT.body)));
    }
    if (arr(obj.emotion).length) {
      children.push(p('素养目标', FONT.subTitle));
      arr(obj.emotion).forEach((k) => children.push(p(`  • ${k}`, FONT.body)));
    }
  }

  // ── ③ 教学重点 / 难点 ──────────────────────────────
  if (arr(design.keyPoints).length || arr(design.difficulties).length) {
    children.push(p('二、教学重点与难点', FONT.sectionTitle));
    if (arr(design.keyPoints).length) {
      children.push(p('教学重点', FONT.subTitle));
      arr(design.keyPoints).forEach((k) => children.push(p(`  • ${k}`, FONT.body)));
    }
    if (arr(design.difficulties).length) {
      children.push(p('教学难点', FONT.subTitle));
      arr(design.difficulties).forEach((d) => children.push(p(`  • ${d}`, FONT.body)));
    }
  }

  // ── ④ 教学方法表 ─────────────────────────────────────
  if (arr(design.teachingMethods).length) {
    children.push(p('三、教学方法', FONT.sectionTitle));
    const methodRows = [
      new TableRow({
        tableHeader: true,
        children: [
          cell('方法', FONT.tableHead, { width: 1800, shading: 'D5E8F0', align: AlignmentType.CENTER }),
          cell('简介', FONT.tableHead, { width: 4760, shading: 'D5E8F0', align: AlignmentType.CENTER }),
          cell('适用环节', FONT.tableHead, { width: 2800, shading: 'D5E8F0', align: AlignmentType.CENTER }),
        ],
      }),
      ...arr(design.teachingMethods).map((m) => new TableRow({
        children: [
          cell(m.name || '', FONT.body, { width: 1800, align: AlignmentType.CENTER }),
          cell(m.desc || '—', FONT.body, { width: 4760 }),
          cell(m.applicable || '—', FONT.body, { width: 2800, align: AlignmentType.CENTER }),
        ],
      })),
    ];
    children.push(new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [1800, 4760, 2800],
      rows: methodRows,
    }));
    children.push(p('', FONT.body));
  }

  // ── ⑤ 教学资源 ─────────────────────────────────────
  const res = design.teachingResources || {};
  if (res.textbook || arr(res.softwareTools).length || arr(res.venues).length) {
    children.push(p('四、教学资源', FONT.sectionTitle));
    if (res.textbook) children.push(p(`教材：${res.textbook}`, FONT.body));
    if (res.platform) children.push(p(`教学平台：${res.platform}`, FONT.body));
    if (arr(res.softwareTools).length) children.push(p(`软件工具：${arr(res.softwareTools).join('、')}`, FONT.body));
    if (arr(res.venues).length) children.push(p(`教学场地：${arr(res.venues).join('、')}`, FONT.body));
    if (arr(res.supplementary).length) children.push(p(`参考资料：${arr(res.supplementary).join('、')}`, FONT.body));
  }

  // ── ⑥ 课前任务 ─────────────────────────────────────
  const pre = design.preClass || {};
  if (arr(pre.tasks).length || pre.expectedOutcome) {
    children.push(p('五、课前任务', FONT.sectionTitle));
    if (pre.expectedOutcome) children.push(p(`预期成果：${pre.expectedOutcome}`, FONT.body));
    if (arr(pre.tasks).length) {
      children.push(p('任务列表', FONT.subTitle));
      arr(pre.tasks).forEach((t, i) => children.push(p(`  ${i + 1}. ${t}`, FONT.body)));
    }
  }

  // ── ⑦ 课中 5 段法教学过程 ──────────────────────────
  const phases = arr(design.inClass?.phases);
  if (phases.length) {
    // 2026-09-28：五段法只用于广纺织——按设计产物标记选文案（广纺织/存量设计沿用「5 段法」原词）
    children.push(p(`六、课中教学过程（${phaseTerm(designUsesFivePhase(design))}）`, FONT.sectionTitle));
    const phaseRows = [
      new TableRow({
        tableHeader: true,
        children: [
          // 2026-05-15 v4.1.4：列宽重排——设计意图列更宽（内容密度大）；列名"评价"→"设计意图"
          cell('环节', FONT.tableHead, { width: 1100, shading: 'D5E8F0', align: AlignmentType.CENTER }),
          cell('时长', FONT.tableHead, { width: 700, shading: 'D5E8F0', align: AlignmentType.CENTER }),
          cell('教师活动', FONT.tableHead, { width: 2520, shading: 'D5E8F0', align: AlignmentType.CENTER }),
          cell('学生活动', FONT.tableHead, { width: 2520, shading: 'D5E8F0', align: AlignmentType.CENTER }),
          cell('设计意图', FONT.tableHead, { width: 2520, shading: 'D5E8F0', align: AlignmentType.CENTER }),
        ],
      }),
      ...phases.map((ph) => new TableRow({
        children: [
          cell(ph.phase || '', FONT.body, { width: 1100, align: AlignmentType.CENTER }),
          cell(ph.duration || '—', FONT.body, { width: 700, align: AlignmentType.CENTER }),
          cell(ph.teacherActions || '—', FONT.body, { width: 2520 }),
          cell(ph.studentActions || '—', FONT.body, { width: 2520 }),
          // 2026-05-15 v4.1.4：优先用 designIntent；老数据仍在 evaluation
          cell(ph.designIntent || ph.evaluation || '—', FONT.body, { width: 2520 }),
        ],
      })),
    ];
    children.push(new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [1100, 700, 2520, 2520, 2520],
      rows: phaseRows,
    }));
    children.push(p('', FONT.body));
  }

  // ── ⑧ 课后作业 + 反馈 ─────────────────────────────
  const post = design.postClass || {};
  if (arr(post.homework).length || post.feedback) {
    children.push(p('七、课后任务', FONT.sectionTitle));
    if (post.feedback) children.push(p(`反馈机制：${post.feedback}`, FONT.body));
    if (arr(post.homework).length) {
      children.push(p('作业', FONT.subTitle));
      arr(post.homework).forEach((h, i) => children.push(p(`  ${i + 1}. ${h}`, FONT.body)));
    }
    if (arr(post.platforms).length) children.push(p(`课后平台：${arr(post.platforms).join('、')}`, FONT.body));
  }

  // ── ⑨ 信息化手段 ─────────────────────────────────
  const info = design.informatization || {};
  if (info.platform || arr(info.tools).length || info.purpose) {
    children.push(p('八、信息化手段', FONT.sectionTitle));
    if (info.platform) children.push(p(`平台：${info.platform}`, FONT.body));
    if (arr(info.tools).length) children.push(p(`工具：${arr(info.tools).join('、')}`, FONT.body));
    if (info.purpose) children.push(p(`目的：${info.purpose}`, FONT.body));
    if (arr(info.industryPlatforms).length) children.push(p(`行业平台：${arr(info.industryPlatforms).join('、')}`, FONT.body));
  }

  // ── ⑩ 考核评价 ────────────────────────────────────
  const assess = design.assessment || {};
  if (arr(assess.components).length) {
    children.push(p('九、考核评价', FONT.sectionTitle));
    if (assess.approach) children.push(p(assess.approach, FONT.body));
    const assessRows = [
      new TableRow({
        tableHeader: true,
        children: [
          cell('考核项', FONT.tableHead, { width: 2200, shading: 'F0F4F8', align: AlignmentType.CENTER }),
          cell('权重', FONT.tableHead, { width: 1500, shading: 'F0F4F8', align: AlignmentType.CENTER }),
          cell('评分标准', FONT.tableHead, { width: 5660, shading: 'F0F4F8', align: AlignmentType.CENTER }),
        ],
      }),
      ...arr(assess.components).map((c) => new TableRow({
        children: [
          cell(c.name, FONT.body, { width: 2200 }),
          cell(c.weight == null || c.weight === '' ? '待教师确定' : `${c.weight}%`, FONT.body, { width: 1500, align: AlignmentType.CENTER }),
          cell(c.criteria || '—', FONT.body, { width: 5660 }),
        ],
      })),
    ];
    children.push(new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths: [2200, 1500, 5660],
      rows: assessRows,
    }));
    children.push(p('', FONT.body));
  }

  // ── ⑪ 思政元素 ────────────────────────────────────
  if (arr(design.ideologicalElements).length) {
    children.push(p('十、思政元素', FONT.sectionTitle));
    arr(design.ideologicalElements).forEach((e, i) => children.push(p(`  ${i + 1}. ${e}`, FONT.body)));
  }

  // ── 落盘 ───────────────────────────────────────────
  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_NAME, size: FONT.body.size } } } },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838, orientation: PageOrientation.PORTRAIT },
          margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
        },
      },
      children,
    }],
  });

  const buffer = await Packer.toBuffer(doc);
  return writeFileSafe(outputPath, buffer);
}

module.exports = { exportDesignWord };
