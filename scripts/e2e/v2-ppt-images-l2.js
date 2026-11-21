// L2 PPT 配图生成（直接调 ARK images/generations）+ 重新导出 .pptx
'use strict';
require('../ark-direct-authorization')('v2-ppt-images-l2.js');
const fs = require('fs');
const path = require('path');
const https = require('https');

const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-端到端测试-2026-05-20';
const IMG_DIR = path.join(OUT_DIR, '_L2-ppt-images');
const PPTX_OUT = path.join(OUT_DIR, '03-教学课件-L2-v2.pptx');

const { exportCoursePpt } = require('../../src/main/export/ppt');

if (!fs.existsSync(IMG_DIR)) fs.mkdirSync(IMG_DIR, { recursive: true });

function decodeAndGetConfig() {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const s = db.settings || {};
  return {
    apiKey: Buffer.from(s.api_key_ark, 'base64').toString('utf8'),
    imageEndpoint: Buffer.from(s.api_key_ark_endpoint_image, 'base64').toString('utf8'),
  };
}

function arkImageGen(apiKey, endpointId, prompt, size = null) {
  return new Promise((resolve, reject) => {
    const body = { model: endpointId, prompt: String(prompt).slice(0, 1900) };
    if (size) body.size = size;
    const payload = JSON.stringify(body);
    const req = https.request({
      hostname: 'ark.cn-beijing.volces.com',
      path: '/api/v3/images/generations',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey, 'Content-Length': Buffer.byteLength(payload) },
      timeout: 180000,
    }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          if (res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode}: ${data.slice(0, 200)}`));
          const url = j.data?.[0]?.url;
          if (!url) return reject(new Error('no url in response: ' + JSON.stringify(j).slice(0, 200)));
          resolve(url);
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout 180s')));
    req.write(payload);
    req.end();
  });
}

function downloadImage(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode >= 400) return reject(new Error(`download HTTP ${res.statusCode}`));
      const f = fs.createWriteStream(dest);
      res.pipe(f);
      f.on('finish', () => f.close(() => resolve(dest)));
      f.on('error', reject);
    }).on('error', reject);
  });
}

async function withConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      try { results[i] = await fn(items[i], i); }
      catch (e) { results[i] = { error: e.message, item: items[i] }; }
    }
  }
  const workers = [];
  for (let w = 0; w < concurrency; w++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

(async () => {
  const { apiKey, imageEndpoint } = decodeAndGetConfig();
  console.log(`✓ ARK image endpoint: ${imageEndpoint}`);

  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const nb = db.notebooks.filter(n => n.name.includes('端到端 4 节并行测试'))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const pptArt = db.artifacts.find(a => a.notebookId === nb.id && a.type === 'ppt_outline' && a.metadata?.lessonNumber === 2);

  const pages = pptArt.content.pages.slice();
  const pagesWithPrompt = pages.filter(p => p.imagePrompt && !p.imagePath);
  console.log(`L2 ${pages.length} 页，待生成图 ${pagesWithPrompt.length} 张`);

  const tStart = Date.now();
  const results = await withConcurrency(pages, 3, async (page, i) => {
    if (!page.imagePrompt) return { skip: true, page };
    if (page.imagePath && fs.existsSync(page.imagePath)) return { reuse: true, page };
    const pno = page.pageNumber || (i + 1);
    const fname = path.join(IMG_DIR, `page-${String(pno).padStart(2, '0')}.png`);
    const t0 = Date.now();
    try {
      const url = await arkImageGen(apiKey, imageEndpoint, page.imagePrompt);  // 不传 size，使用 endpoint 默认
      await downloadImage(url, fname);
      const ms = Date.now() - t0;
      console.log(`  ✓ P${pno} (${ms}ms) → ${path.basename(fname)} ${(fs.statSync(fname).size/1024).toFixed(0)}KB`);
      page.imagePath = fname;
      page.imageUrl = url;
      return { page, ms };
    } catch (e) {
      const ms = Date.now() - t0;
      console.log(`  ✗ P${pno} (${ms}ms) ${e.message.slice(0, 80)}`);
      return { error: e.message, page };
    }
  });

  const tTotal = Date.now() - tStart;
  const ok = results.filter(r => r.page && r.page.imagePath).length;
  const fail = results.filter(r => r.error).length;
  console.log(`\n生成完成：${ok}/${pages.length} 成功，${fail} 失败，总用时 ${(tTotal/1000).toFixed(1)}s`);

  // 把更新后的 pages 写回 DB
  pptArt.content.pages = pages;
  pptArt.content.pptPages = pages;
  pptArt.updatedAt = new Date().toISOString();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
  console.log(`✓ DB 更新：pages 含 imagePath 已落库`);

  // 重新导出 PPT
  await exportCoursePpt({
    notebook: nb,
    framework: null,
    modules: [],
    pptPages: pages,
    outputPath: PPTX_OUT,
    templateKey: 'pro_minimalist',
  });
  console.log(`✓ PPTX → ${PPTX_OUT}  (${(fs.statSync(PPTX_OUT).size/1024/1024).toFixed(2)} MB)`);
})().catch(e => { console.error('💥', e.stack || e.message); process.exit(1); });
