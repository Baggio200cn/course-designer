'use strict';
/**
 * design-dedupe.service.js — 同节教学设计"确认即顶旧"（2026-08-22）
 *
 * 老师第二轮测试后课件面板出现两组 10 节：第一轮 10 份已确认设计 + 第二轮 10 份已确认设计同时现役。
 * 规则（INV5 的执法端）：同 (notebook, lessonNumber, design_doc) 只能有一份现役；老师确认新的一份时，
 *   更早的同节设计自动进回收站（status='deleted', deletedReason='superseded'）——与讲稿"删旧建新"同一合法路径，
 *   回收站可恢复，不丢数据。零 AI，纯函数 + 一个执行器。
 */

function lessonOf(a) { return Number(a?.metadata?.lessonNumber) || Number(a?.content?.lessonMeta?.lessonNumber) || 0; }
function ts(a, k) { const v = a && a[k]; const n = v ? new Date(v).getTime() : 0; return Number.isFinite(n) ? n : 0; }

/**
 * 在"现役 design_doc 列表"里，按节挑幸存者，其余为应顶掉的旧版。
 * 幸存者优先级：指定 keepId > confirmedAt 最新 > createdAt 最新。
 * @returns {{ survivors: Map<lessonNumber, artifact>, twins: Array<{artifact, lessonNumber, keepId}> }}
 */
function pickSurvivors(designs, { keepId = null, type = 'design_doc' } = {}) {
  const byLn = new Map();
  for (const a of designs || []) {
    if (!a || a.type !== type || a.status === 'deleted') continue;
    const ln = lessonOf(a); if (!ln) continue;
    (byLn.get(ln) || byLn.set(ln, []).get(ln)).push(a);
  }
  const survivors = new Map(); const twins = [];
  for (const [ln, list] of byLn) {
    let keep = keepId != null ? list.find((a) => Number(a.id) === Number(keepId)) : null;
    if (!keep) {
      keep = list.slice().sort((x, y) => (Number(Boolean(y.confirmed)) - Number(Boolean(x.confirmed))) || (ts(y, 'confirmedAt') - ts(x, 'confirmedAt')) || (ts(y, 'createdAt') - ts(x, 'createdAt')))[0];
    }
    survivors.set(ln, keep);
    for (const a of list) if (a.id !== keep.id) twins.push({ artifact: a, lessonNumber: ln, keepId: keep.id });
  }
  return { survivors, twins };
}

/**
 * 执行顶旧：把 twins 软删进回收站。返回处理记录（供日志/UI）。
 */
async function supersedeTwins(db, twins, { reason = 'superseded' } = {}) {
  const done = [];
  for (const t of twins || []) {
    try {
      await db.updateArtifact(Number(t.artifact.id), { status: 'deleted', confirmed: false, deletedReason: reason, supersededBy: t.keepId, deletedAt: new Date().toISOString() });
      done.push({ id: t.artifact.id, lessonNumber: t.lessonNumber, keepId: t.keepId });
    } catch (e) {
      console.warn(`[design-dedupe] 顶旧失败 #${t.artifact?.id}：${e.message}`);
    }
  }
  if (done.length) console.log(`[design-dedupe] 同节旧版设计已进回收站 ${done.length} 份：${done.map((d) => `第${d.lessonNumber}节#${d.id}→保留#${d.keepId}`).join('、')}`);
  return done;
}

/** 一步到位：给某 notebook 的现役 design_doc 去重（keepId 可指定刚确认的那份） */
async function dedupeNotebookDesigns(db, notebookId, { keepId = null, lessonNumber = null } = {}) {
  const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: Number(notebookId) }) : [];
  const { twins } = pickSurvivors(items.filter((a) => a && a.type === 'design_doc' && a.status !== 'deleted' && (!lessonNumber || lessonOf(a)===lessonNumber)), { keepId });
  return await supersedeTwins(db, twins);
}

/**
 * 2026-08-22 三期：通用版——任何按节类型（quiz_set/homework_set/video_prompt/lecture_final/ppt_outline/design_doc）
 * 确认即顶旧。审计发现第4节 quiz×2 / homework×2 / video×3 同时现役（单节路径 + 批量路径各做一份）。
 */
async function dedupeNotebookArtifacts(db, notebookId, type, { keepId = null, lessonNumber = null } = {}) {
  const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: Number(notebookId) }) : [];
  const { twins } = pickSurvivors(items.filter((a) => a && a.type === type && a.status !== 'deleted' && (!lessonNumber || lessonOf(a)===lessonNumber)), { keepId, type });
  return await supersedeTwins(db, twins);
}

module.exports = { pickSurvivors, supersedeTwins, dedupeNotebookDesigns, dedupeNotebookArtifacts, lessonOf };
