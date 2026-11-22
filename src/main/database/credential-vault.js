'use strict';

const crypto = require('node:crypto');
const PREFIX = 'yuke-aes256-gcm-v1';
const fail = () => { throw Object.assign(new Error('凭证存储配置不可用，请联系管理员。'), { code: 'CREDENTIAL_STORE_UNAVAILABLE' }); };

function masterKey(env) {
  const value = env.YUKE_CREDENTIAL_KEY || '';
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) fail();
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) fail();
  return key;
}

function aad(tenant, key) {
  if (!tenant || !key) fail();
  return Buffer.from(JSON.stringify([PREFIX, tenant, key]));
}

function isSealed(value) {
  return typeof value === 'string' && value.startsWith(PREFIX + ':');
}

function seal(value, tenant, key, env = process.env) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey(env), iv);
  cipher.setAAD(aad(tenant, key));
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return [PREFIX, iv, cipher.getAuthTag(), encrypted].map(part => Buffer.isBuffer(part) ? part.toString('base64url') : part).join(':');
}

function decode(value, encoded, tenant, key, env = process.env) {
  if (value == null) return null;
  if (!isSealed(value)) return encoded ? Buffer.from(String(value), 'base64').toString('utf8') : String(value);
  try {
    const fields = value.split(':');
    if (fields.length !== 4 || !fields.slice(1).every(part => /^[A-Za-z0-9_-]*$/.test(part))) fail();
    const [iv, tag, payload] = fields.slice(1).map(part => Buffer.from(part, 'base64url'));
    if (iv.length !== 12 || tag.length !== 16) fail();
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey(env), iv);
    decipher.setAAD(aad(tenant, key));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(payload), decipher.final()]).toString('utf8');
  } catch {
    fail();
  }
}

function encode(value, tenant, key, env = process.env) {
  return env.YUKE_CREDENTIAL_ENCRYPT_WRITES === '1'
    ? seal(value, tenant, key, env)
    : Buffer.from(String(value), 'utf8').toString('base64');
}

module.exports = { decode, encode, seal, isSealed };
