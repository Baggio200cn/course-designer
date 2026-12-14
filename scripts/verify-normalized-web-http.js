'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const { findChromium } = require('../src/server/browser-shim');
const root = path.resolve(__dirname, '..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-normalized-web-'));
  const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject).listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
  const base = `http://127.0.0.1:${port}/yuke`;
  fs.writeFileSync(path.join(data, 'invites.json'), JSON.stringify(Object.fromEntries(['YK-WEB-A', 'YK-WEB-B'].map(code => [code, { name: '普通合成教师', quotaCNY: 100, disabled: false, createdAt: new Date().toISOString() }]))));
  const child = spawn(process.execPath, ['scripts/fixtures/normalized-web-http-server.cjs'], { cwd: root, env: { ...process.env, YUKE_DATA_ROOT: data, YUKE_PORT: String(port),
    YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'inprocess', YUKE_WORKER_POLL_MS: '50', YUKE_ADMIN_CODES: 'YK-NOBODY' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => child.once('exit', resolve)); let logs = '', browser;
  child.stdout.on('data', value => { logs += value; }); child.stderr.on('data', value => { logs += value; });
  async function request(route, body, cookie = '') {
    const response = await fetch(base + route, { method: body == null ? 'GET' : 'POST', headers: { Cookie: cookie, ...(body == null ? {} : { 'Content-Type': 'application/json' }) }, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: response.status, json: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const ipc = async (channel, payload, cookie) => (await request('/api/ipc/' + encodeURIComponent(channel), { args: [payload] }, cookie)).json;
  async function waitResult(response, cookie) {
    if (!response.__job) return response.__result;
    for (let attempt = 0; attempt < 150; attempt++) {
      const job = (await request('/api/jobs/' + response.__job.id, null, cookie)).json.job;
      if (['done', 'failed', 'cancelled'].includes(job?.status)) return job.result || { success: false, error: job.error };
      await pause(100);
    }
    throw Error('Web extraction fixture job timed out');
  }
  try {
    let ready = false;
    for (let attempt = 0; attempt < 160; attempt++) { try { ready = (await request('/healthz')).status === 200; } catch {} if (ready) break; if (child.exitCode != null) throw Error('Fixture server exited'); await pause(150); }
    assert(ready);
    const a = (await request('/api/login', { code: 'YK-WEB-A' })).cookie, b = (await request('/api/login', { code: 'YK-WEB-B' })).cookie;
    const original = { id: 'original', fileName: '已有教材.md', text: '已有课程原文保持不变。', tags: ['content'] };
    const created = await ipc('notebook:create', { name: '网页标准化教师验收', courseMaterials: [original] }, a);
    const notebookId = created.__result.data.id;
    browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/login.html'); await page.locator('#code').fill('YK-WEB-A'); await page.locator('#go').click();
    const course = page.getByRole('button', { name: /网页标准化教师验收/ }), back = page.getByRole('button', { name: /我的课程/ });
    await course.or(back).first().waitFor(); if (await back.isVisible()) await back.click(); await course.click();
    await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByLabel('给助手的消息').fill('请核查资料来源');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByRole('button', { name: '🔗 上传链接', exact: true }).click();
    await page.getByLabel('网页链接', { exact: true }).fill('https://example.com/translation');
    await page.getByText('补充原文、课程主题和适用课次（可选）', { exact: true }).click();
    await page.getByLabel('官方原文链接', { exact: true }).fill('https://github.blog/original-report');
    await page.getByLabel('适用课次（如 1,2,7；留空作为整课背景）', { exact: true }).fill('1,2,7,8,9');
    await page.getByLabel('课程主题标签（逗号分隔）', { exact: true }).fill('CWC,智能体协作,行业趋势');
    await page.getByRole('button', { name: '读取并整理这篇文章', exact: true }).click();
    await page.getByRole('heading', { name: '合成行业文章长文', exact: true }).waitFor();
    const draft = (await ipc('v2:getNormalizedWebMaterial', { notebookId }, a)).__result.data.draft;
    assert(draft.text.length > 12000 && draft.text.includes('END-NORMALIZED'));
    assert.equal(draft.extraction.truncated, false); assert.equal(draft.statisticsVerification.verified, false);
    assert.equal((await ipc('v2:getCourseContext', { notebookId }, a)).__result.data.materials.length, 1, 'preview does not adopt');
    await page.getByRole('button', { name: '核对完成，作为背景例子采用', exact: true }).click();
    await page.getByRole('button', { name: '这份网页资料已采用', exact: true }).waitFor();
    const after = (await ipc('v2:getCourseContext', { notebookId }, a)).__result.data;
    assert.equal(after.materials.length, 2); assert.equal(after.materials[0].text, original.text);
    const material = after.materials.find(item => item.webProvenance);
    assert.deepEqual(material.courseTags, ['CWC', '智能体协作', '行业趋势']); assert.deepEqual(material.lessonScope, [1, 2, 7, 8, 9]);
    assert.equal(material.webProvenance.course.id, notebookId); assert.equal(material.webProvenance.sourceNature, 'reprint');
    const duplicate = await waitResult(await ipc('v2:normalizeWebMaterial', { notebookId, url: 'https://example.com/translation', sourceNature: 'reprint', tags: ['example'] }, a), a);
    const reused = (await ipc('v2:adoptNormalizedWebMaterial', { notebookId, draftId: duplicate.data.draftId, draftVersion: duplicate.data.draftVersion }, a)).__result;
    assert(reused.data.reused); assert.equal((await ipc('v2:getCourseContext', { notebookId }, a)).__result.data.materials.length, 2);
    assert.equal((await ipc('v2:getNormalizedWebMaterial', { notebookId }, b)).__result.code, 'NOT_FOUND');
    const forbidden = await waitResult(await ipc('v2:normalizeWebMaterial', { notebookId, url: 'http://169.254.169.254/' }, a), a);
    assert.equal(forbidden.code, 'BAD_URL');
    await page.reload(); await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByLabel('给助手的消息').fill('请核查资料来源');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText('助手能做什么', {exact:true}).click();
    await page.getByRole('button', { name: '管理文件', exact: true }).click();
    await page.getByText('文件详情与来源', { exact: true }).click();
    await page.getByText(/网页来源：转载／译文.*网页标准化教师验收.*智能体协作/).waitFor();
    await page.getByText('助手能做什么', {exact:true}).click();
    await page.getByRole('button', { name: '核查资料来源', exact: true }).click();
    await page.getByRole('button', { name: '🔗 上传链接', exact: true }).click();
    await page.getByLabel('网页链接', { exact: true }).fill('https://example.com/unreachable');
    await page.getByRole('button', { name: '读取并整理这篇文章', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: /读取超时/ }).waitFor();
    await page.getByLabel('链接无法读取？改为粘贴正文快照', { exact: true }).check();
    await page.getByLabel('快照文章标题（可选）', { exact: true }).fill('普通教师粘贴的公开转载快照');
    await page.getByLabel('粘贴文章正文', { exact: true }).fill('这是老师提供的文章正文。来源网页并未由系统读取，统计口径尚未核验。');
    await page.getByRole('button', { name: '整理粘贴的正文快照', exact: true }).click();
    await page.getByRole('heading', { name: '普通教师粘贴的公开转载快照', exact: true }).waitFor();
    await page.getByText(/老师提供的正文快照.*系统未读取来源网页，完整性未知/).waitFor();
    assert(await page.getByRole('button', { name: '核对完成，作为背景例子采用', exact: true }).isDisabled());
    const snapshot = (await ipc('v2:getNormalizedWebMaterial', { notebookId }, a)).__result.data.draft;
    assert.equal(snapshot.extraction.state, 'unknown'); assert.equal(snapshot.accessedAt, null);
    await page.getByLabel('我接受这份未核验正文快照，仅作为背景参考', { exact: true }).check();
    await page.getByRole('button', { name: '核对完成，作为背景例子采用', exact: true }).click();
    await page.getByRole('button', { name: '这份网页资料已采用', exact: true }).waitFor();
    const snapshotAfter = (await ipc('v2:getCourseContext', { notebookId }, a)).__result.data.materials;
    assert.equal(snapshotAfter.length, 3); assert.equal(snapshotAfter.find(item => item.webProvenance?.sourceAcquisition === 'teacher-provided-snapshot').webProvenance.extraction.networkRead, false);
    await page.reload(); await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByLabel('给助手的消息').fill('请核查资料来源');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByRole('button', { name: '🔗 上传链接', exact: true }).click();
    await page.getByRole('heading', { name: '普通教师粘贴的公开转载快照', exact: true }).waitFor();
    await page.getByText(/老师提供的正文快照.*系统未读取来源网页，完整性未知/).waitFor();
    assert.deepEqual(errors, []);
    const calls = fs.readFileSync(path.join(data, 'web-extraction-calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(calls.length, 3, 'snapshot preview never performs an additional network request'); assert(calls.every(call => call.fullText === true));
    console.log('PASS normalized webpage real teacher browser+HTTP+PG+Worker: long source full text, source/original URL, course scope/topic labels, explicit preview/adopt, reload, URL+hash reuse, originals preserved, private URL/tenant rejection; synthetic network only, no model calls.');
  } catch (error) { console.error(logs.slice(-2500)); throw error; }
  finally { if (browser) await browser.close(); child.kill(); await exited; assert.equal(path.dirname(path.resolve(data)), path.resolve(os.tmpdir())); assert(path.basename(data).startsWith('yuke-normalized-web-')); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
