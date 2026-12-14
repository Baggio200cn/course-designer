'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const { findChromium } = require('../src/server/browser-shim');
const root = path.resolve(__dirname, '..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-improvement-web-'));
  const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject).listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); }); });
  const base = `http://127.0.0.1:${port}/yuke`;
  fs.writeFileSync(path.join(data, 'invites.json'), JSON.stringify(Object.fromEntries(['YK-IMPROVE-A', 'YK-IMPROVE-B'].map(code => [code, { name: '合成教师', quotaCNY: 100, disabled: false, createdAt: new Date().toISOString() }]))));
  const child = spawn(process.execPath, ['scripts/fixtures/material-improvement-http-server.cjs'], { cwd: root, env: { ...process.env, YUKE_DATA_ROOT: data,
    YUKE_PORT: String(port), YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'inprocess', YUKE_WORKER_POLL_MS: '50', YUKE_ADMIN_CODES: 'YK-NOBODY' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => child.once('exit', resolve));
  let logs = '', browser;
  child.stdout.on('data', value => { logs += value; }); child.stderr.on('data', value => { logs += value; });
  async function request(route, body, cookie = '') {
    const response = await fetch(base + route, { method: body == null ? 'GET' : 'POST', headers: { ...(body == null ? {} : { 'Content-Type': 'application/json' }), Cookie: cookie },
      body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: response.status, json: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const ipc = async (channel, payload, cookie) => (await request('/api/ipc/' + encodeURIComponent(channel), { args: [payload] }, cookie)).json;
  try {
    let ready;
    for (let attempt = 0; attempt < 160; attempt++) { try { ready = (await request('/healthz')).status === 200; } catch {} if (ready) break; if (child.exitCode != null) throw Error('Server exited'); await pause(150); }
    assert(ready);
    const a = (await request('/api/login', { code: 'YK-IMPROVE-A' })).cookie;
    const b = (await request('/api/login', { code: 'YK-IMPROVE-B' })).cookie;
    const text = '能力地图对应任务、能力和证据。先找任务，再核对材料中的依据。'.repeat(12);
    const pool = [
      { id: 'lecture-a', fileName: '第1节讲稿.docx', text, tags: ['example'], lessonScope: [1] },
      { id: 'lecture-b', fileName: '第2节讲稿.docx', text, tags: ['example'], lessonScope: [2] },
      { id: 'ppt-a', fileName: '第1节课件.pptx', text: '课程能力地图示例。', tags: ['style'], lessonScope: [1] },
      { id: 'source-a', fileName: '第1节Workshop原始.md', text: '能力地图用于对应任务、能力和证据。', tags: ['content'], lessonScope: [1] },
    ];
    const created = await ipc('notebook:create', { name: '教学改进浏览器验收', courseMaterials: pool }, a);
    const notebookId = created.__result.data.id;
    browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage(); const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/login.html'); await page.locator('#code').fill('YK-IMPROVE-A'); await page.locator('#go').click();
    const course = page.getByRole('button', { name: /教学改进浏览器验收/ });
    const back = page.getByRole('button', { name: /我的课程/ });
    await course.or(back).first().waitFor({ state: 'visible', timeout: 20000 });
    if (await back.isVisible()) await back.click();
    await course.click();
    console.log('teacher opened course');
    async function openPanel() {
      await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
      await page.getByText('助手能做什么', { exact: true }).click();
      await page.getByRole('button',{name:'把讲稿讲明白',exact:true}).click();
      assert.equal(await page.getByText('整理资料与用途',{exact:true}).count(),0);
      await page.getByRole('heading', { name: '🧺 和备课助手一起把课讲明白', exact: true }).waitFor();
    }
    await openPanel();
    console.log('teacher opened improvement panel');
    await page.getByLabel('这份讲稿面向谁').fill('学校领导，了解方法不学编程');
    await page.getByLabel('这次想改善什么').fill('先做一节白话样稿，事实和数字不编造。');
    await page.getByRole('button', { name: '请助手安排改稿', exact: true }).click();
    await page.getByRole('button', { name: '先做第1节样稿 / 重试本节', exact: true }).click();
    await page.getByRole('heading', { name: '第1节 · 改进后的讲稿', exact: true }).waitFor();
    assert(await page.getByRole('button', { name: '核对完成，采用这份改进稿', exact: true }).isDisabled());
    await page.getByLabel('补充意见，或回答上面的问题').fill('删除没有依据的效果数字，不再保留，也不用重复询问。');
    await page.getByRole('button', { name: '按我的补充更新本节', exact: true }).click();
    await page.getByRole('button', { name: '核对完成，采用这份改进稿', exact: true }).waitFor({ state: 'visible' });
    await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(item => item.textContent === '核对完成，采用这份改进稿')?.disabled);
    await page.getByRole('button', { name: '核对完成，采用这份改进稿', exact: true }).click();
    await page.getByRole('button', { name: '这份改进稿已采用', exact: true }).waitFor();
    await page.reload(); await openPanel();
    await page.getByRole('button', { name: '这份改进稿已采用', exact: true }).waitFor();
    await page.getByRole('button', { name: '按本轮安排改其余1节', exact: true }).click();
    await page.getByText('1 节尚未完成，成功的改进稿已保存；打开未完成的课次即可单独重试。', { exact: true }).waitFor();
    await page.getByRole('button', { name: '第2节 · 未完成', exact: true }).click();
    await page.getByRole('button', { name: '先做第2节样稿 / 重试本节', exact: true }).click();
    await page.getByRole('heading', { name: '第2节 · 改进后的讲稿', exact: true }).waitFor();
    const read = (await ipc('v2:getMaterialImprovement', { notebookId }, a)).__result;
    assert.equal(read.data.candidates.length, 2); assert(read.data.candidates[0].adopted);
    assert.equal((await ipc('v2:getMaterialImprovement', { notebookId }, b)).__result.code, 'NOT_FOUND');
    const before = (await ipc('v2:getCourseContext', { notebookId }, a)).__result.data;
    assert.deepEqual(before.materials.map(item => item.text), pool.map(item => item.text));
    const changed = await ipc('v2:saveCourseMaterials', { notebookId, materials: [...before.materials, { id: 'change', fileName: '新依据.md', text: '变更依据', tags: ['content'] }], expectedFingerprint: before.materialsFingerprint }, a);
    assert(changed.__result.success, JSON.stringify(changed));
    const stale = await ipc('v2:runMaterialImprovementLesson', { notebookId, planId: read.data.plan.planId, lessonNumber: 2, retry: true }, a);
    assert.equal(stale.__result.code, 'IMPROVEMENT_SOURCE_CHANGED', 'stale source rejected before job enqueue');
    assert.equal((await ipc('v2:adoptMaterialImprovement', { notebookId, planId: read.data.plan.planId, candidateId: read.data.candidates[1].candidateId }, a)).__result.code, 'IMPROVEMENT_SOURCE_CHANGED');
    assert.deepEqual(errors, []);
    const calls = fs.readFileSync(path.join(data, 'synthetic-model-calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(calls.length, 4); assert(calls.every(call => call.audience === '学校领导，了解方法不学编程'));
    console.log('PASS real teacher browser+HTTP+PG+Worker: goal/audience, sample, feedback decision, sticky adoption, refresh recovery, isolated lesson failure/retry, sources unchanged, tenant isolation, preflight stale rejection; model responses locally mocked, 4 calls, no paid API.');
  } catch (error) { console.error(logs.slice(-2500)); throw error; }
  finally {
    if (browser) await browser.close(); child.kill(); await exited;
    assert.equal(path.dirname(path.resolve(data)), path.resolve(os.tmpdir())); assert(path.basename(data).startsWith('yuke-improvement-web-'));
    fs.rmSync(data, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
