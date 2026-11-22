'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const { findChromium } = require('../src/server/browser-shim');
const JSZip = require('jszip');
const sharp = require('sharp');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fixtureDocx(folder) {
  const zip = new JSZip();
  const p = text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  const row = cells => '<w:tr>' + cells.map(cell => '<w:tc>' + p(cell) + '</w:tc>').join('') + '</w:tr>';
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + p('课程目录') + p('备课组审议稿') + '<w:tbl>'
    + row(['编号','课程名称','小学','初中','高中']) + row(['C02','信息辨识','✓','✓','']) + row(['C03','安全习惯','✓','✓','✓'])
    + '</w:tbl></w:body></w:document>');
  const file = path.join(folder, '课程目录.docx');
  await fs.writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
  return file;
}

async function main() {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'yuke-preparation-reading-'));
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject).listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
  });
  const live = Boolean(process.env.YUKE_PREP_READ_KEY);
  const docx = process.env.YUKE_PREP_READ_DOCX || await fixtureDocx(data);
  const expected = process.env.YUKE_PREP_READ_DOCX ? ['C03','F02','F03','F04'] : ['C03'];
  const folder = path.join(data, '混合材料'), nested = path.join(folder, '图片');
  await fs.mkdir(nested, { recursive: true });
  await fs.writeFile(path.join(folder, '课堂说明.md'), '讨论时先记录出处，比较发布范围，再用课堂表格提交核对结论。');
  const longText = Array.from({ length: 85 }, (_, index) => index < 80 ? '课堂核对说明第 ' + index + ' 条。' : '第二批说明第 ' + index + ' 条。').join('\n');
  if (!live) await fs.writeFile(path.join(folder, '可重试.md'), longText);
  await sharp(Buffer.from('<svg width="650" height="190"><rect width="650" height="190" fill="white"/><text x="45" y="80" font-size="42">LIBRARY NOTICE</text><text x="45" y="140" font-size="30">Opening: Wednesday 9:00</text></svg>'))
    .png().toFile(path.join(nested, '开放公告.png'));
  await fs.writeFile(path.join(data, 'invites.json'), JSON.stringify({ 'YK-PREP-READ': { name: '备课验收教师', quotaCNY: 100 } }));
  const sub = spawn(process.execPath, ['scripts/fixtures/preparation-reading-server.cjs'], { env: { ...process.env, YUKE_DATA_ROOT: data,
    YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'inprocess', YUKE_WORKER_POLL_MS: '50', YUKE_ADMIN_CODES: 'YK-NOBODY',
    YUKE_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser, logs = '';
  const browserReceipts = [], pageErrors = [];
  sub.stdout.on('data', chunk => { logs = (logs + chunk).slice(-8000); });
  sub.stderr.on('data', chunk => { logs = (logs + chunk).slice(-8000); });
  const base = 'http://127.0.0.1:' + port + '/yuke';
  try {
    for (let i = 0; i < 140; i++) {
      if (sub.exitCode != null) throw Error('验收服务提前退出。');
      if (await fetch(base + '/healthz').then(response => response.ok).catch(() => false)) break;
      if (i === 139) throw Error('验收服务启动超时。');
      await wait(250);
    }
    browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('response', async response => {
      if (!/startPreparationSources|\/api\/upload/.test(response.url())) return;
      const value = await response.json().catch(() => ({}));
      browserReceipts.push(value.__result || { status: response.status(), saved: Boolean(value.path), error: value.error });
    });
    await page.goto(base + '/login.html');
    await page.locator('#code').fill('YK-PREP-READ');
    await page.locator('#go').click();
    await page.waitForURL(url => !url.pathname.endsWith('login.html'));
    const ipc = async (channel, payload) => {
      const result = await page.request.post(base + '/api/ipc/' + encodeURIComponent(channel), { data: { args: [payload] } });
      return (await result.json()).__result;
    };
    const created = await ipc('notebook:create', { name: '完整阅读验收', courseMaterials: [] });
    assert(created?.success, created?.error);
    const notebookId = created.data.id;
    await page.reload();
    const course = page.getByRole('button', { name: /完整阅读验收/ });
    const back = page.getByRole('button', { name: /我的课程/ });
    await course.or(back).first().waitFor();
    if (await back.isVisible()) await back.click();
    await course.click();
    await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByText('先把资料和这次想教的内容发给我。', { exact: false }).waitFor();
    await page.getByLabel('添加文件或图片').setInputFiles({ name: path.basename(docx),
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await fs.readFile(docx) });
    await page.getByLabel('资料读取进度').getByText(path.basename(docx), { exact: false }).waitFor({ timeout: 15000 });
    const directoryFiles = [];
    for (const filename of ['课堂说明.md', ...(!live ? ['可重试.md'] : []), '图片/开放公告.png']) {
      directoryFiles.push({ name: path.basename(filename), relative: '混合材料/' + filename,
        bytes: [...await fs.readFile(path.join(folder, filename))] });
    }
    await page.getByLabel('添加文件夹').evaluate((input, selected) => {
      const transfer = new DataTransfer();
      for (const entry of selected) {
        const file = new File([Uint8Array.from(entry.bytes)], entry.name);
        Object.defineProperty(file, 'webkitRelativePath', { value: entry.relative });
        transfer.items.add(file);
      }
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, directoryFiles);
    const sourceUrl = process.env.YUKE_PREP_READ_URL || 'https://example.org/';
    await page.getByRole('button', { name: '添加网址', exact: true }).click();
    await page.getByLabel('网页地址').fill(sourceUrl);
    await page.getByRole('button', { name: '读取网址', exact: true }).click();
    const read = () => ipc('v2:getPreparationSources', { notebookId }).then(result => result.data || []);
    const deadline = Date.now() + (live ? 550000 : 45000);
    const count = live ? 4 : 5;
    let rows;
    for (;;) {
      rows = await read();
      if (rows.length === count && rows.every(row => ['ready','failed'].includes(row.state))) break;
      if (Date.now() > deadline) throw Error('资料等待读取超时，已登记 ' + rows.length + ' 项。');
      await wait(600);
    }
    if (!live) {
      const failed = rows.filter(row => row.state === 'failed');
      assert.equal(failed.length, 1, JSON.stringify(rows.map(row => [row.name, row.error])));
      assert.equal(failed[0].name, '可重试.md');
      assert(failed[0].completed > 0);
      const entry = page.locator('details').filter({ has: page.locator('summary', { hasText: /可重试\.md.*需要重试/ }) }).last();
      await entry.locator('summary').click();
      await entry.getByRole('button', { name: '只重试这项' }).click();
      for (let i = 0; i < 80; i++) { rows = await read(); if (rows.every(row => row.state === 'ready')) break; await wait(350); }
    }
    assert(rows.every(row => row.state === 'ready' && row.total > 0 && row.completed === row.total), JSON.stringify(rows.map(row => [row.name, row.state, row.completed, row.total, row.error])));
    assert(rows.some(row => row.relPath?.includes('图片/开放公告.png') && row.citations.length));
    assert(rows.some(row => row.sourceUrl === sourceUrl && row.accessedAt));
    await page.reload();
    if (await back.isVisible()) { await back.click(); await course.click(); }
    await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByLabel('资料读取进度').getByText(/开放公告\.png · 可读内容已处理/).waitFor();
    await page.getByLabel('给助手的消息').fill('请查看目录，找出同时覆盖小初高的课程。');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.getByRole('heading', { name: '同时覆盖小学、初中、高中的课程' }).waitFor({ timeout: 45000 });
    const result = page.getByLabel('本轮交付');
    const codes = (await result.locator('summary').allTextContents()).map(text => text.match(/^([A-Z]\d{2}) ·/)?.[1]).filter(Boolean);
    assert.deepEqual(codes, expected);
    assert.deepEqual(pageErrors, []);
    console.log(JSON.stringify({ model: live ? 'real' : 'synthetic', sources: rows.map(row => ({ name: row.name, read: row.completed, total: row.total })),
      candidates: codes, data }));
  } catch (error) { console.error(logs, JSON.stringify({ browserReceipts, pageErrors })); throw error; }
  finally { if (browser) await browser.close(); sub.kill(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
