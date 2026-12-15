// Single-field, version-bound teacher revisions. Candidates never write artifacts.
const crypto = require('crypto');
const TYPES = { schedule: 'schedule_table', design: 'design_doc', ppt: 'ppt_outline', lecture: 'lecture_final', quiz: 'quiz_set', homework: 'homework_set', video: 'video_prompt', report: 'implementation_report' };
const hidden = /^(?:_|id$|.*Ids?$|.*Keys?$|.*Path$|.*Url$|.*Type$|.*Mode$|.*Model$|.*Source$|.*Hash$|.*Format$|.*Base64$|.*Mime$|.*At$|url$|path$|sourceRefs$|dossier$|lessonMeta$|metadata$|confirmed|status$|type$|layout|template|theme$|style$|styles$|fontFamily$|imagePrompt$)/i;
function version(a) { return crypto.createHash('sha256').update(JSON.stringify([a.id, a.content, a.updatedAt, a.confirmed, a.dirty])).digest('hex'); }
function fields(value, path = [], out = [], pageNumber = null, audit = false) {
  if (typeof value === 'string' || (audit && Number.isFinite(value) && /^(minutes|duration|durationMinutes|hours|score|points|seconds|count|answer|totalMinutes)$/i.test(path.at(-1)))) out.push({ path, text: String(value), pageNumber, label: path.map(x => typeof x === 'number' ? `第${x + 1}项` : x).join(' / ') });
  else if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) {
    if (!hidden.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key)) fields(v, [...path, Array.isArray(value) ? Number(key) : key], out, Number(value.pageNumber) || pageNumber, audit);
  }
  return out;
}
function replace(a, path, text) {
  if (!Array.isArray(path) || !fields(a.content).some(f => JSON.stringify(f.path) === JSON.stringify(path))) throw new Error('请选择可编辑的正文位置');
  if (typeof text !== 'string' || text.length > 100000) throw new Error('修订文字无效或过长');
  const content = JSON.parse(JSON.stringify(a.content));
  let target = content;
  for (const key of path.slice(0, -1)) target = target[key];
  target[path[path.length - 1]] = text;
  return content;
}
async function read(db, p) {
  if (!Object.hasOwn(TYPES, p.stage)) throw new Error('不支持的教学环节');
  const notebook = await db.getNotebookById(Number(p.notebookId));
  if (!notebook) throw new Error('课程不存在或无权访问');
  const artifacts = (await db.getArtifactsByNotebook(Number(p.notebookId))).filter(a => a.status !== 'deleted');
  const matches = artifacts.filter(a => a.type === TYPES[p.stage] && (['schedule', 'report'].includes(p.stage) || Number(a.metadata?.lessonNumber || a.content?.lessonMeta?.lessonNumber) === Number(p.lessonNumber)))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  const artifact = matches[0];
  if (!artifact) throw new Error('本环节尚无可审阅的正文');
  if (p.version && (p.version !== version(artifact) || Number(p.artifactId) !== Number(artifact.id))) throw new Error('正文已变化，请刷新审阅内容后重新修改');
  return { notebook, artifacts, artifact };
}
module.exports = { TYPES, version, fields, replace, read };
