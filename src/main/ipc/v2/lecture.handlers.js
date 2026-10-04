/**
 * v2 讲稿阶段 handlers
 *
 * 处理的 channel：
 *   v2:getLectureStageData, v2:saveLectureStage, v2:confirmLectureStage,
 *   v2:importLectureArtifact （Phase-6 M4.1：导入现有讲稿）
 *   （2026-10-04 逐页讲稿形式取消：前端早已不调用的 v2:generateLectureFromPpt 及其生成器 / 3 个提示词一并删除；讲稿生成见 lesson.handlers v2:lessonGenerateDraft）
 *
 * 所有 handler 都是 v2Runtime 方法的薄包装，不含业务逻辑。
 * getDeps() 返回：{ v2Runtime, db }
 */

const { importLectureFromFile } = require('../../services/lecture-importer.service');

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {Function} getDeps
 */
function register(ipcMain, getDeps) {
  ipcMain.handle('v2:getLectureStageData', async (event, notebookId) => {
    const { v2Runtime } = getDeps();
    return require('../../services/notebook-slim.service').slimResult(await v2Runtime.getLectureStageData(notebookId));   // 2026-09-08 瘦身：素材全文不随 stage data 出去
  });

  ipcMain.handle('v2:saveLectureStage', async (event, payload = {}) => {
    const { v2Runtime } = getDeps();
    // Phase-6 M2.2：IPC 来源即用户操作，注入 _userInitiated 让 runtime 自动加锁
    return v2Runtime.saveLectureStage({ ...payload, _userInitiated: true });
  });

  ipcMain.handle('v2:confirmLectureStage', async (event, payload = {}) => {
    const { v2Runtime } = getDeps();
    return v2Runtime.confirmLectureStage({ ...payload, _userInitiated: true });
  });

  // Phase-6 M4.1：导入现有讲稿合法入口
  // payload: { notebookId, filePath, instruction? }
  // 内部走 conflict-policy.CONTRACTS_VS_SKIP 裁决，绕过 lecture 生成阶段直接进 ppt
  ipcMain.handle('v2:importLectureArtifact', async (event, payload = {}) => {
    try {
      const { v2Runtime, db } = getDeps();
      const result = await importLectureFromFile(payload, { v2Runtime });
      // v4.3.3 老师反馈（2026-05-31 · codex 复核）：导入后把【文件名解析的节次/主题】盖进
      //   最新 lecture_final 的 metadata（metadata.lessonNumber 是 getArtifactLessonNumber 最高优先级，
      //   自然压过 DOCX 正文的历史节次）。否则文件名第7-10节会被识别成正文里的第1-4节，下拉错位。
      const lm = result?.imported?.lessonMeta;
      if (result?.success && db && lm && (lm.lessonNumber || lm.topic)) {
        const notebookId = Number(payload.notebookId);
        const latest = typeof db.getLatestArtifact === 'function'
          ? await db.getLatestArtifact(notebookId, 'lecture_final', 'lecture')
          : null;
        if (latest && typeof db.updateArtifact === 'function') {
          const oldMeta = latest.metadata || {};
          const merged = {
            ...oldMeta,
            // 文件名解析优先级最高（仅当解析出有效值才覆盖；解析不到则保留原值）
            lessonNumber: Number(lm.lessonNumber) > 0 ? Number(lm.lessonNumber) : (Number(oldMeta.lessonNumber) || 0),
            topic: String(lm.topic || '').trim() || String(oldMeta.topic || '').trim(),
            source: 'v2:importLectureArtifact(filename)',
          };
          await db.updateArtifact(latest.id, { metadata: merged });
          result.imported.lessonMetaApplied = { lessonNumber: merged.lessonNumber, topic: merged.topic, artifactId: latest.id };
        }
      }
      return result;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register };
