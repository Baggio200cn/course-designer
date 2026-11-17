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

// 2026-09-11 商用计量：Web 版在 boot 里装 global.__yukeMeter（学校额度池 · 按节 Credit，见 src/server/credit.js）。
//   这里是全部 handler 的唯一注册口——前端直调、Worker 领单、批量 / 目标直达里的 invokeHandler 子步骤都经过它。
//   桌面版没有这个全局 → 原样调用，零影响。
function metered(channel, fn) {
  return function yukeMetered(event, ...args) {
    const m = global.__yukeMeter;
    return m && m.watches(channel) ? m.run(channel, event, args, fn) : fn(event, ...args);
  };
}

function wrapIpcMain(ipcMain) {
  return {
    handle(channel, fn) { const w = metered(channel, fn); HANDLERS.set(channel, w); return ipcMain.handle(channel, w); },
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
  const internal = event?.__internal === true;
  return fn({
    sender: null, __internal: true, channel,
    ...(event && event.__job ? { __job: event.__job } : {}),
    ...(internal && channel === 'v2:generateDesign' && event.cwcAcceptanceCandidate === true
      ? { cwcAcceptanceCandidate: true } : {}),
    ...(internal && channel === 'v2:pptLessonBatchStep' && event.cwcDesignPin
      ? { cwcDesignPin: event.cwcDesignPin } : {}),
    ...(internal && channel === 'v2:confirmPptStage' && event.cwcReviewedPptScope
      ? { cwcReviewedPptScope: event.cwcReviewedPptScope } : {}),
  }, ...args);
}

function hasHandler(channel) { return HANDLERS.has(channel); }

module.exports = { wrapIpcMain, invokeHandler, invokeHandlerWithEvent, hasHandler, HANDLERS };
