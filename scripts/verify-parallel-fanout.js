#!/usr/bin/env node
'use strict';
/**
 * verify-parallel-fanout.js — 「拆开 → 并行 → 合并」A+B 类门禁（2026-09-08 老师拍板）
 *
 *   A · 批量按节投单：batch-runner K 路并行（在飞 ≤ K、结果按节次顺序、重试/跳过/中止语义与顺序版一致）；
 *       面板 Web 模式取并发数、停止按单号取消；目标直达三个按节阶段走 runLessons；分镜与旧版场景并行；
 *       领单按租户在跑数排序（公平）。
 *   B · 语境档案分文件并行抽取 + 确定性合并：多文件 = 每文件一调用；合并按权威度（标量取高权威并记冲突、
 *       列表并集去重、章节取高权威结构并补学时、unresolved 只留合并后仍空的）；单文件走原路。
 *
 * 零外部依赖、不调 AI（假 aiClient）。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ESM 的 batch-runner 在 node 里装载：把 export 改成 module.exports
function loadRunner() {
  const src = read('src/renderer/src/v2/batch-runner.js').replace(/export \{[^}]*\};?/, 'module.exports = { runBatch, runBatchSequential, defaultIsRateLimit };');
  const m = { exports: {} };
  new Function('module', 'exports', src)(m, m.exports);
  return m.exports;
}

(async () => {
  console.log('\n═══ verify-parallel-fanout · A+B ═══\n');

  // ── A1 · batch-runner ──
  const { runBatch, runBatchSequential } = loadRunner();
  const lessons = [1, 2, 3, 4, 5, 6].map((n) => ({ lessonNumber: n }));
  {
    let inflight = 0; let maxInflight = 0; const order = []; const evs = [];
    const gen = async (l) => { inflight++; maxInflight = Math.max(maxInflight, inflight); await sleep(20 + (7 - l.lessonNumber) * 5); inflight--; order.push(l.lessonNumber); return { ok: true }; };
    const r = await runBatch(lessons, gen, { concurrency: 3, onProgress: (e) => evs.push(e) });
    ok(maxInflight === 3 && r.done.join(',') === '1,2,3,4,5,6' && r.failed.length === 0 && !r.aborted, `A1 K=3：在飞峰值 ${maxInflight}，完成顺序 ${order.join(',')}，done 按节次顺序回报`);
    ok(evs.some((e) => e.phase === 'start' && Array.isArray(e.active) && e.active.length === 3) && evs.every((e) => !e.active || e.active.length <= 3), 'A1 进度事件带 active（在飞节次），长度 ≤ K');
  }
  {
    let inflight = 0; let maxInflight = 0; const seq = [];
    const gen = async (l) => { inflight++; maxInflight = Math.max(maxInflight, inflight); seq.push(l.lessonNumber); await sleep(5); inflight--; return { ok: true }; };
    const r = await runBatchSequential(lessons, gen, {});
    ok(maxInflight === 1 && seq.join(',') === '1,2,3,4,5,6' && r.done.length === 6, 'A1 runBatchSequential 仍是严格顺序（K=1，桌面版不变）');
  }
  {
    let n2 = 0; const evs = [];
    const gen = async (l) => { if (l.lessonNumber === 2 && n2++ === 0) return { ok: false, error: 'request burst' }; if (l.lessonNumber === 5) throw new Error('boom'); return { ok: true }; };
    const r = await runBatch(lessons, gen, { concurrency: 4, baseBackoffMs: 5, normalBackoffMs: 5, maxRetries: 2, isDone: (l) => l.lessonNumber === 6, onProgress: (e) => evs.push(e) });
    ok(r.done.join(',') === '1,2,3,4' && r.failed.length === 1 && r.failed[0].lessonNumber === 5 && /boom/.test(r.failed[0].error) && r.skipped.join(',') === '6', `A1 并行下重试成功（第 2 节限流后重试）、失败清单（第 5 节）、跳过（第 6 节）语义不变：done=${r.done} failed=${r.failed.map((f) => f.lessonNumber)} skipped=${r.skipped}`);
    ok(evs.some((e) => e.phase === 'retry' && e.lessonNumber === 2 && e.waitMs === 5), 'A1 限流退避事件仍按节发出');
  }
  {
    const ac = new AbortController(); let started = 0;
    const gen = async (l) => { started++; if (l.lessonNumber === 1) { ac.abort(); } await sleep(10); return { ok: true }; };
    const r = await runBatch(lessons, gen, { concurrency: 2, signal: ac.signal });
    ok(r.aborted && started <= 2 && r.failed.length === 0 && r.done.length === 0, `A1 中止：不再开新节（开跑 ${started} 节），在飞的立刻放手（2026-09-08 起不再等它回来），中止的节不记成功 / 失败`);
  }
  {
    // 2026-09-08 老师「按停止不能马上停」：在飞的下单请求永远不回来（卡在网络 / 服务端），停止也必须立刻收尾
    const ac = new AbortController(); let hung = 0;
    const gen = () => new Promise(() => { hung++; });   // 永不 resolve
    const t0 = Date.now(); setTimeout(() => ac.abort(), 30);
    const r = await runBatch(lessons, gen, { concurrency: 2, signal: ac.signal });
    ok(r.aborted && Date.now() - t0 < 1000 && hung === 2 && r.done.length === 0 && r.failed.length === 0, `A1 中止与在飞请求赛跑：请求永不返回也在 ${Date.now() - t0}ms 内停下，在飞的节不记成功 / 失败`);
  }

  {
    let tries = 0;
    const gen = async (l) => { tries++; return l.lessonNumber === 1 ? { ok: false, noRetry: true, error: '缺设计' } : { ok: true }; };
    const r = await runBatch([{ lessonNumber: 1 }, { lessonNumber: 2 }], gen, { concurrency: 1, normalBackoffMs: 5, maxRetries: 3 });
    ok(tries === 2 && r.failed.length === 1 && r.failed[0].error === '缺设计', 'A1 noRetry 的确定性失败只试一次（不进退避重试）');
  }
  // ── A2 · 面板 / 桥 / 目标直达 / 分镜 / 旧版场景 / 领单公平（源结构）──
  const panel = read('src/renderer/src/v2/BatchLessonPanel.jsx');
  ok(/import \{ runBatch as runBatchLessons \} from '\.\/batch-runner'/.test(panel) && /await runBatchLessons\(/.test(panel) && !/await runBatch\(/.test(panel) && /concurrency: concurrency \? Math\.min\(Number\(concurrency\) \|\| 1, lessonConcurrency\(\)\) : lessonConcurrency\(\)/.test(panel) && /window\.__YUKE_WEB__\.lessonConcurrency\) \|\| 4/.test(panel), 'A2 面板：Web 模式按 __YUKE_WEB__.lessonConcurrency（默认 4）并行，桌面 1；导入名不与组件内 runBatch 同名（2026-09-08 遮蔽→无限递归事故）');
  ok(/window\.__yukeCancelLiveJobs\(\)/.test(panel) && /activeList/.test(panel) && /并行生成第/.test(panel), 'A2 面板：停止按单号取消在飞任务；进度文案显示并行的节次');
  const srv = read('src/server/server.js');
  ok(/lessonConcurrency:\$\{Number\(process\.env\.YUKE_LESSON_CONCURRENCY\) \|\| 4\}/.test(srv) && /window\.__yukeCancelLiveJobs=function\(\)/.test(srv) && /\/api\/jobs\/'\+id\+'\/cancel'/.test(srv), 'A2 桥：并发数下发 + __yukeCancelLiveJobs 按单号 POST cancel');
  const ap = read('src/main/ipc/v2/autopath.handlers.js');
  ok((ap.match(/await runLessons\(/g) || []).length === 3 && /shouldStop: cancelled/.test(ap) && /LESSON_CONCURRENCY = Math\.max\(1, Number\(process\.env\.YUKE_LESSON_CONCURRENCY\) \|\| 4\)/.test(ap), 'A2 目标直达：设计 / 课件 / 讲稿三个按节阶段走 runLessons（K 路并行，每开一节前看取消）');
  ok(!/for \(const row of rows\) \{\s*if \(cancelled\(\)\) return;/.test(ap) && !/for \(const ln of Array\.from\(ppts\.keys\(\)\)/.test(ap), 'A2 目标直达：旧的逐节 for-await 循环已不在');
  {
    const { runLessons } = require(path.join(ROOT, 'src/main/ipc/v2/autopath.handlers.js'));
    let inflight = 0; let mx = 0; const seen = [];
    const { stopped } = await runLessons([1, 2, 3, 4, 5], async (x) => { inflight++; mx = Math.max(mx, inflight); await sleep(10); inflight--; seen.push(x); }, { concurrency: 2 });
    ok(mx === 2 && seen.length === 5 && !stopped, `A2 runLessons 行为：K=2 在飞峰值 ${mx}，5 节全做`);
    let calls = 0; let stopAt = false;
    const r2 = await runLessons([1, 2, 3, 4], async () => { calls++; stopAt = true; await sleep(5); }, { concurrency: 1, shouldStop: () => stopAt });
    ok(r2.stopped && calls === 1, 'A2 runLessons 取消：开下一节前看到取消就停');
  }
  const pptH = read('src/main/ipc/v2/ppt.handlers.js');
  ok(/await withConcurrency\(lessons, 1, async \(ln\) => \{/.test(pptH) && /generateStoryboardAudited, withConcurrency \}/.test(pptH) && typeof require(path.join(ROOT, 'src/main/script/ppt-pipeline-v2.js')).withConcurrency === 'function' && /pausedReason = receipt.failure.message/.test(pptH), 'A2 分镜提示：各节串行、失败暂停后续节；withConcurrency 顶层导出可用');
  const sc = read('src/main/course/scene-generator.js');
  ok(/const scenes = new Array\(list\.length\)/.test(sc) && /Math\.min\(4, list\.length\)/.test(sc) && /scenes\[i\] = scene/.test(sc), 'A2 旧版场景生成：4 路并行，结果按原顺序回填');
  const js = read('src/main/jobs/job-store.js');
  ok(/ORDER BY \(SELECT count\(\*\) FROM jobs r WHERE r\.tenant = jobs\.tenant AND r\.status = 'running' AND r\.lease_until > now\(\)\) ASC, created_at ASC/.test(js), 'A2 领单：按租户在跑数升序再按时间（行为断言在 verify-jobs-v1）');

  // ── B · 语境档案分文件并行 + 合并 ──
  const svc = require(path.join(ROOT, 'src/main/services/course-context.service.js'));
  const std = { kind: '课程标准', fileName: '课标.docx', text: '课程名称：服装产品传播。使命篇：立规矩·负责任·建档案。问道篇：读懂产品语言。总学时 72。软件：Photoshop。' };
  const plan = { kind: '专业教学进程表', fileName: '进程表.xlsx', text: '服装产品传播 总学时 68。使命篇：立规矩·负责任·建档案 6 学时。问道篇：读懂产品语言 8 学时。软件：Premiere Pro、photoshop。' };
  const book = { kind: '教材目录', fileName: '目录.pdf', text: '《产品传播实务》第一章 概述；第二章 案例；第三章 实训。课程名称：产品传播实务。' };
  const answers = {
    '课标.docx': { courseName: '服装产品传播', totalHours: 72, chapters: [{ no: '一', title: '使命篇：立规矩·负责任·建档案', _evidence: { sourceKind: '课程标准', quote: '使命篇', confidence: 'high' } }, { no: '二', title: '问道篇：读懂产品语言', _evidence: { sourceKind: '课程标准', quote: '问道篇', confidence: 'high' } }], courseResources: { softwareTools: ['Photoshop'], _evidence: { sourceKind: '课程标准', quote: '软件：Photoshop', confidence: 'high' } }, unresolved: [{ field: 'chapters[0].hours', reason: '课标未列', askTeacher: '第一章几学时？' }, { field: 'teacher', reason: '未写', askTeacher: '任课教师是谁？' }] },
    '进程表.xlsx': { courseName: '服装产品传播', totalHours: 68, chapters: [{ no: '一', title: '使命篇：立规矩·负责任·建档案', hours: 6 }, { no: '二', title: '问道篇：读懂产品语言', hours: 8 }], courseResources: { softwareTools: ['Premiere Pro', 'photoshop'] }, unresolved: [{ field: 'teacher', reason: '未写', askTeacher: '任课教师？' }] },
    '目录.pdf': { courseName: '产品传播实务', chapters: [{ no: '1', title: '第一章 概述' }, { no: '2', title: '第二章 案例' }, { no: '3', title: '第三章 实训' }], unresolved: [{ field: 'chapters[2].hours', reason: '目录无学时', askTeacher: '第三章几学时？' }, { field: 'teacher', reason: '未写', askTeacher: '老师？' }] },
  };
  let calls = 0; let maxInflight = 0; let inflight = 0; const prompts = [];
  const aiClient = { chatJson: async ({ userPrompt }) => { calls++; inflight++; maxInflight = Math.max(maxInflight, inflight); prompts.push(userPrompt); await sleep(15); inflight--; const f = Object.keys(answers).find((k) => userPrompt.includes(k)); return JSON.stringify(answers[f]); } };
  const r = await svc.extract({ aiClient, materials: [book, plan, std], courseMeta: {} });
  ok(r.success && calls === 3 && maxInflight >= 2 && r.data.materialStat.mode === 'per-file' && r.data.materialStat.perFile.length === 3, `B 三份素材 = 三次调用并行（峰值 ${maxInflight}），materialStat.mode=per-file`);
  ok(prompts.every((p) => /本次只给第 \d 份/.test(p)) && prompts.filter((p) => p.includes('课标.docx')).every((p) => !p.includes('目录.pdf')), 'B 每次调用只给一份素材，并说明其余另行抽取合并');
  const c = r.data.context;
  ok(c.courseName === '服装产品传播' && c.totalHours === 72, 'B 标量按权威度：课程名/总学时取课程标准');
  ok(c.conflicts.some((x) => x.field === 'courseName' && /教材目录=产品传播实务/.test(x.values) && x.adopted === '服装产品传播') && c.conflicts.some((x) => x.field === 'totalHours' && /课程标准=72/.test(x.values) && /专业教学进程表=68/.test(x.values)), 'B 不一致的值进 conflicts（课程名、总学时）');
  ok(c.chapters.length === 2 && c.chapters[0].title === '使命篇：立规矩·负责任·建档案' && c.chapters[0].hours === 6 && c.chapters[1].hours === 8 && c.chapters[0]._evidence.sourceKind === '课程标准', 'B 章节取课程标准的结构，学时由进程表同名章补上');
  ok(c.conflicts.some((x) => x.field === 'chapters' && /教材目录=3 章/.test(x.values)), 'B 教材目录章节结构不同 → 记 conflicts，不覆盖');
  ok(c.courseResources.softwareTools.length === 2 && c.courseResources.softwareTools[0] === 'Photoshop' && c.courseResources.softwareTools[1] === 'Premiere Pro', 'B 列表并集去重（photoshop 大小写视为同一项）');
  ok(c.unresolved.length === 1 && c.unresolved[0].field === 'teacher', `B unresolved 只留合并后仍空的（teacher），已补上的 chapters[0].hours 与不存在的 chapters[2] 丢弃：${JSON.stringify(c.unresolved.map((u) => u.field))}`);
  ok(c.sources.length === 3 && c.sources[0].kind === '课程标准' && r.data.anchorCheck.checked && r.data.anchorCheck.unverified.length === 0, 'B sources 按权威度排好；章节名溯源对全部素材原文核过');
  {
    let n = 0; const one = { chatJson: async () => { n++; return JSON.stringify(answers['课标.docx']); } };
    const r1 = await svc.extract({ aiClient: one, materials: [std] });
    ok(r1.success && n === 1 && r1.data.materialStat.mode === 'single' && r1.data.context.chapters.length === 2, 'B 单文件仍是一次调用原路（mode=single）');
    let m = 0; const off = { chatJson: async () => { m++; return JSON.stringify(answers['课标.docx']); } };
    const r0 = await svc.extract({ aiClient: off, materials: [std, plan], perFile: false });
    ok(r0.success && m === 1 && r0.data.materialStat.mode === 'single', 'B 安全阀 perFile:false / YUKE_CTX_PER_FILE=0 → 回到单次调用');
    const badAi = { chatJson: async ({ userPrompt }) => { if (userPrompt.includes('进程表.xlsx')) throw new Error('上游 500'); return JSON.stringify(answers['课标.docx']); } };
    const progress = [];
    const rb = await svc.extract({ aiClient: badAi, materials: [std, plan], onProgress: async (p) => progress.push(p) });
    ok(!rb.success && /进程表\.xlsx/.test(rb.error) && /上游 500/.test(rb.error), 'B 某一份失败 → 整单失败并点名那一份（不装作抽全了）');
    ok(progress[0].step === 0 && progress.at(-1).step === 2 && progress.at(-1).total === 2 && /失败 1 份/.test(progress.at(-1).text), 'B 逐文件进展记录含失败数，失败不冒充成功');
  }

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
