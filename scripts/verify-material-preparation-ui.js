#!/usr/bin/env node
'use strict';

/**
 * Real MaterialStage browser regression with synthetic service responses.
 * No production data, provider calls, repository output, or fixed ports.
 * Requires the same playwright-core / findChromium helper as verify-ui-seeded.
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const { findChromium } = require('../src/server/browser-shim');

const ROOT = path.resolve(__dirname, '..');
const START_DRAFT = '请助手起草归类建议';
const ADOPT_DRAFT = '核对无误，采用分类建议';

async function startFixtureServer() {
  const bundle = await build({
    entryPoints: [path.join(__dirname, 'fixtures/material-preparation-ui.jsx')],
    absWorkingDir: ROOT, bundle: true, write: false, outfile: 'app.js',
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const assets = new Map(bundle.outputFiles.map(file => ['/' + path.basename(file.path), file.contents]));
  const server = http.createServer((request, response) => {
    if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html;charset=utf-8');
      response.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
      return;
    }
    const asset = assets.get(request.url);
    response.statusCode = asset ? 200 : 404;
    response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript');
    response.end(asset || 'Not found');
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    return { server, url: `http://127.0.0.1:${server.address().port}` };
  } catch (error) {
    server.close();
    throw error;
  }
}

async function verifyDraftAndAdoption(page) {
  await page.getByRole('button', { name: '下一步：核对用途' }).click();
  await page.getByRole('button', { name: '查看原文' }).first().click();
  await page.getByRole('button', { name: START_DRAFT }).click();
  await page.getByRole('button', { name: ADOPT_DRAFT }).waitFor();
  assert.equal(await page.evaluate(() => window.materialQA.calls.filter(call => call.kind === 'save').length), 0,
    'A classification draft must not save automatically');
  await page.getByRole('button', { name: ADOPT_DRAFT }).click();
  await page.getByText('已保存归类用途。请继续确认课程依据。').waitFor();
  const state = await page.evaluate(() => ({
    material: window.materialQA.materials[0], original: window.materialQA.originalText,
    write: window.materialQA.calls.find(call => call.kind === 'save'),
  }));
  assert.equal(state.material.text, state.original);
  assert.deepEqual(state.material.tags, ['content', 'example']);
  assert.deepEqual(state.material.lessonScope, [2]);
  assert.equal(state.write.expectedScheduleFingerprint, 'schedule-baseline');
}

async function verifyHistoryRestore(page) {
  await page.getByRole('button', { name: '4 查看变化' }).click();
  await page.getByRole('button', { name: '查看已保存版本' }).click();
  await page.getByText(/第二节教材.md ·/).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '恢复此版本为当前资料' }).click();
  await page.waitForFunction(() => window.materialQA.materials.find(material => material.id === 1).text === '旧版原文');
}

async function verifyMaterialRace(page) {
  await page.getByRole('button', { name: '2 核对用途' }).click();
  await page.evaluate(() => { window.materialQA.deferDraft = true; });
  await page.getByRole('button', { name: START_DRAFT }).click();
  await page.waitForFunction(() => window.materialQA.pendingCount === 1);
  await page.evaluate(() => window.materialQA.changeMaterials());
  await page.getByRole('button', { name: '查看原文' }).first().waitFor();
  await page.evaluate(() => { window.materialQA.resolvePending(); window.materialQA.deferDraft = false; });
  await page.getByText('资料已发生变化，请重新起草归类建议。').waitFor();
  assert.equal(await page.getByRole('button', { name: ADOPT_DRAFT }).count(), 0);
}

async function verifyAutomaticBatches(page) {
  await page.evaluate(() => window.materialQA.addMaterialsTo43());
  await page.getByText('已选 43 份资料。', { exact: false }).waitFor();
  await page.getByRole('button', { name: START_DRAFT }).click();
  await page.getByRole('button', { name: ADOPT_DRAFT }).waitFor();
  const batches = await page.evaluate(() => window.materialQA.calls.filter(call => call.kind === 'draft').slice(-3));
  assert.deepEqual(batches.map(batch => batch.materialIds.length), [20, 20, 3]);
  assert.equal(new Set(batches.map(batch => batch.expectedFingerprint)).size, 1);
  await page.getByRole('button', { name: '暂不采用' }).click();
}

async function verifyFailedBatch(page) {
  await page.evaluate(() => {
    window.materialQA.failDraftAt = window.materialQA.calls.filter(call => call.kind === 'draft').length + 2;
  });
  await page.getByRole('button', { name: START_DRAFT }).click();
  await page.getByText('第二批上游暂不可用', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: ADOPT_DRAFT }).count(), 0,
    'A partial batch must never be available for adoption');
}

async function verifyScheduleMismatch(page) {
  await page.evaluate(() => {
    window.materialQA.failDraftAt = null;
    window.materialQA.differentScheduleAt = window.materialQA.calls.filter(call => call.kind === 'draft').length + 2;
  });
  await page.getByRole('button', { name: START_DRAFT }).click();
  await page.getByText('课表已发生变化，请重新起草归类建议。').waitFor();
  assert.equal(await page.getByRole('button', { name: ADOPT_DRAFT }).count(), 0,
    'Suggestions from different course schedules must not be merged');
}

async function main() {
  const executablePath = findChromium();
  assert(executablePath, 'Install Chrome/Edge/Chromium or set YUKE_CHROMIUM_PATH; this browser check did not run.');
  let server;
  let browser;
  try {
    const fixture = await startFixtureServer();
    server = fixture.server;
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-proxy-server'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(fixture.url);
    await verifyDraftAndAdoption(page);
    await verifyHistoryRestore(page);
    await verifyMaterialRace(page);
    await verifyAutomaticBatches(page);
    await verifyFailedBatch(page);
    await verifyScheduleMismatch(page);
    assert.deepEqual(errors, [], 'The real teacher component must render without errors');
    console.log('PASS material preparation UI: draft/adoption, exact history, source race, 43-file batches, failed batch and schedule mismatch');
  } finally {
    try { if (browser) await browser.close(); }
    finally { if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
