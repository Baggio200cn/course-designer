'use strict';
// Network-free integration checks for the actual media services.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-moma-media-'));
const workspace = require.resolve('../src/main/services/workspace-dir.service');
require.cache[workspace] = { id: workspace, filename: workspace, loaded: true, exports: { getRoot: async () => tmp } };
const requests = [];
let mode = 'ok';
const transport = require.resolve('../src/main/api/request-utils');
require.cache[transport] = { id: transport, filename: transport, loaded: true, exports: {
  isGenerationCancelled: () => false,
  makeCancelledError: () => new Error('cancelled'),
  postJsonWithRetry: async (url, key, body, options) => {
    requests.push({ url, key, body, options });
    assert.match(url, /^https:\/\/www\.mobileopentokenaccess\.com\//);
    assert.equal(key, 'private-test-key');
    if (mode==='voucher' && url.endsWith('/videos')) throw Object.assign(new Error('鉴权失败'),{status:403,detail:'券余额不足，请充值！',requestId:'fixture-quota'});
    if (url.endsWith('/videos')) return { id: 'test-task' };
    return { data: [{ b64_json: Buffer.from('test-image').toString('base64') }] };
  },
} };
const values = { ai_provider: 'moma', moma: 'private-test-key', moma_model_image: 'seedream-test', moma_model_video: 'seedance-test' };
const db = { getApiKey: async key => values[key], createResource: async data => ({ id: 1, ...data }) };
const app = { getPath: () => tmp };
const originalFetch = global.fetch;
global.fetch = async (url, options) => {
  if (String(url).includes('storage.example')) {
    assert.equal(options.headers?.Authorization, undefined, 'no credential on redirected media');
    return { ok: true, arrayBuffer: async () => Buffer.from('\x00\x00\x00\x18ftypisom') };
  }
  assert.match(String(url), /^https:\/\/www\.mobileopentokenaccess\.com\//);
  assert.equal(options.headers.Authorization, 'Bearer private-test-key');
  if (String(url).endsWith('/content')) return { status: 302, headers: { get: () => 'https://storage.example/video.mp4' } };
  return { ok: true, json: async () => ({ status: mode === 'ok' ? 'completed' : 'failed' }) };
};
(async () => {
  const { ImageGeneratorService } = require('../src/main/services/image-generator.service');
  const image = await new ImageGeneratorService(db, app).generateImage({ promptFinal: 'circle', notebookId: 1 });
  assert.equal(image.provider, 'moma');
  assert.equal(requests[0].body.model, 'seedream-test');
  const { generateMomaVideo } = require('../src/main/services/moma-video.service');
  const worker = require('../src/main/jobs/worker');
  let jobId = 7;
  worker.currentJob = () => ({ id: jobId, tenant: 'test-account' });
  const args = { db, app, prompt: 'circle', durationSec: 8, notebookId: 1, withBgm: false,
    split: text => [text], ffmpegExists: () => true };
  const video = await generateMomaVideo(args);
  assert.ok(fs.existsSync(video.videoPath));
  assert.equal(requests.at(-1).options.retries, 0);
  assert.equal(requests.at(-1).body.model, 'seedance-test');
  const before = requests.length;
  assert.equal((await generateMomaVideo(args)).videoPath, video.videoPath);
  assert.equal(requests.length, before, 'completed worker retry reuses saved result without new API creation');
  await assert.rejects(generateMomaVideo({ ...args, startFrameUrl: 'https://example.com/a.png' }), /首尾帧/);
  assert.equal(requests.length, before, 'unverified frame mode incurs no call');
  mode = 'failed';
  jobId = 8;
  await assert.rejects(generateMomaVideo(args), error => error.retryable === false && error.code === 'BAD_REQUEST');
  assert.equal(requests.length, before + 1, 'failed video is not recreated');
  await assert.rejects(generateMomaVideo(args), /已有MoMA视频请求记录/);
  assert.equal(requests.length, before + 1, 'uncertain worker retry is blocked before creating a paid task');
  const receipts = fs.readdirSync(path.join(tmp, 'generated-videos')).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(fs.readFileSync(path.join(tmp, 'generated-videos', name))));
  assert.ok(receipts.some(r => r.state === 'needs-review' && r.tasks[0].id === 'test-task'));
  assert.ok(!JSON.stringify(receipts).includes('private-test-key'));
  mode='voucher'; jobId=9;
  const start=requests.length;
  const refused={...args,durationSec:15,split:()=>['first','second']};
  await assert.rejects(generateMomaVideo(refused), e=>e.momaFirstCreateRejected===true && e.retryable===false && /第 1 段.*券余额不足/.test(e.message) && !e.message.includes('鉴权失败'));
  await assert.rejects(generateMomaVideo(refused), /已有MoMA视频请求记录/);
  assert.equal(requests.length,start+1,'no second segment or automatic duplicate order');
  const billReceipt=fs.readdirSync(path.join(tmp,'generated-videos')).find(n=>n.endsWith('-9.json'));
  const rec=JSON.parse(fs.readFileSync(path.join(tmp,'generated-videos',billReceipt)));
  assert.equal(rec.rejection.requestId,'fixture-quota'); assert.equal(rec.tasks.length,0);
  delete values.moma;
  await assert.rejects(generateMomaVideo(args), /未配置/);
  await assert.rejects(new ImageGeneratorService(db, app).generateImage({ promptFinal: 'circle' }), /MoMA/);
  console.log('MoMA media routing, receipts, no fallback and redirect credential checks passed (mock transport)');
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { global.fetch = originalFetch; fs.rmSync(tmp, { recursive: true, force: true }); });
