#!/usr/bin/env node
/*
 * capture-v461-ui.js — v4.6.1 新增 UI 真实截图（不是视觉稿）
 *
 * 目的：老师/项目方评审前，先看真实界面。用 Electron 自身 capturePage 出图，
 *       避免"我说改好了"和"实际长什么样"之间的信息差。
 *
 * 用法：npx electron scripts/e2e/capture-v461-ui.js
 * 产出：.vid-analysis/ui-v461/*.png
 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, '../../.vid-analysis/ui-v461');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(win, name) {
  const img = await win.capturePage();
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, img.toPNG());
  console.log(`  📸 ${name}.png  (${Math.round(img.toPNG().length / 1024)} KB)`);
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1440, height: 950, show: true,
    webPreferences: {
      preload: path.join(__dirname, '../../src/preload/index.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  });

  // 载入已构建的渲染层
  await win.loadFile(path.join(__dirname, '../../dist/renderer/index.html'));
  await sleep(2500);

  // 跳过开场屏：splash 是点击任意处跳过，直接在 body 派发点击
  await win.webContents.executeJavaScript(`
    (() => {
      const fire = (el) => ['mousedown','mouseup','click'].forEach(t =>
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })));
      fire(document.body);
      const root = document.getElementById('root') || document.body;
      fire(root);
      if (root.firstElementChild) fire(root.firstElementChild);
      return true;
    })()
  `).catch(() => {});
  await sleep(2000);

  console.log('\n=== 截图开始 ===');
  await shot(win, '01-首页-课程卡片与新文案');

  // 打开「新建课程」弹窗 —— F2/F3/F4 都在这里
  const opened = await win.webContents.executeJavaScript(`
    (() => {
      const btns = [...document.querySelectorAll('button')];
      const b = btns.find(x => (x.textContent || '').trim() === '新建课程');
      if (b) { b.click(); return true; }
      const card = document.querySelector('.yk-card-new, .yk-new-card, [class*="new"]');
      if (card) { card.click(); return true; }
      return false;
    })()
  `).catch(() => false);
  await sleep(1200);
  if (opened) {
    await shot(win, '02-建课弹窗-顶部（F3文案）');
    // 滚到课程描述 + 素材上传区
    await win.webContents.executeJavaScript(`
      (() => {
        const lbs = [...document.querySelectorAll('.v2-label')];
        const t = lbs.find(l => (l.textContent || '').includes('课程描述'));
        if (t) t.scrollIntoView({ block: 'start' });
        return !!t;
      })()
    `).catch(() => {});
    await sleep(900);
    await shot(win, '03-建课弹窗-课程描述与素材上传（F4·老师三次强调）');

    await win.webContents.executeJavaScript(`
      (() => {
        const lbs = [...document.querySelectorAll('.v2-label')];
        const t = lbs.find(l => (l.textContent || '').includes('学情说明'));
        if (t) t.scrollIntoView({ block: 'center' });
        return !!t;
      })()
    `).catch(() => {});
    await sleep(900);
    await shot(win, '04-建课弹窗-学情说明与第二处上传入口');
  } else {
    console.log('  ⚠ 未能打开建课弹窗，跳过 02-04');
  }

  console.log('\n输出目录：', OUT);
  await sleep(500);
  app.quit();
});

app.on('window-all-closed', () => app.quit());
