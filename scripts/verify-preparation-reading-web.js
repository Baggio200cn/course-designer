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
const catalogName = '新版国防教育课程清单-小初高优化版.docx';

async function fixtureDocx(folder) {
  const zip = new JSZip();
  const p = text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  const row = cells => '<w:tr>' + cells.map(cell => '<w:tc>' + p(cell) + '</w:tc>').join('') + '</w:tr>';
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + p('课程目录') + p('备课组审议稿') + '<w:tbl>'
    + row(['编号','课程名称','小学','初中','高中']) + row(['C02','信息辨识','✓','✓','']) + row(['C03','安全习惯','✓','✓','✓'])
    + row(['F03','灾害避险与应急报告','✓','✓','✓'])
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
  const expected = process.env.YUKE_PREP_READ_DOCX ? ['C03','F02','F03','F04'] : ['C03','F03'];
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
    let release, injectFailure=false;
    const hold=new Promise(resolve=>{release=resolve;});
    await page.route(url => decodeURIComponent(url.pathname).endsWith('/v2:understandTeacherRequest'), async route =>{
      await hold;
      if(injectFailure) return route.fulfill({json:{__result:{success:false,error:'模拟理解失败'}}});
      return route.fulfill({ json: { __result: { success: true, data: { kind: 'edit', reply: '我理解您希望根据本轮要求整理本课材料。' } } } });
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
    await page.getByRole('button', { name: '课程参考与视觉世界' }).click();
    const editor = page.getByRole('dialog', { name: '课程参考与视觉世界' });
    await editor.getByTestId('ppt-refs-only').waitFor();
    if (process.env.YUKE_VERIFY_REFERENCE_UPLOAD_ONLY === '1' && !live) {
      await verifyReferenceFileUploads(page, editor, nested);
      assert.deepEqual(pageErrors, []);
      return;
    }
    await editor.getByTestId('visual-world-text').fill('校园公告栏｜实物');
    await editor.getByTestId('visual-world-save').click();
    await editor.getByTestId('visual-world-tip').filter({ hasText: '已保存' }).waitFor();
    await editor.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('button', { name: '课程参考与视觉世界' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="visual-world-text"]')?.value.includes('校园公告栏'));
    await editor.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByLabel('添加文件或图片').setInputFiles({ name: catalogName,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await fs.readFile(docx) });
    await page.getByLabel('资料读取进度').getByText(catalogName, { exact: false }).waitFor({ timeout: 15000 });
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
    const composer=page.getByLabel('给助手的消息');
    assert.equal(await composer.inputValue(),'');
    await composer.fill('下一轮尚未发送');
    injectFailure=true; release();
    await page.getByText('模拟理解失败').first().waitFor();
    assert.equal(await composer.inputValue(),'下一轮尚未发送');
    await composer.fill('失败时恢复');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('textarea[aria-label="给助手的消息"]').value==='失败时恢复');
    injectFailure=false;
    await composer.fill('请查看目录，找出同时覆盖小初高的课程。');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByRole('button', {name:'理解正确，更新草稿'}).click();
    await page.getByRole('heading', { name: '同时覆盖小学、初中、高中的课程' }).waitFor({ timeout: 45000 });
    const result = page.getByLabel('本轮交付');
    const codes = (await result.locator('summary').allTextContents()).map(text => text.match(/^([A-Z]\d{2}) ·/)?.[1]).filter(Boolean);
    assert.deepEqual(codes, expected);
    const message = page.getByLabel('给助手的消息');
    const send = async text => {
      await message.fill(text);
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await page.getByRole('button', {name:'理解正确，更新草稿'}).click();
      await page.waitForFunction(() => document.querySelector('textarea[aria-label="给助手的消息"]')?.value === '', null, { timeout: 140000 });
    };
    await send('选择F03作为测试课程，授课对象是小学，初中，高中，现在只有目录，希望你帮助提供更多的素材，你可以提供链接给我，我先审核一下；学习目标，你可以从目录材料中寻找，单节课为1学时，学时长度为45分钟；我要求你生成1个进度表，3个教学设计，3节课件；');
    await result.getByRole('heading', { name: '各学段学习目标草案' }).waitFor();
    await send('我已经选择了，其他的事项需要你去帮助我去做');
    const deliveryBody = result.locator('.yk-conversation-scroll').first();
    await deliveryBody.evaluate(node => {
      node.style.maxHeight = '160px';
      node.scrollTop = node.scrollHeight;
      if (node.scrollTop <= 0) throw Error('未能模拟老师正在阅读右栏底部');
    });
    await send('确认将《新版国防教育课程清单-小初高优化版.docx》用于课程内容，并补充 F03 具体需要的素材内容，请你调动搜索能力去查相关素材链接，让我先审核；课程名称为灾害避险与应急报告，学习目标请你根据目录的整体内容自己来设置，然后让我来确认；');
    await result.getByRole('region', { name: '本轮文字补料' }).waitFor();
    assert.equal(await deliveryBody.evaluate(node => node.scrollTop), 0, '新交付应自动显示右栏开头');
    await page.reload();
    if (await back.isVisible()) { await back.click(); await course.click(); }
    await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
    await result.getByRole('heading', { name: '已选课程' }).waitFor();
    assert.match(await result.innerText(), /F03.*灾害避险与应急报告/);
    assert.match(await result.innerText(), /1 份进度表、3 份教学设计、3 节课件/);
    assert.match(await result.innerText(), /小学、初中、高中.*45 分钟/);
    const supplement = result.getByRole('region', { name: '本轮文字补料' });
    await supplement.getByRole('checkbox').first().waitFor();
    assert.match(await supplement.locator('blockquote').first().innerText(), /\S{8}/u);
    const href = await supplement.getByRole('link', { name: '打开原文' }).first().getAttribute('href');
    assert.match(href, /^https:/);
    await supplement.getByRole('checkbox').first().check();
    if(!live)await result.getByText(/本课教学要求 · 随备课稿确认/).waitFor();
    await page.getByRole('button', { name: '确认备课稿' }).click();
    if(!live)await result.getByText(/本课教学要求 · 已确认/).waitFor();
    await page.getByRole('button', { name: '交给课程蓝图' }).click();
    await page.getByRole('heading', { name: '课程蓝图助手' }).waitFor();
    const clipboardImage = await fs.readFile(path.join(nested, '开放公告.png'));
    await message.evaluate((input, bytes) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(bytes)], 'screenshot.png', { type: 'image/png' }));
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, [...clipboardImage]);
    await page.getByRole('img', { name: '待发送的截图' }).waitFor();
    if (!live) {
      await page.route(url => /\/api\/ipc\/v2(?::|%3A)readImageOcr/i.test(url.pathname), route =>
        route.fulfill({ json: { __result: { success: false, error: '模拟截图暂未识别' } } }), { times: 1 });
      await message.fill('请根据截图修改教学进度表');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '模拟截图暂未识别' }).waitFor();
      assert.equal(await message.inputValue(), '请根据截图修改教学进度表');
      await page.getByRole('img', { name: '待发送的截图' }).waitFor();
    }
    await send('请根据确认的备课稿生成教学进度表，按小学、初中、高中依次各一节。');
    await result.getByText('3 节 · 135 分钟', { exact: true }).waitFor({ timeout: 10000 });
    const blueprint = await ipc('v2:getTeacherConversation', { notebookId, phase: 'blueprint' });
    assert(blueprint.data.turns.at(-1).screenshotText, 'persist the screenshot observation with the teacher turn');
    await result.getByText('查看截图识别结果（待核对）', { exact: true }).click();
    assert.match(await result.locator('.conversation-observation pre').innerText(), /图书馆|LIBRARY/i);
    await page.reload();
    if (await back.isVisible()) { await back.click(); await course.click(); }
    await page.getByRole('button', { name: '课程蓝图', exact: true }).or(page.getByRole('tab', { name: '课程蓝图', exact: true })).first().click();
    await result.getByText('查看截图识别结果（待核对）', { exact: true }).waitFor();
    if (process.env.YUKE_PREP_REUSE_OUTPUT) {
      await fs.mkdir(process.env.YUKE_PREP_REUSE_OUTPUT, { recursive: true });
      await page.locator('.yk-conversation-grid').screenshot({ path: path.join(process.env.YUKE_PREP_REUSE_OUTPUT, 'blueprint-screenshot-conversation.png') });
    }
    const output = blueprint.data.turns.at(-1).result.schedule;
    assert.deepEqual(output.schedule.map(row => row.durationMinutes), [45,45,45]);
    assert.deepEqual(output.teachingPlan.gradePlans.map(item => item.level), ['小学','初中','高中']);
    const draft = (await ipc('v2:courseReviewOverview', { notebookId })).data.reusePreview;
    assert.equal(draft.state, 'draft');
    assert.deepEqual(draft.lessons.map(item => [item.grade, item.minutes]), [['小学',45],['初中',45],['高中',45]]);
    await page.getByRole('button', { name: '确认蓝图', exact: true }).click();
    await page.getByTestId('flow-design').waitFor({timeout:20000});
    const flowAfterApproval=(await ipc('v2:courseFlowGet',{notebookId})).data.flow;
    assert(flowAfterApproval.plan.blueprintApproval.version);
    assert.equal(flowAfterApproval.activity,null);
    await page.getByRole('button',{name:'查看已确认蓝图',exact:true}).click();
    const flowAfterPreview=(await ipc('v2:courseFlowGet',{notebookId})).data.flow;
    assert.equal(flowAfterPreview.plan.blueprintApproval.version,flowAfterApproval.plan.blueprintApproval.version);
    assert.equal(flowAfterPreview.rev,flowAfterApproval.rev,'read-only preview must not reopen or invalidate the course blueprint');
    await page.getByText(/^已确认 · 版本 /).waitFor({ timeout: 15000 });
    await page.getByText('查看课表原表与导出', { exact: true }).click();
    assert.equal(await page.getByRole('heading', { name: '课程蓝图助手', exact: true }).count(), 1);
    assert.equal(await page.getByPlaceholder(/告诉助手怎么改|保留时长/).count(), 0);
    await page.getByRole('button', { name: /导出 Word/ }).first().waitFor();
    const overview = await ipc('v2:courseReviewOverview', { notebookId });
    const reuse = overview.data.reusePreview;
    assert.equal(reuse.state, 'confirmed');
    assert.equal(reuse.record.kind, '教学进度表');
    assert(reuse.lessons.every(lesson => lesson.checks.length > 0 && lesson.points.length > 0));

    await page.getByRole('button', { name: '成果与共享', exact: true }).or(page.getByTestId('wb-course-review')).first().click();
    await page.getByRole('button', { name: '教研组复用草案', exact: true }).click();
    const team = page.getByRole('region', { name: '教研组复用草案' });
    await team.getByRole('heading', { name: '试用前要避开的坑' }).waitFor();
    assert.equal(await team.locator('article').count(), 3);
    await page.getByRole('button', { name: '学校知识图谱预览', exact: true }).click();
    const map = page.getByRole('region', { name: '学校知识图谱预览' });
    await map.locator('summary').first().click();
    assert.equal(await map.getByRole('listitem').count(), 3);
    if (process.env.YUKE_PREP_REUSE_OUTPUT) {
      const outputDir = process.env.YUKE_PREP_REUSE_OUTPUT;
      await fs.mkdir(outputDir, { recursive: true });
      await fs.writeFile(path.join(outputDir, 'f03-reuse.json'), JSON.stringify({ model: live ? 'real' : 'synthetic', source: href, ...reuse }, null, 2));
      await map.screenshot({ path: path.join(outputDir, 'f03-school-map.png') });
      await page.getByRole('button', { name: '教研组复用草案', exact: true }).click();
      await team.screenshot({ path: path.join(outputDir, 'f03-team-reuse.png') });
    }
    if (!live) {
      await page.getByTestId('course-review-overview').getByRole('button', { name: '关闭', exact: true }).click();
      await page.getByRole('button', { name: '备课空间', exact: true }).or(page.getByRole('tab', { name: '备课空间', exact: true })).first().click();
      await page.getByRole('button', { name: '课程参考与视觉世界' }).click();
      await verifyReferenceFileUploads(page, editor, nested);
    }
    assert.deepEqual(pageErrors, []);
    console.log(JSON.stringify({ model: live ? 'real' : 'synthetic', sources: rows.map(row => ({ name: row.name, read: row.completed, total: row.total })),
      candidates: codes, f03: { lessonMinutes: output.schedule.map(row => row.durationMinutes), source: href }, data }));
  } catch (error) { console.error(logs, JSON.stringify({ browserReceipts, pageErrors })); throw error; }
  finally { if (browser) await browser.close(); sub.kill(); }
}
async function verifyReferenceFileUploads(page, editor, imageFolder) {
  const handleDialog = dialog => dialog.type() === 'confirm' ? dialog.accept() : dialog.dismiss();
  page.on('dialog', handleDialog);
  const ppt = new (require('pptxgenjs'))();
  ppt.addSlide().addText('REF-PPT-208', { x: 1, y: 1, w: 4, h: 1 });
  const samples = [
    { tab: 'style', input: 'ppt-ref-file-input', name: '排版示例.pptx', marker: 'REF-PPT-208',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: await ppt.write({ outputType: 'nodebuffer' }) },
    { tab: 'content', input: 'ppt-ref-file-input', name: '教学原文.txt', marker: 'REF-TXT-319',
      mimeType: 'text/plain', buffer: Buffer.from('原文标识 REF-TXT-319，用于核对公告线索。') },
    { tab: 'imageStyle', input: 'ppt-imageref-input', name: '示例图.png', marker: 'REF-IMG-472',
      mimeType: 'image/png', buffer: await fs.readFile(path.join(imageFolder, '开放公告.png')) },
  ];
  for (const sample of samples) {
    await editor.getByTestId('ppt-reftab-' + sample.tab).click();
    const label = editor.locator('label').filter({ has: page.getByTestId(sample.input) });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), label.click()]);
    await chooser.setFiles({ name: sample.name, mimeType: sample.mimeType, buffer: sample.buffer });
    if (sample.tab === 'style') {
      await editor.getByRole('button', { name: '全屏', exact: true }).click();
      assert(await editor.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left === 0 && box.top === 0 && Math.abs(box.width - innerWidth) <= 1 && Math.abs(box.height - innerHeight) <= 1;
      }), '参考工作区铺满窗口');
    }
    const card = editor.getByTestId('ppt-ref-card').filter({ hasText: sample.name });
    await card.getByText(sample.marker, { exact: false }).first().waitFor({ timeout: 45000 });
    assert(await label.isVisible(), sample.tab + ' 解读待确认时仍可以继续上传');
  }
  for (const sample of samples) {
    await editor.getByTestId('ppt-reftab-' + sample.tab).click();
    const card = editor.getByTestId('ppt-ref-card').filter({ hasText: sample.name });
    const load = card.getByRole('button', { name: /载入编辑框|修改解读/ });
    if (await load.isVisible()) {
      await load.click();
    }
    const draft = sample.tab === 'content' ? card.getByRole('textbox',{name:'在卡片中修改解读'}) : editor.getByPlaceholder('解读内容——可修改、在末尾追加你的要求');
    assert((await draft.inputValue()).includes(sample.marker));
    await draft.fill((await draft.inputValue()) + '；教师复核后采用');
    if (sample.tab === 'style') {
      await page.keyboard.press('Escape');
      await editor.getByRole('button', { name: '全屏', exact: true }).waitFor();
      assert((await draft.inputValue()).includes('教师复核后采用'));
      await editor.getByRole('button', { name: '全屏', exact: true }).click();
      await editor.getByRole('button', { name: '退出全屏', exact: true }).click();
      assert((await draft.inputValue()).includes('教师复核后采用'));
    }
    if (sample.tab === 'content') {
      await card.getByText('查看原文与出处').click();
      assert((await card.innerText()).includes('原文标识 REF-TXT-319'));
      await card.getByRole('button',{name:'确认加入内容素材'}).click();
    } else await editor.getByRole('button', { name: /确认为正式参考/ }).click();
    await card.getByText('已确认的解读（生成时注入）：', { exact: true }).waitFor();
  }
  await editor.getByTestId('visual-world-mode').selectOption('analogy');
  await editor.getByTestId('visual-world-text').fill('校园公告栏｜实物');
  await editor.getByRole('button', { name: '保存并返回课程' }).click();
  await page.getByRole('button', { name: '课程参考与视觉世界' }).click();
  await editor.getByTestId('visual-world-mode').locator('option:checked').filter({hasText:'类比讲解'}).waitFor({state:'attached'});
  assert.equal(await editor.getByTestId('visual-world-text').inputValue(), '校园公告栏｜实物');
  assert.equal(await editor.getByTestId('visual-world-apply').count(),0);
  for (const sample of samples) {
    await editor.getByTestId('ppt-reftab-' + sample.tab).click();
    const card = editor.getByTestId('ppt-ref-card').filter({ hasText: sample.name });
    await card.getByText('已确认的解读（生成时注入）：', { exact: true }).waitFor();
    assert((await card.innerText()).includes(sample.marker));
    assert((await card.innerText()).includes('教师复核后采用'));
  }
  console.log('PASS real file chooser + PPTX/TXT/PNG parsing, editable review, subsequent upload and confirmed readback (synthetic model)');
  page.off('dialog', handleDialog);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
