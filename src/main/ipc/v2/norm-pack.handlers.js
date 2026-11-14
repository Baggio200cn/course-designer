'use strict';
/**
 * norm-pack.handlers.js — 学校规范包：开课选包 / 升级（2026-09-30 课程会话重构 C3 · 方案 §2.4）
 *
 * 通道（经 _registry 注册，守 H2；全部秒级读写、零 AI——gen-job-channels EXCLUDE）：
 *   v2:normPackList    { notebookId? }             → { packs: [{ id, version, name, description, teachingMode, builtin, extraRulesCount, … }] }
 *                                                     服务器按当前账号的管理员授权成员关系、公开或账号授权列包；课程学校名和已绑定快照不授予新版访问权。
 *                                                     桌面离线模式保留原本地可见性；服务器采用规则还会在事务内重新核对成员权限。
 *   v2:normPackApply / Upgrade 保留旧通道名，但同样必须携带预览所得的 version + receipt。
 *   未预览的旧客户端只返回 RULE_REVIEW_REQUIRED，不写课程；升级锁定老师看过的版本，不追随 latest。
 * 平台管理员新建包 / 新版本走 HTTP /api/admin/norm-packs（src/server/server.js，同 /api/admin/* 鉴权）。
 * 存取实现：services/norm-pack-store.service.js（本文件只做参数检查与出错形状）。
 */
const store = require('../../services/norm-pack-store.service');
const review = require('../../services/norm-pack-review.service');
const access = require('../../services/norm-pack-access.service');
const { slimNotebook } = require('../../services/notebook-slim.service');

const nbIdOf = (p) => { const n = Number(p && p.notebookId); return Number.isFinite(n) && n > 0 ? n : 0; };
/** 当前租户（与 db-pg.resolveTenant 同口径） */
function tenantNow() {
  try { const u = require('../../../server/context').currentUserId(); if (u) return String(u); } catch (_) { /* 非 Web 环境 */ }
  return process.env.YUKE_TENANT || '_system';
}
function fail(e) {
  const out = { success: false, error: String((e && e.message) || e), code: (e && e.code) || 'ERROR' };
  if (['PACK_NOT_FOUND', 'NOT_FOUND', 'NO_PACK_BOUND', 'BAD_PACK', 'BAD_RULE_FILE', 'NO_PACK_STORE'].includes(out.code)) out.noRetry = true;
  return out;
}

async function adoptLegacy(db, notebookId, payload, mode) {
  // Run the same ownership/visibility checks before returning an upgrade hint.
  // The mode comes from the channel, never from an untrusted legacy payload.
  const opts = { ...payload, mode };
  await review.preview(db, notebookId, opts);
  if (!opts.receipt || !Number.isSafeInteger(opts.version)) {
    return { success: false, code: 'RULE_REVIEW_REQUIRED', noRetry: true,
      error: '请刷新页面，查看学校规范的变化并确认后再采用；当前课程未改动。' };
  }
  const result = await review.adopt(db, notebookId, opts);
  return { success: true, data: { ...result, notebook: slimNotebook(result.notebook) } };
}

function register(ipcMain, getDeps) {
  for (const [channel, operation] of [['v2:normPackPreview', review.preview], ['v2:normPackAdoptReviewed', review.adopt], ['v2:normPackHistory', review.history]]) {
    ipcMain.handle(channel, async (_event, payload = {}) => {
      try {
        const result = await operation(getDeps().db, nbIdOf(payload), payload);
        return { success: true, data: result.notebook ? { ...result, notebook: slimNotebook(result.notebook) } : result };
      } catch (e) { return { ...fail(e), noRetry: true }; }
    });
  }
  ipcMain.handle('v2:normPackList', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = nbIdOf(payload);
      let nb = null;
      if (notebookId) {
        if (!db) throw new Error('Database not initialized');
        nb = await db.getNotebookById(notebookId);
        if (!nb) return { success: false, error: '课程不存在', code: 'NOT_FOUND', noRetry: true };
      }
      return { success: true, data: { packs: db?.kind === 'pg' ? await access.list(db)
        : await store.listVisibleFor(store.viewerOf(nb, tenantNow())) } };
    } catch (e) { return fail(e); }
  });

  ipcMain.handle('v2:normPackApply', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      return await adoptLegacy(db, nbIdOf(payload), payload, 'apply');
    } catch (e) { return { ...fail(e), noRetry: true }; }
  });

  ipcMain.handle('v2:normPackUpgrade', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      return await adoptLegacy(db, nbIdOf(payload), payload, 'upgrade');
    } catch (e) { return { ...fail(e), noRetry: true }; }
  });
}

module.exports = { register };
