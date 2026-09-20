#!/usr/bin/env node
'use strict';
/**
 * ep07.js — 第 07 集 · 讲稿、测验、作业
 *   P  clip-00 课件页批量复核 → 全部确认（⚠/❌ 留下的，镜头外逐节点右下角确认）
 *   L1 clip-01 讲稿页 → 生成全部节的课堂讲稿 → 开始批量；（不录）等跑完
 *   X  （不录）探查：打印某节某产物页面的标题 / 按钮，截图   用法：ep07.js X lecture
 * 用法：node scripts/tutorial/ep07.js <阶段,阶段> [产物]
 */
const C = require('./common');
const { R, id, btn, enterLesson, hoverHost, bringIntoView, jobRows, waitIdle, openBatch, openBatchQuiet, dumpHost } = C;
const { sleep, click, moveTo, scrollBy } = R;
const EP = '07-讲稿测验作业';
const snap = C.snapper('ep07');
const stages = new Set((process.argv[2] || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
const LABEL = { lecture: '课堂讲稿', quiz: '在线测验', homework: '课后作业' };

async function dotStates(page) {
  return page.locator('[data-testid^="wb-lesson-"]').evaluateAll((els) => els.map((el) => {
    const dots = [...el.querySelectorAll('*')].filter((n) => { const r = n.getBoundingClientRect(); return r.width >= 6 && r.width <= 22 && Math.abs(r.width - r.height) < 3 && n.children.length === 0; }).sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x).slice(0, 6);
    return dots.map((d) => { const c = getComputedStyle(d); const bg = c.backgroundColor; const bd = c.borderColor; return /rgba?\(0, 0, 0, 0\)|255, 255, 255/.test(bg) ? (/2(2|3)\d, (8|9)\d|234, 88|249, 115/.test(bd) ? '○待' : '·') : '●'; }).join('');
  }));
}

/** 批量某产物：录开跑（约 35 秒）→ 镜头外等跑完 */
async function batchStart(page, product, clipName, firstShot) {
  await enterLesson(page, 1, product); await page.mouse.move(900, 500);
  const clip = await R.startClip(page, EP, clipName);
  clip.shot(firstShot[0], firstShot[1]); await moveTo(page, id(page, `wb-product-${product}`), { settle: 2200 });
  await openBatch(page, clip, firstShot[0] + 'a', firstShot[0] + 'b', LABEL[product]);
  await snap(page, `${product}-panel`);
  const names = await id(page, 'wb-host').locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.disabled ? '⊘' : '') + (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 28)).filter((t) => /第\d+节|开始批量/.test(t)));
  console.log('  面板：' + names.join(' | '));
  const gray = page.locator('text=/无安排/').first();
  if (await gray.count()) { clip.shot(firstShot[0] + 'c', '有的节是灰的，写着「无安排」——进度表里这几节没安排，系统就不生成；要改，回进度表改'); await bringIntoView(page, gray); await moveTo(page, gray, { settle: 3500 }); }
  const start = btn(page, /🚀 开始批量/); await bringIntoView(page, start);
  clip.shot(firstShot[0] + 'd', `点「${(await start.innerText()).trim()}」`); await click(page, start, { before: 1300, after: 5000 });
  const pf = id(page, 'batch-preflight-error');
  if (await pf.isVisible().catch(() => false)) { const t = (await pf.innerText()).replace(/\s+/g, ' '); console.log('  开跑前校验没过：' + t); clip.shot(firstShot[0] + 'e', '（开跑前校验没过：' + t.slice(0, 60) + '）'); await moveTo(page, pf, { settle: 3000 }); await clip.stop(); throw new Error('preflight：' + t); }
  const keep = id(page, 'batch-keep-open');
  if (await keep.isVisible().catch(() => false)) { clip.shot(firstShot[0] + 'e', '面板提示：批量进行中请保持本页打开、不要合盖'); await moveTo(page, keep, { settle: 3000 }); }
  await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 800 });
  try { await moveTo(page, id(page, 'wb-job'), { settle: 2500 }); } catch (_) { /* 还没出现 */ }
  await sleep(9000); await snap(page, `${product}-running`);
  await clip.stop();
  const sec = await waitIdle(page, 120, '批量' + LABEL[product]); console.log(`  （不录）批量${LABEL[product]}跑完：${sec} 秒`);
  await sleep(3000); await snap(page, `${product}-done`);
  console.log('  任务台：' + (await jobRows(page)).slice(0, 8).map((t) => t.slice(0, 46)).join(' ‖ '));
}

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: C.MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  C.attachDialogLog(page);

  if (stages.has('X')) {
    const product = process.argv[3] || 'lecture'; const n = process.argv[4] || '1';
    await enterLesson(page, n, product); await dumpHost(page, product + n);
    const box = await id(page, 'wb-host').boundingBox();
    for (let i = 0; i < 4; i += 1) { await page.screenshot({ path: require('path').join(C.SCRATCH, `x-${product}${n}-${i}.png`) }); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, 620); await sleep(700); }
    console.log('  圆点：' + (await dotStates(page)).join(' / '));
  }

  if (stages.has('P')) {
    await enterLesson(page, 1, 'ppt'); await openBatchQuiet(page);
    const sum = page.locator('text=/✅ 通过 \\d+/').first();
    await bringIntoView(page, sum); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-00-课件批量复核并确认');
    clip.shot(0, '课件（含配图）都齐了。批量面板下面的「批量复核」：✅ 通过 / ⚠ 待看 / ❌ 有问题'); await moveTo(page, sum, { settle: 3500 });
    console.log('  复核汇总：' + (await sum.locator('xpath=..').innerText()).replace(/\s+/g, ' ').slice(0, 120));
    await scrollBy(page, 460, { steps: 12, pause: 120 }); await sleep(3000);
    await snap(page, 'P1');
    const all = btn(page, /全部确认（通过的/);
    if (await all.count()) { await bringIntoView(page, all); clip.shot(0, `点「${(await all.innerText()).trim().slice(0, 32)}」（会弹一个确认框，点确定）`); await click(page, all, { before: 1200, after: 6000 }); }
    else clip.shot(0, '（没有可批量确认的节）');
    await snap(page, 'P2');
    await clip.stop();
    console.log('  圆点：' + (await dotStates(page)).join(' / '));
  }

  if (stages.has('PC')) {   // （不录）把课件仍未确认的节逐节点右下角「确认课件」
    for (let n = 1; n <= 6; n += 1) {
      await enterLesson(page, n, 'ppt');
      const c = id(page, 'wb-confirm'); const t = (await c.innerText().catch(() => '')).trim();
      if (/^确认/.test(t) && await c.isEnabled().catch(() => false)) { await c.click(); await sleep(4000); console.log(`  第 ${n} 节：点了「${t}」→「${(await id(page, 'wb-confirm').innerText().catch(() => '')).trim()}」`); }
      else console.log(`  第 ${n} 节：${t || '（无按钮）'}`);
    }
  }

  // 在正式稿大文本框里选中第一处匹配的文字并滚到可见（选中的蓝底就是"指给你看"的标记）；返回是否找到
  async function highlightInDraft(page, ta, re) {
    return ta.evaluate((el, src) => {
      const m = new RegExp(src).exec(el.value); if (!m) return '';
      el.focus(); el.setSelectionRange(m.index, m.index + m[0].length);
      const before = el.value.slice(0, m.index).split('\n').length; const total = el.value.split('\n').length;
      el.scrollTop = Math.max(0, (before / total) * el.scrollHeight - el.clientHeight / 2);
      return m[0];
    }, re);
  }

  if (stages.has('L2')) {
    await enterLesson(page, 1, 'lecture');
    const ta = page.locator('textarea').filter({ hasText: /课堂讲稿|教师讲述/ }).first();
    const head = page.locator('text=/⑤ 正式稿预览/').first();
    await bringIntoView(page, head); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-02-讲稿来源标注与确认');
    clip.shot(2, '点开第 1 节讲稿：按课件一页一页展开，每页一段「教师讲述」+「课堂动作附栏」，是老师对学生说话的口气'); await sleep(2000);
    await bringIntoView(page, ta); await moveTo(page, ta, { settle: 2500 });
    const tb = await ta.boundingBox(); await page.mouse.move(tb.x + tb.width / 2, tb.y + Math.min(tb.height, 400) / 2, { steps: 8 });
    await scrollBy(page, 500, { steps: 14, pause: 130 }); await sleep(2500);
    const src = await highlightInDraft(page, ta, '〔来源：[^〕]+〕');
    clip.shot(3, src ? `选中的这一处「${src}」：这句话用的是你上传的素材，出处在这儿，可以回去核对` : '（本节没有来源标注）'); await sleep(4500);
    const warn = await highlightInDraft(page, ta, '〔⚠[^〕]*〕');
    clip.shot(4, warn ? `再看这个「${warn}」：这个数字 / 说法它在你的素材里没找到依据，对不对你来判断` : '（本节没有「⚠无据」标注——素材覆盖得全；其他课常见，后期可用别的节补一个特写）'); await sleep(warn ? 4500 : 1500);
    await snap(page, 'L2a');
    clip.shot(5, '标得严还是松：右上角「▤ 课程信息」→「素材依据档位」（以教材为本 / 均衡 / 自由发挥）。素材给得全，就往严的调');
    await click(page, id(page, 'v48-drawer-toggle'), { before: 1000, after: 2500 });
    try { await moveTo(page, id(page, 'source-mode-ctl'), { settle: 2000 }); await moveTo(page, id(page, 'source-mode-select'), { settle: 3000 }); } catch (_) { clip.shot(5, '（抽屉里没找到档位控件）'); }
    await snap(page, 'L2b');
    await click(page, id(page, 'v48-drawer-close'), { before: 800, after: 1800 });
    const ai = page.locator('input[placeholder^="说一句你想怎么改"]').first();
    if (await ai.count()) { await bringIntoView(page, ai); clip.shot(6, '讲稿可以直接在框里手改（点到框外自动保存）；也可以在上面这一条「让 AI 改」里说一句话，比如"第 4 页的例子换成……"'); await moveTo(page, ai, { settle: 3500 }); }
    const confirm = id(page, 'wb-confirm');
    clip.shot(6, `看完点右下角「${(await confirm.innerText()).trim()}」`); await click(page, confirm, { before: 1200, after: 4500 });
    await moveTo(page, id(page, 'wb-lesson-1'), { settle: 2500 });
    await snap(page, 'L2c');
    await clip.stop();
  }

  if (stages.has('LC') || stages.has('QC') || stages.has('HC')) {   // （不录）批量复核里把其余节全部确认
    const product = stages.has('LC') ? 'lecture' : stages.has('QC') ? 'quiz' : 'homework';
    await enterLesson(page, 1, product); await openBatchQuiet(page);
    const sum = page.locator('text=/✅ 通过 \\d+/').first();
    console.log('  复核汇总：' + (await sum.locator('xpath=..').innerText().catch(() => '?')).replace(/\s+/g, ' ').slice(0, 120));
    const all = btn(page, /全部确认（通过的/);
    if (await all.count() && await all.isEnabled().catch(() => false)) { console.log('  点：' + (await all.innerText()).trim().slice(0, 40)); await all.click(); await sleep(7000); }
    else console.log('  没有可批量确认的：' + (await btn(page, /已全部确认/).innerText().catch(() => '—')).slice(0, 40));
    await snap(page, product + '-confirmed');
  }

  if (stages.has('Q2')) {
    const fs = require('fs'); const pathMod = require('path');
    await enterLesson(page, 1, 'quiz'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-04-看测验与导出互动网页');
    clip.shot(8, '两分钟，测验出来了。第 1 节 6 道题：单选、多选、判断、简答都有'); await moveTo(page, page.locator('text=/题集预览/').first(), { settle: 2500 });
    const meta = page.locator('text=/第 1 题 · 来源 P\\d+/').first();
    try { clip.shot(8, '每道题标着「来源 P2 · 难度 1/5」——对应课件第几页；右边是它考的知识点（第 04 集确认的那份清单）'); await moveTo(page, meta, { settle: 3500 }); } catch (_) { /* 无元信息 */ }
    for (let i = 0; i < 3; i += 1) { await scrollBy(page, 480, { steps: 14, pause: 120 }); await sleep(2600); }
    await snap(page, 'Q2a');
    const exp = btn(page, /导出课堂互动 HTML/); await bringIntoView(page, exp);
    clip.shot(9, '点「🖥 导出课堂互动 HTML」：导出来是一个网页文件');
    const dlDir = pathMod.join(R.OUT_ROOT, EP, '_下载'); fs.mkdirSync(dlDir, { recursive: true });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }).catch(() => null), click(page, exp, { before: 1200, after: 2500 })]);
    let file = '';
    if (dl) { file = pathMod.join(dlDir, dl.suggestedFilename()); await dl.saveAs(file); console.log('  已下载：' + file); }
    else console.log('  没有触发浏览器下载（可能直接写入了课程库）');
    await snap(page, 'Q2b');
    if (file && /\.html?$/i.test(file)) {
      const back = page.url();
      clip.shot(10, '用浏览器打开这个网页，上课直接投屏：学生先答……'); await page.goto('file:///' + file.replace(/\\/g, '/')); await sleep(3500);
      await page.mouse.move(800, 450, { steps: 10 }); await sleep(2500);
      clip.shot(10, '……你按空格，显示答案和解析；再按，下一题'); await page.keyboard.press('Space'); await sleep(3500);
      await snap(page, 'Q2c');
      await page.keyboard.press('Space'); await sleep(3000); await page.keyboard.press('Space'); await sleep(3000);
      await snap(page, 'Q2d');
      await page.goto(back, { waitUntil: 'networkidle' }); await sleep(2500);
    }
    await clip.stop();
  }

  if (stages.has('H2')) {
    await enterLesson(page, 6, 'homework'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-06-看作业并确认');
    clip.shot(10, '点开第 6 节的作业：4 道、总耗时约 1.7 小时（一次课的量）'); await moveTo(page, page.locator('text=/作业题集/').first(), { settle: 3000 });
    for (let i = 0; i < 4; i += 1) { await scrollBy(page, 500, { steps: 14, pause: 120 }); await sleep(2600); }
    await snap(page, 'H2a');
    const stu = btn(page, /导出 Word·学生版/); await bringIntoView(page, stu);
    clip.shot(10, '两个导出：学生版（只有题）和教师版（带参考答案与评分要点）'); await moveTo(page, stu, { settle: 2000 }); await moveTo(page, btn(page, /导出 Word·教师版/), { settle: 2500 });
    const confirm = id(page, 'wb-confirm');
    clip.shot(10, `看完点右下角「${(await confirm.innerText()).trim()}」。下一集：把做好的东西复核、下载下来`); await click(page, confirm, { before: 1200, after: 4500 });
    await moveTo(page, id(page, 'wb-lesson-6'), { settle: 2500 });
    await snap(page, 'H2b');
    await clip.stop();
  }

  if (stages.has('L1')) await batchStart(page, 'lecture', 'clip-01-批量生成讲稿', [1, '课件确认之后，讲稿、测验、作业的做法一模一样：到对应页签 → 生成全部节 → 开始批量。先做讲稿']);
  if (stages.has('Q1')) await batchStart(page, 'quiz', 'clip-03-批量生成测验', [7, '测验也是批量：点「测验」页签']);
  if (stages.has('H1')) await batchStart(page, 'homework', 'clip-05-批量生成作业', [9, '作业：点「作业」页签']);

  await context.close();
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
