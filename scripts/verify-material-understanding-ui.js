#!/usr/bin/env node
'use strict';

// Actual frozen Office inputs + actual parser, IPC, understanding service and PGlite.
// Only the external model provider is mocked. No production writes or repository output.
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const { findChromium } = require('../src/server/browser-shim');
const Pg = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const ROOT = path.resolve(__dirname, '..');
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

async function parseActualMaterials(filename) {
  const manifest = JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
  assert.equal(manifest.files.length, 18);
  const readers = {};
  require('../src/main/ipc/system.handlers').register({ handle: (name, action) => { readers[name] = action; } }, () => ({}));
  const materials = [];
  for (const [index, record] of manifest.files.entries()) {
    const bytes = fs.readFileSync(record.source);
    assert.equal(sha256(bytes), record.sha256, 'Frozen delivery changed: ' + record.filename);
    const channel = record.format === 'pptx' ? 'system:readPptxContent' : 'system:readDocxContent';
    const parsed = await readers[channel]({}, { base64: bytes.toString('base64'), filename: record.filename,
      contentMode: 'full', includeVisualPages: true, maxChars: 200000 });
    assert(parsed.success, parsed.error);
    assert(parsed.data.extractionEvidence);
    materials.push({ id: 'teacher-ui-actual-' + index, fileName: record.filename, text: parsed.data.text,
      chars: parsed.data.text.length, extractionEvidence: parsed.data.extractionEvidence,
      originalFilePath: record.source, originalFileSha256: record.sha256, tags: [], lessonScope: [] });
  }
  return materials;
}

async function createComponentAssets(notebookId) {
  const entry = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import MaterialStage from './src/renderer/src/v2/MaterialStage';
    import './src/renderer/src/v2/v2.css';
    const names = ['getCourseContextV2', 'draftMaterialUnderstandingV2', 'adoptMaterialUnderstandingV2',
      'courseBasisStatusV2', 'courseBasisImpactV2', 'courseReviewOverviewV2', 'getMaterialVisualV2'];
    const api = Object.fromEntries(names.map(name => [name, async payload => {
      const response = await fetch('/api/' + name, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
      return response.json();
    }]));
    createRoot(document.getElementById('root')).render(<MaterialStage api={api}
      selectedNotebookId={${notebookId}} onContextConfirmed={() => {}} />);
  `;
  const bundle = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'jsx' },
    bundle: true, write: false, outfile: 'app.js',
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' } });
  return new Map(bundle.outputFiles.map(file => ['/' + path.basename(file.path), file.contents]));
}

async function main() {
  const { values } = parseArgs({ options: { manifest: { type: 'string' }, output: { type: 'string' }, screenshots: { type: 'string' } } });
  assert(values.manifest, 'Pass --manifest /path/to/frozen-18-delivery-manifest.json');
  const executablePath = findChromium();
  assert(executablePath, 'A browser is required; this check did not run.');
  const materials = await parseActualMaterials(values.manifest);
  const db = Pg.fromTenant('teacher-ui-actual18-understanding');
  const notebook = await db.createNotebook({ name: 'CWC18实际文件教师界面回归', courseMaterials: materials });
  const before = await db.getNotebookById(notebook.id);
  const understanding = require('../src/main/services/material-understanding.service');
  const nativeChunks = materials.flatMap(material => understanding.chunksOf(material).chunks);
  const nativeCharacters = nativeChunks.reduce((sum, chunk) => sum + chunk.excerpt.length, 0);

  let modelCalls = 0;
  let visionCalls = 0;
  const indexedChunks = new Set();
  const mockModel = { chatJson: async ({ userPrompt }) => {
    ++modelCalls;
    const input = JSON.parse(userPrompt);
    if (input.phase === 'index') {
      assert(input.materials.flatMap(material => material.chunks).reduce((sum, chunk) => sum + chunk.excerpt.length, 0) <= 12000);
      for (const material of input.materials) for (const chunk of material.chunks) {
        indexedChunks.add(`${material.materialId}:${chunk.locator}:${chunk.chunkHash}`);
      }
    }
    return { suggestions: input.materials.map(material => ({ materialId: material.materialId,
      // Overclaim on purpose: the real service must retain these as teaching outputs.
      purposes: ['content', 'boundary'], lessonScope: material.allowedLessons.slice(0, 1),
      evidenceRole: 'primary-source', reason: '根据实际原文课次整理，知识仍需回原教材核对。',
      citations: [material.chunks.find(chunk => chunk.origin === 'ocr-model')
        || material.chunks.find(chunk => chunk.excerpt.length > 12 && /本节|学员|教师|教学|课堂|交付/.test(chunk.excerpt))
        || material.chunks[0]].filter(Boolean),
    })), conflicts: [] };
  } };
  const mockVision = { chatVision: async options => {
    ++visionCalls;
    assert(Buffer.from(options.imageData, 'base64').length > 20, 'The visual reader must receive actual verified image bytes');
    assert(['png', 'jpeg', 'webp'].includes(options.imageFormat));
    return '合成图像识别回归文字，仅验证读取与留证链路，不代表原图事实，尚待人工核对。';
  } };
  const provider = require('../src/main/api/provider-config');
  const originalResolve = provider.resolveProviderConfig;
  const originalCreate = provider.createAiClientByConfig;
  provider.resolveProviderConfig = async options => ({ provider: options.purpose === 'vision' ? 'moma' : 'local-test-model' });
  provider.createAiClientByConfig = config => config.provider === 'moma' ? mockVision : mockModel;
  const handlers = {};
  const ipc = { handle: (name, action) => { handlers[name] = action; } };
  require('../src/main/ipc/v2/material.handlers').register(ipc, () => ({ db }));
  require('../src/main/ipc/v2/course-basis.handlers').register(ipc, () => ({ db }));
  provider.resolveProviderConfig = originalResolve;
  provider.createAiClientByConfig = originalCreate;
  const channels = {
    getCourseContextV2: 'v2:getCourseContext', draftMaterialUnderstandingV2: 'v2:draftMaterialUnderstanding',
    adoptMaterialUnderstandingV2: 'v2:adoptMaterialUnderstanding', courseBasisStatusV2: 'v2:courseBasisStatus',
    courseBasisImpactV2: 'v2:courseBasisImpact', courseReviewOverviewV2: 'v2:courseReviewOverview',
    getMaterialVisualV2: 'v2:getMaterialVisual',
  };
  const calls = [];
  const assets = await createComponentAssets(notebook.id);
  let server;
  let browser;
  try {
    server = http.createServer(async (request, response) => {
      try {
        if (request.url.startsWith('/api/')) {
          const name = request.url.slice('/api/'.length);
          assert(channels[name], 'Unknown fixture API');
          const chunks = [];
          for await (const chunk of request) chunks.push(chunk);
          const payload = JSON.parse(Buffer.concat(chunks).toString());
          calls.push(name);
          const result = await handlers[channels[name]]({}, payload);
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify(result));
        } else if (request.url === '/') {
          response.setHeader('Content-Type', 'text/html;charset=utf-8');
          response.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
        } else {
          response.statusCode = assets.has(request.url) ? 200 : 404;
          response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript');
          response.end(assets.get(request.url) || 'Not found');
        }
      } catch (error) { response.end(JSON.stringify({ success: false, error: error.message })); }
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const url = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-proxy-server'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const screenshot = async name => {
      if (!values.screenshots) return;
      fs.mkdirSync(values.screenshots, { recursive: true });
      await page.screenshot({ path: path.join(values.screenshots, name + '.png'), fullPage: false });
    };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.getByRole('button', { name: '下一步：请助手理解资料' }).click();
    await page.getByRole('button', { name: '请助手理解并整理资料' }).click();
    await page.getByRole('button', { name: '查看需要我决定的 1 个事项' }).waitFor();
    assert.equal(await page.getByLabel('按课次配好的资料').locator('li').count(), 9);
    const storedDraft = (await db.getArtifactsByNotebook(notebook.id)).find(item => item.type === 'material_understanding_draft');
    assert.equal(storedDraft.content.coverage.coveredChunks, storedDraft.content.coverage.totalChunks);
    assert.equal(storedDraft.content.coverage.coveredCharacters, storedDraft.content.coverage.totalCharacters);
    assert.equal(indexedChunks.size, storedDraft.content.coverage.totalChunks, 'Every stable native chunk must actually reach an index request');
    assert(nativeChunks.every(chunk => indexedChunks.has(`${chunk.materialId}:${chunk.locator}:${chunk.chunkHash}`)), 'Every original native chunk must be included independently of OCR additions');
    assert(modelCalls > 2, 'Full-text indexing and synthesis must both run, not the historical sampling path');
    assert(visionCalls > 0 && visionCalls <= 6, 'Low-text pages must use the bounded verified-image path');
    assert.equal(storedDraft.content.coverage.visionModelCalls, visionCalls);
    await page.getByLabel('资料阅读范围').waitFor();
    assert((await page.getByLabel('资料阅读范围').innerText()).includes(storedDraft.content.coverage.totalCharacters.toLocaleString()));
    if (storedDraft.content.coverage.unrecognizedImageText > 0) {
      await page.getByText('图片处理范围', {exact:true}).click();
      await page.getByLabel('尚未识别的图片文字').waitFor();
    }
    await screenshot('01-understanding');
    // Verify one OCR citation against the real saved original-image IPC, not a mock image API.
    const visualSuggestion = storedDraft.content.suggestions.find(item => item.citations.some(citation => citation.origin === 'ocr-model'));
    assert(visualSuggestion, 'Actual verified images should leave an inspectable OCR citation');
    const visualCitation = visualSuggestion.citations.find(citation => citation.origin === 'ocr-model');
    const visualMaterial = materials.find(material => String(material.id) === String(visualSuggestion.materialId));
    await page.getByText('查看逐份资料的用途和原文依据（18 份）', { exact: true }).click();
    const visualArticle = page.getByRole('article').filter({ has: page.getByText(visualMaterial.fileName, { exact: true }) });
    await visualArticle.getByText(/查看判断依据/).click();
    const visualFigure = visualArticle.locator('figure').filter({ hasText: '图中文字由 AI 识别，尚待人工核对。' }).first();
    const imageResponse = page.waitForResponse(response => response.url().endsWith('/api/getMaterialVisualV2'));
    await visualFigure.getByRole('button', { name: '打开原文位置' }).click();
    const imageResult = await (await imageResponse).json();
    assert(imageResult.success, imageResult.error);
    assert.equal(imageResult.data.imageSha256, visualCitation.imageSha256);
    assert.equal(imageResult.data.sourceSha256, visualMaterial.originalFileSha256);
    const shownImage = page.getByRole('dialog', { name: '查看资料原文位置' })
      .getByAltText('这段AI识别文字对应的已保存原图');
    await shownImage.waitFor();
    await page.waitForFunction(() => document.querySelector('img[alt="这段AI识别文字对应的已保存原图"]')?.naturalWidth > 0);
    assert.equal(await shownImage.evaluate(image => image.naturalWidth), imageResult.data.width);
    await page.getByRole('dialog', { name: '查看资料原文位置' }).getByText('AI 识别文字，待老师核对', { exact: true }).waitFor();
    const sourceBytes = fs.readFileSync(visualMaterial.originalFilePath);
    assert.equal(sha256(sourceBytes), imageResult.data.sourceSha256);
    const originalZip = await require('jszip').loadAsync(sourceBytes);
    const originalVisual = visualMaterial.extractionEvidence.pages.flatMap(sourcePage => sourcePage.visuals)
      .find(image => image.sha256 === imageResult.data.imageSha256);
    const originalImageBytes = await originalZip.file(originalVisual.part).async('nodebuffer');
    const responseImageBytes = Buffer.from(imageResult.data.dataUrl.split(',')[1], 'base64');
    assert.equal(sha256(responseImageBytes), sha256(originalImageBytes));
    await screenshot('03b-original-image');
    await page.getByRole('dialog', { name: '查看资料原文位置' }).getByRole('button', { name: '关闭原文' }).click();
    assert.deepEqual((await db.getNotebookById(notebook.id)).courseMaterials, before.courseMaterials);
    assert(!calls.includes('adoptMaterialUnderstandingV2'));

    // Full browser reload must recover the real persisted draft, not React memory.
    await page.reload();
    await page.getByRole('button', { name: '3 你的决定与采用' }).click();
    const currentStep = page.getByRole('button', { name: '3 你的决定与采用', exact: true });
    assert.equal(await currentStep.getAttribute('aria-current'), 'step');
    assert.equal(await currentStep.isEnabled(), true, 'Current step should not inherit disabled gray text');
    assert.equal(await currentStep.evaluate(button => getComputedStyle(button).color), 'rgb(255, 255, 255)');
    assert.equal(await currentStep.evaluate(button => getComputedStyle(button).backgroundColor), 'rgb(36, 34, 31)');
    await page.getByText('已找回上次尚未采用的资料安排，你可以继续核对。').waitFor();
    const adopt = page.getByRole('button', { name: '确认这些安排，采用资料理解' });
    assert.equal(await adopt.isDisabled(), true);
    const actionBox = await adopt.boundingBox();
    assert(actionBox && actionBox.y >= 0 && actionBox.y + actionBox.height <= 1000,
      'The adoption action must be visible on the teacher decision screen without scrolling');
    await screenshot('02-one-teacher-decision');
    const questions = page.getByLabel('需要老师决定的事项');
    await questions.getByText(/查看判断依据/).click();
    await questions.locator('figure').filter({ hasNotText: '图中文字由 AI 识别，尚待人工核对。' })
      .first().getByRole('button', { name: '打开原文位置' }).click();
    const original = page.getByRole('dialog', { name: '查看资料原文位置' });
    await original.getByText('已定位到当前原文中的这处依据，高亮内容供你核对。').waitFor();
    assert((await original.locator('mark').innerText()).length > 0);
    await screenshot('03-original-position');
    await original.getByRole('button', { name: '关闭原文' }).click();
    await page.getByLabel('按建议安排', { exact: true }).check();
    assert.equal(await adopt.evaluate(button => getComputedStyle(button).color), 'rgb(255, 255, 255)');
    assert.equal(await adopt.evaluate(button => getComputedStyle(button).backgroundColor), 'rgb(36, 34, 31)');
    await screenshot('02b-decision-ready-to-adopt');
    await adopt.click();
    await page.getByRole('button', { name: '查看已有成果是否需要复核' }).waitFor();
    const after = await db.getNotebookById(notebook.id);
    assert.deepEqual(after.courseMaterials.map(material => material.text), before.courseMaterials.map(material => material.text));
    assert(after.courseMaterials.every(material => !material.tags.some(tag => ['content', 'boundary'].includes(tag))));

    // Adopted arrangements and choices must also survive a full browser reload.
    await page.reload();
    await page.getByRole('button', { name: '3 你的决定与采用' }).click();
    await page.getByText('以下是你已保存的资料安排与决定，可展开原文依据回看。').waitFor();
    assert.equal(await page.getByLabel('按建议安排', { exact: true }).isChecked(), true);
    assert.equal(await page.getByLabel('按课次配好的资料').locator('li').count(), 9);
    await screenshot('04-persisted-arrangement');
    assert.deepEqual(errors, []);
    const receipt = { status: 'passed-actual18-teacher-component', actualFiles: 18, pairedLessons: 9,
      teacherDecisionItems: 1, originalCitationPositionOpened: true, persistedDraftReload: true,
      persistedAdoptionReload: true, originalTextsUnchanged: true, teachingOutputsNotPromotedToSource: true,
      productionParserAndIPC: true, productionUnderstandingAndAdoption: true,
      modelProvider: 'local-mock', modelBatches: modelCalls, visionStubCalls: visionCalls,
      actualVerifiedImageBytes: true, productionWrites: 0, errors };
    receipt.originalImageDisplayedFromActualFile = true;
    receipt.originalImageSourceSha256 = imageResult.data.sourceSha256;
    receipt.originalImageSha256 = imageResult.data.imageSha256;
    receipt.originalImageLabelledUnverifiedOcr = true;
    receipt.readingCoverage = storedDraft.content.coverage;
    receipt.nativeText = { characters: nativeCharacters, chunks: nativeChunks.length, everyChunkPresentedToModel: true };
    receipt.everyIndexedChunkPresentedToModel = true;
    if (values.output) fs.writeFileSync(values.output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify(receipt, null, 2));
  } finally {
    try { if (browser) await browser.close(); }
    finally { if (server) await new Promise(resolve => server.close(resolve)); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
