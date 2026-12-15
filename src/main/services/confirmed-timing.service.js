'use strict';

const { isArtifactConfirmed } = require('../v2/contracts');
const { latestBlueprint } = require('./teaching-plan-contract.service');

function positive(value) {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Only a signed, current timetable can override the legacy course form.
// durationMinutes belongs to the whole session, not to one academic hour.
function timing(artifacts, lessonNumber, notebook = {}, payload = {}) {
  const latest = latestBlueprint(artifacts);
  const signed = latest && latest.status !== 'review_needed' && !latest.dirty && isArtifactConfirmed(latest) ? latest.content : null;
  const header = signed?.header || {};
  const row = Array.isArray(signed?.schedule) && signed.schedule.find(r => Number(r.session) === Number(lessonNumber));
  const minutes = positive(row?.durationMinutes);
  const hours = positive(row?.hours);
  const ratio = hours && minutes ? minutes / hours : 0;
  const schoolUnit = n => Number.isSafeInteger(n) && n <= 240 && n > 0 ? n : 0;
  const confirmed = schoolUnit(positive(header.minutesPerHour));
  const derived = Math.abs(Math.round(ratio) - ratio) < 1e-7 ? schoolUnit(Math.round(ratio)) : 0;
  const legacy = key => positive(payload[key]) || positive(notebook[key]);
  return {
    minutesPerHour: confirmed || derived || schoolUnit(positive(payload.minutesPerHour)) || schoolUnit(positive(notebook.minutesPerHour)),
    totalHours: positive(header.totalHours) || legacy('totalHours'),
    hoursPerSession: hours || positive(header.hoursPerSession) || legacy('hoursPerSession'),
  };
}
module.exports = { timing };
