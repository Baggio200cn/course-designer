// Run inside the existing isolated seeded browser server; never touches production.
module.exports = async function ({ page, ipc, cookie, notebookId, ok, shot }) {
  await page.click('[data-testid="wb-lesson-1"]');
  await page.click('[data-testid="wb-product-ppt"]');
  const open = page.getByRole('button', { name: '审阅与单项修订', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '问题审阅与单项修订' });
  await dialog.locator('.revision-location').first().waitFor();
  const box = await dialog.boundingBox();
  ok(Boolean(box && box.width > 600 && box.height > 400), '审阅弹窗可见且尺寸正常');
  const scope = { notebookId, stage: 'ppt', lessonNumber: 1 };
  const original = await ipc('v2:revisionRead', scope, cookie);
  await dialog.locator('.revision-location').first().click();
  const editor = dialog.locator('.revision-editor');
  const before = await editor.inputValue();
  const aiRoute = '**/api/ipc/v2%3ArevisionSuggest*';
  await page.route(aiRoute, route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ __result: { success: true, data: { text: before + ' AI candidate', version: original.version } } }) }));
  await dialog.getByLabel('修改要求（一次只处理一项）').fill('只改本处表达');
  await dialog.getByRole('button', { name: 'AI 单项修订（生成候选稿）', exact: true }).click();
  await dialog.locator('[data-testid="revision-diff"]').waitFor();
  ok(await editor.inputValue() === before + ' AI candidate' && (await ipc('v2:revisionRead', scope, cookie)).version === original.version, 'AI响应经候选稿与差异区显示，不自动保存（界面桩；真实模型另验）');
  await page.unroute(aiRoute);
  await editor.click(); await page.keyboard.press('Control+A'); await page.keyboard.type(before);
  await editor.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' / teacher revision');
  ok((await ipc('v2:revisionRead', scope, cookie)).version === original.version, '编辑候选文字没有写入正文');
  await dialog.getByRole('button', { name: '查看前后差异', exact: true }).click();
  const accept = dialog.getByRole('button', { name: '确认差异并采用本处修改', exact: true });
  await accept.scrollIntoViewIfNeeded();
  ok(await accept.evaluate(el => { const b = el.getBoundingClientRect(); const h = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return h === el || el.contains(h); }), '差异确认按钮真实命中、未被全屏层遮挡');
  await shot('seeded-revision-diff.png');
  await accept.click();
  await dialog.getByRole('status').waitFor();
  const after = await ipc('v2:revisionRead', scope, cookie);
  ok(after.history.at(-1).before === before && after.history.at(-1).after === before + ' / teacher revision', '真实HTTP保存：历史保留原文且仅修改选定字段');
  // Saving reloads the course workspace; reopen the review against its new version.
  await page.waitForTimeout(800);
  if (!await dialog.isVisible()) await open.click();
  await dialog.locator('.revision-location').first().waitFor();
  // Test stale editor in a second writer, then verify an explicit error (no silent overwrite).
  await dialog.locator('.revision-location').first().click();
  await editor.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' stale');
  await ipc('v2:revisionApply', { ...scope, version: after.version, artifactId: after.artifactId, path: after.fields[0].path, text: before + ' other writer' }, cookie);
  await dialog.getByRole('button', { name: '查看前后差异', exact: true }).click();
  await accept.click();
  await dialog.getByRole('alert').waitFor();
  ok(/正文已变化/.test(await dialog.getByRole('alert').textContent()), '第二窗口改稿后，旧候选稿被拒绝并提示刷新');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
};
