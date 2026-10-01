#!/usr/bin/env node
/**
 * gen-compositor-shared.js — 把共享要点规则（src/shared/slide-point-plan.js 的 plan-core 段）生成进合成器
 *   src/renderer/src/v2/slide-compositor.js 的标记区（2026-10-01 成品保真 A：导出与合成图同一份容量规则，铁律 6 式唯一实现）。
 *
 * 为什么是生成而不是 import：合成器必须零 import——服务器端（slide-composite.service）读它的源码原样注入无头 Chrome 执行。
 * 规则只在 slide-point-plan.js 里改；改完跑 `node scripts/gen-compositor-shared.js` 重新生成；
 * `--check` 只比对不写（漂移即退出码 1），由 verify-ppt-render-fidelity 串进 gate（铁律 5：描述 / 镜像代码的东西只许脚本生成）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'src/shared/slide-point-plan.js');
const COMPOSITOR = path.join(ROOT, 'src/renderer/src/v2/slide-compositor.js');
const BEGIN = '/* <generated:slide-point-plan> 由 scripts/gen-compositor-shared.js 从 src/shared/slide-point-plan.js（plan-core 段）生成，勿手改 */';
const END = '/* </generated:slide-point-plan> */';

function planCore() {
  const src = fs.readFileSync(SHARED, 'utf8').replace(/\r\n/g, '\n');
  const m = /\/\/ <plan-core>\n([\s\S]*?)\/\/ <\/plan-core>/.exec(src);
  if (!m) throw new Error('slide-point-plan.js 缺 // <plan-core> … // </plan-core> 标记');
  const core = m[1].replace(/\s+$/, '') + '\n';
  if (/\brequire\(|^\s*import\s|\bmodule\b|\bexports\b/m.test(core)) throw new Error('plan-core 段里不许出现 require( / import / module / exports（要被注入浏览器执行）');
  return core;
}

function expected(compositorSrc) {
  const s = compositorSrc.replace(/\r\n/g, '\n');
  const a = s.indexOf(BEGIN);
  const b = s.indexOf(END);
  if (a < 0 || b < 0 || b < a) throw new Error('slide-compositor.js 缺生成区标记（BEGIN / END）');
  return s.slice(0, a) + BEGIN + '\n' + planCore() + s.slice(b);
}

function main() {
  const check = process.argv.includes('--check');
  const cur = fs.readFileSync(COMPOSITOR, 'utf8');
  const next = expected(cur);
  const same = cur.replace(/\r\n/g, '\n') === next;
  if (check) {
    if (!same) { console.error('✗ slide-compositor.js 的生成区与 src/shared/slide-point-plan.js 不一致——请跑 node scripts/gen-compositor-shared.js'); process.exit(1); }
    console.log('✓ slide-compositor.js 生成区与共享规则一致（无漂移）');
    return;
  }
  if (same) { console.log('slide-compositor.js 生成区已是最新'); return; }
  fs.writeFileSync(COMPOSITOR, next);
  console.log('已重新生成 slide-compositor.js 的共享规则区');
}

if (require.main === module) main();
module.exports = { planCore, expected, BEGIN, END, SHARED, COMPOSITOR };
