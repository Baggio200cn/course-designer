'use strict';
/**
 * electron-shim.js — 让 src/main/index.js 原样跑在 Node 服务里（Phase-11 W0，2026-08-23）
 *
 * 思路：业务（224 个 handler / 服务 / 本体 / 门禁）一行不动；只给 `require('electron')` 和
 *   `require('./database/db-simple')` 换替身：
 *   - ipcMain.handle → 收进 map，HTTP 路由按 channel 调用
 *   - app.getPath → 按当前用户（AsyncLocalStorage）返回每用户目录；启动期无用户 → _system
 *   - BrowserWindow → 假窗口：webContents.send 变成每用户 SSE 事件；离屏渲染/打印 PDF 在 W1 接 playwright
 *   - dialog → 不弹窗：保存对话框返回用户 downloads 下的路径；打开对话框返回"请用上传"提示
 *   - shell/Menu/protocol/net → no-op
 *   - DatabaseManager → Proxy：每次调用按当前用户解析到各自的 JSON 库（多租户）
 */
const Module = require('module');
const path = require('path');
const fs = require('fs');
const ctx = require('./context');

function noopProxy(base, name) {
  return new Proxy(base, { get(t, prop) { if (prop in t) { const v = t[prop]; return typeof v === 'function' ? v.bind(t) : v; } if (prop === 'then') return undefined; if (typeof prop === 'symbol') return undefined; return function noop() { return t; }; } });
}
const handlers = new Map();           // channel → fn(event, ...args)
const sseClients = new Map();         // userId → Set(res)
const dbPool = new Map();             // userId → real DatabaseManager
let RealDatabaseManager = null;
const pkg = (() => { try { return require(path.join(process.cwd(), 'package.json')); } catch (_) { return { version: '0.0.0' }; } })();

let eventSink = null;   // 批 3：Worker 进程里没有 SSE 客户端，事件改汇入 job_events（由 API 进程转推）
function setEventSink(fn) { eventSink = typeof fn === 'function' ? fn : null; }
function pushEvent(userId, channel, payload) {
  if (eventSink && eventSink(userId, channel, payload)) return;
  const set = sseClients.get(userId); if (!set) return;
  const line = `event: ${channel}\ndata: ${JSON.stringify(payload == null ? {} : payload)}\n\n`;
  for (const res of set) { try { res.write(line); } catch (_) { /* ignore */ } }
}

// ── 假 webContents / BrowserWindow ────────────────────────────────────────
class FakeWebContents {
  constructor() { this._h = new Map(); }
  send(channel, payload) { const u = ctx.currentUserId(); if (u) pushEvent(u, channel, payload); }
  on() { return this; } once() { return this; } removeListener() { return this; }
  openDevTools() {} toggleDevTools() {} reload() {} setWindowOpenHandler() {}
  // 主窗口（带 preload 的那个）只负责往浏览器推事件，不承担渲染；真正的出图走 browser-shim 的 playwright 窗口。
  async printToPDF() { throw new Error('内部错误：主窗口不支持 printToPDF（出图应创建不带 preload 的离屏窗口）'); }
  async executeJavaScript() { throw new Error('内部错误：主窗口不支持 executeJavaScript'); }
  async capturePage() { throw new Error('内部错误：主窗口不支持 capturePage'); }
  get session() { return { webRequest: { onBeforeSendHeaders() {} }, protocol: { handle() {} } }; }
}
class FakeBrowserWindow {
  constructor(opts = {}) { this.opts = opts; this.webContents = noopProxy(new FakeWebContents(), 'webContents'); this._destroyed = false; FakeBrowserWindow._all.push(this); return noopProxy(this, 'BrowserWindow'); }
  static getAllWindows() { return FakeBrowserWindow._all.filter((w) => !w._destroyed); }
  static getFocusedWindow() { return FakeBrowserWindow._all[0] || null; }
  loadURL() { return Promise.resolve(); } loadFile() { return Promise.resolve(); }
  on() { return this; } once() { return this; } show() {} hide() {} focus() {} restore() {} close() { this._destroyed = true; } destroy() { this._destroyed = true; }
  isDestroyed() { return this._destroyed; } isMinimized() { return false; } isVisible() { return true; }
  setMenu() {} setMenuBarVisibility() {} setTitle() {} maximize() {} getBounds() { return { width: 1280, height: 800 }; }
}
FakeBrowserWindow._all = [];

// ── BrowserWindow 分流工厂（Phase-11 W1，2026-08-23）────────────────────────
// 代码里的 BrowserWindow 有两种用途，必须分开顶：
//   ① 主窗口——index.js 用它往渲染层广播 v2:invalidate；判据：webPreferences.preload 存在。
//      → FakeBrowserWindow（send 转成本用户 SSE，不开真浏览器，零内存）
//   ② 离屏渲染窗口——页图合成 / 报告 PDF / SVG→PNG / 网页抓取；它们从不带 preload。
//      → PwBrowserWindow（playwright 驱动 chromium，带并发闸）
// 这条判据是查过全部 9 个调用点确认的，不是猜的：只有 index.js:1491 的主窗口传了 preload。
function isMainWindowOpts(opts) { return !!(opts && opts.webPreferences && opts.webPreferences.preload); }
function BrowserWindowShim(opts = {}) {
  if (isMainWindowOpts(opts)) return new FakeBrowserWindow(opts);
  const { PwBrowserWindow } = require('./browser-shim');
  return new PwBrowserWindow(opts);
}
// 广播只发给主窗口（渲染窗口没有渲染层监听者）
BrowserWindowShim.getAllWindows = () => FakeBrowserWindow.getAllWindows();
BrowserWindowShim.getFocusedWindow = () => FakeBrowserWindow.getFocusedWindow();
BrowserWindowShim.fromWebContents = () => FakeBrowserWindow.getFocusedWindow();
BrowserWindowShim.fromId = () => FakeBrowserWindow.getFocusedWindow();

// ── 假 app ────────────────────────────────────────────────────────────────
const fakeApp = {
  getPath(name) {
    const p = ctx.pathsForCurrent();
    if (name === 'userData') return p.userData;
    if (name === 'documents') return p.documents;
    if (name === 'downloads') return p.downloads;
    if (name === 'temp') return p.temp;
    if (name === 'home') return p.root;
    return p.root;
  },
  getVersion() { return pkg.version; }, getName() { return 'yuke-web'; }, getAppPath() { return process.cwd(); },
  isPackaged: false, disableHardwareAcceleration() {}, requestSingleInstanceLock() { return true; },
  whenReady() { return Promise.resolve(); }, on() { return this; }, once() { return this; }, quit() {}, exit() {},
  setAppUserModelId() {}, commandLine: { appendSwitch() {} },
};
const fakeDialog = {
  async showSaveDialog(win, opts = {}) {
    const base = path.basename(String(opts.defaultPath || 'export.bin'));
    const p = ctx.pathsForCurrent();
    return { canceled: false, filePath: path.join(p.downloads, base) };
  },
  async showOpenDialog() { return { canceled: true, filePaths: [] }; },
  async showMessageBox() { return { response: 0 }; },
  showErrorBox() {},
};
const fakeShell = { openPath: async () => '', showItemInFolder() {}, openExternal: async () => {}, trashItem: async () => {} };
const fakeIpcMain = { handle(channel, fn) { handlers.set(channel, fn); }, on() {}, removeHandler(c) { handlers.delete(c); } };
const fakeMenu = { setApplicationMenu() {}, buildFromTemplate() { return {}; } };
const fakeProtocol = { registerSchemesAsPrivileged() {}, handle() {}, registerFileProtocol() {} };
const fakeNet = { fetch: (...a) => globalThis.fetch(...a) };
const fakeClipboard = { writeText() {}, readText() { return ''; } };
const fakeNativeImage = { createFromPath() { return { toPNG() { return Buffer.alloc(0); } }; } };
const electronShim = { app: noopProxy(fakeApp, 'app'), BrowserWindow: BrowserWindowShim, Menu: noopProxy(fakeMenu, 'Menu'), ipcMain: fakeIpcMain, dialog: noopProxy(fakeDialog, 'dialog'), shell: noopProxy(fakeShell, 'shell'), protocol: noopProxy(fakeProtocol, 'protocol'), net: fakeNet, clipboard: noopProxy(fakeClipboard, 'clipboard'), nativeImage: noopProxy(fakeNativeImage, 'nativeImage'), session: noopProxy({ defaultSession: noopProxy({}, 'session') }, 'session'), screen: noopProxy({ getPrimaryDisplay() { return { workAreaSize: { width: 1440, height: 900 } }; } }, 'screen'), contextBridge: { exposeInMainWorld() {} }, ipcRenderer: { invoke: async () => null, on() {}, removeListener() {} } };

// ── DB 多租户代理 ─────────────────────────────────────────────────────────
function dbFor(userId) {
  const key = userId || '_system';
  if (!dbPool.has(key)) {
    // 构造期 app.getPath('userData') 已按用户返回 → 每用户一份 JSON 库
    const inst = ctx.runAs({ userId: key === '_system' ? null : key }, () => new RealDatabaseManager());
    dbPool.set(key, inst);
  }
  return dbPool.get(key);
}
class DbProxy {
  constructor() {
    return new Proxy(this, {
      get(_t, prop) {
        if (prop === '__isProxy') return true;
        const real = dbFor(ctx.currentUserId());
        const v = real[prop];
        return typeof v === 'function' ? v.bind(real) : v;
      },
      set(_t, prop, val) { dbFor(ctx.currentUserId())[prop] = val; return true; },
    });
  }
}

let installed = false;
function install() {
  if (installed) return api;
  installed = true;
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electronShim;
    if (/database[\\/]db-simple(\.js)?$/.test(request) || /[\\/]db-simple(\.js)?$/.test(request)) {
      if (!RealDatabaseManager) {
        if (process.env.YUKE_PG_URL) {
          // 批 1（2026-09-07 · 账本改造）：设了 YUKE_PG_URL 就用 Postgres 适配器（同名 async 方法；
          //   构造期 ctx.currentUserId() 即租户）。没设 → 仍是每用户一份 JSON 库（过渡期 / 本地）。
          const pgPath = path.join(__dirname, '..', 'main', 'database', 'db-pg.js');
          RealDatabaseManager = origLoad.call(this, pgPath, parent, isMain);
          console.log('[db] 后端：Postgres（' + String(process.env.YUKE_PG_URL).replace(/:\/\/[^@]*@/, '://***@') + '）');
        } else {
          // 用原始加载器拿到真类（它内部 require('electron') 也会拿到 shim → app.getPath 按用户）
          const resolved = Module._resolveFilename(request, parent, isMain);
          RealDatabaseManager = origLoad.call(this, resolved, parent, isMain);
        }
      }
      return DbProxy;
    }
    return origLoad.call(this, request, parent, isMain);
  };
  return api;
}

const api = { install, handlers, pushEvent, setEventSink, sseClients, dbFor, electronShim, FakeBrowserWindow, BrowserWindowShim, isMainWindowOpts, fakeApp };
module.exports = api;
