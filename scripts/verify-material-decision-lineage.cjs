'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const retrieval = require('../src/main/services/textbook-retrieval.service');
const projection = require('../src/main/services/material-use-projection.service');
const product = require('../src/main/services/product-lineage.service');
const lecture = require('../src/main/services/lecture-lineage.service');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
async function main() {
  const text = '第1课时长100分钟。其它知识保留。';
  const material = { id: 'm1', fileName: '第1课教材.md', text, tags: ['content'], lessonScope: [1], materialUnderstanding: { exclusions: [{
    locator: 'paragraph:1', chunkHash: hash(text), excerpt: '第1课时长100分钟。', origin: 'native', sourceTextSha256: hash(text), lessonScope: [1], state: 'excluded', draftId: 7
  }] } };
  const hit = await retrieval.retrieveForLessonAsync([material], { topic: '其它知识', lessonNumber: 1 }, { purposes: ['content'], maxChars: 2000, minPassages: 1 });
  assert(hit.ok && hit.passages.length); assert(!hit.passages[0].text.includes('100分钟'));
  const supplied = product.suppliedPassages([material], hit.passages, { lessonNumber: 1 });
  assert.equal(supplied[0].materialId, 'm1'); assert(supplied[0].materialHash && supplied[0].sourceMaterialHash && supplied[0].decisionVersion);
  const outside = product.suppliedPassages([material], [{ source: material.fileName, index: 1, text }], { lessonNumber: 2 });
  assert.equal(outside[0].materialId, 'm1', '只匹配对应课次的有效正文');
  const reordered = structuredClone(material); reordered.materialUnderstanding.exclusions[0].draftId = 999;
  assert.equal(projection.decisionVersion(reordered), projection.decisionVersion(material), '保存回执编号不是裁决语义');
  const raw = { ...material, materialUnderstanding: undefined };
  const old = product.suppliedPassages([raw], [{ source: raw.fileName, index: 1, text }]);
  const oldHash = crypto.createHash('sha256').update(JSON.stringify([raw.fileName, text, ['content'], ''])).digest('hex');
  assert.equal(old[0].materialHash, oldHash, '无裁决保持历史hash');
  const design = { id: 4, type: 'design_doc', stage: 'design', metadata: { lessonNumber: 1 }, confirmed: true, status: 'confirmed', content: { keyPoints: ['其它知识'] } };
  const ppt = { id: 5, type: 'ppt_outline', metadata: { lessonNumber: 1 }, confirmed: true, status: 'confirmed', content: { pptPages: [] } };
  const reference = product.artifactRef(design, product.projectedInput(design, { kind: 'design-section', sections: [{ key: 'keyPoints', limit: 2000 }] }), { kind: 'design-section', sections: [{ key: 'keyPoints', limit: 2000 }] });
  const changed = structuredClone(material); changed.materialUnderstanding.exclusions[0].state = 'pending-review';
  for (const stage of ['design', 'ppt', 'quiz', 'homework']) {
    const unit = stage === 'design' ? { keyPoints: ['其它知识'] } : stage === 'ppt' ? { pageNumber: 1, title: '其它知识', keyContent: ['其它知识'] }
      : stage === 'quiz' ? { stem: '其它知识？', type: 'judge', correctAnswer: '对' } : { title: '核对知识', description: '完成记录' };
    unit.generationLineage = product.capture({ db: { kind: 'pg', tenant: 'decision-lineage' }, notebookId: 9, lessonNumber: 1, stage, unit, references: [reference], materials: supplied });
    const artifact = { content: stage === 'design' ? unit : { [stage === 'ppt' ? 'pptPages' : stage === 'quiz' ? 'questions' : 'tasks']: [unit] } };
    const audit = materialValue => product.audit({ tenant: 'decision-lineage', notebook: { id: 9, courseMaterials: [materialValue] }, artifact, artifacts: [design], stage, lessonNumber: 1 });
    assert.equal(audit(material).state, 'unchanged', stage);
    assert.equal(audit(changed).state, 'changed', stage + '须识别纯裁决变化');
  }
  const captureLecture = source => lecture.capture({ notebook: { id: 9 }, ppt, design, materials: [source], outline: [], context: {} });
  assert.equal(lecture.compare(captureLecture(material), captureLecture(changed)).state, 'changed');
  assert.equal(lecture.compare(captureLecture(raw), captureLecture({ ...raw, materialUnderstanding: { exclusions: [] } })).state, 'unchanged');

  const stale = structuredClone(material); stale.text += '版本变化。';
  let calls = 0; const aiClient = { chatJson: async () => { calls++; throw Error('不得调用模型'); } };
  const lessonMeta = { lessonNumber: 1, topic: '其它知识', theoryHours: 1, practiceHours: 1 };
  const pptPages = [{ pageNumber: 1, pageType: '知识讲解', title: '其它知识', keyContent: ['其它知识'] }];
  const common = { aiClient, lessonMeta, courseMaterials: [stale], pptPages, lectureScript: '讲稿正文', options: { taskCount: 1 }, courseName: '合成课程', courseContext: { minutesPerHour: 60 } };
  for (const action of [
    () => require('../src/main/services/design.service').generate(common),
    () => require('../src/main/services/quiz.service').generateQuizFromPpt(common),
    () => require('../src/main/services/homework.service').generateHomeworkFromLecture(common),
    () => require('../src/main/script/ppt-pipeline-v2').generateOutline({ ...common, designContent: { keyPoints: ['其它知识'] }, totalHours: 2 }),
    () => require('../src/main/script/ppt-pipeline-v2').generateOnePageDetail({ ...common, page: pptPages[0], lessonNumber: 1, lessonTopic: '其它知识' }),
    () => require('../src/main/services/source-contract.service').buildDesignEvidencePacks({ materials: [stale], lessonNumber: 1, designContent: { keyPoints: ['其它知识'] } })
  ]) await assert.rejects(action(), { code: 'MATERIAL_DECISION_SOURCE_CHANGED' });
  assert.equal(calls, 0, '裁决失效必须在模型调用前阻断');
  console.log('PASS decision lineage: real masked retrieval resolves original material identity, original/decision hashes, legacy hash compatibility, all four product receipts and lecture lineage detect decision-only changes; six actual generation/retrieval paths fail before AI.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
