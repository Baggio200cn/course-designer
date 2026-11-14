'use strict';
// Real HTTP + browser, disposable data only, no model calls.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const assert = require('assert/strict');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-basis-ui-'));
const PORT = 9900 + Math.floor(Math.random() * 300);
const ORIGIN = `http://127.0.0.1:${PORT}/yuke`;
let server, browser;
let logs = '';
async function main() {
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({
    'BASIS-A': { name: '版本老师', quotaCNY: 0, disabled: false },
    'BASIS-B': { name: '其他老师', quotaCNY: 0, disabled: false },
  }));
  server = spawn(process.execPath, ['src/server/server.js'], { cwd: ROOT,
    env: { ...process.env, YUKE_WORKER: 'off', YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT), YUKE_PG_URL: 'pglite://memory' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', d => { logs += d; }); server.stderr.on('data', d => { logs += d; });
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { up = (await fetch(ORIGIN + '/healthz', { signal: AbortSignal.timeout(1000) })).ok; } catch (_) {}
    if (up) break;
    await new Promise(r => setTimeout(r, 500));
  }
  assert(up, 'temporary server starts');
  browser = await chromium.launch({ executablePath: require('../src/server/browser-shim').findChromium(), headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(ORIGIN + '/login.html');
  await page.fill('#code', 'BASIS-A'); await page.click('#go');
  await page.waitForSelector('.yk-home-hero');
  assert((await page.locator('.yk-home-hero').innerText()).includes('驭课，帮学校把资料和教师经验变成有依据、能验收、可持续更新的价值资产。'));
  assert.equal(await page.locator('.yk-splash').count(), 0, 'reduced motion skips introduction');
  const raw = (channel, arg) => page.evaluate(async ({ channel, arg }) => {
    const r = await fetch('/yuke/api/ipc/' + encodeURIComponent(channel), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ args: [arg] }) });
    return (await r.json()).__result;
  }, { channel, arg });
  const ipc = async (channel, arg) => { const r = await raw(channel, arg); assert(r.success, r.error); return r.data; };
  const nb = await ipc('notebook:create', { name: '资料版本实际页面测试' });
  const materials = [{ id: 'm1', fileName: '教学依据.txt', kind: 'text', tags: ['content'], text: '原始课程资料：课堂总时长为一百分钟。' }];
  const savedMaterials = await ipc('v2:saveCourseMaterials', { notebookId: nb.id, materials });
  await page.reload();
  await page.waitForSelector('.yk-card:not(.yk-card-new), [data-testid="wb-root"]');
  if (!(await page.locator('[data-testid="wb-root"]').count())) await page.locator('.yk-card:not(.yk-card-new)').first().click();
  await page.click('[data-testid="wb-tab-course"]');
  await page.click('[data-testid="wb-course-material"]');
  const panel = page.getByRole('region', { name: '资料与规则版本' });
  await panel.getByText('尚未建立资料版本', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '记录当前已保存版本' }).click();
  await panel.getByText('与第 1 版一致', { exact: true }).waitFor();
  materials[0].text = '修订课程资料：课堂总时长为一百二十分钟。';
  await ipc('v2:saveCourseMaterials', { notebookId: nb.id, materials, expectedFingerprint: savedMaterials.materialsFingerprint });
  await panel.getByRole('button', { name: '刷新版本状态' }).click();
  await panel.getByText('相对第 1 版有变化', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '查看原文对照' }).click();
  await panel.locator('pre').filter({ hasText: '原始课程资料' }).waitFor();
  assert((await panel.innerText()).includes('修订课程资料'));
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(DATA, 'basis-diff.png') });
  await panel.getByRole('button', { name: '记录当前已保存版本' }).click();
  await panel.getByText('与第 2 版一致', { exact: true }).waitFor();
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const delayWorkflow = async route => { await held; await route.continue(); };
  await page.route('**/api/ipc/workflow%3AgetState', delayWorkflow);
  await page.reload();
  await page.getByTestId('course-context-loading').waitFor();
  assert.equal(await page.getByTestId('wb-tab-course').count(), 0, 'no premature navigation before workflow is restored');
  release();
  await page.getByTestId('wb-root').waitFor();
  await page.unroute('**/api/ipc/workflow%3AgetState', delayWorkflow);
  await page.click('[data-testid="wb-tab-course"]');
  await page.click('[data-testid="wb-course-material"]');
  await panel.getByText('与第 2 版一致', { exact: true }).waitFor();
  const old = await ipc('v2:courseBasisCompare', { notebookId: nb.id, key: 'id:m1', revision: 1 });
  assert(old.before.text.startsWith('原始课程资料'));
  await panel.getByLabel('对照资料版本').selectOption('1');
  await panel.getByRole('button', { name: '查看原文对照' }).click();
  await panel.locator('pre').filter({ hasText: '原始课程资料' }).waitFor();
  await panel.getByText('与第 2 版一致', { exact: true }).waitFor();
  assert(await panel.getByRole('button', { name: '记录当前已保存版本' }).isDisabled(), 'viewing old revision does not create a new change');
  await page.screenshot({ path: path.join(DATA, 'basis-history.png') });
  await panel.getByRole('button', { name: '检查讲稿依据变化' }).click();
  await panel.getByText('本课程尚无可对照的讲稿。', { exact: true }).waitFor();
  await ipc('v2:lessonSave', { notebookId: nb.id, lessonMeta: { lessonNumber: 1, topic: '合成讲稿' }, content: { finalScript: '测试用老师手写讲稿，没有生成依据记录。' } });
  await panel.getByRole('button', { name: '检查讲稿依据变化' }).click();
  await panel.getByText('旧成果没有完整的生成依据记录，关联待补。', { exact: true }).waitFor();
  await panel.getByLabel('讲稿依据变化', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(DATA, 'basis-impact.png') });
  // Rendering-only fixture for a new receipt; backend integrity/change detection
  // is exercised separately by verify-lecture-lineage. No fabricated course data
  // is written to the database or represented as a real model acceptance result.
  const receiptRoute = '**/api/ipc/v2%3AcourseBasisImpact';
  await page.route(receiptRoute, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ __result: {
    success: true, data: { note: '合成页面验证：生成依据记录', items: [{ artifactId: 999, title: '合成讲稿规则记录', state: 'unchanged', reasons: [],
      evidenceCount: 1, pageCount: 1, rulesState: 'changed', rules: { pack: { name: '测试学校规则', version: 1 }, origin: 'course-snapshot',
        normText: '合成规则：例子必须标注来源。', preferenceText: '合成偏好：首次解释术语时给出日常类比。' } }] }
  } }) }));
  await panel.getByRole('button', { name: '检查讲稿依据变化' }).click();
  await panel.getByText('合成讲稿规则记录 · 已记录依据未见变化', { exact: true }).click();
  await panel.getByText('查看生成时所用讲稿规则', { exact: true }).click();
  await panel.getByText('合成规则：例子必须标注来源。', { exact: true }).waitFor();
  await panel.getByText('合成偏好：首次解释术语时给出日常类比。', { exact: true }).waitFor();
  await panel.getByLabel('讲稿依据变化', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(DATA, 'lecture-rules-render-fixture.png') });
  await page.unroute(receiptRoute);
  await page.getByTestId('wb-course-review').click();
  const overview = page.getByRole('dialog', { name: '变更与验收', exact: true });
  await overview.getByText('第 1 节 · 主题待核对', { exact: true }).waitFor();
  assert((await overview.innerText()).includes('缺少完整来源记录'));
  await overview.getByText('这些状态代表什么？', { exact: true }).click();
  await overview.getByText(/已确认只表示老师已确认该成果，独立质量验收另有结论/).waitFor();
  await overview.getByText('这些状态代表什么？', { exact: true }).click();
  await overview.getByLabel('只看待处理', { exact: true }).check();
  const hit = await overview.getByRole('button', { name: '关闭', exact: true }).evaluate(el => {
    const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  assert(hit, 'overview controls are not covered by legacy fullscreen layers');
  await page.screenshot({ path: path.join(DATA, 'course-review-overview.png') });
  const homeworkCard = overview.locator('article').filter({ has: page.getByRole('heading', { name: /^作业/ }) });
  await homeworkCard.locator('summary').click();
  await homeworkCard.getByText(/第 1 节 · 讲稿 → 作业：.*生成依据记录不完整，需核对/).waitFor();
  await homeworkCard.getByRole('button', { name: '查看源头：讲稿', exact: true }).waitFor();
  await homeworkCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(DATA, 'dependency-impact.png') });
  const overviewRoute = '**/api/ipc/v2%3AcourseReviewOverview';
  await page.route(overviewRoute, route => route.fulfill({ json: { __result: { success: true, data: {
    observedAt: new Date().toISOString(), course: [], lessons: [{ lessonNumber: 2, topic: '来源显示验证',
      items: [['quiz', '测验', 11, '漏答还是材料没有'], ['homework', '作业', 12, '总结与作业']].map(
        ([stage, name, candidatePage, sectionTitle]) => ({ stage, name, lessonNumber: 2, state: 'draft',
          artifactId: candidatePage, revision: stage + '-revision', basisState: 'changed', needsAttention: true, issues: [], sourceUnits: [{ label: name + ' 1',
            state: 'changed', origin: 'manual-source-review',
            sources: [{ type: 'ppt_outline', candidatePage }, { type: 'lecture_final', sectionTitle }] }] })).concat([
        { stage: 'ppt', name: '课件', state: 'confirmed', artifactId: 21, revision: 'ppt-revision', issues: [] },
        { stage: 'lecture', name: '讲稿', state: 'confirmed', artifactId: 22, revision: 'lecture-revision', issues: [] },
      ]),
    }],
  } } } }));
  await overview.getByRole('button', { name: '刷新已保存状态' }).click();
  for (const [name, summary, sourcePage, section] of [
    ['测验', '页面与题目依据', '课件 · P11', '讲稿 · 「漏答还是材料没有」'],
    ['作业', '逐项作业依据', '课件 · P12', '讲稿 · 「总结与作业」'],
  ]) {
    const card = overview.locator('article').filter({ has: page.getByRole('heading', { name: new RegExp('^' + name) }) });
    await card.getByText(summary, { exact: false }).click();
    await card.getByText(sourcePage, { exact: true }).waitFor();
    await card.getByText(section, { exact: true }).waitFor();
    await card.getByText('来源由人工核对', { exact: true }).waitFor();
    const stage = name === '测验' ? 'quiz' : 'homework';
    const getRoute = '**/api/ipc/v2%3A' + stage + 'Get';
    const saveRoute = '**/api/ipc/v2%3A' + stage + 'Save';
    await page.route(getRoute, route => route.fulfill({ json: { __result: { success: true,
      data: { [stage]: { metadata: { lessonNumber: 2 }, content: {} } } } } }));
    let payload;
    await page.route(saveRoute, route => {
      payload = route.request().postDataJSON().args[0];
      return route.fulfill({ json: { __result: { success: true } } });
    });
    await card.getByText('复核本项来源', { exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    const saved = page.waitForResponse(response => response.url().endsWith('%3A' + stage + 'Save'));
    await card.getByRole('button', { name: '保存来源复核' }).click();
    await saved;
    assert.equal(payload.expectedRevision, stage + '-revision');
    assert.deepEqual(payload.reviewedSources, [{
      [stage === 'quiz' ? 'questionIndex' : 'taskIndex']: 0,
      pageNumber: Number(sourcePage.match(/\d+/)[0]), sectionTitle: section.split('「')[1].split('」')[0],
      pptId: 21, lectureId: 22, pptRevision: 'ppt-revision', lectureRevision: 'lecture-revision',
    }]);
    await page.unroute(getRoute);
    await page.unroute(saveRoute);
  }
  await page.screenshot({ path: path.join(DATA, 'reviewed-quiz-homework-sources.png') });
  await page.unroute(overviewRoute);
  await overview.getByRole('button', { name: '刷新已保存状态' }).click();
  await overview.getByText('第 1 节 · 主题待核对', { exact: true }).waitFor();
  await overview.getByRole('button', { name: '本课成果清单', exact: true }).click();
  const inventory = overview.getByRole('region', { name: '本课成果清单', exact: true });
  await inventory.getByText('当前成果记录', { exact: true }).waitFor();
  assert((await inventory.innerText()).includes('不是完整历史版本档案'));
  await inventory.getByText('记录凭据', { exact: true }).click();
  assert((await inventory.innerText()).includes('当前状态指纹'));
  await page.screenshot({ path: path.join(DATA, 'course-assets-inventory.png') });
  await page.keyboard.press('Escape');
  await overview.waitFor({ state: 'detached' });
  assert(await page.getByTestId('wb-course-review').evaluate(el => el === document.activeElement), 'focus returns to overview entry');
  // Closing the overview must preserve the mounted source/history panel.
  await panel.getByText('与第 2 版一致', { exact: true }).waitFor();
  await page.getByTestId('wb-course-assets').click();
  const assets = page.getByRole('dialog', { name: '成果与共享', exact: true });
  await assets.getByRole('region', { name: '本课成果清单', exact: true }).waitFor();
  await assets.getByRole('button', { name: '校本共享库', exact: true }).click();
  await assets.getByText('当前账号尚未获授校本共享权限。请由平台管理员配置学校与成员；课程名称、学校名称和充值账户不会自动授予权限。', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(DATA, 'workbench-assets-entry.png') });
  await page.keyboard.press('Escape');
  await assets.waitFor({ state: 'detached' });
  assert(await page.getByTestId('wb-course-assets').evaluate(el => el === document.activeElement));
  await panel.getByText('与第 2 版一致', { exact: true }).waitFor();
  await page.getByTestId('wb-tab-blueprint').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="wb-root"]')?.dataset.product === 'schedule');
  assert.equal(await page.getByTestId('wb-tab-blueprint').getAttribute('aria-selected'), 'true');
  await page.getByTestId('wb-tab-course').click();
  await panel.getByText('与第 2 版一致', { exact: true }).waitFor();
  await page.getByTestId('wb-course-review').click();
  const lectureCard = overview.locator('article').filter({ has: page.getByRole('heading', { name: /^讲稿/ }) });
  await lectureCard.locator('summary').click();
  await lectureCard.getByRole('button', { name: '查看源头：教学进度表', exact: true }).click();
  await overview.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[data-testid="wb-root"]')?.dataset.product === 'schedule');
  await page.click('[data-testid="wb-course-material"]');
  await panel.getByText('与第 2 版一致', { exact: true }).waitFor();
  await page.getByTestId('normpack-apply-generic-flexible').click();
  await page.getByTestId('normpack-review').waitFor();
  assert(!(await ipc('notebook:getById', nb.id)).normPackRef, 'rule preview does not write');
  await page.getByTestId('normpack-review').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(DATA, 'rule-review.png') });
  await page.getByTestId('normpack-confirm').click();
  await page.getByTestId('normpack-tip').filter({ hasText: '记录本次规则变化' }).waitFor();
  assert.equal((await ipc('notebook:getById', nb.id)).normPackRef.id, 'generic-flexible');
  await page.getByTestId('normpack-history').click();
  const receipts = page.getByRole('region', { name: '本课规则采用记录', exact: true });
  await receipts.locator('summary').first().click();
  await receipts.getByText('首次显式选用规则', { exact: true }).waitFor();
  assert.equal((await ipc('v2:normPackHistory', { notebookId: nb.id })).items.length, 1);
  await receipts.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(DATA, 'rule-history.png') });
  await panel.getByRole('button', { name: '刷新版本状态' }).click();
  await panel.getByText('相对第 2 版有变化', { exact: true }).waitFor();
  assert((await ipc('v2:courseBasisStatus', { notebookId: nb.id })).changes.rulesChanged, 'adopted rules feed the course basis ledger');
  const other = await browser.newContext();
  const login = await other.request.post(ORIGIN + '/api/login', { data: { code: 'BASIS-B' } });
  assert(login.ok());
  const denied = await other.request.post(ORIGIN + '/api/ipc/v2%3AcourseBasisStatus', { data: { args: [{ notebookId: nb.id, tenant: 'BASIS-A' }] } });
  const result = (await denied.json()).__result;
  assert.equal(result.success, false); assert.equal(result.code, 'NOT_FOUND');
  const impactDenied = await other.request.post(ORIGIN + '/api/ipc/v2%3AcourseBasisImpact', { data: { args: [{ notebookId: nb.id, tenant: 'BASIS-A' }] } });
  assert.equal((await impactDenied.json()).__result.code, 'NOT_FOUND');
  const overviewDenied = await other.request.post(ORIGIN + '/api/ipc/v2%3AcourseReviewOverview', { data: { args: [{ notebookId: nb.id, tenant: 'BASIS-A' }] } });
  assert.equal((await overviewDenied.json()).__result.code, 'NOT_FOUND');
  const receiptDenied = await other.request.post(ORIGIN + '/api/ipc/v2%3AnormPackHistory', { data: { args: [{ notebookId: nb.id, tenant: 'BASIS-A' }] } });
  assert.equal((await receiptDenied.json()).__result.code, 'NOT_FOUND');
  assert.deepEqual(errors, []);
  console.log('PASS: positioning, reduced motion, delayed workflow loading, real UI record/change/compare/reload, immutable history, reviewed rule adoption + basis change, HTTP account isolation; no model calls.');
  console.log('Screenshot: ' + path.join(DATA, 'basis-diff.png'));
}
main().catch(e => { console.error(e); console.error(logs.slice(-1500)); process.exitCode = 1; }).finally(async () => { if (browser) await browser.close(); if (server) server.kill(); });
