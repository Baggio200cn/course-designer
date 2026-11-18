'use strict';

async function selectedProvider(db) {
  const value = String(await db?.getApiKey?.('ai_provider') || '').trim().toLowerCase();
  if (!value) throw new Error('尚未选择模型服务商，请先保存模型设置；本次未调用任何服务商。');
  if (!['ark', 'moma'].includes(value)) throw new Error('生成服务商配置无效，请重新选择火山引擎或 MoMA');
  return value;
}

async function requireArkCapability(db, capability) {
  if (await selectedProvider(db) === 'moma') {
    throw new Error(`MoMA 暂未接入${capability}，本次未调用火山引擎。`);
  }
}

module.exports = { selectedProvider, requireArkCapability };
