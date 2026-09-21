#!/usr/bin/env node
'use strict';
/**
 * ep10.js — 第 10 集 · 常见问题六则（只录需要新画面的两则；其余复用已录片段或用标题卡，见镜头记录表末尾说明）
 *   Q3 clip-03 配图不像我这门课：课程 → 课件参考 → 本课视觉世界（改锚点、保存）→ 课次 → 课件 →「🔁 全部节重新配图」→ 预检 →「AI 重排意象」→ 取消（不真的重出 65 张）
 *   Q4 clip-04 「重做本节」和「重新配图」的区别：展开「⚠ 重做本节 ▾」看选项（不点），再指「🔁 全部节重新配图」
 * 用法：node scripts/tutorial/ep10.js <Q3,Q4>
 */
const C = require('./common');
const { R, id, btn, enterLesson, toHome, hoverHost, bringIntoView } = C;
const { sleep, click, moveTo, scrollBy } = R;
const EP = '10-常见问题六则';
const snap = C.snapper('ep10');
const stages = new Set((process.argv[2] || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: C.MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  // 弹窗策略按阶段切：Q3 需要点「确定」才能进预检；Q4 碰的是「重做本节」（清空类），一律点「取消」——绝不能让脚本替老师确认清空
  let acceptDialogs = true;
  page.on('dialog', async (d) => { console.log(`  [弹窗→${acceptDialogs ? '确定' : '取消'}] ` + d.message().replace(/\s+/g, ' ').slice(0, 160)); await (acceptDialogs ? d.accept() : d.dismiss()).catch(() => {}); });

  if (stages.has('Q3')) {
    await toHome(page);
    await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
    await C.closeDrawer(page); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-03-配图不像我这门课');
    clip.shot(3, '问题出在锚点库：「课程」页签 →「课件参考」→ 往下到「本课视觉世界」'); await click(page, id(page, 'wb-tab-course'), { before: 1000, after: 1500 });
    await click(page, id(page, 'wb-course-pptRefs'), { before: 900, after: 3500 });
    const panel = id(page, 'visual-world-panel'); const text = id(page, 'visual-world-text');
    await bringIntoView(page, panel.locator('h4').first()); await moveTo(page, panel.locator('h4').first(), { settle: 2500 });
    await bringIntoView(page, text);
    clip.shot(3, '把不相关的删掉、漏的补上：这里补一行（如「监视器｜工具」），点「💾 保存锚点库」'); await text.click(); await page.keyboard.press('Control+End'); await sleep(500);
    const cur = await text.inputValue();
    const add = ['剪辑时间线｜实物', '监视器｜工具', '调色台｜工具', '配音间｜场景'].find((l) => !cur.includes(l.split('｜')[0])) || '样片审看屏｜工具';   // 重录时前一次补的那行已经在库里了，换一行
    console.log('  补的锚点：' + add);
    await page.keyboard.press('Enter'); await text.pressSequentially(add, { delay: 110 }); await sleep(1200);
    await click(page, id(page, 'visual-world-save'), { before: 1000, after: 3500 });
    await snap(page, 'Q3a');
    clip.shot(3, '然后回「课次 → 课件」，点「🔁 全部节重新配图」'); await click(page, id(page, 'wb-tab-lesson'), { before: 1000, after: 1500 });
    await click(page, id(page, 'wb-lesson-1'), { before: 600, after: 1500 }); await click(page, id(page, 'wb-product-ppt'), { before: 800, after: 4000 });
    const regen = id(page, 'ppt-regen-all-images'); await bringIntoView(page, regen);
    await click(page, regen, { before: 1500, after: 1500 });
    await page.locator('text=/配图提示词预检/').first().waitFor({ timeout: 180000 }); await sleep(3000);
    const rerank = btn(page, /AI 重排意象/);
    clip.shot(3, '预检窗口里点右上角「AI 重排意象（仅提示词）」：按新的锚点库把每页"画什么"重写一遍——这一步不出图、不花出图额度'); await click(page, rerank, { before: 1500, after: 3000 });
    const t0 = Date.now();
    while (Date.now() - t0 < 6 * 60000) { const t = (await rerank.innerText().catch(() => '')).trim(); const dis = await rerank.isDisabled().catch(() => false); if (!dis && !/重排中|…/.test(t)) break; await sleep(2000); }
    clip.shot(3, `重排完成（等了 ${Math.round((Date.now() - t0) / 1000)} 秒，后期可快进）：逐页扫一眼新的描述`); await sleep(1500);
    const first = page.locator('textarea').filter({ hasText: /无任何文字|画面/ }).first();
    try { const box = await first.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height + 60, { steps: 8 }); await scrollBy(page, 700, { steps: 16, pause: 130 }); await sleep(2500); } catch (_) { /* 无描述框 */ }
    await snap(page, 'Q3b');
    const go = btn(page, /保存并开始生成/);
    clip.shot(3, `满意了就点「${(await go.innerText()).trim()}」——已有的图会被替换（演示里不点，点「取消」）`); await moveTo(page, go, { settle: 3500 });
    await click(page, btn(page, /^取消$/), { before: 1200, after: 2000 });
    await clip.stop();
  }

  if (stages.has('Q4')) {
    acceptDialogs = false;
    await enterLesson(page, 1, 'ppt'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-04-重做本节与重新配图的区别');
    const redo = page.locator('summary', { hasText: '重做本节' }).first(); await bringIntoView(page, redo);   // 是 <details><summary>，不是 button 角色；`!busy` 时才渲染
    clip.shot(4, '差别很大。橙色的「⚠ 重做本节 ▾」：会把这一节的页面和文字清掉重来，只在整节推倒重做时用'); await click(page, redo, { before: 1500, after: 2500 });
    const items = await page.locator('[role="menuitem"], [role="menu"] button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50)));
    console.log('  「重做本节」菜单：' + items.join(' | '));
    await sleep(3500); await snap(page, 'Q4a');
    await click(page, redo, { before: 600, after: 1200 });   // 再点一次收起（<details>）。别用「点空白处」：抽屉关着时那个坐标落在页面卡片上，会进精修页（09-22 首录）
    const regen = id(page, 'ppt-regen-all-images'); await bringIntoView(page, regen);
    clip.shot(4, '只是想换图，用绿色这一排：本节批量配图 / 全部节补缺配图 / 全部节重新配图——文字一个字都不动'); await moveTo(page, btn(page, /本节批量配图/), { settle: 2000 }); await moveTo(page, regen, { settle: 3500 });
    await snap(page, 'Q4b');
    await clip.stop();
  }

  await Promise.race([context.close().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  process.exit(0);
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
