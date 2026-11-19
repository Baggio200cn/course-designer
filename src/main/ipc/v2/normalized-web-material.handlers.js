'use strict';
const service = require('../../services/normalized-web-material.service');
function register(ipcMain, getDeps, hooks = {}) {
  ipcMain.handle('v2:normalizeWebMaterial', async (_event, payload = {}) => {
    // web-extractor is the only network transport; this read can run in Worker.
    try { return { success: true, data: await service.preview(getDeps().db, payload) }; }
    catch (error) { return { success: false, code: error.code || 'WEB_MATERIAL_FAILED', error: error.message }; }
  });
  ipcMain.handle('v2:getNormalizedWebMaterial', async (_event, payload = {}) => {
    try { return { success: true, data: await service.read(getDeps().db, payload) }; }
    catch (error) { return { success: false, code: error.code || 'WEB_MATERIAL_FAILED', error: error.message }; }
  });
  ipcMain.handle('v2:adoptNormalizedWebMaterial', async (_event, payload = {}) => {
    try {
      const { db } = getDeps();
      const result = await service.adopt(db, payload);
      // Native full-text retrieval remains available without a model profile;
      // do not create a guaranteed-to-fail vector task for a new teacher.
      if (hooks.onMaterialSaved && await db.getApiKey('ai_provider')) await hooks.onMaterialSaved(Number(payload.notebookId));
      return { success: true, data: result };
    } catch (error) { return { success: false, code: error.code || 'WEB_MATERIAL_FAILED', error: error.message }; }
  });
}
module.exports = { register };
