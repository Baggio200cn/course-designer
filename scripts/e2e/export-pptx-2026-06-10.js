/**
 * export-pptx-2026-06-10.js — 把 3 课真实配图贴回页面 → 交付门禁把关 → 导出完整 .pptx
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { exportCoursePpt } = require('../../src/main/export/ppt');
const gate = require('../../scripts/verify-delivery-gate');
const { inferMainAccentColor } = require('../../src/main/script/ppt-pipeline-v2');

const ROOT = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-真机复测-2026-06-10';
const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const SRC_NB_ID = 1779216896667;
const LESSONS = [
  { ln: 6, topic: 'POP海报、陈列道具设计规范' },
  { ln: 2, topic: '服装产品传播的起源与发展历程' },
  { ln: 16, topic: '实训4：全渠道传播综合项目制作' },
];

const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
const nb = db.notebooks.find((n) => n.id === SRC_NB_ID);

function attachImages(pages, ln) {
  const dir = path.join(ROOT, `L${ln}-images`);
  let attached = 0;
  for (const p of pages) {
    if (!p.imagePrompt) continue;
    const pno = String(p.pageNumber).padStart(2, '0');
    const plain = path.join(dir, `P${pno}.png`);
    const cutSrc = path.join(dir, `P${pno}-cutout-src.png`);
    const cut = path.join(dir, `P${pno}-cutout-src-cutout.png`);
    if (p.cutoutMode && fs.existsSync(cutSrc)) {
      p.imagePath = cutSrc;
      if (fs.existsSync(cut)) p.cutoutImagePath = cut;
      attached++;
    } else if (fs.existsSync(plain)) {
      p.imagePath = plain;
      attached++;
    }
  }
  return attached;
}

(async () => {
  const report = [];
  for (const { ln, topic } of LESSONS) {
    const pagesPath = path.join(ROOT, `L${ln}-pages.json`);
    if (!fs.existsSync(pagesPath)) { console.log(`✗ L${ln} 无 pages.json`); continue; }
    const pages = JSON.parse(fs.readFileSync(pagesPath, 'utf8'));
    const attached = attachImages(pages, ln);

    // 广纺织标准：统一亮青 accent（不再按节发散）。GFT_PERLESSON=1 可回退看旧的按节色对比。
    const accent = process.env.GFT_PERLESSON
      ? inferMainAccentColor({
          courseName: nb.name,
          courseContext: { softwareTools: nb.softwareTools, industryScenarios: nb.industryScenarios, jobTargets: nb.jobTargets },
          lessonTopic: topic,
        })
      : '#3BB4E5';

    // 问题A创可贴：封面标题若是泛化"课程封面"/空 → 补成课程主题（让你能审整体）
    //   ⚠ 这是交付侧补丁，根因在 pipeline 封面生成把 title 写成"课程封面"，需单独修
    const cover = pages.find((p) => p.pageType === '封面') || pages[0];
    let coverPatched = false;
    if (cover && (!cover.title || /^课程封面$|^封面$/.test(String(cover.title).trim()))) {
      cover.title = `第${ln}节 · ${topic}`;
      coverPatched = true;
    }

    // ── 把关：交付门禁 ──
    const issues = gate.checkPptPagesForExport(pages, `L${ln} ${topic}`);
    const imgCount = pages.filter((p) => p.imagePath).length;

    const out = path.join(ROOT, `课件-L${ln}-${topic.slice(0, 12).replace(/[\\/:*?"<>|]/g, '')}.pptx`);
    await exportCoursePpt({
      notebook: nb, framework: null, modules: [], pptPages: pages,
      outputPath: out, mainAccentColor: accent,
    });
    const mb = (fs.statSync(out).size / 1024 / 1024).toFixed(2);
    report.push({ ln, topic, pages: pages.length, imgAttached: attached, imgInPptx: imgCount, accent, coverPatched, issues, file: out, mb });
    console.log(`\n══ L${ln} ${topic} ══`);
    console.log(`  页数 ${pages.length} · 贴图 ${attached} · 主题色 ${accent} · 封面补丁 ${coverPatched ? '是' : '否'} · 体积 ${mb}MB`);
    console.log(`  交付门禁：${issues.length === 0 ? '✅ 0 问题' : `⚠ ${issues.length} 问题`}`);
    issues.forEach((it) => console.log(`     - ${typeof it === 'string' ? it : JSON.stringify(it)}`));
    console.log(`  → ${path.basename(out)}`);
  }

  console.log('\n════════ 汇总 ════════');
  report.forEach((r) => console.log(`L${r.ln} | ${r.pages}页 | 贴图${r.imgInPptx} | 门禁${r.issues.length}问题 | ${r.mb}MB | ${path.basename(r.file)}`));
  fs.writeFileSync(path.join(ROOT, '_export-report.json'), JSON.stringify(report, null, 2), 'utf8');
})().catch((e) => { console.error('💥', e.stack || e.message); process.exit(1); });
