/*
 * cutout-worker.cjs — 隔离的"去背景"子进程 worker（2026-06-08·配图重平衡B 抠图对象模式）
 *
 * 为什么是独立进程：@imgly/background-removal-node 自带 sharp@0.32，与主进程 sharp@0.34
 *   原生二进制冲突（ERR_DLOPEN_FAILED）。主进程**绝不** require @imgly——只通过
 *   child_process 调用本 worker，让两个 sharp 各自待在不同进程里，互不污染。
 *
 * 用法：node scripts/cutout-worker.cjs <输入图路径> <输出PNG路径>
 *   成功 → 退出码 0，stdout 打印 "OK <ms>"；失败 → 退出码 1，stderr 打印原因。
 */
const fs = require('fs');
const path = require('path');

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

(async () => {
  const [, , inPath, outPath] = process.argv;
  if (!inPath || !outPath) { console.error('用法: cutout-worker <in> <out>'); process.exit(2); }
  if (!fs.existsSync(inPath)) { console.error('输入不存在: ' + inPath); process.exit(2); }

  const { removeBackground } = require('@imgly/background-removal-node');
  const t0 = Date.now();
  const buf = fs.readFileSync(inPath);
  const type = MIME[path.extname(inPath).toLowerCase()] || 'image/jpeg';
  const blob = new Blob([buf], { type });
  const resBlob = await removeBackground(blob);
  const outBuf = Buffer.from(await resBlob.arrayBuffer());
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, outBuf);
  process.stdout.write(`OK ${Date.now() - t0}`);
  process.exit(0);
})().catch((e) => { console.error(String(e && e.message || e).slice(0, 300)); process.exit(1); });
