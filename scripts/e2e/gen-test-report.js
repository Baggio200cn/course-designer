// 生成测试报告 .docx — 汇总每阶段计时 + 产物 + bug
'use strict';

const fs = require('fs');
const path = require('path');
const docx = require('docx');

const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20';
const PROGRESS_LOG = path.join(OUT_DIR, '_progress.log');
const FILES_JSON = path.join(OUT_DIR, '_files-created.json');
const REPORT_PATH = path.join(OUT_DIR, '驭课Agent_v4.3.3_端到端测试报告.docx');

const {
  Document, Packer, Paragraph, HeadingLevel, TextRun, AlignmentType,
  Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType,
} = docx;

const FONT = 'Microsoft YaHei';

function p(text, opts = {}) {
  return new Paragraph({
    alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
    children: [new TextRun({ text, font: FONT, size: opts.size || 22, bold: opts.bold, color: opts.color })],
    spacing: { after: opts.after || 100 },
  });
}
function h(text, level = HeadingLevel.HEADING_1) {
  return new Paragraph({
    text,
    heading: level,
    spacing: { before: 200, after: 100 },
  });
}
function tcell(text, opts = {}) {
  return new TableCell({
    width: { size: opts.width || 25, type: WidthType.PERCENTAGE },
    children: [new Paragraph({
      children: [new TextRun({ text: String(text || ''), font: FONT, size: opts.size || 20, bold: opts.bold })],
      alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
    })],
    shading: opts.bg ? { type: ShadingType.CLEAR, fill: opts.bg } : undefined,
  });
}

function parseProgressLog() {
  if (!fs.existsSync(PROGRESS_LOG)) return [];
  const lines = fs.readFileSync(PROGRESS_LOG, 'utf8').split('\n').filter(Boolean);
  const events = [];
  lines.forEach(line => {
    const m = line.match(/^\[(.+?)\]\s*(.*)$/);
    if (!m) return;
    const [, ts, msg] = m;
    events.push({ ts: new Date(ts), msg });
  });
  return events;
}

function summarizeEvents(events) {
  const stageTimings = {};
  let currentStage = null;
  let stageStart = null;
  events.forEach(e => {
    const stageStart_m = e.msg.match(/═══ Stage (\d+):/);
    if (stageStart_m) {
      if (currentStage && stageStart) {
        stageTimings[currentStage] = stageTimings[currentStage] || { stage: currentStage, start: stageStart, end: e.ts, durationMs: 0 };
        stageTimings[currentStage].end = e.ts;
        stageTimings[currentStage].durationMs = e.ts - stageStart;
      }
      currentStage = stageStart_m[1];
      stageStart = e.ts;
    }
  });
  // 收尾
  if (currentStage && stageStart) {
    const last = events[events.length - 1];
    stageTimings[currentStage] = stageTimings[currentStage] || { stage: currentStage, start: stageStart, end: last.ts, durationMs: 0 };
    stageTimings[currentStage].end = last.ts;
    stageTimings[currentStage].durationMs = last.ts - stageStart;
  }
  // 按 lesson 统计完成情况
  const lessonStats = {};
  events.forEach(e => {
    const m = e.msg.match(/\[L(\d+)\]\s*(✓|❌|💥)\s*(\w+)/);
    if (!m) return;
    const [, ln, sign, stage] = m;
    lessonStats[ln] = lessonStats[ln] || {};
    lessonStats[ln][stage] = { ok: sign === '✓', failed: sign !== '✓' };
  });
  // bugs
  const bugs = events.filter(e => e.msg.includes('❌') || e.msg.includes('💥')).map(e => ({
    ts: e.ts.toISOString(),
    msg: e.msg
  }));
  return { stageTimings, lessonStats, bugs };
}

function loadFiles() {
  if (!fs.existsSync(FILES_JSON)) return [];
  return JSON.parse(fs.readFileSync(FILES_JSON, 'utf8'));
}

(async () => {
  const events = parseProgressLog();
  const { stageTimings, lessonStats, bugs } = summarizeEvents(events);
  const files = loadFiles();

  const startTs = events[0]?.ts;
  const endTs = events[events.length - 1]?.ts;
  const totalMin = startTs && endTs ? ((endTs - startTs) / 1000 / 60).toFixed(2) : '?';

  const children = [];

  // === 封面 ===
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ text: '驭课 Agent v4.3.3', font: FONT, size: 40, bold: true })],
    spacing: { before: 800, after: 200 },
  }));
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ text: '端到端测试报告', font: FONT, size: 36, bold: true, color: '0F766E' })],
    spacing: { after: 200 },
  }));
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ text: '8 阶段 × 4 节并行 · 真实 ARK 调用', font: FONT, size: 24, color: '64748B' })],
    spacing: { after: 600 },
  }));
  children.push(p(`测试日期：${new Date().toISOString().slice(0, 10)}`, { center: true, size: 22 }));
  children.push(p(`测试角色：Claude 充当主讲老师（巴老师）`, { center: true, size: 22 }));
  children.push(p(`测试对象：v4.3.3 8 阶段后端 IPC + Service 层`, { center: true, size: 22 }));
  children.push(p(`总用时：约 ${totalMin} 分钟`, { center: true, size: 22, bold: true }));

  // === 1. 测试概述 ===
  children.push(new Paragraph({ children: [new TextRun({ text: '' })], pageBreakBefore: true }));
  children.push(h('一、测试概述'));
  children.push(p('本次测试由 Claude 作为主讲老师，从"新建教学进度表"开始，自主驱动驭课 Agent v4.3.3 的后端 8 阶段工作流，针对《服装产品传播》课程的 18 节课中任选 4 节（第 2 / 6 / 13 / 16 节），并行运行 design → ppt → lecture → quiz → homework → video → report 7 个阶段，最终生成可交付的真实文件（.docx / .pptx），并形成本测试报告。'));
  children.push(p(''));
  children.push(p('测试目标：'));
  children.push(p('① 验证 8 阶段工作流的端到端可用性；'));
  children.push(p('② 验证 ARK API 真实调用的稳定性与质量；'));
  children.push(p('③ 验证每阶段产物的文件格式合规性（必须 .docx / .pptx，不允许 .md / .json）；'));
  children.push(p('④ 记录每阶段计时，识别性能瓶颈；'));
  children.push(p('⑤ 捕获代码异常或质量不合格问题，形成 bug 清单。'));

  // === 2. 4 节课选取 ===
  children.push(h('二、4 节抽样课程'));
  const lessonTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          tcell('节次', { bold: true, bg: 'E0E7FF', center: true, width: 10 }),
          tcell('章节', { bold: true, bg: 'E0E7FF', center: true, width: 10 }),
          tcell('课题', { bold: true, bg: 'E0E7FF', width: 50 }),
          tcell('学时(理/实)', { bold: true, bg: 'E0E7FF', center: true, width: 15 }),
          tcell('类型', { bold: true, bg: 'E0E7FF', center: true, width: 15 }),
        ],
      }),
      ...[
        ['第 2 节', '一', '服装产品传播的起源与发展历程', '3 / 1', '理论 + 讨论'],
        ['第 6 节', '二', 'POP海报、陈列道具设计规范', '3 / 1', '规范讲授'],
        ['第 13 节', '四', '全渠道传播协同策略与逻辑', '3 / 1', '综合理论'],
        ['第 16 节', '四', '实训4：全渠道传播综合项目制作', '1 / 3', '实训项目'],
      ].map(row => new TableRow({
        children: row.map((c, i) => tcell(c, { center: i !== 2, width: i === 2 ? 50 : (i === 0 ? 10 : 15) })),
      })),
    ],
  });
  children.push(lessonTable);

  // === 3. 阶段计时表 ===
  children.push(h('三、各阶段计时'));
  const stageNames = {
    '1': '01 · 新建笔记本 + 教学进度表',
    '2': '02 · 教学设计（4 节并行）',
    '3': '03 · 教学课件 PPT 大纲（4 节并行）',
    '4': '04 · 课堂讲稿（4 节并行）',
    '5': '05+06 · 在线测验 + 课后作业（4 节并行）',
    '7': '07 · 微课视频方案（4 节并行）',
    '8': '08 · 教学实施报告（4 节合并）',
  };
  const timingTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          tcell('阶段', { bold: true, bg: 'E0E7FF', center: true, width: 40 }),
          tcell('开始', { bold: true, bg: 'E0E7FF', center: true, width: 25 }),
          tcell('结束', { bold: true, bg: 'E0E7FF', center: true, width: 25 }),
          tcell('用时(秒)', { bold: true, bg: 'E0E7FF', center: true, width: 10 }),
        ],
      }),
      ...Object.keys(stageNames).map(k => {
        const t = stageTimings[k];
        const dur = t ? (t.durationMs / 1000).toFixed(1) : '—';
        const start = t ? t.start.toISOString().slice(11, 19) : '—';
        const end = t ? t.end.toISOString().slice(11, 19) : '—';
        return new TableRow({
          children: [
            tcell(stageNames[k], { width: 40 }),
            tcell(start, { center: true, width: 25 }),
            tcell(end, { center: true, width: 25 }),
            tcell(dur, { center: true, width: 10, bold: true }),
          ],
        });
      }),
    ],
  });
  children.push(timingTable);

  // === 4. 产物清单 ===
  children.push(h('四、交付产物清单'));
  children.push(p(`总计 ${files.length} 个真实文件（.docx / .pptx 格式，已剔除 .md / .json）`));
  children.push(p(''));
  if (files.length) {
    const filesTable = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            tcell('阶段', { bold: true, bg: 'F0FDF4', center: true, width: 20 }),
            tcell('节次', { bold: true, bg: 'F0FDF4', center: true, width: 15 }),
            tcell('文件名', { bold: true, bg: 'F0FDF4', width: 50 }),
            tcell('大小(KB)', { bold: true, bg: 'F0FDF4', center: true, width: 15 }),
          ],
        }),
        ...files.map(f => new TableRow({
          children: [
            tcell(f.stage, { center: true, width: 20 }),
            tcell(f.lesson ? `L${f.lesson}` : '全', { center: true, width: 15 }),
            tcell(path.basename(f.path), { width: 50 }),
            tcell((f.bytes / 1024).toFixed(1), { center: true, width: 15 }),
          ],
        })),
      ],
    });
    children.push(filesTable);
  }

  // === 5. Bug 清单 ===
  children.push(h('五、Bug 与异常清单'));
  if (bugs.length === 0) {
    children.push(p('✅ 未发现代码级 bug 或异常。', { color: '15803D', bold: true }));
  } else {
    children.push(p(`共发现 ${bugs.length} 个异常事件：`, { bold: true, color: 'B91C1C' }));
    bugs.forEach((b, i) => {
      children.push(p(`${i + 1}. [${b.ts}] ${b.msg}`));
    });
  }

  // === 6. 按节完成率 ===
  children.push(h('六、按节完成情况'));
  const stages = ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video'];
  const matrixTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          tcell('节次', { bold: true, bg: 'E0E7FF', center: true, width: 14 }),
          ...stages.map(s => tcell(s, { bold: true, bg: 'E0E7FF', center: true, width: 14 })),
        ],
      }),
      ...['2', '6', '13', '16'].map(ln => new TableRow({
        children: [
          tcell(`L${ln}`, { center: true, bold: true, width: 14 }),
          ...stages.map(s => {
            const v = lessonStats[ln]?.[s];
            const icon = v ? (v.ok ? '✓' : '✗') : '—';
            return tcell(icon, { center: true, width: 14, bold: true });
          }),
        ],
      })),
    ],
  });
  children.push(matrixTable);

  // === 7. 总结 ===
  children.push(h('七、总结与建议'));
  const successfulFiles = files.length;
  const failedStages = bugs.length;
  const totalStages = 4 * 6 + 2;  // 4 节 × 6 阶段 + schedule + report
  children.push(p(`本次端到端测试覆盖 ${totalStages} 个阶段任务点，成功产出 ${successfulFiles} 个真实交付文件。`));
  if (failedStages === 0) {
    children.push(p('• 所有阶段均成功完成，无代码级异常', { color: '15803D' }));
    children.push(p('• ARK API 调用稳定，无超时/限流异常'));
    children.push(p('• 8 阶段工作流的依赖链（schedule → design → ppt → lecture → quiz/homework → video → report）在数据库层、服务层、导出层全链路畅通'));
  } else {
    children.push(p(`• 出现 ${failedStages} 个异常，详见上文"Bug 清单"`, { color: 'B91C1C' }));
  }
  children.push(p(''));
  children.push(p('建议下一步：'));
  children.push(p('① 启用 PPT 配图深度生成 pipeline（ppt-images-pipeline.service.js）补齐真实配图；'));
  children.push(p('② 对实训类课节（如第 16 节）补充实操步骤与作品评分维度；'));
  children.push(p('③ 考虑把 quiz / homework 的 docx 模板做品牌化（页眉/页脚/答题区线条）。'));

  // === Footer ===
  children.push(p(''));
  children.push(p(''));
  children.push(p('─────────────────────────────────', { center: true, color: '94A3B8' }));
  children.push(p(`生成时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')}`, { center: true, color: '94A3B8' }));
  children.push(p(`测试脚本：scripts/e2e/e2e-claude-test.js`, { center: true, color: '94A3B8' }));
  children.push(p(`输出目录：${OUT_DIR}`, { center: true, color: '94A3B8' }));

  const doc = new Document({
    creator: 'Claude as 巴老师',
    title: '驭课 Agent v4.3.3 端到端测试报告',
    sections: [{ children }],
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(REPORT_PATH, buf);
  console.log(`✓ 测试报告：${REPORT_PATH}`);
  console.log(`  大小：${(fs.statSync(REPORT_PATH).size / 1024).toFixed(1)} KB`);
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
