/**
 * run-events-view.js — 任务台「经过」的人话（2026-09-27 服务端托管化第三块）
 *
 * 运行事件日志（run_events）里存的是机器字段；这里把一条事件翻成老师看得懂的一行。纯函数、零依赖，
 *   门禁 verify-run-events 直接求值断言。
 */
export const RUN_CHANNELS = ['v2:autoPathRun', 'v2:batchRun', 'v2:imageBatchRun'];

const STAGE = { schedule: '教学进度表', design: '教学设计', ppt: '课件', lecture: '讲稿', quiz: '测验', homework: '作业', video: '微课', images: '配图' };
const RUN_STATUS = { done: '全部完成', done_with_notes: '完成（有提醒）', failed: '失败', cancelled: '已取消', running: '进行中' };

export function describeRunEvent(e) {
  const p = (e && e.payload && typeof e.payload === 'object') ? e.payload : {};
  const ln = e && e.lessonNumber ? `第 ${e.lessonNumber} 节 ` : '';
  const st = STAGE[p.stage] || p.stage || '';
  switch (e && e.type) {
    case 'started': return `开始${p.target ? `（目标：${STAGE[p.target] || p.target}）` : ''}${p.total ? `，共 ${p.total} 项` : ''}`;
    case 'step':
      if (p.skipped) return `${ln}${st}：已有，跳过`;
      if (p.ok === false) return `${ln}${st}：没成功——${p.error || '原因未记录'}`;
      return `${ln}${st}：完成`;
    case 'lesson.start': return `${ln}${st}开始${p.attempt > 1 ? `（第 ${p.attempt} 次尝试）` : ''}`;
    case 'lesson.done': return `${ln}${st}完成${p.warn ? `（提醒：${p.warn}）` : ''}`;
    case 'lesson.retry': return `${ln}${st}没成功，${Math.round((Number(p.waitMs) || 0) / 1000)} 秒后重试——${p.error || ''}`;
    case 'lesson.fail': return `${ln}${st}失败——${p.error || '原因未记录'}`;
    case 'lesson.skip': return `${ln}${st}跳过——${p.reason || '已完成'}`;
    case 'fix': return `${ln}AI 先修一轮${p.ok === false ? `没成功：${p.error || ''}` : '完成'}`;
    case 'page.done': return `${ln}第 ${p.pageNumber || '?'} 页配图完成${p.composite === false ? '（合成未完成）' : ''}`;
    case 'page.fail': return `${ln}第 ${p.pageNumber || '?'} 页配图失败——${p.error || ''}`;
    case 'note': return String(p.text || '');
    case 'finished': return `结束：${RUN_STATUS[p.status] || p.status || ''}${p.error ? `——${p.error}` : ''}${Array.isArray(p.notes) && p.notes.length ? `；提醒 ${p.notes.length} 条` : ''}`;
    default: return `${ln}${e && e.type ? e.type : '事件'}`;
  }
}

export function runEventLevel(e) {
  const p = (e && e.payload) || {};
  if ((e && (e.type === 'lesson.fail' || e.type === 'page.fail')) || (e && e.type === 'step' && p.ok === false) || (e && e.type === 'finished' && p.status === 'failed')) return 'bad';
  if (e && (e.type === 'lesson.retry' || (e.type === 'finished' && (p.status === 'done_with_notes' || p.status === 'cancelled')))) return 'warn';
  return 'ok';
}
