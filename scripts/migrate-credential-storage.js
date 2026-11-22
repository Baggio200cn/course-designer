'use strict';

// Start with --dry-run. Apply only after web and worker can both read the envelope.
const pg = require('../src/main/database/pg/client');
const vault = require('../src/main/database/credential-vault');

async function migrate({ apply, tenant }) {
  if (apply && process.env.YUKE_CREDENTIAL_ENCRYPT_WRITES !== '1') throw Error('请先验证 Web 与 Worker 均已启用新凭证写入。');
  if (apply) vault.seal('', 'migration-preflight', 'key');
  await pg.ensureSchema();
  return pg.transaction(async query => {
    const rows = (await query("SELECT tenant,key,value FROM settings WHERE key LIKE 'api_key_%' AND ($1::text IS NULL OR tenant=$1)" +
      (apply ? ' ORDER BY tenant,key FOR UPDATE' : ''), [tenant || null])).rows;
    const flags = new Map(rows.map(row => [JSON.stringify([row.tenant, row.key]), row.value]));
    const values = rows.filter(row => row.key.startsWith('api_key_') && !/_(?:encrypted|updated_at)$/.test(row.key) && typeof row.value === 'string');
    const pending = values.filter(row => !vault.isSealed(row.value));
    if (apply) {
      for (const row of values) {
        const previous = vault.decode(row.value, flags.get(JSON.stringify([row.tenant, row.key + '_encrypted'])), row.tenant, row.key);
        if (vault.isSealed(row.value)) continue;
        const next = vault.seal(previous, row.tenant, row.key);
        if (vault.decode(next, true, row.tenant, row.key) !== previous) throw Error('凭证回读校验失败，事务已回滚。');
        await query('UPDATE settings SET value=$3::jsonb WHERE tenant=$1 AND key=$2', [row.tenant, row.key, JSON.stringify(next)]);
        await query('INSERT INTO settings(tenant,key,value) VALUES($1,$2,$3::jsonb) ON CONFLICT (tenant,key) DO UPDATE SET value=EXCLUDED.value',
          [row.tenant, row.key + '_encrypted', 'true']);
      }
    }
    return { examined: values.length, alreadyEncrypted: values.length - pending.length, pending: apply ? 0 : pending.length, migrated: apply ? pending.length : 0 };
  });
}

async function main(args) {
  const apply = args[0] === '--apply';
  if ((!apply && args[0] !== '--dry-run') || args.length !== 3 ||
      !(['--tenant', '--all'].includes(args[1])) ||
      (args[1] === '--all' ? args[2] !== 'settings' : !/^[A-Za-z0-9_-]{1,100}$/.test(args[2]))) {
    throw Error('用法：node scripts/migrate-credential-storage.js --dry-run|--apply --tenant <id>，或以 --all settings 指明全量。');
  }
  if (!process.env.YUKE_PG_URL) throw Error('请先确认目标 PostgreSQL 配置。');
  console.log(JSON.stringify(await migrate({ apply, tenant: args[1] === '--tenant' ? args[2] : null })));
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.code || error.message); process.exitCode = 1;
}).finally(() => pg.closeAll());

module.exports = { migrate };
