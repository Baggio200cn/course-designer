'use strict';

const { createHash } = require('crypto');
const materialWrites = require('./course-material-write.service');
const { materialRevision } = require('./material-version.service');
const { resolvePoolReferences } = require('./source-contract.service');

function bindContentReferences(refs, current) {
  const materials = [...current];
  const bound = refs.map(ref => {
    if (!ref || !ref.confirmed || (ref.purpose || 'content') !== 'content') return ref;
    if (ref.materialId != null || ref.kind === 'pool') {
      const [resolved] = resolvePoolReferences([ref], materials);
      return resolved.materialId != null ? { ...resolved, content: '' } : resolved;
    }
    const text = String(ref.content || '');
    if (!text.trim()) return ref;
    if (/…（已截断[^）]*）\s*$/.test(text)) throw new Error('参考仅存有截断预览，请重新导入完整正文并确认。');
    const legacyKey = createHash('sha256').update(JSON.stringify([ref.filename, ref.sourceUrl, text])).digest('hex');
    const id = 'ref:' + (ref._rid || legacyKey);
    let material = materials.find(m => m && String(m.id) === id);
    if (material && material.text !== text) throw new Error('该参考的原文已有新版本，请重新载入素材并核对后选用。');
    if (!material) {
      material = { id, fileName: ref.filename || '课程参考素材', kind: '课程内容参考', text, chars: text.length,
        tags: ['content'], ...(ref.sourceUrl ? { sourceUrl: ref.sourceUrl } : {}) };
      materials.push(material);
    }
    return { ...ref, materialId: id, materialRevision: materialRevision(material), content: '' };
  });
  return { materials, bound };
}

async function saveCourseReferences(db, notebookId, patch) {
  const refs = patch.pptExternalReferences;
  if (!Array.isArray(refs) || !refs.some(r => r && r.confirmed && (r.purpose || 'content') === 'content' &&
      (r.materialId != null || r.kind !== 'pool' && String(r.content || '').trim()))) {
    return await db.upsertWorkflowState(notebookId, patch);
  }
  // Archive the authoritative source first. A retry with the same reference ID is idempotent.
  let bound;
  await materialWrites.mutate(db, notebookId, current => {
    const changes = bindContentReferences(refs, current);
    bound = changes.bound;
    return changes.materials;
  }, null, async () => {
    await db.upsertWorkflowState(notebookId, { ...patch, pptExternalReferences: bound });
  });
}
module.exports = { bindContentReferences, saveCourseReferences };
