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
const values = { ai_provider: 'moma', moma: 'private-test-key', moma_model_image: 'seedream-5.0-lite', moma_model_video: 'seedance-test' };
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
  // seedream50lite.pdf (API v10.8): request endpoint and request model are exact;
  // the response's Doubao-Seedream-5.0-Lite label is not the request model ID.
  assert.equal(requests[0].url, 'https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/images/generations');
  assert.equal(requests[0].options.retries, 0, 'image submission must not be automatically duplicated');
  assert.deepEqual(requests[0].body, { model: 'seedream-5.0-lite', prompt: requests[0].body.prompt, style: 'vivid', size: '2K', quality: 'standard', n: 1 });
  const {generateSample} = require('../src/main/services/visual-world-sample.service');
  const candidate = {id:'candidate-1',effectiveMode:'course',visualWorld:{mode:'course',anchors:[
    {term:'课表',knowledgePoint:'安排课时',grounding:'direct',why:'查看课次安排',evidence:'本班课表记录课次和地点。'}]}};
  const beforeSample = requests.length;
  values.ai_provider = 'ark';
  await assert.rejects(generateSample({db, notebook:{id:1}, candidate}), /Ark API Key/);
  assert.equal(requests.length, beforeSample);
  values.ai_provider = 'moma';
  const sharp = require('sharp');
  const fixture = path.join(tmp, 'sample.png');
  await sharp({create:{width:1200,height:700,channels:3,background:'#446699'}}).png().toFile(fixture);
  const sample = await generateSample({db, notebook:{id:1}, candidate, imageGenerator:{async generateImage(input) {
    assert.equal(input.onlyProvider, 'moma'); assert.equal(input.taskId, candidate.id);
    assert.match(input.promptFinal, /课表/);
    return {provider:'moma',resourceId:3,imagePath:fixture,endpointId:'test-image',createdAt:new Date().toISOString()};
  }}});
  assert.equal(sample.candidateId, candidate.id); assert.equal(sample.mode, 'course');
  assert.equal(sample.knowledgePoint, '安排课时'); assert.equal(sample.resourceId, 3);
  assert.equal((await sharp(Buffer.from(sample.dataUrl.split(',')[1],'base64')).metadata()).width,960);
  await assert.rejects(generateSample({db, notebook:{id:1}, candidate, imageGenerator:{async generateImage() {
    throw Error('The request targeted an endpoint that is currently closed or temporarily unavailable. Request id: closed-fixture');
  }}}), /MoMA 图片端点当前关闭或暂不可用.*closed-fixture/);
  values.ai_provider='ark';
  values.ark_endpoint_image='ep-configured';
  values.ark_endpoint_structure_image='ep-old';
  assert.equal(await new ImageGeneratorService(db,app).getEndpointByModel('seedream'),'ep-configured');
  const arkSample=await generateSample({db,notebook:{id:1},candidate,imageGenerator:{async generateImage(input){
    assert.equal(input.onlyProvider,'ark');
    return {provider:'ark',resourceId:4,imagePath:fixture,endpointId:'ep-configured'};
  }}});
  assert.equal(arkSample.model,'ep-configured');
  values.ai_provider='moma';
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
