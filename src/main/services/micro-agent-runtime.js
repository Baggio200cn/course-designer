'use strict';
// Job operations remain tenant-bound through __yukeJobs; no process-wide cancellation.
function runtime(event) {
  return { progress: p => event?.__job?.setProgress?.(p), cancelled: async () => {
    if (await event?.__job?.isCancelled?.()) return true;
    if (!event?.__job?.id || !global.__yukeJobs?.get) return false;
    const job = await global.__yukeJobs.get(event.__job.id);
    return !job || job.cancelRequested || job.status === 'cancelled';
  } };
}
async function status(db, p) {
  if (!Number.isSafeInteger(Number(p.lessonNumber)) || Number(p.lessonNumber) < 1 || !await db.getNotebookById(Number(p.notebookId))) throw Error('课程不存在或无权访问');
  const api = global.__yukeJobs;
  if (!api?.enabled) return null;
  const job = p.runId ? await api.get(Number(p.runId)) : await api.latest({ notebookId: Number(p.notebookId), lessonNumber: Number(p.lessonNumber), channel: 'v2:microPlannerChat' });
  if (!job || job.channel !== 'v2:microPlannerChat' || Number(job.payload?.notebookId) !== Number(p.notebookId) || Number(job.payload?.lessonNumber) !== Number(p.lessonNumber)) return null;
  return { id: job.id, status: job.status, createdAt: job.createdAt, cancelRequested: job.cancelRequested, progress: job.progress,
    message: job.payload.message, requestId: job.payload.requestId || null, error: job.error || (job.result?.success === false ? job.result.error : null) };
}
async function cancel(db, p) {
  const job = await status(db, p);
  if (!job || job.id !== Number(p.runId)) throw Error('当前课次没有这张对话任务');
  if (['queued', 'running'].includes(job.status)) await global.__yukeJobs.cancel(job.id);
  return { requested: true };
}
module.exports = { runtime, status, cancel };
