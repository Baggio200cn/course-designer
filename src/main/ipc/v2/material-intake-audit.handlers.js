'use strict';
const service = require('../../services/material-intake-audit.service');
const conversation = require('../../services/teacher-conversation.service');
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
  ipcMain.handle('v2:getTeacherConversation', wrap(conversation.read));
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
