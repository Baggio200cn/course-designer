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
  const child = spawn(process.execPath, ['scripts/fixtures/material-classification-http-server.cjs'], {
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
    assert.equal((await ipc('v2:draftMaterialClassification', {}, '')).status, 401);
    const created = await ipc('notebook:create', { name: '分类HTTP验收', courseMaterials: [
      { id: 's1', fileName: '教材.md', text: '实际来源正文', tags: ['content'] }
    ] }, a);
    const id = created.json.__result.data.id;
    const materials = await ipc('v2:getCourseContext', { notebookId: id }, a);
    const payload = { notebookId: id, materialIds: ['s1'], request: '用于知识讲解', expectedFingerprint: materials.json.__result.data.materialsFingerprint };
    const queued = await ipc('v2:draftMaterialClassification', payload, a);
    assert(queued.json.__job, JSON.stringify(queued.json));
    const jobId = queued.json.__job.id;
    const duplicate = await ipc('v2:draftMaterialClassification', payload, a);
    assert.equal(duplicate.json.__job.id, jobId);
    assert.equal(duplicate.json.__job.reused, true);
    const done = await waitJob(jobId, a);
    assert.equal(done.status, 'done');
    assert.equal(done.maxAttempts, 1);
    assert.equal(done.result.success, true, JSON.stringify(done.result));
    assert.equal(calls(), 1);
    const reused = await ipc('v2:draftMaterialClassification', payload, a);
    assert.equal(reused.json.__job.id, jobId, '完成后刷新重提应复用结果');
    assert.equal(calls(), 1);
    assert.equal((await request('/api/jobs/' + jobId, null, b)).status, 404);
    const crossTenant = await ipc('v2:draftMaterialClassification', payload, b);
    assert.equal(crossTenant.json.__result.code, 'NOT_FOUND');
    assert.equal(calls(), 1);
    const stale = await ipc('v2:draftMaterialClassification', { ...payload, expectedFingerprint: 'stale' }, a);
    assert.equal(stale.json.__result.code, 'MATERIALS_CHANGED');
    assert.equal(calls(), 1);

    // Save a changed confirmed schedule through the real handler, without any model.
    const schedule = await ipc('v2:saveSchedule', { notebookId: id, schedule: { header: { totalHours: 2, minutesPerHour: 60 }, schedule: [
      { session: 1, topic: '第一节', hours: 2, theoryHours: 1, practiceHours: 1 }
    ] } }, a);
    assert.equal(schedule.json.__result.success, true, JSON.stringify(schedule.json));
    const confirmed = await ipc('v2:confirmSchedule', { notebookId: id, artifactId: schedule.json.__result.data.artifactId }, a);
    assert.equal(confirmed.json.__result.success, true, JSON.stringify(confirmed.json));
    const second = await ipc('v2:draftMaterialClassification', payload, a);
    assert.notEqual(second.json.__job.id, jobId, '新课表必须进入新任务指纹');
    const secondDone = await waitJob(second.json.__job.id, a);
    assert(secondDone.result.success, JSON.stringify(secondDone.result));
    assert.equal(calls(), 2);
    assert.notEqual(secondDone.result.data.scheduleFingerprint, done.result.data.scheduleFingerprint);
    const oldApply = await ipc('v2:saveCourseMaterials', { notebookId: id,
      materials: materials.json.__result.data.materials,
      expectedFingerprint: payload.expectedFingerprint,
      expectedScheduleFingerprint: done.result.data.scheduleFingerprint }, a);
    assert.equal(oldApply.json.__result.code, 'CLASSIFICATION_SCHEDULE_CHANGED');

    const changing = await ipc('v2:draftMaterialClassification', { ...payload, request: 'schedule-change-during-draft' }, a);
    for (let count = 0; count < 50 && calls() < 3; count++) await pause(20);
    assert.equal(calls(), 3);
    const updatedSchedule = await ipc('v2:saveSchedule', { notebookId: id, artifactId: schedule.json.__result.data.artifactId,
      schedule: { header: { totalHours: 2, minutesPerHour: 60 }, schedule: [{ session: 1, topic: '更新后的第一节', hours: 2, theoryHours: 1, practiceHours: 1 }] } }, a);
    assert(updatedSchedule.json.__result.success, JSON.stringify(updatedSchedule.json));
    assert((await ipc('v2:confirmSchedule', { notebookId: id, artifactId: updatedSchedule.json.__result.data.artifactId }, a)).json.__result.success);
    const changedDuringDraft = await waitJob(changing.json.__job.id, a);
    assert.equal(changedDuringDraft.result.code, 'CLASSIFICATION_SCHEDULE_CHANGED');

    const failing = await ipc('v2:draftMaterialClassification', { ...payload, request: 'force-failure' }, a);
    const failed = await waitJob(failing.json.__job.id, a);
    assert.equal(failed.maxAttempts, 1);
    assert.equal(failed.result.success, false);
    await pause(1000);
    assert.equal(calls(), 4, '失败不自动重新调用模型');
    console.log('PASS real HTTP classification: teacher login, durable queue, active and completed replay, tenant isolation, preflight no-call, trusted schedule pin, stale adoption rejection, single attempt; mock provider only.');
  } catch (error) {
    console.error(logs.slice(-3500));
    throw error;
  } finally {
    child.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
