'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const files = fs.readdirSync(path.join(__dirname, 'e2e')).filter(name => name.endsWith('.js')).map(name => path.join(__dirname, 'e2e', name))
  .filter(file => fs.readFileSync(file, 'utf8').includes("require('../ark-direct-authorization')"));
files.push(path.join(__dirname, 'smoke-test-real-ark.js'));
assert(files.length >= 21);
for (const file of files) {
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 10000,
    env: { ...process.env, YUKE_ALLOW_ARK_DIRECT: '', YUKE_TEST_PROVIDER: 'moma' } });
  assert.equal(result.status, 2, path.basename(file));
  assert.match(result.stderr, /已阻止/);
  assert(!result.stdout.trim(), 'legacy entry must exit before any credentials or course modules are loaded');
}
assert(!/apiKey:\s*'[^']+'/.test(fs.readFileSync(path.join(__dirname, 'e2e/finish-docx.js'), 'utf8')));
console.log(`PASS ${files.length} historical paid Ark entrypoints stop before credential loading without explicit provider and authorization.`);
