'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core'), { findChromium } = require('../src/server/browser-shim');
const root = path.resolve(__dirname, '..'), pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-intake-first-'));
  const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject).listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
  const base = `http://127.0.0.1:${port}/yuke`;
  fs.writeFileSync(path.join(data, 'invites.json'), JSON.stringify({ 'YK-INTAKE-A': { name: '首轮普通教师', quotaCNY: 100, disabled: false, createdAt: new Date().toISOString() } }));
  const child = spawn(process.execPath, [...process.execArgv, 'scripts/fixtures/material-intake-audit-http-server.cjs'], { cwd: root, env: { ...process.env, YUKE_DATA_ROOT: data, YUKE_PORT: String(port),
    YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'inprocess', YUKE_WORKER_POLL_MS: '50', YUKE_ADMIN_CODES: 'YK-NOBODY' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => child.once('exit', resolve)); let logs = '', browser;
  child.stdout.on('data', value => { logs += value; }); child.stderr.on('data', value => { logs += value; });
  const calls = () => fs.existsSync(path.join(data, 'intake-mock-calls.jsonl')) ? fs.readFileSync(path.join(data, 'intake-mock-calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length : 0;
  async function request(route, body, cookie = '') {
    const response = await fetch(base + route, { method: body == null ? 'GET' : 'POST', headers: { Cookie: cookie, ...(body == null ? {} : { 'Content-Type': 'application/json' }) }, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: response.status, json: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const ipc = async (channel, payload, cookie) => (await request('/api/ipc/' + encodeURIComponent(channel), { args: [payload] }, cookie)).json.__result;
  try {
    let ready;
    for (let attempt = 0; attempt < 160; attempt++) { try { ready = (await request('/healthz')).status === 200; } catch {} if (ready) break; if (child.exitCode != null) throw Error('Fixture exited'); await pause(150); }
    assert(ready);
    const cookie = (await request('/api/login', { code: 'YK-INTAKE-A' })).cookie;
    const created = await ipc('notebook:create', { name: '首轮上传教师验收', courseMaterials: [] }, cookie);
    const notebookId = created.data.id;
    browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route(url => decodeURIComponent(url.pathname).endsWith('/v2:understandTeacherRequest'), route =>
      route.fulfill({ json: { __result: { success: true, data: { kind: 'edit', reply: '我理解您希望根据本轮要求整理本课材料。' } } } }));
    await page.goto(base + '/login.html'); await page.locator('#code').fill('YK-INTAKE-A'); await page.locator('#go').click();
    const course = page.getByRole('button', { name: /首轮上传教师验收/ }), back = page.getByRole('button', { name: /我的课程/ });
    await course.or(back).first().waitFor(); if (await back.isVisible()) await back.click(); await course.click();
    await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByLabel('给助手的消息').fill('请核查资料来源');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.locator('.yk-conversation-legacy-tools input[type=file]:not([webkitdirectory])').first().setInputFiles([
      { name: '烹饪笔记.md', mimeType: 'text/markdown', buffer: Buffer.from('客户问题需要记录证据位置，核对AI项目资料，并由客户确认验收标准后再交付。') },
      { name: '必备课程资料.md', mimeType: 'text/markdown', buffer: Buffer.from('这里只介绍如何煎鱼、如何控制油温和烘焙饼干，不涉及AI客户项目。') },
    ]);
    const question = '这门课面向哪类学生，希望他们学完后能完成什么任务？';
    await page.getByText(question, { exact: true }).waitFor(); assert.equal(calls(), 0);
    await page.getByLabel('回答备课助手的课程目标问题', { exact: true }).fill('客户经理学会核对AI项目资料，找到客户验收标准。');
    await page.getByRole('button', { name: '告诉助手，开始审阅', exact: true }).click();
      await page.getByRole('button', {name:'理解正确，更新草稿'}).click();
    await page.getByText(/AI 审核需要管理员开通/).waitFor();
    await page.getByText('联系管理员', { exact: true }).click();
    assert.equal(await page.getByRole('link', { name: /拨打/ }).getAttribute('href'), 'tel:19129910199');
    await page.getByLabel('补充故障经过').fill('合成测试：备课审核尚未开通。');
    const mail = decodeURIComponent(await page.getByRole('link', { name: '打开邮件草稿' }).getAttribute('href'));
    assert.match(mail, /^mailto:zhaoliang690816@gmail\.com\?/);
    assert.match(mail, /故障环节：备课助手模型待开通/);
    assert.match(mail, /合成测试：备课审核尚未开通。/);
    assert.equal(calls(), 0);
    const beforeJobs = await request('/api/jobs?limit=100', null, cookie);
    assert(!(beforeJobs.json.jobs || []).some(item => item.channel === 'v2:runMaterialIntakeAudit'), 'no missing-model audit job is created');
    const policy = await ipc('settings:momaPolicy', { scope: 'account' }, cookie);
    const configured = await ipc('settings:applyMomaPolicy', { scope: 'account', authorized: true, action: 'apply', stamp: policy.data.stamp, models: { text: 'kimi-k3' }, secrets: { moma: 'synthetic-intake-key' } }, cookie);
    assert(configured.success, JSON.stringify(configured));
    assert((await ipc('settings:saveApiKey', { provider: 'ai_provider', apiKey: 'moma' }, cookie)).success);
    await page.getByRole('button', { name: '检查能否继续审核', exact: true }).click();
    await page.getByText(/已审核2份资料的可读文字/).waitFor({ timeout: 40000 });
    const first = (await ipc('v2:getMaterialIntakeAudit', { notebookId }, cookie)).data;
    assert.equal(first.report.state, 'complete'); const count = calls(); assert(count>=3&&count<=4,'identical group/global synthesis may reuse a checkpoint');
    await page.reload(); await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByLabel('给助手的消息').fill('请核查资料来源');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText(/已审核2份资料的可读文字/).waitFor(); await pause(2200); assert.equal(calls(), count);
    await page.getByText('展开缺料、疑似无关、重复和来源建议', { exact: true }).click();
    const decision = page.waitForResponse(response => decodeURIComponent(response.url()).includes('v2:decideMaterialIntakeAudit'));
    await page.getByRole('button', { name: '暂时排除，保留原件', exact: true }).click();
    const decided = (await (await decision).json()).__result;
    assert(decided?.success, decided?.code ? decided.code + ': ' + decided.error : decided?.error || '资料裁定接口未完成');
    await page.getByText('你已暂时排除的资料（原件仍保留）', { exact: true }).waitFor();
    let current = (await ipc('v2:getCourseContext', { notebookId }, cookie)).data.materials;
    assert.equal(current.length, 2); assert(current.find(item => item.fileName === '必备课程资料.md').materialIntakeReview.excluded);
    await page.getByText('你已暂时排除的资料（原件仍保留）', { exact: true }).click();
    await page.getByRole('button', { name: '恢复使用这份资料', exact: true }).click();
    await page.waitForTimeout(2200); assert.equal(calls(), count);
    current = (await ipc('v2:getCourseContext', { notebookId }, cookie)).data.materials;
    assert.equal(current.find(item => item.fileName === '必备课程资料.md').materialIntakeReview.excluded, false);
    const longText=Array.from({length:250},(_,n)=>'第'+n+'段补充客户问题记录方法：'+ '每个事实都需要回查原始证据的位置，当前没有新增正式验收数据。'.repeat(22)).join('\n\n');
    await page.locator('.yk-conversation-legacy-tools input[type=file]:not([webkitdirectory])').first().setInputFiles([{ name: '补充材料.md', mimeType: 'text/markdown', buffer: Buffer.from(longText) }]);
    await page.getByText(/正在对照课程目标分课次阅读资料|本轮已保存审核进度/).waitFor({timeout:40000});
    await page.reload(); await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await page.getByLabel('给助手的消息').fill('请核查资料来源');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText(/已审核3份资料的可读文字/).waitFor({ timeout: 90000 });
    const next = (await ipc('v2:getMaterialIntakeAudit', { notebookId }, cookie)).data;
    assert.notEqual(next.auditKey, first.auditKey); assert(calls()>count+12,'teacher UI must automatically finish more than one worker budget after reload');
    assert.equal(next.report.coverage.coveredCharacters,next.report.coverage.totalCharacters);
    assert(next.report.links.length === 0 && next.search.publicSearchExecuted === false);
    await page.getByRole('button',{name:'返回备课稿'}).click();
    await page.getByLabel('给助手的消息').fill('请为测试班客户经理准备一节核对原文并填写验收记录的课，仅用已上传的合成教学材料，45分钟。');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByRole('button',{name:'理解正确，更新草稿'}).click();
    const approve = page.getByRole('button',{name:/^(?:同意用途并)?确认备课稿$/});
    await approve.waitFor({state:'visible', timeout:45000}).catch(async err=>{
      console.error('未到达确认环节', errors, (await page.locator('body').innerText()).slice(-1700));
      throw err;
    });
    const [handoff] = await Promise.all([
      page.waitForResponse(response=>decodeURIComponent(response.url()).includes('v2:confirmTeacherConversation')),
      approve.click(),
    ]);
    const approved=(await handoff.json()).__result;
    assert(approved?.success,approved?.error);
    assert(approved.data.prepReady);
    await page.getByRole('button',{name:'交给课程蓝图'}).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS real ordinary teacher first upload+HTTP+PG+Worker: one goal question, no model/no AI task, automatic stable-source audit once, persistent refresh, content-based exclusion+restore without deletion/extra billing, new-source audit, honest no-search status. Mock model only.');
  } catch (error) { console.error(logs.slice(-3500)); throw error; }
  finally { if (browser) await browser.close(); child.kill(); await exited; assert.equal(path.dirname(path.resolve(data)), path.resolve(os.tmpdir())); assert(path.basename(data).startsWith('yuke-intake-first-')); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
