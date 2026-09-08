/**
 * batch-step.js — Web 模式下「批量一节一张单」的投单（2026-09-08 老师拍板）
 *
 * 老师问「批量课件还在生成中，刷新会受影响吗」——此前每节分两步：生成是账本里的单，确认落库在浏览器；刷新即丢。
 * 现在生成 + 落库 + 确认（+ 质检）全在服务器端一张单里完成（v2:*LessonBatchStep），浏览器只投单。
 * 桌面 / 无此接口时返回 null，调用方走老路。结果形状对齐 generateOne 的 { ok, error, warn }。
 * 单独成文件的原因：V2App 行数阈值只许降不许升（F101）。
 */
export const isWebBatchStep = (api, key) => typeof window !== 'undefined' && Boolean(window.__YUKE_WEB__) && typeof api?.[key] === 'function';
const unwrap = (r, fallback) => (r?.success ? (r.data || { ok: false, error: '空返回' }) : { ok: false, error: r?.error || fallback });

/** 课件：规划 + 补图提示 + 确认 + 质检 全在服务器端 */
export async function pptBatchStepWeb(api, { notebookId, lessonNumber, courseName, pptState }) {
  if (!isWebBatchStep(api, 'pptLessonBatchStepV2')) return null;
  const st = pptState || {};
  const r = await api.pptLessonBatchStepV2({
    notebookId, lessonNumber, courseName: courseName || '课程',
    templateKey: st.templateKey || 'magazine_editorial', imageQuality: st.imageQuality || 'medium', mainAccentColor: st.mainAccentColor || '',
    imageStylePreset: st.imageStylePreset || 'flat', styleMode: st.styleMode || 'gnfz',
    externalReferences: (st.externalReferences || []).map(({ imageBase64, ...x }) => x),   // base64 不上传：服务器端本来就不存
  });
  return unwrap(r, '生成失败');
}
