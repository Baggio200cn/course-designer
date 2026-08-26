'use strict';
/*
 * stage-duration.service.js — 环节耗时统计（2026-08-26 B1，老师反馈 F1 + 六项任务②）
 *
 * 老师原话：「教师备课空间环节，需要标注教师每个环节完后花费的时间；
 *           从教师备课空间到最后的教学实施报告，需要标注教师在每个环节完成后花费的总时长」
 *
 * 口径（确定性计算，零 AI，H3 风格）：
 *   - 环节跨度 spanMs = 该环节最早产物 createdAt → 该环节最后一次确认产物 updatedAt
 *     （未全部确认时 = → 该环节最新产物 updatedAt，且标 done:false）
 *   - 总时长 totalSpanMs = 全课程最早产物 → 最晚"确认时点"（诚实口径：这是**日历跨度**，
 *     包含老师中途休息/隔天继续——不是纯操作工时；两个数字都如实标注口径）
 *   - 产物时间戳是唯一真相源：不新增埋点、不猜测，旧课程立即可算
 */

const STAGE_DEF = [
  // F38（2026-08-27）：阶段01实际落库的产物类型是 course_context / course_skeleton
  //   （素材本体存 notebook.courseMaterials 不是 artifact）——原类型表只认 course_material，
  //   导致备课空间耗时永远显示"—"。
  { stage: 'material', types: ['course_material', 'course_context', 'course_skeleton'], title: '教师备课空间' },
  { stage: 'schedule', types: ['schedule_table'], title: '教学进度表' },
  { stage: 'design', types: ['design_doc'], title: '教学设计' },
  { stage: 'ppt', types: ['ppt_outline', 'ppt_page_image'], title: '教学课件' },
  { stage: 'lecture', types: ['lecture_final', 'lecture_draft'], title: '课堂讲稿' },
  { stage: 'quiz', types: ['quiz_set'], title: '在线测验' },
  { stage: 'homework', types: ['homework_set'], title: '课后作业' },
  { stage: 'video', types: ['video_prompt'], title: '微课视频' },
  { stage: 'report', types: ['implementation_report'], title: '教学实施报告' },
];

const ts = (v) => { const t = new Date(v || 0).getTime(); return Number.isFinite(t) && t > 0 ? t : 0; };
const isConfirmed = (a) => a && a.confirmed === true && ['confirmed', 'exported', 'review_needed'].includes(String(a.status || ''));

/** 毫秒 → 人话（3 分钟 / 1.5 小时 / 2 天 3 小时） */
function humanSpan(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const m = Math.floor(ms / 60000);   // floor：没满一分钟就是"不足 1 分钟"（round 会把 30 秒抬成 1 分钟）
  if (m < 1) return '不足 1 分钟';
  if (m < 60) return `${m} 分钟`;
  const h = ms / 3600000;
  if (h < 24) return `${h.toFixed(1)} 小时`;
  const d = Math.floor(h / 24);
  const rh = Math.round(h - d * 24);
  return rh ? `${d} 天 ${rh} 小时` : `${d} 天`;
}

/**
 * 计算各环节耗时
 * @param {Array} artifacts 该课程全部 artifacts（含已删除会被过滤）
 * @returns {{ stages: Array, totalSpanMs: number, totalSpanText: string }}
 */
function computeStageDurations(artifacts = []) {
  const live = (Array.isArray(artifacts) ? artifacts : []).filter((a) => a && a.status !== 'deleted');
  const stages = [];
  let globalStart = Infinity;
  let globalConfirmEnd = 0;
  for (const def of STAGE_DEF) {
    const arts = live.filter((a) => def.types.includes(a.type));
    if (!arts.length) { stages.push({ ...def, spanMs: 0, spanText: '—', done: false, count: 0 }); continue; }
    const start = Math.min(...arts.map((a) => ts(a.createdAt)).filter(Boolean));
    const confirmed = arts.filter(isConfirmed);
    const end = confirmed.length
      ? Math.max(...confirmed.map((a) => ts(a.updatedAt) || ts(a.createdAt)))
      : Math.max(...arts.map((a) => ts(a.updatedAt) || ts(a.createdAt)));
    const spanMs = Math.max(0, end - start);
    if (Number.isFinite(start)) globalStart = Math.min(globalStart, start);
    if (confirmed.length) globalConfirmEnd = Math.max(globalConfirmEnd, end);
    stages.push({
      stage: def.stage, title: def.title, spanMs, spanText: humanSpan(spanMs),
      done: confirmed.length > 0, count: arts.length, confirmedCount: confirmed.length,
      startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString(),
    });
  }
  const totalSpanMs = (Number.isFinite(globalStart) && globalConfirmEnd > globalStart) ? globalConfirmEnd - globalStart : 0;
  return { stages, totalSpanMs, totalSpanText: humanSpan(totalSpanMs) };
}

module.exports = { computeStageDurations, humanSpan, STAGE_DEF };
