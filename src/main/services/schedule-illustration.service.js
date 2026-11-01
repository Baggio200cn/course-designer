'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function fingerprint(artifact) {
  return crypto.createHash('sha256').update(JSON.stringify(artifact.content || {})).digest('hex');
}
async function readIllustration(db, artifact) {
  if (!artifact) return null;
  const items = await db.getArtifactsByNotebook(artifact.notebookId);
  const latest = items.filter(a => a.type === 'schedule_illustration' &&
    a.sourceArtifactIds?.some(id => String(id) === String(artifact.id)))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || Number(b.id) - Number(a.id))[0];
  if (!latest) return null;
  const data = latest.content || {};
  if (data.sourceHash !== fingerprint(artifact)) return { status: 'stale', error: '进度表已修改，请更新配图。' };
  if (data.status !== 'ready') return data;
  const resource = await db.getResourceById(data.resourceId);
  if (!resource || String(resource.notebookId) !== String(artifact.notebookId) || !resource.storagePath || !fs.existsSync(resource.storagePath)) {
    return { status: 'failed', error: '配图文件不可用，请补生成。' };
  }
  return { ...data, imagePath: resource.storagePath };
}

async function generateIllustration({ db, imageGeneratorService, artifact, event }) {
  const existing = await readIllustration(db, artifact);
  if (existing?.status === 'ready') return existing; // 重试/Worker 恢复不重复收费。
  const sourceHash = fingerprint(artifact);
  const save = async content => {
    await db.createArtifact({ notebookId: artifact.notebookId, type: 'schedule_illustration', stage: 'schedule',
      title: '教学进度表主题配图', content: { ...content, sourceHash },
      sourceArtifactIds: [artifact.id], confirmed: false, status: 'draft' });
    return content;
  };
  if (event?.__job?.isCancelled?.()) return save({ status: 'failed', error: '已取消配图，进度表正文已保留。' });
  try {
    await event?.__job?.setProgress?.({ step: 2, total: 2, text: '正文已保存，Seedream 正在生成进度表配图' });
    if (!imageGeneratorService) throw new Error('图片生成服务未初始化');
    const schedule = artifact.content || {};
    const topic = { course: schedule.header?.courseName || '', objective: schedule.objective || '',
      chapters: [...new Set((schedule.schedule || []).map(r => r.chapterTitle || r.content).filter(Boolean))] };
    const prompt = fs.readFileSync(path.join(__dirname, '../../../prompts/schedule-illustration.md'), 'utf8');
    const image = await imageGeneratorService.generateImage({ notebookId: artifact.notebookId,
      model: 'seedream', sceneType: 'schedule', size: '2560x1440', retries: 0,
      promptFinal: `${prompt}\n${JSON.stringify(topic).slice(0, 8000)}` });
    if (!image.resourceId || !image.imagePath) throw new Error(image.downloadError || '未取得可保存的配图');
    // 付费调用完成后即保存凭据；教师随后改正文时，readIllustration 会标记过期。
    await save({ status: 'ready', resourceId: image.resourceId, provider: image.provider,
      model: image.endpointId, createdAt: image.createdAt });
    return readIllustration(db, artifact);
  } catch (error) {
    return save({ status: 'failed', error: String(error.message || error).slice(0, 500) });
  }
}
module.exports = { generateIllustration, readIllustration, fingerprint };
