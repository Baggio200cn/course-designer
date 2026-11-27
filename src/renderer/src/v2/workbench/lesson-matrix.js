/**
 * lesson-matrix.js — 按节工作台的数据骨架（批 4 · 2026-09-07）
 *
 * 老师心里的单位是"第 3 节的课件"，不是"课件环节"。这里把进度表行、教学设计节、各类产物、任务台在跑的单
 * 合成一张"节 × 产物"矩阵：每节一行，六样产物各一个状态。纯函数，零 IPC。
 *
 * 状态语义（左栏圆点 / 产物页签的颜色都只认这六个词）：
 *   none    还没有
 *   running 任务台里有这节这样产物的单在跑
 *   draft   有产物但没确认（含 AI 铺路的草稿）
 *   done    已确认
 *   dirty   上游改了，需重看
 */
export const PRODUCTS = [
  ['design', '教学设计'],
  ['ppt', '课件'],
  ['lecture', '讲稿'],
  ['quiz', '在线测验'],
  ['homework', '课后作业'],
  ['video', '教学视频任务包'],
];
export const PRODUCT_NAME = Object.fromEntries(PRODUCTS);

/** 任务通道 → 产物（用于圆点"在跑"态与任务台的中文标签） */
export const CHANNEL_PRODUCT = {
  'v2:generateSlideGif': 'ppt', 'v2:lectureAddSource': 'lecture',
  'v2:microPlannerChat': 'video',
  'v2:microPlannerBatchItem': 'video',
  'v2:generateDesign': 'design', 'v2:importDesign': 'design',
  'v2:generatePptPlan': 'ppt', 'v2:regeneratePptPage': 'ppt', 'v2:generatePptPageCandidates': 'ppt', 'v2:pptCoverageFix': 'ppt', 'v2:regenerateDynamicExercise': 'ppt', 'v2:suggestPptDesignTokens': 'ppt', 'v2:pptStoryboardPrompts': 'ppt', 'v2:importPptOutline': 'ppt',
  'v2:lessonGenerateDraft': 'lecture', 'v2:lessonGenerateFormal': 'lecture', 'v2:lectureAutoFix': 'lecture', 'v2:lessonChatPatch': 'lecture',
  'v2:quizGenerate': 'quiz', 'v2:quizAutoFix': 'quiz',
  'v2:homeworkGenerate': 'homework', 'v2:homeworkAutoFix': 'homework',
  'v2:generateMicroVideo': 'video', 'v2:videoAutoFix': 'video', 'v2:microVideoChatPatch': 'video',
  'v2:generateSchedule': 'schedule', 'v2:generateReport': 'report', 'v2:reportChatPatch': 'report',
  'v2:extractCourseContext': 'material', 'v2:previewCourseInfoFromFiles': 'material', 'v2:courseFactsDraft': 'material',
  'v2:autoPathRun': 'autopath',
  'v2:analyzeReference': 'ppt', 'v2:buildMaterialIndex': 'material',   // 2026-09-08：参考解读 / 素材向量索引也进任务台
  'v2:pptLessonBatchStep': 'ppt', 'v2:lectureLessonBatchStep': 'lecture', 'v2:quizLessonBatchStep': 'quiz', 'v2:homeworkLessonBatchStep': 'homework',
  'v2:buildVisualWorld': 'ppt', 'v2:adoptWebMaterial': 'material', 'v2:extractWebText': 'material', 'v2:readImageOcr': 'material', 'v2:searchGapCandidates': 'material', 'v2:generateFrameworkInfographic': 'design',
};
export const CHANNEL_LABEL = {
  'v2:draftMaterialClassification': '素材用途分类', 'v2:draftMaterialUnderstanding': '素材解读',
  'v2:normalizeWebMaterial': '整理网页正文', 'v2:runMaterialImprovementLesson': '逐课补充资料',
  'v2:runMaterialIntakeAudit': '备课资料审核', 'v2:sendTeacherConversation': '教师与助手对话',
  'v2:generateSlideGif': '课件动图制作', 'v2:lectureAddSource': '讲稿补充资料',
  'v2:microPlannerChat': '微课片头策划',
  'v2:microPlannerBatchItem': '微课片头候选',
  'v2:generateDesign': '教学设计', 'v2:importDesign': '导入教学设计',
  'v2:generatePptPlan': '课件框架', 'v2:regeneratePptPage': '课件单页重生', 'v2:generatePptPageCandidates': '课件配图', 'v2:pptCoverageFix': '课件补漏', 'v2:regenerateDynamicExercise': '课件练习页', 'v2:suggestPptDesignTokens': '课件配色', 'v2:pptStoryboardPrompts': '配图提示词', 'v2:importPptOutline': '导入课件',
  'v2:lessonGenerateDraft': '讲稿草稿', 'v2:lessonGenerateFormal': '讲稿正式稿', 'v2:lectureAutoFix': '讲稿 AI 修复', 'v2:lessonChatPatch': '讲稿 AI 改稿',
  'v2:quizGenerate': '测验', 'v2:quizAutoFix': '测验 AI 修复',
  'v2:homeworkGenerate': '作业', 'v2:homeworkAutoFix': '作业 AI 修复',
  'v2:generateMicroVideo': '微课', 'v2:videoAutoFix': '微课 AI 修复', 'v2:microVideoChatPatch': '微课 AI 改稿',
  'v2:generateSchedule': '进度表', 'v2:generateReport': '实施报告', 'v2:reportChatPatch': '报告 AI 改稿',
  'v2:revisionSuggest': '单项修订候选稿',
  'v2:stageUnitReview': '本节修改复核',
  'v2:extractCourseContext': '课程语境档案', 'v2:previewCourseInfoFromFiles': '课程信息预填', 'v2:courseFactsDraft': '课程事实',
  'v2:autoPathRun': '目标直达（AI 铺路）', 'v2:batchRun': '批量运行单', 'v2:imageBatchRun': '配图运行单', 'v2:imageTextCheckLesson': '配图查字体检', 'v2:generateStageInfographic': '信息图', 'v2:generateDiagram': '示意图',
  'v2:analyzeReference': '参考解读', 'v2:buildMaterialIndex': '素材向量索引',
  'v2:pptLessonBatchStep': '课件（批量·整节）', 'v2:lectureLessonBatchStep': '讲稿（批量·整节）', 'v2:quizLessonBatchStep': '测验（批量·整节）', 'v2:homeworkLessonBatchStep': '作业（批量·整节）',
  // 2026-09-26 台账 B2：以下通道原来没有中文名，任务台显示英文 buildVisualWorld；门禁 verify-visual-world 断言 job-channels.json 里每个通道都在这张表里
  'v2:buildVisualWorld': '本课视觉世界抽取', 'v2:adoptWebMaterial': '网页素材收录', 'v2:extractWebText': '网页正文抽取', 'v2:generateFrameworkInfographic': '框架信息图', 'v2:readImageOcr': '图片文字识别', 'v2:searchGapCandidates': '补漏检索',
  'course:generateOutlines': '微课脚本大纲', 'course:generateScenes': '微课分镜', 'course:rebuildSingleFlow': '微课单镜重建', 'course:runPipeline': '微课管线',
  'images:generateGeneric': '配图生成', 'images:generateStructured': '结构化配图', 'infocard:generate': '信息卡', 'notebook:generateResearch': '课程调研', 'videos:generateT2V': '文生视频',
};
export function jobLabel(job) {
  const sc = (job && job.scope) || {};
  const ln = Number(sc.lessonNumber) > 0 ? `第 ${sc.lessonNumber} 节` : '';
  return ln + (CHANNEL_LABEL[job && job.channel] || String(job && job.channel || '').replace(/^v2:/, ''));
}

function lessonOf(a) {
  const n = Number(a && a.metadata && a.metadata.lessonNumber);
  if (n > 0) return n;
  const m = Number(a && a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber);
  return m > 0 ? m : 0;
}

/** 一节一样产物的状态 */
export function productState(list, isConfirmed, running) {
  if (running) return 'running';
  const live = (list || []).filter((a) => a && a.status !== 'deleted');
  if (!live.length) return 'none';
  if (live.some((a) => a.dirty === true)) return 'dirty';
  if (live.some((a) => isConfirmed(a))) return 'done';
  return 'draft';
}

/**
 * @param {object} p
 * @param {Array} p.scheduleRows   进度表行 [{session, content|topic, hours}]
 * @param {Array} p.designLessons  设计节 [{lessonNumber, topic, totalHours}]
 * @param {object} p.stageArtifacts {design:[...], ppt:[...], ...}
 * @param {object} p.primaryTypes   STAGE_PRIMARY_ARTIFACTS
 * @param {Function} p.isConfirmed  artifactIsConfirmed
 * @param {Array} p.jobs            任务台的单 [{channel, status, scope}]
 */
export function buildLessonMatrix({ scheduleRows = [], designLessons = [], stageArtifacts = {}, primaryTypes = {}, isConfirmed = () => false, jobs = [] } = {}) {
  const map = new Map();
  const touch = (ln, patch) => {
    const n = Number(ln); if (!(n > 0)) return null;
    if (!map.has(n)) map.set(n, { lessonNumber: n, topic: '', hours: 0, products: {}, artifacts: {} });
    const row = map.get(n);
    for (const [k, v] of Object.entries(patch || {})) if (v != null && v !== '' && !row[k]) row[k] = v;
    return row;
  };
  for (const r of scheduleRows || []) touch(r && r.session, { topic: String((r && (r.content || r.topic)) || '').trim(), hours: Number(r && r.hours) || 0, week: r && r.week });
  for (const d of designLessons || []) touch(d && d.lessonNumber, { topic: String((d && d.topic) || '').trim(), hours: Number(d && d.totalHours) || 0 });
  const running = new Set();
  for (const j of jobs || []) {
    if (!j || (j.status !== 'queued' && j.status !== 'running')) continue;
    const p = CHANNEL_PRODUCT[j.channel]; const ln = Number(j.scope && j.scope.lessonNumber);
    if (p && ln > 0) running.add(`${ln}:${p}`);
  }
  for (const [p] of PRODUCTS) {
    const types = primaryTypes[p] || [];
    const byLesson = new Map();
    for (const a of stageArtifacts[p] || []) {
      if (!a || !types.includes(a.type)) continue;
      const ln = lessonOf(a); if (!(ln > 0)) continue;
      touch(ln, { topic: String((a.metadata && (a.metadata.topic || a.metadata.lessonTopic)) || '').trim() });
      if (!byLesson.has(ln)) byLesson.set(ln, []);
      byLesson.get(ln).push(a);
    }
    for (const row of map.values()) {
      const list = byLesson.get(row.lessonNumber) || [];
      row.artifacts[p] = list;
      row.products[p] = productState(list, isConfirmed, running.has(`${row.lessonNumber}:${p}`));
    }
  }
  return [...map.values()].sort((a, b) => a.lessonNumber - b.lessonNumber);
}

export const STATE_LABEL = { none: '还没有', running: '生成中', draft: '待确认', done: '已确认', dirty: '上游改了 · 需重看' };

/** 课程级三件事的状态（进度表 / 报告；备课资料不分状态） */
export function courseItemState(stageArtifacts, key, isConfirmed, jobs, types = null) {
  const running = (jobs || []).some((j) => j && (j.status === 'queued' || j.status === 'running') && CHANNEL_PRODUCT[j.channel] === key);
  let list = stageArtifacts[key] || [];
  // 2026-09-26 台账 B3：重新生成进度表后页头仍「已确认」——列表里混着旧版确认表和 schedule_export_word（status=exported 也算确认），
  //   productState 见到任一确认就报 done。改为：只看指定类型里最新的一份（老师眼前那份）。
  if (Array.isArray(types) && types.length) {
    const live = list.filter((a) => a && a.status !== 'deleted' && types.includes(a.type));
    const latest = live.slice().sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')) || (Number(b.id) - Number(a.id)))[0];
    list = latest ? [latest] : [];
  }
  return productState(list, isConfirmed, running);
}
