/**
 * _invoke.js — 进程内调用已注册 IPC handler（v4.8 第②批 · 2026-09-06）
 *
 * 用途：服务端"自动铺路"任务要按顺序跑 生成进度表 → 确认 → 每节教学设计 → 批量确认 → 每节课件 → …
 * 这些逻辑全在各 *.handlers.js 里，唯一实现。不复制逻辑、不绕过校验，就从注册表里把同一个函数拿出来调。
 *
 * 双运行时同源：Electron 的 ipcMain 和 server 的 fakeIpcMain 都经 _registry.registerAll 注册，
 * 这里包一层把 channel → fn 记下来即可，两边行为一致。
 *
 * 单独成文件而不放在 _registry.js：autopath.handlers 需要 require 它，而 _registry 又 require autopath.handlers，
 * 放一起会形成循环 require（拿到半初始化的 exports）。
 */
const HANDLERS = new Map();

function wrapIpcMain(ipcMain) {
  return {
    handle(channel, fn) { HANDLERS.set(channel, fn); return ipcMain.handle(channel, fn); },
    on(...args) { return ipcMain.on ? ipcMain.on(...args) : undefined; },
    removeHandler(channel) { HANDLERS.delete(channel); return ipcMain.removeHandler ? ipcMain.removeHandler(channel) : undefined; },
  };
}

/** 进程内调用：与前端经 IPC 调过来走同一个函数、同一套校验 */
async function invokeHandler(channel, ...args) {
  const fn = HANDLERS.get(channel);
  if (typeof fn !== 'function') throw new Error(`[invokeHandler] 未注册的 channel：${channel}`);
  const fakeEvent = { sender: null, __internal: true, channel };
  return fn(fakeEvent, ...args);
}

/** 带事件（含 __job）调同一批 handler：整节单里的子步骤把进度 / 断点写进同一张单 */
async function invokeHandlerWithEvent(channel, event, ...args) {
  const fn = HANDLERS.get(channel);
  if (typeof fn !== 'function') throw new Error(`[invokeHandler] 未注册的 channel：${channel}`);
  return fn({ sender: null, __internal: true, channel, ...(event && event.__job ? { __job: event.__job } : {}) }, ...args);
}

function hasHandler(channel) { return HANDLERS.has(channel); }

module.exports = { wrapIpcMain, invokeHandler, invokeHandlerWithEvent, hasHandler, HANDLERS };
