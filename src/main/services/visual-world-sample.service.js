'use strict';

const crypto = require('node:crypto');
const sharp = require('sharp');
const { ImageGeneratorService } = require('./image-generator.service');
const { app } = require('../host/electron');

async function generateSample({ db, notebook, candidate, sampleTerm, references = [], onProgress, imageGenerator }) {
  const { anchors, mode } = candidate.visualWorld;
  const effective = candidate.effectiveMode;
  const grounded = anchors.filter(a => a.enabled !== false && a.knowledgePoint && a.evidence && a.why);
  // The first representative page shows how the selected sourcing policy changes the illustration.
  const grounding = effective === 'course' ? 'direct' : 'association';
  const analogy = grounded.find(a => a.grounding === 'association' && a.mapping?.trim() && a.limitation?.trim());
  if (effective === 'analogy' && !analogy) throw new Error('没有完整的类比方案，请重新提炼对应关系和类比边界。');
  const anchor = sampleTerm ? grounded.find(a=>a.term===sampleTerm && (effective!=='analogy' || a.grounding==='association' && a.mapping && a.limitation)) : grounding === 'association' && analogy ? analogy : grounded.find(a=>a.grounding==='direct');
  if (!anchor) throw new Error('没有带知识点和原文依据的候选可用于示例图');
  const style = references.find(r => r.confirmed && r.purpose === 'imageStyle' && r.imageUse !== 'flowchart');
  const prompt = [
    '为学校课程制作一张教师审稿用的教学插图，横版16:9。画面只展示一个教学瞬间，主体关系清楚。',
    '课程：' + notebook.name,
    '知识点：' + anchor.knowledgePoint,
    '画面主体：' + anchor.term,
    anchor.scene || '',
    '说明目的：' + anchor.why,
    '教学依据：' + anchor.evidence,
    anchor.grounding === 'association' ? '类比关系：' + anchor.mapping + '。适用边界：' + anchor.limitation : '根据教学依据直接展示主体，保留真实对象之间的关系。',
    style && '已确认画风：' + String(style.imageStyleDirective || style.digest || '').slice(0, 650),
  ].filter(Boolean).join('\n');
  const provider = await require('../api/provider-selection').selectedProvider(db);
  const label = provider === 'ark' ? '火山引擎' : 'MoMA';
  await onProgress?.('正在用' + label + '生成一张供审核的配图示例…');
  const generator = imageGenerator || new ImageGeneratorService(db, app);
  let image;
  try {
    image = await generator.generateImage({ onlyProvider: provider, model: 'seedream', notebookId: notebook.id,
      sceneType: 'visual-world-sample', promptFinal: prompt, taskId: candidate.id, size: '2560x1440' });
  } catch (error) {
    if (!/endpoint that is currently closed or temporarily unavailable/i.test(error.message)) throw error;
    const request = /Request id:\s*([\w-]+)/i.exec(error.message)?.[1];
    throw new Error(label + ' 图片端点当前关闭或暂不可用，请管理员核实图片模型，恢复后可重试示例图。' + (request ? '服务商请求号：' + request : ''));
  }
  if (image.provider !== provider || !image.imagePath || !image.resourceId) {
    throw new Error('示例图未保存到课程资源库，请重试。');
  }
  const preview = await sharp(image.imagePath, { limitInputPixels: 25000000 })
    .resize({ width: 960, withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
  return { id: crypto.randomUUID(), candidateId: candidate.id, mode, effectiveMode: effective, resourceId: image.resourceId,
    provider: image.provider, model: image.endpointId, createdAt: image.createdAt,
    styleReference:style ? {filename:style.filename || style.name, strength:style.styleStrength || null, directive:style.imageStyleDirective || style.digest} : null,
    grounding:anchor.grounding,mapping:anchor.mapping,limitation:anchor.limitation,term: anchor.term, knowledgePoint: anchor.knowledgePoint, why: anchor.why, lessonNumbers: anchor.lessonNumbers || [],
    dataUrl: 'data:image/webp;base64,' + preview.toString('base64') };
}

module.exports = { generateSample };
