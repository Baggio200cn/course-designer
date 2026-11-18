require('../ark-direct-authorization')('finish-docx.js');
/**
 * finish-docx.js — 优化信息图（纯中文 + 自动裁切留白）后补写 4 个 Word：
 *   ① 进度表.docx（从已存 schedule.json，无需 API）
 *   ② 3 个教学设计.docx：重生成设计 + 重生成信息图(纯中文/裁切) + 嵌入
 * ⚠ 运行前请先关闭 WPS 里打开的这 4 个 docx。文本走可用端点 lecture_formal。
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
const { InfographicCardService } = R('src/main/services/infographic-card.service');
const designSvc = R('src/main/services/design.service');
const { exportScheduleWord } = R('src/main/export/schedule-word');
const { exportDesignWord } = R('src/main/export/design-word');
const { parseLessonMetaFromScript } = R('src/main/services/lecture-importer.service');

const OUT = 'C:/Users/Zhaol/Desktop/驭课_8阶段全流程测试_吕老师';
const SCRIPTS_DIR = 'C:/Users/Zhaol/Desktop/吕老师素材-解压/教学讲稿/教学讲稿';
const TMP_UD = 'C:/Users/Zhaol/AppData/Local/Temp/yk-test-userdata';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const CROP_PS1 = path.resolve(__dirname, 'crop-png.ps1');
const TEXT_EP = 'ep-20260429110329-cgh4p';
const COURSE = '服装产品传播';
const LESSONS = [
  '服装产品传播-讲稿-第 7 节·门店陈列传播核心逻辑.docx',
  '服装产品传播-讲稿-第 8 节·服装快闪店与市集.docx',
  '服装产品传播-讲稿-第 9 节·三元聚焦——从大观园到网红店.docx',
];
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BURST = /burst|繁忙|protection|系统已自动重试/i;
async function withRetry(fn, label, max = 4) {
  for (let i = 1; i <= max; i++) {
    try { const r = await fn(); if (r && r.success === false && BURST.test(String(r.error || ''))) { if (i === max) return r; log(`  ⏳ ${label} 限流退避 ${20 * i}s`); await sleep(20000 * i); continue; } return r; }
    catch (e) { if (i === max || !BURST.test(e.message || '')) throw e; log(`  ⏳ ${label} 限流退避 ${20 * i}s`); await sleep(20000 * i); }
  }
}
function htmlToPng(html, pngPath) {
  const htmlPath = pngPath.replace(/\.png$/, '.html');
  fs.writeFileSync(htmlPath, html, 'utf8');
  const profile = path.join(os.tmpdir(), 'yk-chrome-' + Date.now());
  const raw = pngPath.replace(/\.png$/, '.raw.png');
  execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${profile}`, '--window-size=1280,3600', `--screenshot=${raw}`, 'file:///' + htmlPath.replace(/\\/g, '/')], { stdio: 'ignore', timeout: 60000 });
  if (!fs.existsSync(raw)) return null;
  // 自动裁切底部留白
  try {
    const dim = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CROP_PS1, '-in', raw, '-out', pngPath, '-margin', '36'], { encoding: 'utf8', timeout: 60000 }).trim();
    fs.unlinkSync(raw);
    return { path: pngPath, dim };
  } catch (e) { fs.renameSync(raw, pngPath); return { path: pngPath, dim: 'crop失败,用原图' }; }
}

(async () => {
  const aiClient = new ArkCourseClient({ apiKey: process.env.ARK_API_KEY || (() => { throw new Error('ARK_API_KEY 未配置'); })(), endpointId: TEXT_EP });
  const DatabaseManager = DBMod.DatabaseManager || DBMod;
  const db = new DatabaseManager();
  const infoSvc = new InfographicCardService(db, { getPath: () => TMP_UD });
  const failLocked = [];

  // ① 进度表.docx（从已存 json，无 API）
  const sch = JSON.parse(fs.readFileSync(path.join(OUT, '1_教学进度表/schedule.json'), 'utf8'));
  try {
    await exportScheduleWord({ schedule: sch, outputPath: path.join(OUT, '1_教学进度表/教学进度表.docx') });
    const h = sch.header;
    log(`✓ ① 进度表.docx（总${h.totalHours}=理论${h.theoryHours}+实训${h.practiceHours}+考核${h.examHours}）`);
  } catch (e) { log(`✗ ① 进度表.docx：${e.message}`); if (/EBUSY|locked|busy/i.test(e.message)) failLocked.push('教学进度表.docx'); }

  // ② 3 个教学设计.docx（设计重生成 + 信息图纯中文/裁切 + 嵌入）
  for (const file of LESSONS) {
    const script = (await mammoth.extractRawText({ path: path.join(SCRIPTS_DIR, file) })).value;
    const lm = parseLessonMetaFromScript(script) || {};
    const no = lm.lessonNumber || 0;
    const topic = lm.topic || COURSE;
    const tag = `第${no}节`;
    const lessonMeta = { lessonNumber: no, topic, chapter: '', theoryHours: 2, practiceHours: 2, totalHours: 4, minutesPerHour: 45 };
    log(`\n▶ ${tag}·${topic}`);

    // 设计
    let design = null;
    try {
      const r = await withRetry(() => designSvc.generate({ aiClient, courseName: COURSE, lessonMeta, scheduleData: sch, courseContext: { minutesPerHour: 45, totalHours: 4, theoryHours: 2, practiceHours: 2 }, notebook: { name: COURSE, totalHours: 72 } }), `${tag}设计`);
      if (r && r.success) design = r.data.product || r.data.design; else log(`  ✗ ${tag} 设计生成：${r && r.error}`);
    } catch (e) { log(`  ✗ ${tag} 设计异常：${e.message}`); }
    if (!design) { await sleep(3000); continue; }

    // 信息图（纯中文强约束 + 裁切）
    let infographicPath = null;
    try {
      const obj = (a) => (Array.isArray(a) ? a : []).join('；');
      const to = design.teachingObjectives || design.objectives || {};
      const dc = [
        `课程：${COURSE} · ${tag}：${topic}`,
        `教学目标-知识：${obj(to.knowledge)}`,
        `教学目标-技能：${obj(to.skill)}`,
        `教学目标-素养：${obj(to.quality || to.emotion)}`,
        `教学重点：${obj(design.keyPoints)}`,
        `教学难点：${obj(design.difficulties)}`,
        `教学方法：${(design.methods || design.teachingMethods || []).map((m) => (typeof m === 'string' ? m : m.name)).filter(Boolean).join('、')}`,
      ].join('\n');
      const promptFinal = [
        `请把下面这份"教学设计"做成一张结构化教学信息图（卡片网格布局，专业教学风格）：`,
        dc,
        ``,
        `🚨 硬性要求：`,
        `1. 全文使用纯中文，禁止出现任何英文单词/英文标题（如 TODAY'S RECOMMENDATIONS、EXECUTION PRIORITIES、v1.0 等一律不要）；所有小节标题用中文（如"教学目标""教学重点""教学难点""教学方法"）。`,
        `2. 内容紧凑排布，不要大段空白；卡片高度自适应内容。`,
        `3. 标题区只保留中文主标题"${COURSE} · ${tag}：${topic}"，副标题可写"教学设计要点"。`,
      ].join('\n');
      const html = await withRetry(() => infoSvc.generateHtml({ provider: 'ark', endpointId: TEXT_EP, promptFinal, layout: 'grid_cards', visualStyle: 'professional' }), `${tag}信息图`);
      if (html && html.length > 200) {
        const res = htmlToPng(html, path.join(OUT, `2_教学设计/${tag}-教学设计信息图.png`));
        infographicPath = res && res.path;
        log(`  ✓ ${tag} 信息图（纯中文 · 裁切 ${res ? res.dim : '?'}）`);
      } else log(`  ✗ ${tag} 信息图 HTML 过短`);
    } catch (e) { log(`  ✗ ${tag} 信息图异常：${e.message}`); }

    // 设计 Word（嵌信息图）
    try {
      await exportDesignWord({ courseName: COURSE, design, outputPath: path.join(OUT, `2_教学设计/${tag}-教学设计.docx`), infographicPath });
      log(`  ✓ ② ${tag}-教学设计.docx（${infographicPath ? '含信息图' : '无图'}）`);
    } catch (e) { log(`  ✗ ${tag} 设计.docx：${e.message}`); if (/EBUSY|locked|busy/i.test(e.message)) failLocked.push(`${tag}-教学设计.docx`); }
    await sleep(4000);
  }

  if (failLocked.length) log(`\n⚠ 仍被锁定（请关闭 WPS 后重跑）：${failLocked.join('、')}`);
  else log('\n✅ 4 个 Word 全部补写完成（信息图已优化）');
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
