'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-provider-http-'));
  const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); }); });
  const base = 'http://127.0.0.1:' + port + '/yuke';
  const invites = {};
  for (const code of ['YK-BOUNDARY-A', 'YK-BOUNDARY-B']) invites[code] = { name: 'Synthetic teacher', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false };
  fs.writeFileSync(path.join(data, 'invites.json'), JSON.stringify(invites));
  const child = spawn(process.execPath, ['scripts/fixtures/provider-boundary-http-server.cjs'], { cwd: root, env: { ...process.env, YUKE_DATA_ROOT: data, YUKE_PORT: String(port), YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'inprocess', YUKE_ADMIN_CODES: 'YK-NOBODY' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.stdout.on('data', value => { logs += value; }); child.stderr.on('data', value => { logs += value; });
  async function request(route, body, cookie = '') {
    const response = await fetch(base + route, { method: body == null ? 'GET' : 'POST', headers: { ...(body == null ? {} : { 'Content-Type': 'application/json' }), Cookie: cookie }, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: response.status, json: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const ipc = async (channel, payload, cookie) => (await request('/api/ipc/' + encodeURIComponent(channel), { args: [payload] }, cookie)).json.__result;
  const calls = () => fs.existsSync(path.join(data, 'mock-calls.jsonl')) ? fs.readFileSync(path.join(data, 'mock-calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  try {
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt++) { try { ready = (await request('/healthz')).status === 200; } catch {} if (ready) break; if (child.exitCode != null) throw Error('Fixture exited'); await pause(150); }
    assert(ready, 'real HTTP server starts');
    const a = (await request('/api/login', { code: 'YK-BOUNDARY-A' })).cookie;
    const b = (await request('/api/login', { code: 'YK-BOUNDARY-B' })).cookie;
    assert(a && b, 'ordinary teacher sessions');
    for (const [cookie, provider, host] of [[a, 'moma', 'www.mobileopentokenaccess.com'], [b, 'ark', 'ark.cn-beijing.volces.com']]) {
      assert.equal((await ipc('fixture:providerSetup', { provider }, cookie)).bootHookInstalled, true, 'real boot installed account resolver');
      const probeProvider = provider === 'ark' ? 'moma' : 'ark';
      const probe = await ipc('system:verifyModelConnection', {provider:probeProvider}, cookie);
      assert.equal(probe.success,true,probe.error);
      assert.equal(probe.data.provider,probeProvider);
      assert.equal(probe.data.endpointId,probeProvider==='ark'?'ep-fixture':'kimi-k3');
      const before = calls().length;
      const normal = await ipc('fixture:providerRequest', { provider: provider === 'moma' ? 'ark' : 'moma', apiKey: 'forged-browser-secret', scope: { providerPin: { provider: 'forged' } } }, cookie);
      assert.equal(normal.selected, provider); assert.deepEqual(typeof normal.result === 'string' ? JSON.parse(normal.result) : normal.result, { ok: true });
      assert.equal(calls().length, before + 1); assert.equal(calls().at(-1).host, host);
      const blocked = await ipc('fixture:providerRequest', { opposite: true }, cookie);
      assert.equal(blocked.code, 'PROVIDER_ROUTE_BLOCKED'); assert.equal(blocked.retryable, false); assert.equal(blocked.noRetry, true);
      assert.equal(calls().length, before + 1, 'opposite direct client blocked before mocked transport');
    }
    const auditFiles = fs.readdirSync(data, { recursive: true }).filter(file => path.basename(file) === 'ai-request-events.jsonl');
    const auditText = auditFiles.map(file => fs.readFileSync(path.join(data, file), 'utf8')).join('\n');
    const blocked = auditText.split('\n').filter(Boolean).map(JSON.parse).filter(event => event.status === 'blocked');
    assert.equal(blocked.length, 2);
    assert(blocked.some(event => event.expectedProvider === 'moma' && event.provider === 'ark'));
    assert(blocked.some(event => event.expectedProvider === 'ark' && event.provider === 'moma'));
    assert(!/fixture-(ark|moma|direct)-secret|forged-browser-secret/.test(auditText + logs), 'audit and logs never contain raw synthetic keys');
    console.log('PASS provider-boundary HTTP: real Web boot, two ordinary teachers, both credentials stored, saved provider wins over browser payload, bidirectional direct-client sends blocked with zero network calls; actual audit records expected/actual/blocked without secrets');
  } catch (error) { console.error(logs.slice(-3000)); throw error; } finally {
    child.kill(); await exited;
    const target = path.resolve(data);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()), 'cleanup stays inside temporary root');
    assert(path.basename(target).startsWith('yuke-provider-http-'), 'cleanup only this fixture directory');
    fs.rmSync(target, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
