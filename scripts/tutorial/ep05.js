#!/usr/bin/env node
'use strict';
/**
 * ep05.js — 第 05 集 · 课件参考与本课视觉世界
 *   A clip-01 课程 → 课件参考：三类参考 → 切「其他学校参考」→ 上传旧课件 → 解读 → 确认为正式参考
 *   B clip-02 内容素材：选用备课空间里标了「举例子/讲内容」的剧本节选 → 解读 → 确认
 *   C clip-03 配图风格：上传一张风格图 → 解读 → 确认
 *   D clip-04 本课视觉世界：✨ AI 抽取 → 逐行看 → 删一行、加一行 → 💾 保存锚点库
 * 用法：node scripts/tutorial/ep05.js [A,B,C,D]
 */
const path = require('path');
const R = require('./recorder');
const { sleep, click, moveTo, scrollBy } = R;
const EP = '05-课件参考与本课视觉世界';
const COURSE = '现代都市漫剧创作与数字视听全流程实训·演示';
const MAT = path.join(R.OUT_ROOT, '_素材');
const MASK = { accountName: '演示老师', onlyCourses: [COURSE], hideText: '\\s*·\\s*不限额' };
const SCRATCH = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const btn = (page, re) => page.getByRole('button', { name: re }).first();
const stages = new Set((process.argv[2] || 'A,B,C,D').split(',').map((s) => s.trim().toUpperCase()));
const snap = (page, n) => page.screenshot({ path: path.join(SCRATCH, `ep05-${n}.png`) }).catch(() => {});

async function toHome(page) {
  await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const sp = page.locator('.yk-splash').first(); if (await sp.isVisible({ timeout: 1200 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 无开屏 */ }
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
}
async function enterRefs(page) {
  await toHome(page);
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-course').click(); await sleep(1500);
  await id(page, 'wb-course-pptRefs').click(); await sleep(3500);
}
async function hoverHost(page) { const b = await id(page, 'wb-host').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
async function bringIntoView(page, locator) { await locator.scrollIntoViewIfNeeded(); await sleep(900); }

/** 等"解读完成自动进编辑框"→ 看一眼解读 → 点「✓ 确认为正式参考」 */
async function waitAndConfirm(page, clip, n, what) {
  const confirm = btn(page, /✓ 确认为正式参考/);
  const t0 = Date.now(); let ok = false;
  while (Date.now() - t0 < 5 * 60000) { if (await confirm.isVisible().catch(() => false)) { ok = true; break; } await sleep(1500); }
  if (!ok) throw new Error(`${what}：5 分钟没等到解读`);
  clip.shot(n, `解读完成（等了 ${Math.round((Date.now() - t0) / 1000)} 秒，后期可快进）：结论自动进了黄色编辑框，看它理解得对不对，可以直接改`);
  const box = page.locator('textarea[placeholder^="解读内容"]').first();
  try { await bringIntoView(page, box); await moveTo(page, box, { settle: 3500 }); } catch (_) { /* 无编辑框 */ }
  await bringIntoView(page, confirm);
  clip.shot(n, '点「✓ 确认为正式参考」——不点这个，生成时完全不会用它'); await click(page, confirm, { before: 1200, after: 3500 });
}

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  page.on('dialog', async (d) => { console.log('  [弹窗] ' + d.message().slice(0, 120)); await d.accept().catch(() => {}); });
  const tab = (re) => btn(page, re);

  if (stages.has('A')) {
    await toHome(page);
    await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
    await id(page, 'wb-tab-course').click(); await sleep(1500); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-01-风格参考');
    clip.shot(1, '做课件之前先备料：「课程」页签 →「课件参考」'); await sleep(1200);
    await click(page, id(page, 'wb-course-pptRefs'), { before: 900, after: 3000 });
    clip.shot(2, '三类参考：风格参考 / 内容素材 / 配图风格');
    await R.sweep(page, [tab(/🎨 风格参考/), tab(/📊 内容素材/), tab(/🖼 配图风格/)], { dwell: 1300 });
    const other = btn(page, /其他学校参考/);
    clip.shot('2a', '默认锁定的是「广纺织标准版式」。其他学校的老师：先点右边「其他学校参考」，课件才会跟随你上传的参考'); await moveTo(page, btn(page, /广纺织标准版式/), { settle: 1800 });
    await click(page, other, { before: 1000, after: 2500 });
    await snap(page, 'A1');
    const up = page.locator('input[type=file][accept*=".pptx"]').first();
    const upLabel = page.locator('label', { hasText: '📎 上传文件' }).first();
    clip.shot(3, '风格参考：点「📎 上传文件」，传一份你满意的旧课件——AI 学版面、配色、文字详略，不抄里面的文字');
    await bringIntoView(page, upLabel); await moveTo(page, upLabel, { settle: 1500 });
    await up.setInputFiles(path.join(MAT, '03-风格参考-旧课件.pptx')); await sleep(3000);
    await snap(page, 'A2');
    await waitAndConfirm(page, clip, 4, '风格参考');
    clip.shot(5, '页签上的计数变成「已确认 1」'); await bringIntoView(page, tab(/🎨 风格参考/)); await moveTo(page, tab(/🎨 风格参考/), { settle: 2500 });
    await snap(page, 'A3');
    await clip.stop();
  }

  if (stages.has('B')) {
    await enterRefs(page);
    await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-02-内容素材');
    clip.shot(6, '第二类「内容素材」：可引用的数据和案例，对课件、讲稿、测验、作业都生效'); await click(page, tab(/📊 内容素材/), { before: 1000, after: 2500 });
    const pick = btn(page, /选用（自动解读）/);
    if (await pick.count()) {
      clip.shot(7, '备课空间里标了「举例子 / 讲内容」的素材直接列在这里——点「选用」，不用重复上传'); await bringIntoView(page, pick); await click(page, pick, { before: 1200, after: 3000 });
    } else {
      clip.shot(7, '（池里没有对口素材，改为上传剧本节选）');
      await page.locator('input[type=file][accept*=".pptx"]').first().setInputFiles(path.join(MAT, '02-教学剧本节选-第1-2章.md')); await sleep(3000);
    }
    await snap(page, 'B1');
    await waitAndConfirm(page, clip, 8, '内容素材');
    await snap(page, 'B2');
    await clip.stop();
  }

  if (stages.has('C')) {
    await enterRefs(page);
    await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-03-配图风格');
    clip.shot(9, '第三类「配图风格」：传一两张你喜欢的画面，它学调性和质感'); await click(page, tab(/🖼 配图风格/), { before: 1000, after: 2500 });
    const upLabel = page.locator('label', { hasText: '上传参考图' }).first();
    await bringIntoView(page, upLabel); await moveTo(page, upLabel, { settle: 1500 });
    await id(page, 'ppt-imageref-input').setInputFiles(path.join(MAT, '04-配图风格-参考图A.png')); await sleep(4000);
    await snap(page, 'C1');
    await waitAndConfirm(page, clip, 10, '配图风格');
    clip.shot(11, '三类各确认了 1 份——「其他学校参考」模式要三类齐了才能批量生成');
    await R.sweep(page, [tab(/🎨 风格参考/), tab(/📊 内容素材/), tab(/🖼 配图风格/)], { dwell: 1300 });
    await snap(page, 'C2');
    await clip.stop();
  }

  if (stages.has('D')) {
    await enterRefs(page);
    const panel = id(page, 'visual-world-panel'); const text = id(page, 'visual-world-text'); const tip = id(page, 'visual-world-tip');
    await bringIntoView(page, panel.locator('h4').first()); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-04-本课视觉世界');
    clip.shot(12, '下面这一块更重要：「本课视觉世界」——它决定每页配图画什么'); await moveTo(page, panel.locator('h4').first(), { settle: 3000 });
    const build = id(page, 'visual-world-build');
    clip.shot(13, '先让 AI 抽一份：点「✨ AI 抽取」'); await click(page, build, { before: 1000, after: 2000 });
    const t0 = Date.now(); let ok = false;
    while (Date.now() - t0 < 5 * 60000) { const t = await tip.innerText().catch(() => ''); if (/AI 抽取 \d+ 个|抽取失败/.test(t)) { ok = !/失败/.test(t); console.log('  ' + t); break; } await sleep(1500); }
    if (!ok) throw new Error('视觉世界抽取失败或超时');
    await sleep(1500); await snap(page, 'D1');
    clip.shot(14, `抽完了（等了 ${Math.round((Date.now() - t0) / 1000)} 秒）：一行一个，都是上这门课的人手边真实有的东西。逐行看`);
    await bringIntoView(page, text); await moveTo(page, text, { settle: 2500 });
    const tb = await text.boundingBox(); await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 8 }); await scrollBy(page, 260, { steps: 10, pause: 140 }); await sleep(2200); await scrollBy(page, -260, { steps: 8, pause: 100 });
    const before = (await text.inputValue()).split('\n').filter((l) => l.trim());
    clip.shot(15, `不相关的删掉、漏掉的补上：删最后一行「${(before[before.length - 1] || '').slice(0, 20)}」，补一行「分镜工程表｜实物」（如已有则补「提示词蓝图文档｜实物」）`);
    await text.click(); await page.keyboard.press('Control+End'); await sleep(600);
    await page.keyboard.press('Shift+Home'); await sleep(500); await page.keyboard.press('Delete'); await sleep(900);
    const add = before.some((l) => /^分镜工程表/.test(l)) ? '提示词蓝图文档｜实物' : '分镜工程表｜实物';
    await text.pressSequentially(add, { delay: 110 }); await sleep(1500);
    await snap(page, 'D2');
    const save = id(page, 'visual-world-save'); await bringIntoView(page, save);
    clip.shot(16, '点「💾 保存锚点库」'); await click(page, save, { before: 1000, after: 3500 });
    try { await moveTo(page, tip, { settle: 3000 }); } catch (_) { /* 无提示 */ }
    console.log('  ' + await tip.innerText().catch(() => ''));
    await snap(page, 'D3');
    await clip.stop();
  }

  await context.close();
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
