'use strict';
const service = require('../../services/material-improvement.service');
function register(ipcMain, getDeps) {
  const wrap = action => async (_event, payload = {}) => {
    try { return { success: true, data: await action(getDeps().db, payload) }; }
    catch (error) { return { success: false, code: error.code || 'IMPROVEMENT_FAILED', error: error.message }; }
  };
  ipcMain.handle('v2:planMaterialImprovement', wrap(service.createPlan));
  ipcMain.handle('v2:runMaterialImprovementLesson', async (event, payload = {}) => {
    try {
      const { db } = getDeps();
      if (payload.preflightOnly === true) return { success: true, data: await service.preflight(db, payload) };
      await service.preflight(db, payload);
      const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
      const config = await resolveProviderConfig({ db, payload: {}, purpose: 'lecture_formal' });
      const client = createAiClientByConfig(config);
      if (!client) throw Error('请先保存可用的生成模型配置。');
      return { success: true, data: await service.runLesson(db, { ...payload, jobId: event?.__job?.id || null }, client,
        async progress => { await event?.__job?.setProgress?.(progress); }) };
    } catch (error) { return { success: false, code: error.code || 'IMPROVEMENT_FAILED', error: error.message }; }
  });
  ipcMain.handle('v2:getMaterialImprovement', wrap(service.read));
  ipcMain.handle('v2:adoptMaterialImprovement', wrap(service.adopt));
}
module.exports = { register };
