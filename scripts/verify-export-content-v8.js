/**
 * verify-export-content-v8.js — 导出物级验证（v4.3.3 Round 19 · 2026-05-20）
 *
 * 解决问题：schema 守卫只能挡"错字段名"，不能保证最终 docx 里**关键内容真的存在**。
 *   codex 反馈：「assertReportSchema 只要求三选一存在，不能保证报告内容完整」
 *               「micro-video-word.js 受众/剪辑节奏读错字段，老师填的内容落不到 Word 里」
 *
 * 本脚本做"真实导出 → 反解包 → 正文断言"端到端验证：
 *   ① 构造 minimum-viable 正确 schema 的 artifact
 *   ② 调用真实导出函数生成 .docx 到临时目录
 *   ③ 用 jszip 解包 word/document.xml，提取所有 <w:t> 文本
 *   ④ 断言"关键字段值"必须出现在正文里（而不是落空/[object Object]/默认 fallback）
 *
 * 覆盖：
 *   - schedule-word.js
 *   - report-export.js（exportReportWord）
 *   - micro-video-word.js
 *
 * 验证 verify:gate 串联：package.json 已加 `node scripts/verify-export-content-v8.js`
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');

let pass = 0;
let fail = 0;
const failures = [];

function test(name, fn) {
  return Promise.resolve()
    .then(() => fn())
    .then(() => { pass += 1; console.log(`  ✓ ${name}`); })
    .catch((err) => {
      fail += 1;
      failures.push({ name, error: err.message });
      console.log(`  ✗ ${name}\n    ${err.message}`);
    });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const TMP_DIR = path.join(os.tmpdir(), `yuke-export-verify-${Date.now()}`);
fs.mkdirSync(TMP_DIR, { recursive: true });

// ── 工具：解 docx 提取正文 ─────────────────────────────────────────────────
async function readDocxText(docxPath) {
  const buf = fs.readFileSync(docxPath);
  const zip = await JSZip.loadAsync(buf);
  const docXml = await zip.file('word/document.xml').async('string');
  // 提取所有 <w:t ...>text</w:t> 内容，按文档顺序拼接
  const matches = docXml.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || [];
  return matches.map((m) => m.replace(/<w:t[^>]*>/, '').replace(/<\/w:t>/, '')).join(' ');
}

function assertContains(text, needle, label) {
  assert(text.includes(needle), `导出 docx 正文缺关键字段 ${label || ''}："${needle}"（前 200 字：${text.slice(0, 200)}…）`);
}

function assertNotContains(text, needle, label) {
  assert(!text.includes(needle), `导出 docx 正文不应含 ${label || ''}："${needle}"`);
}

// ── 测试主体 ──────────────────────────────────────────────────────────────
async function main() {
  console.log('═══ verify-export-content-v8 · 导出物级正文断言 ═══');
  console.log('TMP_DIR:', TMP_DIR);

  // ───────── 1. schedule-word.js ─────────
  console.log('\n【1】schedule-word.js 导出正文断言');

  await test('schedule docx 正文含课程名/教师/进度表行内容', async () => {
    const { exportScheduleWord } = require('../src/main/export/schedule-word');
    const schedule = {
      header: {
        courseName: '服装产品传播', teacher: '巴老师', school: '广州纺校',
        semester: '2026 春', totalHours: 4, theoryHours: 2, practiceHours: 2,
      },
      schedule: [
        { week: 1, session: 1, content: '导入新课·POP 海报案例', hours: 2, homework: 0, method: '讲授+案例' },
        { week: 1, session: 2, content: '实操练习·POP 设计', hours: 2, durationMinutes: 120, homework: 1, method: '实训' },
      ],
      evaluation: { rules: ['过程性 30%', '终结性 70%'] },
    };
    const out = path.join(TMP_DIR, 'schedule.docx');
    await exportScheduleWord({ schedule, outputPath: out });
    assert(fs.existsSync(out), 'docx 未生成');
    const text = await readDocxText(out);
    assertContains(text, '服装产品传播', '课程名');
    assertContains(text, '导入新课', '进度表第 1 行内容');
    assertContains(text, '实操练习', '进度表第 2 行内容');
    assertContains(text, '2（120 分钟）', '第 2 节同时保留学时和实际分钟');
    assertContains(text, '讲授+案例', '授课方式');
    // 关键字段未落空
    assertNotContains(text, '[object Object]', '对象误 toString');
    // 老师反馈(2026-06-01)：学时拆分渲染——examHours 未给(=0)时旧代码 `考核 ${examHours||4}` 会显示"考核 4"，
    //   造成"理论2+实训2+考核4=8≠总4"。修后：只显示 >0 拆分项，不得出现"考核 4"，且理论/实训正常显示。
    assertContains(text, '理论 2', '学时拆分含理论 2');
    assertContains(text, '实训 2', '学时拆分含实训 2');
    assertNotContains(text, '考核 4', 'examHours=0 不得被硬编码兜底显示成"考核 4"（H14）');
    assertNotContains(text, '理论 32', 'theoryHours 不得被硬编码兜底显示成 32');
    assertNotContains(text, '实训 36', 'practiceHours 不得被硬编码兜底显示成 36');
  });

  await test('schedule docx · 老字段 rows + lessonNumber 抛 schema 错（不生成空 docx）', async () => {
    const { exportScheduleWord } = require('../src/main/export/schedule-word');
    let threw = false;
    try {
      await exportScheduleWord({
        schedule: { rows: [{ lessonNumber: 1, theoryHours: 2, homeworkCount: 1 }] },
        outputPath: path.join(TMP_DIR, 'schedule-bad.docx'),
      });
    } catch (e) {
      threw = /schedule\.rows|lessonNumber|Bug #1/.test(e.message);
    }
    assert(threw, 'schedule schema 守卫未拦住老字段名（应抛错而不是静默生成）');
  });

  // ───────── 2. report-export.js ─────────
  console.log('\n【2】report-export.js exportReportWord 正文断言');

  await test('report docx 正文含 5 类实施成效 + 4 类反思 + 5 段课中流程', async () => {
    const { exportReportWord } = require('../src/main/export/report-export');
    const report = {
      courseName: '服装产品传播',
      school: '广州纺校', teacher: '巴老师',
      teachingObjectives: { knowledge: ['认识 POP 设计原理'], skill: ['掌握布局方法'], emotion: ['理解传播责任'] },
      implementationOutcomes: {
        studentEngagement: { achieved: '到课率 95%', evidence: '点名记录' },
        workCompletion: { achieved: '作品全交', evidence: '提交统计' },
        skillTransfer: { achieved: '能独立设计', evidence: '作品评分' },
        industryAlignment: { achieved: '对标行业标准', evidence: '企业反馈' },
        ideologicalImpact: { achieved: '文化自信增强', evidence: '课后访谈' },
      },
      reflectionAndImprovement: {
        achievements: ['案例驱动效果好'],
        issues: ['软件熟练度参差'],
        improvements: ['增加预热环节'],
        futurePlans: ['引入新案例'],
      },
      // service.normalizeReport 真实 schema：preClass.{tasks[],outcome} + inClassPhases[] + postClass.{homework[],feedback}
      preInClassPostFlow: {
        preClass: { tasks: ['推送预习视频', '阅读 POP 海报资料'], outcome: '初步认识 POP 概念' },
        inClassPhases: [
          { phase: '导入新课', duration: '15 min', highlight: '案例驱动入门', teacherActions: '展示案例', studentActions: '观察讨论' },
          { phase: '知识讲授', duration: '25 min', highlight: '原理梳理',     teacherActions: '讲解原理', studentActions: '听讲笔记' },
          { phase: '实操练习', duration: '60 min', highlight: '动手设计',     teacherActions: '巡视指导', studentActions: '动手设计' },
          { phase: '互查反馈', duration: '15 min', highlight: '互评互鉴',     teacherActions: '组织互评', studentActions: '互评打分' },
          { phase: '总结升华', duration: '10 min', highlight: '总结提升',     teacherActions: '总结要点', studentActions: '分享心得' },
        ],
        postClass: { homework: ['上传作品到学习通', '完成自评表'], feedback: '24h 内点评' },
      },
    };
    const out = path.join(TMP_DIR, 'report.docx');
    await exportReportWord({ report, outputPath: out });
    const text = await readDocxText(out);
    assertContains(text, '到课率 95%', '实施成效·学生参与度·achieved');
    assertContains(text, '案例驱动效果好', '反思·主要成效');
    // v4.3.3 Round 19 修复（codex 反馈）：5 段法必须含教师活动+学生活动（不再只 highlight）
    assertContains(text, '展示案例', '课中流程·导入新课·教师活动');
    assertContains(text, '互评打分', '课中流程·互查反馈·学生活动');
    assertContains(text, '15 min', '课中流程·段时长');
    assertContains(text, '推送预习视频', '课前任务[0]');
    assertContains(text, '上传作品到学习通', '课后任务[0]');
    assertContains(text, '24h 内点评', '课后反馈机制');
    assertNotContains(text, '[object Object]', '对象误 toString');
  });

  await test('report docx · 老字段 lessonOverview / objectivesAchievement 抛 schema 错', async () => {
    const { exportReportWord } = require('../src/main/export/report-export');
    let threw = false;
    try {
      await exportReportWord({
        report: { lessonOverview: 'x', objectivesAchievement: 'y', teachingHighlights: 'z' },
        outputPath: path.join(TMP_DIR, 'report-bad.docx'),
      });
    } catch (e) {
      threw = /lessonOverview|交付问题 #5|老字段名/.test(e.message);
    }
    assert(threw, 'report schema 守卫未拦住老字段名');
  });

  // ───────── 3. micro-video-word.js（codex 重点指出的字段遗漏）─────────
  console.log('\n【3】micro-video-word.js 正文断言（codex 反馈字段遗漏修复）');

  await test('micro-video docx 正文含老师填的 targetAudience / rhythm / platforms / subtitles', async () => {
    const { exportMicroVideoWord } = require('../src/main/export/micro-video-word');
    const microVideo = {
      courseTitle: '服装产品传播',
      videoTopic: 'POP 海报设计三步法',
      durationSec: 90,
      // 服务真实字段名：targetAudience（codex 反馈修复点 1）
      targetAudience: '中职服装专业二年级学生',
      narrationScript: {
        intro: { text: '导入提问·什么是 POP？', duration: 10, tone: '提问式' },
        body: [
          { section: '原理', narration: '色彩对比与视觉层次', duration: 30 },
          { section: '案例', narration: '快闪店海报真实案例', duration: 30 },
        ],
        outro: { text: '动手试试设计你的第一张 POP', duration: 20, callToAction: '上传到学习通' },
      },
      storyboard: [
        { shotNumber: 1, duration: 10, type: 'intro', visualDescription: '教师特写引入提问', cameraAngle: '近景' },
        { shotNumber: 2, duration: 60, type: 'content', visualDescription: '屏幕示范设计步骤', cameraAngle: '中景' },
        { shotNumber: 3, duration: 20, type: 'outro', visualDescription: '学生作品展示墙', cameraAngle: '远景' },
      ],
      jimengPrompts: [
        { shotNumber: 1, prompt: '中职教师面对镜头提问，POP 海报案例', aspectRatio: '9:16', style: '写实教学风', duration: 10 },
        { shotNumber: 2, prompt: '电脑屏幕演示 POP 设计流程', aspectRatio: '9:16', style: '写实教学风', duration: 60 },
        { shotNumber: 3, prompt: '教室墙面展示学生 POP 作品', aspectRatio: '9:16', style: '写实教学风', duration: 20 },
      ],
      shootingGuide: {
        equipmentRecommendation: ['手机 iPhone 13', '三脚架', '领夹麦'],
        location: '服装实训室白墙背景',
        lightingTips: '顺光为主',
        soundTips: '领夹麦距 15cm',
        presenterTips: '眼神看镜头',
      },
      // 服务真实字段：rhythm / transitions[] / music{} / subtitles{} / platforms[]
      editingGuide: {
        rhythm: '开头快·中间稳·结尾收',                            // codex 反馈修复点 2（之前读 eg.pace 落空）
        transitions: ['横向滑动', '渐隐切换'],                      // 之前直接拼接，应 join(' / ')
        music: { type: '轻快电子', volume: '人声前置，BGM -20dB' },
        subtitles: { style: '白底黑字方块字幕', keyPoints: '关键名词强调' },  // 之前 [object Object]
        platforms: ['抖音', '视频号', '学习通'],                    // 服务输出，导出器之前读 eg.tools 完全漏
      },
    };
    const out = path.join(TMP_DIR, 'video.docx');
    await exportMicroVideoWord({
      microVideo, outputPath: out,
      courseName: '服装产品传播', lessonNumber: 2, videoTopic: 'POP 海报设计三步法',
    });
    const text = await readDocxText(out);

    // ① 受众（codex 反馈点）—— 必须读到 targetAudience 而不是 fallback 默认值
    assertContains(text, '中职服装专业二年级学生', '受众·targetAudience');
    assertNotContains(text, '中职二年级学生', '受众 fallback 默认值（应被 targetAudience 覆盖）');

    // ② 剪辑节奏（codex 反馈点）—— eg.rhythm 必须显示
    assertContains(text, '开头快·中间稳·结尾收', '剪辑节奏·rhythm');

    // ③ 转场 join 后的字符串
    assertContains(text, '横向滑动 / 渐隐切换', '转场 transitions[] join');
    assertNotContains(text, '[object Object]', '对象误 toString');

    // ④ 字幕拆分（service 是对象 {style, keyPoints}）
    assertContains(text, '白底黑字方块字幕', '字幕·style');
    assertContains(text, '关键名词强调', '字幕·keyPoints');

    // ⑤ 投放平台（service 是 platforms[]，旧导出器读 eg.tools 完全漏）
    assertContains(text, '抖音 / 视频号 / 学习通', '投放平台·platforms[]');

    // ⑥ 旁白脚本主体内容
    assertContains(text, '色彩对比与视觉层次', 'body[0].narration');
    assertContains(text, '动手试试设计你的第一张 POP', 'outro.text');

    // ⑦ 分镜表（每镜头 visualDescription 都要进表格单元格）
    assertContains(text, '教师特写引入提问', 'storyboard[0].visualDescription');
    assertContains(text, '屏幕示范设计步骤', 'storyboard[1].visualDescription');
    assertContains(text, '学生作品展示墙', 'storyboard[2].visualDescription');

    // ⑧ 即梦提示词
    assertContains(text, '电脑屏幕演示 POP 设计流程', 'jimengPrompts[1].prompt');

    // ⑨ 拍摄指南字段
    assertContains(text, '服装实训室白墙背景', 'shootingGuide.location');
  });

  await test('micro-video docx · 缺 narrationScript 抛 schema 错', async () => {
    const { exportMicroVideoWord } = require('../src/main/export/micro-video-word');
    let threw = false;
    try {
      await exportMicroVideoWord({
        microVideo: { storyboard: [], jimengPrompts: [] },
        outputPath: path.join(TMP_DIR, 'video-bad.docx'),
        courseName: 'x',
      });
    } catch (e) {
      threw = /narrationScript/.test(e.message);
    }
    assert(threw, 'video schema 守卫未拦住缺 narrationScript');
  });

  // ───────── 4. 讲稿分段朗读（Codex R2 真实行为测试，await import ESM）─────────
  console.log('\n【4】lecture-speech-utils 分段算法行为测试（Codex 审计第2轮）');
  const { pathToFileURL } = require('url');
  const speechUrl = pathToFileURL(path.resolve(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'lecture-speech-utils.mjs')).href;
  const speech = await import(speechUrl);

  await test('R2 · 500 字无标点文本：所有 chunk 都 ≤ 180（超长句硬切）', async () => {
    const long = '啊'.repeat(500);
    const chunks = speech.splitScriptIntoChunks(long, 180);
    assert(chunks.length > 0, '应切出多个块');
    assert(chunks.every((c) => c.length <= 180), `存在超长块：${chunks.map((c) => c.length).join(',')}`);
    // 内容不丢（无标点纯字符）
    assert(chunks.join('').length === 500, `内容丢失：合计 ${chunks.join('').length} ≠ 500`);
  });

  await test('R2 · 超长逗号句在逗号断 + 每块 ≤ 180', async () => {
    const longComma = '词，'.repeat(150); // 450 字
    const chunks = speech.splitScriptIntoChunks(longComma, 180);
    assert(chunks.every((c) => c.length <= 180), '逗号句未保证 ≤ 180');
  });

  await test('R2 · 普通中文段落顺序与内容不丢', async () => {
    const normal = '第一句话。第二句话！第三句话？第四句话；';
    const chunks = speech.splitScriptIntoChunks(normal, 180);
    const joined = chunks.join('').replace(/\s/g, '');
    assert(joined === normal.replace(/\s/g, ''), `内容/顺序变了：${joined}`);
  });

  await test('R2 · cleanScriptForSpeech 去 markdown 标记', async () => {
    const md = '## 第 1 页\n**教师讲述：** 内容\n- 要点一';
    const clean = speech.cleanScriptForSpeech(md);
    assert(!/[#*\-]/.test(clean.replace(/[一-龥]/g, '')), `markdown 残留：${clean}`);
    assert(/教师讲述/.test(clean) && /内容/.test(clean), '正文被误删');
  });

  // ───────── 5. 导出前质检门禁（簇P0-2 · Codex 第2轮）─────────
  console.log('\n【5】导出前质检门禁：占位/封面/概览/锚点 硬拦截（Codex 第2轮审计）');

  await test('门禁 · 占位话术页判 block（"本页围绕课堂目标进行结构化讲解"）', async () => {
    const gate = require('./verify-delivery-gate');
    const r = gate.checkPlaceholderPages(
      [{ pageNumber: 11, title: '能力图谱', summary: '本页围绕课堂目标进行结构化讲解' }], 'L2');
    assert(r.length === 1 && r[0].level === 'block' && r[0].code === 'placeholder-page', '占位页未被判 block');
  });

  await test('门禁 · 空内容页判 block（真根因：导出期渲染成占位文案）', async () => {
    const gate = require('./verify-delivery-gate');
    // 真机验证发现：占位文案是 ppt.js 在 keyContent/summary 为空时硬编码兜底注入，
    //   文本正则扫 JSON 扫不到 → 必须按"空内容页"拦。模拟限流兜底产生的空页：
    const r = gate.checkEmptyContentPages([
      { pageNumber: 2, pageType: 'content', title: '学习路径', keyContent: [], summary: '' },
      { pageNumber: 4, pageType: 'content', title: '档案三要素', keyContent: ['基本信息', '成长记录'], summary: '' },
      { pageNumber: 1, pageType: 'cover', title: '本节开篇', keyContent: [], summary: '' }, // 封面空内容豁免
    ], 'L2');
    assert(r.length === 1 && r[0].code === 'empty-content-page' && r[0].where.includes('P2'),
      `空内容页拦截不对：${JSON.stringify(r)}`);
  });

  // G3（2026-07-03）契约升级：旧断言"有 diagram 就不算空"被真实生产证据推翻——
  //   0613 第1节 P7 带 diagram=flowchart 却从未渲染，导出成空心文字页照样交付。
  //   新契约：diagram 只有**已渲染**（页上有 imagePath/imageUrl）才承载内容；
  //   未渲染 + 正文空 → block（code=diagram-not-rendered，指向"先跑配图"）。
  await test('门禁 · diagram 渲染覆盖（未渲染拦 / 已渲染放）', async () => {
    const gate = require('./verify-delivery-gate');
    // ① 未渲染 + 正文空 → 必须拦，且给"先配图"的可执行提示
    const r1 = gate.checkEmptyContentPages([
      { pageNumber: 5, pageType: 'content', title: '能力图谱', keyContent: [], summary: '', diagram: { diagramType: 'radar' } },
    ], 'L2');
    assert(r1.length === 1 && r1[0].code === 'diagram-not-rendered', `未渲染 diagram 空页未拦或 code 错：${JSON.stringify(r1)}`);
    // ② 已渲染（有 imagePath）→ 内容在图里，不算空
    const r2 = gate.checkEmptyContentPages([
      { pageNumber: 5, pageType: 'content', title: '能力图谱', keyContent: [], summary: '', diagram: { diagramType: 'radar' }, imagePath: 'C:/x/diagram-5.png' },
    ], 'L2');
    assert(r2.length === 0, `已渲染 diagram 页被误判空：${JSON.stringify(r2)}`);
  });

  await test('门禁 · 正常内容页不误伤', async () => {
    const gate = require('./verify-delivery-gate');
    const r = gate.checkPptPagesForExport(
      [{ pageNumber: 1, pageType: 'cover', title: '学习档案与能力图谱' },
       { pageNumber: 2, pageType: 'content', title: '档案三要素', sourceDesignSection: 'phases.授-讲授', keyContent: ['基本信息', '成长记录', '能力证据'] }], 'L2');
    assert(r.filter((x) => x.level === 'block').length === 0, `正常页被误判 block：${JSON.stringify(r)}`);
  });

  await test('门禁 · 封面缺主题 / 概览<4 判 block', async () => {
    const gate = require('./verify-delivery-gate');
    assert(gate.checkCoverHasTopic([{ pageType: 'cover', title: '' }]).some((x) => x.code === 'cover-no-topic'), '封面空标题未拦');
    assert(gate.checkOverviewSections([{ pageType: 'overview', title: '目录', keyContent: ['A', 'B'] }]).some((x) => x.code === 'overview-too-few'), '概览<4 未拦');
    assert(gate.checkOverviewSections([{ pageType: 'overview', title: '目录', keyContent: ['A', 'B', 'C', 'D'] }]).length === 0, '概览=4 误伤');
  });

  await test('门禁 · design-first 无锚点页 block；legacy 全无锚点降级 warn（迁移安全）', async () => {
    const gate = require('./verify-delivery-gate');
    const df = gate.checkPageAnchors([
      { pageNumber: 1, pageType: 'cover', title: '封面' },
      { pageNumber: 2, pageType: 'content', title: 'X', sourceDesignSection: 'phases.授-讲授' },
      { pageNumber: 3, pageType: 'content', title: 'Y' }], 'L2');
    assert(df.filter((x) => x.level === 'block').length === 1 && df.find((x) => x.level === 'block').where.includes('P3'), 'design-first 无锚点页未硬拦');
    const legacy = gate.checkPageAnchors([{ pageNumber: 2, pageType: 'content', title: 'X' }, { pageNumber: 3, pageType: 'content', title: 'Y' }], 'L2');
    assert(legacy.length === 2 && legacy.every((x) => x.level === 'warn'), 'legacy 笔记本被误硬拦（应降级 warn）');
  });

  // 注：门禁在 IPC 层（export.handlers.js ppt:exportCourse）并入 blockingIssues，
  //   不碰 H1 的 publication-contracts.js。这里直接断言 IPC 层用的同一段逻辑。
  await test('门禁 · 占位页 → blockingIssues 串（IPC 层合并逻辑）拦下导出', async () => {
    const gate = require('./verify-delivery-gate');
    const pages = [
      { pageNumber: 1, pageType: 'cover', title: '学习档案与能力图谱' },
      { pageNumber: 11, pageType: 'content', title: '能力图谱', summary: '本页围绕课堂目标进行结构化讲解', sourceDesignSection: 'phases.创-实操' },
    ];
    // 复刻 export.handlers.js 的合并：取 block 项 → 字符串
    const gateBlocks = gate.checkPptPagesForExport(pages, 'PPT')
      .filter((it) => it.level === 'block').map((it) => `[${it.where}] ${it.detail}`);
    assert(gateBlocks.some((m) => /占位|结构化讲解/.test(m)), `占位页未进 blockingIssues：${JSON.stringify(gateBlocks)}`);
  });

  await test('门禁 · 干净 PPT 无 block 串（不误伤正常导出）', async () => {
    const gate = require('./verify-delivery-gate');
    const pages = [
      { pageNumber: 1, pageType: 'cover', title: '开学安全教育第一课' },
      { pageNumber: 2, pageType: 'content', title: '校园安全要点', sourceDesignSection: 'phases.授-讲授', keyContent: ['消防', '交通', '食品'] },
      { pageNumber: 3, pageType: 'content', title: '应急演练', sourceDesignSection: 'phases.创-实操', keyContent: ['集合', '疏散', '清点'] },
    ];
    const gateBlocks = gate.checkPptPagesForExport(pages, 'PPT').filter((it) => it.level === 'block');
    assert(gateBlocks.length === 0, `干净 PPT 被误拦：${JSON.stringify(gateBlocks)}`);
  });

  await test('门禁 · export.handlers.js 确实接入 deliveryGate（防回归：接线不被删）', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/main/ipc/export.handlers.js'), 'utf8');
    assert(/require\(['"][^'"]*verify-delivery-gate['"]\)/.test(src), 'export.handlers.js 未 require verify-delivery-gate');
    assert(/checkPptPagesForExport/.test(src) && /mergedBlockingIssues/.test(src), 'ppt:exportCourse 未把门禁并入 blockingIssues');
  });

  await test('P0-1 · ppt-pipeline 缺锚点不再"自由发挥" + 反占位铁律在 prompt 里（防回归）', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/main/script/ppt-pipeline-v2.js'), 'utf8');
    assert(!/无明确字段锚点 → 自由发挥/.test(src), '旧"自由发挥"占位指令未移除（第2节占位页根因）');
    assert(/反占位铁律/.test(src) && /禁止出现/.test(src), 'ppt-pipeline 缺反占位铁律');
    // 文件仍可正常 require（语法没被改坏）
    require('../src/main/script/ppt-pipeline-v2.js');
  });

  await test('导出取源 · 微课导出按当前节(artifactId/lessonNumber)而非全局最新confirmed（吕老师6-10）', async () => {
    const mv = fs.readFileSync(path.join(__dirname, '..', 'src/main/ipc/v2/micro-video.handlers.js'), 'utf8');
    // 导出 handler 必须优先用 payload.artifactId / lessonNumber 定位本节，不能只 find(confirmed)||videos[0]
    const exp = mv.slice(mv.indexOf("exportMicroVideoWord'"));
    assert(/wantId/.test(exp) && /payload\.artifactId/.test(exp), '微课导出未按 artifactId 定位当前节');
    assert(/wantLn/.test(exp) && /lessonNumber/.test(exp), '微课导出未按 lessonNumber 兜底定位');
    assert(/兜底（前端未定位时）/.test(exp), '全局最新confirmed 应降级为兜底，不是默认');
    // F19⑥ 改判（2026-08-26 老师拍板）：单节导出按钮已撤，前端不再调 exportMicroVideoWordV2；
    //   后端 handler 的按节取源逻辑保留（上方断言继续守护），供批量导出与未来复用。
    const stage = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/MicroVideoStage.jsx'), 'utf8');
    assert(!/exportMicroVideoWordV2/.test(stage), 'F19⑥：MicroVideoStage 不应再有单节导出调用');
    // 讲稿导出本就按 lessonId（确认其仍在，作回归基线）
    const lh = fs.readFileSync(path.join(__dirname, '..', 'src/main/ipc/v2/lesson.handlers.js'), 'utf8');
    const le = lh.slice(lh.indexOf("lessonExportWord'"));
    assert(/const lessonId = Number\(payload\.lessonId\)/.test(le), '讲稿导出应按 payload.lessonId 定位当前节');
  });

  await test('批量UX · 单节完成可预览 + 全部完成提醒预览全部（防回归）', async () => {
    const bp = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/BatchLessonPanel.jsx'), 'utf8');
    assert(/onPreviewLesson/.test(bp) && /onPreviewAll/.test(bp), 'BatchLessonPanel 未加预览回调 props');
    assert(/liveDone/.test(bp) && /phase === 'done'/.test(bp), '未做边跑边亮✓的 liveDone 追踪');
    assert(/批量完成/.test(bp) && /预览全部/.test(bp), '缺全部完成提醒横幅/预览全部按钮');
    // 2026-08-06：节次卡片加了勾选后，预览从"整块可点"拆成独立的 👁 按钮
    //   （整块要用来切换选中状态，不能再兼做预览）。守的行为不变：已完成的节能点开预览。
    assert(/onClick=\{clickable/.test(bp) || /canEye[\s\S]{0,300}onPreviewLesson\(l\)/.test(bp),
      '完成节次未做成可点击预览');
    // 勾选式批量本身也要守住，否则一次重构就退回"只能全做"
    assert(/const \[selected, setSelected\]/.test(bp) && /selectedLessons/.test(bp),
      '批量面板缺勾选能力（老师要求按节选择后再批量）');
    assert(/runBatch\(selectedLessons\)/.test(bp), '开始批量没有按勾选集合执行');
    const app = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/V2App.jsx'), 'utf8');
    assert(/handleBatchPreviewAll/.test(app) && /handleBatchPreviewLesson/.test(app) && /onBatchPreviewAll=\{handleBatchPreviewAll\}/.test(app), 'V2App 未接预览处理/未透传');
    const ps = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/PptStage.jsx'), 'utf8');
    assert(/onPreviewLesson=\{onBatchPreviewLesson\}/.test(ps), 'PptStage 未把预览回调传给 BatchLessonPanel');
  });

  await test('风格指纹D · 配图丰富度门禁（catch 一片代码卡片回归）', async () => {
    const g = require('./verify-delivery-gate');
    const poor = Array.from({ length: 12 }, (_, i) => ({ pageNumber: i + 1, pageType: 'content', title: '点' + i, imagePath: i === 0 ? '/a.png' : '' }));
    const r1 = g.checkStyleFingerprint(poor, 'L1');
    assert(r1.some(x => x.code === 'low-image-richness' && x.level === 'warn'), '配图过少未提醒');
    // 广纺织标准（2026-06-10）：≥60% 全幅图 + 纯文本≤5 + 页数≤20 才算达标
    const rich = Array.from({ length: 16 }, (_, i) => ({ pageNumber: i + 1, pageType: 'content', title: '页' + i, imagePath: i < 13 ? '/a.png' : '' }));
    assert(g.checkStyleFingerprint(rich, 'L1').length === 0, '广纺织达标课件(81%图/16页)被误报');
    // 新增防回归：页数注水(>20) 必告警
    const bloated = Array.from({ length: 24 }, (_, i) => ({ pageNumber: i + 1, pageType: 'content', title: '页' + i, imagePath: i < 20 ? '/a.png' : '' }));
    assert(g.checkStyleFingerprint(bloated, 'L1').some(x => x.code === 'too-many-pages'), '页数注水(>20)未告警');
    // cutout 也计入视觉
    const cut = Array.from({ length: 10 }, (_, i) => ({ pageNumber: i + 1, pageType: 'content', title: '页' + i, cutoutImagePath: i < 1 ? '/c.png' : '' }));
    assert(g.checkStyleFingerprint(cut, 'L1')[0]?.code === 'low-image-richness', 'cutout 路径未计入视觉/未触发');
    // 接入 checkPptPagesForExport
    assert(/checkStyleFingerprint/.test(fs.readFileSync(path.join(__dirname, 'verify-delivery-gate.js'), 'utf8').match(/function checkPptPagesForExport[\s\S]*?\n}/)[0]), '风格指纹未接入导出门禁');
  });

  await test('抠图模式B-2 · 数据流(pipeline→runtime→page→渲染) + 双渲染器接线', async () => {
    const pl = fs.readFileSync(path.join(__dirname, '..', 'src/main/script/ppt-pipeline-v2.js'), 'utf8');
    assert(/cutoutMode/.test(pl) && /SINGLE_SUBJECT_RE/.test(pl) && /SCENE_RE/.test(pl), 'pipeline 未做单主体→抠图检测(含场景排除)');
    const rt = fs.readFileSync(path.join(__dirname, '..', 'src/main/v2/runtime.js'), 'utf8');
    assert(/cutout\.service/.test(rt) && /cutoutImagePath/.test(rt), 'runtime 未接抠图服务/未存 cutoutImagePath');
    const idx = fs.readFileSync(path.join(__dirname, '..', 'src/main/index.js'), 'utf8');
    assert(/cutoutImagePath: String\(page\.cutoutImagePath/.test(idx), 'normalizePptPage 未保留 cutoutImagePath');
    const app = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/ReferenceSlide.jsx'), 'utf8');
    assert(/cutoutImagePath/.test(app), 'SlidePreview 缺抠图渲染分支');
    // pptx 渲染器行为测试：cutout 页 → 用透明抠图 addImage
    const layouts = require('../src/main/export/reference-slides.js');
    const calls = { addImage: [], addText: 0, addShape: 0, bg: null };
    const mockSlide = {
      addText: () => { calls.addText++; }, addShape: () => { calls.addShape++; },
      addNotes: () => {}, addImage: (o) => { calls.addImage.push(o); }, set background(v) { calls.bg = v; }, get background() { return calls.bg; },
    };
    // 用一张真实存在的 png 当抠图（前面 selfCheck 跑出来的）
    const cutPng = path.join(__dirname, '..', '.vid-analysis/cutout-service-test.png');
    if (fs.existsSync(cutPng)) {
      await layouts.addReferenceSlides({ addSlide: () => mockSlide }, [{ title: '服装实物展示', cutoutImagePath: cutPng, keyContent: ['要点一', '要点二'] }], require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json')));
      assert(calls.addImage.some((o) => String(o.path) === cutPng), 'cutout 渲染未用透明抠图 addImage');
      assert(calls.bg && /^[0-9A-Fa-f]{6}$/.test(String(calls.bg.color)), 'cutout 页未铺主题底色');
    }
  });

  await test('抠图模式B-基础 · 去背景服务进程隔离（不污染主进程 sharp）', async () => {
    // 关键不变式：主进程代码绝不直接 require @imgly（它自带 sharp@0.32，会和主进程 sharp@0.34 冲突）。
    const svcSrc = fs.readFileSync(path.join(__dirname, '..', 'src/main/services/cutout.service.js'), 'utf8');
    assert(!/require\(['"]@imgly/.test(svcSrc), 'cutout.service 不得直接 require @imgly（必须走 child_process 隔离）');
    assert(/child_process|spawn/.test(svcSrc), 'cutout.service 应通过 child_process 调隔离 worker');
    assert(fs.existsSync(path.join(__dirname, '..', 'scripts/cutout-worker.cjs')), 'cutout-worker.cjs 缺失');
    // 服务可 require（不触发 @imgly 加载）+ selfCheck 通过
    const svc = require('../src/main/services/cutout.service.js');
    const sc = svc.selfCheck();
    assert(sc.passed === sc.total, `cutout selfCheck 未全过：${JSON.stringify(sc.checks)}`);
    // 主进程 sharp@0.34 仍可出图（@imgly 入树后未破坏）
    const sharp = require('sharp');
    const out = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer();
    assert(out && out.length > 0, '主进程 sharp 被 @imgly 破坏了');
  });

  await test('主题配色C · 所有课程均采用已确认主色，不按课程名重新选色', async () => {
    const rt = require('../src/shared/reference-theme');
    const theme = rt.resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
    const inferMainAccentColor = ({ courseName, lessonTopic } = {}) => '#' + require('../src/main/export/ppt').resolveExportStyle({ notebook: { name: courseName }, lessonTopic, templateKey: 'gft_standard', courseTheme: theme }).mainAccentColor;
    const cn = '服装产品传播';
    assert(inferMainAccentColor({ courseName: cn, lessonTopic: '开学安全教育与课程整体介绍' }) === '#465566', '安全课不能覆盖确认主题');
    assert(inferMainAccentColor({ courseName: cn, lessonTopic: '服装产品传播起源与文化基因解读' }) === '#465566', '文化课不能覆盖确认主题');
    assert(inferMainAccentColor({ courseName: cn, lessonTopic: '个人学习档案建立与能力图谱' }) === '#465566', '档案课不能覆盖确认主题');
    // 无 topic 时回退课程名（向后兼容不崩）
    assert(/^#[0-9A-Fa-f]{6}$/.test(inferMainAccentColor({ courseName: cn })), '无 topic 应回退课程色');
  });

  await test('配图重平衡A · 收窄代码渲染触发 + 无文字展示物铁律（理想课件对照）', async () => {
    const pl = fs.readFileSync(path.join(__dirname, '..', 'src/main/script/ppt-pipeline-v2.js'), 'utf8');
    // DOC_SUBJECT_RE 收窄：不再含"档案/数据/统计/分析/评估/图谱/维度"等概念词（否则场景页被错转代码卡片）
    const m = pl.match(/const DOC_SUBJECT_RE = \/([^/]+)\//);
    assert(m, '未找到 DOC_SUBJECT_RE');
    const re = m[1];
    ['档案', '数据', '统计', '分析', '维度', '档位', '量表'].forEach((w) => {
      assert(!re.includes(w), `DOC_SUBJECT_RE 仍含概念词"${w}"（会把场景页错转代码卡片，破坏配图丰富度）`);
    });
    ['评分表', '柱状图', '雷达图', '流程图', '榜单', '表格'].forEach((w) => {
      assert(re.includes(w), `DOC_SUBJECT_RE 丢了真数据词"${w}"（真表格/图表会漏放成乱码生图）`);
    });
    // prompt 新增"禁文字展示物当主体"铁律（修实训室配示牌乱码）
    const md = fs.readFileSync(path.join(__dirname, '..', 'prompts/ppt-page-detail.md'), 'utf8');
    assert(/示牌|展板|标识牌/.test(md) && /向理想课件看齐/.test(md),
      'ppt-page-detail.md 缺"禁文字展示物当画面主体"铁律 + 理想课件看齐指引');
  });

  await test('批量PPT按节持久化 · upsert按节键 + 完成节次回传前端（修"批量零痕迹"）', async () => {
    const idx = fs.readFileSync(path.join(__dirname, '..', 'src/main/index.js'), 'utf8');
    assert(/options\.lessonNumber/.test(idx) && /perLessonTargetId/.test(idx),
      'upsertStageArtifact 未加按节(lessonNumber)解析 → 批量多节会互相覆盖单一 ref');
    // 关键修复(2026-06-08)：传 lessonNumber 且未命中本节产物时，必须 create 新，
    //   绝不回退到单一 refKey（否则别节 confirm 会覆盖本节，正是"批量只活一节"的根因）。
    assert(/lessonNo > 0\s*\n?\s*\?\s*perLessonTargetId/.test(idx),
      'upsertStageArtifact 仍会在按节未命中时回退单一 ref（批量会互相覆盖）');
    const rt = fs.readFileSync(path.join(__dirname, '..', 'src/main/v2/runtime.js'), 'utf8');
    assert(/confirmLessonNumber/.test(rt) && /lessonNumber:\s*confirmLessonNumber/.test(rt),
      'confirmPptStage 未把 lessonNumber 传给 upsert');
    assert(/confirmedPptLessonNumbers/.test(rt) && /metadata\?\.lessonNumber\)\s*>\s*0/.test(rt),
      'getPptStageData 未汇出 confirmedPptLessonNumbers（批量完成痕迹）');
    const app = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/V2App.jsx'), 'utf8');
    assert(/confirmedPptLessonNumbers:\s*Array\.isArray\(data\.confirmedPptLessonNumbers\)/.test(app),
      'V2App 未把 confirmedPptLessonNumbers 灌进 pptState（批量面板看不到 ✓done）');
  });

  await test('信息图宽度归一化 · 任意版式 PNG → 统一 1200px 宽（修"有时被裁"观感）', async () => {
    const { _internal } = require('../src/main/ipc/media.handlers');
    const { normalizeInfographicWidth, INFOGRAPHIC_OUTPUT_WIDTH } = _internal;
    assert(INFOGRAPHIC_OUTPUT_WIDTH === 1200, '统一输出宽度应为 1200');
    const sharp = require('sharp');
    // 造两张不同宽度的测试 PNG（模拟 mindmap 1750 / 杂志 1500），都应被归一到 1200 宽
    for (const w of [1750, 1500, 1000]) {
      const src = await sharp({ create: { width: w, height: 800, channels: 3, background: '#fff' } }).png().toBuffer();
      const out = await normalizeInfographicWidth(src);
      const meta = await sharp(out).metadata();
      assert(meta.width === 1200, `${w}px 宽未归一到 1200，实际 ${meta.width}`);
    }
    // layoutDefaults 已补 mindmap（不再落 1000 默认导致捕获裁切隐患）
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/main/ipc/media.handlers.js'), 'utf8');
    assert(/mindmap:\s*\{\s*w:\s*1400/.test(src), 'layoutDefaults 未补 mindmap:1400');
  });

  await test('设计去重不变式 · 一节最多一份未确认草稿（修"重复第1节"）', async () => {
    const { _internal } = require('../src/main/ipc/v2/design.handlers');
    const { _smallestUnusedLesson, _findDraftDesignByLesson, _activeDesigns } = _internal;
    // fake db：含 已确认 L17 + 未确认 L1 草稿 + 一条已删除 L2
    const arts = [
      { id: 1, notebookId: 9, type: 'design_doc', stage: 'design', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 17 } },
      { id: 2, notebookId: 9, type: 'design_doc', stage: 'design', status: 'draft', confirmed: false, metadata: { lessonNumber: 1 } },
      { id: 3, notebookId: 9, type: 'design_doc', stage: 'design', status: 'deleted', confirmed: false, metadata: { lessonNumber: 2 } },
    ];
    const db = { listArtifacts: ({ notebookId }) => arts.filter((a) => a.notebookId === notebookId) };
    // 活跃设计排除 deleted
    assert((await _activeDesigns(db, 9)).length === 2, '活跃设计应排除 deleted');
    // 最小未占用：L1 已用、L17 已用 → 应为 2（不是 18）
    assert(await _smallestUnusedLesson(db, 9) === 2, `最小未占用应为 2，实际 ${await _smallestUnusedLesson(db, 9)}`);
    // 找未确认草稿：L1 有未确认 → 命中 id=2；L17 已确认 → 不可覆盖返回 null
    assert((await _findDraftDesignByLesson(db, 9, 1))?.id === 2, 'L1 未确认草稿应命中 id=2（生成时原地更新不另建）');
    assert(await _findDraftDesignByLesson(db, 9, 17) === null, 'L17 已确认不应被当作可覆盖草稿（保护老师成果）');
  });

  await test('导入已有设计 · prompt+service+IPC+preload 齐全 & 忠实结构化守卫（防回归）', async () => {
    // prompts/design-import.md（H5）存在且是"忠实结构化"基调
    const md = fs.readFileSync(path.join(__dirname, '..', 'prompts/design-import.md'), 'utf8');
    assert(/忠实/.test(md) && /不得编造/.test(md) && /留空/.test(md), 'design-import.md 不是忠实结构化基调');
    // design.service 导出 structureFromText + 短文本拒绝（不调 AI 即返回 error）
    const svc = require('../src/main/services/design.service');
    assert(typeof svc.structureFromText === 'function', 'design.service 未导出 structureFromText');
    const short = await svc.structureFromText({ aiClient: { chatJson: async () => '{}' }, courseName: 'X', rawText: '太短' });
    assert(short.success === false && /过短/.test(short.error), '短正文未被拒绝');
    // IPC 注册 + preload 暴露
    const dh = fs.readFileSync(path.join(__dirname, '..', 'src/main/ipc/v2/design.handlers.js'), 'utf8');
    assert(/ipcMain\.handle\(['"]v2:importDesign['"]/.test(dh) && /structureFromText/.test(dh), 'design.handlers 未注册 v2:importDesign');
    const pre = fs.readFileSync(path.join(__dirname, '..', 'src/preload/index.js'), 'utf8');
    assert(/importDesignV2/.test(pre), 'preload 未暴露 importDesignV2');
    // 前端接线：V2App handleImportDesign + 透传，DesignStage 导入面板
    const app = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/V2App.jsx'), 'utf8');
    assert(/handleImportDesign/.test(app) && /importDesignV2/.test(app), 'V2App 未接 handleImportDesign');
    const ds = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/DesignStage.jsx'), 'utf8');
    assert(/handleImportDesign/.test(ds) && /我已有教学设计/.test(ds), 'DesignStage 缺导入面板');
  });

  await test('P0-3 · 按节质量评估 IPC+preload+批量接线齐全（防回归）', async () => {
    const ph = fs.readFileSync(path.join(__dirname, '..', 'src/main/ipc/v2/ppt.handlers.js'), 'utf8');
    assert(/ipcMain\.handle\(['"]v2:assessPptPagesQuality['"]/.test(ph), '未注册 v2:assessPptPagesQuality');
    assert(/checkPptPagesForExport/.test(ph), '质量评估 IPC 未调用交付门禁');
    const pre = fs.readFileSync(path.join(__dirname, '..', 'src/preload/index.js'), 'utf8');
    assert(/assessPptPagesQualityV2/.test(pre), 'preload 未暴露 assessPptPagesQualityV2');
    const app = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/v2/V2App.jsx'), 'utf8');
    assert(/assessPptPagesQualityV2/.test(app) && /质检未过需重试/.test(app), '批量 PPT 未接入按节质量隔离');
    // IPC 里的 gate require 相对路径解析正确（从 src/main/ipc/v2 → 根/scripts）
    require('../src/main/ipc/v2/../../../../scripts/verify-delivery-gate');
  });

  // ───────── 结果汇总 ─────────
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);

  // 清理临时目录
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch (_) { /* ignore */ }

  if (fail > 0) {
    console.log('\n失败列表：');
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f.name}\n     ${f.error}`));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('💥 verify-export-content-v8 异常：', e);
  process.exit(2);
});
