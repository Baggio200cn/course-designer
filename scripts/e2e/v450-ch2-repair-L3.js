require('../ark-direct-authorization')('v450-ch2-repair-L3.js');
'use strict';
/**
 * v450-ch2-repair-L3.js — 第2章 L3 课件补救（首跑 P10-P13 四页空心被门禁拦截）
 * 重新走生产 pipeline 规划 → 真配图 → 替换 ppt_outline → 再过导出门禁。
 * ⚠ 运行前必须关闭 Electron。
 */
const fs = require('fs');
const path = require('path');
const R = (p) => require(path.resolve(__dirname, '../../', p));
const DatabaseManager = R('src/main/database/db-simple');
const { ImageGeneratorService } = R('src/main/services/image-generator.service');
const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
const { exportCoursePpt } = R('src/main/export/ppt');
const { ArkCourseClient } = R('src/main/api/ark-course-client');

const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/v4.5.0版本测试集/_产物暂存/3_教学课件PPT';
const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const TEXT_EP = 'ep-20260429110329-cgh4p';
const COURSE = '机器视觉技术（第2章·光学与成像基础）';
const L = { ln: 3, topic: '工业相机与传感器·实训三相机参数实操', theoryHours: 1, practiceHours: 1 };
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const db = new DatabaseManager();
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  const raw = JSON.parse(fs.readFileSync(db.dbPath, 'utf8'));
  const nbRow = (raw.notebooks || []).filter((n) => String(n.name || '').startsWith('机器视觉技术')).sort((a, b) => b.id - a.id)[0];
  const NB = Number(nbRow.id);
  const nb = db.getNotebookById(NB);
  const arts = db.listArtifacts({ notebookId: NB }) || [];
  const design = arts.find((a) => a.type === 'design_doc' && Number(a.metadata?.lessonNumber ?? a.content?.lessonMeta?.lessonNumber) === L.ln && a.status !== 'deleted')?.content?.design
    || arts.find((a) => a.type === 'design_doc' && Number(a.metadata?.lessonNumber) === L.ln)?.content;
  if (!design) throw new Error('找不到 L3 设计 artifact');
  log(`✓ NB=${NB}，L3 设计已取到，开始重规划`);

  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  const imgSvc = new ImageGeneratorService(db, { getPath: () => USER_DATA });
  const lessonMeta = { lessonNumber: L.ln, topic: L.topic, totalHours: 2, theoryHours: L.theoryHours, practiceHours: L.practiceHours };
  const plan = await generatePptPlanV2({ aiClient, designContent: design, lessonMeta, courseName: COURSE, totalHours: 2, concurrency: 1, minutesPerHour: Number(nb.minutesPerHour) || 45 });
  const pages = plan.pages || [];
  const hollow = pages.filter((p) => !(Array.isArray(p.keyContent) && p.keyContent.filter(Boolean).length) && !String(p.summary || '').trim()).length;
  log(`· 重规划 ${pages.length} 页（空心 ${hollow} 页）`);
  if (hollow > 0) log('⚠ 仍有空心页——门禁会再拦，如实报告');

  let done = 0;
  for (const p of pages) {
    if (!p || p.needImage === false || !String(p.imagePrompt || '').trim()) continue;
    try {
      const g = await imgSvc.generateImage({ promptFinal: String(p.imagePrompt).trim(), model: 'seedream', sceneType: 'generic', notebookId: NB, taskId: `v450ch2fix-${NB}-3-${p.pageNumber}`, size: '2560x1440' });
      if (g && g.imagePath) { p.imagePath = g.imagePath; done += 1; }
    } catch (e) { log(`  ✗ P${p.pageNumber} 图：${String(e.message).slice(0, 50)}`); }
    await sleep(1500);
  }
  // 旧 L3 outline 作废，写新 outline
  for (const a of arts.filter((x) => x.type === 'ppt_outline' && Number(x.metadata?.lessonNumber) === L.ln && x.status !== 'deleted')) {
    db.updateArtifact(a.id, { status: 'deleted' });
  }
  db.createArtifact({
    notebookId: NB, type: 'ppt_outline', stage: 'ppt',
    title: `PPT页级框架 · 第3节「${L.topic}」（2学时·补救重生成）`,
    content: { templateKey: '', pages, pptPages: pages },
    format: 'json', status: 'generated', confirmed: true,
    metadata: { lessonNumber: 3, topic: L.topic, lessonTopic: L.topic, theoryHours: 1, practiceHours: 1, lessonContext: { lessonNumber: 3, topic: L.topic, totalHours: 2, theoryHours: 1, practiceHours: 1 } },
  });
  const pptxPath = path.join(OUT_DIR, `第3节-${L.topic}-${pages.length}页.pptx`);
  await exportCoursePpt({ notebook: nb, framework: null, modules: [], pptPages: pages, outputPath: pptxPath });
  log(`✓ L3 补救成功：${pages.length}页/带图${done} → ${path.basename(pptxPath)}（${Math.round(fs.statSync(pptxPath).size / 1024)}KB，已过门禁）`);
}
main().catch((e) => { console.error('L3 补救失败：', e.message); process.exit(1); });
