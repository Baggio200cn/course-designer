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

/**
 * 课件版式模式（2026-09-29 老师实测「课件参考没确认完，课件就开工了」）：原来十几处 `|| 'gnfz'` 兜底 → 所有学校默认广纺织。
 * 现在只读后端结论：styleMode（老师显式选过的，或按学校判定的）→ styleModeDefault（后端判定）→ 都没拿到时按「需参考」显示
 * （生成与否由服务器闸门按库判定，不以前端这一值为准）。渲染端不 import src/shared（CJS），判定在后端 teaching-mode。
 */
const PPT_MODES = ['gnfz', 'reference'];
export function pptStyleModeOf(st) {
  const s = st || {};
  if (PPT_MODES.includes(s.styleMode)) return s.styleMode;
  if (PPT_MODES.includes(s.styleModeDefault)) return s.styleModeDefault;
  return 'reference';
}

/**
 * 课件批量开跑前校验：参考门槛问服务器（v2:pptReferenceGate，与生成入口 v2:generatePptPlan 同一条规则、按库判定），
 * 前端不再自写一套三类检查；缺设计仍在这里提前说清。
 */
export async function pptBatchPreflight(pptState, lessons, api) {
  const st = pptState || {};
  const nb = Number(st.notebookId);
  if (nb && typeof api?.pptReferenceGateV2 === 'function') {
    try {
      const g = await api.pptReferenceGateV2({ notebookId: nb });
      if (g?.success && g.data && g.data.ok === false) return { ok: false, error: g.data.error };
    } catch (_) { /* 问不到就交给服务器生成入口的同一闸门兜底 */ }
  }
  const designs = new Set((st.confirmedDesigns || []).map((d) => Number(d.lessonNumber)));
  const noDesign = (Array.isArray(lessons) ? lessons : []).map((l) => Number(l.lessonNumber)).filter((n) => n > 0 && !designs.has(n));
  if (noDesign.length) return { ok: false, error: `第 ${noDesign.join('、')} 节还没有已确认的教学设计，先到「教学设计」确认，或只勾选有设计的节。` };
  return { ok: true };
}

/** 课件一节的请求体（一节一张单 与 2026-09-27 批量运行单 共用同一份，不各拼各的） */
export function pptBatchStepPayload({ notebookId, lessonNumber, courseName, pptState }) {
  const st = pptState || {};
  return {
    notebookId, lessonNumber, courseName: courseName || '课程',
    templateKey: st.templateKey || 'magazine_editorial', imageQuality: st.imageQuality || 'medium', mainAccentColor: st.mainAccentColor || '',
    imageStylePreset: st.imageStylePreset || 'flat', styleMode: pptStyleModeOf(st),
    externalReferences: (st.externalReferences || []).map(({ imageBase64, ...x }) => x),   // base64 不上传：服务器端本来就不存
  };
}

/** 课件：规划 + 补图提示 + 确认 + 质检 全在服务器端 */
export async function pptBatchStepWeb(api, { notebookId, lessonNumber, courseName, pptState }) {
  if (!isWebBatchStep(api, 'pptLessonBatchStepV2')) return null;
  const r = await api.pptLessonBatchStepV2(pptBatchStepPayload({ notebookId, lessonNumber, courseName, pptState }));
  return unwrap(r, '生成失败');
}

/**
 * 2026-09-09 老师「zip 里 2–6 节课件没配图」：课件成品在「确认」那一刻归档，批量时确认在配图之前 → 课程库里是无图版。
 * 配图批量跑完调这里，把涉及的节按最新（含图）内容重新归档。返回给状态栏的提示（无事返回 ''）。
 */
export async function archiveTouchedLessons(api, notebookId, pages, succeededCount) {
  const touched = [...new Set((Array.isArray(pages) ? pages : []).map((p) => Number(p && p._lessonNumber)).filter(Boolean))];
  if (!touched.length || !(succeededCount > 0) || !api || typeof api.archivePptLessonsV2 !== 'function' || !notebookId) return '';
  const ar = await api.archivePptLessonsV2({ notebookId, lessons: touched });
  if (ar && ar.success && Array.isArray(ar.data.failed) && ar.data.failed.length) return `配图完成，但第 ${ar.data.failed.map((f) => f.lessonNumber).join('、')} 节课件重新归档失败——可在③批量复核点「全部导出」`;
  if (ar && ar.success === false) return `配图完成，但课件重新归档失败：${ar.error || '未知'}——可在③批量复核点「全部导出」`;
  return '';
}
