'use strict';
// Server boundary: editable course school names and previously bound snapshots
// are not permission to read/adopt a newly published school rule version.
const store = require('./norm-pack-store.service');
const schools = require('./school-assets.service');
const { normPackVisibility } = require('../../shared/teaching-mode');
async function actor(db, { lock = false } = {}) {
  if (db?.kind !== 'pg' || !db.tenant) throw new store.PackError('NO_PACK_STORE', '学校规则授权需要已登录的服务器账号。');
  const { items } = await schools.organizations(db, { lock });
  return { tenant: db.tenant, organizations: items };
}
function permits(pack, identity) {
  // Public/explicit account grants retain their existing meaning. New school
  // grants use org:<immutable id>; legacy names match only admin-managed names.
  const grants = store.visibleToOf(pack);
  if (grants.includes('*') || grants.includes(identity.tenant)) return true;
  return identity.organizations.some(org => grants.includes(`org:${org.id}`)
    || normPackVisibility(pack, { tenant: identity.tenant, school: org.name, selectedId: '' }));
}
async function list(db) {
  const identity = await actor(db);
  const summaries = await store.listSelectable();
  const allowed = [];
  for (const summary of summaries) {
    const { pack } = await store.getPack(summary.id, summary.version);
    if (permits(pack, identity)) allowed.push(summary);
  }
  return allowed;
}
module.exports = { actor, permits, list };
