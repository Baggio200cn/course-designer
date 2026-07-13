/**
 * verify-boot-hardening.js — v4.5.1 启动期硬化防回归（2026-07-14）
 *
 * 背景：安装版曾出现"排版正常但合成器不上色"的永久白屏，根因是窗口最大化
 *       崩渲染进程后 Chromium 着色器/GPU 缓存被写坏。修法＝主进程禁用硬件加速
 *       （软件光栅化无着色器缓存可损坏）。详见 .claude/DECISIONS.md 2026-07-14 条。
 *
 * 本脚本守住两点，防止有人日后误删/挪位那一行：
 *   1. src/main/index.js 必须调用 app.disableHardwareAcceleration()
 *   2. 该调用必须在 app.whenReady() 之前（ready 后调用无效 = 静默失效）
 *
 * 纯静态源码断言，不启动 Electron。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const MAIN = path.join(__dirname, '..', 'src', 'main', 'index.js');
let pass = 0;
let fail = 0;
const ok = (msg) => { pass++; console.log('  ✓ ' + msg); };
const bad = (msg) => { fail++; console.log('  ✗ ' + msg); };

console.log('═══ verify-boot-hardening · v4.5.1 白屏防御防回归 ═══');

if (!fs.existsSync(MAIN)) {
  bad('src/main/index.js 不存在');
} else {
  const src = fs.readFileSync(MAIN, 'utf8');

  const idxDisable = src.indexOf('app.disableHardwareAcceleration()');
  const idxReady = src.indexOf('app.whenReady()');

  if (idxDisable >= 0) ok('主进程调用了 app.disableHardwareAcceleration()');
  else bad('缺 app.disableHardwareAcceleration()（白屏防御被移除！见 DECISIONS.md 2026-07-14）');

  if (idxReady >= 0) ok('存在 app.whenReady() 启动点');
  else bad('未找到 app.whenReady()（启动结构已变，请重新校对本断言）');

  if (idxDisable >= 0 && idxReady >= 0) {
    if (idxDisable < idxReady) ok('disableHardwareAcceleration() 在 whenReady() 之前（时机正确）');
    else bad('disableHardwareAcceleration() 在 whenReady() 之后！ready 后调用无效 = 静默失效');
  }
}

console.log(`═══ 结果：${pass}/${pass + fail} 通过 ═══`);
if (fail > 0) process.exit(1);
