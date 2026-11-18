'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-classification-http-'));
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const calls = () => {
  const file = path.join(data, 'mock-model-calls.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).length : 0;
};
async function main() {
  const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
  const base = 'http://127.0.0.1:' + port + '/yuke';
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(data, 'invites.json'), JSON.stringify({
    'YK-CLASSIFY-A': { name: '合成老师甲', quotaCNY: 100, createdAt: now, disabled: false },
    'YK-CLASSIFY-B': { name: '合成老师乙', quotaCNY: 100, createdAt: now, disabled: false }
  }));
  const child = spawn(process.execPath, ['scripts/fixtures/material-understanding-http-server.cjs'], {
    cwd: root, env: { ...process.env, YUKE_DATA_ROOT: data, YUKE_PORT: String(port),
      YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'inprocess', YUKE_WORKER_POLL_MS: '50',
      YUKE_ADMIN_CODES: 'YK-CLASSIFY-NOBODY' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', value => { logs += value; });
  child.stderr.on('data', value => { logs += value; });
  async function request(route, body, cookie = '') {
    const response = await fetch(base + route, { method: body == null ? 'GET' : 'POST',
      headers: { ...(body == null ? {} : { 'Content-Type': 'application/json' }), Cookie: cookie },
      body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: response.status, json: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const ipc = (channel, payload, cookie) => request('/api/ipc/' + encodeURIComponent(channel), { args: [payload] }, cookie);
  async function waitJob(id, cookie) {
    for (let tries = 0; tries < 120; tries++) {
      const result = await request('/api/jobs/' + id, null, cookie);
      if (['done', 'failed', 'cancelled'].includes(result.json.job?.status)) return result.json.job;
      await pause(100);
    }
    throw Error('local mock job did not complete');
  }
  try {
    for (let tries = 0; tries < 120; tries++) {
      try { if ((await request('/healthz')).status === 200) break; } catch {}
      if (child.exitCode != null) throw Error('server exited: ' + logs.slice(-1200));
      await pause(150);
    }
    const a = (await request('/api/login', { code: 'YK-CLASSIFY-A' })).cookie;
    const b = (await request('/api/login', { code: 'YK-CLASSIFY-B' })).cookie;
    assert(a && b);
    assert.equal((await ipc('v2:draftMaterialUnderstanding', {}, '')).status, 401);
    const source = [
      { id: 'a', fileName: '教材A.md', text: '第1课时长120分钟。其它知识保留。', tags: ['content'], lessonScope: [1] },
      { id: 'b', fileName: '教材B.md', text: '第1课时长100分钟。其它知识保留。', tags: ['content'], lessonScope: [1] }
    ];
    const created = await ipc('notebook:create', { name: '理解HTTP验收', courseMaterials: source }, a);
    const id = created.json.__result.data.id;
    const read = () => ipc('v2:getCourseContext', { notebookId: id }, a);
    const before = (await read()).json.__result.data;
    const payload = { notebookId: id, materialIds: ['a', 'b'], request: '按原文核对时长', expectedFingerprint: before.materialsFingerprint };
    const queued = await ipc('v2:draftMaterialUnderstanding', payload, a);
    assert(queued.json.__job, JSON.stringify(queued.json));
    const jobId = queued.json.__job.id;
    assert.equal((await ipc('v2:draftMaterialUnderstanding', payload, a)).json.__job.id, jobId);
    const done = await waitJob(jobId, a);
    assert.equal(done.status, 'done'); assert.equal(done.maxAttempts, 1);
    assert.equal(done.result.success, true, JSON.stringify(done.result));
    assert.equal(calls(), 3);
    assert.equal((await ipc('v2:draftMaterialUnderstanding', payload, a)).json.__job.id, jobId);
    assert.equal(calls(), 3, '刷新重提已完成任务不重复付费');
    assert.equal((await request('/api/jobs/' + jobId, null, b)).status, 404);
    assert.equal((await ipc('v2:draftMaterialUnderstanding', payload, b)).json.__result.code, 'NOT_FOUND');
    assert.equal((await ipc('v2:draftMaterialUnderstanding', { ...payload, expectedFingerprint: 'stale' }, a)).json.__result.code, 'MATERIALS_CHANGED');
    const current = (await read()).json.__result.data;
    assert.deepEqual(current.materials.map(item => item.text), source.map(item => item.text));
    const draft = current.materialUnderstanding.latestDraft;
    assert(draft && draft.conflicts.length === 1, JSON.stringify(draft));
    const adoption = { notebookId: id, draftId: draft.draftId, expectedFingerprint: payload.expectedFingerprint, scheduleFingerprint: draft.scheduleFingerprint };
    assert.equal((await ipc('v2:adoptMaterialUnderstanding', adoption, a)).json.__result.code, 'DECISION_REQUIRED');
    const decisions = { [draft.conflicts[0].id]: 'use_material:a' };
    const adopted = await ipc('v2:adoptMaterialUnderstanding', { ...adoption, decisions }, a);
    assert.equal(adopted.json.__result.success, true, JSON.stringify(adopted.json));
    const after = (await read()).json.__result.data;
    assert.deepEqual(after.materials.map(item => item.text), source.map(item => item.text));
    assert(after.materialUnderstanding.lastReview.arrangement);
    assert.equal(after.materialUnderstanding.lastReview.decisions[draft.conflicts[0].id], 'use_material:a');
    const lib = require('../src/main/services/material-library.service');
    const effective = lib.selectForPurpose(after.materials, 'content', { strict: true, lessonNumber: 1 });
    assert(effective.find(item => item.id === 'a').text.includes('120分钟'));
    assert(!effective.find(item => item.id === 'b').text.includes('100分钟'));
    assert(effective.find(item => item.id === 'b').text.includes('其它知识保留。'));
    const fresh = { ...payload, expectedFingerprint: after.materialsFingerprint, request: 'force-failure' };
    const failing = await ipc('v2:draftMaterialUnderstanding', fresh, a);
    assert(failing.json.__job, JSON.stringify(failing.json));
    const failed = await waitJob(failing.json.__job.id, a);
    assert.equal(failed.maxAttempts, 1); assert.equal(failed.result.success, false);
    await pause(500); assert.equal(calls(), 4);
    console.log('PASS real HTTP understanding: teacher authentication, durable queue/replay, tenant/CAS gates, persisted draft, explicit conflict choice/adoption, original text preserved, real purpose projection, review reload, provider failure single attempt. Mock model only.');
  } catch (error) { console.error(logs.slice(-2500)); throw error; }
  finally { child.kill(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
