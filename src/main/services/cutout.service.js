/*
 * cutout.service.js — 抠图（去背景）服务（2026-06-08·配图重平衡B 抠图对象模式）
 *
 * 学理想课件 deck3：把"服装/道具/古画"做成透明抠图摆主题底色上。
 * 关键架构：主进程**绝不** require @imgly/background-removal-node（它自带 sharp@0.32，
 *   与主进程 sharp@0.34 原生二进制冲突）。改用 child_process 调隔离 worker，
 *   两个 sharp 各待各进程，互不污染。best-effort：抠图失败回退原图，绝不阻断出图。
 */
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const WORKER = path.resolve(__dirname, '..', '..', '..', 'scripts', 'cutout-worker.cjs');

/**
 * 把一张图去背景，输出透明 PNG。
 * @param {string} inputPath  输入图片路径（jpg/png/webp）
 * @param {string} outputPath 输出透明 PNG 路径
 * @param {object} [opts] { timeoutMs=60000 }
 * @returns {Promise<{ok:boolean, outputPath?:string, ms?:number, error?:string}>}
 */
function removeBackgroundToFile(inputPath, outputPath, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs) || 60000;
  return new Promise((resolve) => {
    if (!fs.existsSync(WORKER)) { resolve({ ok: false, error: 'cutout-worker 缺失' }); return; }
    if (!inputPath || !fs.existsSync(inputPath)) { resolve({ ok: false, error: '输入图不存在' }); return; }

    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let stderr = '';
    const child = spawn(process.execPath, [WORKER, inputPath, outputPath], { windowsHide: true });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish({ ok: false, error: `抠图超时(${timeoutMs}ms)` }); }, timeoutMs);
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (e) => { clearTimeout(timer); finish({ ok: false, error: e.message }); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(outputPath)) {
        finish({ ok: true, outputPath });
      } else {
        finish({ ok: false, error: (stderr || `worker 退出码 ${code}`).slice(0, 200) });
      }
    });
  });
}

// 纯函数自检（不真跑模型）：worker 存在 + 服务可用性
function selfCheck() {
  const checks = [];
  checks.push({ name: 'cutout-worker.cjs 存在', pass: fs.existsSync(WORKER) });
  checks.push({ name: '主进程未直接 require @imgly（避免 sharp 冲突）', pass: !/@imgly/.test(removeBackgroundToFile.toString()) });
  const passed = checks.filter((c) => c.pass).length;
  return { service: 'cutout', passed, total: checks.length, checks };
}

module.exports = { removeBackgroundToFile, selfCheck, WORKER };
