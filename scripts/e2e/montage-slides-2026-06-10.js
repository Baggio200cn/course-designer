'use strict';
const fs = require('fs'), path = require('path'), sharp = require('sharp');
const ROOT = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-真机复测-2026-06-10/_render';
const dir = path.join(ROOT, process.argv[2] || 'L16-slides');
const out = path.join(ROOT, (process.argv[3] || 'L16') + '-联系表.jpg');
const COLS = 2, CW = 640, GAP = 8, PAD = 12, LBL = 22;
(async () => {
  const files = fs.readdirSync(dir).filter(f => /\.png$/i.test(f)).sort();
  const cells = [];
  for (const f of files) {
    const buf = await sharp(path.join(dir, f)).resize(CW, null, { fit: 'inside' }).toBuffer();
    const m = await sharp(buf).metadata();
    const lbl = Buffer.from(`<svg width="${CW}" height="${LBL}"><rect width="100%" height="100%" fill="#000"/><text x="6" y="16" font-family="Arial" font-size="14" fill="#0f0">${f.replace('.png','')}</text></svg>`);
    const c = await sharp({ create: { width: CW, height: m.height + LBL, channels: 3, background: '#000' } })
      .composite([{ input: buf, top: LBL, left: 0 }, { input: lbl, top: 0, left: 0 }]).png().toBuffer();
    cells.push({ buf: c, h: m.height + LBL });
  }
  const rows = Math.ceil(cells.length / COLS);
  const rowH = Array(rows).fill(0);
  cells.forEach((c, i) => { rowH[Math.floor(i / COLS)] = Math.max(rowH[Math.floor(i / COLS)], c.h); });
  const rowY = []; let acc = PAD;
  for (let r = 0; r < rows; r++) { rowY[r] = acc; acc += rowH[r] + GAP; }
  const W = PAD * 2 + COLS * CW + (COLS - 1) * GAP, H = acc + PAD;
  await sharp({ create: { width: W, height: H, channels: 3, background: '#222' } })
    .composite(cells.map((c, i) => ({ input: c.buf, left: PAD + (i % COLS) * (CW + GAP), top: rowY[Math.floor(i / COLS)] })))
    .jpeg({ quality: 80 }).toFile(out);
  console.log(`✓ ${out} ${W}x${H} (${cells.length}页)`);
})().catch(e => { console.error(e.message); process.exit(1); });
