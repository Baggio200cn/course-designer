'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { readStorageStatus, MAX_AGE_MS } = require('../src/server/storage-status');
const { ADMIN_HTML } = require('../src/server/admin-console');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-storage-status-'));
const dir = path.join(root, 'reports', 'storage');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'guard-latest.json');
const now = Date.now(), GiB = 1024 ** 3;
function receipt(patch = {}) { fs.writeFileSync(file, JSON.stringify({ at: new Date(now).toISOString(), status: 'healthy', freeAfterBytes: 12 * GiB, ...patch })); return readStorageStatus(root, now); }
try {
  assert.equal(readStorageStatus(root).known, false);
  assert.equal(receipt().level, 'normal');
  assert.equal(receipt({ freeAfterBytes: 9 * GiB }).level, 'danger');
  for (const status of ['blocked', 'insufficient']) assert.equal(receipt({ status }).level, 'danger');
  assert.equal(receipt({ status: 'blocked', freeAfterBytes: null }).level, 'danger');
  const stale = receipt({ at: new Date(now - MAX_AGE_MS - 1).toISOString() });
  assert.equal(stale.freshness, 'stale'); assert.equal(stale.level, 'warning');
  assert.equal(receipt({ at: new Date(now + 3600000).toISOString() }).known, false);
  assert.equal(receipt({ freeAfterBytes: '9000' }).known, false);
  assert.equal(receipt({ reason: '/private', deleted: ['/private'], protected: ['/private'] }).reason, undefined);
  fs.writeFileSync(file, '{bad'); assert.equal(readStorageStatus(root).known, false);
  const original = fs.readFileSync(file); readStorageStatus(root); assert.deepEqual(fs.readFileSync(file), original);
  const script = ADMIN_HTML.match(/<script>([\s\S]*?)<\/script>/)[1]; new vm.Script(script);
  const element = { style: {}, textContent: '' };
  const render = script.slice(script.indexOf('function renderStorage('), script.indexOf('loadStorage();setInterval'));
  const sandbox = { document: { getElementById: () => element }, fmt: x => x };
  vm.createContext(sandbox); vm.runInContext(render, sandbox);
  sandbox.renderStorage(null); assert.match(element.textContent, /未知/);
  sandbox.renderStorage(stale); assert.match(element.textContent, /已过期/);
  sandbox.renderStorage(receipt({ status: 'blocked', freeAfterBytes: 6 * GiB }));
  assert.match(element.textContent, /低于 10 GiB/); assert.equal(element.style.color, '#b42318');
  console.log('PASS storage status: fixed report, allowlist, stale/unknown/low-space, read-only, admin UI rendering');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
