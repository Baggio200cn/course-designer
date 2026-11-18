'use strict';
// Real PGlite snapshots; no live API, production data, or secret output.
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const pg = require('../src/main/database/pg/client');
const Db = require('../src/main/database/db-pg');
const policy = require('../src/server/moma-policy');
const ctx = require('../src/server/context');

async function main() {
  const a = Db.fromTenant('snapshot-a');
  const b = Db.fromTenant('snapshot-b');
  const seed = async (db, suffix, provider) => {
    for (const [key, value] of Object.entries({ ai_provider: provider, ark: 'synthetic-ark-' + suffix,
      ark_endpoint_text: 'ep-' + suffix, ark_endpoint_image: 'ep-image-' + suffix,
      ark_model_text_default: 'doubao-' + suffix, moma: 'synthetic-moma-' + suffix,
      moma_model_text: 'moma-' + suffix })) await db.saveApiKey(key, value);
  };
  await seed(a, 'a-before', 'ark');
  await seed(b, 'b-before', 'moma');
  const sessionA = { userId: a.tenant, scope: { channel: 'v2:generatePptPlan' } };
  const sessionB = { userId: b.tenant, scope: { channel: 'v2:generatePptPlan' } };
  const keys = ['ai_provider', 'ark', 'ark_endpoint_text', 'ark_endpoint_image', 'ark_model_text_default', 'moma', 'moma_model_text'];
  const read = (db, session) => Promise.all(keys.map(key => policy.readPinnedKey(db, key, session)));
  const [beforeA, beforeB] = await Promise.all([
    ctx.runAs(sessionA, () => read(a, ctx.current())),
    ctx.runAs(sessionB, () => read(b, ctx.current())),
  ]);
  assert.equal(beforeA[0], 'ark'); assert.equal(beforeB[0], 'moma');
  assert(beforeA.slice(1).every(value => value.includes('a-before')));
  assert(beforeB.slice(1).every(value => value.includes('b-before')));
  await seed(a, 'a-after', 'moma');
  await seed(b, 'b-after', 'ark');
  assert.deepEqual(await read(a, sessionA), beforeA, 'Ark provider, credentials and all model slots freeze together');
  assert.deepEqual(await read(b, sessionB), beforeB, 'MoMA snapshot remains frozen while another account changes');
  const afterA = await read(a, { userId: a.tenant, scope: { channel: 'next-job' } });
  const afterB = await read(b, { userId: b.tenant, scope: { channel: 'next-job' } });
  assert.equal(afterA[0], 'moma'); assert.equal(afterB[0], 'ark');
  assert(afterA.slice(1).every(value => value.includes('a-after')));
  assert(afterB.slice(1).every(value => value.includes('b-after')));
  assert.equal(await policy.readPinnedKey(a, 'ark_endpoint_text', { ...sessionA, scope: { channel: 'settings:getApiKey' } }), 'ep-a-after',
    'settings pages must show the current saved values, not a job snapshot');
  assert.equal(await policy.readPinnedKey(a, 'ark_endpoint_text', { userId: a.tenant }), 'ep-a-after');
  assert.equal(policy.stateFrom({}).provider, '', 'missing provider is not silently presented as Ark');
  console.log('PASS real PG provider snapshots: Ark and MoMA keys/models/provider freeze atomically per request, parallel accounts isolate, next jobs see changes, settings stay live, missing selection remains empty.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
