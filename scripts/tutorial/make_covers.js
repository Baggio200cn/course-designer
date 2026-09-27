#!/usr/bin/env node
'use strict';
/**
 * make_covers.js — 生成 B 站封面（1920×1080 PNG，同一模板，00–10 集各一张）
 *   左：集号 + 标题（大字，手机缩略图也看得清）+ 系列名；右：该集画面截图（带投影、轻微透视）；背景与开屏动画同一套深蓝 + 青色标识。
 *   用法：node make_covers.js <录屏根目录>   截图从 成片素材/<集>/集NN-画面轨.mp4 抽帧（时刻见 EPS）
 */
const fs = require('fs'); const path = require('path'); const { execSync } = require('child_process');
const { chromium } = require('playwright-core');
const ROOT = process.argv[2] || 'D:\\驭课教程录屏1909';
const OUT = path.join(ROOT, '封面'); fs.mkdirSync(OUT, { recursive: true });
const CUTS = path.join(ROOT, '成片素材');
const EPS = [
  ['00', '三分钟看懂驭课', '一门课的全套材料是怎么做出来的', 81],
  ['01', '登录与认识工作台', '课次 · 课程 · 六个圆点 · 任务台', 60],
  ['02', '新建课程与上传素材', '给素材 · AI 填表 · 语境档案 · 知识层', 100],
  ['03', '教学进度表', '一分钟排出整门课的骨架', 40],
  ['04', '教学设计与知识点清单', '生成 · 改 · 确认 · 三步定知识点', 70],
  ['05', '课件参考与本课视觉世界', '让配图画的是你这门课', 120],
  ['06', '批量生成课件与配图', '一次做六节 · 预检 · 补缺 · 续跑', 200],
  ['07', '讲稿、测验、作业', '每句能指回原文 · 互动测验投屏', 120],
  ['08', '复核、确认与下载成品', '机器先标 · 你来签字 · 一键打包', 40],
  ['09', '最省事的做法：目标直达', '只要课件，上游 AI 替你铺路', 40],
  ['10', '常见问题六则', '排队 · 中断 · 配图不像 · 额度', 100],
];
const MARK = '<svg width="150" height="150" viewBox="0 0 100 100"><circle cx="42" cy="46" r="26" fill="none" stroke="#5BC5EE" stroke-width="5" stroke-linecap="round"/><path d="M60 62 L86 30" fill="none" stroke="#5BC5EE" stroke-width="5" stroke-linecap="round"/><path d="M86 30 L74 32 M86 30 L84 42" fill="none" stroke="#5BC5EE" stroke-width="5" stroke-linecap="round"/><circle cx="42" cy="46" r="5" fill="#5BC5EE"/></svg>';

function html(num, title, sub, shot) {
  const big = num === '00';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1920px;height:1080px;overflow:hidden;font-family:"Microsoft YaHei","微软雅黑",sans-serif;color:#fff}
  .bg{position:absolute;inset:0;background:radial-gradient(1200px 800px at 30% 40%,#2b3d63 0%,#1c2740 55%,#141c30 100%)}
  .grid{position:absolute;inset:0;background-image:linear-gradient(rgba(91,197,238,.06) 1px,transparent 1px),linear-gradient(90deg,rgba(91,197,238,.06) 1px,transparent 1px);background-size:96px 96px}
  .mark{position:absolute;left:96px;top:72px;display:flex;align-items:center;gap:22px}
  .mark .w{font-size:44px;font-weight:700;letter-spacing:1px}.mark .w span{color:#5BC5EE;font-weight:400}
  .series{position:absolute;left:100px;top:210px;font-size:34px;color:#9fb3d1;letter-spacing:2px}
  .num{position:absolute;left:96px;top:300px;font-size:${big ? 120 : 200}px;font-weight:800;color:#5BC5EE;line-height:1;letter-spacing:-4px}
  .title{position:absolute;left:100px;top:${big ? 430 : 520}px;width:${big ? 1000 : 900}px;font-size:${big ? 104 : 88}px;font-weight:800;line-height:1.18;text-shadow:0 6px 30px rgba(0,0,0,.45)}
  .sub{position:absolute;left:104px;top:${big ? 720 : 760}px;width:900px;font-size:40px;color:#c9d6ea;line-height:1.4}
  .shot{position:absolute;right:-60px;top:${big ? 170 : 150}px;width:${big ? 900 : 940}px;aspect-ratio:16/9;border-radius:18px;overflow:hidden;box-shadow:0 40px 90px rgba(0,0,0,.6),0 0 0 2px rgba(91,197,238,.35);transform:perspective(2200px) rotateY(-14deg) rotateX(2deg);background:#0f1626}
  .shot img{width:100%;height:100%;object-fit:cover;display:block}
  .bar{position:absolute;left:0;right:0;bottom:0;height:16px;background:linear-gradient(90deg,#5BC5EE,#E4622A)}
  .tag{position:absolute;right:96px;bottom:56px;font-size:30px;color:#9fb3d1}
  </style></head><body><div class="bg"></div><div class="grid"></div>
  <div class="mark">${MARK}<div class="w">驭课 <span>Agent</span></div></div>
  <div class="series">驭课 Agent 使用教程${big ? '' : ' · 第 ' + num + ' 集'}</div>
  ${big ? '' : `<div class="num">${num}</div>`}
  <div class="title">${title}</div><div class="sub">${sub}</div>
  <div class="shot"><img src="file:///${shot.replace(/\\/g, '/')}"></div>
  <div class="tag">面向职业院校教师 · 每集三分钟</div><div class="bar"></div></body></html>`;
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  for (const [num, title, sub, sec] of EPS) {
    const dir = fs.readdirSync(CUTS).find((d) => d.startsWith(num + '-'));
    const track = dir && fs.readdirSync(path.join(CUTS, dir)).find((f) => /画面轨\.mp4$/.test(f));
    const shot = path.join(OUT, `_shot-${num}.png`);
    if (track) execSync(`ffmpeg -y -loglevel error -ss ${sec} -i "${path.join(CUTS, dir, track)}" -frames:v 1 "${shot}"`);
    const h = path.join(OUT, `_cover-${num}.html`); fs.writeFileSync(h, html(num, title, sub, shot), 'utf8');
    await page.goto('file:///' + h.replace(/\\/g, '/')); await page.waitForTimeout(400);
    const out = path.join(OUT, `封面-${num}-${title}.png`);
    await page.screenshot({ path: out, type: 'png' });
    console.log('✓ ' + out);
    fs.unlinkSync(h);
  }
  await browser.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
