/**
 * verify-4bugs.js — 用真实 db + 真实 handler/export 端到端验证老师反馈的 4 个 bug 是否真修好。
 *   无需 API。模拟"时尚传播学"那种场景：第一节 topic 空、进度表有内容、章节含顿号、examHours=0。
 */
'use strict';
const os = require('os');
const path = require('path');
const fs = require('fs');
const TMP = path.join(os.tmpdir(), 'yk-4bug-' + process.pid);
fs.mkdirSync(TMP, { recursive: true });
process.env.ELECTRON_USER_DATA = TMP.replace(/\\/g, '/');

const R = (p) => require(path.resolve(__dirname, '../../', p));
const DBMod = R('src/main/database/db-simple');
const DatabaseManager = DBMod.DatabaseManager || DBMod;
const { exportScheduleWord } = R('src/main/export/schedule-word');
const { _internal: schedInternal } = R('src/main/services/schedule.service');
const mammoth = require('mammoth');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

(async () => {
  const db = new DatabaseManager();
  // 注册真实 handler，捕获处理函数
  const handlers = {};
  const fakeIpc = { handle: (name, fn) => { handlers[name] = fn; } };
  const getDeps = () => ({ db });
  R('src/main/ipc/v2/lesson.handlers').register(fakeIpc, getDeps);
  R('src/main/ipc/v2/design.handlers').register(fakeIpc, getDeps);

  // 建笔记本 + 进度表(第1节有内容) + 教学设计第1节(topic空) + 讲稿第1节(topic空)
  const nb = await db.createNotebook({ name: '时尚传播学', totalHours: 4 });
  const nbId = nb.id;
  await db.createArtifact({
    notebookId: nbId, type: 'schedule_table', stage: 'schedule', confirmed: true,
    content: { header: { totalHours: 4 }, schedule: [
      { week: 1, session: 1, content: '课程定位与5W传播模式入门', hours: 2 },
      { week: 1, session: 2, content: '实训1：单品符号报告撰写', hours: 2 },
    ] },
  });
  await db.createArtifact({
    notebookId: nbId, type: 'design_doc', stage: 'design', confirmed: false,
    content: { lessonMeta: { lessonNumber: 1, topic: '' } },
    metadata: { lessonNumber: 1, topic: '' },
  });
  await db.createArtifact({
    notebookId: nbId, type: 'lecture_final', stage: 'lecture', confirmed: false,
    content: { finalScript: '这是 app 内生成的讲稿正文，没有"第N节·主题·课堂讲稿"标题头。' + 'x'.repeat(200) },
    metadata: { lessonNumber: 1, topic: '' },
  });

  // ── Bug3 验证：讲稿下拉 topic 不再"未命名" ──
  console.log('\n【Bug3】讲稿/测验下拉 第1节 topic（真实 v2:lessonList）');
  const ll = await handlers['v2:lessonList'](null, nbId);
  const l1 = ll?.data?.lessons?.[0];
  ok(l1 && l1.topic === '课程定位与5W传播模式入门', `第1节 topic = "${l1?.topic}"（期望从进度表取"课程定位与5W传播模式入门"，不是空）`);

  // ── Bug4 验证：教学设计第1节 topic 不再"（未命名）" ──
  console.log('\n【Bug4】教学设计 第1节 topic（真实 v2:listDesignLessons）');
  const dl = await handlers['v2:listDesignLessons'](null, nbId);
  const d1 = dl?.data?.lessons?.[0];
  ok(d1 && d1.topic === '课程定位与5W传播模式入门', `设计第1节 topic = "${d1?.topic}"（期望从进度表取，不是"（未命名）"）`);

  // ── Bug1 验证：学时显示 examHours=0 不显示"考核 4" ──
  console.log('\n【Bug1】进度表 Word 学时拆分（examHours=0，真实 exportScheduleWord）');
  const out = path.join(TMP, 'sched.docx');
  await exportScheduleWord({ schedule: { header: { courseName: '时尚传播学', totalHours: 4, theoryHours: 2, practiceHours: 2 }, schedule: [{ week: 1, session: 1, content: '导入', hours: 2, method: '讲授' }, { week: 1, session: 2, content: '实训', hours: 2, method: '实训' }] }, outputPath: out });
  const txt = (await mammoth.extractRawText({ path: out })).value;
  ok(/理论 2/.test(txt) && /实训 2/.test(txt), '学时显示含"理论 2 + 实训 2"');
  ok(!/考核 4/.test(txt), 'examHours=0 不显示"考核 4"（旧 bug：0||4=4）');
  ok(!/理论 32/.test(txt) && !/实训 36/.test(txt), '不出现硬编码兜底 32/36');

  // ── Bug2 验证：章节顿号"五、结业篇"拆分（数据层）──
  console.log('\n【Bug2】章节顿号拆分（真实 normalizeSchedule）');
  const norm = schedInternal.normalizeSchedule({ header: { totalHours: 4, hoursPerSession: 2 }, schedule: [
    { week: 17, session: 33, chapter: '五、结业篇', content: '服装传播职业伦理', hours: 2 },
  ] }, { totalHours: 4, hoursPerSession: 2 });
  const r = norm.schedule[0];
  ok(r.chapter === '五', `主章号 = "${r.chapter}"（期望"五"，不是"五、结业篇"）`);
  ok(r.chapterSub === '结业篇', `子标签 = "${r.chapterSub}"（期望"结业篇"）`);

  // Bug2 CSS 部分（静态核查 JSX 含防溢出样式）
  const jsx = fs.readFileSync(path.resolve(__dirname, '../../src/renderer/src/v2/ScheduleStage.jsx'), 'utf8');
  ok(/wordBreak: 'break-all'/.test(jsx) && /overflow: 'hidden'/.test(jsx), 'ScheduleStage 章节单元格含防溢出样式(wordBreak+overflow:hidden)');

  console.log(`\n═══ 4-bug 真实验证：${pass} 通过 / ${fail} 失败 ═══`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
