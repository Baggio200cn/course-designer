/**
 * active-lesson.mjs — 课件环节「当前是哪一节」唯一判定入口（2026-10-02 老师拍板「按推荐」）
 *
 * 事故（老师线上实测）：第 1 节确认后被跳到第 4 节；切回第 1 节导出，得到 200 多 KB、一张图都没有的文件。
 *   取证：服务器上第 1 节 13 页、12 张本地图全在。真因是旧判定「选中页所在节最高优先」——
 *   各节页 id 都叫 ppt-page-N，聚合去重只给后出现的重名改名；第 1 节 09:17 重做（15 页 → 13 页）后，
 *   老师停留的 ppt-page-14/15 在聚合里成了第 2 节的页 → 确认落到第 2 节、导出也导第 2 节（15 页无图）。
 *
 * 规则（确认 / 导出 / 导出前保存 / 切节 / 重载 全部只调这里）：
 *   ① 按节视图（viewLessonNumber，老师左栏或「选目标节」选的节）且页面里有这一节 → 就是这一节；选中页不在这一节一律不参考。
 *   ② 没有按节视图（全部节聚合）→ 选中页所在节（只认带节次标签的页）。
 *   ③ 页面只属于一节 → 那一节。
 *   ④ 都没有：导出 = 0（整课合集，聚合多节时）；确认 / 保存 = lessonContext 的节次（无标签旧数据）。
 * 切节 / 重载时把 selectedPageId 收回本节（不在本节 → 本节第 1 页），让高亮页与判定一致。
 */
const num = (v) => Number(v) || 0;
const pagesOf = (state) => (Array.isArray(state && state.pptPages) ? state.pptPages : []);

export function lessonPagesOf(pages, ln) {
  const n = num(ln);
  return (Array.isArray(pages) ? pages : []).filter((p) => p && num(p._lessonNumber) === n);
}

export function resolveActivePptLesson(state, { mode = 'confirm' } = {}) {
  const pages = pagesOf(state);
  const view = num(state && state.viewLessonNumber);
  const tags = [...new Set(pages.map((p) => num(p && p._lessonNumber)).filter(Boolean))];
  // 视图节在页面里确有其页（或页面全无标签的旧数据）才算数——残留的视图值（2026-08-16「导第4节按第10节查门禁」）不骗判定
  if (view && (tags.includes(view) || !tags.length)) return { lessonNumber: view, source: 'view' };
  const sel = pages.find((p) => p && p.id === (state && state.selectedPageId));
  const selLn = num(sel && sel._lessonNumber);
  if (selLn) return { lessonNumber: selLn, source: 'selected' };
  if (tags.length === 1) return { lessonNumber: tags[0], source: 'only' };
  if (tags.length > 1 && mode === 'export') return { lessonNumber: 0, source: 'all' };
  return { lessonNumber: num(state && state.lessonContext && state.lessonContext.lessonNumber), source: 'context' };
}

/** 本节的 lessonContext（确认 / 保存用）：节次以判定为准，主题 / 学时取该节已确认设计 */
export function activeLessonContext(state, ln) {
  const n = num(ln);
  const prev = (state && state.lessonContext) || null;
  if (!n) return prev;
  const d = ((state && state.confirmedDesigns) || []).find((x) => num(x.lessonNumber) === n);
  const same = prev && num(prev.lessonNumber) === n;
  return {
    lessonId: (same && prev.lessonId) || null,
    lessonNumber: n,
    topic: (d && d.topic) || (same && prev.topic) || '',
    totalHours: (d && Number(d.totalHours)) || (same && Number(prev.totalHours)) || 0,
  };
}

/** 选中页收回到第 ln 节：在本节 → 原样；不在 → 本节第 1 页；本节没有带标签的页 → 原样（不乱动） */
export function pageIdForLesson(state, ln) {
  const cur = (state && state.selectedPageId) || '';
  const own = lessonPagesOf(pagesOf(state), ln);
  if (!num(ln) || !own.length) return cur;
  return own.some((p) => p.id === cur) ? cur : own[0].id;
}

/** 切到第 ln 节（PptStage「选目标节」/ 工作台左栏 共用）：视图节 + lessonContext + 选中页一起换 */
export function applyPptViewLesson(prev, ln) {
  const n = num(ln);
  if (!n) return { ...prev, viewLessonNumber: null };
  return { ...prev, viewLessonNumber: n, lessonContext: activeLessonContext({ ...prev, lessonContext: prev.lessonContext }, n), selectedPageId: pageIdForLesson(prev, n) };
}

/** 确认后不再自动跳节（老师拍板 2A）：算出下一个「已生成且未确认」的节，只做提示 */
export function nextUnconfirmedLesson(state, confirmedLn) {
  const designs = (state && state.confirmedDesigns) || [];
  const confirmed = new Set([...((state && state.confirmedPptLessonNumbers) || []).map(num), num(confirmedLn)]);
  const gen = new Set(pagesOf(state).map((p) => num(p && p._lessonNumber)).filter(Boolean));
  const d = designs.find((x) => !confirmed.has(num(x.lessonNumber)) && (gen.size === 0 || gen.has(num(x.lessonNumber))));
  return d ? { lessonNumber: num(d.lessonNumber), topic: d.topic || '' } : null;
}
