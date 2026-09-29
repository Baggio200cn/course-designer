'use strict';
/**
 * norm-pack.handlers.js — 学校规范包：开课选包 / 升级（2026-09-30 课程会话重构 C3 · 方案 §2.4）
 *
 * 通道（经 _registry 注册，守 H2；全部秒级读写、零 AI——gen-job-channels EXCLUDE）：
 *   v2:normPackList    {}                          → { packs: [{ id, version, name, description, teachingMode, builtin, extraRulesCount, … }] }
 *   v2:normPackApply   { notebookId, id, version? } → 老师显式选包：写 notebook.normPackRef + notebook.normPack 快照；
 *                                                     units 只在此时写、只填老师没填的（H14，同 school-preset.apply 纪律）
 *   v2:normPackUpgrade { notebookId }               → 已绑课程升级到该包最新版（快照更新；units 不动）
 * 平台管理员新建包 / 新版本走 HTTP /api/admin/norm-packs（src/server/server.js，同 /api/admin/* 鉴权）。
 * 存取实现：services/norm-pack-store.service.js（本文件只做参数检查与出错形状）。
 */
const store = require('../../services/norm-pack-store.service');
const { slimNotebook } = require('../../services/notebook-slim.service');

const nbIdOf = (p) => { const n = Number(p && p.notebookId); return Number.isFinite(n) && n > 0 ? n : 0; };
function fail(e) {
  const out = { success: false, error: String((e && e.message) || e), code: (e && e.code) || 'ERROR' };
  if (['PACK_NOT_FOUND', 'NOT_FOUND', 'NO_PACK_BOUND', 'BAD_PACK', 'BAD_RULE_FILE', 'NO_PACK_STORE'].includes(out.code)) out.noRetry = true;
  return out;
}

function register(ipcMain, getDeps) {
  ipcMain.handle('v2:normPackList', async () => {
    try { return { success: true, data: { packs: await store.listSelectable() } }; } catch (e) { return fail(e); }
  });

  ipcMain.handle('v2:normPackApply', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, error: 'notebookId 无效', code: 'BAD_ARGS', noRetry: true };
      if (!String(payload.id || '').trim()) return { success: false, error: '没指定要选的规范包', code: 'BAD_ARGS', noRetry: true };
      const version = payload.version === undefined || payload.version === null || payload.version === '' ? null : Number(payload.version);
      const r = await store.applyToNotebook(db, notebookId, { id: String(payload.id).trim(), version });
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
