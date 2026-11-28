'use strict';
const service = require('../../services/material-intake-audit.service');
const conversation = require('../../services/teacher-conversation.service');
const reading = require('../../services/preparation-source-reading.service');
function register(ipcMain, getDeps) {
  const wrap = action => async (_event, payload = {}) => { try { return { success: true, data: await action(getDeps().db, payload) }; } catch (error) { return { success: false, code: error.code || 'INTAKE_AUDIT_FAILED', error: error.message }; } };
  ipcMain.handle('v2:getMaterialIntakeAudit', wrap(service.state));
  ipcMain.handle('v2:setMaterialIntakeGoal', wrap(service.setGoal));
  ipcMain.handle('v2:recordMaterialIntakeFailures', wrap(service.recordFailures));
  ipcMain.handle('v2:runMaterialIntakeAudit', async (event, payload = {}) => {
    try {
      const { db } = getDeps();
      const state = await service.state(db, payload);
      if (payload.preflightOnly === true) return { success: true, data: state };
      if (!state.goal || !state.modelReady || state.status === 'needs-readable-source' || (state.report && state.report.state !== 'paused' && payload.retry !== true)) return { success: true, data: state };
      const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
      const config = await resolveProviderConfig({ db, payload: {}, purpose: 'course_context' });
      return { success: true, data: await service.run(db, payload, createAiClientByConfig(config), { jobId: event?.__job?.id || null,
        progress: async progress => { await event?.__job?.setProgress?.(progress); } }) };
    } catch (error) { return { success: false, code: error.code || 'INTAKE_AUDIT_FAILED', error: error.message }; }
  });
  ipcMain.handle('v2:decideMaterialIntakeAudit', wrap(service.decide));
  ipcMain.handle('v2:understandTeacherRequest', wrap(require('../../services/teacher-understanding.service').understand));
  ipcMain.handle('v2:getTeacherConversation', wrap(conversation.read));
  ipcMain.handle('v2:getPreparationSources', wrap((db, payload) => reading.list(db, Number(payload.notebookId))));
  ipcMain.handle('v2:startPreparationSources', wrap((db, payload) => reading.start(db, payload, global.__yukeJobs)));
  ipcMain.handle('v2:retryPreparationSource', wrap((db, payload) => reading.retry(db, payload, global.__yukeJobs)));
  ipcMain.handle('v2:readPreparationSource', async (event, payload = {}) => {
    try {
      return { success: true, data: await reading.run(getDeps().db, payload, event?.__job, async (db, purpose = 'course_context') => {
        const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
        const config = await resolveProviderConfig({ db, purpose });
        const client = createAiClientByConfig(config);
        if (!client || !config.apiKey) throw Error('备课模型尚未配置，请联系管理员后重试。');
        return client;
      }) };
    } catch (error) { return { success: false, noRetry: true, error: error.message }; }
  });
  ipcMain.handle('v2:sendTeacherConversation', async (event, payload = {}) => {
    try {
      const dependencies = require('../../api/provider-config');
      return { success: true, data: await conversation.turn(getDeps().db, payload, event, dependencies) };
    } catch (error) {
      return { success: false, code: error.code || 'CONVERSATION_FAILED', error: error.message };
    }
  });
  ipcMain.handle('v2:confirmTeacherConversation', wrap(conversation.confirm));
}
module.exports = { register };
