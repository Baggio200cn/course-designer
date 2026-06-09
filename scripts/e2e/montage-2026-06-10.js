'use strict';
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = 'C:/Users/Zhaol/Desktop/驭课v4.3.3-真机复测-2026-06-10';
const COLS = 3;
const CW = 460, GAP = 10, PAD = 14, LABEL = 26;

async function buildSheet(lessonDir, outName) {
  const dir = path.join(ROOT, lessonDir);
  const files = fs.readdirSync(dir).filter(f => /\.png$/i.test(f)).sort();
  if (!files.length) { console.log(`skip ${lessonDir} (空)`); return; }
  const cells = [];
  for (const f of files) {
    const buf = await sharp(path.join(dir, f))
      .resize(CW, null, { fit: 'inside' })
      .toBuffer();
    const meta = await sharp(buf).metadata();
    // 加文件名标签条
    const labelSvg = Buffer.from(
      `<svg width="${CW}" height="${LABEL}"><rect width="100%" height="100%" fill="#111"/>` +
      `<text x="8" y="18" font-family="Arial" font-size="15" fill="#fff">${f.replace('.png','')}</text></svg>`
    );
    const withLabel = await sharp({ create: { width: CW, height: meta.height + LABEL, channels: 3, background: '#111' } })
      .composite([{ input: buf, top: LABEL, left: 0 }, { input: labelSvg, top: 0, left: 0 }])
      .png().toBuffer();
    cells.push({ buf: withLabel, h: meta.height + LABEL });
  }
  const rows = Math.ceil(cells.length / COLS);
  const rowH = new Array(rows).fill(0);
  cells.forEach((c, i) => { const r = Math.floor(i / COLS); rowH[r] = Math.max(rowH[r], c.h); });
  const rowY = []; let acc = PAD;
  for (let r = 0; r < rows; r++) { rowY[r] = acc; acc += rowH[r] + GAP; }
  const W = PAD * 2 + COLS * CW + (COLS - 1) * GAP;
  const H = acc + PAD;
  const comp = cells.map((c, i) => ({
    input: c.buf,
    left: PAD + (i % COLS) * (CW + GAP),
    top: rowY[Math.floor(i / COLS)],
  }));
  const out = path.join(ROOT, outName);
  await sharp({ create: { width: W, height: H, channels: 3, background: '#222' } })
    .composite(comp).jpeg({ quality: 82 }).toFile(out);
  console.log(`✓ ${outName}  ${W}x${H}  (${cells.length} 图)`);
}

(async () => {
  await buildSheet('L6-images', '_联系表-L6-陈列规范.jpg');
  await buildSheet('L2-images', '_联系表-L2-起源发展.jpg');
  await buildSheet('L16-images', '_联系表-L16-综合实训.jpg');
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
