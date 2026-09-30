#!/usr/bin/env node
'use strict';
/**
 * verify-feedback-ledger.js — 老师反馈台账入库门禁（2026-09-30 课程会话重构 D0）
 *
 *   ① 服务器账本（pglite 真 SQL · 真 boot · 真 handler）：
 *      两租户同一个 notebookId 互不影响（不满意 / 忽略 / 复核里的 rejects 与忽略过滤 / getRejectLedger 统计）；
 *      三个通道的返回形状不变（键与键序同旧 JSONL 记录）；库行还原的记录与双写进 JSONL 的那一行逐字相等；
 *      JSONL 双写生效（report-dossier 过程留痕计数仍有数据）；课程标记 hasTeacherFeedback 只打在本租户那门课上；
 *      复核只读路径：没记过反馈的课不建表、不查表（金样对"多一次查询"敏感，见存取模块头注释）。
 *   ② JSON 账本（子进程，无 YUKE_PG_URL）：同一串操作分别喂给**冻结的旧 handler**（fixtures/feedback-ledger/legacy-review.handlers.js.txt，
 *      = 1cc2e18 版 review.handlers.js，sha256 锁死）与新 handler，返回值（去掉 at）与 JSONL 文件内容（去掉 at）逐项相等。
 *   ③ 接线：review.handlers 不再直接读写 .claude/autopilot；schema.sql 不含本表（按需建表）；进 verify:gate。
 * JSONL 一律写到临时目录（YUKE_FEEDBACK_JSONL_DIR）——绝不往仓库台账里写测试数据。
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LEGACY = path.join(ROOT, 'scripts/e2e/fixtures/feedback-ledger/legacy-review.handlers.js.txt');
const LEGACY_SHA = 'b15104e80d1d8e46f6b85ed8ba3f38bd1b3413a5f8628c48547e42e59c27d04e';
const JSON_MODE = process.argv.includes('--json-mode');

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lf = (s) => String(s).replace(/\r\n/g, '\n');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

const DATA = tmp('yuke-feedback-data-');
const JDIR = tmp('yuke-feedback-jsonl-');
process.env.YUKE_DATA_ROOT = DATA;
process.env.YUKE_FEEDBACK_JSONL_DIR = JDIR;
process.env.YUKE_VECTOR_RETRIEVAL = '0';
delete process.env.YUKE_DEV_ACCOUNTING; delete process.env.YUKE_CREDIT_METER;
if (JSON_MODE) delete process.env.YUKE_PG_URL; else process.env.YUKE_PG_URL = 'pglite://memory';

const quiet = { log: console.log, warn: console.warn, info: console.info, error: console.error };
function mute() { console.log = () => {}; console.warn = () => {}; console.info = () => {}; console.error = () => {}; }
function unmute() { Object.assign(console, quiet); }

const boot = require(path.join(ROOT, 'src/server/boot.js'));
const shim = require(path.join(ROOT, 'src/server/electron-shim.js'));
const ctx = require(path.join(ROOT, 'src/server/context.js'));
mute();
const _log = console.log; console.log = () => {};
boot.install({ adminCodes: new Set(['YK-FB-ADMIN']) });
console.log = _log;
unmute();
const feedback = require(path.join(ROOT, 'src/main/services/teacher-feedback-store.service.js'));

const call = (tenant, ch, payload, map = shim.handlers) => ctx.runAs({ userId: tenant }, async () => {
  const h = map.get(ch);
  if (!h) return { success: false, error: `通道不存在 ${ch}` };
  mute();
  try { return await h({ sender: {} }, payload); } catch (e) { return { success: false, error: `throw: ${e && e.message}` }; } finally { unmute(); }
});
const db = (tenant) => ctx.runAs({ userId: tenant }, () => shim.dbFor(tenant));

// 同一个 notebookId 在两个租户各建一门课（钉住 Date.now，notebooks 主键是 (tenant, id)）
async function twinNotebooks(tA, tB, fixedId) {
  const realNow = Date.now;
  Date.now = () => fixedId;
  try {
    const a = await ctx.runAs({ userId: tA }, () => db(tA).createNotebook({ name: '台账课 A', school: 'A 校', totalHours: 4, minutesPerHour: 45 }));
    const b = await ctx.runAs({ userId: tB }, () => db(tB).createNotebook({ name: '台账课 B', school: 'B 校', totalHours: 4, minutesPerHour: 45 }));
    return [Number(a.id), Number(b.id)];
  } finally { Date.now = realNow; }
}
// 一份会被复核挑出问题的教学设计（第 1 节；内容很薄 → 必有 warn/block）
async function seedDesign(tenant, nbId) {
  return ctx.runAs({ userId: tenant }, () => db(tenant).createArtifact({
    notebookId: nbId, type: 'design_doc', stage: 'design', title: '第1节 教学设计',
    content: { lessonMeta: { lessonNumber: 1, topic: '台账测试' }, teachingObjectives: { knowledge: ['了解'] }, inClass: { phases: [{ phase: '讲授', duration: '10 分钟', teacherActions: '讲', studentActions: '听' }] } },
    metadata: { lessonNumber: 1 },
  }));
}
const stripAt = (v) => {
  if (Array.isArray(v)) return v.map(stripAt);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) if (k !== 'at') o[k] = stripAt(v[k]); return o; }
  return v;
};
const jsonlLines = (dir, file) => { const f = path.join(dir, file); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []; };

// ════════════════════════════════════════════════════════════════════════
// ① 服务器账本
// ════════════════════════════════════════════════════════════════════════
async function partPg() {
  console.log('\n═══ verify-feedback-ledger · 老师反馈台账入库（D0）═══\n');
  console.log('① 服务器账本（pglite）· 两租户同 notebookId');
  const pg = require(path.join(ROOT, 'src/main/database/pg/client.js'));
  const A = 'YK-FB-A'; const B = 'YK-FB-B';
  const [nbA, nbB] = await twinNotebooks(A, B, 1790000000123);
  ok(nbA === nbB && nbA === 1790000000123, `两租户各一门课，notebookId 相同（${nbA}）`);
  await seedDesign(A, nbA); await seedDesign(B, nbB);
  const exists = async () => Boolean((await pg.query("SELECT to_regclass('teacher_feedback') IS NOT NULL AS ok", [])).rows[0].ok);

  const rA0 = await call(A, 'v2:reviewStageBatch', { notebookId: nbA, stage: 'design' });
  const rB0 = await call(B, 'v2:reviewStageBatch', { notebookId: nbB, stage: 'design' });
  const itemA0 = rA0.success && rA0.data.items.find((i) => i.lessonNumber === 1);
  const itemB0 = rB0.success && rB0.data.items.find((i) => i.lessonNumber === 1);
  const finding = itemA0 && (itemA0.findings || []).find((f) => f.code);
  ok(rA0.success && rB0.success && finding && itemB0 && itemB0.findings.some((f) => f.code === finding.code) && Array.isArray(rA0.data.rejects) && rA0.data.rejects.length === 0,
    `复核第 1 节：两租户都挑出同一条问题（${finding && finding.code}），rejects 为空`);
  ok(!(await exists()), '只读复核：没记过反馈 → 不建表、不查表（teacher_feedback 还不存在）');
  const ledgerEmpty = await call(A, 'v2:getRejectLedger', {});
  ok(ledgerEmpty.success && JSON.stringify(ledgerEmpty.data) === JSON.stringify({ records: [], stats: null }), 'getRejectLedger：一条都没记过 → { records: [], stats: null }（与旧"文件不存在"同形）');

  // 忽略：A 校忽略这条 → A 的复核里消失，B 的照报
  const ig = await call(A, 'v2:reviewIgnoreFinding', { notebookId: nbA, stage: 'design', lessonNumber: 1, code: finding.code, detail: finding.detail || '门禁：误报' });
  ok(ig.success && JSON.stringify(Object.keys(ig.data)) === JSON.stringify(['at', 'notebookId', 'stage', 'lessonNumber', 'code', 'detail']) && await exists(), 'reviewIgnoreFinding：返回旧记录形状（at / notebookId / stage / lessonNumber / code / detail）；首次写入才建表');
  const rA1 = await call(A, 'v2:reviewStageBatch', { notebookId: nbA, stage: 'design' });
  const rB1 = await call(B, 'v2:reviewStageBatch', { notebookId: nbB, stage: 'design' });
  const iA1 = rA1.data.items.find((i) => i.lessonNumber === 1); const iB1 = rB1.data.items.find((i) => i.lessonNumber === 1);
  ok(!iA1.findings.some((f) => f.code === finding.code) && iA1.ignoredCount >= 1 && iB1.findings.some((f) => f.code === finding.code) && !iB1.ignoredCount,
    `A 校忽略 ${finding.code} → A 的复核里剔除（ignoredCount=${iA1.ignoredCount}）；B 校同 notebookId 的同一条照报（改动前会被 A 的忽略一起藏掉）`);

  // 不满意：A 两条、B 一条
  const rj1 = await call(A, 'v2:rejectArtifact', { notebookId: nbA, stage: 'design', lessonNumber: 1, artifactId: 11, machineStatus: 'ok', reasons: ['case-too-generic', 'bogus-code'], note: '案例太泛' });
  const rj2 = await call(A, 'v2:rejectArtifact', { notebookId: nbA, stage: 'design', lessonNumber: 1, artifactId: 11, machineStatus: 'warn', reasons: ['case-too-generic'], note: '' });
  const rjB = await call(B, 'v2:rejectArtifact', { notebookId: nbB, stage: 'design', lessonNumber: 1, artifactId: 22, machineStatus: 'ok', reasons: ['practice-unclear'], note: 'B 校' });
  ok(rj1.success && JSON.stringify(Object.keys(rj1.data)) === JSON.stringify(['escalate', 'totalRejects', 'machineMissed']) && rj2.data.totalRejects === 2 && rj2.data.machineMissed === 1
    && JSON.stringify(rj2.data.escalate) === JSON.stringify([{ reason: 'case-too-generic', count: 2, action: 'rubric-candidate' }]) && rjB.data.totalRejects === 1,
    'rejectArtifact：返回形状不变（escalate / totalRejects / machineMissed）；累计只数本租户（A 2 条、B 1 条），非法原因码被滤掉');
  const bad = await call(A, 'v2:rejectArtifact', { stage: 'design' });
  const badIg = await call(A, 'v2:reviewIgnoreFinding', { notebookId: nbA, stage: 'design' });
  ok(bad.success === false && bad.error === '缺 notebookId / stage' && badIg.success === false && badIg.error === '缺 notebookId / stage / code', '缺参数：错误文案与改动前逐字相同');

  const lA = await call(A, 'v2:getRejectLedger', {});
  const lB = await call(B, 'v2:getRejectLedger', {});
  const REC_KEYS = ['at', 'notebookId', 'stage', 'lessonNumber', 'artifactId', 'machineStatus', 'reasons', 'note'];
  ok(lA.success && JSON.stringify(Object.keys(lA.data)) === JSON.stringify(['records', 'stats']) && JSON.stringify(Object.keys(lA.data.stats)) === JSON.stringify(['total', 'byReason', 'machineOkButRejected', 'missRate'])
    && lA.data.records.every((r) => JSON.stringify(Object.keys(r)) === JSON.stringify(REC_KEYS)),
    'getRejectLedger 形状不变：data{records, stats{total, byReason, machineOkButRejected, missRate}}，每条记录键与键序同旧 JSONL');
  ok(lA.data.stats.total === 2 && lA.data.stats.byReason['case-too-generic'] === 2 && lA.data.stats.machineOkButRejected === 1 && lA.data.stats.missRate === 50
    && lB.data.stats.total === 1 && lB.data.records[0].note === 'B 校' && !lA.data.records.some((r) => r.note === 'B 校'),
    `统计按租户：A total=${lA.data.stats.total} missRate=${lA.data.stats.missRate}%，B total=${lB.data.stats.total}；A 看不到 B 的记录`);
  const rA2 = await call(A, 'v2:reviewStageBatch', { notebookId: nbA, stage: 'design' });
  const rB2 = await call(B, 'v2:reviewStageBatch', { notebookId: nbB, stage: 'design' });
  ok(rA2.data.rejects.length === 2 && rB2.data.rejects.length === 1 && rB2.data.rejects[0].note === 'B 校', '复核附带的 rejects 按租户：A 2 条 / B 1 条');

  // 库行还原 == 双写 JSONL 行（逐字）
  const jr = jsonlLines(JDIR, 'reject-ledger.jsonl').map((l) => JSON.parse(l));
  const ji = jsonlLines(JDIR, 'review-ignore-ledger.jsonl').map((l) => JSON.parse(l));
  ok(jr.length === 3 && ji.length === 1 && JSON.stringify(jr.filter((r) => r.notebookId === nbA && r.note !== 'B 校')) === JSON.stringify(lA.data.records) && JSON.stringify(ji[0]) === JSON.stringify(ig.data),
    `JSONL 双写生效（reject ${jr.length} 行 / ignore ${ji.length} 行）；库里还原出的记录与 JSONL 那一行逐字相等（含 at）`);
  const dossier = require(path.join(ROOT, 'src/main/services/report-dossier.service.js'));
  const dl = typeof dossier._internal === 'object' && dossier._internal.readLedgers ? dossier._internal.readLedgers(nbA) : null;
  const dsrc = read('src/main/services/report-dossier.service.js');
  ok(/teacher-feedback-store\.service'\)\.jsonlDir\(\)/.test(dsrc) && (dl === null || (dl.rejected === 3 && dl.ignored === 1)),
    `report-dossier 过程留痕计数仍读 JSONL（目录与存取模块同一处${dl ? `；本 notebookId 计数 rejected=${dl.rejected} ignored=${dl.ignored}` : ''}）`);
  const nA = await ctx.runAs({ userId: A }, () => db(A).getNotebookById(nbA));
  const nB = await ctx.runAs({ userId: B }, () => db(B).getNotebookById(nbB));
  ok(nA.hasTeacherFeedback === true && nB.hasTeacherFeedback === true, '两门课都记过反馈 → 各自课程带标记 hasTeacherFeedback');
  const rows = (await pg.query('SELECT tenant, kind, count(*)::int AS n FROM teacher_feedback GROUP BY tenant, kind ORDER BY tenant, kind', [])).rows;
  ok(JSON.stringify(rows) === JSON.stringify([{ tenant: A, kind: 'ignore', n: 1 }, { tenant: A, kind: 'reject', n: 2 }, { tenant: B, kind: 'reject', n: 1 }]), `库里按租户落行：${rows.map((r) => `${r.tenant}/${r.kind}=${r.n}`).join(' · ')}`);
  // steer / sample_edit：只进库，不写 JSONL
  await ctx.runAs({ userId: A }, () => feedback.record('steer', { notebookId: nbA, lessonNumber: 1, stage: 'ppt', reasons: ['case-too-generic'], text: '案例换成本地企业', meta: { flowId: 7 } }));
  const st = await ctx.runAs({ userId: A }, () => feedback.list('steer', { notebookId: nbA }));
  const stB = await ctx.runAs({ userId: B }, () => feedback.list('steer', { notebookId: nbB }));
  ok(st.length === 1 && st[0].text === '案例换成本地企业' && st[0].meta.flowId === 7 && stB.length === 0 && jsonlLines(JDIR, 'reject-ledger.jsonl').length === 3, 'steer 类反馈：只进库（本租户可读、他租户 0 条），不写 JSONL');
  // 第三个租户：没标记 → 复核不查表（表已存在也不查）；同一 notebookId 也看不到别人的记录
  const C = 'YK-FB-C';
  const realNow = Date.now; Date.now = () => 1790000000123;
  let nbC; try { nbC = Number((await ctx.runAs({ userId: C }, () => db(C).createNotebook({ name: '台账课 C', totalHours: 4 }))).id); } finally { Date.now = realNow; }
  await seedDesign(C, nbC);
  const rC = await call(C, 'v2:reviewStageBatch', { notebookId: nbC, stage: 'design' });
  ok(nbC === nbA && rC.success && rC.data.rejects.length === 0 && rC.data.items[0].findings.some((f) => f.code === finding.code), '第三个租户同 notebookId：rejects 为空、A 忽略的问题照报');

  // 存量迁移：部署前的 JSONL → 库（按 notebookId 找唯一拥有它的租户；多租户同 id / 找不到 → 跳过；幂等；不重复追加 JSONL）
  const { importFeedbackJsonl } = require(path.join(ROOT, 'scripts/deploy/import-feedback-jsonl.js'));
  const nbOnlyA = Number((await ctx.runAs({ userId: A }, () => db(A).createNotebook({ name: '存量课', totalHours: 4 }))).id);
  await seedDesign(A, nbOnlyA);
  const OLD = tmp('yuke-feedback-old-');
  const oldRej = { at: '2026-09-01T01:02:03.456Z', notebookId: nbOnlyA, stage: 'design', lessonNumber: 1, artifactId: 0, machineStatus: 'ok', reasons: ['other'], note: '部署前的不满意' };
  const oldIg = { at: '2026-09-01T01:02:04.000Z', notebookId: nbOnlyA, stage: 'design', lessonNumber: 1, code: finding.code, detail: '部署前的忽略' };
  fs.writeFileSync(path.join(OLD, 'reject-ledger.jsonl'), [oldRej, { ...oldRej, notebookId: nbA, note: '多租户同 id' }, { ...oldRej, notebookId: 42, note: '找不到课' }].map((x) => JSON.stringify(x)).join('\n') + '\n');
  fs.writeFileSync(path.join(OLD, 'review-ignore-ledger.jsonl'), JSON.stringify(oldIg) + '\n');
  const before = (await ctx.runAs({ userId: A }, () => feedback.list('reject', { notebookId: nbOnlyA }))).length;
  const quietLog = () => {};
  const dry = await importFeedbackJsonl({ dir: OLD, log: quietLog });
  const midCount = (await ctx.runAs({ userId: A }, () => feedback.list('reject', { notebookId: nbOnlyA }))).length;
  const app1 = await importFeedbackJsonl({ apply: true, dir: OLD, log: quietLog });
  const app2 = await importFeedbackJsonl({ apply: true, dir: OLD, log: quietLog });
  process.env.YUKE_FEEDBACK_JSONL_DIR = JDIR;
  const rOld = await call(A, 'v2:reviewStageBatch', { notebookId: nbOnlyA, stage: 'design' });
  const lOld = await call(A, 'v2:getRejectLedger', {});
  ok(dry.imported === 2 && dry.ambiguous.length === 1 && dry.noOwner.length === 1 && before === 0 && midCount === 0 && app1.imported === 2 && app1.marked === 1 && app2.imported === 0 && app2.duplicate === 2
    && rOld.data.rejects.length === 1 && rOld.data.rejects[0].note === '部署前的不满意' && rOld.data.rejects[0].at === oldRej.at && !rOld.data.items[0].findings.some((f) => f.code === finding.code) && lOld.data.records.some((x) => x.note === '部署前的不满意')
    && jsonlLines(OLD, 'reject-ledger.jsonl').length === 3 && jsonlLines(JDIR, 'reject-ledger.jsonl').length === 3,
  `存量迁移 import-feedback-jsonl：演练不写库；--apply 导入 ${app1.imported} 条（多租户同 id ${app1.ambiguous.length} / 找不到课 ${app1.noOwner.length} 跳过）、打课程标记；再跑 0 条（幂等）；导入后旧忽略生效、旧不满意可读；JSONL 一行未加`);
  try { fs.rmSync(OLD, { recursive: true, force: true }); } catch (_) { /* ignore */ }

  // ── 2026-09-30 部署准备：启动自动导入 autoImport（server.js listen 后调；免 ssh 跑脚本）──
  //   幂等两层：数据目录回执 feedback-jsonl-import.json 记 JSONL 指纹（没变整趟跳过）+ 逐条按内容去重（跑两次条数不变）；失败不抛、只回执
  const { autoImport, lastImport, MARK_NAME } = require(path.join(ROOT, 'scripts/deploy/import-feedback-jsonl.js'));
  const nbAuto = Number((await ctx.runAs({ userId: A }, () => db(A).createNotebook({ name: '自动导入课', totalHours: 4 }))).id);
  await seedDesign(A, nbAuto);
  const AUTO = tmp('yuke-feedback-auto-');
  const MARKD = tmp('yuke-feedback-mark-');
  const autoRej = { at: '2026-09-02T01:02:03.456Z', notebookId: nbAuto, stage: 'design', lessonNumber: 1, artifactId: 0, machineStatus: 'ok', reasons: ['other'], note: '自动导入的不满意' };
  const autoIg = { at: '2026-09-02T01:02:04.000Z', notebookId: nbAuto, stage: 'design', lessonNumber: 1, code: finding.code, detail: '自动导入的忽略' };
  fs.writeFileSync(path.join(AUTO, 'reject-ledger.jsonl'), JSON.stringify(autoRej) + '\n');
  fs.writeFileSync(path.join(AUTO, 'review-ignore-ledger.jsonl'), JSON.stringify(autoIg) + '\n');
  process.env.YUKE_FEEDBACK_JSONL_DIR = AUTO;
  const cntAuto = async () => (await ctx.runAs({ userId: A }, () => feedback.list('reject', { notebookId: nbAuto }))).length + (await ctx.runAs({ userId: A }, () => feedback.list('ignore', { notebookId: nbAuto }))).length;
  const a1 = await autoImport({ dataRoot: MARKD, who: 'verify', log: quietLog });
  const c1 = await cntAuto();
  const a2 = await autoImport({ dataRoot: MARKD, who: 'verify', log: quietLog });
  const c2 = await cntAuto();
  const a3 = await autoImport({ dataRoot: MARKD, force: true, who: 'verify', log: quietLog });
  const c3 = await cntAuto();
  const mk1 = lastImport(MARKD);
  ok(a1.ok === true && a1.report.imported === 2 && c1 === 2 && a2.skipped === 'unchanged' && c2 === 2 && a3.ok === true && a3.report.imported === 0 && a3.report.duplicate === 2 && c3 === 2
    && fs.existsSync(path.join(MARKD, MARK_NAME)) && mk1 && mk1.ok === true && mk1.fingerprint === a1.fingerprint && mk1.dir === AUTO,
  `启动自动导入：首次导入 ${a1.report && a1.report.imported} 条；再跑（指纹没变）整趟跳过；强制重跑按内容去重 0 条新增（重复 ${a3.report && a3.report.duplicate}）——三次后库里条数都是 ${c3}；回执记指纹与 JSONL 目录`);
  // 双写追加了新行（部署后老师又点了「不满意」）→ 指纹变 → 只导新的那一条
  fs.appendFileSync(path.join(AUTO, 'reject-ledger.jsonl'), JSON.stringify({ ...autoRej, at: '2026-09-03T00:00:00.000Z', note: '部署后双写的新一条' }) + '\n');
  const a4 = await autoImport({ dataRoot: MARKD, who: 'verify', log: quietLog });
  const c4 = await cntAuto();
  ok(a4.ok === true && !a4.skipped && a4.report.imported === 1 && a4.report.duplicate === 2 && c4 === 3 && lastImport(MARKD).fingerprint === a4.fingerprint && a4.fingerprint !== a1.fingerprint,
    'JSONL 追加一行（双写）→ 指纹变 → 只导新增的 1 条，已导的 2 条按内容去重跳过');
  // 失败只回执、不抛：把 reject-ledger.jsonl 换成目录（读它必失败）
  const BAD = tmp('yuke-feedback-bad-');
  fs.mkdirSync(path.join(BAD, 'reject-ledger.jsonl'));
  process.env.YUKE_FEEDBACK_JSONL_DIR = BAD;
  let threw = null; let aBad = null;
  try { aBad = await autoImport({ dataRoot: MARKD, who: 'verify', log: quietLog }); } catch (e) { threw = e; }
  const mkBad = lastImport(MARKD);
  process.env.YUKE_FEEDBACK_JSONL_DIR = AUTO;
  const aAfter = await autoImport({ dataRoot: MARKD, who: 'verify', log: quietLog });
  ok(!threw && aBad && aBad.ok === false && /EISDIR|illegal operation|directory/i.test(aBad.error || '') && mkBad.ok === false && !mkBad.fingerprint && aAfter.ok === true && !aAfter.skipped && (await cntAuto()) === 3,
    `导入失败（${String(aBad && aBad.error || '').slice(0, 40)}）→ 不抛异常、回执记 ok:false 且不记指纹（下次启动会再试）；恢复后再跑成功、条数不变`);
  process.env.YUKE_FEEDBACK_JSONL_DIR = JDIR;
  // 真起 server.js：导入失败不阻断启动（healthz 照通、回执 ok:false、日志只告警）；JSON 账本模式不导入
  const bootProbe = async (extraEnv) => {
    const port = 9100 + Math.floor(Math.random() * 600);
    const bdata = tmp('yuke-feedback-boot-');
    const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], { env: { ...process.env, YUKE_DATA_ROOT: bdata, YUKE_PORT: String(port), YUKE_ADMIN_CODES: 'YK-FB-ADMIN', YUKE_FEEDBACK_AUTOIMPORT_DELAY_MS: '1', ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
    let hz = null; const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      try { hz = await fetch(`http://127.0.0.1:${port}/yuke/healthz`).then((r) => r.json()); if (hz && hz.ok) break; } catch (_) { /* not yet */ }
      await new Promise((r) => setTimeout(r, 400));
    }
    let mark = null; const t1 = Date.now();
    while (Date.now() - t1 < 8000) { mark = lastImport(bdata); if (mark) break; await new Promise((r) => setTimeout(r, 200)); }
    await new Promise((r) => setTimeout(r, 300));
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(bdata, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    return { hz, mark, logs };
  };
  const bFail = await bootProbe({ YUKE_PG_URL: 'pglite://memory', YUKE_FEEDBACK_JSONL_DIR: BAD });
  ok(bFail.hz && bFail.hz.ok === true && bFail.mark && bFail.mark.ok === false && bFail.mark.by === 'boot' && /启动自动导入失败（不影响服务）/.test(bFail.logs),
    '真起 server.js、导入必失败：healthz 照通（ok）、回执 ok:false（by boot）、日志只告警——失败不阻断启动');
  const bJson = await bootProbe({ YUKE_PG_URL: '', YUKE_FEEDBACK_JSONL_DIR: AUTO });
  ok(bJson.hz && bJson.hz.ok === true && bJson.hz.db === 'json' && bJson.mark === null, 'JSON 账本模式启动：不跑自动导入（本来就读 JSONL），不写回执');
  for (const d of [AUTO, MARKD, BAD]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
}

// ════════════════════════════════════════════════════════════════════════
// ② JSON 账本：新 handler 与冻结的旧 handler 对拍
// ════════════════════════════════════════════════════════════════════════
function loadLegacy(rejectFile, ignoreFile) {
  const src = lf(fs.readFileSync(LEGACY, 'utf8'));
  const sha = crypto.createHash('sha256').update(src).digest('hex');
  let text = src
    .replace("path.join(__dirname, '../../../../.claude/autopilot/reject-ledger.jsonl')", JSON.stringify(rejectFile))
    .replace("path.join(__dirname, '../../../../.claude/autopilot/review-ignore-ledger.jsonl')", JSON.stringify(ignoreFile));
  const real = path.join(ROOT, 'src/main/ipc/v2/review.handlers.js');
  const m = new Module(real, module);
  m.filename = real; m.paths = Module._nodeModulePaths(path.dirname(real));
  m._compile(text, real);
  return { mod: m.exports, sha, replaced: !text.includes('.claude/autopilot/') };
}

async function partJson() {
  console.log('② JSON 账本（子进程，无 YUKE_PG_URL）· 新 handler 与冻结的旧 handler 对拍');
  const LDIR = tmp('yuke-feedback-legacy-');
  const legacy = loadLegacy(path.join(LDIR, 'reject-ledger.jsonl'), path.join(LDIR, 'review-ignore-ledger.jsonl'));
  ok(legacy.sha === LEGACY_SHA && legacy.replaced, `旧实现冻结件 sha256 锁定（${legacy.sha.slice(0, 12)}…），台账路径已改到临时目录`);
  const legacyMap = new Map();
  legacy.mod.register({ handle: (ch, fn) => legacyMap.set(ch, fn) }, () => ({ db: shim.dbFor(ctx.currentUserId()) }));
  const T = 'YK-FB-JSON';
  const nb = Number((await ctx.runAs({ userId: T }, () => db(T).createNotebook({ name: 'JSON 台账课', totalHours: 4, minutesPerHour: 45 }))).id);
  await seedDesign(T, nb);
  const first = await call(T, 'v2:reviewStageBatch', { notebookId: nb, stage: 'design' });
  const code = first.data.items[0].findings.find((f) => f.code).code;
  const OPS = [
    ['v2:getRejectLedger', {}],
    ['v2:reviewStageBatch', { notebookId: nb, stage: 'design' }],
    ['v2:rejectArtifact', { notebookId: nb, stage: 'design', lessonNumber: 1, artifactId: 5, machineStatus: 'ok', reasons: ['case-too-generic', 'other', 'zzz'], note: '太泛'.repeat(200) }],
    ['v2:rejectArtifact', { notebookId: nb, stage: 'design', lessonNumber: 1, machineStatus: 'bad', reasons: 'not-array' }],
    ['v2:rejectArtifact', { notebookId: nb, stage: 'ppt', lessonNumber: 2, artifactId: 6, machineStatus: 'ok', reasons: ['case-too-generic', 'practice-unclear'] }],
    ['v2:rejectArtifact', { notebookId: nb, stage: 'design', lessonNumber: 1, artifactId: 5, machineStatus: 'ok', reasons: ['case-too-generic'] }],
    ['v2:rejectArtifact', { stage: 'design' }],
    ['v2:reviewIgnoreFinding', { notebookId: nb, stage: 'design', lessonNumber: 1, code, detail: 'x'.repeat(300) }],
    ['v2:reviewIgnoreFinding', { notebookId: nb, stage: 'design' }],
    ['v2:reviewIgnoreFinding', { notebookId: nb, stage: 'ppt', lessonNumber: 3, code: 'INV9-coverage' }],
    ['v2:reviewStageBatch', { notebookId: nb, stage: 'design' }],
    ['v2:reviewStageBatch', { notebookId: nb, stage: 'ppt' }],
    ['v2:getRejectLedger', {}],
  ];
  const diffs = [];
  for (const [ch, payload] of OPS) {
    const a = stripAt(await call(T, ch, payload, legacyMap));
    const b = stripAt(await call(T, ch, payload));
    if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`${ch} ${JSON.stringify(payload).slice(0, 60)} → 旧 ${JSON.stringify(a).slice(0, 160)} / 新 ${JSON.stringify(b).slice(0, 160)}`);
  }
  ok(diffs.length === 0, `${OPS.length} 步操作（空台账 / 复核 / 不满意 ×5 含非法原因与缺参 / 忽略 ×3 / 复核 ×2 / 读台账）新旧返回值逐项相等（去掉 at）${diffs.length ? '\n      ' + diffs.join('\n      ') : ''}`);
  const same = ['reject-ledger.jsonl', 'review-ignore-ledger.jsonl'].map((f) => {
    const a = jsonlLines(LDIR, f).map((l) => JSON.stringify(stripAt(JSON.parse(l))));
    const b = jsonlLines(JDIR, f).map((l) => JSON.stringify(stripAt(JSON.parse(l))));
    return { f, n: a.length, eq: a.length > 0 && JSON.stringify(a) === JSON.stringify(b) };
  });
  ok(same.every((x) => x.eq), `JSONL 台账内容新旧逐行相等（去掉 at）：${same.map((x) => `${x.f} ${x.n} 行`).join(' · ')}`);
  const nbAfter = await ctx.runAs({ userId: T }, () => db(T).getNotebookById(nb));
  ok(!('hasTeacherFeedback' in nbAfter) && !feedback.pgOn(), 'JSON 账本不打课程标记、不碰库（与改动前一致）');
  try { fs.rmSync(LDIR, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}

// ════════════════════════════════════════════════════════════════════════
// ③ 接线
// ════════════════════════════════════════════════════════════════════════
function partWiring() {
  console.log('\n③ 接线');
  const h = read('src/main/ipc/v2/review.handlers.js');
  ok(!/\.claude\/autopilot/.test(h) && !/appendFileSync|readFileSync\(LEDGER|IGNORE_LEDGER/.test(h) && /require\('\.\.\/\.\.\/services\/teacher-feedback-store\.service'\)/.test(h)
    && ['v2:reviewStageBatch', 'v2:rejectArtifact', 'v2:reviewIgnoreFinding', 'v2:getRejectLedger'].every((c) => h.includes(`ipcMain.handle('${c}'`)),
  'review.handlers 不再直接读写 .claude/autopilot（只经 teacher-feedback-store）；四个通道名不变');
  const srcHits = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(js|jsx)$/.test(f.name) && /reject-ledger\.jsonl|review-ignore-ledger\.jsonl/.test(fs.readFileSync(p, 'utf8'))) srcHits.push(path.relative(ROOT, p).replace(/\\/g, '/')); } };
  walk(path.join(ROOT, 'src'));
  ok(JSON.stringify(srcHits) === JSON.stringify(['src/main/services/report-dossier.service.js', 'src/main/services/teacher-feedback-store.service.js']), `src 里提到两本 JSONL 文件名的只有存取模块与 report-dossier（计数）：${srcHits.join('、')}`);
  ok(!/teacher_feedback/.test(read('src/main/database/pg/schema.sql')) && /CREATE TABLE IF NOT EXISTS teacher_feedback/.test(read('src/main/database/pg/schema-teacher-feedback.sql')), 'DDL 在 schema-teacher-feedback.sql（按需建表），schema.sql 一字未加');
  const gate = JSON.parse(read('package.json')).scripts['verify:gate'] || '';
  ok(/verify-feedback-ledger\.js/.test(gate) && /verify-feedback-ledger\.js/.test(JSON.parse(read('package.json')).scripts['verify:feedback-ledger'] || ''), '进 verify:gate，另设 npm run verify:feedback-ledger');
}

(async () => {
  if (JSON_MODE) {
    await partJson();
    console.log(`@@JSON ${pass} ${fail}`);
    process.exit(fail ? 1 : 0);
  }
  await partPg();
  console.log('');
  const r = spawnSync(process.execPath, [__filename, '--json-mode'], { cwd: ROOT, encoding: 'utf8', timeout: 300000, env: { ...process.env, YUKE_PG_URL: '' } });
  const out = String(r.stdout || '');
  process.stdout.write(out.split('\n').filter((l) => !/^@@JSON/.test(l)).join('\n'));
  const m = /@@JSON (\d+) (\d+)/.exec(out);
  if (m) { pass += Number(m[1]); fail += Number(m[2]); } else { ok(false, `JSON 子进程没跑完（退出码 ${r.status}）：${String(r.stderr || '').slice(-600)}`); }
  partWiring();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(JDIR, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { unmute(); console.error(e && e.stack || e); process.exit(1); });
