/**
 * verify-boot-hardening.js — Web 启动硬化防回归
 *
 * 2026-09-30 桌面版删除第 2 批改写（老师拍板①：不删门禁位，改写为 Web 启动硬化；H4 已知例外见 hard-constraints）。
 *   原 6 条断言守的是 Electron 桌面启动（GPU 白屏防御 / 单实例锁，v4.5.1 · 2026-07-14），桌面版已删，
 *   这些代码不复存在；现在守 Web 两个进程（API server.js / Worker worker.js）启动时真正会出事的地方：
 *
 *   ① server 数据根闸在加载业务之前：没 YUKE_DATA_ROOT 先拒绝启动，再 boot，最后才 listen；只听 127.0.0.1（前面有 Caddy）
 *   ② worker 没 YUKE_DATA_ROOT → 真 spawn，退出码 1、说清原因
 *   ③ worker 没 Postgres（YUKE_PG_URL）→ 真 spawn，退出码 1，且没走到"上岗"（JSON 账本没有任务表，不能领单）
 *   ④ index.js 共用初始化顺序：db → 迁移 → 服务/v2Runtime → 隐藏广播窗口 → registerAll
 *   ⑤ 真 boot（临时数据根 + pglite）：install() 同步返回时 handler 已注册、账本可用、恰好 1 个广播窗口，
 *      且广播窗口能把 v2:invalidate 推到本租户 SSE、推不到别的租户
 *   ⑥ 桌面启动段不回流：index.js 可执行代码里没有 whenReady 外壳 / 单实例锁 / GPU 开关 / 加载页面 / 协议 / 菜单 / setPath
 *
 * ②③⑤ 是真跑；①④⑥ 是源码顺序断言（server.js 真拒绝启动由 verify-web-server 真 spawn 覆盖，这里只守"先闸后 boot 后 listen"的顺序）。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/** 去掉整行注释，只看会执行的代码（注释里提到 whenReady 之类不算） */
const codeOnly = (src) => src.split('\n').map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l)).join('\n');

let pass = 0;
let fail = 0;
const ok = (msg) => { pass++; console.log('  ✓ ' + msg); };
const bad = (msg) => { fail++; console.log('  ✗ ' + msg); };
const check = (cond, msg) => (cond ? ok(msg) : bad(msg));

function spawnWorker(env) {
  const clean = { ...process.env };
  delete clean.YUKE_DATA_ROOT; delete clean.YUKE_PG_URL;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'src/server/worker.js')], { env: { ...clean, ...env }, encoding: 'utf8', timeout: 30000 });
  return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}

async function main() {
  console.log('═══ verify-boot-hardening · Web 启动硬化（API / Worker 两个进程）═══');

  // ── ① server.js：数据根闸 → boot → listen；只听回环 ────────────────────
  {
    const s = codeOnly(read('src/server/server.js'));
    const iGuard = s.search(/if \(!ctx\.DATA_ROOT_EXPLICIT\) \{/);
    const iExit = s.indexOf('process.exit(1)', iGuard);
    const iBoot = s.indexOf("require('./boot').install(");
    const iListen = s.search(/server\.listen\(/);
    check(iGuard > 0 && iExit > iGuard && iExit < iBoot && iBoot < iListen,
      `① server.js 顺序：缺 YUKE_DATA_ROOT 先 exit(1) → 再 boot（加载业务）→ 最后 listen（guard@${iGuard} exit@${iExit} boot@${iBoot} listen@${iListen}）`);
    check(/server\.listen\(PORT, '127\.0\.0\.1'/.test(s), '① server.js 只听 127.0.0.1（外网只能经 Caddy 进，不直接暴露 Node 端口）');
  }

  // ── ② worker.js 缺数据根 → 拒绝启动 ──────────────────────────────────
  {
    const r = spawnWorker({});
    check(r.code === 1 && /拒绝启动/.test(r.out) && /YUKE_DATA_ROOT/.test(r.out),
      `② worker 没有 YUKE_DATA_ROOT → 拒绝启动（退出码 ${r.code}，期望 1；提示点名 YUKE_DATA_ROOT）`);
  }

  // ── ③ worker.js 没 Postgres → 拒绝启动、不领单 ────────────────────────
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-boot-hard-w-'));
    const r = spawnWorker({ YUKE_DATA_ROOT: tmp });
    check(r.code === 1 && /YUKE_PG_URL/.test(r.out) && !/上岗/.test(r.out) && !/\[migrations\]/.test(r.out),
      `③ worker 有数据根但没 YUKE_PG_URL → 退出码 ${r.code}（期望 1），没加载业务、没"上岗"领单`);
    const w = codeOnly(read('src/server/worker.js'));
    const iPg = w.indexOf('if (!process.env.YUKE_PG_URL)');
    check(iPg > 0 && iPg < w.indexOf("require('./boot').install(") && iPg < w.indexOf('runWorkerLoop('),
      '③ worker.js 源码：Postgres 闸在 boot 与 runWorkerLoop 之前');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }

  // ── ④ index.js 共用初始化顺序 ─────────────────────────────────────────
  const idxCode = codeOnly(read('src/main/index.js').replace(/\r\n/g, '\n'));
  {
    const at = {
      db: idxCode.search(/\ndb = new DatabaseManager\(\);/),
      mig: idxCode.search(/runMigrations\(db,/),
      runtime: idxCode.search(/\nv2Runtime = createV2Runtime\(\{/),
      win: idxCode.search(/\ncreateBroadcastWindow\(\);/),
      reg: idxCode.search(/\nregisterAll\(ipcMain, getDeps\);/),
    };
    const seq = [at.db, at.mig, at.runtime, at.win, at.reg];
    check(seq.every((x) => x > 0) && seq.every((x, i) => i === 0 || x > seq[i - 1]),
      `④ index.js 初始化顺序 db → 迁移 → v2Runtime → 广播窗口 → registerAll（${Object.entries(at).map(([k, v]) => k + '@' + v).join(' ')}）`);
    check(/function createBroadcastWindow\(\) \{\s*return new BrowserWindow\(\{[\s\S]{0,200}?show: false,[\s\S]{0,200}?preload:/.test(idxCode),
      '④ 广播窗口 = new BrowserWindow({ show:false, webPreferences:{ preload } })（shim 按 preload 分流进广播名单）');
  }

  // ── ⑤ 真 boot：同步初始化 + 恰好 1 个广播窗口 + SSE 按租户推送 ─────────
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-boot-hard-'));
    process.env.YUKE_DATA_ROOT = tmp;
    if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
    const boot = require(path.join(ROOT, 'src/server/boot.js'));
    const shim = require(path.join(ROOT, 'src/server/electron-shim.js'));
    const ctx = require(path.join(ROOT, 'src/server/context.js'));
    const log = console.log; console.log = () => {};   // boot 的启动日志不刷屏
    let bootErr = null;
    try { boot.install({ adminCodes: new Set(['YK-BOOT-ADMIN']) }); } catch (e) { bootErr = e; }
    console.log = log;
    // 同步检查：install() 一返回就该全部就绪（不再有 whenReady 微任务延迟）
    const handlersNow = shim.handlers.size;
    const winsNow = shim.BrowserWindowShim.getAllWindows().length;
    check(!bootErr && handlersNow > 200, `⑤ boot.install() 同步返回时 handler 已全部注册（${handlersNow} 个${bootErr ? '；boot 抛错：' + bootErr.message : ''}）`);
    check(winsNow === 1, `⑤ 启动后广播名单里恰好 1 个隐藏广播窗口（实测 ${winsNow}；0 = v2:invalidate 推送静默消失，>1 = 重复推送）`);
    if (!bootErr) {
      const call = (userId, ch, ...args) => ctx.runAs({ userId }, () => shim.handlers.get(ch)({ sender: {} }, ...args));
      const ga = await call('YK-BOOT-A', 'notebook:getAll');
      check(ga && ga.success === true && Array.isArray(ga.data), `⑤ 启动后账本立即可用（notebook:getAll → ${JSON.stringify(ga).slice(0, 80)}）`);
      // 假 SSE 客户端：A、B 各挂一个
      const got = { 'YK-BOOT-A': [], 'YK-BOOT-B': [] };
      for (const u of Object.keys(got)) shim.sseClients.set(u, new Set([{ write: (line) => got[u].push(line) }]));
      const cr = await call('YK-BOOT-A', 'notebook:create', { name: '启动硬化·广播', totalHours: 4, hoursPerSession: 2 });
      const nbId = cr && cr.data && cr.data.id;
      got['YK-BOOT-A'].length = 0; got['YK-BOOT-B'].length = 0;
      await call('YK-BOOT-A', 'workflow:setStage', { notebookId: nbId, stage: 'schedule' });
      const aInv = got['YK-BOOT-A'].filter((l) => /^event: v2:invalidate\n/.test(l));
      check(Boolean(nbId) && aInv.some((l) => new RegExp('"notebookId":' + Number(nbId) + '\\b').test(l)),
        `⑤ 广播窗口 → shim → 本租户 SSE：A 收到带本课 notebookId 的 v2:invalidate（${aInv.length} 条）`);
      check(!got['YK-BOOT-B'].some((l) => /v2:invalidate/.test(l)), '⑤ 别的租户（B）收不到 A 的失效事件');
      for (const u of Object.keys(got)) shim.sseClients.delete(u);
    }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* pglite 句柄未释放时留给系统清 */ }
  }

  // ── ⑥ 桌面启动段不回流 ────────────────────────────────────────────────
  {
    const banned = [
      ['whenReady 外壳', /\bwhenReady\s*\(/],
      ['单实例锁', /requestSingleInstanceLock|second-instance/],
      ['GPU 开关', /disableHardwareAcceleration/],
      // renderHtmlToPngBuffer 的离屏窗口 loadURL(`data:text/html…`) 是出图，不算"加载页面"
      ['加载页面', /\.loadURL\((?!\s*`data:)|\.loadFile\(|DEV_SERVER_URL|dist\/renderer/],
      ['自定义协议', /\bprotocol\.|registerSchemesAsPrivileged/],
      ['菜单 / 快捷键', /\bMenu\.|before-input-event|toggleDevTools/],
      ['桌面生命周期', /window-all-closed|app\.on\('activate'|app\.setName\(|app\.setPath\(/],
    ];
    const hits = banned.filter(([, re]) => re.test(idxCode)).map(([n]) => n);
    check(hits.length === 0, `⑥ index.js 可执行代码里没有桌面启动段（whenReady / 单实例锁 / GPU / 加载页面 / 协议 / 菜单 / 生命周期）${hits.length ? '——回流：' + hits.join('、') : ''}`);
    // 2026-09-30 第 3 批：electron 包已卸载，index.js 改经宿主适配层 host/electron 取（改写不删）
    check(/^const \{ app, BrowserWindow, ipcMain \} = require\('\.\/host\/electron'\);$/m.test(idxCode),
      "⑥ index.js 只从宿主适配层 host/electron 取 app / BrowserWindow / ipcMain（shim 真实现的三样）");
  }

  console.log(`═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('  ✗ 门禁自身异常：' + (e && e.stack || e)); process.exit(1); });
