'use strict';
/**
 * confirm-invalidate.js — 确认类 handler 的"确认完成"失效广播：唯一入口（2026-09-30）
 *
 * 病根（桌面版删除第 2 批顺带发现）：确认类 handler 直写 db（不经 artifactTracker），只有
 *   syncWorkflowStageAvailability 在**新解锁**环节时发 stage.unlocked。重新确认进度表 / 教学设计等
 *   （没有新解锁）→ 一条 v2:invalidate 都不发 → 别的标签页 / 课程会话里下游"需重看"要手动刷新才出现。
 *   另：quiz / homework / lessonConfirm 先 sync 后 markDownstreamDirty，即使有 stage.unlocked 也早于脏标落库。
 *
 * 规则：
 *   - 确认类 handler 在**全部写库（确认 + 脏标 + 解锁重算）完成后**、return success 之前调用本函数**恰好一次**；
 *   - 经现有 emitBackendEvent（事件总线 + 广播窗口 → 当前租户 SSE），租户隔离沿用 AsyncLocalStorage 现机制；
 *   - 载荷形状与现有事件一致：{ notebookId, scope, type, stage, artifactId, payload }；type 固定 'stage.confirmed'；
 *   - 广播失败绝不影响确认结果（best-effort）。
 *   - 经 v2Runtime.runStageAction 的确认（v2:confirmPptStage / v2:confirmLectureStage）不调本函数：
 *     task-runtime 在动作体（含脏标）完成后已发 operation.completed，再发就是重复。
 * 门禁：verify-web-server「重新确认进度表（无新解锁）→ 同租户恰好 1 条 stage.confirmed，他租户 0 条」
 *   + 静态「每个确认类 handler 恰好调用一次（或属 runStageAction 白名单）」；verify-ui-seeded 真点「不刷新页面需重看自动出现」。
 */
const CONFIRM_EVENT_TYPE = 'stage.confirmed';

function emitConfirmInvalidate(deps, { notebookId, stage, artifactId = null, channel = '', count } = {}) {
  const emit = deps && deps.emitBackendEvent;
  const nid = Number(notebookId);
  if (typeof emit !== 'function' || !Number.isFinite(nid) || nid <= 0) return false;
  try {
    emit({
      notebookId: nid,
      scope: 'workflow',
      type: CONFIRM_EVENT_TYPE,
      stage: String(stage || ''),
      artifactId: artifactId == null ? null : artifactId,
      payload: { channel: String(channel || ''), ...(Number.isFinite(count) ? { count } : {}) },
    });
    return true;
  } catch (e) {
    console.warn('[confirm-invalidate] 广播失败（不影响确认）：' + (e && e.message));
    return false;
  }
}

module.exports = { emitConfirmInvalidate, CONFIRM_EVENT_TYPE };
