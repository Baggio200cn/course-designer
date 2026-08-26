'use strict';
/**
 * browser-shim.js — 用 playwright-core 顶替 Electron 的离屏窗口（Phase-11 W1，2026-08-23）
 *
 * 为什么需要：驭课有 4 类活必须"把网页画出来"——页图合成（capturePage）、报告 PDF（printToPDF）、
 *   SVG→PNG、网页抓取（executeJavaScript）。桌面版靠 Electron 自带的隐藏窗口做；服务器上没有
 *   Electron，就没有"相机"。本文件就是那台相机的转接头：业务代码照旧喊 `new BrowserWindow()`
 *   → `win.webContents.capturePage()`，喊到的是这里的替身，背后是 playwright 驱动的 chromium。
 *   ⇒ media.handlers / report-export / svg-png.service / web-extractor 等 9 个业务文件一行不改。
 *
 * 三个关键设计（都是被真实代码逼出来的，不是想当然）：
 *
 * 1) **顺序保证**：Electron 的 `win.setContentSize(w,h)` 是同步的，业务代码不 await 它就直接
 *    `capturePage()`（media.handlers.js:122 就是这么写的）。playwright 对应的 setViewportSize
 *    是异步的 → 不做处理就会"还没改尺寸就拍照"。这里给每个窗口一条串行链 `_q`：所有操作按调用
 *    顺序入链，同步方法只是不返回 Promise，顺序照样保住。
 *
 * 2) **并发闸**：每个 chromium page 吃 200-300MB。2vCPU/4GB 的 ECS 上同时开十个必炸。
 *    RENDER_LIMIT（env YUKE_RENDER_CONCURRENCY，默认 2）是同时渲染的上限，超出的排队等，
 *    不是拒绝——老师看到的是"慢一点"，不是"失败"。等待超时（默认 120s）才报错。
 *
 * 3) **浏览器复用**：全局一个 browser 进程，每个窗口开独立 context（隔离 cookie/存储），
 *    context 关掉内存就回收。browser 空闲 IDLE_SHUTDOWN_MS 自动关，夜里没人用不占内存。
 *
 * 字体：Linux 上没有"微软雅黑/宋体/仿宋"（代码里出现 83/16/15 次）。**不改代码**，靠部署时的
 *   fontconfig 别名把它们映射到开源中文字体 → 见 scripts/deploy/99-yuke-cjk.conf
 *   （装机脚本会以 56-yuke-cjk.conf 之名装进 /etc/fonts/conf.d/——序号必须 <60，
 *     否则 generic 族 sans-serif 抢不过系统 60-latin.conf 里的 DejaVu）。
 */
const fs = require('fs');
const path = require('path');

const RENDER_LIMIT = Math.max(1, Number(process.env.YUKE_RENDER_CONCURRENCY) || 2);
const QUEUE_TIMEOUT_MS = Number(process.env.YUKE_RENDER_QUEUE_TIMEOUT_MS) || 120000;
const IDLE_SHUTDOWN_MS = Number(process.env.YUKE_RENDER_IDLE_MS) || 5 * 60 * 1000;

// ── 并发闸（信号量 + 排队） ────────────────────────────────────────────────
let active = 0;
let peak = 0;
const waiters = [];
function acquire() {
  return new Promise((resolve, reject) => {
    const grant = () => { active++; if (active > peak) peak = active; resolve(); };
    if (active < RENDER_LIMIT) return grant();
    const w = { grant, reject, timer: null };
    w.timer = setTimeout(() => {
      const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1);
      reject(new Error(`渲染排队超时（${Math.round(QUEUE_TIMEOUT_MS / 1000)}s）：当前有 ${active} 个任务在出图，请稍后重试`));
    }, QUEUE_TIMEOUT_MS);
    waiters.push(w);
  });
}
function release() {
  active = Math.max(0, active - 1);
  const w = waiters.shift();
  if (w) { clearTimeout(w.timer); w.grant(); }
}
function stats() { return { active, queued: waiters.length, peak, limit: RENDER_LIMIT }; }

// ── chromium 定位 ─────────────────────────────────────────────────────────
const CANDIDATES = [
  process.env.YUKE_CHROMIUM_PATH,
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
function findChromium() {
  for (const p of CANDIDATES) { try { if (fs.existsSync(p)) return p; } catch (_) { /* ignore */ } }
  // 兜底：playwright 自装的浏览器（PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright
  //   npx playwright install chromium → ~/.cache/ms-playwright/chromium-*/…）。
  //   snap 版 chromium 有沙箱怪癖（见 loadFile 注释），若将来还踩坑，装这个原生版即自动被选中。
  try {
    const os = require('os');
    for (const base of [path.join(os.homedir(), '.cache', 'ms-playwright'), '/root/.cache/ms-playwright']) {
      if (!fs.existsSync(base)) continue;
      const dirs = fs.readdirSync(base).filter((d) => d.startsWith('chromium')).sort().reverse();
      for (const d of dirs) {
        for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-win/chrome.exe']) {
          const c = path.join(base, d, rel);
          if (fs.existsSync(c)) return c;
        }
      }
    }
  } catch (_) { /* ignore */ }
  return null;
}

let browserPromise = null;
let idleTimer = null;
let openPages = 0;
function scheduleIdleShutdown() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    if (openPages > 0 || !browserPromise) return;
    const b = browserPromise; browserPromise = null;
    try { (await b).close(); console.log('[browser-shim] 空闲关闭 chromium'); } catch (_) { /* ignore */ }
  }, IDLE_SHUTDOWN_MS);
}
async function getBrowser() {
  if (!browserPromise) {
    const exe = findChromium();
    if (!exe) {
      throw new Error(
        '服务器未找到 chromium/chrome。Web 版的出图类环节（课件页图 / 报告 PDF / 信息图 / 网页抓取）需要它。\n'
        + '  Debian/Ubuntu：sudo apt install -y chromium fonts-noto-cjk fonts-noto-cjk-extra\n'
        + '  或设置环境变量 YUKE_CHROMIUM_PATH=/path/to/chrome'
      );
    }
    const { chromium } = require('playwright-core');
    browserPromise = chromium.launch({
      executablePath: exe,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
    });
    console.log(`[browser-shim] chromium = ${exe}（并发上限 ${RENDER_LIMIT}）`);
  }
  clearTimeout(idleTimer);
  return browserPromise;
}

/** NativeImage 替身：调用方只用到 toPNG / toDataURL / getSize / isEmpty */
function fakeNativeImage(buf, size) {
  return {
    toPNG: () => buf,
    toJPEG: () => buf,
    toBitmap: () => buf,
    toDataURL: () => `data:image/png;base64,${buf.toString('base64')}`,
    getSize: () => ({ ...size }),
    isEmpty: () => !buf || buf.length === 0,
  };
}

/** Electron printToPDF 选项 → playwright page.pdf 选项（单位/字段名都不同，逐条翻译） */
function toPdfOptions(o = {}) {
  const out = { printBackground: o.printBackground !== false };
  const ps = o.pageSize;
  if (typeof ps === 'string') out.format = ps;                                   // 'A4' / 'Letter'…
  else if (ps && typeof ps === 'object') {                                        // Electron 用微米
    out.width = `${(Number(ps.width) || 0) / 1000}mm`;
    out.height = `${(Number(ps.height) || 0) / 1000}mm`;
  } else out.format = 'A4';
  const m = o.margins;
  if (m && typeof m === 'object') {
    // Electron margins 是英寸（report-export.js 传 0.6）
    const inch = (v) => `${Number(v) || 0}in`;
    out.margin = { top: inch(m.top), bottom: inch(m.bottom), left: inch(m.left), right: inch(m.right) };
  }
  if (o.landscape) out.landscape = true;
  if (o.scale) out.scale = Number(o.scale);
  if (o.pageRanges) out.pageRanges = o.pageRanges;
  return out;
}

// ── 假 webContents ────────────────────────────────────────────────────────
class PwWebContents {
  constructor(win) { this.win = win; }
  get _page() { return this.win._page; }

  // 2026-08-27 F33（老师实测链接抓取炸）：web-extractor 渲染兜底层调 setUserAgent——
  //   playwright 页面级 UA 走 extraHTTPHeaders（对 document 请求生效，反爬场景够用）
  setUserAgent(ua) {
    return this.win._run(async (page) => {
      try { await page.setExtraHTTPHeaders({ 'User-Agent': String(ua || '') }); } catch (_) { /* UA 设不上不阻断抓取 */ }
    });
  }

  /**
   * Electron 的 executeJavaScript 语义：接受**任意脚本**（表达式 / 带分号 / 多语句），
   * 返回最后一个语句的完成值；返回 Promise 则自动 await。
   * 2026-08-25 生产实测修复（F8）：信息图链路（index.js 那份 renderHtmlToPngBuffer 副本）
   * 传的脚本末尾带分号「new Promise(...);」——原实现只包 (code) 按表达式求值，遇分号即
   * SyntaxError。现在先按表达式尝试（零开销主路径），语法错误再退回 eval 兜底——eval 的
   * 返回值恰好就是 Electron 的"最后语句完成值"语义；context 已 bypassCSP，eval 可用。
   */
  executeJavaScript(code) {
    const src = String(code).trim().replace(/;+\s*$/, '');
    return this.win._run(async (page) => {
      try {
        return await page.evaluate(`(${src})`);
      } catch (e) {
        if (/SyntaxError/.test(String(e && e.message))) {
          return await page.evaluate(`(() => eval(${JSON.stringify(src)}))()`);
        }
        throw e;
      }
    });
  }

  capturePage(rect) {
    return this.win._run(async (page) => {
      const opts = {};
      if (rect && Number(rect.width) > 0 && Number(rect.height) > 0) {
        opts.clip = { x: Number(rect.x) || 0, y: Number(rect.y) || 0, width: Number(rect.width), height: Number(rect.height) };
        // clip 超出 viewport 会被 chromium 裁掉 → 先把 viewport 撑到 clip 大小（Electron 的 rect 语义是"我要这么大"）
        const vp = page.viewportSize() || {};
        const needW = Math.ceil(opts.clip.x + opts.clip.width);
        const needH = Math.ceil(opts.clip.y + opts.clip.height);
        if ((vp.width || 0) < needW || (vp.height || 0) < needH) {
          await page.setViewportSize({ width: Math.max(vp.width || 0, needW), height: Math.max(vp.height || 0, needH) });
          await page.waitForTimeout(120);
        }
      } else {
        opts.fullPage = true;
      }
      const buf = await page.screenshot({ type: 'png', ...opts });
      const size = opts.clip ? { width: Math.round(opts.clip.width), height: Math.round(opts.clip.height) } : (page.viewportSize() || { width: 0, height: 0 });
      return fakeNativeImage(buf, size);
    });
  }

  printToPDF(options) { return this.win._run(async (page) => page.pdf(toPdfOptions(options))); }

  async insertCSS(css) { return this.win._run(async (page) => { await page.addStyleTag({ content: String(css || '') }); return ''; }); }
  send() { /* 离屏窗口没有渲染进程监听；真正的事件走 electron-shim 的 SSE */ }
  on() { return this; } once() { return this; } removeListener() { return this; } removeAllListeners() { return this; }
  setWindowOpenHandler() {} openDevTools() {} closeDevTools() {} reload() {}
  setAudioMuted() {} setZoomFactor() {}
  getURL() { return this.win._url || ''; }
  get session() { return { webRequest: { onBeforeSendHeaders() {} }, protocol: { handle() {} }, clearCache: async () => {} }; }
  isDestroyed() { return this.win._destroyed; }
  isLoading() { return false; }
}

// ── 假 BrowserWindow ──────────────────────────────────────────────────────
class PwBrowserWindow {
  constructor(opts = {}) {
    this.opts = opts || {};
    this._w = Math.max(1, Math.ceil(Number(this.opts.width) || 1200));
    this._h = Math.max(1, Math.ceil(Number(this.opts.height) || 800));
    this._destroyed = false;
    this._page = null;
    this._ctx = null;
    this._url = '';
    this._acquired = false;
    this._q = Promise.resolve();          // 串行链：保证 setContentSize → capturePage 的顺序
    this.webContents = new PwWebContents(this);
    PwBrowserWindow._all.push(this);
  }
  static getAllWindows() { return PwBrowserWindow._all.filter((w) => !w._destroyed); }
  static getFocusedWindow() { return PwBrowserWindow._all.find((w) => !w._destroyed) || null; }

  /** 所有操作入串行链；同步方法调用它但不返回 Promise，顺序依然保住 */
  _run(fn) {
    const next = this._q.then(async () => {
      if (this._destroyed) throw new Error('窗口已销毁');
      const page = await this._ensurePage();
      return fn(page);
    });
    this._q = next.catch(() => {});      // 链不因单步失败而断（失败由调用方各自拿到）
    return next;
  }

  async _ensurePage() {
    if (this._page) return this._page;
    if (!this._acquired) { await acquire(); this._acquired = true; }
    try {
      const browser = await getBrowser();
      this._ctx = await browser.newContext({
        viewport: { width: this._w, height: this._h },
        deviceScaleFactor: Number(this.opts.zoomFactor) || 1,
        bypassCSP: true,
        javaScriptEnabled: true,
      });
      this._page = await this._ctx.newPage();
      openPages++;
      if (this.opts.backgroundColor) {
        await this._page.addStyleTag({ content: `html{background:${this.opts.backgroundColor}}` }).catch(() => {});
      }
      return this._page;
    } catch (e) {
      if (this._acquired) { release(); this._acquired = false; }
      throw e;
    }
  }

  loadURL(url, opts = {}) {
    return this._run(async (page) => {
      this._url = String(url || '');
      // data:text/html 走 setContent（chromium 对超长 data: URL 有上限，报告 HTML 有十几 MB）
      const m = /^data:text\/html(?:;charset=[^,]*)?,/i.exec(this._url);
      if (m) {
        const body = this._url.slice(m[0].length);
        let html = body;
        try { html = decodeURIComponent(body); } catch (_) { /* 已是明文 */ }
        await page.setContent(html, { waitUntil: 'load', timeout: 60000 });
      } else {
        await page.goto(this._url, { waitUntil: opts.waitUntil || 'load', timeout: opts.timeout || 60000 });
      }
      return undefined;
    });
  }
  loadFile(file) {
    const abs = path.resolve(String(file || ''));
    this._url = 'file://' + abs.replace(/\\/g, '/');
    return this._run(async (page) => {
      // 2026-08-24 实机踩坑（Ubuntu 24.04 @ 115.190.155.2）：apt 装的 chromium 是 snap 封装，
      //   snap 沙箱看不见宿主 /tmp 和 /root → page.goto('file:///tmp/…') 直接 ERR_FILE_NOT_FOUND。
      //   （data: / http: 加载不受影响，所以页图合成、selfTest 都过，只有 loadFile 炸。）
      // 修法：Node 侧读文件 + setContent 喂给浏览器，彻底绕开浏览器的文件可见性。
      //   业务里 loadFile 的唯一输入是报告 PDF 的临时 HTML（report-export.js），
      //   它是自包含的（图片已 base64 内联），没有相对路径子资源 → 零副作用。
      const html = fs.readFileSync(abs, 'utf8');
      await page.setContent(html, { waitUntil: 'load', timeout: 120000 });
    });
  }

  setContentSize(w, h) { this._w = Math.max(1, Math.ceil(w)); this._h = Math.max(1, Math.ceil(h)); this._run(async (page) => { await page.setViewportSize({ width: this._w, height: this._h }); await page.waitForTimeout(80); }); }
  setSize(w, h) { this.setContentSize(w, h); }
  getSize() { return [this._w, this._h]; }
  getContentSize() { return [this._w, this._h]; }
  getBounds() { return { x: 0, y: 0, width: this._w, height: this._h }; }
  setBounds(b = {}) { if (b.width && b.height) this.setContentSize(b.width, b.height); }

  close() { this.destroy(); }
  /**
   * destroy — 槽位**同步**让出，浏览器上下文异步关。
   *
   * 2026-08-23 门禁 verify-render-shim 抓到的真问题：原来把 release() 挂在 this._q 链尾，
   *   destroy() 返回后计数仍是占用状态 → 排队的下一个任务要多等一个 context.close()（几十~几百 ms），
   *   并发压力大时会连锁滞后，stats() 也不准（>10 并发告警会误报）。
   * 信号量代表"正在渲染的任务数"；窗口一销毁就不会再有渲染操作，槽位当场该让出，
   *   context.close() 只是回收内存，放后台做。
   */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    const ctx = this._ctx; const hadPage = !!this._page;
    this._page = null; this._ctx = null;
    if (hadPage) openPages = Math.max(0, openPages - 1);
    if (this._acquired) { release(); this._acquired = false; }
    const closing = (async () => { try { if (ctx) await ctx.close(); } catch (_) { /* ignore */ } })();
    this._q = this._q.then(() => closing).catch(() => {});
    if (openPages === 0) scheduleIdleShutdown();
  }
  isDestroyed() { return this._destroyed; }

  on() { return this; } once() { return this; } removeListener() { return this; } removeAllListeners() { return this; }
  show() {} hide() {} focus() {} blur() {} restore() {} minimize() {} maximize() {} center() {}
  isMinimized() { return false; } isVisible() { return false; } isMaximized() { return false; }
  setMenu() {} setMenuBarVisibility() {} setTitle() {} setAlwaysOnTop() {} setIcon() {}
  setBackgroundColor() {} setOpacity() {} setResizable() {} setSkipTaskbar() {}
}
PwBrowserWindow._all = [];

/** 服务器自检：chromium 在不在、中文字体够不够（部署后跑一次，别等老师出图才发现豆腐块） */
async function selfTest() {
  const exe = findChromium();
  if (!exe) return { ok: false, error: '未找到 chromium', hint: 'apt install -y chromium fonts-noto-cjk' };
  const win = new PwBrowserWindow({ width: 400, height: 200, backgroundColor: '#ffffff' });
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
      '<body style="margin:0;background:#fff"><div id="t" style="font:24px \'Microsoft YaHei\',sans-serif">整洁代码之道 課程</div>'
      + '<div style="font:16px SimSun">宋体测试</div><div style="font:16px FangSong">仿宋测试</div><div style="font:16px Consolas">const x = 1;</div></body>'));
    const probe = await win.webContents.executeJavaScript(`(() => {
      const el = document.getElementById('t');
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), fonts: Array.from(document.fonts).length };
    })()`);
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 400, height: 200 });
    const png = img.toPNG();
    // 中文字形缺失时 chromium 画"豆腐块"，宽度会明显偏窄（每字≈24px 时 8 个字应 >150px）
    const cjkOk = probe && probe.w > 150;
    return { ok: true, chromium: exe, pngBytes: png.length, textWidth: probe && probe.w, cjkFontsOk: cjkOk, ...(cjkOk ? {} : { warn: '中文字形可能缺失（豆腐块），请装 fonts-noto-cjk 并应用 deploy/fonts/99-yuke-cjk.conf' }) };
  } finally { win.destroy(); }
}

async function shutdown() {
  clearTimeout(idleTimer);
  const b = browserPromise; browserPromise = null;
  if (b) { try { (await b).close(); } catch (_) { /* ignore */ } }
}

module.exports = { PwBrowserWindow, PwWebContents, findChromium, getBrowser, selfTest, shutdown, stats, toPdfOptions, fakeNativeImage, RENDER_LIMIT };
