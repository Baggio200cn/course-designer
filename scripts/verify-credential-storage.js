'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const db = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const profile = require('../src/server/provider-profile');
const vault = require('../src/main/database/credential-vault');
const { migrate } = require('./migrate-credential-storage');

async function main() {
  const a = db.fromTenant('credential-upgrade-one'), b = db.fromTenant('credential-upgrade-two');
  process.env.YUKE_CREDENTIAL_KEY = randomBytes(32).toString('base64');
  delete process.env.YUKE_CREDENTIAL_ENCRYPT_WRITES;
  for (const actor of [a,b]) {
    await actor.saveApiKey('ai_provider', 'moma');
    await actor.saveApiKey('moma', 'synthetic-' + actor.tenant);
    await actor.saveApiKey('moma_model_text', 'kimi-k3');
  }
  await a.saveSetting('api_key_legacy_plain', 'pre-encoding-fixture');
  const original = profile.fromSettings(await a.momaAccountSettings(), a.tenant);
  assert.equal((await migrate({ apply: false, tenant: a.tenant })).pending,4);
  await assert.rejects(migrate({ apply: true, tenant: a.tenant }), /新凭证写入/);
  process.env.YUKE_CREDENTIAL_ENCRYPT_WRITES = '1';
  assert.equal((await migrate({ apply: true, tenant: a.tenant })).migrated,4);
  assert.equal((await migrate({ apply: true, tenant: a.tenant })).migrated,0);
  assert.equal(await a.getApiKey('legacy_plain'),'pre-encoding-fixture');
  assert.equal(await a.getApiKey('moma'),'synthetic-' + a.tenant);
  assert.deepEqual(profile.fromSettings(await a.momaAccountSettings(), a.tenant),original);
  const row = (await pg.query('SELECT value FROM settings WHERE tenant=$1 AND key=$2', [a.tenant,'api_key_moma'])).rows[0].value;
  assert(vault.isSealed(row));
  assert(!row.includes('synthetic'));
  assert.throws(() => vault.decode(row,true,b.tenant,'api_key_moma'), { code: 'CREDENTIAL_STORE_UNAVAILABLE' });
  assert.throws(() => vault.decode(row,true,a.tenant,'api_key_ark'), { code: 'CREDENTIAL_STORE_UNAVAILABLE' });
  assert.throws(() => vault.decode(row,true,a.tenant,'api_key_moma',{}), { code: 'CREDENTIAL_STORE_UNAVAILABLE' });
  assert.equal((await migrate({ apply: false, tenant: b.tenant })).pending,3);
  await b.saveApiKey('ark','synthetic-second-provider');
  assert.equal(await b.getApiKey('ark'),'synthetic-second-provider');
  console.log('PASS credential migration: dry-run, old encodings, empty idempotent rerun, tenant and setting binding, stable provider pins, missing-key failure and new writes');
}
main().catch(e => { console.error(e); process.exitCode=1; }).finally(() => pg.closeAll());
