require('../ark-direct-authorization')('realtest-quality-2026-06-10.js');
/**
 * realtest-quality-2026-06-10.js — 真机复测：3 课 PPT 渲染质量（真实出图 + 抠图）
 *
 * 目的（陪 Baggio 复测 / 出真实质量截图）：
 *   1) 用【当前】生产 pipeline (generatePptPlanV2) 重新生成 3 课 PPT 大纲
 *      → 验证配图重平衡 A/B/C：真数据页代码渲染 / 场景页无文字AI图 / 单主体页抠图 / 主题色按课
 *   2) 真实调 seedream 出图（强制零文字铁律，与生产 enforceNoTextInImage 一致）
 *   3) cutoutMode 页跑生产 cutout.service 去背景，得透明抠图
 *   4) 落盘 PNG + 写 summary，供人工审核「质量截图」
 *
 * 复用 NB 1779216896667 的 design_doc（省文本生成），只重生成 PPT + 出图。
 * 不写回主 DB（只读 design），产物落到独立目录，避免污染。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const SRC_NB_ID = 1779216896667;
const LESSONS = (process.env.REALTEST_LESSONS
  ? process.env.REALTEST_LESSONS.split(',').map((x) => Number(x.trim())).filter(Boolean)
  : [6, 2, 16]); // 陈列规范 / 起源历史 / 综合实训 —— 覆盖不同页型+主题
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-真机复测-2026-06-10';

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

// ── 与生产 enforceNoTextInImage 一致的零文字铁律 ──
const NO_TEXT_DIRECTIVE = ' 。【硬性出图要求】画面为纯实景或纯插画，严禁出现任何文字、汉字、字母、数字、标签、表格、思维导图、流程图、信息图、图表、水印或 logo（strictly no text, no words, no Chinese characters, no letters, no numbers, no labels, no tables, no charts, no diagrams, no infographic, no mind map, no watermark, no logo）。';
function enforceNoText(prompt) {
  let p = String(prompt || '').trim();
  p = p.replace(/思维导图|知识导图|知识结构图|结构图|流程图|信息图|关系图|架构图|柱状图|饼图|折线图|数据可视化|可视化图表|图表|表格|文字标注|文字标签|标题文字|讲解叠加|层级表/g, '相关教学场景实景');
  if (/严禁出现任何文字|strictly no text/i.test(p)) return p;
  return p + NO_TEXT_DIRECTIVE;
}

function loadDb() { return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); }
function getConfig() {
  const s = loadDb().settings || {};
  return {
    apiKey: Buffer.from(s.api_key_ark, 'base64').toString('utf8'),
    textEndpoint: Buffer.from(s.api_key_ark_endpoint_text, 'base64').toString('utf8'),
    imageEndpoint: Buffer.from(s.api_key_ark_endpoint_image, 'base64').toString('utf8'),
  };
}

function arkImageGen(apiKey, endpointId, prompt) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ model: endpointId, prompt: String(prompt).slice(0, 1900) });
    const req = https.request({
      hostname: 'ark.cn-beijing.volces.com', path: '/api/v3/images/generations', method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey, 'Content-Length': Buffer.byteLength(body) },
      timeout: 180000,
    }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(d);
          if (res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode}: ${d.slice(0, 160)}`));
          const url = j.data?.[0]?.url;
          if (!url) return reject(new Error('no url: ' + d.slice(0, 160)));
          resolve(url);
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout 180s')));
    req.write(body); req.end();
  });
}
function download(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode >= 400) return reject(new Error('download HTTP ' + res.statusCode));
      const f = fs.createWriteStream(dest);
      res.pipe(f); f.on('finish', () => f.close(() => resolve(dest))); f.on('error', reject);
    }).on('error', reject);
  });
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  async function w() { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = { error: e.message }; } } }
  await Promise.all(Array.from({ length: n }, w)); return out;
}

(async () => {
  const cfg = getConfig();
  console.log(`✓ text=${cfg.textEndpoint}  image=${cfg.imageEndpoint}`);
  const { ArkCourseClient } = require('../../src/main/api/ark-course-client');
  const aiClient = new ArkCourseClient({ apiKey: cfg.apiKey, endpointId: cfg.textEndpoint });
  const { generatePptPlanV2 } = require('../../src/main/script/ppt-pipeline-v2');
  const cutoutSvc = require('../../src/main/services/cutout.service');

  const db = loadDb();
  const nb = db.notebooks.find(n => n.id === SRC_NB_ID);
  const arts = db.artifacts.filter(a => a.notebookId === SRC_NB_ID);
  const courseContext = {
    learnerProfile: nb.learnerProfile, industryScenarios: nb.industryScenarios,
    softwareTools: nb.softwareTools, jobTargets: nb.jobTargets,
  };

  const summary = { generatedAt: new Date().toISOString(), course: nb.name, lessons: [] };

  for (const ln of LESSONS) {
    const design = arts.find(a => a.type === 'design_doc' && a.metadata?.lessonNumber === ln);
    if (!design) { console.log(`✗ L${ln} 无 design，跳过`); continue; }
    const meta = design.metadata;
    const totalHours = (meta.theoryHours || 0) + (meta.practiceHours || 0);
    console.log(`\n══════ L${ln} · ${meta.topic} · ${totalHours}学时 ══════`);
    const t0 = Date.now();
    let plan;
    try {
      plan = await generatePptPlanV2({
        designContent: design.content,
        lessonMeta: { ...meta, lessonTotalHours: totalHours },
        courseName: nb.name, totalHours, aiClient, courseContext,
        externalReferences: [], skipImagePrompts: false,
      });
    } catch (e) { console.log(`💥 L${ln} ppt 生成异常: ${e.message}`); continue; }
    const pages = plan.pages || plan.pptPages || [];
    const accent = plan.accentColor || plan.themeColor || plan.meta?.accentColor || '(see page)';
    console.log(`  ✓ pipeline ${pages.length} 页 (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

    // 分类统计
    const imgPages = pages.filter(p => p.imagePrompt);
    const cutoutPages = pages.filter(p => p.cutoutMode);
    const dataRenderPages = pages.filter(p => !p.imagePrompt && (p.diagram || p.pageType));
    console.log(`  分布: 总${pages.length} | 配图页${imgPages.length} | 其中抠图页${cutoutPages.length} | 代码渲染/数据页${dataRenderPages.length}`);

    const imgDir = path.join(OUT_DIR, `L${ln}-images`);
    if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir, { recursive: true });

    const genResults = await pool(imgPages, 3, async (page) => {
      const pno = page.pageNumber || '?';
      const file = path.join(imgDir, `P${String(pno).padStart(2, '0')}${page.cutoutMode ? '-cutout-src' : ''}.png`);
      const ts = Date.now();
      try {
        // 出图重试：防瞬时 DNS/网络抖动（上次 L16 撞 ENOTFOUND 全失败）
        let url, lastErr;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try { url = await arkImageGen(cfg.apiKey, cfg.imageEndpoint, enforceNoText(page.imagePrompt)); break; }
          catch (e) { lastErr = e; if (attempt < 3) await new Promise((r) => setTimeout(r, 3000 * attempt)); }
        }
        if (!url) throw lastErr;
        await download(url, file);
        let cutoutFile = '';
        if (page.cutoutMode) {
          const out = file.replace(/\.png$/i, '-cutout.png');
          const r = await cutoutSvc.removeBackgroundToFile(file, out, { timeoutMs: 90000 });
          if (r.ok) { cutoutFile = out; console.log(`    ✓ P${pno} 抠图成功`); }
          else console.log(`    ⚠ P${pno} 抠图失败(用原图): ${r.error}`);
        }
        const kb = (fs.statSync(file).size / 1024).toFixed(0);
        console.log(`  ✓ P${pno} 《${String(page.title || '').slice(0, 18)}》 ${kb}KB ${((Date.now() - ts) / 1000).toFixed(0)}s${page.cutoutMode ? ' [抠图页]' : ''}`);
        return { pno, title: page.title, file, cutoutFile, cutoutMode: !!page.cutoutMode };
      } catch (e) {
        console.log(`  ✗ P${pno} ${e.message.slice(0, 70)}`);
        return { pno, error: e.message };
      }
    });

    summary.lessons.push({
      lessonNumber: ln, topic: meta.topic, totalHours, accentColor: accent,
      totalPages: pages.length, imagePages: imgPages.length, cutoutPages: cutoutPages.length,
      dataRenderPages: dataRenderPages.length,
      pageTypes: pages.map(p => ({ pno: p.pageNumber, type: p.pageType, title: p.title, hasImage: !!p.imagePrompt, cutout: !!p.cutoutMode })),
      images: genResults.filter(r => r && r.file),
    });
    // 落盘 pages（供审核 imagePrompt / 文本内容）
    fs.writeFileSync(path.join(OUT_DIR, `L${ln}-pages.json`), JSON.stringify(pages, null, 2), 'utf8');
  }

  fs.writeFileSync(path.join(OUT_DIR, '_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\n✅ 完成 → ${OUT_DIR}`);
  console.log('  各课分布：');
  summary.lessons.forEach(l => console.log(`   L${l.lessonNumber} ${l.topic.slice(0, 16)} | 主题色${l.accentColor} | 页${l.totalPages} 图${l.imagePages} 抠${l.cutoutPages} 数据${l.dataRenderPages} | 实出图${l.images.length}`));
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
