'use strict';
/**
 * slide-composite.service.js — 服务器端课件页合成（2026-09-27 服务端托管化第二块）
 *
 * 合成代码只有一份：src/renderer/src/v2/slide-compositor.js（零 import 的纯绘图模块，页面端直接 import）。
 * 服务器端读它的源码、去掉 export 关键字，注入无头 Chrome（Web 版 browser-shim / 桌面版 Electron 隐藏窗口）
 * 执行同一个 compositeFromDataUrl——拿到 PNG data URL 后在 Node 侧落盘。
 * 并发受 browser-shim 的渲染闸（YUKE_RENDER_CONCURRENCY，默认 2）约束，超出排队不拒绝。
 */
const fs = require('fs');
const path = require('path');

const COMPOSITOR_SRC = path.join(__dirname, '../../renderer/src/v2/slide-compositor.js');
let cachedScript = null;

/** 合成模块源码 → 可在浏览器里直接执行的脚本（去 export；有 import 直接报错，防止有人往里加依赖） */
function compositorScript() {
  if (cachedScript) return cachedScript;
  const src = fs.readFileSync(COMPOSITOR_SRC, 'utf8');
  if (/^\s*import\s/m.test(src) || /\brequire\(/.test(src)) throw new Error('slide-compositor.js 不许 import / require（服务器端要把它原样注入浏览器执行）');
  cachedScript = src.replace(/^export (async function|function|const|let) /gm, '$1 ');
  if (!/async function compositeFromDataUrl\(/.test(cachedScript)) throw new Error('slide-compositor.js 缺 compositeFromDataUrl');
  return cachedScript;
}

function mimeOf(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

/** 页面里只需要合成用得到的字段（避免把整页大对象塞进脚本） */
function slimPage(p) {
  // 2026-10-01：imageSource / imagePath 供合成器认「流程图页」（标题条 + 整块流程图，不叠要点）
  const pick = ['id', 'title', 'subtitle', 'summary', 'kicker', 'keyContent', 'keyPoints', 'pageType', 'pageNumber', 'imageCaption', 'needImage', 'layoutType', 'imageSource', 'imagePath', 'diagram'];
  const out = {}; for (const k of pick) if (p && p[k] !== undefined) out[k] = p[k];
  return out;
}

/**
 * 合成一页：背景图文件 → 合成 PNG 文件路径（失败返回 ''，不抛——合成失败不影响配图本身）。
 * outDir 与页面端 v2:saveCompositeSlide 同一个目录（userData/generated-composites/<课程>）。
 */
async function compositeOnServer({ page, template, imagePath, outDir, BrowserWindow = null }) {
  if (!page || !page.id || !imagePath || !fs.existsSync(imagePath)) return '';
  let win = null;
  try {
    // Web / Worker：宿主适配层 host/electron 的 BrowserWindow 由 electron-shim 提供 = browser-shim 的无头 Chrome（桌面版 2026-09-29 已删）。
    //   拿不到窗口（纯 Node 环境）→ 只跳过合成，不能把已经成功的配图判成失败。门禁可注入 BrowserWindow。
    const Ctor = BrowserWindow || (() => { try { const e = require('../host/electron'); return e && typeof e === 'object' ? e.BrowserWindow : null; } catch (_) { return null; } })();
    if (typeof Ctor !== 'function') return '';
    const dataUrl = `data:${mimeOf(imagePath)};base64,${fs.readFileSync(imagePath).toString('base64')}`;
    win = new Ctor({ show: false, width: 1920, height: 1080, useContentSize: true, backgroundColor: '#ffffff', webPreferences: { sandbox: false, offscreen: false } });
    await win.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>'));
    const code = `(async () => {\n${compositorScript()}\n;return await compositeFromDataUrl(${JSON.stringify(slimPage(page))}, ${JSON.stringify(template || {})}, ${JSON.stringify(dataUrl)});\n})()`;
    const out = await win.webContents.executeJavaScript(code);
    if (typeof out !== 'string' || !/^data:image\/png;base64,/.test(out)) return '';
    fs.mkdirSync(outDir, { recursive: true });
    const safeId = String(page.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
    const fp = path.join(outDir, `composite-${safeId}-${Date.now()}.png`);
    fs.writeFileSync(fp, Buffer.from(out.replace(/^data:image\/png;base64,/, ''), 'base64'));
    return fp;
  } catch (e) {
    console.warn('[slide-composite] 服务器端合成失败（配图本身已成功）：' + (e && e.message));
    return '';
  } finally {
    try { if (win && !win.isDestroyed()) win.destroy(); } catch (_) { /* ignore */ }
  }
}

module.exports = { compositeOnServer, compositorScript, slimPage, COMPOSITOR_SRC };
