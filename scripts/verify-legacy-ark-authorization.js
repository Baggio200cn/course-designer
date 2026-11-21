'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const files = fs.readdirSync(path.join(__dirname, 'e2e')).filter(name => name.endsWith('.js')).map(name => path.join(__dirname, 'e2e', name))
  .filter(file => fs.readFileSync(file, 'utf8').includes("require('../ark-direct-authorization')"));
files.push(path.join(__dirname, 'smoke-test-real-ark.js'));
files.push(path.join(__dirname, 'test-ark-fetch.js'));
assert(files.length >= 21);
for (const file of files) {
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 10000,
    env: { ...process.env, YUKE_ALLOW_ARK_DIRECT: '', YUKE_TEST_PROVIDER: 'moma' } });
  assert.equal(result.status, 2, path.basename(file));
  assert.match(result.stderr, /已阻止/);
  assert(!result.stdout.trim(), 'legacy entry must exit before any credentials or course modules are loaded');
}
assert(!/apiKey:\s*'[^']+'/.test(fs.readFileSync(path.join(__dirname, 'e2e/finish-docx.js'), 'utf8')));
assert(!/const apiKey\s*=\s*['"][^'"]+['"]/.test(fs.readFileSync(path.join(__dirname, 'test-ark-fetch.js'), 'utf8')));
const readDevKey = env => spawnSync(process.execPath, ['-e', "require('./scripts/dev-api-key').devApiKey()"], {
  cwd: path.join(__dirname, '..'), env: { ...process.env, ARK_DEV_API_KEY: 'fixture-only', ...env }, encoding: 'utf8',
});
const moma = readDevKey({ YUKE_TEST_PROVIDER: 'moma' });
assert.notEqual(moma.status, 0);
assert.match(moma.stderr, /禁止读取火山开发凭据/);
assert.equal(readDevKey({ YUKE_TEST_PROVIDER: 'ark' }).status, 0);
for (const file of ['db-pg.js', 'db-simple.js']) {
  assert(!fs.readFileSync(path.join(__dirname, '../src/main/database', file), 'utf8').includes('_defaultArkSettings'),
    'fresh stores must not seed an Ark credential or endpoint');
}
console.log(`PASS ${files.length} historical paid Ark entrypoints stop before credential loading without explicit provider and authorization.`);
