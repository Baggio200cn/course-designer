'use strict';
const assert = require('assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.YUKE_PG_URL = 'pglite://memory';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-revision-'));
require('../src/main/host/electron').__setHost({ app: { getPath: () => tmp, isPackaged: false } });
const Pg = require('../src/main/database/db-pg');
const Json = require('../src/main/database/db-simple');
const svc = require('../src/main/services/artifact-revision.service');
const technical = { title: 'Teaching title', pageKey: 'p1', pageType: 'cover', themeMode: 'dark', imageModel: 'model', imageBase64: 'binary', imagePrompt: 'prompt', layoutType: 'title' };
assert.deepEqual(svc.fields(technical).map(f => f.path), [['title']], 'only teaching text, not rendering identifiers/options');
for (const key of Object.keys(technical).filter(k => k !== 'title')) assert.throws(() => svc.replace({ content: technical }, [key], 'changed'), /可编辑/);
async function run(db, name) {
  const nb = await db.createNotebook({ name: 'revision test' });
  const handlers = new Map();
  require('../src/main/ipc/v2/revision.handlers').register({ handle: (ch, fn) => handlers.set(ch, fn) }, () => ({ db }));
  const call = async (ch, payload) => handlers.get('v2:revision' + ch)(null, payload);
  for (const [stage, type] of Object.entries(svc.TYPES)) {
    const a = await db.createArtifact({ notebookId: nb.id, stage, type, content: { text: 'original', id: 'protected' }, metadata: { lessonNumber: 1 } });
    const scope = { notebookId: nb.id, stage, lessonNumber: 1 };
    const r = await call('Read', scope); assert.equal(r.success, true, JSON.stringify(r));
    assert.equal(r.data.fields.some(f => f.path.includes('id')), false);
    const p = { ...scope, version: r.data.version, artifactId: a.id, path: ['text'], text: 'teacher revised' };
    assert.equal((await call('Apply', { ...p, path: ['__proto__', 'polluted'] })).success, false);
    assert.equal((await call('Apply', { ...p, notebookId: nb.id + 1 })).success, false);
    assert.equal((await call('Apply', p)).success, true);
    assert.equal((await call('Apply', p)).success, false, 'stale version cannot overwrite');
    const after = await db.getArtifactById(a.id);
    assert.equal(after.content.text, 'teacher revised'); assert.equal(after.confirmed, false);
    assert.equal(after.metadata.teacherRevisions[0].before, 'original');
    const v = svc.version(after);
    await db.updateArtifact(a.id, { content: { ...after.content, text: 'other editor' } });
    await assert.rejects(async () => db.updateArtifact(a.id, { content: { text: 'stale' } }, { expectedRevision: v }), /正文已变化/);
  }
  console.log(name + ': 8 stages; manual save, history, protected paths, cross-course and stale CAS passed');
  const a = await db.createArtifact({ notebookId: nb.id, stage: 'lecture', type: 'lecture_final', content: { finalScript: 'Read generation_time_seconds without changing its meaning.' }, metadata: { lessonNumber: 9 } });
  const p = { notebookId: nb.id, stage: 'lecture', lessonNumber: 9, artifactId: a.id, version: svc.version(a), path: ['finalScript'], instruction: 'Make this easier to read.' };
  const provider = require('../src/main/api/provider-config');
  const originalResolve = provider.resolveProviderConfig, originalCreate = provider.createAiClientByConfig;
  let raw = { text: 'Read the duration.' };
  provider.resolveProviderConfig = async () => ({});
  provider.createAiClientByConfig = () => ({ chatJson: async () => raw });
  try {
    assert.equal((await call('Suggest', p)).success, false, 'do not drop technical identifiers');
    raw = { text: 'Read generation_time_seconds (seconds).' };
    assert.equal((await call('Suggest', p)).success, true);
    assert.equal(svc.version(await db.getArtifactById(a.id)), p.version, 'AI candidate must not save');
    raw = { text: null }; assert.equal((await call('Suggest', p)).success, false);
    raw = '{bad JSON'; assert.equal((await call('Suggest', p)).success, false);
    const ppt = await db.createArtifact({ notebookId: nb.id, stage: 'ppt', type: 'ppt_outline',
      content: { pages: [{ pageNumber: 1, title: '三大原则', keyContent: ['第一项', '第二项'] }] },
      metadata: { lessonNumber: 7 } });
    const batch = { notebookId: nb.id, stage: 'ppt', lessonNumber: 7, artifactId: ppt.id,
      version: (await call('Read', { notebookId: nb.id, stage: 'ppt', lessonNumber: 7 })).data.version, mode: 'findings', instruction: '本节全部检查' };
    raw = { changes: [{ id: 0, text: '两大原则' }, { id: 1, text: '第一项说明' }], pending: [] };
    const validJson = JSON.stringify(raw);
    raw = '```json\n' + validJson + '\n```\n请核对上述草稿。';
    const proposal = await call('Suggest', batch);
    assert.equal(proposal.success, true, JSON.stringify(proposal));
    assert.equal(proposal.data.changes.length, 2);
    raw = validJson + '\n' + validJson;
    assert.match((await call('Suggest', batch)).error, /草稿格式有误/);
    raw = validJson.slice(0, -1);
    assert.match((await call('Suggest', batch)).error, /草稿格式有误/);
    assert.equal(svc.version(await db.getArtifactById(ppt.id)), batch.version);
    const changes = proposal.data.changes.map(({ path, text }) => ({ path, text }));
    assert.equal((await call('Apply', { ...batch, changes: [...changes, changes[0]] })).success, false);
    assert.equal((await call('Apply', { ...batch, changes })).success, true);
    assert.equal((await call('Apply', { ...batch, changes })).success, false);
    assert.equal((await db.getArtifactById(ppt.id)).metadata.teacherRevisions.length, 2);
  } finally { provider.resolveProviderConfig = originalResolve; provider.createAiClientByConfig = originalCreate; }
  console.log(name + ': AI candidates, malformed outputs and identifier-loss guards passed');
}
(async () => {
  try { await run(new Json(), 'JSON'); await run(Pg.fromTenant('revision-test'), 'Postgres'); }
  finally { await Pg.closeAll(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
