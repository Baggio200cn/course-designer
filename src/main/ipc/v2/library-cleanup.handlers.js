'use strict';
/**
 * library-cleanup.handlers.js — 课程库历史文件清理（2026-10-04 老师选方案 A 第一步；规则唯一实现在 services/library-cleanup.service）
 *   v2:libraryCleanupScan     只读：本课可清理清单（课程库旧版本 + 废图），顺手清掉到期的回收站批次
 *   v2:libraryCleanupApply    老师确认后：把勾选的、此刻仍可清理的文件移进 <课程>/_回收站/<批次>（7 天内可恢复）
 *   v2:libraryRecycleList     回收站批次（到期的顺手彻底删除）
 *   v2:libraryRecycleRestore  整批恢复到原位置
 */
const path = require('path');
const svc = require('../../services/library-cleanup.service');
const ws = require('../../services/workspace-dir.service');

function register(ipcMain, getDeps) {
  async function courseCtx(notebookId) {
    const { db } = getDeps();
    const id = Number(notebookId);
    if (!db || !Number.isFinite(id) || id <= 0) throw new Error('notebookId 无效');
    const nb = await db.getNotebookById(id);
    if (!nb) throw new Error('找不到这门课');
    const courseDir = path.join(await ws.getRoot(db), ws.safeName(nb.name, '未命名课程'));
    return { db, nb, id, courseDir };
  }
  async function scanOf({ db, id, courseDir }) {
    const artifacts = typeof db.listArtifacts === 'function' ? (await db.listArtifacts({ notebookId: id })) || [] : [];
    let versionStore = {};
    try { const raw = typeof db.getSetting === 'function' ? await db.getSetting('image_versions_v1') : null; versionStore = typeof raw === 'string' ? JSON.parse(raw) : (raw || {}); } catch (_) { versionStore = {}; }
    return svc.scanCourse({ courseDir, artifacts, versionStore, notebookId: id });
  }

  ipcMain.handle('v2:libraryCleanupScan', async (event, payload = {}) => {
    try {
      const c = await courseCtx(payload.notebookId);
      const recycle = svc.listRecycle({ courseDir: c.courseDir });
      const scan = await scanOf(c);
      return { success: true, data: { ...scan, recycle, keepDays: svc.KEEP_DAYS, imageMinAgeDays: svc.IMG_MIN_AGE_DAYS, keepVersions: svc.KEEP_VERSIONS } };
    } catch (e) { return { success: false, error: (e && e.message) || String(e) }; }
  });

  ipcMain.handle('v2:libraryCleanupApply', async (event, payload = {}) => {
    try {
      const c = await courseCtx(payload.notebookId);
      const scan = await scanOf(c);   // 服务器重算：只动「这一刻仍可清理」且老师勾了的
      const r = svc.moveToRecycle({ courseDir: c.courseDir, scan, rels: payload.rels });
      console.log(`[library-cleanup] 课程 #${c.id} 移入回收站 ${r.moved} 个（${Math.round(r.bytes / 1048576)}MB）批次 ${r.batch || '-'}`);
      return { success: true, data: r };
    } catch (e) { return { success: false, error: (e && e.message) || String(e) }; }
  });

  ipcMain.handle('v2:libraryRecycleList', async (event, payload = {}) => {
    try { const c = await courseCtx(payload.notebookId); return { success: true, data: { batches: svc.listRecycle({ courseDir: c.courseDir }), keepDays: svc.KEEP_DAYS } }; }
    catch (e) { return { success: false, error: (e && e.message) || String(e) }; }
  });

  ipcMain.handle('v2:libraryRecycleRestore', async (event, payload = {}) => {
    try { const c = await courseCtx(payload.notebookId); return { success: true, data: svc.restoreBatch({ courseDir: c.courseDir, batch: payload.batch }) }; }
    catch (e) { return { success: false, error: (e && e.message) || String(e) }; }
  });
}

module.exports = { register };
