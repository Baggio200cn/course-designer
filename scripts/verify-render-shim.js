#!/usr/bin/env node
'use strict';
/**
 * verify-render-shim.js — Web 版离屏渲染替身门禁（Phase-11 W1，2026-08-23）
 *
 * 守什么：桌面版靠 Electron 隐藏窗口出图（页图 / 报告 PDF / SVG→PNG / 网页抓取）；
 *   Web 版换成 playwright 驱动 chromium。**换了相机就必须重新对焦**——本门禁真的渲染、
 *   真的截图、真的打印 PDF，不 mock 任何一步（H9）。
 *
 * 两类断言：
 *   A. 纯函数（任何机器都跑）：参数翻译、主/渲染窗口分流判据、并发闸计数
 *   B. 真实渲染（需要本机有 chrome/chromium）：SVG→PNG、页图撑高、PDF、并发排队、中文不豆腐块
 *      找不到浏览器时 B 组跳过并显著提示——**跳过不等于通过**，服务器上必须补跑。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0, skip = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } }
function skipped(msg) { skip++; console.log('  ○ 跳过：', msg); }

const shim = require(path.join(ROOT, 'src/server/electron-shim'));
const bs = require(path.join(ROOT, 'src/server/browser-shim'));

async function main() {
  console.log('═══ verify-render-shim · Web 版出图替身 ═══\n');
  // 【E】的"未装宿主"半场必须在任何 shim.install() 之前取证（B 组会 install）
  const hostAdapter = require(path.join(ROOT, 'src/main/host/electron'));
  const preInstall = { hasHost: hostAdapter.__hasHost(), app: hostAdapter.app, dialog: hostAdapter.dialog, BrowserWindow: hostAdapter.BrowserWindow, net: hostAdapter.net };
  let preAppThrows = false; try { void hostAdapter.app.isPackaged; } catch (_) { preAppThrows = true; }

  // ── A1. printToPDF 参数翻译（Electron 和 playwright 字段名/单位都不同）──────
  console.log('【A1】Electron printToPDF 选项 → playwright page.pdf 选项');
  const p1 = bs.toPdfOptions({ pageSize: 'A4', printBackground: true, margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
  ok(p1.format === 'A4', 'pageSize:"A4" → format:"A4"');
  ok(p1.printBackground === true, 'printBackground 透传');
  ok(p1.margin && p1.margin.top === '0.6in', 'margins 数字按英寸翻译（report-export.js 传的就是 0.6 英寸）');
  const p2 = bs.toPdfOptions({ pageSize: { width: 210000, height: 297000 } });
  ok(p2.width === '210mm' && p2.height === '297mm', 'pageSize 对象按微米→毫米换算');
  const p3 = bs.toPdfOptions({});
  ok(p3.format === 'A4' && p3.printBackground === true, '空选项有合理默认（A4 + 打印背景）');

  // ── A2. 主窗口 / 渲染窗口分流判据 ──────────────────────────────────────
  console.log('\n【A2】BrowserWindow 分流：带 preload = 主窗口（SSE），不带 = 离屏渲染（playwright）');
  ok(shim.isMainWindowOpts({ webPreferences: { preload: '/x/preload.js' } }) === true, '带 preload → 判为主窗口');
  ok(shim.isMainWindowOpts({ show: false, width: 800, webPreferences: { sandbox: false, offscreen: false } }) === false, 'media.handlers 的参数 → 判为渲染窗口');
  ok(shim.isMainWindowOpts({ show: false, width: 600, webPreferences: { offscreen: true, sandbox: true } }) === false, 'svg-png.service 的参数 → 判为渲染窗口');
  ok(shim.isMainWindowOpts({}) === false, '空参数 → 渲染窗口（保守：主窗口一定显式传 preload）');
  // 真实校验：仓库里带 preload 的 BrowserWindow 只有主窗口那一处
  const idx = fs.readFileSync(path.join(ROOT, 'src/main/index.js'), 'utf8');
  const preloadWins = (idx.match(/new BrowserWindow\(\{[\s\S]{0,600}?preload/g) || []).length;
  ok(preloadWins === 1, `index.js 中带 preload 的 BrowserWindow 恰好 1 处（实测 ${preloadWins}）——分流判据成立的前提`);

  const mainWin = shim.BrowserWindowShim({ webPreferences: { preload: '/x/p.js' } });
  ok(typeof mainWin.webContents.send === 'function' && shim.BrowserWindowShim.getAllWindows().length >= 1, '主窗口进入广播名单（v2:invalidate 靠它推 SSE）');
  const beforeCount = shim.BrowserWindowShim.getAllWindows().length;
  const rndWin = shim.BrowserWindowShim({ show: false, width: 100, height: 100 });
  ok(shim.BrowserWindowShim.getAllWindows().length === beforeCount, '渲染窗口不进广播名单（没有渲染层监听者）');
  ok(rndWin instanceof bs.PwBrowserWindow, '渲染窗口是 playwright 实例');
  rndWin.destroy(); mainWin.destroy();

  // ── A3. 并发闸计数 ────────────────────────────────────────────────────
  console.log('\n【A3】并发闸（每个 chromium page 吃 200-300MB，2vCPU/4GB 上必须排队）');
  const st = bs.stats();
  ok(st.limit >= 1 && st.limit === bs.RENDER_LIMIT, `并发上限 = ${st.limit}（env YUKE_RENDER_CONCURRENCY 可调）`);
  ok(st.active === 0 && st.queued === 0, '起始无占用');

  // ── B. 真实渲染 ───────────────────────────────────────────────────────
  console.log('\n【B】真实渲染（不 mock：真开浏览器、真截图、真打印）');
  const exe = bs.findChromium();
  if (!exe) {
    skipped('本机没有 chrome/chromium → B 组全部跳过。⚠ 服务器部署后必须补跑本门禁，否则出图能力未经验证');
    console.log('     安装：sudo bash scripts/deploy/install-server.sh');
  } else {
    console.log(`  （chromium = ${exe}）`);
    shim.install();   // 向宿主适配层 host/electron 注册替身，业务代码才能拿到（2026-09-30 第 3 批：不再劫持 electron 包名）
    const { BrowserWindow } = require(path.join(ROOT, 'src/main/host/electron'));
    const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-render-verify-'));
    try {
      // B1 自检：中文字形在不在
      const self = await bs.selfTest();
      ok(self.ok === true, `selfTest 通过（png ${self.pngBytes} 字节）`);
      ok(self.cjkFontsOk === true, `中文字形正常（8 字宽 ${self.textWidth}px，豆腐块会明显偏窄）${self.warn ? ' ⚠ ' + self.warn : ''}`);

      // B2 真实业务函数：svg-png.service（信息图/知识图谱走这条）
      const { renderSvgToPngBuffer } = require(path.join(ROOT, 'src/main/services/svg-png.service'));
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" viewBox="0 0 600 200">'
        + '<rect width="600" height="200" fill="#fff"/>'
        + '<text x="30" y="80" font-size="30" font-family="Microsoft YaHei" fill="#111">整洁代码之道 · 命名的艺术</text>'
        + '<text x="30" y="140" font-size="18" font-family="Consolas" fill="#0a6">const clean = (x) =&gt; x.trim();</text></svg>';
      const png = await renderSvgToPngBuffer(svg);
      ok(Buffer.isBuffer(png) && png.length > 1000, `svg-png.service 出 PNG（${png.length} 字节，真实业务函数未改一行）`);
      ok(png.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG 文件头正确');

      // B3 页图合成：故意不 await setContentSize（media.handlers.js:122 就是这么写的）
      const win = new BrowserWindow({ show: false, width: 800, height: 200, useContentSize: true, backgroundColor: '#ffffff', webPreferences: { sandbox: false, offscreen: false } });
      await win.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent(
        '<body style="margin:0;font:20px \'Microsoft YaHei\',sans-serif"><div style="height:900px;padding:20px">第一节 命名的艺术</div></body>'));
      const size = await win.webContents.executeJavaScript(
        'new Promise((resolve)=>{const w=document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve();'
        + 'w.then(()=>setTimeout(()=>resolve({width:Math.ceil(document.documentElement.scrollWidth),height:Math.ceil(document.documentElement.scrollHeight)}),200))})');
      ok(size && size.height > 800, `executeJavaScript 拿到撑开后的内容高度 ${size && size.height}px（>800，说明真渲染了）`);
      win.setContentSize(size.width, size.height);            // ← 同步调用，不 await
      const img = await win.webContents.capturePage({ x: 0, y: 0, width: size.width, height: size.height });
      const buf = img.toPNG();
      ok(img.getSize().height === size.height, `串行链生效：不 await setContentSize，capturePage 仍按新尺寸 ${img.getSize().width}x${img.getSize().height} 出图`);
      ok(buf.length > 1000, `页图 PNG ${buf.length} 字节`);
      ok(typeof img.toDataURL() === 'string' && img.toDataURL().startsWith('data:image/png;base64,'), 'NativeImage 替身的 toDataURL 可用');
      // F8（2026-08-25 生产实测）：executeJavaScript 须兼容 Electron 完整语义——
      //   信息图链路传的脚本末尾带分号，多语句脚本要返回完成值，表达式路径不回归
      const semi = await win.webContents.executeJavaScript('new Promise((r) => r({ h: 1 }));');
      ok(semi && semi.h === 1, 'executeJavaScript：末尾带分号的 Promise 脚本可执行（信息图同款）');
      const multi = await win.webContents.executeJavaScript('const a1 = 40; const b1 = 2; a1 + b1;');
      ok(multi === 42, 'executeJavaScript：多语句脚本返回完成值（Electron 语义）');
      win.destroy();

      // B4 报告 PDF（report-export.js 同款：loadFile + printToPDF）
      const tmpHtml = path.join(OUT, 'r.html');
      fs.writeFileSync(tmpHtml, '<!doctype html><meta charset="utf-8"><body style="font:16px \'Microsoft YaHei\'"><h1>教学实施报告</h1><p>整洁代码之道 · 8 学时</p></body>', 'utf-8');
      const win2 = new BrowserWindow({ show: false, width: 1024, height: 1448, webPreferences: { sandbox: false, offscreen: false } });
      await win2.loadFile(tmpHtml);
      const pdf = await win2.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
      ok(Buffer.isBuffer(pdf) && pdf.slice(0, 5).toString() === '%PDF-', `printToPDF 出真 PDF（${pdf.length} 字节，%PDF- 文件头）`);
      win2.destroy();

      // B5 并发闸：同时提交 5 个，峰值不得超上限
      const before = bs.stats().peak;
      const jobs = Array.from({ length: 5 }, (_, i) => (async () => {
        const w = new BrowserWindow({ show: false, width: 200, height: 100 });
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="font:14px sans-serif">任务 ${i} 中文</body>`));
        const im = await w.webContents.capturePage({ x: 0, y: 0, width: 200, height: 100 });
        const b = im.toPNG(); w.destroy(); return b.length;
      })());
      const results = await Promise.all(jobs);
      const after = bs.stats();
      ok(results.length === 5 && results.every((n) => n > 200), '5 个并发渲染任务全部成功（排队不丢单）');
      ok(after.peak <= bs.RENDER_LIMIT, `渲染峰值 ${after.peak} ≤ 上限 ${bs.RENDER_LIMIT}（内存不会被打爆）`);
      ok(after.active === 0 && after.queued === 0, '任务做完并发计数归零（没有泄漏）');
      void before;
    } finally {
      await bs.shutdown();
      try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
  }

  // ── C. 无浏览器时的报错必须给出办法（老师/运维看得懂）──────────────────
  console.log('\n【C】缺 chromium 时的报错文案');
  const src = fs.readFileSync(path.join(ROOT, 'src/server/browser-shim.js'), 'utf8');
  ok(src.includes('apt install -y chromium'), '报错里带 apt 安装命令');
  ok(src.includes('YUKE_CHROMIUM_PATH'), '报错里说明可用环境变量指定路径');
  ok(src.includes('fonts-noto-cjk'), '报错里带中文字体包名');

  // ── D. 字体别名配置完整性 ─────────────────────────────────────────────
  console.log('\n【D】字体别名（代码里写死的 Windows 字体名必须都有着落）');
  const conf = fs.readFileSync(path.join(ROOT, 'scripts/deploy/99-yuke-cjk.conf'), 'utf8');
  for (const f of ['Microsoft YaHei', 'SimSun', 'FangSong', 'Consolas', 'SimHei', 'KaiTi', 'PingFang SC']) {
    ok(conf.includes(`<string>${f}</string>`), `${f} 有别名映射`);
  }
  ok(/sans-serif[\s\S]*Noto Sans CJK SC/.test(conf), 'sans-serif 兜底到中文字体（否则 font-family:sans-serif 出豆腐块）');
  // 代码里实际用到的字体名，必须都在配置里（防止以后新增字体名漏配）
  const usedFonts = new Set();
  for (const dir of ['src/main/export', 'src/main/services', 'src/main/ipc']) {
    const d = path.join(ROOT, dir);
    if (!fs.existsSync(d)) continue;
    for (const file of fs.readdirSync(d)) {
      if (!file.endsWith('.js')) continue;
      const t = fs.readFileSync(path.join(d, file), 'utf8');
      for (const m of t.matchAll(/(Microsoft YaHei|SimSun|SimHei|FangSong|KaiTi|Consolas|Courier New|PingFang SC)/g)) usedFonts.add(m[1]);
    }
  }
  const missing = [...usedFonts].filter((f) => !conf.includes(`<string>${f}</string>`));
  ok(missing.length === 0, `代码中用到的 ${usedFonts.size} 种字体全部有映射${missing.length ? '（缺：' + missing.join('、') + '）' : ''}`);

  // ── E. 宿主适配层（2026-09-30 桌面版删除第 3 批：electron / electron-builder 已卸载）────────
  //   业务代码一律经 src/main/host/electron.js 取 app / BrowserWindow / dialog / shell / net / ipcMain；
  //   Web 运行时由 electron-shim.install() 注册宿主；纯 node 门禁拿到空桩（成员全 undefined，与旧"包路径字符串"行为等价）。
  console.log('\n【E】宿主适配层：业务代码不直接 require electron 包');
  ok(preInstall.hasHost === false && preInstall.app === undefined && preInstall.dialog === undefined && preInstall.BrowserWindow === undefined && preInstall.net === undefined,
    '未装宿主（纯 node 门禁）→ 适配层是空桩：app / dialog / BrowserWindow / net 全为 undefined，不抛 MODULE_NOT_FOUND');
  ok(preAppThrows, '空桩上取 app.isPackaged 抛 TypeError（db-simple / db-pg 的 strict 判定靠原有 try/catch 回落到 env，行为不变）');
  shim.install();
  ok(hostAdapter.__hasHost() === true && hostAdapter.BrowserWindow === shim.BrowserWindowShim && hostAdapter.dialog === shim.electronShim.dialog
    && hostAdapter.ipcMain === shim.electronShim.ipcMain && hostAdapter.app === shim.electronShim.app,
    'shim.install() 后适配层返回 shim 的 BrowserWindow（分流工厂）/ dialog / ipcMain / app——Web 运行时业务代码拿到的是替身');
  ok(hostAdapter.app.isPackaged === false, '经适配层取到 app.isPackaged === false（strict-write 依赖，勿动）');
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const allDeps = Object.assign({}, pkgJson.dependencies || {}, pkgJson.devDependencies || {}, pkgJson.optionalDependencies || {});
  ok(!('electron' in allDeps) && !('electron-builder' in allDeps), 'package.json 不再声明 electron / electron-builder（H8：老师 2026-09-29 批准卸载）');
  let resolvable = null; try { resolvable = require.resolve('electr' + 'on'); } catch (_) { resolvable = null; }
  ok(resolvable === null, `node_modules 里没有 electron 包（require.resolve 应失败${resolvable ? '；实测解析到 ' + resolvable + '——跑 npm ci / npm prune' : ''}）`);
  let bareThrows = false; try { require('electr' + 'on'); } catch (e) { bareThrows = !!e && e.code === 'MODULE_NOT_FOUND'; }
  ok(bareThrows, '装了 shim 后直接 require 包名仍 MODULE_NOT_FOUND（shim 不再劫持包名：漏网代码当场暴露，而不是静默拿到替身）');
  // 防回归：src/ 与 scripts/ 里除适配层外禁止直接 require electron 包
  //   （preload 例外：它不在 node 里跑，server.js 按文本把它包成浏览器桥）
  const BARE = /\brequire\(\s*['"`]electron['"`]\s*\)|\bfrom\s+['"]electron['"]|\bimport\(\s*['"]electron['"]\s*\)/;
  const ALLOW = new Set(['src/main/host/electron.js', 'src/preload/index.js']);
  const offenders = [];
  const walk = (rel) => {
    for (const ent of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const r = rel + '/' + ent.name;
      if (ent.isDirectory()) { if (ent.name !== 'node_modules' && !ent.name.startsWith('.')) walk(r); continue; }
      if (!/\.(c|m)?jsx?$/.test(ent.name) || ALLOW.has(r)) continue;
      fs.readFileSync(path.join(ROOT, r), 'utf8').split(/\r?\n/).forEach((ln, i) => { if (BARE.test(ln)) offenders.push(`${r}:${i + 1}`); });
    }
  };
  walk('src'); walk('scripts');
  ok(offenders.length === 0, `src/ 与 scripts/ 里除 host/electron.js、preload 外没有直接 require electron 包${offenders.length ? '——违规：' + offenders.slice(0, 8).join('、') : ''}（新代码请 require 宿主适配层）`);
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload/index.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(ROOT, 'src/server/server.js'), 'utf8');
  ok(BARE.test(preloadSrc) && /n===['"]electron['"]/.test(serverSrc), 'preload 例外成立的前提：server.js 的浏览器桥按文本接管 preload 里的 electron 取用（preload 从不在 node 里 require）');

  console.log(`\n[verify-render-shim] ${pass} 过 / ${fail} 败 / ${skip} 跳过`);
  if (skip) console.log('⚠ 有跳过项：服务器部署后必须补跑一次，跳过不等于通过');
  if (fail) process.exit(1);
}
main().catch((e) => { console.error('门禁自身异常：', e); process.exit(1); });
