const planner = require('../../services/micro-planner.service');
const agentRuntime = require('../../services/micro-agent-runtime');
function register(ipcMain, getDeps) {
  const wrap = fn => async (_event, p = {}) => {
    try { return { success: true, data: await fn(getDeps(), p, _event) }; }
    catch (e) { return { success: false, error: e.message }; }
  };
  ipcMain.handle('v2:microPlannerRead', wrap(async ({ db }, p) => planner.publicState(await planner.read(db, p))));
  ipcMain.handle('v2:microPlannerStatus', wrap(async ({ db }, p) => agentRuntime.status(db, p)));
  ipcMain.handle('v2:microPlannerCancel', wrap(async ({ db }, p) => agentRuntime.cancel(db, p)));
  ipcMain.handle('v2:microPlannerCourse', wrap(async ({db},p)=>{
    const batch=require('../../services/micro-planner-batch.service');
    if (Object.hasOwn(p,'exportLessons')) return await batch.selectedExport(db,p);
    return await batch.course(db,p);
  }));
  ipcMain.handle('v2:microPlannerBatchItem', async (event, p = {}) => {
    if (!event?.__job || !p.batchRequestId) return { success: false, noRetry: true, error: '请从微课片头批量清单启动' };
    try {
      const { db } = getDeps();
      const data = await require('../../services/micro-planner-batch.service').runItem(db, p, async () => {
        const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
        const config = await resolveProviderConfig({ payload: { notebookId: p.notebookId }, db, purpose: 'micro_planner' });
        const client = createAiClientByConfig(config);
        if (!client) throw new Error('请先配置策划模型');
        return client;
      }, agentRuntime.runtime(event));
      return { success: true, data };
    } catch (e) { return { success: false, noRetry: true, error: e.message }; }
  });
  ipcMain.handle('v2:microPlannerChat', wrap(async ({ db }, p, event) => {
    const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
    const config = await resolveProviderConfig({ payload: { notebookId: p.notebookId }, db, purpose: 'micro_planner' });
    const client = createAiClientByConfig(config);
    if (!client) throw new Error('请先配置策划模型');
    return planner.chat(db, { ...p, mode: 'agent', dialogueVersion: 2, sampleStyle: undefined, batchRequestId: undefined }, client, agentRuntime.runtime(event));
  }));
  ipcMain.handle('v2:microPlannerApply', wrap(async ({ db, syncWorkflowStageAvailability }, p) => {
    const result = await planner.apply(db, { ...p, interactive:true });
    try { await syncWorkflowStageAvailability?.(Number(p.notebookId)); } catch (_) { result.message = '草稿已保存，请刷新课程查看状态。'; }
    return result;
  }));
}
module.exports = { register };
