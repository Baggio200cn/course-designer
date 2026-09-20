#!/usr/bin/env node
'use strict';
/**
 * ep04.js — 第 04 集 · 教学设计与知识点清单
 *   A clip-01 课次 → 第 1 节 → 教学设计；「生成 ▾」→「生成第 1 节的教学设计」→ 看任务台（前 20 秒）
 *   B （不录）等生成完成
 *   C clip-02 浏览设计 → 改一处 → 确认本节 → 左栏第一个圆点变绿
 *   D clip-03 知识点清单：① 提议知识点 → 删一条 → 本节全部接受 → 💾 确认知识点清单
 * 用法：node scripts/tutorial/ep04.js [A,B,C,D]
 */
const path = require('path');
const R = require('./recorder');
const { sleep, click, moveTo, scrollBy } = R;
const EP = '04-教学设计与知识点清单';
const COURSE = '现代都市漫剧创作与数字视听全流程实训·演示';
const MASK = { accountName: '演示老师', onlyCourses: [COURSE], hideText: '\\s*·\\s*不限额' };
const SCRATCH = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const btn = (page, re) => page.getByRole('button', { name: re }).first();
const stages = new Set((process.argv[2] || 'A,B,C,D').split(',').map((s) => s.trim().toUpperCase()));
const snap = (page, n) => page.screenshot({ path: path.join(SCRATCH, `ep04-${n}.png`) }).catch(() => {});

async function toHome(page) {
  await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const sp = page.locator('.yk-splash').first(); if (await sp.isVisible({ timeout: 1200 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 无开屏 */ }
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
}
async function enterLesson(page, n = 1, product = 'design') {
  await toHome(page);
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-lesson').click(); await sleep(1500);
  await id(page, `wb-lesson-${n}`).click(); await sleep(2000);
  await id(page, `wb-product-${product}`).click(); await sleep(3000);
}
async function hoverHost(page) { const b = await id(page, 'wb-host').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
async function bringIntoView(page, locator) { await locator.scrollIntoViewIfNeeded(); await sleep(900); }
const firstJob = async (page) => (await id(page, 'wb-job').innerText().catch(() => '')).replace(/\s+/g, ' ');

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  page.on('dialog', async (d) => { console.log('  [弹窗] ' + d.message().slice(0, 120)); await d.accept().catch(() => {}); });

  if (stages.has('A')) {
    await toHome(page);
    await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
    await id(page, 'wb-tab-lesson').click(); await sleep(1500); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-01-生成第1节教学设计');
    clip.shot(1, '「课次」页签：左栏点第 1 节，中间默认就是「教学设计」'); await sleep(1500);
    await click(page, id(page, 'wb-lesson-1'), { before: 900, after: 2500 });
    await moveTo(page, id(page, 'wb-product-design'), { settle: 1800 });
    clip.shot(2, '右上角「生成 ▾」→「生成第 1 节的教学设计」'); await click(page, id(page, 'wb-generate'), { before: 1000, after: 1800 });
    const item = id(page, 'wb-gen-one');
    try { await moveTo(page, id(page, 'wb-gen-batch'), { settle: 1200 }); await moveTo(page, id(page, 'wb-gen-goal'), { settle: 1200 }); } catch (_) { /* 菜单项不全 */ }
    await moveTo(page, item, { settle: 1500 }); await item.click(); await sleep(3000);
    clip.shot(3, '任务台：「教学设计 · 生成中」——在后台跑，可以切走');
    await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 1000 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 2500 }); } catch (_) { /* 还没出现 */ }
    await sleep(13000);
    await snap(page, 'A1');
    await clip.stop();
    console.log('  任务台首行：' + await firstJob(page));
  }

  if (stages.has('B')) {
    if (!stages.has('A')) await enterLesson(page, 1, 'design');
    const t0 = Date.now(); let state = '超时';
    while (Date.now() - t0 < 15 * 60000) {
      // 看任务台所有行，不只第一行：设计跑完后系统会自动接一个「信息图」任务排到最上面（09-20 首录因此空等 15 分钟）
      const rows = (await page.locator('[data-testid="wb-job"]').allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' '));
      const j = rows.find((t) => /第 1 节教学设计/.test(t)) || '';
      const running = rows.some((t) => /生成中|排队中/.test(t));
      if (/完成/.test(j) && !running) { state = '完成'; break; }
      if (/失败|已取消/.test(j)) { state = '失败：' + j; break; }
      await sleep(5000);
    }
    console.log(`  （不录）等教学设计：${state}，${Math.round((Date.now() - t0) / 1000)} 秒`);
    await sleep(4000); await snap(page, 'B1');
    if (state !== '完成') throw new Error('教学设计未完成：' + state);
  }

  if (stages.has('C')) {
    await enterLesson(page, 1, 'design');
    const panel = page.locator('.v2-panel', { hasText: '教学设计内容' }).last();
    const head = panel.locator('h3', { hasText: '教学设计内容' }).first();
    await bringIntoView(page, head); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-02-浏览修改并确认');
    clip.shot(4, '设计出来了（实际约 2 分钟）：① 教学目标——每条后面标着出自素材哪一段'); await sleep(2000);
    const cite = panel.locator('text=/来源：/').first();
    try { await moveTo(page, cite, { settle: 2800 }); } catch (_) { /* 无来源标注 */ }
    clip.shot(4, '往下：重点难点 → 教学方法 → 课中 5 段法 → 考核评价 → 思政元素');
    for (let i = 0; i < 6; i += 1) { await scrollBy(page, 560, { steps: 14, pause: 110 }); await sleep(2000); }
    await snap(page, 'C1');
    const editBtn = panel.getByRole('button', { name: /✏️ 编辑/ }).first();
    await bringIntoView(page, editBtn);
    clip.shot(5, '哪里不满意：点「✏️ 编辑」直接改'); await click(page, editBtn, { before: 900, after: 2500 });
    await snap(page, 'C2');
    const ta = panel.locator('textarea:visible, input[type=text]:visible').first();
    if (await ta.count()) {
      await bringIntoView(page, ta); await click(page, ta, { before: 800, after: 400 });
      await page.keyboard.press('Control+End'); await ta.pressSequentially('（课前发放往届优秀分镜表样例）', { delay: 100 }); await sleep(1500);
      await snap(page, 'C3');
      const saveBtn = page.getByRole('button', { name: /^(💾\s*)?保存(修改)?$/ }).first();
      try { await bringIntoView(page, saveBtn); clip.shot(5, '改完点「保存」'); await click(page, saveBtn, { before: 900, after: 3000 }); } catch (e) { clip.shot(5, '（没找到保存按钮：' + String(e.message).slice(0, 40) + '）'); }
    } else clip.shot(5, '（编辑模式里没找到可输入的框，录后检查）');
    const confirm = page.getByRole('button', { name: /^确认$/ }).first();
    clip.shot(6, '看完点右下角「确认」'); await click(page, confirm, { before: 1200, after: 4000 });
    clip.shot(6, '左栏第 1 节的第一个圆点变绿——教学设计这一环完成，课件解锁');
    await moveTo(page, id(page, 'wb-lesson-1'), { settle: 3000 });
    await snap(page, 'C4');
    await clip.stop();
  }

  if (stages.has('D')) {
    await enterLesson(page, 1, 'design');
    const panel = page.locator('.v2-panel', { hasText: '知识点清单 · 知识图谱' }).first();
    const pbtn = (re) => panel.getByRole('button', { name: re }).first();
    await bringIntoView(page, panel.locator('h3').first()); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-03-知识点清单三步');
    clip.shot(7, '教学设计页最上面这一块：「知识点清单」——从刚确认的设计里抽，不调用 AI'); await moveTo(page, panel.locator('h3').first(), { settle: 2500 });
    clip.shot(7, '点「① 提议知识点」'); await click(page, pbtn(/提议知识点|重新提议/), { before: 900, after: 1500 });
    const save = pbtn(/💾 确认知识点清单/);
    const t0 = Date.now(); while (Date.now() - t0 < 60000) { if (await save.count()) break; await sleep(800); }
    await sleep(2500); await snap(page, 'D1');
    clip.shot(8, `清单出来了（${Math.round((Date.now() - t0) / 1000)} 秒）：它会变成课件、测验、作业的"点名册"。三步，顺序别乱`);
    const hint = panel.locator('text=/处理方式：/').first();
    try { await bringIntoView(page, hint); await moveTo(page, hint, { settle: 3000 }); } catch (_) { /* 无提示行 */ }
    const del = panel.getByRole('button', { name: /^删$/ });
    const nDel = await del.count();
    if (nDel) { const target = del.nth(nDel - 1); await bringIntoView(page, target); clip.shot(8, `第一步：不要的点「删」（共 ${nDel} 条，删最后一条）`); await click(page, target, { before: 1000, after: 1800 }); }
    const acc = pbtn(/本节全部接受/);
    await bringIntoView(page, acc); clip.shot(9, '第二步：「本节全部接受」——收下其余，已删的不会复活'); await click(page, acc, { before: 1000, after: 2000 });
    await snap(page, 'D2');
    await bringIntoView(page, save);
    clip.shot(10, '第三步（最容易漏）：回到上面点「💾 确认知识点清单」，点了才真正生效'); await click(page, save, { before: 1200, after: 4000 });
    await snap(page, 'D3');
    clip.shot(11, '（停 3 秒）做了这一步，测验按这些点出题，系统还能告诉你哪个点没讲到、没考到'); await sleep(3000);
    await clip.stop();
  }

  await context.close();
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
