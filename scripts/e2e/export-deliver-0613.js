'use strict';
/**
 * export-deliver-0613.js — 吕老师0610交付自测第二步：
 *   走与「教师日志下载」完全相同的生产逻辑（normalize 局部页号 → attachPptPageImages → exportCoursePpt）
 *   导出 4 节带图 pptx 到桌面交付目录，供老师手动验收。
 * 用法：node scripts/e2e/export-deliver-0613.js
 */
const path = require('path');
const fs = require('fs');

const NB = 1779151074992;
const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const DELIVER = 'C:/Users/Zhaol/Desktop/驭课交付-0613';
fs.mkdirSync(DELIVER, { recursive: true });

const DatabaseManager = require('../../src/main/database/db-simple');
const { attachPptPageImages } = require('../../src/main/v2/ppt-page-image-resolver');
const { exportCoursePpt } = require('../../src/main/export/ppt');

async function main() {
  const db = new DatabaseManager();
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  const all = db.listArtifacts({ notebookId: NB }) || [];
  const notebook = db.getNotebookById(NB);
  const outlines = all
    .filter((a) => a.type === 'ppt_outline' && a.stage === 'ppt' && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) > 0)
    .sort((a, b) => Number(a.metadata.lessonNumber) - Number(b.metadata.lessonNumber));

  const report = [];
  for (const art of outlines) {
    const ln = Number(art.metadata.lessonNumber);
    let pages = Array.isArray(art.content?.pages) ? art.content.pages : (art.content?.pptPages || []);
    // 与 workbench.handlers exportArtifactToFile 同款：先补全局部 id/页号，再贴图
    pages = pages.map((p, i) => ({
      ...p,
      id: String(p.id || `ppt-page-${i + 1}`),
      pageNumber: Number(p.pageNumber) || i + 1,
    }));
    pages = attachPptPageImages(db, NB, pages, ln);
    const withImg = pages.filter((p) => String(p.imagePath || p.imageUrl || '').trim()).length;
    const topic = String(art.metadata?.topic || art.metadata?.lessonTopic || '').replace(/[\\/:*?"<>|]/g, '');
    const outputPath = path.join(DELIVER, `第${ln}节-${topic || 'PPT'}-${pages.length}页.pptx`);
    await exportCoursePpt({ notebook, framework: null, modules: [], pptPages: pages, outputPath });
    const size = fs.statSync(outputPath).size;
    report.push({ ln, pages: pages.length, withImg, file: path.basename(outputPath), sizeKB: Math.round(size / 1024) });
    console.log(`[export] 第${ln}节：${pages.length}页/带图${withImg}页 → ${path.basename(outputPath)}（${Math.round(size / 1024)}KB）`);
  }
  fs.writeFileSync(path.join(DELIVER, '导出汇总.json'), JSON.stringify(report, null, 2));
  console.log('[export] 全部完成 →', DELIVER);
}

main().catch((e) => { console.error('[export] 致命错误：', e); process.exit(1); });
