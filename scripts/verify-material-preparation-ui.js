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
    if (request.url.split('?')[0] === '/') {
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

async function verifyUnderstandingAndTeacherDecision(page, url) {
  await page.goto(url + '/?understanding=1');
  await page.getByRole('button', { name: '下一步：请助手理解资料' }).click();
  await page.getByRole('button', { name: '请助手理解并整理资料' }).click();
  await page.getByRole('button', { name: '查看需要我决定的 1 个事项' }).click();
  const adopt = page.getByRole('button', { name: '确认这些安排，采用资料理解' });
  assert.equal(await adopt.isDisabled(), true, 'Teacher decisions must not have an automatic default');
  await page.getByText('查看判断依据（1 处原文）', { exact: true }).last().click();
  await page.getByLabel('需要老师决定的事项').getByText('参考构图，不作为教材事实。', { exact: true }).waitFor();
  await page.getByLabel('需要老师决定的事项').getByRole('button', { name: '打开原文位置' }).click();
  const original = page.getByRole('dialog', { name: '查看资料原文位置' });
  await original.getByText('已定位到当前原文中的这处依据，高亮内容供你核对。').waitFor();
  assert.equal(await original.locator('mark').innerText(), '参考构图，不作为教材事实。');
  await original.getByRole('button', { name: '关闭原文' }).click();
  assert.equal(await page.getByText('internal-not-for-teacher', { exact: false }).count(), 0, 'Do not expose technical citation hashes');
  assert.equal(await page.evaluate(() => window.materialQA.calls.filter(call => call.kind === 'understanding-adopt').length), 0);
  await page.getByLabel('是，只参考版式', { exact: true }).check();
  await adopt.click();
  await page.getByText('资料安排和你的决定已保存，原文保留。已有课件、讲稿不会被自动改写。').waitFor();
  const adopted = await page.evaluate(() => ({
    text: window.materialQA.materials[0].text,
    request: window.materialQA.calls.find(call => call.kind === 'understanding-adopt'),
  }));
  assert.equal(adopted.text, '课堂合成记录用于计算 P/N、C/P、T/P。');
  assert.deepEqual(adopted.request.decisions, { 'style-decision': 'use_suggestion' });
  await page.getByRole('button', { name: '查看已有成果是否需要复核' }).click();
  await page.getByRole('button', { name: '检查课件和讲稿是否需要复核', exact: true }).click();
  await page.getByText('第 4 页 · 指标计算 · 需要复核', { exact: true }).waitFor();
  assert.equal(await page.getByText('第 2 页 · 学习目标', { exact: false }).count(), 0,
    'An unchanged page must not be listed as requiring review');
  await page.getByText('第 8 页 · 旧案例 · 缺少完整来源，暂不能判断影响', { exact: true }).waitFor();
  await page.getByRole('button', { name: '打开第 2 节课件核对', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.materialQA.calls.find(call => call.kind === 'open-affected')),
    { kind: 'open-affected', product: 'ppt', lessonNumber: 2 });
}

async function verifyIncompleteReadingCannotBeAdopted(page, url) {
  await page.goto(url + '/?understanding=1&partial=1');
  await page.getByRole('button', { name: '下一步：请助手理解资料' }).click();
  await page.getByRole('button', { name: '请助手理解并整理资料' }).click();
  await page.getByRole('button', { name: '查看需要我决定的 1 个事项' }).click();
  await page.getByLabel('是，只参考版式', { exact: true }).check();
  await page.getByText('本轮尚未确认文字已完整读取，请重新理解后再采用。').waitFor();
  assert.equal(await page.getByRole('button', { name: '确认这些安排，采用资料理解' }).isDisabled(), true,
    'Choosing a teacher decision must not override unread native text');
  assert.equal(await page.evaluate(() => window.materialQA.calls.filter(call => call.kind === 'understanding-adopt').length), 0);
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
    await verifyUnderstandingAndTeacherDecision(page, fixture.url);
    await verifyIncompleteReadingCannotBeAdopted(page, fixture.url);
    assert.deepEqual(errors, [], 'The real teacher component must render without errors');
    console.log('PASS material preparation UI: draft/adoption, history, source race, batches, schedule mismatch and evidence-led teacher decision');
  } finally {
    try { if (browser) await browser.close(); }
    finally { if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
