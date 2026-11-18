'use strict';
const TEACHER_NOTE_RE = /⟦教师提示：([^⟦⟧\r\n]{1,1000})⟧/g;
/** One strict contract shared by spoken-body audits, preview and Word export. */
function teacherNoteParts(text) {
  const source = String(text || ''), parts = []; let at = 0;
  for (const match of source.matchAll(TEACHER_NOTE_RE)) {
    if (match.index > at) parts.push({ text: source.slice(at, match.index), teacherNote: false });
    parts.push({ text: match[1], teacherNote: true, raw: match[0], at: match.index });
    at = match.index + match[0].length;
  }
  if (at < source.length) parts.push({ text: source.slice(at), teacherNote: false });
  return parts;
}
function stripTeacherNotes(text) {
  const stripped = teacherNoteParts(text).filter(part => !part.teacherNote).map(part => part.text).join('');
  return /[⟦⟧]/.test(stripped) ? String(text || '') : stripped;
}
function preserveTeacherNotes(text, transform) {
  const notes = [], source = String(text || '');
  let prefix = '\uE000YN';
  while (source.includes(prefix)) prefix += 'X';
  const masked = source.replace(TEACHER_NOTE_RE, raw => { notes.push(raw); return `${prefix}${notes.length - 1}\uE001`; });
  return transform(masked).replace(new RegExp(prefix + '(\\d+)\uE001', 'g'), (_, index) => notes[Number(index)]);
}
function auditTeacherNotes(text) {
  const source = String(text || ''), parts = teacherNoteParts(source), notes = parts.filter(part => part.teacherNote);
  const malformed = parts.filter(part => !part.teacherNote).map(part => part.text).join('');
  const issues = [];
  if (/[⟦⟧]/.test(malformed)) issues.push('教师提示标记未闭合、嵌套、跨行或超过1000字，请使用单行短备注');
  if (notes.some(note => /〔来源：|准确率|成功率|市场占有率|实测结果|真实客户|客户已确认|\d+(?:\.\d+)?\s*(?:%|％|元)/.test(note.text))) {
    issues.push('教师提示包含专业事实或来源标注，请移回讲述正文并核对依据，不能用小字隐藏事实');
  }
  return { count: notes.length, issues, reviewRequired: notes.length > 0 };
}

module.exports = { teacherNoteParts, stripTeacherNotes, preserveTeacherNotes, auditTeacherNotes };
