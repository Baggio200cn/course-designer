'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MOMA_BASE_URL } = require('../api/moma-config');
const { postJsonWithRetry, isGenerationCancelled, makeCancelledError } = require('../api/request-utils');

// One explicit creation, followed by GETs only. Receipts retain task IDs on failure.
async function generateMomaVideo({ db, app, prompt, notebookId, durationSec, withBgm,
  startFramePath, startFrameUrl, endFramePath, endFrameUrl, concat, split, ffmpegExists, expectedVideoModel }) {
  if (await require('../api/provider-selection').selectedProvider(db) !== 'moma') {
    throw Object.assign(new Error('服务商校验未通过：当前未选择 MoMA，本次未创建视频任务。'), { code: 'PROVIDER_ROUTE_BLOCKED', retryable: false });
  }
  await require('../api/provider-boundary').assertDestination(`${MOMA_BASE_URL}/videos`, 'moma');
  const apiKey = String(await db.getApiKey('moma') || '').trim();
  const model = String(await db.getApiKey('moma_model_video') || '').trim();
  if (!apiKey || !model) throw new Error('MoMA 视频密钥或模型未配置；未回退火山');
  if(expectedVideoModel && model!==expectedVideoModel) throw Error('当前视频模型已变化，未提交订单');
  if (startFramePath || startFrameUrl || endFramePath || endFrameUrl) {
    throw new Error('MoMA 首尾帧参数尚未验证，请先选择纯文字生成视频；未回退火山');
  }
  const targetDuration = Number(durationSec || 60);
  if (!Number.isInteger(targetDuration) || targetDuration < 4 || targetDuration > 120) throw new Error('MoMA 视频时长须为4至120秒整数');
  const count = Math.ceil(targetDuration / 8);
  if (count > 1 && !ffmpegExists()) throw new Error('多段MoMA视频需要FFmpeg，请先配置');
  const durations = Array.from({ length: count }, (_, i) => Math.floor(targetDuration / count) + (i < targetDuration % count ? 1 : 0));
  const prompts = split(prompt, count, targetDuration / count);
  const dir = path.join(app.getPath('userData'), 'generated-videos');
  fs.mkdirSync(dir, { recursive: true });
  const job = require('../jobs/worker').currentJob();
  const runId = job ? `job-${crypto.createHash('sha256').update(String(job.tenant)).digest('hex').slice(0, 12)}-${job.id}` : crypto.randomUUID();
  const receiptPath = path.join(dir, `moma-${runId}.json`);
  // A worker lease or timeout retry must never create the same paid tasks again.
  if (fs.existsSync(receiptPath)) {
    const previous = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    if (previous.state === 'completed' && previous.result && fs.existsSync(previous.result.videoPath)) return previous.result;
    const error = new Error(`此任务已有MoMA视频请求记录，请核对已保存的任务ID，勿重复创建：${(previous.tasks || []).map(t => t.id).join(', ') || '创建结果待核实'}`);
    error.code = 'BAD_REQUEST'; error.retryable = false; throw error;
  }
  const receipt = { provider: 'moma', model, notebookId, targetDuration, state: 'running', tasks: [] };
  const save = () => fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
  const checkCancel = () => { if (isGenerationCancelled()) throw makeCancelledError(); };
  const segments = [];
  save();
  try {
    for (let i = 0; i < count; i++) {
      checkCancel();
      const created = await postJsonWithRetry(`${MOMA_BASE_URL}/videos`, apiKey, {
        model, ratio: '16:9', resolution: '720p', camera_fixed: false,
        generate_audio: Boolean(withBgm), watermark: false,
        duration: durations[i], content: [{ type: 'text', text: prompts[i] }],
      }, { retries: 0, expectedProvider: 'moma' }).catch(error => {
        if (error.status===403 && /券(?:余额|额度)不足/.test(String(error.detail))) {
          error.momaFirstCreateRejected = i === 0 && receipt.tasks.length === 0;
          receipt.rejection={phase:'create',segment:i+1,status:403,reason:'voucher_balance',requestId:error.requestId||null};
          error.message='MoMA 拒绝创建第 '+(i+1)+' 段视频（403：券余额不足）。该段没有返回任务编号。请在 MoMA 核对当前密钥可用于此视频模型的券额。'+(error.requestId?' 请求ID：'+error.requestId:'');
        }
        throw error;
      });
      if (!created?.id || !/^[\w-]+$/.test(created.id)) throw new Error('MoMA视频已请求但未返回有效任务ID，勿重复创建');
      const task = { id: created.id, seconds: durations[i], status: 'submitted' };
      receipt.tasks.push(task); save();
      let done = false;
      for (let poll = 0; poll < 120; poll++) {
        checkCancel();
        const r = await require('../api/provider-boundary').fetchModel(`${MOMA_BASE_URL}/videos/${task.id}`, {
          headers: { Authorization: `Bearer ${apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(30000),
        }, 'moma');
        if (!r.ok) throw new Error(`MoMA视频查询HTTP ${r.status}，任务${task.id}已保留`);
        const state = await r.json(); task.status = state.status; task.usage = state.usage || null; save();
        if (state.status === 'completed') { require('../../server/moma-usage').videoOutcome(task); done = true; break; }
        if (['failed', 'cancelled', 'canceled'].includes(state.status)) throw new Error(`MoMA视频任务${task.id}状态${state.status}`);
        if (!['queued', 'pending', 'in_progress'].includes(state.status)) throw new Error(`MoMA视频返回未知状态，任务${task.id}已保留`);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
      if (!done) throw new Error(`MoMA视频仍在运行，任务${task.id}已保留，请勿重复创建`);
      checkCancel();
      let media = await require('../api/provider-boundary').fetchModel(`${MOMA_BASE_URL}/videos/${task.id}/content`, {
        headers: { Authorization: `Bearer ${apiKey}` }, redirect: 'manual', signal: AbortSignal.timeout(180000),
      }, 'moma');
      if ([301,302,303,307,308].includes(media.status)) {
        const url = new URL(media.headers.get('location'), MOMA_BASE_URL);
        if (url.protocol !== 'https:') throw new Error('MoMA视频下载重定向不是HTTPS');
        // Never forward the MoMA credential to the storage host.
        media = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(180000) });
      }
      if (!media.ok) throw new Error(`MoMA视频下载HTTP ${media.status}`);
      const bytes = Buffer.from(await media.arrayBuffer());
      if (bytes.subarray(4,8).toString() !== 'ftyp') throw new Error('MoMA视频下载不是MP4文件');
      const file = path.join(dir, `moma-${runId}-${i}.mp4`);
      fs.writeFileSync(file, bytes); segments.push(file);
    }
    const videoPath = path.join(dir, `moma-${runId}-full.mp4`);
    if (segments.length === 1) fs.copyFileSync(segments[0], videoPath); else concat(segments, videoPath);
    const resource = await db.createResource({ notebookId: notebookId || null, originalName: path.basename(videoPath),
      name: path.basename(videoPath), storagePath: videoPath, sourcePath: null, type: 'video', size: fs.statSync(videoPath).size,
      tags: ['AI生成', 'moma', model, `duration_${targetDuration}s`] });
    const result = { provider: 'moma', model, endpointId: model, prompt, videoPath, videoUrl: null,
      resourceId: resource.id, targetDuration, segmentCount: count, createdAt: new Date().toISOString() };
    receipt.state = 'completed'; receipt.resourceId = resource.id; receipt.result = result; save();
    return result;
  } catch (error) {
    receipt.state = 'needs-review'; receipt.error = String(error.message).replaceAll(apiKey, '[redacted]'); save();
    // Do not let worker retries create a second set of paid tasks after uncertain failure.
    error.retryable = false;
    error.code = error.code || 'BAD_REQUEST'; throw error;
  }
}
module.exports = { generateMomaVideo };
