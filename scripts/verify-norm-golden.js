#!/usr/bin/env node
'use strict';
/**
 * verify-norm-golden.js — 广纺织金样门禁（2026-09-30 课程会话重构 C0）
 *
 * 学校规范包（C1 起）要把「五段法 / 课件默认版式 / 导出主题 / 信息图版式」的判定从 teaching-mode 的正则迁到包数据。
 * 广纺织回归红线：迁移前后发给模型的每一个请求、每一份落库产物逐字相同。本门禁：
 *   ① 金样自检：4 个用例、全部生成链都真的发过请求（链断了不会"空对空"相等）、零嵌入调用、零未识别 prompt、
 *      texts.json 每条文本的 sha256 与键一致、每链 callShas 与全文重算一致（金样没被手改）
 *   ② 语义钉子：广纺织三例 = 五段 / gnfz / design_lesson_v5 / 设计 5 段且无 phaseMode / 加载 design.md·ppt-outline.md 原件；
 *      FDE = flexible / reference / design_lesson_flex / 加载 *-flexible.md（防有人在回归后 --write 把错的写成金样）
 *   ③ 重新捕获（子进程 capture-gz-golden.js --out 临时目录）与金样逐链逐字比较；不等时打印逐行 diff 前 40 行
 *   ④ 变异自证：金样里出现全文的每个 prompts/*.md 都"覆盖到"（改一个字节 → 请求全文必变）；
 *      另真跑 3 个变异（design.md / design-flexible.md / ppt-page-detail.md 各插 1 字节）→ 比较必须失败；
 *      `--mutate-all` 对全部覆盖到的 prompt 逐个真跑。
 * 重写金样：只在老师批准 prompt / 产物变更后 `node scripts/e2e/capture-gz-golden.js --write`，并在 DECISIONS 记录原因。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CAP = path.join(ROOT, 'scripts/e2e/capture-gz-golden.js');
const G = require(CAP);

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const lf = (s) => String(s).replace(/\r\n/g, '\n');
const readPrompt = (f) => lf(fs.readFileSync(path.join(ROOT, 'prompts', f), 'utf8')).trim();

const AI_CHAINS = ['schedule', 'design-L1', 'design-L2', 'design-import', 'ppt-L1', 'l3-judge-L1', 'lecture-L1', 'quiz-L1', 'homework-L1', 'video-L1', 'report-L1'];
const ZERO_AI_CHAINS = ['teaching-mode', 'export-style', 'ref-gate-before', 'ref-gate-after', 'normalize-design', 'infographic', 'review-stage'];
const GZ = ['gz-full', 'gz-alias', 'gz-noschool'];

function capture(env = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-golden-cmp-'));
  const r = spawnSync(process.execPath, [CAP, '--out', out], { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return { error: `capture 退出码 ${r.status}：${String(r.stderr || r.stdout).slice(-600)}`, dir: out };
  return { golden: G.loadGolden(out), dir: out };
}
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* ignore */ } };

/** 逐行 diff（公共前后缀之外的中段），最多 max 行 */
function lineDiff(a, b, max = 40) {
  const A = lf(a).split('\n'); const B = lf(b).split('\n');
  let p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++;
  let s = 0; while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
  const out = [];
  if (p > 0) out.push(`    @@ 第 ${p + 1} 行起（前 ${p} 行相同）`);
  for (const l of A.slice(p, A.length - s)) { if (out.length >= max) break; out.push('    - ' + l.slice(0, 220)); }
  for (const l of B.slice(p, B.length - s)) { if (out.length >= max) break; out.push('    + ' + l.slice(0, 220)); }
  return out.slice(0, max);
}
const callText = (c) => [
  `endpoint=${c.endpoint} model=${c.model} temperature=${c.temperature} max_tokens=${c.max_tokens} response_format=${JSON.stringify(c.response_format)} reasoning_effort=${c.reasoning_effort} extraKeys=${JSON.stringify(c.extraKeys)}`,
  '=== system ===', c.system, '=== user ===', c.user].join('\n');

// Operational elapsed time changes with extra DB reads under the monotonic fake
// clock. Keep frozen fixtures intact; exclude only these two runtime counters,
// never teaching durations, prompts, counts, confirmations or stage identities.
function comparableResult(result) {
  const copy = JSON.parse(JSON.stringify(result));
  const timings = copy?.data?.report?.dossier?.stageDurations;
  if (timings) {
    if (typeof timings.totalSpanMs === 'number' && timings.totalSpanMs >= 0) timings.totalSpanMs = '<elapsed>';
    for (const stage of timings.stages || []) {
      if (typeof stage.spanMs === 'number' && stage.spanMs >= 0) stage.spanMs = '<elapsed>';
    }
  }
  return copy;
}

/** 比较两份金样；返回 { equal, diffs:[{where, lines}] } */
function compareGolden(gold, cur) {
  const diffs = [];
  const caseIds = [...new Set([...Object.keys(gold.cases), ...Object.keys(cur.cases)])];
  for (const cid of caseIds) {
    const gc = gold.cases[cid] || {}; const cc = cur.cases[cid] || {};
    for (const name of [...new Set([...Object.keys(gc), ...Object.keys(cc)])]) {
      const g = gc[name]; const c = cc[name];
      if (!g || !c) { diffs.push({ where: `${cid}/${name}`, lines: [`    链${!g ? '在金样里不存在（新增链）' : '这次没有跑到（缺链）'}`] }); continue; }
      if (JSON.stringify(g.callShas) !== JSON.stringify(c.callShas)) {
        const gOnly = g.calls.filter((x) => !c.callShas.includes(x.sha256));
        const cOnly = c.calls.filter((x) => !g.callShas.includes(x.sha256));
        const lines = [`    请求数 金样 ${g.callCount} / 本次 ${c.callCount}；不一致的请求 金样侧 ${gOnly.length} 条 / 本次侧 ${cOnly.length} 条`];
        const n = Math.max(gOnly.length, cOnly.length);
        for (let i = 0; i < n && lines.length < 40; i++) {
          lines.push(`    ── 第 ${i + 1} 对不一致请求 ──`);
          lines.push(...lineDiff(gOnly[i] ? callText(gOnly[i]) : '', cOnly[i] ? callText(cOnly[i]) : '', 40 - lines.length));
        }
        diffs.push({ where: `${cid}/${name} · 请求`, lines: lines.slice(0, 40) });
      }
      const gr = JSON.stringify(comparableResult(g.result), null, 1); const cr = JSON.stringify(comparableResult(c.result), null, 1);
      if (gr !== cr) diffs.push({ where: `${cid}/${name} · 产物/结论`, lines: lineDiff(gr, cr, 40) });
    }
  }
  if (JSON.stringify(gold.violations || []) !== JSON.stringify(cur.violations || [])) diffs.push({ where: 'violations', lines: lineDiff(JSON.stringify(gold.violations, null, 1), JSON.stringify(cur.violations, null, 1)) });
  return { equal: diffs.length === 0, diffs };
}
function printDiffs(diffs, limit = 40) {
  let n = 0;
  for (const d of diffs) {
    if (n >= limit) break;
    console.log(`    ▶ ${d.where}`); n++;
    for (const l of d.lines) { if (n >= limit) break; console.log(l); n++; }
  }
  if (diffs.length) console.log(`    （共 ${diffs.length} 处不等，上面只打印前 ${limit} 行）`);
}

(async () => {
  console.log('\n═══ verify-norm-golden · 广纺织金样逐字相等 ═══\n');
  const mutateAll = process.argv.includes('--mutate-all');
  if (!fs.existsSync(path.join(G.FIXTURE_DIR, 'manifest.json'))) {
    ok(false, `金样不存在：${path.relative(ROOT, G.FIXTURE_DIR)}（先 node scripts/e2e/capture-gz-golden.js --write）`);
    console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`); process.exit(1);
  }
  const gold = G.loadGolden(G.FIXTURE_DIR);

  // ── ① 金样自检 ──
  console.log('① 金样自检');
  ok(gold.version === G.GOLDEN_VERSION && JSON.stringify(Object.keys(gold.cases)) === JSON.stringify(G.CASES.map((c) => c.id)), `4 个用例齐（${Object.keys(gold.cases).join(' / ')}）`);
  const missingAi = [];
  for (const cid of Object.keys(gold.cases)) for (const ch of AI_CHAINS) if (!(gold.cases[cid][ch] && gold.cases[cid][ch].callCount > 0)) missingAi.push(`${cid}/${ch}`);
  ok(missingAi.length === 0, `每例 ${AI_CHAINS.length} 条生成链都真的发过请求（链断了会"空对空"相等）${missingAi.length ? ' ← 缺：' + missingAi.join(', ') : ''}`);
  const missingZero = [];
  for (const cid of Object.keys(gold.cases)) for (const ch of ZERO_AI_CHAINS) if (!gold.cases[cid][ch] || gold.cases[cid][ch].result == null) missingZero.push(`${cid}/${ch}`);
  ok(missingZero.length === 0, `每例 ${ZERO_AI_CHAINS.length} 条零 AI 结论链（判定 / 导出主题 / 参考闸门 / normalize / 信息图 spec / 复核）都有结论${missingZero.length ? ' ← 缺：' + missingZero.join(', ') : ''}`);
  ok((gold.violations || []).length === 0 && (gold.unknownPrompts || []).length === 0, '零嵌入调用（检索只走关键词）、零未识别 prompt');
  const badText = Object.entries(gold.texts).filter(([k, v]) => G.sha256(v) !== k).length;
  let badCall = 0;
  for (const chains of Object.values(gold.cases)) for (const v of Object.values(chains)) for (const c of v.calls) { if (G.callSha(c) !== c.sha256 || !v.callShas.includes(c.sha256)) badCall++; }
  let badRes = 0;
  for (const chains of Object.values(gold.cases)) for (const v of Object.values(chains)) if (G.sha256(JSON.stringify(v.result)) !== v.resultSha256) badRes++;
  ok(badText === 0 && badCall === 0 && badRes === 0, `sha256 与全文一致（texts ${Object.keys(gold.texts).length} 条 / 请求 / 结论；坏 ${badText}/${badCall}/${badRes}）——金样没被手改`);
  // 2026-09-30 D 前拍板①：信息图链 promptSha 对规范化后文本求哈希（与 texts 同一规范化：去时间戳 / 本机路径）。
  //   result.prompt 已经过 canon；promptSha 必须等于它的 sha256，且规范化是幂等的（再规范化一次不变）——
  //   时间戳随假钟前移（例如 schema 多建一张表）不会再让金样变化。
  const igBad = Object.entries(gold.cases).filter(([, ch]) => {
    const r = ch.infographic && ch.infographic.result;
    return !r || typeof r.prompt !== 'string' || r.promptSha !== G.sha256(r.prompt) || G.canonString(r.prompt) !== r.prompt;
  }).map(([cid]) => cid);
  ok(igBad.length === 0, `信息图链 promptSha = sha256(规范化后 prompt)（${Object.keys(gold.cases).length} 例）${igBad.length ? ' ← 不符：' + igBad.join(', ') : ''}`);

  // ── ② 语义钉子 ──
  console.log('\n② 语义钉子（防把回归写成金样）');
  const { PLATFORM_BASELINE_TEXT } = require(path.join(ROOT, 'src/main/agent/platform-baseline.js'));
  const withBaseline = (p) => `${lf(PLATFORM_BASELINE_TEXT)}\n\n${p}`;
  const sysOf = (cid, ch) => (gold.cases[cid][ch] ? gold.cases[cid][ch].calls.map((c) => c.system) : []);
  for (const cid of GZ) {
    const t = gold.cases[cid]['teaching-mode'].result;
    const d = gold.cases[cid]['design-L1'].result.artifact.content;
    ok(t.isFivePhaseCourse === true && t.teachingModeOf === 'five_phase' && t.defaultPptStyleMode === 'gnfz' && t.lessonInfographicLayout === 'design_lesson_v5',
      `${cid}：五段 / gnfz / design_lesson_v5`);
    ok(d.inClass.phases.length === 5 && d.inClass.phaseMode === undefined && /^启·/.test(d.inClass.phases[0].phase), `${cid}：设计严格 5 段、无 phaseMode 标记`);
    ok(sysOf(cid, 'design-L1')[0] === withBaseline(readPrompt('design.md')) && sysOf(cid, 'design-import')[0] === withBaseline(readPrompt('design-import.md'))
      && sysOf(cid, 'ppt-L1').includes(withBaseline(readPrompt('ppt-outline.md'))) && sysOf(cid, 'report-L1')[0] === withBaseline(readPrompt('report.md'))
      && sysOf(cid, 'l3-judge-L1')[0] === withBaseline(lf(fs.readFileSync(path.join(ROOT, 'prompts/l3-judge-ppt.md'), 'utf8'))),
    `${cid}：设计 / 导入 / 大纲 / 报告 / 判官加载广纺织原件（design.md · design-import.md · ppt-outline.md · report.md · l3-judge-ppt.md）`);
    const ex = gold.cases[cid]['export-style'].result;
    ok(ex.filter((x) => !x.in.styleOverride && ['', 'pro_minimalist', 'gft_standard'].includes(x.in.templateKey)).every((x) => x.forced === true), `${cid}：导出主题默认强制 gft_standard`);
  }
  {
    const t = gold.cases.fde['teaching-mode'].result;
    const d = gold.cases.fde['design-L1'].result.artifact.content;
    ok(t.isFivePhaseCourse === false && t.teachingModeOf === 'flexible' && t.defaultPptStyleMode === 'reference' && t.lessonInfographicLayout === 'design_lesson_flex', 'fde：flexible / reference / design_lesson_flex');
    ok(d.inClass.phaseMode === 'flexible' && d.inClass.phases.length === 4 && sysOf('fde', 'design-L1')[0] === withBaseline(readPrompt('design-flexible.md'))
      && sysOf('fde', 'ppt-L1').includes(withBaseline(readPrompt('ppt-outline-flexible.md'))), 'fde：设计 4 环节 + phaseMode=flexible，加载 design-flexible.md / ppt-outline-flexible.md');
    ok(gold.cases.fde['ref-gate-before'].result.ok === false && gold.cases.fde['ref-gate-after'].result.ok === true, 'fde：参考闸门 缺参考拦 → 三类确认后放行');
  }

  // ── ③ 重新捕获 · 逐字比较 ──
  console.log('\n③ 重新捕获与金样逐字比较');
  const cur = capture();
  if (cur.error) { ok(false, cur.error); } else {
    const cmp = compareGolden(gold, cur.golden);
    const nCalls = Object.values(cur.golden.cases).reduce((s, ch) => s + Object.values(ch).reduce((a, v) => a + v.callCount, 0), 0);
    ok(cmp.equal, `4 例 × ${Object.keys(cur.golden.cases['gz-full'] || {}).length} 链（请求 ${nCalls} 条 + 产物 / 结论）与金样逐字相等`);
    if (!cmp.equal) printDiffs(cmp.diffs);
  }
  rm(cur.dir);

  // ── ④ 变异自证 ──
  console.log('\n④ 变异自证（改一个字节必失败）');
  const allText = Object.values(gold.texts).join('\n\u0000\n');
  const promptFiles = fs.readdirSync(path.join(ROOT, 'prompts')).filter((f) => f.endsWith('.md'));
  const covered = promptFiles.filter((f) => { const t = readPrompt(f); return t.length > 50 && allText.includes(t.slice(0, Math.min(t.length, 4000))) && allText.includes(t.slice(-Math.min(t.length, 4000))); });
  const uncovered = promptFiles.filter((f) => !covered.includes(f));
  ok(['design.md', 'design-flexible.md', 'design-import.md', 'design-import-flexible.md', 'schedule.md', 'ppt-outline.md', 'ppt-outline-flexible.md', 'ppt-page-detail.md', 'ppt-page-detail-flexible.md', 'ppt-visual-storyboard.md', 'l3-judge-ppt.md', 'l3-judge-ppt-flexible.md', 'micro-video.md', 'report.md', 'report-flexible.md'].every((f) => covered.includes(f)),
    `金样覆盖 ${covered.length}/${promptFiles.length} 个 prompt 文件全文（改其中任一字节 → 请求全文必变）；未覆盖（不在这些链上）：${uncovered.join('、') || '无'}`);
  const targets = mutateAll ? covered : ['design.md', 'design-flexible.md', 'ppt-page-detail.md'];
  for (const f of targets) {
    const m = capture({ YUKE_GOLDEN_MUTATE: f });
    if (m.error) { ok(false, `变异 ${f}：捕获失败 ${m.error}`); rm(m.dir); continue; }
    const cmp = compareGolden(gold, m.golden);
    const where = [...new Set(cmp.diffs.map((d) => d.where.split(' · ')[0]))];
    ok(!cmp.equal, `变异 prompts/${f}（正中插 1 字节）→ 比较失败，命中 ${where.length} 条链（${where.slice(0, 4).join('、')}${where.length > 4 ? '…' : ''}）`);
    rm(m.dir);
  }

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });

