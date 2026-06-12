'use strict';
/**
 * fill-images-0613.js — 吕老师0610交付自测：补完「端到端4节」缺图页 + 统一图键
 *
 * 做三件事（必须先关 Electron，JSON DB 不能两端互写）：
 *   1. 把现有 ppt_page_image 补键：lessonNumber + 节内局部 pageNumber（保留全局 pageId）
 *      —— 让 app 预览(全局号 byPageId)与桌面下载(局部号 byLnPage)两条路径都能贴上图
 *   2. 对缺图页真实调 seedream 生成（2560x1440，零文字铁律由 service 内置）并落库
 *   3. 输出进度与汇总 JSON
 *
 * 用法：node scripts/e2e/fill-images-0613.js [--nb 1779151074992] [--limit 99]
 */

const path = require('path');
const fs = require('fs');

const NB = Number((process.argv.find((a) => a.startsWith('--nb=')) || '').split('=')[1]) || 1779151074992;
const LIMIT = Number((process.argv.find((a) => a.startsWith('--limit=')) || '').split('=')[1]) || 99;
const USER_DATA = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent';
const OUT_DIR = path.join(__dirname, '.fill-0613-out');
fs.mkdirSync(OUT_DIR, { recursive: true });

const DatabaseManager = require('../../src/main/database/db-simple');
const mockApp = { getPath: (k) => (k === 'userData' ? USER_DATA : USER_DATA) };

async function main() {
  const db = new DatabaseManager(mockApp.getPath('userData') && mockApp);
  // db-simple 构造若没吃到 app，强制指回真实数据文件
  db.dbPath = path.join(USER_DATA, 'course-designer-data.json');
  if (!fs.existsSync(db.dbPath)) throw new Error('找不到真实 DB：' + db.dbPath);

  const { ImageGeneratorService } = require('../../src/main/services/image-generator.service');
  const imageSvc = new ImageGeneratorService(db, mockApp);

  // ── 读 4 节 outline，按生产口径全局编号 ──
  const all = db.listArtifacts({ notebookId: NB }) || [];
  const outlines = all
    .filter((a) => a.type === 'ppt_outline' && a.stage === 'ppt' && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) > 0)
    .sort((a, b) => Number(a.metadata.lessonNumber) - Number(b.metadata.lessonNumber));
  if (!outlines.length) throw new Error('该笔记本无 per-lesson ppt_outline');

  const pageRows = []; // {ln, localPn, globalPn, globalId, title, prompt}
  let g = 0;
  for (const o of outlines) {
    const ln = Number(o.metadata.lessonNumber);
    const pages = Array.isArray(o.content?.pages) ? o.content.pages : (o.content?.pptPages || []);
    pages.forEach((p, i) => {
      g += 1;
      pageRows.push({
        ln,
        localPn: i + 1,
        globalPn: g,
        globalId: String(p.id || `ppt-page-${g}`),
        title: String(p.title || `第${g}页`),
        needImage: p.needImage !== false,
        prompt: String(p.imagePrompt || '').trim()
          || `${String(p.title || '')}：${String(p.summary || '')}。职业院校服装传播课程教学场景实景插图，专业摄影质感`
      });
    });
  }
  console.log(`[fill] ${outlines.length} 节共 ${pageRows.length} 页（节次: ${outlines.map((o) => o.metadata.lessonNumber).join('/')}）`);

  // ── 1) 现有图补键（lessonNumber + 局部 pageNumber）──
  const imgs = all.filter((a) => a.type === 'ppt_page_image' && a.stage === 'ppt' && a.status !== 'deleted');
  const byGlobalPid = new Map(pageRows.map((r) => [`ppt-page-${r.globalPn}`, r]));
  let patched = 0;
  for (const img of imgs) {
    const c = img.content || {};
    const row = byGlobalPid.get(String(c.pageId || '')) || pageRows.find((r) => r.globalPn === Number(c.pageNumber));
    if (!row) continue;
    const needPatch = Number(c.lessonNumber) !== row.ln || Number(c.pageNumber) !== row.localPn;
    if (needPatch && typeof db.updateArtifact === 'function') {
      db.updateArtifact(img.id, { content: { ...c, lessonNumber: row.ln, pageNumber: row.localPn, pageId: `ppt-page-${row.globalPn}` } });
      patched += 1;
    }
  }
  console.log(`[fill] 现有图补键：${patched}/${imgs.length} 张已统一为 节次+局部页号`);

  // ── 2) 找缺图页并生成 ──
  const fresh = db.listArtifacts({ notebookId: NB }) || [];
  const freshImgs = fresh.filter((a) => a.type === 'ppt_page_image' && a.stage === 'ppt' && a.status !== 'deleted');
  const covered = new Set(freshImgs.map((i) => String(i.content?.pageId || '')));
  const missing = pageRows.filter((r) => r.needImage && !covered.has(`ppt-page-${r.globalPn}`)).slice(0, LIMIT);
  console.log(`[fill] 已覆盖 ${covered.size} 页，缺图 ${missing.length} 页，开始生成（2560x1440）...`);

  const results = [];
  for (let i = 0; i < missing.length; i += 1) {
    const r = missing[i];
    const t0 = Date.now();
    try {
      const gen = await imageSvc.generateImage({
        promptFinal: r.prompt,
        model: 'seedream',
        sceneType: 'generic',
        notebookId: NB,
        taskId: `fill0613-${NB}-${r.globalPn}`,
        size: '2560x1440'
      });
      const imagePath = gen.imagePath || '';
      if (!imagePath) throw new Error(gen.downloadError || '无 imagePath');
      db.createArtifact({
        notebookId: NB,
        type: 'ppt_page_image',
        stage: 'ppt',
        title: `PPT页图-第${r.localPn}页-${r.title}`,
        content: {
          pageId: `ppt-page-${r.globalPn}`,   // 全局键：app 聚合预览 byPageId 命中
          pageNumber: r.localPn,               // 局部键：桌面下载 byLnPage 命中
          lessonNumber: r.ln,
          title: r.title,
          imagePrompt: r.prompt,
          imagePath,
          imageUrl: gen.imageUrl || '',
          imageModel: 'seedream'
        },
        format: 'json',
        status: 'generated',
        confirmed: false,
        storagePath: imagePath,
        previewText: r.title
      });
      results.push({ ok: true, ln: r.ln, pn: r.localPn, globalPn: r.globalPn, ms: Date.now() - t0 });
      console.log(`[fill] ✓ ${i + 1}/${missing.length} 第${r.ln}节P${r.localPn}（全局${r.globalPn}）${Date.now() - t0}ms`);
    } catch (e) {
      results.push({ ok: false, ln: r.ln, pn: r.localPn, globalPn: r.globalPn, error: e.message });
      console.log(`[fill] ✗ ${i + 1}/${missing.length} 第${r.ln}节P${r.localPn}：${e.message.slice(0, 120)}`);
    }
    await new Promise((res) => setTimeout(res, 1200)); // 限流间隔
  }

  const okCount = results.filter((x) => x.ok).length;
  const summary = { nb: NB, totalPages: pageRows.length, patched, generated: okCount, failed: results.length - okCount, results };
  fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(`[fill] 完成：生成 ${okCount}/${missing.length}，失败 ${results.length - okCount}。汇总 → ${path.join(OUT_DIR, 'summary.json')}`);
}

main().catch((e) => { console.error('[fill] 致命错误：', e); process.exit(1); });
