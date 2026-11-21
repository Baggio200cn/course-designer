/**
 * 笔记本 CRUD handlers
 *
 * 处理的 channel：
 *   notebook:create, notebook:getAll, notebook:getById, notebook:delete,
 *   notebook:update（更新富上下文字段），
 *   notebook:generateResearch（AI 课程研究建议，Phase-5B）
 *
 * getDeps() 每次调用时求值（惰性），保证拿到 index.js 共用初始化建好的 db。
 * getDeps 返回：{ db, ensureNotebookWorkspaceState }
 *
 * 直接 require（稳定依赖）：
 *   research.service（AI 研究建议，无 ipcMain 依赖）
 *   api/ark + api/deepseek（创建 aiClient）
 */

const { generateResearchSuggestions } = require('../services/research.service');
const { slimNotebook, slimResult } = require('../services/notebook-slim.service');   // 2026-09-08 素材全文不出主进程
const { resolveProviderConfig, createAiClientByConfig } = require('../api/provider-config');
const materialWrite = require('../services/course-material-write.service');
const { isDeepStrictEqual } = require('node:util');

// Generic course edits may echo a rule snapshot, but must never adopt, replace,
// or clear it. Strip unchanged snapshots too, so a concurrent adoption cannot
// be overwritten by a stale whole-course form submission.
function courseEditData(data, current = {}, { creating = false } = {}) {
  const patch = { ...data };
  // Revision history is server-owned, even when a course form echoes old notebook data.
  delete patch.courseMaterialVersions;
  if (creating && Array.isArray(patch.courseMaterials)) {
    patch.courseMaterials = materialWrite.initialize(patch.courseMaterials);
  }
  // Course forms may echo a full or slimmed material list. They must never
  // replace the source pool outside its version-checked save endpoint.
  if (!creating && Object.prototype.hasOwnProperty.call(patch, 'courseMaterials')) {
    const materials = current.courseMaterials || [];
    const slimmed = slimNotebook({ courseMaterials: materials }).courseMaterials;
    if (!isDeepStrictEqual(patch.courseMaterials, materials)
        && !isDeepStrictEqual(patch.courseMaterials, slimmed)) {
      throw Object.assign(new Error('素材池请在备课资料中保存；当前课程信息未保存，请保留修改并重新载入。'),
        { code: 'MATERIALS_REVIEW_REQUIRED' });
    }
    delete patch.courseMaterials;
  }
  for (const key of ['normPack', 'normPackRef']) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    if (!isDeepStrictEqual(patch[key] ?? null, current[key] ?? null)) {
      const error = new Error('学校规则需先查看变化并确认采用，请通过学校规范入口操作。');
      error.code = 'RULE_REVIEW_REQUIRED';
      throw error;
    }
    delete patch[key];
  }
  return patch;
}

// D8b 诊断日志（2026-07-14）：首页空列表这类"现场消失型"故障，事后全靠它定位。
//   写 userData/boot-diagnostic.log（追加、带时间戳）；日志自身失败绝不影响主流程。
function logBootDiagnostic(message) {
  try {
    const fs = require('fs');
    const path = require('path');
    const { app } = require('../host/electron');
    const file = path.join(app.getPath('userData'), 'boot-diagnostic.log');
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
    console.error('[boot-diagnostic]', message);
  } catch { /* 诊断日志绝不反噬 */ }
}

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {() => { db: object, ensureNotebookWorkspaceState: Function }} getDeps
 */
function register(ipcMain, getDeps) {
  // 创建笔记本，同时初始化工作区目录
  ipcMain.handle('notebook:create', async (event, data) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const { rebuildFromId, ...input } = data || {};
      if (rebuildFromId != null) {
        const sourceId = Number(rebuildFromId);
        const source = Number.isSafeInteger(sourceId) && sourceId > 0 ? await db.getNotebookById(sourceId) : null;
        if (!source) throw Error('找不到可用于改造的课程。');
        if (String(input.name || '').trim() === String(source.name || '').trim()) throw Error('请为改造版填写一个不同的课程名称。');
        for (const key of ['totalHours', 'hoursPerSession', 'minutesPerHour', 'description', 'audience']) {
          if (!input[key] && source[key]) input[key] = source[key];
        }
        input.courseMaterials = (source.courseMaterials || []).filter(item => !item.materialIntakeReview?.excluded && String(item.text || '').trim())
          .map(({ id, fileName, text, tags, sourceUrl, webProvenance }) => ({ id, fileName, text, tags, sourceUrl, webProvenance }));
      }
      const notebook = await db.createNotebook(courseEditData(input, {}, { creating: true }));
      const hydrated = await ensureNotebookWorkspaceState(notebook);
      return { success: true, data: hydrated };
    } catch (error) {
      return { success: false, error: error.message, ...(error.code ? { code: error.code, noRetry: true } : {}) };
    }
  });

  // 获取所有笔记本，自动补齐工作区路径 + 首页进度环用的 stageProgress
  ipcMain.handle('notebook:getAll', async () => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      // v4.5.1 首页卡片进度环修复（2026-07-14）：
      //   旧前端 ykProgress 用 currentStage 下标当"已完成数"——回看早期阶段会把环误归零
      //   （8 阶段全做完的课，点进第①阶段就显示 0/8）。这里按"已确认主产物的阶段数"算，
      //   与详情阶段卡同一判据（STAGE_PRIMARY_TYPE + confirmed），单一来源＝contracts（只读）。
      const { STAGE_ORDER, STAGE_PRIMARY_TYPE } = require('../v2/contracts');
      const isConfirmed = (a) => a && a.confirmed === true
        && ['confirmed', 'exported', 'review_needed'].includes(String(a.status || ''));
      // D8b 加固（2026-07-14）：单门课的富化失败不允许拖垮整张列表。
      //   ensureNotebookWorkspaceState 会在文档目录（本机常被重定向到云同步盘）上建目录，
      //   云盘抖动 / 杀软扫描时会抛错——老师看到的必须是"课程都在"，而不是"还没有课程"。
      //   逐课 try/catch 隔离；失败的课原样返回，并写 userData/boot-diagnostic.log 供事后定位。
      const notebooks = [];
      for (const nb of await db.getAllNotebooks()) {
        let hydrated = nb;
        try {
          hydrated = await ensureNotebookWorkspaceState(nb) || nb;
        } catch (e) {
          logBootDiagnostic(`ensureNotebookWorkspaceState 失败 nb=${nb.id} ${nb.name || ''}: ${e.message}`);
        }
        let stageProgress = { done: 0, total: STAGE_ORDER.length, lastStageKey: null };
        try {
          const arts = await db.listArtifacts({ notebookId: hydrated.id }) || [];
          // STAGE_ORDER 有序，filter 保序 → 已确认阶段列表的最后一个即"最远进度"。
          const doneStages = STAGE_ORDER.filter((stage) => {
            const primaryType = STAGE_PRIMARY_TYPE[stage];
            return arts.some((a) => a.type === primaryType && isConfirmed(a));
          });
          // lastStageKey 供首页"进行到：X"用——取最远已确认阶段，避免回看早期阶段时倒退。
          const lastStageKey = doneStages.length ? doneStages[doneStages.length - 1] : null;
          stageProgress = { done: doneStages.length, total: STAGE_ORDER.length, lastStageKey };
        } catch (e) {
          logBootDiagnostic(`stageProgress 计算失败 nb=${hydrated.id}: ${e.message}`);
        }
        notebooks.push(slimNotebook({ ...hydrated, stageProgress }));
      }
      return { success: true, data: notebooks };
    } catch (error) {
      logBootDiagnostic(`notebook:getAll 整体失败: ${error.stack || error.message}`);
      return { success: false, error: error.message };
    }
  });

  // 按 id 获取单个笔记本
  ipcMain.handle('notebook:getById', async (event, id) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(id));
      return slimResult({ success: true, data: notebook }, { dataIsNotebook: true });   // 2026-09-08 瘦身：素材全文走 v2:getCourseContext
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // 删除笔记本（仅删除数据库记录，不删除磁盘文件）
  ipcMain.handle('notebook:delete', async (event, id) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      // F100：Web 端经 api-bridge/JSON 过来的 id 可能是字符串，db 里用 !== 过滤会静默删不掉
      await db.deleteNotebook(Number(id));
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // 更新笔记本（富上下文字段，Phase-5B）
  ipcMain.handle('notebook:update', async (event, { id, data }) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      if (!id) throw new Error('Notebook id missing');
      const current = await db.getNotebookById(Number(id));
      if (!current) return { success: false, error: 'Notebook not found', code: 'NOT_FOUND' };
      const updated = await db.updateNotebook(Number(id), courseEditData(data, current));
      if (!updated) return { success: false, error: 'Notebook not found' };
      return { success: true, data: await ensureNotebookWorkspaceState(updated) };
    } catch (error) {
      return { success: false, error: error.message, ...(error.code ? { code: error.code, noRetry: true } : {}) };
    }
  });

  // AI 课程研究建议（Phase-5B）
  // 根据课程基本信息，从 AI 知识库生成软件工具/岗位/课程标准等参考建议
  ipcMain.handle('notebook:generateResearch', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const config = await resolveProviderConfig({ payload, db });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) {
        return { success: false, error: '未配置可用的 AI API，请先在设置中配置 Ark 或 DeepSeek 密钥' };
      }
      // courseInfo 来自 payload 或从 DB 读取笔记本
      let courseInfo = payload.courseInfo || {};
      if (payload.notebookId && !courseInfo.name) {
        const nb = await db.getNotebookById(Number(payload.notebookId));
        if (nb) courseInfo = { ...nb, ...courseInfo };
      }
      const result = await generateResearchSuggestions({
        courseInfo,
        aiClient,
        mode: payload.mode || 'ai'
      });
      // 若生成成功且传了 notebookId，自动保存到笔记本的 researchNotes 字段
      if (result.success && payload.notebookId && payload.autoSave !== false) {
        await db.updateNotebook(Number(payload.notebookId), {
          researchNotes: { ...result.data, generatedAt: new Date().toISOString() }
        });
      }
      return result;
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { register };
