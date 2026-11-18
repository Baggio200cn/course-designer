// Synthetic service fixture; the teacher UI and all its child components are real.
import React from 'react';
import { createRoot } from 'react-dom/client';
import MaterialStage from '../../src/renderer/src/v2/MaterialStage';
import '../../src/renderer/src/v2/v2.css';

const originalText = '课堂合成记录用于计算 P/N、C/P、T/P。';
let materials = [
  { id: 1, fileName: '第二节教材.md', kind: '教材原文', tags: ['content'], text: originalText, chars: originalText.length },
  { id: 2, fileName: '样式参考.pptx', kind: '其他', tags: ['style'], text: '参考构图，不作为教材事实。', chars: 14 },
];
let fingerprint = 'materials-baseline';
let scheduleFingerprint = 'schedule-baseline';
const calls = [];
const pending = [];

function notifyMaterialsChanged() {
  window.dispatchEvent(new CustomEvent('yuke:course-materials-changed', { detail: { notebookId: 1 } }));
}

// Controls make races deterministic: no sleeps, network calls, or paid model calls.
window.materialQA = {
  calls,
  deferDraft: false,
  failDraftAt: null,
  differentScheduleAt: null,
  get materials() { return materials; },
  get originalText() { return originalText; },
  get pendingCount() { return pending.length; },
  resolvePending() { pending.shift()?.(); },
  changeMaterials() {
    fingerprint += '-external-change';
    notifyMaterialsChanged();
  },
  addMaterialsTo43() {
    materials.push(...Array.from({ length: 41 }, (_, index) => ({
      id: index + 3, fileName: `练习素材${index + 3}.md`, kind: '其他', tags: [], text: '教学练习内容', chars: 6,
    })));
    notifyMaterialsChanged();
  },
};

const api = {
  async getCourseContextV2(options) {
    return { success: true, data: {
      materials, materialsFingerprint: fingerprint, context: null, confirmed: false,
      materialVersions: options.includeMaterialVersions ? [{
        key: 'id:1', revision: 'historical-source', recordedAt: '2026-11-17T01:00:00Z',
        material: { ...materials[0], text: '旧版原文' },
      }] : [],
    } };
  },
  async saveCourseMaterialsV2(options) {
    calls.push({ kind: 'save', ...options });
    if (options.expectedFingerprint !== fingerprint) return { success: false, error: '资料版本已变化' };
    if (options.expectedScheduleFingerprint && options.expectedScheduleFingerprint !== scheduleFingerprint) {
      return { success: false, error: '课表已变化' };
    }
    materials = options.materials;
    fingerprint += '-saved';
    return { success: true, data: { materialsFingerprint: fingerprint } };
  },
  async draftMaterialClassificationV2(options) {
    calls.push({ kind: 'draft', ...options });
    const draftNumber = calls.filter(call => call.kind === 'draft').length;
    if (window.materialQA.deferDraft) await new Promise(resolve => pending.push(resolve));
    if (window.materialQA.failDraftAt === draftNumber) return { success: false, error: '第二批上游暂不可用' };
    return { success: true, data: {
      expectedFingerprint: options.expectedFingerprint,
      scheduleFingerprint: window.materialQA.differentScheduleAt === draftNumber ? 'different-schedule' : scheduleFingerprint,
      suggestions: materials.filter(material => options.materialIds.includes(material.id)).map(material => ({
        materialId: material.id,
        purposes: material.id === 1 ? ['content', 'example'] : ['style'],
        lessonScope: material.id === 1 ? [2] : [],
        reason: material.id === 1 ? '原文给出课堂合成记录，供解释和练习。' : '只参考版面，不作为事实来源。',
      })),
    } };
  },
  async courseBasisStatusV2() {
    return { success: true, data: {
      fingerprint, revision: 0, current: { materials }, history: [],
      changes: { sources: [], metadataChanged: false, rulesChanged: false },
    } };
  },
  async courseBasisImpactV2() {
    return { success: true, data: { note: '没有自动修改成果。', items: [] } };
  },
  async courseReviewOverviewV2() {
    return { success: true, data: { lessons: [{ lessonNumber: 2, items: [{
      stage: 'ppt', artifactId: 202, lessonNumber: 2, basisState: 'changed',
      sourceUnits: [
        { label: '第 4 页 · 指标计算', state: 'changed', reasons: [{ kind: 'material', name: '第二节教材.md', paragraph: 7 }] },
        { label: '第 2 页 · 学习目标', state: 'unchanged', reasons: [] },
        { label: '第 8 页 · 旧案例', state: 'unknown', reasons: [] },
      ],
    }] }] } };
  },
};

if (new URLSearchParams(window.location.search).has('understanding')) {
  let draft;
  api.draftMaterialUnderstandingV2 = async options => {
    calls.push({ kind: 'understand', ...options });
    if (window.materialQA.deferDraft) await new Promise(resolve => pending.push(resolve));
    const citation = { materialId: 2, locator: 'slide:1', chunkHash: 'internal-not-for-teacher', excerpt: materials[1].text };
    draft = {
      draftId: 100, expectedFingerprint: options.expectedFingerprint, scheduleFingerprint,
      coverage: { totalCharacters: materials.reduce((sum, material) => sum + material.text.length, 0),
        coveredCharacters: materials.reduce((sum, material) => sum + material.text.length, 0),
        totalChunks: materials.length, coveredChunks: materials.length, unrecognizedImageText: 1 },
      summary: '一份教材用于讲清知识，一份课件只参考版式。是否采用样式安排，需要你决定。',
      suggestions: materials.map(material => ({ materialId: material.id,
        purposes: material.id === 1 ? ['content'] : ['style'], lessonScope: material.id === 1 ? [2] : [],
        evidenceRole: material.id === 1 ? 'primary-source' : 'style-reference',
        outputKind: material.id === 1 ? 'source' : 'courseware', reason: '按原文区分教材内容和版面参考。',
        citations: [{ ...citation, materialId: material.id, excerpt: material.text }],
      })),
      pairs: [], conflicts: [{ id: 'style-decision', kind: 'role', materialIds: [2], required: true,
        question: '样式参考是否只用于版式，不作为教材事实？', citations: [citation],
        options: [{ id: 'use_suggestion', label: '是，只参考版式' }, { id: 'keep_current', label: '保留当前用途' }, { id: 'defer', label: '暂时不采用这份资料' }],
      }],
    };
    if (new URLSearchParams(window.location.search).has('partial')) draft.coverage.coveredCharacters -= 1;
    return { success: true, data: draft };
  };
  api.adoptMaterialUnderstandingV2 = async options => {
    calls.push({ kind: 'understanding-adopt', ...options });
    if (options.expectedFingerprint !== fingerprint) return { success: false, error: '资料刚有变化，请重新理解。' };
    if (!options.decisions['style-decision']) return { success: false, error: '请先决定样式参考的用途。' };
    materials = materials.map(material => ({ ...material, understandingReviewed: true }));
    fingerprint += '-understanding-adopted';
    return { success: true, data: { receiptId: 101 } };
  };
}

createRoot(document.getElementById('root')).render(
  <MaterialStage api={api} selectedNotebookId={1} onContextConfirmed={() => {}}
    onOpenAffected={payload => calls.push({ kind: 'open-affected', ...payload })} />,
);
