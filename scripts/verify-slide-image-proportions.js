'use strict';
// Test actual PPTX geometry with non-square rasters, not just addImage options.
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const PptxGenJS = require('pptxgenjs');
const JSZip = require('jszip');
const sp = require('../src/shared/slide-point-plan');
const { addReferenceSlides } = require('../src/main/export/reference-slides');

async function verify(tmp, theme, render = false) {
  const fixtures = [[1600, 900, 1], [900, 1600, 1], [1000, 1000, 1], [1600, 900, 6]];
  const rendered = [];
  for (const [w, h, orientation] of fixtures) {
    const name = `${w}x${h}-o${orientation}`;
    // Circle and edge markers make any stretching/cropping visually obvious.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#20231f"/><rect x="12" y="12" width="${w-24}" height="${h-24}" fill="none" stroke="#bf803a" stroke-width="12"/><circle cx="${w/2}" cy="${h/2}" r="${Math.min(w,h)*.33}" fill="none" stroke="#f2ede1" stroke-width="18"/><path d="M0 ${h/2}H${w} M${w/2} 0V${h}" stroke="#bf803a" stroke-width="8"/></svg>`;
    const imagePath = path.join(tmp, name + '.jpg');
    await sharp(Buffer.from(svg)).jpeg().withMetadata({ orientation }).toFile(imagePath);
    const sourceRatio = orientation === 6 ? h / w : w / h;
    for (const layout of ['stacked', 'side-by-side']) {
      const dark = { ...theme, contentLayout: layout, background: '#100F0D', textColor: '#F2EDE1', accentColor: '#BF803A' };
      const page = { id: name + '-' + layout, title: '图像比例与教学信息完整性', subtitle: '圆形保持圆形，四边完整保留', keyContent: ['核对来源：保留原图中的结构与比例', '比较结果：相同条件下再作判断'], imagePath, imageCaption: '排版诊断图 · 不调用生成模型' };
      const ppt = new PptxGenJS(); ppt.layout = 'LAYOUT_WIDE';
      await addReferenceSlides(ppt, [page], dark);
      const fileName = path.join(tmp, page.id + '.pptx');
      await ppt.writeFile({ fileName });
      const zip = await JSZip.loadAsync(fs.readFileSync(fileName));
      const xml = await zip.file('ppt/slides/slide1.xml').async('string');
      const pic = xml.match(/<p:pic>.*?<\/p:pic>/s)?.[0]; assert(pic);
      const cxcy = pic.match(/<a:ext cx="(\d+)" cy="(\d+)"/); assert(cxcy);
      const xoff = pic.match(/<a:off x="(\d+)" y="(\d+)"/); assert(xoff);
      const [cx, cy] = cxcy.slice(1).map(Number), [x, y] = xoff.slice(1).map(Number);
      assert(Math.abs(cx/cy - sourceRatio) < .00001, `${page.id}: picture distorted in exported OOXML`);
      assert(x >= 0 && y >= 0 && x+cx <= 13.334*914400 && y+cy <= 7.5*914400, 'picture inside slide');
      assert(!/<a:srcRect[^>]*(?:l|r|t|b)="[1-9]/.test(pic), 'no crop');
      if (render && orientation === 1) {
        const { compositeOnServer } = require('../src/main/services/slide-composite.service');
        const { PwBrowserWindow } = require('../src/server/browser-shim');
        const template = require('../src/shared/reference-theme').templateFromTheme(dark);
        const png = await compositeOnServer({ page, template, imagePath, outDir: tmp, BrowserWindow: PwBrowserWindow });
        assert(png && fs.existsSync(png), 'real browser render succeeded'); rendered.push(png);
      }
    }
  }
  const area = { x: 0, y: 0, w: 12, h: 5 };
  const short = sp.imageTextBoxes(area, { stacked: true, textHeight: .7, gap: .25 });
  const dense = sp.imageTextBoxes(area, { stacked: true, textHeight: 6, gap: .25 });
  assert(short.image.h > dense.image.h, 'short text releases image height');
  const wide = sp.imageTextBoxes(area, { imageAspect: 16/9, gap: .35 });
  const tall = sp.imageTextBoxes(area, { imageAspect: 9/16, gap: .35 });
  assert(wide.image.w > tall.image.w, 'side columns respond to source aspect');
  assert.throws(() => sp.containImage({ width: 0, height: 10 }, area), /尺寸无效/);
  assert.throws(() => sp.imageTextBoxes({ ...area, h: -1 }, { stacked: true }), /空间不足/);
  if (rendered.length) {
    const tiles = await Promise.all(rendered.map(async (p, i) => ({ input: await sharp(p).resize(640,360).png().toBuffer(), left: i%2*640, top: Math.floor(i/2)*360 })));
    await sharp({ create: { width: 1280, height: 1080, channels: 3, background: '#ffffff' } }).composite(tiles).png().toFile(path.join(tmp, 'layout-contact-sheet.png'));
  }
  console.log('PASS: actual PPTX wide/portrait/square/orientation in both layouts; no stretch/crop; adaptive space');
}
module.exports = verify;
if (require.main === module) {
  const tmp = path.resolve(process.argv[2] || 'reports/slide-image-layout'); fs.mkdirSync(tmp, { recursive: true });
  const theme = require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
  verify(tmp, theme, true).catch(e => { console.error(e); process.exitCode = 1; }).finally(() => require('../src/server/browser-shim').shutdown());
}
