#!/usr/bin/env node
require('../ark-direct-authorization')('verify-course-context-real.js');
/**
 * verify-course-context-real.js — Phase-10 第 0 阶段真实素材验收
 *
 * 验收标准（立项文档第六节第 1 条）：
 *   上传《服装产品传播》真实素材 → 抽出的 chapters[].title 六个篇名与老师所给逐字一致。
 *
 * 素材：老师 2026-08-05 提供的《课程建设报告》docx + 课程结构明细表 xlsx。
 * 判定：程序化比对（能程序判的绝不用 AI 判 —— eval-cases.md 纪律②）。
 */
const path = require('path');
const fs = require('fs');
const mammoth = require('mammoth');
const JSZip = require('jszip');

const ROOT = path.join(__dirname, '../..');
const { devApiKey } = require(path.join(ROOT, 'scripts/dev-api-key.js'));
const ctxSvc = require(path.join(ROOT, 'src/main/services/course-context.service.js'));
const { ArkCourseClient } = require(path.join(ROOT, 'src/main/api/ark-course-client.js'));

const DESK = 'C:/Users/Zhaol/Desktop';
const REPORT = path.join(DESK, '《服装产品传播》课程建设报告.docx');
const SHEET = path.join(DESK, '服装产品传播 课程结构明细表.xlsx');
const ENDPOINT = 'ep-m-20260327105914-k629s';

// 老师确认的六个篇名（2026-08-05 会议 + 建设报告原文）
const EXPECTED = ['使命篇', '问道篇', '匠心篇', '观潮篇', '造物篇', '启程篇'];
const EXPECTED_HOURS = { 使命篇: 6, 问道篇: 12, 匠心篇: 12, 观潮篇: 16, 造物篇: 20, 启程篇: 6 };

async function readXlsxAsText(file) {
  const z = await JSZip.loadAsync(fs.readFileSync(file));
  const ss = await z.file('xl/sharedStrings.xml').async('string');
  const strs = [...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
  const sh = await z.file('xl/worksheets/sheet1.xml').async('string');
  const rows = [...sh.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)];
  return rows.map(([, body]) => {
    const cells = [...body.matchAll(/<c[^>]*?([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attr, inner]) => {
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (v === undefined) return '';
      return /t="s"/.test(attr) ? (strs[+v] || '') : v;
    });
    return cells.filter(Boolean).join(' | ');
  }).filter(Boolean).join('\n');
}

(async () => {
  console.log('═══ Phase-10 第 0 阶段 · 真实素材验收 ═══\n');

  // ── 1. 读素材（模拟老师上传）──
  const reportText = (await mammoth.extractRawText({ path: REPORT })).value.trim();
  const sheetText = await readXlsxAsText(SHEET);
  console.log(`素材 1：课程建设报告  ${reportText.length} 字`);
  console.log(`素材 2：课程结构明细表 ${sheetText.length} 字\n`);

  const materials = [
    { kind: '课程标准', fileName: '《服装产品传播》课程建设报告.docx', text: reportText },
    { kind: '专业教学进程表', fileName: '服装产品传播 课程结构明细表.xlsx', text: sheetText },
  ];

  // ── 2. 抽取 ──
  const aiClient = new ArkCourseClient({ apiKey: devApiKey(), endpointId: ENDPOINT });
  console.log('正在抽取（真实 API，约 30-90 秒）…\n');
  const t0 = Date.now();
  const r = await ctxSvc.extract({
    aiClient, materials,
    courseMeta: { courseName: '服装产品传播', teacher: '刘勤', school: '广州纺校' },
  });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (!r.success) { console.log('❌ 抽取失败：', r.error); process.exit(1); }
  console.log(`抽取完成，用时 ${secs}s\n`);

  const ctx = r.data.context;
  const titles = (ctx.chapters || []).map((c) => String(c.title || ''));

  // ── 3. 逐项判定（程序化）──
  let pass = 0, fail = 0;
  const ok = (m) => { pass++; console.log('  ✅ ' + m); };
  const bad = (m) => { fail++; console.log('  ❌ ' + m); };

  console.log('【1】六个篇名是否逐字提取');
  console.log('  实际抽到：', titles.length ? titles.map((t) => `「${t}」`).join(' ') : '(空)');
  EXPECTED.forEach((name) => {
    const hit = titles.find((t) => t.includes(name));
    if (hit) ok(`${name} → 「${hit}」`);
    else bad(`${name} 未抽到（这是 F6 事故的复现，必须修）`);
  });

  console.log('\n【2】章节数与学时');
  if ((ctx.chapters || []).length === 6) ok('章节数 = 6'); else bad(`章节数 = ${(ctx.chapters || []).length}，应为 6`);
  if (ctx.totalHours === 72) ok('总学时 = 72'); else bad(`总学时 = ${ctx.totalHours}，应为 72`);
  (ctx.chapters || []).forEach((c) => {
    const key = EXPECTED.find((n) => String(c.title || '').includes(n));
    if (!key) return;
    const want = EXPECTED_HOURS[key];
    if (c.hours === want) ok(`${key} 学时 = ${want}`);
    else if (c.hours == null) console.log(`  ⚪ ${key} 学时未抽到（进 unresolved 属合法，不算失败）`);
    else bad(`${key} 学时 = ${c.hours}，应为 ${want}`);
  });

  console.log('\n【3】溯源校验（AI 是否真从原文取，而非自拟）');
  const ac = r.data.anchorCheck;
  if (ac?.checked) {
    if (!ac.unverified.length) ok(`${ac.total} 个章节名全部可在原文溯源`);
    else bad(`${ac.unverified.length}/${ac.total} 个溯源失败：${ac.unverified.map((u) => u.title).join('、')}`);
  } else console.log('  ⚪ 未执行（无素材）');

  console.log('\n【4】专业定位（人培方案层信息）');
  const pc = ctx.programContext || {};
  console.log('  先修课程：', pc.prerequisiteCourses?.join('、') || '(未抽到)');
  console.log('  后续课程：', pc.followUpCourses?.join('、') || '(未抽到)');
  console.log('  面向岗位：', pc.supportedJobRoles?.join('、') || '(未抽到)');
  if ((pc.prerequisiteCourses || []).some((c) => c.includes('陈列基础'))) ok('先修课含《服装陈列基础》（报告原文有）');
  else bad('先修课未抽到《服装陈列基础》');

  console.log('\n【5】H14 反编造检查');
  if ((ctx.unresolved || []).length) {
    console.log(`  待补 ${ctx.unresolved.length} 项：`);
    ctx.unresolved.slice(0, 5).forEach((u) => console.log(`    - ${u.field}：${u.askTeacher || u.reason}`));
    ok('有 unresolved 清单（留空优于编造）');
  } else console.log('  ⚪ 无 unresolved（素材完整或 AI 全填了，需人工抽查是否编造）');
  if ((ctx.conflicts || []).length) {
    console.log(`  冲突 ${ctx.conflicts.length} 项：`);
    ctx.conflicts.forEach((c) => console.log(`    - ${c.field}：${c.values} → 采用 ${c.adopted}`));
  }

  const outDir = path.join(ROOT, '.vid-analysis/phase10-real');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'course-context.json'), JSON.stringify(ctx, null, 2), 'utf8');
  console.log(`\n档案已存：.vid-analysis/phase10-real/course-context.json`);
  console.log(`\n═══ 结果：${pass} 过 / ${fail} 挂 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('异常：', e); process.exit(1); });
