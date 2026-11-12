'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { register } = require('../src/main/ipc/v2/slide-gif.handlers');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-gif-handler-'));
const theme = { confirmed: true, background: '#151B19', textColor: '#F5F1E9', accentColor: '#B79055', titleFont: 'Arial', bodyFont: 'Arial', density: '简洁', layout: '图文分区', marginPercent: 6, contentLayout: 'side-by-side' };
const store = [{ id: 1, notebookId: 1, type: 'ppt_outline', stage: 'ppt', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 2 }, content: { pptPages: [{ id: 'p1', title: '证据核对', keyContent: ['读取资料', '核对证据'], courseTheme: theme }] } }];
const stateCalls = [];
const db = {
  markDownstreamDirty: async (...args) => stateCalls.push(args),
  getNotebookById: async n => n === 1 ? { id: 1 } : null,
  listArtifacts: async f => structuredClone(store.filter(a => a.notebookId === f.notebookId && (!f.type || a.type === f.type) && (!f.stage || a.stage === f.stage))),
  getArtifactById: async id => structuredClone(store.find(a => a.id === Number(id))),
  createArtifact: async a => { const made = { ...structuredClone(a), id: store.length + 1 }; store.push(made); return structuredClone(made); },
  updateArtifact: async (id, patch) => { Object.assign(store.find(a => a.id === Number(id)), structuredClone(patch)); },
  listResources: async () => [{ id: 9, notebookId: 99, storagePath: path.join(root, 'other.mp4') }]
};
const channels = new Map(); register({ handle: (name, fn) => channels.set(name, fn) }, () => ({ db, app: { getPath: () => root }, syncWorkflowStageAvailability: async () => {} }));
const payload = { notebookId: 1, lessonNumber: 2, pageId: 'p1' };
const call = (name, p = {}, event = {}) => channels.get('v2:' + name)(event, { ...payload, ...p });
(async () => {
  assert.equal((await call('slideGifSources', { notebookId: 99 })).success, false);
  assert.equal((await call('generateSlideGif', { mode: 'video', resourceId: 9, duration: 3, start: 0 })).success, false, 'cannot read another course video');
  const made = await call('generateSlideGif', { mode: 'steps', duration: 3, start: 0 });
  assert(made.success, made.error); assert.equal(store[0].confirmed, true, 'candidate does not alter teacher confirmation');
  const applied = await call('applySlideGif', { candidateId: made.data.id });
  assert(applied.success, applied.error); assert.equal(store[0].confirmed, false, 'adoption requires a new teacher review');
  assert.deepEqual(stateCalls, [[1, 'ppt', 'ppt-gif-applied']], 'adoption marks downstream content for review');
  assert.equal(store[0].content.pptPages[0].animatedImagePath, made.data.animatedImagePath);
  assert.equal((await call('applySlideGif', { candidateId: made.data.id })).success, false, 'duplicate adoption is rejected');
  const newer = await call('generateSlideGif', { mode: 'steps', duration: 3, start: 0 });
  assert(newer.success, newer.error); store[0].content.pptPages[0].title = '老师已改标题';
  assert.match((await call('applySlideGif', { candidateId: newer.data.id })).error, /已修改/);
  const task = call('generateSlideGif', { mode: 'steps', duration: 12, start: 0 });
  let status;
  for (let i = 0; i < 30; i++) { status = (await call('slideGifStatus')).data; if (status?.state === 'rendering') break; await new Promise(r => setTimeout(r, 10)); }
  assert.equal(status.state, 'rendering');
  assert.equal((await call('cancelSlideGif', { candidateId: status.id })).data.cancelled, true);
  const stopped = await task; assert.equal(stopped.success, false);
  assert.equal((await call('slideGifStatus')).data.state, 'cancelled');
  assert(!fs.existsSync(path.join(root, 'generated-slide-gifs', '1', status.runId, 'animation.gif')), 'cancelled output must not be adopted');
  console.log('PASS GIF handlers: course isolation, render candidate, explicit adoption, stale-source guard, duplicate adoption, cancellation');
})().catch(e => { console.error(e); process.exitCode = 1; });
