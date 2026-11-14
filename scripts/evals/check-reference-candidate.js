'use strict';

// Inspect a proposed snapshot before a teacher confirms it. This command
// never updates the approval registry or changes the proposed references.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { evaluatePptReferenceGate } = require('../../src/main/services/ppt-reference-gate.service');
const { themeErrors } = require('../../src/shared/reference-theme');
const { referenceEvidenceProblem } = require('./fixture-preflight');

function inspect(snapshot, pendingEvidence = snapshot?.pendingEvidence) {
  if (!['fde', 'clean', 'gz'].includes(snapshot?.course) || !Array.isArray(snapshot.references)) {
    throw new Error('请选择 FDE、整洁代码或广纺织的参考快照。');
  }
  const purposes = new Set();
  const problems = [];
  const evidenceProblem = referenceEvidenceProblem({ ...snapshot, pendingEvidence });
  if (evidenceProblem) problems.push(evidenceProblem);
  for (const [index, ref] of snapshot.references.entries()) {
    const label = `参考 ${index + 1}`;
    if (!ref || !['style', 'content', 'imageStyle'].includes(ref.purpose)) {
      problems.push(`${label}缺少有效用途`);
      continue;
    }
    if (purposes.has(ref.purpose)) problems.push(`${label}的用途重复，请明确采用哪一份`);
    purposes.add(ref.purpose);
    const evidence = ref.sourceEvidence;
    if (typeof evidence?.locator !== 'string' || !evidence.locator.trim()
      || typeof evidence.excerpt !== 'string' || !evidence.excerpt.trim()) {
      problems.push(`${label}缺少原文定位或摘录`);
    }
    if (ref.purpose === 'style') problems.push(...themeErrors(ref.courseTheme));
  }
  const gate = evaluatePptReferenceGate({
    refs: snapshot.references.filter(Boolean).map(ref => ({ ...ref, confirmed: true })),
  });
  if (!gate.ok) problems.push(gate.error);
  const reviewSnapshot = {
    course: snapshot.course,
    references: snapshot.references.map(ref => ref && ({ ...ref, confirmed: true })),
    ...(snapshot.course === 'gz' && (snapshot.coursewareEvidence
      ? { coursewareEvidence: snapshot.coursewareEvidence } : { literaryEvidence: snapshot.literaryEvidence })),
  };
  return {
    course: snapshot.course,
    readyForReview: problems.length === 0,
    problems,
    candidateSha256: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    approvedSnapshotSha256: problems.length ? null : createHash('sha256').update(JSON.stringify(reviewSnapshot)).digest('hex'),
  };
}

if (require.main === module) {
  try {
    const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
    const snapshot = input.snapshot ?? input;
    const result = inspect(snapshot, snapshot.pendingEvidence || input.pendingEvidence);
    console.log(JSON.stringify(result, null, 2));
    if (!result.readyForReview) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

module.exports = { inspect };
