#!/usr/bin/env node
'use strict';
// Isolated, offline regression: no teacher data, no model fees, no auto-confirmation.
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const root = path.resolve(__dirname, '..');
const themeTools = require('../src/shared/reference-theme');
const gate = require('../src/main/services/ppt-reference-gate.service');
const refs = require('./deploy/fixtures/nightly-ppt-references.json');
const theme = themeTools.resolveReferenceTheme(refs);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-reference-theme-'));

async function main() {
  assert(theme);
  assert.throws(() => themeTools.requireTheme(null), /不再套用默认模板/);
  assert.equal(gate.evaluatePptReferenceGate({ mode: 'gnfz', refs: [] }).ok, false);
  assert.equal(gate.evaluatePptReferenceGate({ refs }).ok, true);
  const missing = refs.map(r => ({ ...r, courseTheme: null }));
  assert.equal(gate.evaluatePptReferenceGate({ refs: missing }).code, 'PPT_THEME_MISSING');
  assert.equal(gate.evaluatePptReferenceGate({ refs: refs.map(r => ({ ...r, confirmed: false })) }).ok, false);
  assert.deepEqual(require('../src/shared/v2-stage-helpers').PPT_TEMPLATE_PRESETS, {});
  const changed = refs.map(r => r.purpose === 'style' ? { ...r, courseTheme: { ...r.courseTheme, background: '#111111' } } : r);
  assert.notEqual(theme.fingerprint, themeTools.resolveReferenceTheme(changed).fingerprint);
  assert(themeTools.themeErrors({ ...theme, titleFont: '近似建议，需老师确认，推荐思源宋体' }).some(e => e.includes('单个字体名称')), 'real model failure: prose is not a usable font name');
  const source = fs.readFileSync(path.join(root, 'src/main/script/ppt-pipeline-v2.js'), 'utf8');
  assert(!source.includes('inferMainAccentColor'), 'no course-name color inference or blue fallback');
  const shared = require('../src/shared/v2-stage-helpers');
  const imagePrompt = shared.buildPptLockedPrompt({ page: { pageType: '知识讲解' }, template: themeTools.templateFromTheme({ ...theme, background: '#100F0D', accentColor: '#BF803A' }), customRequirements: '真实工作台上的两个取样容器，侧面自然光', aspect: '16:9' });
  assert(imagePrompt.includes('#BF803A') && !/天蓝|2E86DE|2563EB/.test(imagePrompt), 'image prompt retains chosen gold, without blue suffix');
  console.log('PASS: confirmed-reference gate, all-school policy, no preset map, theme fingerprint');

  const { analyzeReference } = require('../src/main/services/reference-analyzer.service');
  const calls = [];
  const aiClient = { chatJson: async p => { calls.push({ kind: 'text', ...p }); return JSON.stringify({ digest: '文字只提供结构', courseTheme: {} }); }, chatVision: async p => { calls.push({ kind: 'vision', ...p }); return JSON.stringify({ digest: '测试视觉解读', courseTheme: refs[0].courseTheme }); } };
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJZ8AAAAASUVORK5CYII=';
  const analyzed = await analyzeReference({ purpose: 'style', content: '辅助文字', visualPages: { totalPages: 25, pages: [1, 6, 11, 15, 20, 25].map(pageNumber => ({ pageNumber, dataUrl: pixel })) }, aiClient });
  assert.equal(calls[0].kind, 'vision'); assert.equal(calls[0].imageDataList.length, 6);
  assert(!calls[0].userPrompt.includes('辅助文字'), 'visual style is interpreted from rendered slides, independent of their transcript');
  assert.deepEqual(analyzed.visualEvidence.sampledPages, [1, 6, 11, 15, 20, 25]);
  const textOnly = await analyzeReference({ purpose: 'style', content: '只有文字，没有页面图', aiClient });
  assert.equal(textOnly.visualEvidence.method, 'text-only');
  assert(themeTools.themeErrors(textOnly.structured.courseTheme).length > 0);
  assert.match(calls[1].systemPrompt, /不猜颜色和字体/);
  await assert.rejects(() => analyzeReference({ purpose: 'style', visualPages: { pages: [{ dataUrl: 'https://example.com/a.png' }] }, aiClient }), /格式无效/);
  console.log('PASS: actual image payload, sampled-page receipt, text-only limitation, invalid image rejected');

  // Native editable export: inspect the actual written OOXML, not the renderer options.
  const PptxGenJS = require('pptxgenjs');
  const JSZip = require('jszip');
  const { addReferenceSlides } = require('../src/main/export/reference-slides');
  const imagePath = path.join(tmp, 'pixel.png'); fs.writeFileSync(imagePath, Buffer.from(pixel.split(',')[1], 'base64'));
  for (const layout of ['side-by-side', 'stacked']) {
    const dark = { ...theme, background: '#100F0D', textColor: '#F2EDE1', accentColor: '#BF803A', contentLayout: layout };
    const ppt = new PptxGenJS(); ppt.layout = 'LAYOUT_WIDE';
    const points = Array.from({ length: 12 }, (_, i) => `证据条目${i + 1}：必须保留原文的条件、单位与步骤，不能为了视觉效果删除内容。`);
    const pages = [{ title: '主题与内容保真', subtitle: '真实文字层', keyContent: points, imagePath, imageCaption: '图注：示例容器，仅作教学演示', _srcIndex: 0 }];
    await addReferenceSlides(ppt, pages, dark);
    const filename = path.join(tmp, layout + '.pptx'); await ppt.writeFile({ fileName: filename });
    const zip = await JSZip.loadAsync(fs.readFileSync(filename));
    const slides = await Promise.all(Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map(n => zip.file(n).async('string')));
    assert(slides.length > 1, 'long text must continue on additional slides');
    const all = slides.join('\n');
    const readback = await require('../src/main/export/ppt-render-check').readPptxSlides(filename);
    const text = readback.flatMap(s => s.shapes.map(shape => shape.text || '')).join('').replace(/[\s：:]/g, '');
    assert(text.includes('图注示例容器，仅作教学演示'), 'image caption survives as real editable text');
    for (const p of points) assert(text.includes(p.replace(/[\s：:]/g, '')), 'each full point survives editable runs in export');
    for (const s of slides) {
      assert(s.includes('100F0D')); assert(s.includes('F2EDE1')); assert(s.includes('BF803A'));
      assert(s.includes('Microsoft YaHei')); assert(s.includes('<a:t>'), 'native text remains editable');
      assert(!s.includes('2563EB'), 'old blue theme absent');
    }
  }
  console.log('PASS: actual PPTX dark/gold colors, fonts, editable text, both teacher-selected layouts, all text retained');
  const converter = require('../src/main/services/presentation-converter');
  if (converter.available()) {
    const pptx = fs.readFileSync(path.join(tmp, 'stacked.pptx'));
    const oldPpt = await converter.convertPresentation(pptx, 'pptx', 'ppt');
    assert.equal(oldPpt.subarray(0, 8).toString('hex'), 'd0cf11e0a1b11ae1');
    for (const [extension, buffer] of [['pptx', pptx], ['ppt', oldPpt]]) {
      const result = await converter.readPresentationStyle(buffer, extension);
      assert(result.text.includes('主题与内容保真'));
      assert.equal(result.visualPages.pages.length, Math.min(6, result.slideCount));
      assert(result.visualPages.pages.every(p => p.dataUrl.startsWith('data:image/png;base64,')));
      await analyzeReference({ purpose: 'style', content: result.text, visualPages: result.visualPages, aiClient });
      assert.equal(calls.at(-1).kind, 'vision');
    }
    console.log('PASS: isolated LibreOffice rendered both PPT and PPTX; vision received actual slide images');
  }
  await require('./verify-slide-image-proportions')(tmp, theme);

  // Validate the supplied PDF locally without transmitting it to a model.
  const pdfIndex = process.argv.indexOf('--pdf');
  if (pdfIndex >= 0) {
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(fs.readFileSync(process.argv[pdfIndex + 1])) });
    try {
      const text = await parser.getText();
      const visual = await require('../src/main/services/reference-pdf-visuals').samplePdfPages(parser, text.total);
      assert.equal(visual.pages.length, Math.min(6, text.total));
      assert(visual.pages.every(p => p.dataUrl.startsWith('data:image/png;base64,')));
      console.log('PASS: real PDF local rasterization ' + JSON.stringify({ total: text.total, sampled: visual.sampledPages }));
    } finally { await parser.destroy(); }
  }
}
main().then(() => console.log('verify-reference-theme: PASS (offline; model quality not measured)')).catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(tmp, { recursive: true, force: true }));
