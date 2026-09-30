'use strict';
/**
 * host/electron.js — 宿主适配层：src/main 业务代码取"Electron 形状 API"的唯一入口
 *   （2026-09-30 桌面版删除第 3 批，老师 2026-09-29 拍板②：卸载 electron / electron-builder）
 *
 * 为什么要有它：
 *   业务代码（handler / 服务 / 账本）一直写 `const { dialog } = require('electron')`。
 *   - Web 运行时（server.js / worker.js 经 boot.js）：electron-shim 原先在 Module._load 里拦下 'electron' 这个名字，换成替身；
 *   - 纯 node 跑的门禁脚本：没装 shim，靠"node_modules 里装着 electron 包，require 只返回一个路径字符串"蒙混过关。
 *   卸掉 electron 包之后第二条会直接 MODULE_NOT_FOUND。所以把 22+ 个 require 点收口到这里：
 *   - 装了宿主（electron-shim.install() 调 __setHost 注册 electronShim）→ 返回宿主上的同名成员；
 *   - 没装宿主（纯 node 脚本 / 门禁）→ 空桩：任何成员都是 undefined——与"装着 electron 包时拿到路径字符串"的旧行为逐字等价
 *     （`const { app } = …` 得 undefined；`….app.isPackaged` 抛 TypeError，被原有 try/catch 接住）。
 *
 * 宿主存在 globalThis 的一个 Symbol 上，而不是本模块的局部变量：个别门禁会清 require.cache 重新加载业务模块，
 *   局部变量会随模块实例丢失，全局槽不会。
 * 取值时机与旧写法一致：模块顶层解构 = 加载那一刻取；函数内 require(...).x = 调用那一刻取。
 *
 * 规矩（verify-render-shim【E】守）：src/ 与 scripts/ 里除本文件外禁止再直接 require 'electron'
 *   （src/preload/index.js 除外——它不在 node 里跑，由 server.js 按文本包成浏览器桥）。
 */
const HOST_KEY = Symbol.for('yuke.electronHost');
const EMPTY = Object.freeze({});

function currentHost() {
  const h = globalThis[HOST_KEY];
  return h && typeof h === 'object' ? h : EMPTY;
}
/** 注册宿主实现（electron-shim.install() 调用；门禁可注入自己的替身）。传 null 撤销。 */
function __setHost(impl) { globalThis[HOST_KEY] = impl && typeof impl === 'object' ? impl : null; }
/** 当前是否有宿主（门禁断言用）。 */
function __hasHost() { return currentHost() !== EMPTY; }

module.exports = new Proxy({}, {
  get(_t, prop) {
    if (prop === '__setHost') return __setHost;
    if (prop === '__hasHost') return __hasHost;
    if (typeof prop === 'symbol') return undefined;
    return currentHost()[prop];
  },
  has(_t, prop) { return prop in currentHost(); },
});
