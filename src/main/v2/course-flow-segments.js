'use strict';
/**
 * course-flow-segments.js — 课程会话的"段"（2026-09-29 课程会话重构 B1：只有骨架 + 空段；B2 填业务体）
 *
 * 一段 = 一张 v2:courseFlowStep 单（Worker 领走跑），段结束由 course-flow.handlers 在一个事务里推进会话并登记下一段。
 * 段体签名：async (sctx) => { ok, error?, noRetry?, summary? }
 *   sctx = { flow, activity, kind, stage, checkpoint, setCheckpoint(patch), isCancelled(), log(type, payload), setProgress(p) }
 * 断点纪律：段体把"做完的节 / 件"逐个记进 checkpoint（forEachSection 代劳）；Worker 被杀 → 租约过期 → 下一任接手时
 *   checkpoint 原样带回，已完成的节不重做（与 v2:batchRun 的 checkpoint.done 同一机制）。
 * B1 所有段都是空段：立即完成（不调 AI、不碰产物），只为把"段单登记 → 领单 → 段结束推进 → 接续下一段"这条链跑通。
 */
const { SEGMENT_KINDS } = require('./course-flow-machine');

const impls = new Map();

/** 空段：立即完成 */
async function emptySegment() { return { ok: true, empty: true, summary: '空段（B1 骨架）' }; }

/**
 * 按节 / 件推进并记断点：已在 checkpoint.done 里的跳过；每完成一个立刻写断点。
 * @returns {{ stopped:boolean, done:string[], ran:string[] }}
 */
async function forEachSection(ids, fn, sctx) {
  const done = new Set(((sctx && sctx.checkpoint && sctx.checkpoint.done) || []).map(String));
  const ran = [];
  for (const id of (Array.isArray(ids) ? ids : [])) {
    const key = String(id);
    if (done.has(key)) continue;
    if (sctx && typeof sctx.isCancelled === 'function' && sctx.isCancelled()) return { stopped: true, done: [...done], ran };
    await fn(id);
    done.add(key); ran.push(key);
    if (sctx && typeof sctx.setCheckpoint === 'function') await sctx.setCheckpoint({ done: [...done] });
  }
  return { stopped: false, done: [...done], ran };
}

async function runSegment(kind, sctx) {
  if (!SEGMENT_KINDS.includes(kind)) return { ok: false, noRetry: true, error: `未知的段：${kind}` };
  const fn = impls.get(kind) || emptySegment;
  return fn(sctx);
}

/** 注册段体（B2 业务体从这里挂入；门禁用它挂计数桩）。fn=null → 回到空段 */
function setSegmentImpl(kind, fn) {
  if (!SEGMENT_KINDS.includes(kind)) throw new Error(`未知的段：${kind}`);
  if (typeof fn === 'function') impls.set(kind, fn); else impls.delete(kind);
}

module.exports = { SEGMENT_KINDS, runSegment, forEachSection, setSegmentImpl, emptySegment };
