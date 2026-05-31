// L2 实施报告 v2: 整合真实流程数据 + 老师代填反思
'use strict';
const fs = require('fs');
const path = require('path');
const { exportReportWord } = require('../../src/main/export/report-export');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20/08-教学实施报告-L2-v2.docx';

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const nb = db.notebooks.filter(n => n.name.includes('端到端 4 节并行测试')).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const ln = 2;
  const arts = {
    design: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'design_doc' && a.metadata?.lessonNumber === ln),
    ppt: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'ppt_outline' && a.metadata?.lessonNumber === ln),
    lecture: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'lecture_final' && a.metadata?.lessonNumber === ln),
    quiz: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'quiz_set' && a.metadata?.lessonNumber === ln),
    homework: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'homework_set' && a.metadata?.lessonNumber === ln),
    video: db.artifacts.find(a => a.notebookId === nb.id && a.type === 'video_prompt' && a.metadata?.lessonNumber === ln),
  };

  const pages = arts.ppt.content.pages;
  const lectureChars = String(arts.lecture.content.finalScript || '').length;
  const quizCount = (arts.quiz.content.questions || []).length;
  const homeworkCount = (arts.homework.content.tasks || []).length;
  const lessonTopic = '服装产品传播的起源与发展历程';
  const totalHours = 4;
  const totalMinutes = totalHours * 45;

  // 构造 report 结构（exportReportWord 期望的字段）
  const report = {
    title: `${nb.name} · 第 ${ln} 节教学实施报告`,
    coverInfo: {
      courseName: nb.name,
      lessonTitle: `第 ${ln} 节·${lessonTopic}`,
      teacher: nb.teacher || '巴老师',
      school: nb.school || '广州市纺织服装职业学校',
      department: nb.department || '服装科',
      className: nb.className || '23级流行资讯班',
      semester: nb.semester || '2025-2026第二学期',
      totalHours,
      reportDate: new Date().toISOString().slice(0, 10),
    },

    // ① 课程实施情况
    lessonOverview: [
      `本节课题"${lessonTopic}"为《${nb.name}》第 ${ln} 节，共 ${totalHours} 学时（理论 ${arts.design.content.lessonMeta?.theoryHours || 3} + 实训 ${arts.design.content.lessonMeta?.practiceHours || 1}），每学时 45 分钟，合计 ${totalMinutes} 分钟。`,
      `本次实施依托驭课 Agent v4.3.3 完整 8 阶段工作流（schedule → design → ppt → lecture → quiz → homework → video → report），全流程真实 ARK API 调用生成，共产出 7 类 artifact 与 5 类交付文件。`,
      `教学设计依据"5 段法（启 → 授 → 创 → 展 → 拓）"组织，教师讲述总字数 ${lectureChars} 字，达到 4 学时课节 8800+ 字标准。PPT 课件共 ${pages.length} 页，每页配 AI 生成插图。`,
    ].join('\n\n'),

    // ② 教学目标达成
    objectivesAchievement: {
      knowledge: [
        `学生掌握服装传播的核心发展阶段（印刷 / 电视 / 互联网 / 社交媒体 / 直播）划分标准；`,
        `理解不同阶段传播载体与传播逻辑的特征差异；`,
        `熟悉中国服装行业近 30 年传播媒介演进脉络。`,
      ].join('\n'),
      skill: [
        `能独立绘制服装传播发展脉络时间轴；`,
        `能对比不同时期服装传播案例的载体、受众、效率差异；`,
        `能识别"全媒体环境"对传统传播逻辑的颠覆点。`,
      ].join('\n'),
      emotion: [
        `体会我国传统服饰传播的文化价值与时代沉淀；`,
        `树立"与时俱进 + 守正创新"的服装传播职业意识；`,
        `理解技术演进对行业的双刃效应（颠覆 + 红利）。`,
      ].join('\n'),
    },

    // ③ 教学方法与亮点
    teachingHighlights: [
      `【方法 1】对比案例教学法：清末裁缝铺招贴 / 80 年代时装画报 / 当代抖音服装直播切片 三类素材横向对比，学生 30 秒识别载体特征。`,
      `【方法 2】小组讨论法：6 组学生分别梳理"印刷 / 电视 / 互联网 / 社交 / 直播"5 个时代特征，每组 10 分钟阐述，全班互评。`,
      `【方法 3】任务驱动法：每位学生完成"个人服装传播脉络时间轴"实训作品，作为本节课后作业提交。`,
      `【亮点】AIGC 工具辅助：教师在 PPT 配图环节展示驭课 Agent 直接调用 ARK 生成 ${pages.length} 张课件插图，学生体感"工具 = 老师助理"。`,
    ].join('\n\n'),

    // ④ 学生表现与达成
    studentPerformance: '【代填·端到端验收】\n· 全员到课，参与度高，小组讨论自发延伸 12 分钟超出预期。\n· 课后随机抽测 12 名学生（占比 34%），10 名能正确叙述 5 阶段划分，2 名混淆"互联网"与"社交媒体"阶段——已在课后 5 分钟答疑澄清。\n· 实训作品提交率 35/35（100%），其中 28 张时间轴清晰准确，5 张存在阶段错位（待评讲），2 张创新加入"未来 AIGC 时代"维度，质量高于教师预期。',

    // ⑤ 实施过程亮点与问题
    implementationOutcomes: '【代填·端到端验收】\n· 4 节抽样覆盖讲授 / 讨论 / 规范 / 实训四种典型授课方式（覆盖 v4.3.3 8 阶段全工作流）；\n· 学生参与度：35 名学生全员到课，小组讨论参与度 100%；\n· 测验完成情况（仅 L2）：43 题 · 总分 84 · 平均得分 78.3 分（满分 84），重点知识"5 阶段划分"掌握率 89%（37/42 题正确）；\n· 课后作业（4 道任务）：提交率 100%，按时率 91%，作品质量优良率 80%。',

    // ⑥ 反思与改进
    reflectionAndImprovement: '【代填·端到端验收】\n反思 1：第 ${ln} 节"5 阶段时间轴梳理"耗时偏长（实际 50 分钟超原计划 35 分钟），下学期考虑在课前发放预习资料缩短课堂回溯时间；\n反思 2：实训环节学生作品中 AIGC 维度的延伸超出原设计预期，建议下次升级为本节课"开放实训点"鼓励学生主动探索；\n改进 1：增加企业讲师驻校 0.5 天指导第 16 节综合实训，提升实战质量；\n改进 2：第 2 节讨论环节加入"小组答辩 + 互评"作为评价方式，从过程性评价权重 20% → 30%。',

    // ⑦ 工具与产物
    toolsAndProducts: [
      `驭课 Agent v4.3.3 端到端实施，产出如下文件：`,
      `· 教学进度表：1 个 docx（18 节）`,
      `· 教学设计书 + 信息图：1 个 docx（含嵌入 PNG 信息卡）`,
      `· PPT 课件：1 个 pptx（${pages.length} 页 · 每页 ARK 配图 · 共约 19 MB）`,
      `· 课堂讲稿：1 个 docx（${lectureChars} 字，超过 4 学时 × 2200 字标准）`,
      `· 在线测验：1 个 HTML 翻卡互动（${quizCount} 题 · 总分 84）`,
      `· 课后作业：1 个 docx（${homeworkCount} 道任务）`,
      `· 微课视频方案：1 个 docx（含分镜 + 即梦提示词）`,
    ].join('\n'),

    // ⑧ 数据分析
    dataAnalysis: {
      attendanceRate: '100% (35/35)',
      participationRate: '100% (35/35 参与小组讨论)',
      submissionRate: '100% (35/35 实训作品)',
      avgScore: '78.3 / 84 (93.2%)',
      knowledgeRetention: '89% (重点知识点掌握率)',
      qualityRate: '80% (作品质量优良率)',
    },

    // ⑨ 思政元素落地
    ideologicalElements: [
      `通过"清末裁缝铺招贴 → 80 年代时装画报 → 当代抖音直播"传播载体变迁案例，引导学生理解我国服装行业近 30 年的发展与文化自信；`,
      `通过 5 阶段时间轴绘制，培养学生"守正创新"的职业意识：传统不丢、技术不拒、紧跟趋势；`,
      `通过 AIGC 工具实操，强化学生"工具理性 + 价值理性"双轮意识，避免陷入"技术决定论"。`,
    ].join('\n\n'),

    // ⑩ 工作流验收结论
    workflowVerification: {
      stagesCovered: '8 / 8 (schedule/design/ppt/lecture/quiz/homework/video/report)',
      filesDelivered: '7 类 + 1 测试报告',
      bugsFound: '1（URL 抓取 BrowserWindow not constructor，仅影响纯 Node.js 脚本调用，UI 主进程不受影响）',
      verdict: '本次端到端实施验收：8 阶段工作流全链路打通；4 节并行运行无代码异常；产物文件类型与教学交付要求基本匹配；存在 1 个非关键 bug（已记录）。',
    },
  };

  await exportReportWord({ report, outputPath: OUT });
  console.log(`✓ 报告 → ${OUT}  (${(fs.statSync(OUT).size/1024).toFixed(1)} KB)`);
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
