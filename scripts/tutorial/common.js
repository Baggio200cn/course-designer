'use strict';
/** common.js — 第 07 集起各集共用的页面动作（01–06 集脚本各自内联了一份，保持原样不回改，免得已录片段无法复现）。 */
const path = require('path');
const R = require('./recorder');
const { sleep, click, moveTo } = R;

const COURSE = '现代都市漫剧创作与数字视听全流程实训·演示';
const MASK = { accountName: '演示老师', onlyCourses: [COURSE], hideText: '\\s*·\\s*不限额' };
const SCRATCH = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const btn = (page, re) => page.getByRole('button', { name: re }).first();
const snapper = (ep) => (page, n) => page.screenshot({ path: path.join(SCRATCH, `${ep}-${n}.png`) }).catch(() => {});

async function toHome(page) {
  await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const sp = page.locator('.yk-splash').first(); if (await sp.isVisible({ timeout: 1200 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 无开屏 */ }
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
}
/** 抽屉的开 / 关状态会被记住：上一段录制若停在抽屉打开（如 08 集下载镜头页面被带走），下一段一进课它就挡着右边 1/5 画面（09-21 第 10 集首录两段全废） */
async function closeDrawer(page) { try { const c = id(page, 'v48-drawer-close'); if (await c.isVisible({ timeout: 800 })) { await c.click(); await sleep(900); } } catch (_) { /* 本来就关着 */ } }
async function enterLesson(page, n, product) {
  await toHome(page);
  await page.locator('.yk-wall > *', { hasText: COURSE }).first().click(); await sleep(5000);   // 09-22 起有两门「·演示」课（第 09 集新建了一门小课），必须用全名
  await closeDrawer(page);
  await id(page, 'wb-tab-lesson').click(); await sleep(1500);
  await id(page, `wb-lesson-${n}`).click(); await sleep(2000);
  await id(page, `wb-product-${product}`).click(); await sleep(3500);
}
async function hoverHost(page) { const b = await id(page, 'wb-host').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
async function bringIntoView(page, locator) { await locator.scrollIntoViewIfNeeded(); await sleep(900); }
const jobRows = async (page) => (await page.locator('[data-testid="wb-job"]').allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' '));

/** 等任务台所有行都是终态、且批量面板不在编排；连续 60 秒安静才算完。页面必须一直开着（批量由页面端登记）。 */
async function waitIdle(page, maxMin, label) {
  const t0 = Date.now(); let calm = 0; let last = '';
  while (Date.now() - t0 < maxMin * 60000) {
    const rows = await jobRows(page); const busy = rows.filter((t) => !/完成|失败|未成功|已取消|已停止/.test(t));
    const panelBusy = await page.locator('text=/并行生成第|正在生成第|限流退避/').count().catch(() => 0);
    if (panelBusy && !busy.length) busy.push('（批量面板仍在编排）');
    const line = `${busy.length} 张在跑`; if (line !== last) { console.log(`  [${Math.round((Date.now() - t0) / 1000)}s] ${line}${busy[0] ? '：' + busy[0].slice(0, 60) : ''}`); last = line; }
    calm = busy.length ? 0 : calm + 1; if (calm >= 12) return Math.round((Date.now() - t0) / 1000);
    await sleep(5000);
  }
  throw new Error(`${label}：${maxMin} 分钟没跑完`);
}

/** 打开批量面板（生成 ▾ → 生成全部节的…），带镜头记录 */
async function openBatch(page, clip, n1, n2, label) {
  clip.shot(n1, `右上角「生成 ▾」→「生成全部节的${label}」`); await click(page, id(page, 'wb-generate'), { before: 1000, after: 1600 });
  await moveTo(page, id(page, 'wb-gen-one'), { settle: 800 }); await click(page, id(page, 'wb-gen-batch'), { before: 1100, after: 3000 });
  clip.shot(n2, '批量面板打开'); await hoverHost(page); await sleep(2000);
}
async function openBatchQuiet(page) { await id(page, 'wb-generate').click(); await sleep(800); await id(page, 'wb-gen-batch').click(); await sleep(4000); }

/** 只读：列出当前主区可见按钮 / 标题，探查用 */
async function dumpHost(page, tag) {
  const host = id(page, 'wb-host');
  const heads = await host.locator('h2, h3, h4, summary').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)).filter(Boolean));
  const btns = await host.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => ((e.disabled ? '⊘' : '') + (e.innerText || '').trim().replace(/\s+/g, ' ')).slice(0, 30)).filter(Boolean));
  console.log(`[${tag}] 标题：` + [...new Set(heads)].join(' | ').slice(0, 900));
  console.log(`[${tag}] 按钮：` + [...new Set(btns)].join(' | ').slice(0, 1600));
}

function attachDialogLog(page) { page.on('dialog', async (d) => { console.log('  [弹窗] ' + d.message().replace(/\s+/g, ' ').slice(0, 200)); await d.accept().catch(() => {}); }); }

module.exports = { closeDrawer, R, COURSE, MASK, SCRATCH, id, btn, snapper, toHome, enterLesson, hoverHost, bringIntoView, jobRows, waitIdle, openBatch, openBatchQuiet, dumpHost, attachDialogLog };
