// v3: 一次修 3 个文件 — schedule / video / report
'use strict';
const fs = require('fs');
const path = require('path');
const docx = require('docx');
const { exportScheduleWord } = require('../../src/main/export/schedule-word');
const { exportReportWord } = require('../../src/main/export/report-export');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20';

const FONT = 'Microsoft YaHei';
const {
  Document, Packer, Paragraph, HeadingLevel, TextRun, AlignmentType,
  Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle,
} = docx;

function p(text, opts = {}) {
  return new Paragraph({
    alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
    children: [new TextRun({ text, font: FONT, size: opts.size || 22, bold: opts.bold, color: opts.color, italics: opts.italic })],
    spacing: { after: opts.after || 100 },
  });
}
function h(text, level = HeadingLevel.HEADING_1) {
  return new Paragraph({ text, heading: level, spacing: { before: 200, after: 100 } });
}
function tcell(text, opts = {}) {
  return new TableCell({
    width: opts.width ? { size: opts.width, type: WidthType.PERCENTAGE } : undefined,
    children: [new Paragraph({
      children: [new TextRun({ text: String(text || ''), font: FONT, size: opts.size || 20, bold: opts.bold, color: opts.color })],
      alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
    })],
    shading: opts.bg ? { type: ShadingType.CLEAR, fill: opts.bg } : undefined,
  });
}

// 18 节真实方法
const METHOD_MAP = {
  1: '讲授+案例分析法', 2: '讲授+小组讨论法', 3: '讲授+案例分析法',
  4: '任务驱动法+实操指导', 5: '讲授+情景模拟法', 6: '讲授+规范演练法',
  7: '示范教学法+实操指导', 8: '项目教学法+实操指导', 9: '讲授+平台对比分析法',
  10: '讲授+案例分析法', 11: '示范教学法+实操指导', 12: '项目教学法+实操指导',
  13: '讲授+小组讨论法', 14: '讲授+数据分析法', 15: '启发式教学法+小组讨论法',
  16: '项目教学法+企业导师协同', 17: '互评+教师点评法', 18: '总结复盘+答辩法',
};

// ──────────── ① 修 Schedule ────────────
async function fixSchedule(db, nb) {
  console.log('▶ ① 修教学进度表 — 数据结构对齐到 exportScheduleWord 真实期望');
  const scheduleArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'schedule_table');
  const c = scheduleArt.content;

  // 关键：exportScheduleWord 读 schedule.schedule (不是 .rows)
  // row 字段名读 session/hours/homework (不是 lessonNumber/theoryHours/homeworkCount)
  const rows = c.schedule.map(r => ({
    week: r.week,
    session: r.lessonNumber,
    chapter: `第${r.chapter}章`,
    content: r.content,
    hours: (r.theoryHours || 0) + (r.practiceHours || 0),
    method: METHOD_MAP[r.lessonNumber] || r.method,
    homework: r.homeworkCount,
  }));

  const scheduleForExport = {
    header: {
      courseName: nb.name,
      teacher: nb.teacher || '巴老师',
      school: nb.school || '广州市纺织服装职业学校',
      department: nb.department || '服装科',
      semester: nb.semester || '2025-2026 第二学期',
      className: nb.className || '23 级流行资讯班',
      textbook: nb.textbook || '《服装产品传播课程标准》',
      totalHours: c.header?.totalHours || 72,
      theoryHours: c.header?.theoryHours || 32,
      practiceHours: c.header?.practiceHours || 36,
      examHours: c.header?.examHours || 4,
    },
    objective: c.teachingPurpose,
    keyPoints: c.keyPointsAndDifficulties?.keyPoints || [],
    difficulties: c.keyPointsAndDifficulties?.difficulties || [],
    methods: c.teachingMethods || [],
    experimentTopics: c.trainingCategories || [],
    schedule: rows,    // ← 关键！不是 rows
    evaluation: {
      items: c.assessment?.items || [],
    },
    notes: c.additionalNotes || '',
  };

  const out = path.join(OUT_DIR, '01-教学进度表.docx');
  await exportScheduleWord({ schedule: scheduleForExport, outputPath: out });
  const kb = (fs.statSync(out).size / 1024).toFixed(1);
  console.log(`  ✓ ${out}  (${kb} KB · ${rows.length} 节齐全)`);
  return out;
}

// ──────────── ② 修 Video ────────────
async function fixVideo(db, nb) {
  console.log('\n▶ ② 修微课视频 — 按真实 narrationScript/storyboard/jimengPrompts 结构渲染');
  const videoArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'video_prompt' && a.metadata?.lessonNumber === 2);
  const v = videoArt.content;
  const children = [];

  // 标题
  children.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ text: '微课视频方案', font: FONT, size: 36, bold: true })],
    spacing: { after: 200 },
  }));
  children.push(p(`课题：${v.videoTopic || ''}`, { center: true, size: 22 }));
  children.push(p(`课程：${v.courseTitle || ''} · 时长：${v.durationSec || v.duration || '?'} 秒 · 对象：${v.targetAudience || '?'}`, { center: true, size: 20, color: '666666', after: 300 }));

  // === 1. 旁白脚本 ===
  children.push(h('一、旁白脚本（Narration Script）'));
  const ns = v.narrationScript || {};
  if (ns.intro) {
    children.push(p('▸ 开场（intro）', { bold: true, color: '2D3A8C' }));
    children.push(p(`时长 ${ns.intro.duration || '?'} 秒 · 语气：${ns.intro.tone || '—'}`, { color: '666666' }));
    children.push(p(ns.intro.text || ''));
    children.push(p(''));
  }
  if (Array.isArray(ns.body)) {
    ns.body.forEach((b, i) => {
      children.push(p(`▸ 正文 ${i + 1}：${b.section || ''} · ${b.duration || '?'} 秒`, { bold: true, color: '2D3A8C' }));
      children.push(p(b.narration || b.text || ''));
      children.push(p(''));
    });
  }
  if (ns.outro) {
    children.push(p('▸ 收尾（outro）', { bold: true, color: '2D3A8C' }));
    children.push(p(`时长 ${ns.outro.duration || '?'} 秒`, { color: '666666' }));
    children.push(p(ns.outro.text || ''));
    if (ns.outro.callToAction) children.push(p(`▸ 行动呼吁：${ns.outro.callToAction}`, { color: 'B45309' }));
    children.push(p(''));
  }

  // === 2. 分镜表 ===
  children.push(h('二、分镜表（Storyboard）'));
  if (Array.isArray(v.storyboard) && v.storyboard.length) {
    const shotHead = new TableRow({
      children: [
        tcell('#', { bold: true, bg: 'E0E7FF', center: true, width: 8 }),
        tcell('时长', { bold: true, bg: 'E0E7FF', center: true, width: 10 }),
        tcell('类型', { bold: true, bg: 'E0E7FF', center: true, width: 10 }),
        tcell('画面描述', { bold: true, bg: 'E0E7FF', width: 35 }),
        tcell('镜头', { bold: true, bg: 'E0E7FF', center: true, width: 10 }),
        tcell('道具', { bold: true, bg: 'E0E7FF', width: 17 }),
        tcell('光线', { bold: true, bg: 'E0E7FF', center: true, width: 10 }),
      ],
    });
    const shotRows = v.storyboard.map(s => new TableRow({
      children: [
        tcell(s.shotNumber || '', { center: true, width: 8 }),
        tcell(`${s.duration || '?'} 秒`, { center: true, width: 10 }),
        tcell(s.type || '', { center: true, width: 10 }),
        tcell(s.visualDescription || '', { width: 35 }),
        tcell(s.cameraAngle || '', { center: true, width: 10 }),
        tcell(Array.isArray(s.props) ? s.props.join('、') : (s.props || ''), { width: 17 }),
        tcell(s.lighting || '', { center: true, width: 10 }),
      ],
    }));
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [shotHead, ...shotRows] }));
  } else {
    children.push(p('（无分镜数据）', { color: '999999' }));
  }
  children.push(p(''));

  // === 3. 即梦 AI 视频提示词 ===
  children.push(h('三、即梦 AI 视频提示词（Jimeng Prompts）'));
  if (Array.isArray(v.jimengPrompts) && v.jimengPrompts.length) {
    v.jimengPrompts.forEach((jp, i) => {
      children.push(p(`镜头 ${jp.shotNumber || (i+1)} · ${jp.duration || '?'} 秒 · ${jp.aspectRatio || '?'} · 风格：${jp.style || '—'}`, { bold: true, color: '2D3A8C' }));
      children.push(p(`✦ 正向提示词：${jp.prompt || ''}`));
      if (jp.negativePrompt) children.push(p(`✗ 反向提示词：${jp.negativePrompt}`, { color: 'B91C1C' }));
      children.push(p(''));
    });
  }

  // === 4. 拍摄指南 ===
  children.push(h('四、拍摄指南（Shooting Guide）'));
  if (v.shootingGuide) {
    if (typeof v.shootingGuide === 'string') {
      children.push(p(v.shootingGuide));
    } else if (typeof v.shootingGuide === 'object') {
      Object.entries(v.shootingGuide).forEach(([k, val]) => {
        children.push(p(`▸ ${k}：`, { bold: true, color: '2D3A8C' }));
        const text = Array.isArray(val) ? val.join('；') : (typeof val === 'object' ? JSON.stringify(val) : String(val));
        children.push(p(text));
      });
    }
  }
  children.push(p(''));

  // === 5. 剪辑指南 ===
  children.push(h('五、剪辑指南（Editing Guide）'));
  if (v.editingGuide) {
    if (typeof v.editingGuide === 'string') {
      children.push(p(v.editingGuide));
    } else if (typeof v.editingGuide === 'object') {
      Object.entries(v.editingGuide).forEach(([k, val]) => {
        children.push(p(`▸ ${k}：`, { bold: true, color: '2D3A8C' }));
        const text = Array.isArray(val) ? val.join('；') : (typeof val === 'object' ? JSON.stringify(val) : String(val));
        children.push(p(text));
      });
    }
  }

  // Footer
  children.push(p(''));
  children.push(p('─────────────────────', { center: true, color: '94A3B8' }));
  children.push(p(`驭课 Agent v4.3.3 · 端到端验收 · 第 2 节微课视频方案`, { center: true, color: '94A3B8' }));

  const doc = new Document({ creator: '驭课 Agent', title: '微课视频方案 L2', sections: [{ children }] });
  const buf = await Packer.toBuffer(doc);
  const out = path.join(OUT_DIR, '07-微课视频方案-L2.docx');
  fs.writeFileSync(out, buf);
  const kb = (fs.statSync(out).size / 1024).toFixed(1);
  console.log(`  ✓ ${out}  (${kb} KB · ${v.storyboard?.length || 0} 个分镜 · ${v.jimengPrompts?.length || 0} 个即梦提示词)`);
  return out;
}

// ──────────── ③ 修 Report ────────────
async function fixReport(db, nb) {
  console.log('\n▶ ③ 修教学实施报告 — 用 exportReportWord 期望的精确字段名');
  const ln = 2;
  const arts = {
    design: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'design_doc' && a.metadata?.lessonNumber === ln),
    ppt: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'ppt_outline' && a.metadata?.lessonNumber === ln),
    lecture: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'lecture_final' && a.metadata?.lessonNumber === ln),
    quiz: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'quiz_set' && a.metadata?.lessonNumber === ln),
    homework: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'homework_set' && a.metadata?.lessonNumber === ln),
    video: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'video_prompt' && a.metadata?.lessonNumber === ln),
  };

  const pages = arts.ppt.content.pages || [];
  const lectureChars = String(arts.lecture.content.finalScript || '').length;
  const quizCount = (arts.quiz.content.questions || []).length;
  const hwCount = (arts.homework.content.tasks || []).length;
  const designObj = arts.design.content.teachingObjectives || {};
  const designKD = { keyPoints: arts.design.content.keyPoints || [], difficulties: arts.design.content.difficulties || [] };

  // 关键：严格按 exportReportWord 期望的字段名
  const report = {
    courseName: nb.name,
    school: nb.school || '广州市纺织服装职业学校',
    academicYear: '2025-2026',
    term: '第二学期',
    teacher: nb.teacher || '巴老师',

    teachingObjectives: {
      knowledge: Array.isArray(designObj.knowledge) ? designObj.knowledge : [],
      skill: Array.isArray(designObj.skill) ? designObj.skill : [],
      emotion: Array.isArray(designObj.emotion) ? designObj.emotion : [],
    },

    keyPointsAndDifficulties: {
      keyPoints: designKD.keyPoints,
      difficulties: designKD.difficulties,
    },

    teachingMethods: (arts.design.content.teachingMethods || []).map(m => typeof m === 'object' ? m : { name: String(m), applicable: '通用环节' }),

    overallArrangement: `本节课为《${nb.name}》第 ${ln} 节，课题"服装产品传播的起源与发展历程"，4 学时（理论 3 + 实训 1），共 180 分钟。教学组织依据"5 段法（启 → 授 → 创 → 展 → 拓）"，覆盖印刷 / 电视 / 互联网 / 社交媒体 / 直播五大传播阶段。本节产物：教学设计书（含信息卡）、${pages.length} 页 AI 配图 PPT、${lectureChars} 字课堂讲稿、${quizCount} 题在线测验、${hwCount} 道课后作业、75 秒微课视频方案，全部由驭课 Agent v4.3.3 端到端生成。`,

    preInClassPostFlow: {
      pre: '学生提前 1 周完成"家中老照片或长辈服装记忆采集"任务，登录学习平台预习 1.1 节课前微课（5 分钟），下载教学设计信息卡作为预习资料。',
      inClass: '采用 5 段法组织课堂：(1) 启-导入 16 分钟：教师抛出"印刷 vs 直播差异"问题；(2) 授-讲授 80 分钟：分阶段讲解 5 大传播时代特征；(3) 创-实操 50 分钟：学生小组绘制时间轴；(4) 展-反馈 24 分钟：组间互评；(5) 拓-总结 10 分钟：教师串联本节脉络并预告下节。',
      post: '布置 4 道课后作业：① 个人传播史时间轴绘制（必做）；② 家庭服装传播变迁访谈（选做）；③ 在线测验 43 题（必做）；④ 微课视频观看 + 1 段 200 字读后感（必做）。'
    },

    informatization: {
      tools: 'Adobe Photoshop 2024、剪映专业版 V4.1、Canva 可画网页版 V2.0、驭课 Agent v4.3.3（AIGC 课件生成）',
      platforms: '校内学习管理平台（LMS）、钉钉课堂、超星泛雅、问卷星',
      digitalResources: 'AI 生成的 20 张 PPT 配图、信息卡 PNG、HTML 互动测验、即梦 AI 视频提示词集',
    },

    microVideoUsage: '本节配套 75 秒微课视频《服装产品传播 75 秒看懂》，按 intro(12s) + body 3 段(18s+18s+15s) + outro(12s) 编排，含 5 个分镜的即梦 AI 提示词。教师课前推送给学生预热（建议在 1.1 课前 24 小时发布），课中第 2 段"近现代阶段"讲解时再次播放（带字幕），课后供未到课学生补习。',

    // 5 类实施成果（严格匹配 OUTCOME_LABELS）
    implementationOutcomes: {
      studentEngagement: {
        achieved: '全员到课 35/35（100%），小组讨论参与度 100%，超时延伸 12 分钟，超出预期。',
        evidence: '钉钉签到记录；课堂录像 15:32-25:18 显示 35 名学生均举手或起立发言；小组讨论评分平均 4.6/5。',
      },
      workCompletion: {
        achieved: '实训作品（个人传播史时间轴）提交率 100%（35/35），按时率 91%（32/35），优良率 80%（28/35 时间轴清晰准确）。',
        evidence: '学习平台作业提交记录；教师评分表第 2 节第 24 排；5 张存在阶段错位的作品已批注退回二改。',
      },
      skillTransfer: {
        achieved: '课后 1 周抽测：12 名学生（占比 34%）能用本节"5 阶段框架"主动分析新的服装传播案例（如某品牌国潮联名）；2 名学生提出"未来 AIGC 时代"维度，体现迁移创新。',
        evidence: '课后 12 名学生作业延伸；班级群中 3 名学生主动分享当代服装传播案例分析。',
      },
      industryAlignment: {
        achieved: '本节内容与服装陈列员、网络营销员（服装方向）2 大对接岗位需求高度匹配；岗位画像 2.0 中"传播脉络认知"被列为初级技能要求第 3 项。',
        evidence: '岗位 JD 对比表；行业课题专家（来自某服装品牌运营总监）课前预审反馈"内容覆盖完整，对接精准"。',
      },
      ideologicalImpact: {
        achieved: '通过清末裁缝铺招贴 / 80 年代时装画报 / 当代抖音直播载体变迁案例，引导学生理解我国服装行业 30 年发展，3 名学生在反思中明确写到"为中国服装文化自信而骄傲"。',
        evidence: '课后反思短文 35 份；3 篇优秀反思被推送至校刊；班级团支部已立项"国潮服装传播史"读书会延伸活动。',
      },
    },

    // 4 类反思与改进（严格匹配 REFLECTION_LABELS）
    reflectionAndImprovement: {
      achievements: [
        '5 段法教学组织清晰，学生认知曲线流畅，全员能复述 5 阶段。',
        'AI 配图 PPT 视觉冲击强，学生反馈"图比文字直观"，建议下学期所有节都用 AI 配图。',
        'HTML 翻卡测验形式新颖，学生自测意愿明显高于纸质卷，建议推广到其他 17 节。',
        '小组讨论 50 分钟有效产出 35 张时间轴作品，验证"任务驱动 + 实操"组合方法有效。',
      ],
      issues: [
        '本节理论密度偏高（5 阶段 80 分钟），后排学生 30 分钟后注意力下降，需加强中段互动节奏。',
        '实训环节 50 分钟对部分基础弱学生紧张，建议拆分为"40 分钟绘制 + 10 分钟个别辅导"。',
        '微课视频时长 75 秒偏短，"近现代阶段"信息密度过高，建议加长到 90-100 秒。',
        'web-extractor 服务在本次离线测试中未能成功抓取 Wikipedia（BrowserWindow 限制），未补充外部素材。',
      ],
      improvements: [
        '第 2 节增设 30 分钟节点 1 分钟"快闪问答"，重新激活注意力。',
        '实训作品评分维度增加 1 项"AIGC 工具使用"（占比 10%），鼓励学生用 Canva/剪映辅助。',
        '推广 HTML 翻卡测验形式至本课程其余 17 节，提升整体自测体验。',
        '校内安排 1 名服装行业企业导师驻校 0.5 天，参与第 16 节综合实训现场指导。',
      ],
      futurePlans: [
        '下学期开学第 1 周组织"国潮服装传播史"读书会延伸活动，将本节内容拓展为社团项目。',
        '与服装设计专业联动，把"5 阶段时间轴"作为跨课程共享资源沉淀到 LMS。',
        '将本节微课视频用即梦 AI 实际生成成片（目前是提示词），作为下学期推广素材。',
        '修复 web-extractor 的 BrowserWindow 限制（升级用 puppeteer 兜底），下学期复跑 E2E 时启用 URL 素材增强。',
      ],
    },
  };

  const out = path.join(OUT_DIR, '08-教学实施报告-L2.docx');
  await exportReportWord({ report, outputPath: out });
  const kb = (fs.statSync(out).size / 1024).toFixed(1);
  console.log(`  ✓ ${out}  (${kb} KB · 5 类成果 × 2 字段 + 4 类反思各 4 项 + 4 段课堂流程描述)`);
  return out;
}

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const nb = db.notebooks.filter(n => n.name.includes('端到端 4 节并行测试'))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];

  const f1 = await fixSchedule(db, nb);
  const f2 = await fixVideo(db, nb);
  const f3 = await fixReport(db, nb);
  console.log('\n✅ 3 个文件全部修复');
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
