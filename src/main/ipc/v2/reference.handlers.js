/**
 * reference.handlers.js — 「外部参考素材」AI 解读 IPC（2026-06 老师反馈：加人在环确认环节）
 *
 * v2:analyzeReference —— 老师上传风格参考 / 内容素材 / 配图风格参考后，
 *   由助手先解读出一段可编辑、可确认的 digest，老师确认后才注入生成。
 *
 * H 约束：
 *   - H2：本 handler 写在 ipc/v2/ 子文件，不堆 index.js
 *   - H5/H12：systemPrompt 全部来自 prompts/*.md（reference-analyzer.service 内 loadPrompt）
 */

const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
const { analyzeReference } = require('../../services/reference-analyzer.service');

function register(ipcMain, getDeps) {
  async function createAiClient(payload) {
    const { db } = getDeps();
    const config = await resolveProviderConfig({ payload, db });
    return createAiClientByConfig(config);
  }

  ipcMain.handle('v2:analyzeReference', async (event, payload = {}) => {
    try {
      const purpose = String(payload.purpose || '').trim();
      if (!['style', 'content', 'imageStyle'].includes(purpose)) {
        return { success: false, error: `purpose 无效（应为 style/content/imageStyle），收到：${payload.purpose}` };
      }
      const aiClient = await createAiClient(payload);
      if (!aiClient) {
        return { success: false, error: '未配置可用的 API Key / 文本 Endpoint，无法解读参考' };
      }
      const result = await analyzeReference({
        purpose, imageUse: payload.imageUse,
        content: payload.content,
        visualPages: payload.visualPages,
        imageBase64: payload.imageBase64,
        imageFormat: payload.imageFormat || 'png',
        courseName: payload.courseName,
        aiClient,
      });
      return { success: true, data: result };
    } catch (err) {
      console.error('[v2:analyzeReference] 失败：', err.message);
      return { success: false, error: err.message };
    }
  });
}

module.exports = { register };
