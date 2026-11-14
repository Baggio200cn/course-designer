'use strict';
/**
 * course-flow-outcome.js — 课程会话验收 outcome（纯函数 · 2026-09-29 课程会话重构 B2）
 *
 * 输入全部由调用方读好（零 IO、零 AI，H3 同精神：验收判定不依赖生成模型）：
 *   confirmed[stage] = Map(节 → 该节最新一份已确认产物)（autopath.confirmedByLesson 同一口径）
 *   reviews[stage]   = Map(节 → v2:reviewStageBatch 的逐节结论 {status: ok|warn|bad, artifactId, …})（batch-review.reviewStage 同一把尺子）
 * 红 / 黄 / 绿（逐节逐件，key = `L<节>:<环节>`，与 steer 的 item 同一写法）——B3 拍板①（2026-09-29）口径：
 *   红：复核 block（bad）/ 生成失败（没有产物，或草稿复核不是 warn：讲稿未经审核 / 确认失败）/ 上游受阻（failed 里记的「上游 … 还没确认」）；
 *       另：本节上游在它之后又改过（真脏）仍判红——内容与上游已不一致，「看过了」不能消掉它，必须重做或到高级模式重新确认；
 *   黄：复核只有 warn（提醒）的件——已确认的黄只差老师看过；没确认的黄（草稿，pendingConfirm）经 acceptItems 走现有确认 handler 确认；
 *   绿：复核 ok。
 * 脏标记单列「需重看」（dirty[]）：stage-graph 的 markDownstreamDirty 按环节不按节（方案 §6）——
 *   批量给第 2 节确认课件会把样章第 1 节的讲稿也标脏。这里按节判：同一节的上游产物确认时间晚于本件才算真脏（sameLesson=true → 红），
 *   否则只是别的节触发的环节级噪音（sameLesson=false → 列出、不算红）。
 * finish 守卫（H11）：red 为空 且 unreviewed 为空（每件已确认产物的 metadata.autoPath.reviewed 都为 true，老师亲手确认的无标记件算已复核；
 *   没确认的黄草稿也在 unreviewed 里——必须先经 acceptItems 确认）。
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
      let pendingConfirm = false;
      if (!a) {
        // 没有已确认产物：只有「最新草稿复核只有 warn、且没有记为失败 / 受阻」才是黄（待老师确认），其余一律红
        if (review === 'warn' && !failedBy.has(key) && it && it.artifactId != null) {
          color = 'yellow'; pendingConfirm = true;
          reasons.push('复核有提醒，草稿待你确认');
          unreviewed.push(key);
        } else {
          color = 'red';
          reasons.push(failedBy.get(key) || '没有已确认产物');
          if (review === 'bad' && !failedBy.has(key)) reasons.push('草稿复核不通过');
        }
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
        else if (review === 'warn') {
          color = 'yellow'; reasons.push('复核有提醒');
          // 复核看的是更新的一份草稿（重做出来还没确认）→ 同样待老师确认
          if (it && it.artifactId != null && Number(it.artifactId) !== Number(a.id)) { pendingConfirm = true; reasons.push('新草稿待你确认'); }
        }
        if (!reviewed || pendingConfirm) unreviewed.push(key);
      }
      cells[key] = {
        lessonNumber: ln, stage: st, color, review, reasons,
        artifactId: a ? Number(a.id) : null, reviewArtifactId: it && it.artifactId != null ? Number(it.artifactId) : null,
        confirmed: Boolean(a), reviewed, dirty: Boolean(a && a.dirty), sameLessonDirty, pendingConfirm,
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

/** 验收页「我看过了，全部确认」的对象：全部黄项（B3 拍板①） */
function yellowKeys(outcome) { return outcome && Array.isArray(outcome.yellow) ? outcome.yellow.slice() : []; }

/**
 * 样章改动识别（2026-09-30 D2 · 纯函数、零 IO、零 AI）：进入样章待审时记的快照 before 与现在的快照 after 逐件比对，
 *   列出「老师改过的件」（件 = 节 × 环节，key 与 steer 的 item 同一写法）。一件算改过 ⇔ 满足其一：
 *   ① 现役件（已确认优先，否则最新草稿）换了一份（artifactId 变）或内容哈希变了；
 *   ② 最新一份（不论是否确认）换了一份或哈希变了——老师在高级模式里改完只存草稿、还没确认，也算改过
 *      （快照里没有 latestId 的旧快照只按 ①）；
 *   ③ 快照时这一件还没有、现在有了（老师自己补的）→ kind:'added'。
 *   课程会话自己的重做（steer）会在重做段结束时刷新快照里那几件，所以不会被当成老师改的。
 * @returns {Array<{ item, lessonNumber, stage, kind:'edited'|'added', before, after }>}  按 after.items 的环节顺序
 */
function diffSampleSnapshot(before, after) {
  const out = [];
  if (!before || !after || !before.items || !after.items) return out;
  const ln = Number(before.lessonNumber || after.lessonNumber) || 0;
  if (!(ln > 0) || (Number(after.lessonNumber) > 0 && Number(after.lessonNumber) !== ln)) return out;
  const pick = (x) => (x ? { artifactId: Number(x.artifactId) || 0, hash: String(x.hash || ''), confirmed: Boolean(x.confirmed) } : null);
  for (const st of Object.keys(after.items)) {
    if (!Object.prototype.hasOwnProperty.call(before.items, st)) continue;   // 快照里根本没记这一环节（不知道原来什么样）：不猜
    const a = before.items[st]; const b = after.items[st];
    if (!b) continue;                                            // 现在没有这一件（被删了）：不是「改」，交给验收 / 样章不齐守卫
    if (!a) { out.push({ item: keyOf(ln, st), lessonNumber: ln, stage: st, kind: 'added', before: null, after: pick(b) }); continue; }
    const live = Number(a.artifactId) !== Number(b.artifactId) || String(a.hash) !== String(b.hash);
    const hasLatest = a.latestId != null && b.latestId != null;
    const latest = hasLatest && (Number(a.latestId) !== Number(b.latestId) || String(a.latestHash || '') !== String(b.latestHash || ''));
    if (live || latest) {
      const revisionEvidence = latest ? {
        before: { artifactId: Number(a.latestId), hash: String(a.latestHash || '') },
        after: { artifactId: Number(b.latestId), hash: String(b.latestHash || '') },
      } : { before: pick(a), after: pick(b) };
      out.push({ item: keyOf(ln, st), lessonNumber: ln, stage: st, kind: 'edited', before: pick(a), after: pick(b), revisionEvidence });
    }
  }
  return out;
}

module.exports = { buildOutcome, finishable, selectionHasNoRed, yellowKeys, keyOf, parseKey, diffSampleSnapshot };
