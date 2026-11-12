'use strict';
const fs = require('fs');
const path = require('path');
const GiB = 1024 ** 3;
const MAX_AGE_MS = 30 * 60 * 1000;
const STATUSES = new Set(['healthy', 'cleaned', 'insufficient', 'blocked', 'dry-run']);
function readStorageStatus(dataRoot, now = Date.now()) {
  const unknown = { known: false, freshness: 'unknown', level: 'warning', status: 'unknown', at: null, freeBytes: null };
  try {
    const root = fs.realpathSync(dataRoot);
    const file = path.join(root, 'reports', 'storage', 'guard-latest.json');
    const stat = fs.lstatSync(file);
    const real = fs.realpathSync(file);
    const rel = path.relative(root, real);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 128 * 1024 || rel.startsWith('..') || path.isAbsolute(rel)) return unknown;
    const r = JSON.parse(fs.readFileSync(real, 'utf8'));
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    if (!Number.isFinite(at) || at > now + 5 * 60000 || !STATUSES.has(r.status)) return unknown;
    const free = Number.isSafeInteger(r.freeAfterBytes) && r.freeAfterBytes >= 0 ? r.freeAfterBytes : null;
    if (free === null && !['blocked', 'insufficient'].includes(r.status)) return unknown;
    const stale = now - at > MAX_AGE_MS;
    const low = free !== null && free < 10 * GiB;
    const blocked = ['blocked', 'insufficient'].includes(r.status);
    // Deliberately exclude raw reasons, file names, paths and deletion lists.
    return { known: true, freshness: stale ? 'stale' : 'fresh', level: low || blocked ? 'danger' : stale ? 'warning' : 'normal',
      status: r.status, at: new Date(at).toISOString(), freeBytes: free,
      belowReserve: low, reserveBytes: 10 * GiB };
  } catch (_) { return unknown; }
}
module.exports = { readStorageStatus, MAX_AGE_MS };
