'use strict';

const { catalogEntries } = require('./preparation-source-reading.service');
const levels = ['小学', '初中', '高中'];
const numbers = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const n = value => numbers[value] || Number(value) || null;
const clean = (text, max) => typeof text === 'string' ? text.trim().slice(0, max) : '';

function applyTeacherRequest(work, message, catalog) {
  const next = { ...work };
  const code = message.match(/(?:选择|选定|选用|我选|改用|^用)\s*[「“《]?\s*([A-Z]\d{2})\b/i)?.[1]?.toUpperCase();
  if (code) {
    const matches = catalog.filter(item => item.code === code);
    const row = matches.length === 1 ? matches[0] : matches.find(item => message.includes(item.name));
    if (row && (row.code !== next.course?.code || row.materialId !== next.course?.materialId)) {
      next.course = row;
      next.goals = [];
      next.supplements = [];
      next.search = null;
      next.searchTopics = [];
      next.searchSeen = [];
      next.searchNote = '';
      next.directoryUse = false;
    }
  }
  if (!next.course) return next;
  const audiences = message.includes('小初高') && !/\.docx\b/i.test(message) ? levels
    : levels.filter(level => new RegExp(level + '(?!高?优化版)').test(message));
  if (audiences.length && /授课对象|面向|学段|^只做/.test(message)) {
    next.levels = audiences.filter(level => next.course.levels.includes(level));
  }
  const hours = n(message.match(/(?:单节课|每节课?|每次课)\s*(?:为|是|留|[：:])?\s*([0-9一二两三四五六七八九十]+)\s*学时/)?.[1]);
  const minutes = n(message.match(/(?:学时长度|每学时|每课时)\s*(?:为|是|[：:])?\s*(\d{1,3})\s*分钟/)?.[1]);
  if (hours && hours <= 12) next.hoursPerSession = hours;
  if (minutes && minutes <= 240) next.minutesPerHour = minutes;
  const wishes = { ...next.deliverables };
  for (const [key, label] of [['schedule', '(?:教学)?进度表'], ['design', '教学设计'], ['ppt', '(?:教学)?课件']]) {
    const count = n(message.match(new RegExp('([0-9一二两三四五六七八九十]+)\\s*(?:份|套|节|个|篇)?\\s*' + label))?.[1]);
    if (count && count <= 100) wishes[key] = count;
  }
  next.deliverables = wishes;
  const named = message.match(/确认将\s*《([^》]+)》\s*用于(?:课程内容|教学依据)/)?.[1];
  if ((named && named === next.course.name) || (!named && /(?:采用|确认使用).{0,100}目录/.test(message))) next.directoryUse = true;
  if (/提供.{0,18}链接|搜索.{0,25}(?:素材|链接|资料)|查.{0,14}(?:素材链接|相关资料)|找.{0,14}(?:素材链接|相关资料)/.test(message)) next.needsSearch = true;
  return next;
}

function collect(c, teacher, previous) {
  const entries = catalogEntries(c.artifacts);
  const saved = previous?.work || c.turns.findLast(turn => turn.content.status === 'ready' && turn.content.result?.work)?.content.result.work;
  let work = saved ? { ...saved } : {};
  if (!saved) for (const turn of c.turns.slice(-30)) work = applyTeacherRequest(work, turn.content.message, entries);
  work = applyTeacherRequest(work, teacher, entries);
  if (!work.course) return null;
  const source = entries.find(row => row.materialId === work.course.materialId && row.code === work.course.code && row.locator === work.course.locator && row.excerpt === work.course.excerpt);
  if (!source || !(c.notebook.courseMaterials || []).some(item => item.id === source.materialId && !item.materialIntakeReview?.excluded)) return null;
  if (!work.levels?.length) work.levels = source.levels;
  work.goals = (work.goals || []).filter(item => work.levels.includes(item.level));
  return work;
}

function retainedCandidates(context, work) {
  const { evidenceKind } = require('../../shared/blueprint-evidence');
  const allowed = new Map(), adoptedIds = new Set(), denied = new Set();
  const materials = context.notebook.courseMaterials || [];
  const referenceId = source => source?.materialId || 'prep_reference_' + source?.id;
  const materialById = new Map(materials.map(m => [String(m.id), m]));
  for (const item of context.artifacts) {
    const plan = item.content?.preparationHandoff?.plan;
    if (plan?.selectionId === 'prep_scope_' + work.course.materialId + '_' + work.course.code)
      for (const source of plan.supplements || []) adoptedIds.add(referenceId(source));
  }
  for (const material of materials) if (material.materialIntakeReview?.excluded) {
    denied.add(material.sourceUrl || material.webProvenance?.sourceUrl);
  }
  for (const turn of context.turns) {
    const prior = turn.content?.result?.work, course = prior?.course;
    if (turn.content?.status !== 'ready' || !course || course.code !== work.course.code ||
        course.materialId !== work.course.materialId || course.locator !== work.course.locator ||
        course.excerpt !== work.course.excerpt) continue;
    for (const source of prior.supplements || []) allowed.set(source.id,source);
  }
  for (const source of work.supplements || []) allowed.set(source.id,source);
  return [...allowed.values()].filter(source => {
    if (!source.id || !source.url || denied.has(source.url) || evidenceKind(source) !== 'excerpt') return false;
    const id = referenceId(source), current = materialById.get(id);
    return !current?.materialIntakeReview?.excluded && (!adoptedIds.has(id) || !!current);
  });
}

function sessionCount(work) {
  const { schedule, design, ppt } = work.deliverables || {};
  if (design && ppt && design !== ppt) return null;
  return design || ppt || (schedule ? work.levels.length : null);
}

function goalRows(work, values) {
  if (!Array.isArray(values)) return [];
  const rows = work.levels.map(level => {
    const options = values.filter(item => item?.level === level).map(item => clean(item.goal, 280)).filter(Boolean);
    return { level, goal: options[0] || '' };
  });
  return rows.every(row => row.goal) ? rows : [];
}

module.exports = { collect, retainedCandidates, sessionCount, goalRows };
