'use strict';
/**
 * norm-pack.handlers.js — 学校规范包：开课选包 / 升级（2026-09-30 课程会话重构 C3 · 方案 §2.4）
 *
 * 通道（经 _registry 注册，守 H2；全部秒级读写、零 AI——gen-job-channels EXCLUDE）：
 *   v2:normPackList    { notebookId? }             → { packs: [{ id, version, name, description, teachingMode, builtin, extraRulesCount, … }] }
 *                                                     只列这门课的老师「看得到」的包（D 前拍板② · 2026-09-30）：内置通用包 / 学校命中的内置广纺织包 /
 *                                                     visibleTo 命中学校名或租户 id 的包 / 本课程已选用的包；不传 notebookId 只按租户 id 判
 *   v2:normPackApply   { notebookId, id, version? } → 老师显式选包：写 notebook.normPackRef + notebook.normPack 快照；
 *                                                     units 只在此时写、只填老师没填的（H14，同 school-preset.apply 纪律）
 *   v2:normPackUpgrade { notebookId }               → 已绑课程升级到该包最新版（快照更新；units 不动）
 * 平台管理员新建包 / 新版本走 HTTP /api/admin/norm-packs（src/server/server.js，同 /api/admin/* 鉴权）。
 * 存取实现：services/norm-pack-store.service.js（本文件只做参数检查与出错形状）。
 */
const store = require('../../services/norm-pack-store.service');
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

function register(ipcMain, getDeps) {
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
      return { success: true, data: { packs: await store.listVisibleFor(store.viewerOf(nb, tenantNow())) } };
    } catch (e) { return fail(e); }
  });

  ipcMain.handle('v2:normPackApply', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, error: 'notebookId 无效', code: 'BAD_ARGS', noRetry: true };
      if (!String(payload.id || '').trim()) return { success: false, error: '没指定要选的规范包', code: 'BAD_ARGS', noRetry: true };
      const version = payload.version === undefined || payload.version === null || payload.version === '' ? null : Number(payload.version);
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: '课程不存在', code: 'NOT_FOUND', noRetry: true };
      // D 前拍板②：老师只能选看得到的包（看不到与不存在同一个回答）
      const r = await store.applyToNotebook(db, notebookId, { id: String(payload.id).trim(), version, viewer: store.viewerOf(nb, tenantNow()) });
      return { success: true, data: { ...r, notebook: slimNotebook(r.notebook) } };
    } catch (e) { return fail(e); }
  });

  ipcMain.handle('v2:normPackUpgrade', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, error: 'notebookId 无效', code: 'BAD_ARGS', noRetry: true };
      const r = await store.upgradeNotebook(db, notebookId);
      return { success: true, data: { ...r, notebook: slimNotebook(r.notebook) } };
    } catch (e) { return fail(e); }
  });
}

module.exports = { register };
