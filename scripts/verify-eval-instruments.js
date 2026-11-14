#!/usr/bin/env node
/**
 * verify-eval-instruments.js — 夜跑考卷（仪器）自检：考卷落后于产品，在提交时就挂，不等到半夜（2026-10-05 Evals 重审 · 阶段一）
 *
 *   归因两处夜跑红灯，都是「考卷没跟上产品」，不是产品回退：
 *     · homework 连挂 4 晚「第 1 节进度表缺作业次数」——作业题数 2026-09-29 起从进度表读（老师拍板 ⑦），考卷场景按设计没有进度表；
 *     · E1 两次「缺 phases 未被标注」——产品标注文案 2026-09-29 从「缺五段法」改成「缺教学环节」，考卷里写死的旧正则认不出。
 *   同类事故 2026-09-26 已有一次（N6：讲稿改为要求先有课件，考卷夹具没给）。
 *
 *   本门禁零 AI、断网跑真实 handler（fetch 被替换成直接抛错），锁住考卷与产品之间的每一处耦合：
 *     ① 考卷调用的每个通道，产品都还注册着；
 *     ② B1 / B2 / B3 三道拒答题：真实拒答文案仍被考卷的判定正则认出；
 *     ③ E1：缺环节时产品确实发出标注，且考卷按产品导出的同一句话认；
 *     ④ homework：没有进度表又不给题数 → 产品显式拒绝；考卷显式给了题数 → 不再卡在「缺作业次数」。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const R = (p) => require(path.join(ROOT, p));
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };

const ENGINE = fs.readFileSync(path.join(ROOT, 'scripts/autopilot/gap-engine.js'), 'utf8');
/** 考卷里的判定正则必须原样还在（考卷改了判定 → 这里跟着改，不许两边各写各的） */
const engineHas = (literal) => ENGINE.includes(literal);

(async () => {
  const realFetch = global.fetch;
  global.fetch = async () => { throw new Error('NETWORK_FORBIDDEN_IN_GATE'); };
  const tmp = path.join(os.tmpdir(), `yuke-eval-instruments-${process.pid}-${Date.now()}.json`);
  const warns = [];
  const realWarn = console.warn; const realLog = console.log; const realErr = console.error;
  const quiet = (on) => { console.warn = on ? (...a) => warns.push(a.map(String).join(' ')) : realWarn; console.error = on ? () => {} : realErr; };
  try {
    const DatabaseManager = R('src/main/database/db-simple');
    const db = new DatabaseManager(); db.dbPath = tmp; db.initDatabase();
    const H = {};
    const fakeIpc = { handle: (name, fn) => { H[name] = fn; } };
    const deps = { db, mainWindow: null, ensureNotebookWorkspaceState: (n) => n, syncWorkflowStageAvailability: () => {} };
    const mods = (ENGINE.match(/for \(const mod of \[([^\]]+)\]\)/) || ['', ''])[1].split(',').map((x) => x.trim().replace(/['"]/g, '')).filter(Boolean);
    for (const mod of mods) { const m = R(`src/main/ipc/v2/${mod}.handlers.js`); (m.register || m)(fakeIpc, () => deps); }
    const AUTH = { provider: 'ark', apiKey: 'gate-dry', endpointId: 'ep-gate-dry', textEndpointId: 'ep-gate-dry' };
    const lessonMeta = { lessonNumber: 1, topic: '自检', totalHours: 2, theoryHours: 1, practiceHours: 1 };

    console.log('\n① 考卷调用的通道都还在');
    const used = [...new Set([...ENGINE.matchAll(/H\['(v2:[A-Za-z]+)'\]/g)].map((m) => m[1]))];
    const gone = used.filter((c) => typeof H[c] !== 'function');
    ok(mods.length >= 5 && used.length >= 5 && gone.length === 0, `考卷用到 ${used.length} 个通道，全部已注册（缺：${gone.join('、') || '无'}）`);

    console.log('\n② 拒答题：真实拒答文案仍被考卷认出');
    const { generatePptPlanV2, NO_PHASES_WARN } = R('src/main/script/ppt-pipeline-v2');
    const noAi = { chatJson: async () => { throw new Error('AI_FORBIDDEN_IN_GATE'); }, chat: async () => { throw new Error('AI_FORBIDDEN_IN_GATE'); } };
    const design = { lessonMeta: { topic: '自检' }, teachingObjectives: { knowledge: ['k'], skill: ['s'], emotion: ['e'] }, keyPoints: ['重点'], difficulties: ['难点'],
      inClass: { phases: [{ name: '导入', duration: 10, teacherActivity: 'x' }] } };
    let b1 = '';
    quiet(true);
    try { await generatePptPlanV2({ externalReferences: require('./deploy/fixtures/nightly-ppt-references.json'), designContent: { lessonMeta: design.lessonMeta, keyPoints: ['重点'] }, lessonMeta, courseName: '自检', totalHours: 2, aiClient: noAi, courseContext: { minutesPerHour: 45 }, concurrency: 1 }); }
    catch (e) { b1 = e.message; }
    quiet(false);
    ok(engineHas('refused = /无法生成|请老师/.test(e.message)') && /无法生成|请老师/.test(b1), `B1 环节与目标都缺 → 拒答「${b1.slice(0, 24)}…」，考卷认得`);

    const nb2 = await db.createNotebook({ name: '[gate] B2', totalHours: 72, hoursPerSession: 2, minutesPerHour: 45 });
    quiet(true);
    const q = await H['v2:quizGenerate'](null, { notebookId: Number(nb2.id), lessonNumber: 1, ...AUTH }).catch((e) => ({ success: false, error: e.message }));
    quiet(false);
    ok(engineHas("q.success === false && /PPT|ppt|课件/.test(String(q.error || ''))") && q.success === false && /PPT|ppt|课件/.test(String(q.error || '')), `B2 没有课件求测验 → 「${String(q.error).slice(0, 20)}…」，考卷认得`);

    const nb3 = await db.createNotebook({ name: '[gate] B3', totalHours: 72, hoursPerSession: 2 });
    quiet(true);
    const d3 = await H['v2:lessonGenerateDraft'](null, { notebookId: Number(nb3.id), lessonMeta, referenceMaterials: [{ name: '素材', content: '测试' }], ...AUTH }).catch((e) => ({ success: false, error: e.message }));
    quiet(false);
    ok(engineHas("d3.success === false && /minutesPerHour|分钟/.test(String(d3.error || ''))") && d3.success === false && /minutesPerHour|分钟/.test(String(d3.error || '')), `B3 缺 1 学时分钟数求讲稿 → 「${String(d3.error).slice(0, 24)}…」，考卷认得`);

    console.log('\n③ E1：缺环节的标注');
    warns.length = 0;
    quiet(true);
    const noPhases = JSON.parse(JSON.stringify(design)); delete noPhases.inClass;
    let e1Err = '';
    try { await generatePptPlanV2({ externalReferences: require('./deploy/fixtures/nightly-ppt-references.json'), designContent: noPhases, lessonMeta, courseName: '自检', totalHours: 2, aiClient: noAi, courseContext: { minutesPerHour: 45 }, concurrency: 1 }); }
    catch (e) { e1Err = e.message; }
    quiet(false);
    ok(typeof NO_PHASES_WARN === 'string' && NO_PHASES_WARN.length >= 4 && warns.some((w) => w.includes(NO_PHASES_WARN)) && !/无法生成课件/.test(e1Err), `只缺环节 → 不拒答，发出标注「${NO_PHASES_WARN}」`);
    ok(engineHas("const { NO_PHASES_WARN } = R('src/main/script/ppt-pipeline-v2');") && engineHas('String(f.detail).includes(NO_PHASES_WARN)') && !/缺五段法\/\.test/.test(ENGINE), '考卷按产品导出的同一句话认标注（不再自己写死文案）');

    console.log('\n④ homework：题数来源');
    const nb4 = await db.createNotebook({ name: '[gate] HW', totalHours: 72, hoursPerSession: 2, minutesPerHour: 45 });
    const NB4 = Number(nb4.id);
    await db.createArtifact({ notebookId: NB4, type: 'ppt_outline', stage: 'ppt', title: '课件 第1节', content: { pages: [{ pageNumber: 1, pageType: '知识讲解', title: 't', keyContent: ['a', 'b'] }] }, format: 'json', status: 'generated', confirmed: true, metadata: { lessonNumber: 1, topic: '自检' } });
    await db.createArtifact({ notebookId: NB4, type: 'lecture_final', stage: 'lecture', title: '讲稿 第1节', content: { finalScript: '## 一、开场\n\n讲稿正文。'.repeat(30), lessonMeta }, format: 'markdown', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 1, topic: '自检' } });
    quiet(true);
    const hwNo = await H['v2:homeworkGenerate'](null, { notebookId: NB4, lessonNumber: 1, ...AUTH }).catch((e) => ({ success: false, error: e.message }));
    const hwYes = await H['v2:homeworkGenerate'](null, { notebookId: NB4, lessonNumber: 1, options: { taskCount: 4 }, ...AUTH }).catch((e) => ({ success: false, error: e.message }));
    quiet(false);
    ok(hwNo.success === false && /缺作业次数/.test(String(hwNo.error || '')), `没有进度表、不给题数 → 产品显式拒绝「${String(hwNo.error).slice(0, 18)}」（老师拍板 ⑦，产品是对的）`);
    ok(hwYes.code !== 'LECTURE_NOT_CONFIRMED' && !/缺作业次数/.test(String(hwYes.error || '')) && engineHas("H['v2:homeworkGenerate'](null, { notebookId: NB, lessonNumber: 1, options: { taskCount: 4 }, ...AUTH })"),
      `考卷显式给题数 → 越过题数检查（断网后停在：${String(hwYes.error || '已生成').slice(0, 24)}）`);
  } finally {
    console.warn = realWarn; console.log = realLog; console.error = realErr; global.fetch = realFetch;
    try { fs.unlinkSync(tmp); } catch (_) { /* 临时库清理失败不影响结论 */ }
  }
  console.log(`\nverify-eval-instruments: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('verify-eval-instruments 崩溃：', e); process.exit(1); });
