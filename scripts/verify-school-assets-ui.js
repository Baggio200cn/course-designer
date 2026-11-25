'use strict';
// Real HTTP/browser, isolated synthetic courses and accounts; no production or AI calls.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const assert = require('assert/strict');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-school-assets-ui-'));
// Snap Chromium and Node see different /tmp directories on the acceptance server.
const downloadsPath = process.platform === 'linux' ? fs.mkdtempSync(path.join(os.homedir(), 'yuke-school-ui-downloads-')) : undefined;
const PORT = 10200 + Math.floor(Math.random() * 300), BASE = `http://127.0.0.1:${PORT}/yuke`;
let server, browser, logs = '';
const errors = [];
async function ipc(page, channel, arg) {
  return page.evaluate(async ({ channel, arg }) => (await (await fetch('/yuke/api/ipc/' + encodeURIComponent(channel), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ args: [arg] }),
  })).json()).__result, { channel, arg });
}
async function login(code) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE + '/login.html'); await page.fill('#code', code); await page.click('#go');
  try {
    await page.locator('.yk-home-hero, [data-testid="wb-root"]')
      .or(page.getByRole('button', { name: '成果与共享', exact: true })).first().waitFor();
  } catch (error) {
    await page.screenshot({ path: path.join(DATA, code + '-login-failure.png') });
    const visible = (await page.locator('body').innerText()).replaceAll(code, '[测试账号]').trim().slice(0, 240);
    throw new Error('教师首页未加载。' + new URL(page.url()).pathname + '，界面文字：' + visible, { cause: error });
  }
  return page;
}
async function library(page) {
  const direct = page.getByRole('button', { name: '成果与共享', exact: true });
  try {
    await page.locator('.yk-card:not(.yk-card-new), [data-testid="wb-root"]').or(direct).first().waitFor();
  } catch (error) {
    const courses = await ipc(page, 'notebook:getAll', null);
    throw new Error('打开校本库前未找到课程卡片。课程接口返回 ' +
      JSON.stringify({ success: courses?.success, count: courses?.data?.length, error: courses?.error }), { cause: error });
  }
  const cards = page.locator('.yk-card:not(.yk-card-new)');
  if (await cards.first().isVisible()) await cards.first().click();
  await direct.or(page.getByTestId('wb-course-review')).first().click();
  await page.getByTestId('course-review-overview').getByRole('button', { name: '校本共享库', exact: true }).click();
  return page.getByRole('region', { name: '校本共享库', exact: true });
}
async function main() {
  const codes = ['SHARE-ADMIN', 'SHARE-TEACHER', 'SHARE-REVIEWER', 'SHARE-PEER', 'SHARE-RULE-ADMIN'];
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify(Object.fromEntries(codes.map(code => [code, { name: code, quotaCNY: 0, disabled: false }]))));
  // Bootstrap within the same process as the temporary in-memory server.
  // Explicitly synthetic confirmed records are fixtures, not teacher approvals.
  const bootstrap = `(async()=>{const ctx=require('./src/server/context');const Pg=require('./src/main/database/db-pg');
    for(const code of ${JSON.stringify(codes.slice(1))}){const db=Pg.fromTenant(ctx.accountIdOf(code));const n=await db.createNotebook({name:'合成共享测试课程-'+code});
      const a=await db.createArtifact({notebookId:n.id,type:'lecture_final',stage:'lecture',metadata:{lessonNumber:1},confirmed:true,status:'confirmed',content:{finalScript:'隔离测试合成讲稿。'.repeat(30),text:'可共享的合成类比正文。',privateNote:'未选择的私人文字',metadata:{secret:'NEVER_SHARE'}}});
      if(code==='SHARE-TEACHER')await require('./src/main/services/teacher-feedback-store.service').record('sample_edit',{notebookId:n.id,lessonNumber:1,stage:'lecture',artifactId:a.id,text:'修改讲稿引用',meta:{action:'approveSample',hasReason:true,before:{artifactId:Number(a.id),hash:'a'.repeat(40)},after:{artifactId:Number(a.id),hash:'b'.repeat(40)}}},{tenant:db.tenant,jsonl:false});
    }
    require('./src/server/server');
    // Only the isolated test parent can send this child-process IPC. Synthetic
    // outcomes here check the browser publication path, not rule quality.
    process.on('message',async ({candidateId})=>{
      try {
        const release=require('./src/main/services/rule-release.service');
        const input={candidateId,baseId:'generic-flexible',baseVersion:1};
        const frozenCases=[{id:'a',lineage:'x',split:'development',expected:'pass'},{id:'b',lineage:'y',split:'regression',expected:'block'}];
        const {planKey,planHash}=await release.freezePlan(input,frozenCases);
        const h='a'.repeat(64);
        const row=(id,decision)=>({id,decision,status:'completed',inputHash:h,outputHash:h});
        const result=await release.recordEvaluation({...input,planHash,planKey,frozenCases,
          cases:frozenCases.map(item=>({...item,inputHash:h})),runnerHash:h,judgeHash:h,
          baseline:[row('a','pass'),row('b','pass')],trial:[row('a','pass'),row('b','block')]});
        process.send(result);
      } catch(error) { process.send({error:error.message}); }
    });})().catch(e=>{console.error(e);process.exit(1)});`;
  server = spawn(process.execPath, ['-e', bootstrap], { cwd: ROOT, env: { ...process.env, YUKE_DATA_ROOT: DATA,
    YUKE_PORT: String(PORT), YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'off', YUKE_FEEDBACK_AUTOIMPORT: '0', YUKE_ADMIN_CODES: 'SHARE-ADMIN' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  server.stdout.on('data', d => { logs += d; }); server.stderr.on('data', d => { logs += d; });
  let up = false;
  for (let i = 0; i < 60; i++) { try { up = (await fetch(BASE + '/healthz', { signal: AbortSignal.timeout(1000) })).ok; } catch (_) {} if (up) break; await new Promise(r => setTimeout(r, 500)); }
  assert(up, 'temporary server starts');
  browser = await chromium.launch({ executablePath: require('../src/server/browser-shim').findChromium(), headless: true, downloadsPath });
  const admin = await login('SHARE-ADMIN'); await admin.goto(BASE + '/admin');
  await admin.locator('#teaching-auth summary').click();
  await admin.locator('#ta-summary').filter({ hasText: '0 个学校共享库' }).waitFor();
  await admin.getByLabel('学校编号', { exact: true }).fill('school-ui');
  await admin.getByLabel('学校名称', { exact: true }).fill('浏览器验证学校');
  await admin.getByRole('button', { name: '建立学校共享库', exact: true }).click();
  await admin.locator('#ta-summary').filter({ hasText: '1 个学校共享库' }).waitFor();
  async function grant(code, role, active) {
    const option = admin.locator('#ta-tenant option').filter({ hasText: code });
    await admin.locator('#ta-tenant').selectOption(await option.getAttribute('value'));
    await admin.locator('#ta-role').selectOption(role); await admin.locator('#ta-active').setChecked(active);
    const response = admin.waitForResponse(r => r.url().endsWith('/api/admin/teaching-organizations') && r.request().method() === 'POST');
    await admin.getByRole('button', { name: '保存成员授权', exact: true }).click();
    assert.equal((await response).status(), 200);
    await admin.getByRole('button', { name: '保存成员授权', exact: true }).waitFor({ state: 'visible' });
    await admin.waitForFunction(() => !document.querySelector('#ta-member button').disabled);
  }
  await grant('SHARE-TEACHER', 'teacher', true); await grant('SHARE-REVIEWER', 'reviewer', true); await grant('SHARE-PEER', 'teacher', true);
  await grant('SHARE-RULE-ADMIN', 'admin', true);
  await admin.screenshot({ path: path.join(DATA, 'school-members.png'), fullPage: true });
  const teacher = await login('SHARE-TEACHER'), reviewer = await login('SHARE-REVIEWER'), peer = await login('SHARE-PEER');
  assert.equal(await teacher.evaluate(async () => (await fetch('/yuke/api/admin/teaching-organizations')).status), 403, 'teacher cannot provision membership');
  const lib = await library(teacher);
  await lib.getByText('目前没有可见的共享成果。', { exact: true }).waitFor();
  await lib.getByText('从本课提交文字成果', { exact: true }).click();
  await lib.getByLabel('已确认的本课成果', { exact: true }).selectOption({ index: 1 });
  const fields = lib.getByLabel('只提交这段文字', { exact: true });
  await fields.locator('option').filter({ hasText: '可共享的合成类比正文' }).waitFor({ state: 'attached' });
  await fields.selectOption(await fields.locator('option').filter({ hasText: '可共享的合成类比正文' }).getAttribute('value'));
  await lib.getByLabel('成果标题', { exact: true }).fill('合成类比共享');
  await lib.getByLabel('适用范围与局限', { exact: true }).fill('仅用于软件隔离验证，不作为真实课程依据。');
  const teacherDialog = teacher.getByTestId('course-review-overview');
  async function keepDraft(page, action) {
    const prompt = page.waitForEvent('dialog'), click = action();
    const ask = await prompt;
    assert.equal(ask.type(), 'confirm'); assert(ask.message().includes('未保存'));
    await ask.dismiss(); await click;
  }
  await keepDraft(teacher, () => teacherDialog.getByRole('button', { name: '导出与交付记录', exact: true }).click());
  await keepDraft(teacher, () => teacher.keyboard.press('Escape'));
  assert.equal(await lib.getByLabel('成果标题', { exact: true }).inputValue(), '合成类比共享');
  assert(await lib.getByRole('button', { name: '提交校内审核', exact: true }).isDisabled());
  await lib.getByLabel('我已核对标题、用途和正文，完成脱敏，并有权提交给本校审核与共享。', { exact: true }).check();
  await lib.getByRole('button', { name: '提交校内审核', exact: true }).click();
  await lib.getByRole('article', { name: '共享成果：合成类比共享' }).waitFor();
  const peerLib = await library(peer);
  await peerLib.getByText('目前没有可见的共享成果。', { exact: true }).waitFor();
  const reviewLib = await library(reviewer), card = reviewLib.getByRole('article', { name: '共享成果：合成类比共享' });
  await card.getByText('查看共享原文', { exact: true }).click();
  assert((await card.innerText()).includes('可共享的合成类比正文。'));
  assert(!(await card.innerText()).includes('私人文字'));
  await card.getByLabel('审核说明', { exact: true }).fill('已核对合成材料与适用范围。');
  await keepDraft(reviewer, () => reviewer.getByRole('button', { name: '关闭', exact: true }).click());
  await reviewer.screenshot({ path: path.join(DATA, 'review-draft-after-cancel.png') });
  fs.writeFileSync(path.join(DATA, 'review-draft-after-cancel.txt'), await reviewer.locator('body').innerText());
  assert.equal(await card.getByLabel('审核说明', { exact: true }).inputValue(), '已核对合成材料与适用范围。');
  await reviewer.screenshot({ path: path.join(DATA, 'school-review.png') });
  await card.getByRole('button', { name: '准予校内参考', exact: true }).click();
  await card.getByText('已准予校内参考', { exact: true }).waitFor();
  await peerLib.getByRole('button', { name: '刷新共享库', exact: true }).click();
  await peerLib.getByRole('article', { name: '共享成果：合成类比共享' }).waitFor();
  const shared = peerLib.getByRole('article', { name: '共享成果：合成类比共享' });
  await shared.getByText('引用到本课备课空间', { exact: true }).click();
  await shared.getByLabel('本课参考用途', { exact: true }).selectOption('example');
  await shared.getByLabel('本课使用说明', { exact: true }).fill('用于隔离测试的教学类比，不代替原始事实材料。');
  await keepDraft(peer, () => peer.getByRole('button', { name: '本课成果清单', exact: true }).click());
  assert.equal(await shared.getByLabel('本课使用说明', { exact: true }).inputValue(), '用于隔离测试的教学类比，不代替原始事实材料。');
  assert(await shared.getByRole('button', { name: '引用所选版本到本课', exact: true }).isDisabled());
  await shared.getByLabel('我已核对本课适用性，按上述用途引用。', { exact: true }).check();
  const adoptedResponse = peer.waitForResponse(r => r.url().includes('schoolAssetAdopt'));
  await shared.getByRole('button', { name: '引用所选版本到本课', exact: true }).click();
  const adopted = (await (await adoptedResponse).json()).__result;
  assert.equal(adopted.success, true); assert.equal(adopted.data.alreadyAdopted, false);
  await peerLib.getByRole('status').filter({ hasText: '引用副本已保存在本课素材池' }).waitFor();
  await peer.screenshot({ path: path.join(DATA, 'school-adopted.png') });
  // Read back through the same authenticated teacher API, not the service test double.
  const requestPayload = (await adoptedResponse).request().postDataJSON().args[0];
  const context = await ipc(peer, 'v2:getCourseContext', { notebookId: requestPayload.notebookId });
  assert.equal(context.success, true);
  const material = context.data.materials.find(m => m.id === adopted.data.materialId);
  assert(material.text.includes('不是原始事实证明')); assert.deepEqual(material.tags, ['example']);
  assert.equal(material.schoolAssetReceipt.assetId, requestPayload.id);
  const saved = await ipc(peer, 'v2:saveCourseMaterials', { notebookId: requestPayload.notebookId,
    materials: context.data.materials, expectedFingerprint: context.data.materialsFingerprint });
  assert.equal(saved.success, true, 'fresh authenticated material save succeeds');
  const edited = context.data.materials.map(m => ({ ...m, fileName: '老师调整参考名称' }));
  const firstEdit = await ipc(peer, 'v2:saveCourseMaterials', { notebookId: requestPayload.notebookId,
    materials: edited, expectedFingerprint: saved.data.materialsFingerprint });
  assert.equal(firstEdit.success, true);
  const staleEdit = await ipc(peer, 'v2:saveCourseMaterials', { notebookId: requestPayload.notebookId,
    materials: [], expectedFingerprint: context.data.materialsFingerprint });
  assert.equal(staleEdit.success, false); assert.equal(staleEdit.code, 'MATERIALS_CHANGED');
  const readback = await ipc(peer, 'v2:getCourseContext', { notebookId: requestPayload.notebookId });
  assert.equal(readback.data.materials.length, 1, 'stale page cannot remove the adopted reference');
  assert.equal(readback.data.materials[0].fileName, '老师调整参考名称');
  assert.equal((await ipc(peer, 'v2:schoolAssetAdopt', requestPayload)).data.alreadyAdopted, true);
  await lib.getByRole('button', { name: '刷新共享库', exact: true }).click();
  const own = lib.getByRole('article', { name: '共享成果：合成类比共享' });
  await own.getByLabel('撤回说明', { exact: true }).fill('合成验收结束，停止共享。');
  await own.getByRole('button', { name: '撤回共享', exact: true }).click();
  await own.getByText('已撤回 · 我提交的', { exact: true }).waitFor();
  await peerLib.getByRole('button', { name: '刷新共享库', exact: true }).click();
  await peerLib.getByText('目前没有可见的共享成果。', { exact: true }).waitFor();
  await grant('SHARE-PEER', 'teacher', false);
  const denied = await ipc(peer, 'v2:schoolAssetList', { organizationId: 'school-ui' }); assert.equal(denied.code, 'FORBIDDEN');
  await peerLib.getByRole('button', { name: '刷新共享库', exact: true }).click();
  await peerLib.getByRole('alert').waitFor();
  await peer.screenshot({ path: path.join(DATA, 'school-access-revoked.png') });
  await peer.getByTestId('course-review-overview').getByRole('button', { name: '关闭', exact: true }).click();
  // Raw API fixture edits above simulate another tab; establish a fresh page
  // before testing a new concurrent edit against that page's loaded version.
  await peer.reload();
  const materials = peer.getByText('资料清单与原文核对', { exact: true });
  const workbench = peer.getByTestId('wb-root');
  await materials.or(workbench).first().waitFor();
  if (await materials.isVisible()) await materials.click();
  else {
    await peer.getByTestId('wb-tab-course').click();
    await peer.getByTestId('wb-course-material').click();
  }
  await peer.getByRole('button', { name: /^2 (助手理解|核对用途)$/ }).click();
  const manual = peer.getByText('按需查看原文，或手动调整资料用途', { exact: true });
  if (await manual.isVisible()) await manual.click();
  const row = peer.locator('li').filter({ has: peer.locator('select') }).filter({ hasText: '老师调整参考名称' }).first();
  try { await row.locator('select').waitFor({ timeout: 10000 }); }
  catch (error) {
    await peer.screenshot({ path: path.join(DATA, 'material-navigation-failure.png'), fullPage: true });
    fs.writeFileSync(path.join(DATA, 'material-navigation-failure.txt'), await peer.locator('body').innerText());
    console.error('Navigation evidence: ' + DATA);
    throw error;
  }
  // A second page adds an item after the first page has loaded its version.
  const beforeRace = (await ipc(peer, 'v2:getCourseContext', { notebookId: requestPayload.notebookId })).data;
  const concurrent = { id: 'concurrent-link', fileName: '其他页面新增资料', text: '合成追加正文', tags: ['content'], kind: '其他' };
  assert.equal((await ipc(peer, 'v2:saveCourseMaterials', { notebookId: requestPayload.notebookId,
    materials: [...beforeRace.materials, concurrent], expectedFingerprint: beforeRace.materialsFingerprint })).success, true);
  await row.locator('select').selectOption('教材原文');
  const recovery = peer.getByRole('group', { name: '恢复未保存的素材' });
  await recovery.waitFor();
  await recovery.getByRole('button', { name: '合并最新素材并重试保存' }).click();
  await recovery.waitFor({ state: 'detached' });
  const merged = (await ipc(peer, 'v2:getCourseContext', { notebookId: requestPayload.notebookId })).data;
  assert.equal(merged.materials.length, 2);
  assert.equal(merged.materials.find(m => m.id === material.id).kind, '教材原文');
  assert.equal(merged.materials.find(m => m.id === concurrent.id).text, concurrent.text);
  // Same item edited in another page must not be silently merged.
  assert.equal((await ipc(peer, 'v2:saveCourseMaterials', { notebookId: requestPayload.notebookId,
    materials: merged.materials.map(m => m.id === material.id ? { ...m, text: '其他页面修改正文' } : m),
    expectedFingerprint: merged.materialsFingerprint })).success, true);
  await row.locator('select').selectOption('教材目录');
  await recovery.waitFor();
  await recovery.getByRole('button', { name: '合并最新素材并重试保存' }).click();
  await peer.getByText(/以下素材在两处都有修改，未覆盖任何一方/).waitFor();
  const downloadWait = peer.waitForEvent('download');
  await recovery.getByRole('button', { name: '下载本页素材副本' }).click();
  const download = await downloadWait;
  await download.saveAs(path.join(DATA, 'synthetic-material-draft.md'));
  const backup = fs.readFileSync(path.join(DATA, 'synthetic-material-draft.md'), 'utf8');
  assert(backup.includes('教材目录') && backup.includes('可共享的合成类比正文'));
  await peer.screenshot({ path: path.join(DATA, 'material-conflict-recovery.png') });
  peer.once('dialog', dialog => dialog.accept());
  await recovery.getByRole('button', { name: '重新载入服务器素材' }).click();
  await recovery.waitFor({ state: 'detached' });
  assert.equal(await row.locator('select').inputValue(), '教材原文');
  const final = (await ipc(peer, 'v2:getCourseContext', { notebookId: requestPayload.notebookId })).data;
  assert.equal(final.materials.find(m => m.id === material.id).text, '其他页面修改正文');
  const author = await login('SHARE-TEACHER');
  const authorLibrary = await library(author);
  await authorLibrary.getByRole('button', { name: '查看校本规则候选' }).click();
  const form = authorLibrary.getByRole('region', { name: '校本规则候选' });
  await form.getByLabel('选择样章修改记录').selectOption({ label: '第 1 节 · 修改讲稿引用' });
  await form.getByLabel('建议复用的规则').fill('讲稿需列出引用依据');
  await form.getByRole('button', { name: '提交规则候选' }).click();
  await form.getByText('讲稿需列出引用依据 · 待验证').waitFor();
  assert.equal(await form.getByRole('button', { name: '审阅并发布' }).count(), 0);
  const ruleAdmin = await login('SHARE-RULE-ADMIN');
  const adminLibrary = await library(ruleAdmin);
  await adminLibrary.getByRole('button', { name: '查看校本规则候选' }).click();
  await adminLibrary.getByText('讲稿需列出引用依据 · 待验证').waitFor();
  assert.equal(await adminLibrary.getByRole('button', { name: '审阅并发布' }).count(), 0);
  await ruleAdmin.screenshot({ path: path.join(DATA, 'school-rule-unvalidated.png'), fullPage: true });
  const { id: candidateId } = (await ipc(ruleAdmin, 'v2:schoolRuleReviewList', { organizationId: 'school-ui' })).data[0];
  const receipt = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('隔离评测凭据生成超时')), 10000);
    server.once('message', data => { clearTimeout(timer); resolve(data); });
    server.send({ candidateId });
  });
  assert.equal(receipt.passed, true, receipt.error);
  await adminLibrary.getByRole('button', { name: '返回共享资料' }).click();
  await adminLibrary.getByRole('button', { name: '查看校本规则候选' }).click();
  await adminLibrary.getByText('讲稿需列出引用依据 · 验证通过').waitFor();
  await adminLibrary.getByText('查看验证结果（2 项）').click();
  await adminLibrary.getByText('b · 已纠正').waitFor();
  await adminLibrary.getByRole('button', { name: '审阅并发布' }).click();
  await adminLibrary.getByRole('button', { name: '确认发布' }).click();
  await adminLibrary.getByText('讲稿需列出引用依据 · 已发布').waitFor();
  await ruleAdmin.screenshot({ path: path.join(DATA, 'school-rule-published-fixture.png'), fullPage: true });
  ruleAdmin.once('dialog', dialog => dialog.accept());
  await adminLibrary.getByRole('button', { name: '撤回发布' }).click();
  await adminLibrary.getByText('讲稿需列出引用依据 · 已撤回').waitFor();
  await ruleAdmin.screenshot({ path: path.join(DATA, 'school-rule-withdrawn-fixture.png'), fullPage: true });
  assert.deepEqual(errors, [], 'no browser errors');
  console.log('PASS school sharing real HTTP/browser: authorization, review/adoption, withdrawal/revocation, concurrent save recovery, conflict protection and readable draft download; no AI calls. Evidence: ' + DATA);
}
main().catch(e => { console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close(); if (server) server.kill(); fs.writeFileSync(path.join(DATA, 'server.log'), logs);
  if (downloadsPath) fs.rmSync(downloadsPath, { recursive: true, force: true });
});
