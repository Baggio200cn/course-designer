#!/usr/bin/env node
'use strict';
/**
 * freeze-anchors.js — 从一次运行里挑出每节的教学设计 / 课件，冻结成下游考题的「上游锚」（2026-10-05 Evals 重审）
 *
 *   课件题用冻结的教学设计来考，讲稿题用冻结的教学设计 + 课件来考——
 *   这样课件分数变了，一定是课件环节的原因，不会是上游设计这次碰巧写得好或坏（可归因）。
 *
 *   挑选规则（确定性，同一批结果永远挑同一份）：按当前程序判据重判，每节取**硬伤最少**的那一次；并列取重复序号最小的。
 *   有硬伤的锚会照样冻结并在输出里标出——真实使用里老师确认的设计也不都是完美的，但要让人知道。
 *   锚一旦冻结就是考题的一部分：重新冻结 = 改考卷，下游成绩与旧成绩不可比，须在 DECISIONS 记录。
 *   已有的锚默认不覆盖（--force 才覆盖）。
 *
 * 用法：node scripts/evals/freeze-anchors.js --run <运行目录> --product design|ppt [--force]
 */
const fs = require('fs');
const path = require('path');
const graders = require('./graders');
const { gradeCtxOf } = require('./context');
const { anchorPath } = require('./cases');

const arg = (name, dflt = '') => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? String(process.argv[i + 1] || '') : dflt; };
const RUN = path.resolve(arg('run'));
const PRODUCT = arg('product');
const FORCE = process.argv.includes('--force');
if (!['design', 'ppt'].includes(PRODUCT)) { process.stderr.write('--product 只能是 design 或 ppt\n'); process.exit(2); }

const byLesson = new Map();
for (const f of fs.readdirSync(RUN).filter((x) => /\.r\d+\.json$/.test(x)).sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(RUN, f), 'utf8'));
  if (r.case.product !== PRODUCT || !r.artifact) continue;
  const g = graders.grade(PRODUCT, gradeCtxOf(r));
  const key = `${r.case.course}|${r.case.lesson}`;
  if (!byLesson.has(key)) byLesson.set(key, []);
  byLesson.get(key).push({ r, hard: g.hardFails, soft: g.softFails });
}
let wrote = 0; let kept = 0; let flawed = 0;
for (const [key, xs] of [...byLesson.entries()].sort()) {
  const [course, lesson] = key.split('|');
  xs.sort((a, b) => a.hard.length - b.hard.length || a.r.repeat - b.r.repeat);
  const best = xs[0];
  const out = anchorPath(course, PRODUCT, Number(lesson));
  if (fs.existsSync(out) && !FORCE) { kept += 1; continue; }
  if (fs.existsSync(out) && JSON.parse(fs.readFileSync(out, 'utf8')).confirmation) {
    throw new Error('老师已确认的版本化上游不可由自动冻结覆盖；请另建版本并记录人工确认');
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // 课件锚去掉配图相关的易变字段（评测只考文字）；其余原样
  const content = JSON.parse(JSON.stringify(best.r.artifact.content));
  fs.writeFileSync(out, JSON.stringify({
    note: '由 scripts/evals/freeze-anchors.js 生成；勿手改。重新冻结 = 改考卷，须在 DECISIONS 记录。',
    from: { run: path.basename(RUN), caseId: best.r.case.id, repeat: best.r.repeat, hardFails: best.hard, softFails: best.soft },
    title: best.r.artifact.title, metadata: best.r.artifact.metadata, content,
  }, null, 1) + '\n', 'utf8');
  wrote += 1; if (best.hard.length) flawed += 1;
  process.stdout.write(`${best.hard.length ? '△' : '✓'} ${course} 第 ${lesson} 节 ${PRODUCT}：取第 ${best.r.repeat} 次${best.hard.length ? `（带硬伤 ${best.hard.join('、')}；${xs.length} 次里最少）` : ''}\n`);
}
process.stdout.write(`freeze-anchors：写入 ${wrote} 份（其中带硬伤 ${flawed} 份）· 已有未覆盖 ${kept} 份\n`);
