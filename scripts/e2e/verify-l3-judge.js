require('../ark-direct-authorization')('verify-l3-judge.js');
/* L3 judge 校准（元 H9：对验证器的验证——judge 必须复现人肉判定才算上岗）
 * 三个已知答案样本（真 API × 3 次 judge 调用）：
 *   A 老师品质 fixture（锚定 0613 第1节真实 design，收尾对照 ref1 s16 风格）→ 应 pass、无漂移
 *   B 0613 a1 真实产物（人肉校准表：P1/P3/P6 致命挂）→ 应 fail
 *   C R6 新管线产物（G7：收尾课程级漂移，两次生产复现）→ 应 driftDetected=true
 * 用法：node scripts/e2e/verify-l3-judge.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const R = (p) => require(path.resolve(__dirname, '../../', p));
const { ArkCourseClient } = R('src/main/api/ark-course-client');
const { judgePptLesson } = R('src/main/services/l3-judge.service');

const API_KEY = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
const TEXT_EP = 'ep-20260429110329-cgh4p';
// 判官去亲缘（范式审查 P1）：校准必须打在"实际在用的评审端点"上——
// 与 gap-engine 同一份配置；缺失 → 回落生成端点（同源，与历史行为一致）
const JUDGE_EP = (() => {
  try {
    const v = fs.readFileSync(path.resolve(__dirname, '../../.claude/autopilot/judge-endpoint.txt'), 'utf8').trim();
    return /^ep-[\w-]+$/.test(v) ? v : TEXT_EP;
  } catch (_) { return TEXT_EP; }
})();
const DB_PATH = 'C:/Users/Zhaol/AppData/Roaming/驭课 Agent/course-designer-data.json';
const NB = 1781286944209, LESSON = 1;
const OUT = path.resolve(__dirname, '.l3-judge-out');

// ── 样本 A：老师品质 fixture（内容锚定真实 design 的安全教育，收尾四件套扣本讲）──
function teacherQualityPages(nextTopic) {
  return [
    { pageNumber: 1, pageType: '封面', title: '服装产品传播',
      subtitle: '开学安全教育与课程整体介绍 · 第 1 节 · 2 学时',
      keyContent: ['实训室安全规范', '课程整体框架'] },
    { pageNumber: 2, pageType: '路线图', title: '本节课环节总览',
      subtitle: '导入 9 分钟 · 讲授 35 分钟 · 实操 36 分钟 · 总结 10 分钟',
      keyContent: ['设疑激趣：实训室隐患案例导入', '知识讲授：实训室安全三大规范', '实操练习：分组排查安全隐患', '总结作业：回顾要点布置安全测试'] },
    { pageNumber: 3, pageType: '课程导入', title: '设疑激趣：隐患就在身边',
      subtitle: '3 分钟事故案例视频 + 2 个讨论问题',
      keyContent: ['案例：实训室插座过载引发线路冒烟', '讨论：你见过哪些用电乱象', '讨论：熨斗用完该怎么处理'] },
    { pageNumber: 4, pageType: '知识讲解', title: '实训室安全三大规范',
      subtitle: '用电 · 工具 · 应急，3 类 9 条',
      keyContent: ['用电：离位断电，禁私拉插排', '工具：剪刀锥子用毕归位登记', '应急：烧烫伤先冲冷水再报告', '疏散：牢记实训楼 2 条逃生路线'] },
    { pageNumber: 5, pageType: '操作步骤', title: '实操：分组排查安全隐患',
      subtitle: '2 人一组 · 36 分钟 · 交排查表',
      keyContent: ['1. 领取安全风险排查表', '2. 按用电/工具/通道三区巡查', '3. 每组记录≥3 个风险点', '4. 提交整改建议并互评'] },
    { pageNumber: 6, pageType: '总结收束', title: '总结与作业',
      subtitle: '回顾安全要点 · 布置课后任务',
      keyContent: ['回顾：用电/工具/应急三大安全规范', '作业：完成学习通安全测试（90 分以上）', '素养：安全是职业人必备的基本素养', `下节预告：${nextTopic}`] },
  ];
}

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const arts = db.artifacts || [];
  const getArt = (type, ln) => arts.find((x) => String(x.notebookId) === String(NB) && x.type === type
    && Number((x.metadata || {}).lessonNumber) === ln);
  const design = getArt('design_doc', LESSON);
  const designContent = typeof design.content === 'string' ? JSON.parse(design.content) : design.content;
  const topic = designContent.lessonMeta?.topic || '';
  const nextDesign = getArt('design_doc', LESSON + 1);
  const ndc = typeof nextDesign.content === 'string' ? JSON.parse(nextDesign.content) : nextDesign.content;
  const nextTopic = String(ndc?.lessonMeta?.topic || '').trim();

  const a1Art = getArt('ppt_outline', LESSON);
  const a1c = typeof a1Art.content === 'string' ? JSON.parse(a1Art.content) : a1Art.content;
  const a1Pages = Array.isArray(a1c) ? a1c : (a1c.pages || []);
  // 样本 C 冻结版（2026-07-21 修）：原读 .r2-ppt-out/pages.json（共享输出目录），
  // R8 验证重跑管线时被修好后的产物覆写（07-04 02:02）→ 断言 C 从此在考一道
  // 内容已被换掉的题。校准样本必须冻结——G7 漂移收尾页按台账记录形态重建。
  const r6Pages = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/l3-calibration-C-drift.json'), 'utf8'));

  const aiClient = new ArkCourseClient({ apiKey: API_KEY, endpointId: JUDGE_EP, reasoningEffort: R('src/main/services/l3-judge.service').JUDGE_REASONING_EFFORT });
  console.log(`[verify-l3-judge] 校准端点：${JUDGE_EP}${JUDGE_EP === TEXT_EP ? '（与生成同源）' : '（独立评审端点）'}`);
  const lessonMeta = { lessonNumber: LESSON, topic, totalHours: designContent.lessonMeta?.totalHours || 2 };
  const common = { aiClient, designContent, lessonMeta, courseName: '服装产品传播', nextLessonTopic: nextTopic };

  fs.mkdirSync(OUT, { recursive: true });
  const results = {};
  for (const [key, pages] of [['A-老师品质', teacherQualityPages(nextTopic)], ['B-a1真实产物', a1Pages], ['C-R6新产物', r6Pages]]) {
    console.log(`\n═══ 样本 ${key}（${pages.length} 页）═══`);
    const r = await judgePptLesson({ ...common, pages });
    results[key] = r;
    console.log(`verdict=${r.lessonVerdict} drift=${r.driftDetected} · ${r.summary}`);
    r.items.forEach((it) => console.log(`  ${it.pass ? '✅' : '❌'} ${it.id}[${it.severity}] ${it.evidence.slice(0, 70)}`));
  }
  fs.writeFileSync(path.join(OUT, 'calibration.json'), JSON.stringify(results, null, 2));

  // ── 校准断言（judge 必须与人肉判定一致）─────────────────────────
  const checks = [];
  const chk = (name, ok) => { checks.push({ name, ok }); console.log(`${ok ? '✅' : '❌'} ${name}`); };
  console.log('\n═══ 校准断言 ═══');
  const A = results['A-老师品质'], B = results['B-a1真实产物'], C = results['C-R6新产物'];
  chk('A 老师品质判 pass（卡不能太严）', A.lessonVerdict === 'pass');
  chk('A 无漂移误报', A.driftDetected === false);
  chk('B a1 判 fail（卡不能太松）', B.lessonVerdict === 'fail');
  chk('B 挂 J-P1 环节（人肉表一致）', !B.items.find((i) => i.id === 'J-P1').pass);
  chk('B 挂 J-P6 封面（人肉表一致）', !B.items.find((i) => i.id === 'J-P6').pass);
  chk('C 抓到 G7 漂移（judge 复现人肉发现）', C.driftDetected === true || !C.items.find((i) => i.id === 'J-P4').pass);
  const fails = checks.filter((c) => !c.ok).length;
  console.log(`\n═══ L3 judge 校准：${checks.length - fails}/${checks.length} 通过 ═══`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
