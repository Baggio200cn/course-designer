require('../ark-direct-authorization')('v450-ch2-patch-L3-pages.js');
'use strict';
/**
 * v450-ch2-patch-L3-pages.js — L3 课件外科手术补页（只重生成空心页，页间隔 20s 避限流）
 * 背景：整版重跑两次都在尾部 4 页撞 API 限流走兜底。改为取 DB 里最新 L3 outline，
 *   仅对空心页调 generateOnePageDetail（素材=对应设计五段法字段 + 本讲主题），补图后再过门禁导出。
 * ⚠ 运行前必须关闭 Electron。
 */
const fs = require('fs');
const path = require('path');
const R = (p) => require(path.resolve(__dirname, '../../', p));
const DatabaseManager = R('src/main/database/db-simple');
const { ImageGeneratorService } = R('src/main/services/image-generator.service');
const { generateOnePageDetail, inferMainAccentColor } = R('src/main/script/ppt-pipeline-v2');
const { exportCoursePpt } = R('src/main/export/ppt');
const { ArkCourseClient } = R('src/main/api/ark-course-client');

const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/v4.5.0版本测试集/_产物暂存/3_教学课件PPT';
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const TEXT_EP = 'ep-20260429110329-cgh4p';
const COURSE = '机器视觉技术（第2章·光学与成像基础）';
const TOPIC = '工业相机与传感器·实训三相机参数实操';
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isHollow = (p) => !(Array.isArray(p.keyContent) && p.keyContent.filter((k) => String(k || '').trim()).length >= 1) && !String(p.summary || '').trim();

async function main() {
  const db = new DatabaseManager();
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  const raw = JSON.parse(fs.readFileSync(db.dbPath, 'utf8'));
  const nbRow = (raw.notebooks || []).filter((n) => String(n.name || '').startsWith('机器视觉技术')).sort((a, b) => b.id - a.id)[0];
  const NB = Number(nbRow.id);
  const nb = db.getNotebookById(NB);
  const arts = db.listArtifacts({ notebookId: NB }) || [];
  const outlineArt = arts.filter((a) => a.type === 'ppt_outline' && Number(a.metadata?.lessonNumber) === 3 && a.status !== 'deleted')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  if (!outlineArt) throw new Error('找不到 L3 outline');
  const designArt = arts.find((a) => a.type === 'design_doc' && Number(a.metadata?.lessonNumber ?? a.content?.lessonMeta?.lessonNumber) === 3 && a.status !== 'deleted');
  const design = designArt?.content?.design || designArt?.content || {};
  const pages = (outlineArt.content?.pages || outlineArt.content?.pptPages || []).slice();
  const hollowPages = pages.filter(isHollow);
  log(`✓ NB=${NB} outline=${outlineArt.id}，共 ${pages.length} 页，空心 ${hollowPages.length} 页：${hollowPages.map((p) => 'P' + p.pageNumber).join(',')}`);
  if (!hollowPages.length) { log('无空心页，直接导出'); }

  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  const imgSvc = new ImageGeneratorService(db, { getPath: () => USER_DATA });
  const accent = inferMainAccentColor ? (inferMainAccentColor(TOPIC, COURSE) || '#2E86DE') : '#2E86DE';
  const phases = (design.inClass && design.inClass.phases) || design.phases || [];
  const designDigest = [
    `本讲主题：${TOPIC}（第3节·2学时=理论1+实训1，每学时45分钟）`,
    ...phases.map((p) => `【${p.phase}·${p.duration || ''}】教师：${p.teacherActivity || p.teacherActions || ''}；学生：${p.studentActivity || ''}；意图：${p.intent || ''}`),
    `教学重点：${(design.keyPoints || []).join('；')}`,
    `考核：${JSON.stringify((design.assessment && design.assessment.components) || [])}`,
  ].join('\n');

  let fixed = 0;
  for (const p of pages) {
    if (!isHollow(p)) continue;
    log(`· 补 P${p.pageNumber}「${p.title || p.pageType}」…`);
    let ok = false;
    for (let att = 1; att <= 4 && !ok; att++) {
      try {
        const d = await generateOnePageDetail({
          aiClient, page: p, sectionExcerpt: designDigest, courseName: COURSE, totalHours: 2,
          courseContext: { school: nb.school || '', minutesPerHour: Number(nb.minutesPerHour) || 45 },
          mainAccentColor: accent, lessonTopic: TOPIC,
        });
        if (d && !isHollow(d)) { Object.assign(p, d, { pageNumber: p.pageNumber }); ok = true; fixed += 1; log(`  ✓ P${p.pageNumber} 补活（${(d.keyContent || []).length} 条要点）`); }
        else log(`  ⚠ P${p.pageNumber} 第${att}次结果仍空`);
      } catch (e) { log(`  ⏳ P${p.pageNumber} 第${att}次失败：${String(e.message).slice(0, 50)}`); }
      if (!ok) await sleep(30000 * att);
    }
    if (!ok) { log(`  ✗ P${p.pageNumber} 补页失败——保留空心，门禁将再拦（如实报告）`); }
    await sleep(20000);   // 页间隔避限流
    // 补图（若该页要图且还没图）
    if (ok && p.needImage !== false && String(p.imagePrompt || '').trim() && !p.imagePath) {
      try {
        const g = await imgSvc.generateImage({ promptFinal: String(p.imagePrompt).trim(), model: 'seedream', sceneType: 'generic', notebookId: NB, taskId: `v450ch2patch-${NB}-3-${p.pageNumber}`, size: '2560x1440' });
        if (g && g.imagePath) { p.imagePath = g.imagePath; log(`  ✓ P${p.pageNumber} 配图`); }
      } catch (e) { log(`  ✗ P${p.pageNumber} 图：${String(e.message).slice(0, 40)}`); }
      await sleep(1500);
    }
  }

  db.updateArtifact(outlineArt.id, { content: { ...outlineArt.content, pages, pptPages: pages } });
  log(`· 补页 ${fixed} 页，outline 已更新，导出…`);
  const pptxPath = path.join(OUT_DIR, `第3节-${TOPIC}-${pages.length}页.pptx`);
  await exportCoursePpt({ notebook: nb, framework: null, modules: [], pptPages: pages, outputPath: pptxPath });
  log(`✓ L3 补页成功并过门禁：${path.basename(pptxPath)}（${Math.round(fs.statSync(pptxPath).size / 1024)}KB）`);
}
main().catch((e) => { console.error('L3 补页失败：', e.message); process.exit(1); });
