'use strict';
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { FIXTURE_DIR, courseFixture, loadApprovedAnchor } = require('./cases');
const { evaluatePptReferenceGate } = require('../../src/main/services/ppt-reference-gate.service');

function referenceEvidenceProblem(snapshot) {
  if (snapshot.pendingEvidence) return `待补来源依据：${snapshot.pendingEvidence}`;
  if (snapshot.course === 'gz') {
    const slide = snapshot.coursewareEvidence;
    if (slide) {
      if (slide.kind !== 'teaching-slides' || !['file', 'casePage', 'methodPage', 'excerpt'].every(field =>
        typeof slide[field] === 'string' && slide[field].trim())) return '广纺织课件参考缺少课件出处、页码或摘录';
      return null;
    }
    const evidence = snapshot.literaryEvidence;
    if (!['edition', 'page', 'excerpt'].every(field => typeof evidence?.[field] === 'string' && evidence[field].trim())) {
      return '广纺织课件参考缺少文学原文的版本、页码或摘录';
    }
  }
  return null;
}

// Only a separately reviewed snapshot can supply references to a positive quality case.
// Old generated/text anchors and the HTTP probe's synthetic course do not prove this approval.
function referenceSnapshot(course, dir = FIXTURE_DIR) {
  const registry = JSON.parse(fs.readFileSync(path.join(dir, 'ppt-reference-approvals.json'), 'utf8'));
  if (registry.version !== 1 || !registry.entries) throw new Error('参考确认清单结构异常');
  const approval = registry.entries[course];
  if (!approval) return null;
  if (!/^[a-z0-9-]+$/.test(course) || !approval.reviewer || !approval.confirmationRecord ||
      !/^\d{4}-\d{2}-\d{2}$/.test(approval.confirmedOn)) throw new Error('缺少独立确认人、日期或裁定出处');
  const file = path.join(dir, 'approved-references', course + '.json');
  const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  if (approval.sha256 !== digest) throw new Error('课件参考快照指纹与确认记录不符');
  if (snapshot.course !== course || !Array.isArray(snapshot.references) ||
      !snapshot.references.every(ref => ref.confirmed === true && ref.sourceEvidence?.locator?.trim() && ref.sourceEvidence?.excerpt?.trim())) {
    throw new Error('课件参考缺少课程归属、确认状态、来源定位或摘录');
  }
  const problem = referenceEvidenceProblem(snapshot);
  if (problem) throw new Error(problem);
  let references = snapshot.references;
  if (course === 'gz' && snapshot.coursewareEvidence) {
    const { file, casePage, methodPage, excerpt } = snapshot.coursewareEvidence;
    references = references.map(ref => ref.purpose === 'content'
      ? { ...ref, text: [ref.text, `教学课件：${file}，案例第 ${casePage} 页，方法第 ${methodPage} 页。\n课件摘录：${excerpt}`].filter(Boolean).join('\n\n') }
      : ref);
  } else if (course === 'gz') {
    const { edition, page, excerpt } = snapshot.literaryEvidence;
    references = references.map(ref => ref.purpose === 'content'
      ? { ...ref, text: [ref.text, `文学来源：${edition}，页码：${page}\n原文摘录：${excerpt}`].filter(Boolean).join('\n\n') }
      : ref);
  }
  return { references, digest, confirmationRecord: approval.confirmationRecord };
}

function inspectCase(c, { fixture = courseFixture, anchor = loadApprovedAnchor, references = referenceSnapshot } = {}) {
  try {
    const fx = fixture(c.course);
    if (!fx.schedule.some(r => Number(r.session) === c.lesson) || !fx.materials?.length) {
      return { status: 'fixture-blocked', reason: '缺对应课次进度表或课程素材' };
    }
    const kinds = c.product === 'design' ? [] : c.product === 'lecture' ? ['design', 'ppt'] : ['design'];
    for (const kind of kinds) {
      if (!anchor(c.course, kind, c.lesson)) return { status: 'fixture-blocked', reason: '缺少独立确认的 ' + kind + ' 上游锚' };
    }
    if (c.product === 'lecture') {
      const { materialsForLesson } = require('../../src/main/services/textbook-retrieval.service');
      const { deriveTags } = require('../../src/main/services/material-library.service');
      const materials = materialsForLesson(fx.materials, c.lesson);
      if (!materials.some(m => String(m.text || '').trim() && deriveTags(m).includes('content'))) {
        return { status: 'fixture-blocked', reason: '本节评测夹具缺少已标记“讲内容”的正文素材' };
      }
    }
    if (c.product === 'ppt') {
      const snapshot = references(c.course);
      // Older text fixtures can explain what is missing, but cannot authorize a pass.
      const verdict = evaluatePptReferenceGate({ refs: snapshot?.references || fx.pptReferences || [] });
      if (!verdict.ok || !snapshot) {
        return { status: 'fixture-blocked', reason: verdict.error || '缺少本课程课件参考的独立确认记录',
          gate: verdict.code || 'PPT_REFERENCE_APPROVAL_MISSING', missing: verdict.missingLabels || [] };
      }
      return { status: 'ready', referenceDigest: snapshot.digest, confirmationRecord: snapshot.confirmationRecord };
    }
    return { status: 'ready' };
  } catch (error) {
    return { status: 'instrument', reason: error.message };
  }
}

function preflight(cases) {
  return cases.map(c => ({ id: c.id, ...inspectCase(c) }));
}

// Separate negative controls: a correct rejection proves the rule ran, not the quality of a PPT.
function negativeControls(evaluate = evaluatePptReferenceGate) {
  const syntheticKinds = ['style', 'content', 'imageStyle'].map(purpose => ({ purpose, confirmed: true }));
  return [
    { id: 'missing-references', refs: [], expected: 'PPT_REFS_MISSING' },
    { id: 'missing-theme', refs: syntheticKinds, expected: 'PPT_THEME_MISSING' },
  ].map(({ id, refs, expected }) => {
    const actual = evaluate({ refs });
    return { id, expected, observed: actual.code || null,
      status: !actual.ok && actual.code === expected ? 'expected-reject' : 'control-failed' };
  });
}

// Historical code set errorKind=product even when the positive fixture stopped at the gate.
// Scope the migration to PPT records with this runner's exact marker, zero calls and no artifact.
function noArtifactKind(r) {
  if (r.errorKind === 'infra') return 'infra';
  if (r.instrument || r.errorKind === 'instrument') return 'instrument';
  if (r.errorKind === 'fixture-blocked' || (r.case?.product === 'ppt' && !r.artifact &&
      Array.isArray(r.calls) && !r.calls.length && /^课件参考闸门未过[：:]/.test(r.error || ''))) return 'fixture-blocked';
  return null;
}
module.exports = { referenceEvidenceProblem, referenceSnapshot, inspectCase, preflight, negativeControls, noArtifactKind };
