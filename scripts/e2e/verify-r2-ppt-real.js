require('../ark-direct-authorization')('verify-r2-ppt-real.js');
/* 第1+2轮修复的真 API 验证（H9：mock 不算数）
 * 数据源：0613 吕老师真测笔记本的真实 design_doc（第 1 节·开学安全教育）
 * 验证：①空心重试生效（门禁 0 block 或显式标记）②封面 subtitle 带本讲主题
 *      ③总结收束页四件套 ④页数落 2 学时区间 12-14
 * 用法：node scripts/e2e/verify-r2-ppt-real.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const R = (p) => require(path.resolve(__dirname, '../../', p));
const { ArkCourseClient } = R('src/main/api/ark-course-client');
const { generatePptPlanV2 } = R('src/main/script/ppt-pipeline-v2');
const gate = R('scripts/verify-delivery-gate');

const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const TEXT_EP = 'ep-20260429110329-cgh4p';
const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const NB = 1781286944209, LESSON = 1;
const OUT = path.resolve(__dirname, '.r2-ppt-out');

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const arts = db.artifacts || [];
  const design = arts.find((x) => String(x.notebookId) === String(NB) && x.type === 'design_doc'
    && Number((x.metadata || {}).lessonNumber) === LESSON);
  if (!design) { console.error('FAIL: 找不到第1节 design_doc'); process.exit(1); }
  const designContent = typeof design.content === 'string' ? JSON.parse(design.content) : design.content;
  const lm = designContent.lessonMeta || {};
  const topic = lm.topic || '';
  console.log(`design_doc 就绪 · 主题「${topic}」 学时 ${lm.totalHours}`);

  // G8：仿 handler 取源——下一节 design_doc 的 lessonMeta.topic（本 notebook 无 schedule_table）
  const nextDesign = arts.find((x) => String(x.notebookId) === String(NB) && x.type === 'design_doc'
    && Number((x.metadata || {}).lessonNumber) === LESSON + 1);
  const ndc = nextDesign ? (typeof nextDesign.content === 'string' ? JSON.parse(nextDesign.content) : nextDesign.content) : null;
  const nextLessonTopic = String(ndc?.lessonMeta?.topic || '').trim();
  console.log(`下节预告素材：${nextLessonTopic || '（无）'}`);

  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: TEXT_EP });
  const t0 = Date.now();
  const r = await generatePptPlanV2({
    designContent,
    lessonMeta: { lessonNumber: LESSON, topic, totalHours: lm.totalHours || 2 },
    courseName: '服装产品传播',
    totalHours: lm.totalHours || 2,
    aiClient,
    courseContext: { minutesPerHour: 45 },
    nextLessonTopic,
    concurrency: 4,
  });
  const pages = r.pages || [];
  console.log(`\n管线完成：${pages.length} 页 · ${((Date.now() - t0) / 1000).toFixed(0)}s · failedCount=${r.failedCount}`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'pages.json'), JSON.stringify(pages, null, 2));

  // ── 断言（对齐 rubric-ppt）────────────────────────────────
  const results = [];
  const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ' · ' + detail : ''}`); };

  // ① 门禁零 block（空心/占位/回声全干净）
  //   G3（2026-07-03）后 diagram-not-rendered 属预期：本 harness 只跑文本管线（配图阶段在后），
  //   内容图此时必然未渲染——该项由导出前门禁（exportCoursePpt 入口）把关，不算文本质量缺陷。
  const blocks = gate.checkPptPagesForExport(pages, 'R2')
    .filter((i) => i.level === 'block' && i.code !== 'diagram-not-rendered');
  check('门禁 0 block（空心/占位/锚点/封面·不含待配图项）', blocks.length === 0,
    blocks.length ? JSON.stringify(blocks.map((b) => `${b.code}@${b.where.split(' ').pop()}`)) : '全净');

  // ② 空心标记不静默（_hollow 页数 = 0 才算过；>0 说明重试后仍空心但已可见）
  const hollowMarked = pages.filter((p) => p._hollow).length;
  check('无 _hollow 残留（重试成功率）', hollowMarked === 0, `${hollowMarked} 页标记`);

  // ③ 封面 subtitle 带本讲主题
  const cover = pages.find((p) => String(p.pageType).includes('封面')) || pages[0];
  const topicCore = topic.replace(/与.*$/, '').slice(0, 6);   // "开学安全教育"
  const coverHasTopic = topicCore && String(cover?.subtitle || '').includes(topicCore);
  check('封面 subtitle 含本讲主题', coverHasTopic, `subtitle="${cover?.subtitle || ''}"`);

  // ④ 总结收束页四件套（≥3 条实质 keyContent，且含作业/素养语素）
  const closing = pages.find((p) => String(p.pageType).includes('总结收束'));
  const ck = (closing?.keyContent || []).join('｜');
  const hasHomework = /作业|任务|完成|提交|测试/.test(ck);
  const hasIdeology = /素养|精神|价值观|职业|安全意识|规范/.test(ck);
  check('总结收束页存在且 keyContent≥3', !!closing && (closing.keyContent || []).length >= 3,
    closing ? `${(closing.keyContent || []).length} 条：${ck.slice(0, 60)}` : '缺页');
  check('收尾含课后作业要素', hasHomework, '');
  check('收尾含素养/思政要素', hasIdeology, '');

  // ⑤ 页数落 2 学时区间 12-14
  check('页数落 12-14（2学时）', pages.length >= 12 && pages.length <= 14, `${pages.length} 页`);

  // ⑥ G8：下节预告写入总结页（喂了真素材"个人学习档案建立与能力图谱1.0绘制"，应出现主题词）
  if (nextLessonTopic) {
    const closingAll = [closing?.subtitle, ...(closing?.keyContent || []), closing?.speakerNotes].join('｜');
    check('总结页含下节预告（真实下一讲标题）', /学习档案|能力图谱/.test(closingAll),
      `收尾全文：${closingAll.slice(0, 80)}`);
  }

  const fails = results.filter((x) => !x.ok).length;
  console.log(`\n═══ R2 真 API 验证：${results.length - fails}/${results.length} 通过 ═══`);
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ results, failedCount: r.failedCount, pageCount: pages.length }, null, 2));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
