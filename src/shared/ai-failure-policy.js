'use strict';

// Survives legacy handlers that serialize an Error to just its message.
// A provider/budget failure is not evidence that trying every lesson will help.
function stopsBatch(result) {
  const error = result?.error || result?.message || result || '';
  return /^PROVIDER_/.test(String(result?.code || '')) || /\[MOMA_(?:UPSTREAM|RESPONSE|TRUNCATED|DESTINATION)\]|服务商校验未通过|尚未选择模型服务商|模型(?:服务)?配置已变化/.test(String(error));
}

module.exports = { stopsBatch };
