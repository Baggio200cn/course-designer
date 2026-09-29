'use strict';
/**
 * course-flow-outcome.js — 课程会话验收 outcome（纯函数 · 2026-09-29 课程会话重构 B2）
 *
 * 输入全部由调用方读好（零 IO、零 AI，H3 同精神：验收判定不依赖生成模型）：
 *   confirmed[stage] = Map(节 → 该节最新一份已确认产物)（autopath.confirmedByLesson 同一口径）
 *   reviews[stage]   = Map(节 → v2:reviewStageBatch 的逐节结论 {status: ok|warn|bad, artifactId, …})（batch-review.reviewStage 同一把尺子）
 * 红 / 黄 / 绿（逐节逐件，key = `L<节>:<环节>`，与 steer 的 item 同一写法）：
 *   红：没有已确认产物（生成失败 / 复核没过留草稿 / 讲稿未经审核留草稿）、复核 bad、本节上游在它之后又改过（真脏）；
 *   黄：复核 warn；绿：复核 ok。
 * 脏标记单列「需重看」（dirty[]）：stage-graph 的 markDownstreamDirty 按环节不按节（方案 §6）——
 *   批量给第 2 节确认课件会把样章第 1 节的讲稿也标脏。这里按节判：同一节的上游产物确认时间晚于本件才算真脏（sameLesson=true → 红），
 *   否则只是别的节触发的环节级噪音（sameLesson=false → 列出、不算红）。
 * finish 守卫（H11）：red 为空 且 unreviewed 为空（每件已确认产物的 metadata.autoPath.reviewed 都为 true，老师亲手确认的无标记件算已复核）。
 */
const { upstreamStages } = require('./stage-graph');

const keyOf = (ln, stage) => `L${Number(ln)}:${stage}`;
function parseKey(k) {
  const m = /^L(\d+):([a-z]+)$/.exec(String(k || ''));
  return m ? { lessonNumber: Number(m[1]), stage: m[2] } : null;
}
const tsOf = (a) => new Date((a && (a.confirmedAt || a.updatedAt || a.createdAt)) || 0).getTime() || 0;
const isReviewed = (a) => !(a && a.metadata && a.metadata.autoPath && a.metadata.autoPath.reviewed !== true);

/**
 * @param {{ lessons:number[], stages:string[], confirmed:object, reviews:object, failed?:Array<{lessonNumber,stage,error}>, at?:string }} o
 */
function buildOutcome({ lessons = [], stages = [], confirmed = {}, reviews = {}, failed = [], at = null } = {}) {
  const cells = {};
  const red = []; const yellow = []; const green = []; const unreviewed = []; const dirty = [];
  const byStage = {};
  const failedBy = new Map((Array.isArray(failed) ? failed : []).map((f) => [keyOf(f.lessonNumber, f.stage), String(f.error || '')]));
  for (const st of stages) byStage[st] = { green: 0, yellow: 0, red: 0 };
  for (const ln of lessons) {
    for (const st of stages) {
      const key = keyOf(ln, st);
      const a = confirmed[st] && confirmed[st].get(ln);
      const it = reviews[st] && reviews[st].get(ln);
      const review = it ? String(it.status || '') : null;
      const reasons = [];
      let color = 'green';
      let sameLessonDirty = false;
      let reviewed = false;
      if (!a) {
        color = 'red';
        reasons.push(failedBy.get(key) || '没有已确认产物');
      } else {
        reviewed = isReviewed(a);
        if (a.dirty) {
          sameLessonDirty = upstreamStages(st).filter((u) => stages.includes(u)).some((u) => {
            const up = confirmed[u] && confirmed[u].get(ln);
            return Boolean(up) && tsOf(up) > tsOf(a);
          });
          dirty.push({ key, lessonNumber: ln, stage: st, sameLesson: sameLessonDirty, reason: String(a.dirtyReason || '') });
        }
        if (review === 'bad') { color = 'red'; reasons.push('复核不通过'); }
        else if (sameLessonDirty) { color = 'red'; reasons.push('本节上游在它之后又改过，需重看'); }
        else if (review === 'warn') { color = 'yellow'; reasons.push('复核有提醒'); }
        if (!reviewed) unreviewed.push(key);
      }
      cells[key] = {
        lessonNumber: ln, stage: st, color, review, reasons,
        artifactId: a ? Number(a.id) : null, reviewArtifactId: it && it.artifactId != null ? Number(it.artifactId) : null,
        confirmed: Boolean(a), reviewed, dirty: Boolean(a && a.dirty), sameLessonDirty,
        blockCount: it ? Number(it.blockCount) || 0 : 0, warnCount: it ? Number(it.warnCount) || 0 : 0,
      };
      (color === 'red' ? red : (color === 'yellow' ? yellow : green)).push(key);
      if (byStage[st]) byStage[st][color] += 1;
    }
  }
  return {
    v: 1, at, lessons: lessons.slice(), stages: stages.slice(), cells, red, yellow, green, unreviewed, dirty,
    failed: Array.isArray(failed) ? failed.slice(0, 200) : [],
    summary: { green: green.length, yellow: yellow.length, red: red.length, total: green.length + yellow.length + red.length, unreviewed: unreviewed.length, dirty: dirty.length, dirtySameLesson: dirty.filter((d) => d.sameLesson).length },
    byStage,
  };
}

/** H11：结束验收的唯一判定——无红、全部已复核（质量看复核 bad，已在红里） */
function finishable(outcome) {
  return Boolean(outcome) && Array.isArray(outcome.red) && outcome.red.length === 0 && Array.isArray(outcome.unreviewed) && outcome.unreviewed.length === 0 && Number(outcome.summary && outcome.summary.total) > 0;
}

/** 所选件里有没有红（acceptItems 守卫）：所选为空 / 不在 outcome 里 / 有红 → false */
function selectionHasNoRed(outcome, keys) {
  const list = Array.isArray(keys) ? keys : [];
  if (!outcome || !list.length) return false;
  return list.every((k) => outcome.cells[k] && outcome.cells[k].color !== 'red');
}

module.exports = { buildOutcome, finishable, selectionHasNoRed, keyOf, parseKey };
