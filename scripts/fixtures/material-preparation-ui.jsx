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
};

createRoot(document.getElementById('root')).render(
  <MaterialStage api={api} selectedNotebookId={1} onContextConfirmed={() => {}} />,
);
