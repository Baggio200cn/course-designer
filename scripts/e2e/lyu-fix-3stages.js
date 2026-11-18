require('../ark-direct-authorization')('lyu-fix-3stages.js');
/**
 * lyu-fix-3stages.js — 老师反馈 3 问修复后的真实重生成（充当吕老师）
 *   ① 进度表：学时拆分 bug 修复后重出（理论+实训+考核 === 总学时）
 *   ② 教学设计：补生成「教学设计信息图」（InfographicCardService HTML→PNG，中文清晰）并嵌入 Word
 *   ③ 教学课件：generatePptPlanV2 → 每页真实 seedream 配图 → 组装真实 .pptx
 * ⚠ 真实豆包文本 + 真实 seedream 出图（走 app 真实代码路径，db 用真实数据临时副本，不污染正式库）
 */
'use strict';
process.env.ELECTRON_USER_DATA = 'C:/Users/Zhaol/AppData/Local/Temp/yk-test-userdata';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const mammoth = require('mammoth');

const R = (p) => require(path.resolve(__dirname, '../../', p));
const { ArkCourseClient } = R('src/main/api/ark-course-client');
const DBMod = R('src/main/database/db-simple');
const ImgMod = R('src/main/services/image-generator.service');
const { InfographicCardService } = R('src/main/services/infographic-card.service');
const schedSvc = R('src/main/services/schedule.service');
const designSvc = R('src/main/services/design.service');
const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
const { exportScheduleWord } = R('src/main/export/schedule-word');
const { exportDesignWord } = R('src/main/export/design-word');
const { exportCoursePpt } = R('src/main/export/ppt');
const { parseLessonMetaFromScript } = R('src/main/services/lecture-importer.service');

const OUT = 'C:/Users/Zhaol/Desktop/驭课_8阶段全流程测试_吕老师';
const SCRIPTS_DIR = 'C:/Users/Zhaol/Desktop/吕老师素材-解压/教学讲稿/教学讲稿';
const STD = 'C:/Users/Zhaol/Desktop/服装产品传播_课程标准_2026年5月更新测试稿件001.docx';
const TMP_UD = 'C:/Users/Zhaol/AppData/Local/Temp/yk-test-userdata';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
// 主文本端点 ep-m-...k629s 被账号级 burst 保护持续限流（30min 静默未解除）；
// 改用备用文本端点 lecture_formal（已探针确认可用）继续真实生成。
const TEXT_EP = 'ep-20260429110329-cgh4p';
const COURSE = '服装产品传播';
const LESSONS = [
  '服装产品传播-讲稿-第 7 节·门店陈列传播核心逻辑.docx',
  '服装产品传播-讲稿-第 8 节·服装快闪店与市集.docx',
  '服装产品传播-讲稿-第 9 节·三元聚焦——从大观园到网红店.docx',
];
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = (n) => path.join(OUT, ['1_教学进度表', '2_教学设计', '3_教学课件'][n - 1]);

// 限流重试包装（doubao request burst）
//   关键：service 层多数是「返回 {success:false, error} 而不抛异常」，所以既要 catch 抛错，
//   也要检查返回值里的 burst 错误，两种都退避重试。退避梯度加大以满足"逐步放量"要求。
const BURST_RE = /burst|繁忙|slow down|rate limit|429|protection|系统已自动重试/i;
// 退避梯度大幅加长：30/60/120/240/360s——账号级保护需要长时间静默才解除，短退避只会持续施压
const BACKOFFS = [30000, 60000, 120000, 240000, 360000];
async function withRetry(fn, label, max = 5) {
  let lastErr = '';
  for (let i = 1; i <= max; i++) {
    try {
      const r = await fn();
      if (r && r.success === false && BURST_RE.test(String(r.error || ''))) {
        lastErr = r.error;
        if (i === max) return r;
        const wait = BACKOFFS[i - 1] || 360000;
        log(`  ⏳ ${label} 限流(返回式)，第 ${i}/${max} 次退避 ${wait / 1000}s`);
        await sleep(wait);
        continue;
      }
      return r;
    } catch (e) {
      lastErr = e.message || String(e);
      if (i === max || !BURST_RE.test(lastErr)) throw e;
      const wait = BACKOFFS[i - 1] || 360000;
      log(`  ⏳ ${label} 限流(抛错)，第 ${i}/${max} 次退避 ${wait / 1000}s`);
      await sleep(wait);
    }
  }
  return { success: false, error: lastErr };
}

// 单次探针：测文本端点是否已解除 burst 保护
async function probeText(aiClient) {
  try {
    await aiClient.chatJson({ systemPrompt: '只输出JSON', userPrompt: '输出 {"ok":true}', maxTokens: 30 });
    return true;
  } catch (e) { return !BURST_RE.test(e.message || ''); }
}

// 冷却 + 探针闸门：静默冷却后，每隔 coolMin 分钟探一次，直到端点恢复（最多 maxProbes 次）
async function waitUntilTextReady(aiClient, coolMin = 10, probeGapMin = 5, maxProbes = 6) {
  log(`🧊 文本端点冷却 ${coolMin} 分钟（完全静默，让 burst 保护解除）…`);
  await sleep(coolMin * 60000);
  for (let i = 1; i <= maxProbes; i++) {
    log(`🔍 探针 ${i}/${maxProbes}：测试文本端点是否恢复…`);
    if (await probeText(aiClient)) { log('✅ 文本端点已恢复，开始生成'); return true; }
    if (i < maxProbes) { log(`  仍限流，再等 ${probeGapMin} 分钟…`); await sleep(probeGapMin * 60000); }
  }
  log('❌ 多次探针仍限流，端点可能日额度受限');
  return false;
}

// HTML → PNG（Chrome headless 整页截图）
function htmlToPng(html, pngPath) {
  const htmlPath = pngPath.replace(/\.png$/, '.html');
  fs.writeFileSync(htmlPath, html, 'utf8');
  const profile = path.join(os.tmpdir(), 'yk-chrome-' + Date.now());
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
    `--user-data-dir=${profile}`, '--window-size=1280,3200',
    `--screenshot=${pngPath}`, 'file:///' + htmlPath.replace(/\\/g, '/'),
  ], { stdio: 'ignore', timeout: 60000 });
  return fs.existsSync(pngPath) ? pngPath : null;
}

async function main() {
  const t0 = Date.now();
  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  const DatabaseManager = DBMod.DatabaseManager || DBMod;
  const db = new DatabaseManager();
  const ImageGeneratorService = ImgMod.ImageGeneratorService || ImgMod;
  const imgSvc = new ImageGeneratorService(db, { getPath: () => TMP_UD });
  const infoSvc = new InfographicCardService(db, { getPath: () => TMP_UD });
  log('═══ 3 阶段修复重生成开始（充当吕老师）═══');
  log(`db=${db.dbPath} · image_ep=${db.getApiKey('ark_endpoint_image')}`);
  const ready = await waitUntilTextReady(aiClient, Number(process.env.COOL_MIN || 10), 5, 6);
  if (!ready) { log('⛔ 文本端点未恢复，终止本轮（稍后重试）'); return; }

  // ───────── ① 教学进度表（学时修复后重出）─────────
  log('① 教学进度表 重新生成中（学时拆分修复验证）…');
  const stdText = (await mammoth.extractRawText({ path: STD })).value;
  let scheduleData = null;
  try {
    const r = await withRetry(() => schedSvc.generate({
      aiClient, courseName: COURSE,
      courseContext: { teacher: '吕智嫔', school: '广州纺校', department: '服装系', semester: '2025-2026学年 第二学期', className: '23陈列与展示设计', totalHours: 72, hoursPerSession: 2, minutesPerHour: 45, courseGoal: stdText.slice(0, 6000) },
    }), '进度表');
    if (r.success) {
      scheduleData = r.data.schedule;
      const h = scheduleData.header;
      const sum = (h.theoryHours || 0) + (h.practiceHours || 0) + (h.examHours || 0);
      fs.writeFileSync(path.join(dir(1), 'schedule.json'), JSON.stringify(scheduleData, null, 2));
      await exportScheduleWord({ schedule: scheduleData, outputPath: path.join(dir(1), '教学进度表.docx') });
      log(`✓ ① 进度表：总${h.totalHours}=理论${h.theoryHours}+实训${h.practiceHours}+考核${h.examHours}（和=${sum}）${sum === h.totalHours ? '✅ 恒等' : '❌ 仍不等'}`);
    } else log(`✗ ① 进度表：${r.error}`);
  } catch (e) { log(`✗ ① 进度表 异常：${e.message}`); }

  // ───────── 逐节：② 设计+信息图 ③ 课件+真实配图 ─────────
  for (const file of LESSONS) {
    const script = (await mammoth.extractRawText({ path: path.join(SCRIPTS_DIR, file) })).value;
    const lm = parseLessonMetaFromScript(script) || {};
    const no = lm.lessonNumber || 0;
    const topic = lm.topic || COURSE;
    const tag = `第${no}节`;
    const lessonMeta = { lessonNumber: no, topic, chapter: '', theoryHours: 2, practiceHours: 2, totalHours: 4, minutesPerHour: 45 };
    log(`\n▶▶ ${tag}·${topic}`);

    // ② 教学设计
    let design = null;
    try {
      const r = await withRetry(() => designSvc.generate({ aiClient, courseName: COURSE, lessonMeta, scheduleData, courseContext: { minutesPerHour: 45, totalHours: 4, theoryHours: 2, practiceHours: 2 }, notebook: { name: COURSE, totalHours: 72 } }), `${tag}设计`);
      if (r.success) design = r.data.product || r.data.design;
      else log(`  ✗ ${tag} 教学设计：${r.error}`);
    } catch (e) { log(`  ✗ ${tag} 教学设计 异常：${e.message}`); }

    // ②.5 教学设计信息图（HTML→PNG）
    let infographicPath = null;
    if (design) {
      try {
        const obj = (a) => (Array.isArray(a) ? a : []).join('；');
        const dc = [
          `课程：${COURSE} · ${tag}：${topic}`,
          `教学目标：${obj(design.teachingObjectives?.knowledge || design.objectives?.knowledge)} / 技能：${obj(design.teachingObjectives?.skill || design.objectives?.skill)} / 素养：${obj(design.teachingObjectives?.quality || design.objectives?.quality)}`,
          `教学重点：${obj(design.keyPoints)}`,
          `教学难点：${obj(design.difficulties)}`,
          `教学方法：${(design.methods || []).map((m) => (typeof m === 'string' ? m : m.name)).join('、')}`,
        ].join('\n');
        const promptFinal = `请把下面这份"教学设计"做成一张结构化教学信息图（卡片网格布局，中文清晰可读，专业教学风格）：\n${dc}`;
        const html = await withRetry(() => infoSvc.generateHtml({ provider: 'ark', endpointId: TEXT_EP, promptFinal, layout: 'grid_cards', visualStyle: 'professional' }), `${tag}信息图HTML`);
        if (html && html.length > 200) {
          infographicPath = htmlToPng(html, path.join(dir(2), `${tag}-教学设计信息图.png`));
          log(`  ✓ ${tag} 教学设计信息图：${infographicPath ? path.basename(infographicPath) : '渲染失败'}`);
        } else log(`  ✗ ${tag} 信息图 HTML 过短`);
      } catch (e) { log(`  ✗ ${tag} 信息图 异常：${e.message}`); }
    }
    if (design) {
      try { await exportDesignWord({ courseName: COURSE, design, outputPath: path.join(dir(2), `${tag}-教学设计.docx`), infographicPath }); log(`  ✓ ${tag} 教学设计 Word（${infographicPath ? '含信息图' : '无图'}）`); }
      catch (e) { log(`  ✗ ${tag} 设计 Word 异常：${e.message}`); }
    }

    // ③ 教学课件：PPT 计划 V2 → 真实配图 → 真实 pptx
    try {
      log(`  · ${tag} 生成 PPT 计划（design-first，含 imagePrompt）…`);
      const plan = await withRetry(() => generatePptPlanV2({ aiClient, designContent: design, lessonMeta, lectureScript: script, courseName: COURSE, totalHours: 4, concurrency: 1 }), `${tag}PPT计划`);
      const pages = plan.pages || [];
      const needImg = pages.filter((p) => p && p.imagePrompt && String(p.imagePrompt).trim());
      log(`  · ${tag} PPT ${pages.length} 页，其中 ${needImg.length} 页需配图，真实出图中…`);
      let done = 0;
      // 串行出图（并发 1，间隔 2.5s）——避开 doubao 的 request burst 保护
      for (const p of needImg) {
        try {
          const r = await withRetry(() => imgSvc.generateImage({ promptFinal: p.imagePrompt, model: 'seedream', sceneType: 'ppt', notebookId: null, size: '1792x1024' }), `${tag}P${p.pageNumber}图`);
          if (r && r.imagePath) { p.imagePath = r.imagePath; done++; }
          if (done % 3 === 0) log(`    …${tag} 已出图 ${done}/${needImg.length}`);
        } catch (e) { log(`    ✗ ${tag} P${p.pageNumber} 出图失败：${String(e.message).slice(0, 40)}`); }
        await sleep(2500);
      }
      log(`  · ${tag} 出图完成 ${done}/${needImg.length}，组装 pptx…`);
      const pptxPath = path.join(dir(3), `${tag}-教学课件.pptx`);
      await exportCoursePpt({ notebook: { name: `${COURSE}·${tag}` }, pptPages: pages, lectureScript: script, outputPath: pptxPath, mainAccentColor: pages[0]?.accentColor });
      const sz = fs.existsSync(pptxPath) ? (fs.statSync(pptxPath).size / 1024).toFixed(0) : 0;
      log(`  ✓ ${tag} 教学课件.pptx（${pages.length}页 · ${done}张配图 · ${sz}KB）`);
      // 旧的 html 页面规划删除（已被真实 pptx 取代）
      const oldHtml = path.join(dir(3), `${tag}-PPT页面规划.html`);
      if (fs.existsSync(oldHtml)) fs.unlinkSync(oldHtml);
    } catch (e) { log(`  ✗ ${tag} 教学课件 异常：${e.message}`); }
    log(`  · ${tag} 完成，节间缓 12s（温柔放量）…`);
    await sleep(12000);
  }

  log(`\n═══ 3 阶段修复完成 · 耗时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟 ═══`);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
