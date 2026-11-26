'use strict';

const crypto = require('crypto');

function snapshot(material) {
  const { segments, segmentCount, chars, firstStoredAt, ...value } = material;
  return JSON.parse(JSON.stringify(value));
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

const revision = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const materialRevision = material => revision(snapshot(material));

function entries(materials) {
  const occurrences = new Map();
  return materials.filter(material => material && typeof material === 'object' && !Array.isArray(material))
    .map(material => {
      const base = material.id != null && material.id !== ''
        ? `id:${material.id}` : `legacy-name:${material.fileName || material.name || ''}`;
      const occurrence = occurrences.get(base) || 0;
      occurrences.set(base, occurrence + 1);
      // Legacy duplicate names remain readable, but cannot establish unique adoption lineage.
      return { key: occurrence ? `${base}:duplicate:${occurrence}` : base, value: snapshot(material) };
    });
}

function appendVersions(saved, before, after, recordedAt = new Date().toISOString()) {
  const records = Array.isArray(saved) ? JSON.parse(JSON.stringify(saved)) : [];
  const known = new Set(records.map(record => `${record.key}:${record.revision}`));
  const record = entry => {
    const digest = revision(entry.value);
    const identity = `${entry.key}:${digest}`;
    if (known.has(identity)) return;
    records.push({ key: entry.key, revision: digest, recordedAt, material: entry.value });
    known.add(identity);
  };
  // Capture the old pool first, so deleting an unversioned legacy source keeps its original text.
  entries(before).forEach(record);
  entries(after).forEach(record);
  return records;
}

module.exports = { appendVersions, revision, materialRevision };
