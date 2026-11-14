'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const hash = value => createHash('sha256').update(value).digest('hex');

function prepare(bytes) {
  const dataset = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  assert.equal(dataset.split, 'development');
  assert.equal(dataset.anchorStatus, 'authored-pending-independent-review');
  assert(typeof dataset.version === 'string' && dataset.version.length);
  const ids = new Set();
  const families = new Set();
  const version = { dataset: dataset.version, sha256: hash(bytes) };
  const cases = [];
  for (const course of dataset.courses) {
    assert(course.lineage && !families.has(course.lineage));
    assert(course.title?.trim() && Number.isInteger(course.durationMinutes) && course.durationMinutes > 0);
    families.add(course.lineage);
    const sources = course.sources.map(({ id, text }) => {
      assert(id && typeof text === 'string' && text.trim());
      return { id, text };
    });
    assert.equal(new Set(sources.map(source => source.id)).size, sources.length);
    assert.deepEqual(course.tasks.map(task => task.product), ['design', 'ppt', 'lecture']);
    for (const task of course.tasks) {
      assert(task.id && !ids.has(task.id) && task.instruction?.trim() && task.checks.length);
      ids.add(task.id);
      assert(task.checks.every(check => /^J-/.test(check.rule) && check.expected?.trim()
        && sources.some(source => source.id === check.source)));
      const generation = {
        id: task.id, course: course.id, title: course.title, durationMinutes: course.durationMinutes, lineage: course.lineage, product: task.product,
        instruction: task.instruction, sources,
      };
      cases.push({
        generation,
        review: { id: task.id, inputSha256: hash(JSON.stringify(generation)), checks: task.checks, status: 'unmeasured' },
      });
    }
  }
  assert(cases.length);
  return { ...version, cases };
}

function designInputs(prepared) {
  return prepared.cases.filter(item => item.generation.product === 'design').map(({ generation, review }) => {
    const topic = generation.title;
    const hours = generation.durationMinutes / 45;
    return {
      id: generation.id, inputSha256: review.inputSha256,
      notebook: { name: topic, minutesPerHour: 45, totalHours: hours },
      lessonMeta: { lessonNumber: 1, topic, totalHours: hours },
      schedule: [{ session: 1, content: topic, hours, materialDetail: generation.instruction }],
      materials: generation.sources.map(source => ({
        id: source.id, fileName: source.id + '.md', text: source.text, tags: ['content'],
      })),
    };
  });
}

function reviewPacket(prepared, result) {
  const item = prepared.cases.find(candidate => candidate.generation.id === result?.id);
  assert(item && result.inputSha256 === item.review.inputSha256, 'Input fingerprint mismatch');
  assert(typeof result.artifact === 'string' && result.artifact.trim(), 'Complete artifact required');
  assert(typeof result.generationVersion === 'string' && result.generationVersion.trim(), 'Generation version required');
  const evidence = {
    datasetSha256: prepared.sha256, inputSha256: item.review.inputSha256,
    checksSha256: hash(JSON.stringify(item.review.checks)), artifactSha256: hash(result.artifact),
    generationVersion: result.generationVersion,
  };
  return {
    id: item.generation.id, evidence, fingerprint: hash(JSON.stringify(evidence)),
    input: item.generation, artifact: result.artifact, checks: item.review.checks, status: 'unmeasured',
  };
}

function validateReview(prepared, result, decision) {
  const packet = reviewPacket(prepared, result);
  if (decision == null) return { id: packet.id, status: 'unmeasured' };
  assert.equal(decision.fingerprint, packet.fingerprint, 'Review does not match artifact and criteria');
  assert(typeof decision.reviewer === 'string' && decision.reviewer.trim());
  assert(Array.isArray(decision.items) && decision.items.length === packet.checks.length);
  for (const [index, check] of packet.checks.entries()) {
    const item = decision.items[index];
    assert(item?.rule === check.rule && ['pass', 'fail', 'review'].includes(item.verdict));
    assert(typeof item.basis === 'string' && item.basis.trim());
  }
  const verdicts = decision.items.map(item => item.verdict);
  return { id: packet.id, fingerprint: packet.fingerprint, reviewer: decision.reviewer,
    status: verdicts.includes('fail') ? 'failed' : verdicts.includes('review') ? 'review' : 'passed' };
}

function summarizeReviews(prepared, submissions = []) {
  assert(Array.isArray(submissions));
  const known = new Set(prepared.cases.map(item => item.generation.id));
  const byId = new Map();
  for (const submission of submissions) {
    const id = submission?.result?.id;
    assert(known.has(id) && !byId.has(id), 'Unknown or duplicate submission');
    byId.set(id, submission);
  }
  const counts = { passed: 0, failed: 0, review: 0, unmeasured: 0, invalid: 0 };
  const rows = prepared.cases.map(({ generation: { id } }) => {
    const submission = byId.get(id);
    if (!submission) return { id, status: 'unmeasured', reason: 'missing-artifact' };
    try {
      const verdict = validateReview(prepared, submission.result, submission.decision);
      return verdict.status === 'unmeasured' ? { ...verdict, reason: 'missing-review' } : verdict;
    } catch {
      return { id, status: 'invalid', reason: 'unverifiable-evidence' };
    }
  });
  for (const row of rows) counts[row.status]++;
  const resolved = counts.passed + counts.failed;
  return { rows, counts, planned: rows.length,
    resolvedPassRate: { numerator: counts.passed, denominator: resolved, value: resolved ? counts.passed / resolved : null } };
}

if (require.main === module) {
  const view = process.argv[2] || 'summary';
  assert(['summary', 'generation', 'review', 'packet', 'validate', 'report', 'design-inputs'].includes(view));
  const prepared = prepare(fs.readFileSync(path.join(__dirname, 'fixtures', 'workbench-quality-development-v1.json')));
  const { cases, ...version } = prepared;
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (view === 'report') {
    const report = summarizeReviews(prepared, process.argv[3] ? read(process.argv[3]) : []);
    console.log(JSON.stringify({ ...version, view, ...report, paidCalls: 0 }, null, 2));
  } else {
    const rows = view === 'design-inputs' ? designInputs(prepared) : view === 'validate'
      ? [validateReview(prepared, read(process.argv[3]), process.argv[4] ? read(process.argv[4]) : null)]
      : view === 'packet' ? [reviewPacket(prepared, read(process.argv[3]))]
        : view === 'summary' ? cases.map(({ review }) => ({ id: review.id, status: review.status }))
          : cases.map(item => item[view]);
    console.log(JSON.stringify({ ...version, view, rows, paidCalls: 0 }, null, 2));
  }
}

module.exports = { prepare, reviewPacket, validateReview, summarizeReviews, designInputs };
