'use strict';
/**
 * teacher-prefs.handlers.js — 老师偏好记忆：列表 / 增改停删（2026-09-30 课程会话重构 D1 · 方案 §2.5）
 *
 * 通道（经 _registry 注册，守 H2；全部秒级读写、零 AI——gen-job-channels EXCLUDE）：
 *   v2:teacherPrefsList { notebookId }
 *     → { prefs: { v:1, items }, limits: { maxActive（每条链）, maxBlockChars（每条链）, maxActiveTotal（全课）, maxText, activeCount（全课生效数）, chainCount / blockChars（最满那条链）, worstChain, full }, preview, note }
 *   v2:teacherPrefsSave { notebookId, op, … }
 *     op='add'    { text, stages?, lessonScope?, status? }   老师手填（超 120 字报错；与已有同义 → 并入那条、hits+1）
 *     op='update' { id, text?, stages?, lessonScope? }       改写
 *     op='status' { id, status: active|proposed|retired }    采纳（受 10 条 / 600 字上限）/ 退回提议 / 停用
 *     op='delete' { id }                                     删（提议「丢弃」也走这个）
 *     → 成功：同 List 的载荷 + result{ item, action, notice? }；失败：{ success:false, code, error, noRetry, data: 当前列表 }
 * 存取与全部规则在 services/teacher-prefs.service（本文件只做参数检查与出错形状）。
 * 偏好只经 knowledge-graph.contextInjectionText 进 prompt（prefsBlock，唯一入口）；这里不碰任何生成。
 */
const prefsSvc = require('../../services/teacher-prefs.service');

const nbIdOf = (p) => { const n = Number(p && p.notebookId); return Number.isFinite(n) && n > 0 ? n : 0; };
const OPS = ['add', 'update', 'status', 'delete'];

function register(ipcMain, getDeps) {
  ipcMain.handle('v2:teacherPrefsList', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, error: 'notebookId 无效', code: 'BAD_ARGS', noRetry: true };
      const { prefs } = await prefsSvc.loadPrefs(db, notebookId);
      return { success: true, data: prefsSvc.listPayload(prefs) };
    } catch (e) {
      return { success: false, error: String((e && e.message) || e), code: (e && e.code) || 'ERROR', ...(e && e.code === 'NOT_FOUND' ? { noRetry: true } : {}) };
    }
  });

  ipcMain.handle('v2:teacherPrefsSave', async (event, payload = {}) => {
    const { db } = getDeps();
    let current = null;
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, error: 'notebookId 无效', code: 'BAD_ARGS', noRetry: true };
      const op = String(payload.op || '');
      if (!OPS.includes(op)) return { success: false, error: `op 只能是 ${OPS.join(' / ')}`, code: 'BAD_ARGS', noRetry: true };
      const { prefs } = await prefsSvc.loadPrefs(db, notebookId);
      current = prefs;
      const id = String(payload.id || '');
      const now = new Date().toISOString();
      let r;
      if (op === 'add') {
        r = prefsSvc.addItem(prefs, { text: payload.text, stages: payload.stages, lessonScope: payload.lessonScope, status: payload.status || 'active', source: { kind: 'manual', at: now } }, { now, strict: true });
      } else if (op === 'update') {
        r = prefsSvc.rewrite(prefs, id, { ...(payload.text !== undefined ? { text: payload.text } : {}), ...(payload.stages !== undefined ? { stages: payload.stages } : {}), ...(payload.lessonScope !== undefined ? { lessonScope: payload.lessonScope } : {}) }, { now });
        r.action = 'updated';
      } else if (op === 'status') {
        r = prefsSvc.setStatus(prefs, id, String(payload.status || ''), { now });
        r.action = 'status';
      } else {
        r = prefsSvc.removeItem(prefs, id);
        r.action = 'deleted';
      }
      await prefsSvc.savePrefs(db, notebookId, r.prefs);
      return { success: true, data: { ...prefsSvc.listPayload(r.prefs), result: { item: r.item || null, action: r.action, ...(r.mergedFrom ? { mergedFrom: r.mergedFrom } : {}), ...(r.notice ? { notice: r.notice } : {}) } } };
    } catch (e) {
      const code = (e && e.code) || 'ERROR';
      const out = { success: false, error: String((e && e.message) || e), code };
      if (e instanceof prefsSvc.PrefsError) out.noRetry = true;
      if (current) out.data = prefsSvc.listPayload(current);
      return out;
    }
  });
}

module.exports = { register };
