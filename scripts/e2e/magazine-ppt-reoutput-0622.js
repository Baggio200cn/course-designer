/* 重新输出「电子杂志编排风」PPT —— 用生产 exportCoursePpt + 最新 magazine_editorial 模板
 * 数据源：生产 DB 真实 ppt_outline + ppt_page_image（经生产 resolver join 回页面）
 * 用法：node scripts/e2e/magazine-ppt-reoutput-0622.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = 'C:/Users/Zhaol/Desktop/course-designer';
const { exportCoursePpt } = require(path.join(ROOT, 'src/main/export/ppt.js'));
const { attachPptPageImages } = require(path.join(ROOT, 'src/main/v2/ppt-page-image-resolver.js'));

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课-杂志风PPT-0622';

const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
const artifacts = db.artifacts || [];
const notebooks = db.notebooks || [];
const shim = {
  listArtifacts: ({ notebookId, type }) =>
    artifacts.filter((x) => String(x.notebookId) === String(notebookId) && x.type === type),
};

// 源：0613 吕老师真测 notebook（配图文件真实存在于磁盘）
const NB_ID = 1781286944209;
const nb = notebooks.find((n) => String(n.id) === String(NB_ID)) || { name: '服装产品传播' };
const LESSONS = [
  { ln: 1, topic: '开学安全教育与课程整体介绍' },
  { ln: 2, topic: '个人学习档案建立与能力图谱1.0绘制' },
];

function getOutline(ln) {
  return artifacts.find(
    (x) => String(x.notebookId) === String(NB_ID) && x.type === 'ppt_outline' && Number((x.metadata || {}).lessonNumber) === ln
  );
}
function parsePages(o) {
  const c = typeof o.content === 'string' ? JSON.parse(o.content) : o.content;
  return Array.isArray(c) ? c : c.pages || c.outline || [];
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`课程：${nb.name}  → 输出 ${OUT_DIR}\n`);
  for (const L of LESSONS) {
    const o = getOutline(L.ln);
    if (!o) { console.log(`第${L.ln}节：无 ppt_outline，跳过`); continue; }
    const rawPages = parsePages(o);
    const pages = attachPptPageImages(shim, NB_ID, rawPages, L.ln);
    const withImg = pages.filter((p) => String(p.imagePath || p.imageUrl || '').trim()).length;
    const validImg = pages.filter((p) => p.imagePath && fs.existsSync(p.imagePath)).length;
    const out = path.join(OUT_DIR, `电子杂志风-第${L.ln}节-${L.topic}-${pages.length}页.pptx`);
    await exportCoursePpt({
      notebook: { name: nb.name },
      framework: null,
      modules: [],
      lectureScript: '',
      pptPages: pages,
      templateKey: 'magazine_editorial',
      outputPath: out,
    });
    const kb = (fs.statSync(out).size / 1024).toFixed(0);
    console.log(`✓ 第${L.ln}节  ${pages.length}页  配图绑定${withImg}(磁盘有效${validImg})  ${kb}KB  → ${path.basename(out)}`);
  }
  console.log('\n完成。');
})().catch((e) => { console.error('FAIL:', e.message, e.stack); process.exit(1); });
