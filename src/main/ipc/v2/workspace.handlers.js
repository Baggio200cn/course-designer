/**
 * v2 工作目录 handlers（2026-08-05）
 *
 * channel：
 *   v2:getWorkspaceRoot    读当前工作根目录（含默认值）
 *   v2:setWorkspaceRoot    老师自选目录（解 C 盘压力；顺带绕开 MSIX AppData 虚拟化）
 *   v2:pickWorkspaceRoot   弹目录选择框
 *   v2:openCourseFolder    在文件管理器里打开课程目录
 *   v2:batchExportStage    **批量导出某阶段全部节课到工作目录**
 *
 * batchExportStage 是老师这条要求的落点：
 *   「每个阶段测试完，要把真实的内容下载，我们进行审核修改，没问题后再进行下一阶段」
 *   —— 一次导出 23 份，文件名带补零序号（第01次课-…），文件管理器里天然按课次排序。
 */
const path = require('path');
const fs = require('fs');
const { dialog, shell } = require('electron');
const ws = require('../../services/workspace-dir.service');
const { exportDesignWord } = require('../../export/design-word');

function register(ipcMain, getDeps) {
  const okNb = (db, id) => {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return null;
    return db.getNotebookById(n);
  };

  ipcMain.handle('v2:getWorkspaceRoot', async () => {
    const { db } = getDeps();
    try {
      const root = ws.getRoot(db);
      return { success: true, data: { root, isDefault: root === ws.defaultRoot(), defaultRoot: ws.defaultRoot() } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:setWorkspaceRoot', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const root = ws.setRoot(db, payload.root);
      return { success: true, data: { root } };
    } catch (e) { return { success: false, error: `设置失败：${e.message}` }; }
  });

  ipcMain.handle('v2:pickWorkspaceRoot', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      const r = await dialog.showOpenDialog(mainWindow || null, {
        title: '选择课程文件存放位置（建议放 D 盘等非系统盘）',
        defaultPath: ws.getRoot(db),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (r.canceled || !r.filePaths?.length) return { cancelled: true };
      const root = ws.setRoot(db, r.filePaths[0]);
      return { success: true, data: { root } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:openCourseFolder', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const nb = okNb(db, payload.notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const dir = payload.stage
        ? ws.ensureStageDir({ db, courseName: nb.name, stage: payload.stage })
        : ws.courseDir({ db, courseName: nb.name });
      await shell.openPath(dir);
      return { success: true, data: { dir } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 批量导出某阶段 ──────────────────────────────────────────
  ipcMain.handle('v2:batchExportStage', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const nb = okNb(db, payload.notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const stage = String(payload.stage || 'design');
      if (stage !== 'design') {
        return { success: false, error: `阶段「${stage}」的批量导出尚未接入（当前支持：教学设计）` };
      }

      const items = (db.getArtifactsByNotebook ? db.getArtifactsByNotebook(nb.id) : []) || [];

      // 每节取最新一份 design_doc
      const byLesson = new Map();
      for (const a of items) {
        if (a.type !== 'design_doc') continue;
        const ln = Number(a?.metadata?.lessonNumber) || Number(a?.content?.lessonMeta?.lessonNumber) || 0;
        if (!ln) continue;
        const prev = byLesson.get(ln);
        if (!prev || new Date(a.updatedAt || a.createdAt) > new Date(prev.updatedAt || prev.createdAt)) {
          byLesson.set(ln, a);
        }
      }
      if (!byLesson.size) return { success: false, error: '没有可导出的教学设计' };

      // 信息图：优先老师标记的最终版
      const infographics = items
        .filter((a) => a.type === 'design_infographic')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

      const dir = ws.ensureStageDir({ db, courseName: nb.name, stage });
      const results = [];
      for (const [lessonNumber, artifact] of [...byLesson.entries()].sort((a, b) => a[0] - b[0])) {
        const design = artifact.content || {};
        const topic = String(design?.lessonMeta?.topic || '').trim();
        const fileName = ws.lessonFileName({ lessonNumber, topic });
        const outputPath = path.join(dir, fileName);
        // 该节自己的信息图（按 lessonNumber 匹配），没有则不嵌
        const ig = infographics.find((a) => Number(a?.metadata?.lessonNumber) === lessonNumber);
        try {
          await exportDesignWord({
            courseName: nb.name || '课程',
            design,
            outputPath,
            infographicPath: ig?.storagePath && fs.existsSync(ig.storagePath) ? ig.storagePath : null,
          });
          results.push({ lessonNumber, fileName, ok: true });
        } catch (e) {
          results.push({ lessonNumber, fileName, ok: false, error: e.message });
        }
      }

      const done = results.filter((r) => r.ok).length;
      console.log(`[batchExportStage] ${stage}：导出 ${done}/${results.length} 份 → ${dir}`);
      return { success: true, data: { dir, total: results.length, done, results } };
    } catch (e) {
      console.error('[v2:batchExportStage]', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register };
