'use strict';

const path = require('node:path');
const { Client } = require('pg');
const { listDatabaseObjects, reminderWindow } = require('../../src/main/services/teacher-retention-inventory.service');

async function main() {
  const [tenant, rawId] = process.argv.slice(2);
  const notebookId = Number(rawId);
  const { YUKE_DATA_ROOT: dataRoot, YUKE_PG_URL: connectionString } = process.env;
  if (!tenant || !/^\d+$/.test(rawId || '') || !Number.isSafeInteger(notebookId) || notebookId < 1
    || !dataRoot || !path.isAbsolute(dataRoot) || !/^postgres(?:ql)?:\/\//.test(connectionString || '')) {
    throw Object.assign(new Error('Invalid audit arguments or server configuration'), { code: 'INVALID_INPUT' });
  }
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const db = {
      kind: 'pg',
      tenant,
      async getNotebookById(id) {
        return (await client.query('SELECT 1 FROM notebooks WHERE tenant=$1 AND id=$2', [tenant, id])).rowCount === 1;
      },
    };
    const inventory = await listDatabaseObjects(db, notebookId, { dataRoot, query: client.query.bind(client) });
    const totals = { records: inventory.objects.length, knownFirstStoredAt: 0, sharedReferences: 0, overdue: 0, reminderWindows: {}, fileStates: {} };
    for (const object of inventory.objects) {
      const window = reminderWindow(object.firstStoredAt);
      if (window) {
        totals.knownFirstStoredAt++;
        if (window.daysRemaining <= 0) totals.overdue++;
        if (window.reminderDays !== null) {
          const day = window.reminderDays;
          totals.reminderWindows[day] = (totals.reminderWindows[day] || 0) + 1;
        }
      }
      const state = object.fileEvidence?.state || 'unrecorded';
      totals.fileStates[state] = (totals.fileStates[state] || 0) + 1;
      if (object.fileEvidence?.otherExactPathReferences > 0) totals.sharedReferences++;
    }
    await client.query('ROLLBACK');
    console.log(JSON.stringify({ inventoryComplete: inventory.inventoryComplete, ...totals }));
  } finally {
    await client.end();
  }
}

main().catch(error => {
  const code = /^[A-Z0-9_]{1,32}$/.test(error.code || '') ? error.code : 'AUDIT_FAILED';
  console.error(code);
  process.exitCode = 1;
});
