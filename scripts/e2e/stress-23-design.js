#!/usr/bin/env node
require('../ark-direct-authorization')('stress-23-design.js');
/**
 * stress-23-design.js — 23 节教学设计真实压测（2026-08-05 老师需求）
 *
 * 老师原话：「真实的压力测试，根据提供的课程结构明细表、课程建设报告，
 *            批量测试 23 节课同时并发，但是需要先从教学设计批量生产出来后，
 *            我们一起讨论，讨论合格后，再进入下一个环节」
 *
 * 范围：使命篇(3) + 问道篇(6) + 匠心篇(6) + 观潮篇(8) = 23 节（第 1-23 次课）
 * 素材：老师真实的《课程建设报告》docx + 课程结构明细表 xlsx（从桌面直读，保真）
 *
 * 本次压测要回答四个问题：
 *   ① 23 节能不能全部跑通？失败率多少？
 *   ② 今天新加的全局并发闸门（在飞≤4 + 间隔≥150ms）在真实负载下守不守得住？
 *      —— 老师 08-05 触发过方舟「突发流量保护」，这是那次修复的验收。
 *   ③ 耗时量纲：老师批量点一次要等多久？
 *   ④ 产物质量：batch-review 的确定性质检能标出多少问题？
 *
 * 用法：node scripts/e2e/stress-23-design.js [并发数,默认4]
 */
const path = require('path');
const fs = require('fs');
const mammoth = require('mammoth');
const JSZip = require('jszip');

const ROOT = path.join(__dirname, '../..');
const { devApiKey } = require(path.join(ROOT, 'scripts/dev-api-key.js'));
const { ArkCourseClient } = require(path.join(ROOT, 'src/main/api/ark-course-client.js'));
const designSvc = require(path.join(ROOT, 'src/main/services/design.service.js'));
const ctxSvc = require(path.join(ROOT, 'src/main/services/course-context.service.js'));
const reviewSvc = require(path.join(ROOT, 'src/main/services/batch-review.service.js'));

const DESK = 'C:/Users/Zhaol/Desktop';
const REPORT = path.join(DESK, '《服装产品传播》课程建设报告.docx');
const SHEET = path.join(DESK, '服装产品传播 课程结构明细表.xlsx');
const ENDPOINT = 'ep-m-20260327105914-k629s';
const OUT = path.join(ROOT, '.vid-analysis/stress-23');
const CONCURRENCY = Number(process.argv[2]) || 4;

fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(...a);

/** 从老师真实 xlsx 读前 23 行（使命篇→观潮篇） */
async function readLessons() {
  const z = await JSZip.loadAsync(fs.readFileSync(SHEET));
  const ss = await z.file('xl/sharedStrings.xml').async('string');
  const strs = [...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
  const sh = await z.file('xl/worksheets/sheet1.xml').async('string');
  const rows = [...sh.matchAll(/<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)];
  // 用 RegExp 构造时 '\d' 在 JS 字符串里会被解析掉（'\d' === 'd'），
  // 曾导致正则变成 r="Bd+" 永不匹配。改为按列前缀切分，绕开转义层。
  const cell = (body, col) => {
    const cells = [...body.matchAll(/<c\s+r="([A-Z]+)(\d+)"([^>]*)>([\s\S]*?)<\/c>/g)];
    const hit = cells.find((c) => c[1] === col);
    if (!hit) return '';
    const v = (hit[4].match(/<v>([\s\S]*?)<\/v>/) || [])[1];
    if (v === undefined) return '';
    return /t="s"/.test(hit[3]) ? (strs[+v] || '') : v;
  };
  const out = [];
  let curChapter = '';
  for (const [, , body] of rows.slice(1)) {
    const session = Number(cell(body, 'B'));
    const topic = cell(body, 'E').trim();
    const chapterCell = cell(body, 'C').trim();
    if (/篇$/.test(chapterCell)) curChapter = chapterCell;    // C 列写篇名的行=换篇
    if (!session || !topic || session > 23) continue;
    out.push({ week: Number(cell(body, 'A')) || 0, session, topic, chapter: curChapter, hours: 2 });
  }
  return out.sort((a, b) => a.session - b.session);
}

/** 有限并发执行 */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

(async () => {
  log('═══ 23 节教学设计 · 真实压测 ═══');
  log(`并发上限：${CONCURRENCY}（全局闸门另限在飞≤4 + 间隔≥150ms）\n`);

  const lessons = await readLessons();
  log(`读到 ${lessons.length} 节：`);
  const byChapter = {};
  lessons.forEach((l) => { (byChapter[l.chapter] = byChapter[l.chapter] || []).push(l.session); });
  Object.entries(byChapter).forEach(([c, ns]) => log(`  ${c}：第 ${ns[0]}-${ns[ns.length - 1]} 次课（${ns.length} 节）`));
  if (lessons.length !== 23) { log(`\n⚠ 期望 23 节，实际 ${lessons.length} 节`); }

  // ── 课程语境（先抽一次，供全部 23 节共用，模拟第 0 阶段已确认）──
  log('\n[1/3] 提取课程语境档案…');
  const reportText = (await mammoth.extractRawText({ path: REPORT })).value.trim();
  const aiClient = new ArkCourseClient({ apiKey: devApiKey(), endpointId: ENDPOINT });
  const ctxR = await ctxSvc.extract({
    aiClient,
    materials: [{ kind: '课程标准', fileName: '课程建设报告.docx', text: reportText }],
    courseMeta: { courseName: '服装产品传播', teacher: '刘勤', school: '广州纺校' },
  });
  if (!ctxR.success) { log('❌ 语境提取失败：', ctxR.error); process.exit(1); }
  const chapters = ctxR.data.context.chapters || [];
  log(`  ✅ 抽到 ${chapters.length} 章：${chapters.map((c) => c.title.split('：')[0]).join(' / ')}`);

  const courseContext = {
    totalHours: 72, hoursPerSession: 2, minutesPerHour: 45,
    teacher: '刘勤', school: '广州纺校', className: '23级流行资讯班',
    learnerProfile: '中职二年级，已修素描/色彩/服装设计基础/服装陈列基础/摄影基础/视频剪辑基础；形象思维强，理论接受中等',
    jobTargets: '陈列师、时尚编辑、短片制作、现场直播运营',
  };

  // ── 批量生成 ──
  log(`\n[2/3] 批量生成 23 节教学设计（真实 API）…`);
  const t0 = Date.now();
  const timeline = [];
  const results = await mapLimit(lessons, CONCURRENCY, async (l) => {
    const s = Date.now();
    timeline.push({ session: l.session, event: 'start', at: s - t0 });
    try {
      const r = await designSvc.generate({
        aiClient,
        courseName: '服装产品传播',
        lessonMeta: {
          lessonNumber: l.session, topic: l.topic, chapter: l.chapter,
          weekRange: `第 ${l.week} 周`, theoryHours: 1, practiceHours: 1,
        },
        courseContext,
      });
      const ms = Date.now() - s;
      timeline.push({ session: l.session, event: 'end', at: Date.now() - t0 });
      if (!r.success) { log(`  ❌ 第${String(l.session).padStart(2, '0')}节 失败（${(ms / 1000).toFixed(0)}s）：${r.error}`); return { ...l, ok: false, ms, error: r.error }; }
      log(`  ✅ 第${String(l.session).padStart(2, '0')}节 ${l.topic.slice(0, 12)}（${(ms / 1000).toFixed(0)}s）`);
      return { ...l, ok: true, ms, design: r.data.design };
    } catch (e) {
      const ms = Date.now() - s;
      log(`  💥 第${String(l.session).padStart(2, '0')}节 异常（${(ms / 1000).toFixed(0)}s）：${e.message}`);
      return { ...l, ok: false, ms, error: e.message };
    }
  });
  const totalSec = (Date.now() - t0) / 1000;

  // ── 质检 ──
  log(`\n[3/3] 批量质检（确定性，零 AI）…`);
  const scheduleRows = lessons.map((l) => ({ session: l.session, content: l.topic, hours: l.hours, chapterTitle: l.chapter }));
  const reviewed = results.filter((r) => r.ok).map((r) => {
    const rv = reviewSvc.reviewDesignLesson(r.design, scheduleRows.find((s) => s.session === r.session));
    return { session: r.session, topic: r.topic, ...rv };
  });

  // ── 报告 ──
  const okCount = results.filter((r) => r.ok).length;
  const failCount = results.length - okCount;
  const times = results.filter((r) => r.ok).map((r) => r.ms / 1000);
  const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
  const rvSummary = reviewed.reduce((s, r) => { s[r.status]++; return s; }, { ok: 0, warn: 0, bad: 0 });

  log('\n═══════════ 压测报告 ═══════════');
  log(`① 成功率：${okCount}/${results.length}` + (failCount ? `（失败 ${failCount}）` : '（全通过）'));
  log(`② 总耗时：${totalSec.toFixed(0)}s（${(totalSec / 60).toFixed(1)} 分钟）· 单节均 ${avg.toFixed(0)}s`
    + `· 最快 ${Math.min(...times).toFixed(0)}s / 最慢 ${Math.max(...times).toFixed(0)}s`);
  log(`   串行估算需 ${(avg * results.length / 60).toFixed(1)} 分钟 → 并发省了 ${((avg * results.length - totalSec) / 60).toFixed(1)} 分钟`);

  // 闸门验证：相邻两次 start 的间隔
  const starts = timeline.filter((t) => t.event === 'start').map((t) => t.at).sort((a, b) => a - b);
  const gaps = starts.slice(1).map((v, i) => v - starts[i]);
  const violations = gaps.filter((g) => g < 140).length;
  log(`③ 并发闸门：发车间隔最小 ${Math.min(...gaps)}ms / 中位 ${gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]}ms`
    + ` · 违反(<140ms) ${violations} 次 ${violations === 0 ? '✅ 闸门守住' : '⚠ 有齐步发车'}`);
  const burst = results.filter((r) => !r.ok && /burst|突发|流量保护|429/i.test(String(r.error))).length;
  log(`   突发流量保护触发：${burst} 次 ${burst === 0 ? '✅（08-05 修复有效）' : '❌ 仍会触发，需调参'}`);

  log(`④ 质量标记：✅通过 ${rvSummary.ok} · ⚠待看 ${rvSummary.warn} · ❌有问题 ${rvSummary.bad}`);
  const problems = reviewed.filter((r) => r.status !== 'ok');
  if (problems.length) {
    log('   需老师复核的：');
    problems.forEach((p) => {
      log(`     第${String(p.session).padStart(2, '0')}节「${p.topic.slice(0, 14)}」`);
      p.findings.slice(0, 3).forEach((f) => log(`        [${f.level === 'block' ? '必改' : '建议'}] ${f.detail.slice(0, 70)}`));
    });
  }

  fs.writeFileSync(path.join(OUT, 'designs.json'),
    JSON.stringify(results.map((r) => ({ session: r.session, topic: r.topic, ok: r.ok, ms: r.ms, error: r.error, design: r.design })), null, 2), 'utf8');
  fs.writeFileSync(path.join(OUT, 'review.json'), JSON.stringify(reviewed, null, 2), 'utf8');
  log(`\n产物已存：.vid-analysis/stress-23/（designs.json / review.json）`);
  log('═══════════════════════════════');
})().catch((e) => { console.error('压测异常：', e); process.exit(1); });
