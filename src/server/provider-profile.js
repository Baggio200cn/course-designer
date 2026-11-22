'use strict';
const crypto = require('node:crypto');
const credentials = require('../main/database/credential-vault');
const slot = key => /^(?:api_key_ai_provider|api_key_(?:moma|ark)(?:$|_))/.test(key);
function valueOf(settings, key, tenant) {
  return (credentials.decode(settings[key], settings[key + '_encrypted'], tenant, key) || '').trim();
}
// Persist only a one-way profile fingerprint, never model credentials or settings.
function fromSettings(settings, tenant) {
  const provider = valueOf(settings, 'api_key_ai_provider', tenant).toLowerCase();
  if (!['moma', 'ark'].includes(provider)) return null;
  const prefix = 'api_key_' + provider;
  const values = Object.keys(settings).filter(key => (key === prefix || key.startsWith(prefix + '_'))
    && !/_(?:updated_at|encrypted)$/.test(key)).sort().map(key => [key, valueOf(settings, key, tenant)]);
  return { schemaVersion: 1, provider,
    fingerprint: crypto.createHash('sha256').update(JSON.stringify([provider, values])).digest('hex') };
}
async function readSettings(query, tenant) {
  const result = await query('SELECT key,value FROM settings WHERE tenant=$1 AND (LEFT(key,12)=$2 OR LEFT(key,11)=$3 OR LEFT(key,19)=$4)',
    [tenant, 'api_key_moma', 'api_key_ark', 'api_key_ai_provider']);
  return Object.fromEntries(result.rows.filter(row => slot(row.key)).map(row => [row.key, row.value]));
}
function assertPin(pin, settings, tenant) {
  if (!pin) return; // Existing jobs remain readable; their transport still checks the selected provider.
  const current = fromSettings(settings, tenant);
  if (pin.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(pin.fingerprint || '')
    || !current || current.provider !== pin.provider || current.fingerprint !== pin.fingerprint) {
    throw Object.assign(new Error('这项任务的模型服务配置已变化，已停止旧任务；请核对设置后新建任务，不会改用另一服务商。'),
      { code: 'PROVIDER_PROFILE_CHANGED', retryable: false, noRetry: true });
  }
}
module.exports = { fromSettings, readSettings, assertPin };
