#!/usr/bin/env node
'use strict';
/**
 * verify-run-events.js — 服务端托管化第一批门禁（2026-09-27）：先修四处 + 运行事件日志
 *
 *   P0-1 Worker 时限表每个键都是已注册通道（原来 'v2:autopathRun' 拼错 → 目标直达 25 分钟就被判超时失败）
 *   P0-2/3 job-store.latest：按通道 / 在跑一条 SQL 取最新一张，整行带 payload（原来只扫最新 30 张、payload 为空）
 *   P0-4 批量守护按 种类 + 环节 分键（讲稿批量与配图批量不再互相覆盖）；旧单键记录能迁过来
 *   ③ run_events：写入 / 按运行单增量读 / 租户隔离 / 大 payload 截断 / 90 天清理；boot.runEvent、/api/runs/:id/events、
 *     trace 带 jobId/runId、目标直达写经过、任务台「经过」
 *
 * 零外部依赖：pglite 内存库，不调 AI。
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
const runEvents = require(path.join(ROOT, 'src/main/jobs/run-events.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : (d.name.endsWith('.js') ? [path.join(dir, d.name)] : [])));
// ESM 零 import 的小模块：去掉 export 后当普通脚本求值
const evalEsm = (rel, names, prelude = '') => new Function(prelude + read(rel).replace(/^export (const|function|let) /gm, '$1 ') + `;return { ${names.join(', ')} };`)();

(async () => {
  console.log('\n═══ verify-run-events · 先修四处 + 运行事件日志 ═══\n');
  await client.ensureSchema();

  // ── P0-1 时限表 ────────────────────────────────────────────────
  const { CHANNEL_MAX_MIN } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
  const registered = new Set();
  for (const f of walk(path.join(ROOT, 'src/main'))) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)) registered.add(m[1]);
    for (const m of t.matchAll(/const [A-Z_]*CHANNEL[A-Z_]* = '([a-z0-9]+:[A-Za-z0-9]+)'/g)) registered.add(m[1]);
  }
  const badKeys = Object.keys(CHANNEL_MAX_MIN).filter((k) => !registered.has(k));
  ok(badKeys.length === 0, `P0-1 Worker 时限表每个键都是已注册通道（不认识：${badKeys.join(', ') || '无'}）`);
  ok(CHANNEL_MAX_MIN['v2:autoPathRun'] === 180 && !('v2:autopathRun' in CHANNEL_MAX_MIN), 'P0-1 目标直达时限 180 分钟生效（通道名拼对）');

  // ── P0-2/3 latest ──────────────────────────────────────────────
  const T = 'TL';
  const target = (await store.enqueue({ tenant: T, channel: 'v2:autoPathRun', payload: { notebookId: 5, target: 'lecture' }, scope: { notebookId: 5, lessonNumber: null } })).job;
  for (let i = 0; i < 40; i++) await store.enqueue({ tenant: T, channel: 'v2:generateDesign', payload: { i }, scope: { notebookId: 5, lessonNumber: 1 } });
  const lt = await store.latest({ tenant: T, notebookId: 5, channel: 'v2:autoPathRun', live: true });
  ok(lt && lt.id === target.id && lt.payload && lt.payload.target === 'lecture', 'P0-2/3 本课 40 张别的单之后仍找得到目标直达那张，且带 payload（target=lecture）');
  ok((await store.latest({ tenant: 'OTHER', notebookId: 5, channel: 'v2:autoPathRun' })) === null, 'P0-2 latest 按租户隔离');
  await client.query("UPDATE jobs SET status = 'done' WHERE id = $1", [target.id]);
  ok((await store.latest({ tenant: T, notebookId: 5, channel: 'v2:autoPathRun', live: true })) === null && (await store.latest({ tenant: T, notebookId: 5, channel: 'v2:autoPathRun' })).id === target.id, 'P0-2 live=true 只要排队 / 在跑的；不加 live 取最新一张');
  const bootLatest = require('../src/server/boot').makeJobsApi().latest;
  await store.enqueue({ tenant: '_system', channel: 'v2:microPlannerChat', payload: {message:'本节消息'}, scope: {notebookId:17,lessonNumber:1} });
  for (let i=0;i<31;i++) await store.enqueue({ tenant:'_system', channel:'v2:microPlannerChat', payload:{message:'其他课次'}, scope:{notebookId:17,lessonNumber:2} });
  ok((await bootLatest({notebookId:17, lessonNumber:1, channel:'v2:microPlannerChat'}))?.payload?.message === '本节消息', 'P0-2 boot.latest 跨过其他课次的31张单找到本节对话');

  // ── P0-4 批量守护分键 ─────────────────────────────────────────
  const mem = {};
  const ls = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  global.localStorage = ls; global.document = { visibilityState: 'hidden', addEventListener() {}, removeEventListener() {} }; global.window = { addEventListener() {}, removeEventListener() {} };   // Node 22+ 自带只读 navigator（无 wakeLock），不覆盖
  const bg = evalEsm('src/renderer/src/v2/workbench/batch-guard.js', ['beginBatch', 'pendingBatch', 'clearPending']);
  bg.beginBatch({ notebookId: 9, kind: 'lessons', stage: '讲稿', lessons: [1, 2, 3] });
  bg.beginBatch({ notebookId: 9, kind: 'images', total: 30 });
  const a = bg.pendingBatch(9, { kind: 'lessons', stage: '讲稿' }); const b = bg.pendingBatch(9, { kind: 'images' });
  ok(a && a.lessons.length === 3 && b && b.total === 30, 'P0-4 讲稿批量与配图批量的续跑记录互不覆盖');
  bg.clearPending(9, { kind: 'images' });
  ok(bg.pendingBatch(9, { kind: 'lessons', stage: '讲稿' }) && !bg.pendingBatch(9, { kind: 'images' }), 'P0-4 清一种不影响另一种');
  mem['yuke:batch-pending:8'] = JSON.stringify({ notebookId: 8, kind: 'images', total: 5, startedAt: Date.now() });
  ok(bg.pendingBatch(8, { kind: 'images' }) && !('yuke:batch-pending:8' in mem), 'P0-4 旧版单键记录能认出并迁到新键');
  ok(/clearPending\(notebookId, \{ kind: 'lessons', stage: stageLabel \}\)/.test(read('src/renderer/src/v2/BatchLessonPanel.jsx')) && /clearPending\(selectedNotebookId, \{ kind: 'images' \}\)/.test(read('src/renderer/src/v2/PptStage.jsx')), 'P0-4 两处调用方按种类清');

  // ── ③ run_events 行为 ─────────────────────────────────────────
  const run = (await store.enqueue({ tenant: 'TA', channel: 'v2:autoPathRun', payload: { notebookId: 3 }, scope: { notebookId: 3, lessonNumber: null } })).job;
  const e1 = await runEvents.append({ runId: run.id, jobId: run.id, tenant: 'TA', notebookId: 3, type: 'started', payload: { target: 'ppt' } });
  await runEvents.append({ runId: run.id, jobId: run.id, tenant: 'TA', notebookId: 3, lessonNumber: 2, type: 'step', payload: { stage: 'design', ok: false, error: '复核未过（warn），留给老师' } });
  await runEvents.append({ runId: run.id, tenant: 'TA', type: 'note', payload: { text: 'x'.repeat(9000) } });
  const all = await runEvents.list(run.id, 'TA');
  ok(all.length === 3 && all[0].type === 'started' && all[1].lessonNumber === 2 && all[1].payload.error.includes('复核未过'), '③ 写入后按运行单顺序读回（带节次与摘要）');
  ok(all[2].payload._truncated === true && all[2].payload.head.length <= runEvents.MAX_PAYLOAD_CHARS, '③ 大 payload 截断为摘要（不把全文塞进日志）');
  ok((await runEvents.list(run.id, 'TA', { afterSeq: e1.seq })).length === 2, '③ afterSeq 增量拉');
  ok((await runEvents.list(run.id, 'TB')).length === 0, '③ 按租户隔离（别的账号看不到）');
  ok((await runEvents.append({ runId: 0, tenant: 'TA', type: 'x' })) === null && (await runEvents.append({ runId: run.id, tenant: '', type: 'x' })) === null, '③ 缺运行单号 / 租户的不写');
  await client.query("UPDATE run_events SET created_at = now() - interval '100 days' WHERE seq = $1", [e1.seq]);
  const pruned = await runEvents.prune(90);
  ok(pruned === 1 && (await runEvents.list(run.id, 'TA')).length === 2, '③ 超过 90 天的事件被清理，其余保留');

  // ── ③ 接线 ────────────────────────────────────────────────────
  const boot = read('src/server/boot.js');
  ok(/runEvent: \(\{ type, payload = null, lessonNumber = null, runId = null \} = \{\}\) =>/.test(boot) && /runEvents\.append\(\{ runId: runId \|\| sc\.runId \|\| j\.id, jobId: j\.id/.test(boot) && /记录失败（不影响生成）/.test(boot), '③ boot.__yukeJobs.runEvent：在单里跑的代码记事件，写不进去不影响生成');
  const srv = read('src/server/server.js');
  ok(/p\.startsWith\('\/api\/runs\/'\)/.test(srv) && /jobStore\.get\(Number\(m\[1\]\), sess\.userId\)/.test(srv) && /runEvents\.list\(run\.id, sess\.userId, \{ afterSeq: after \}\)/.test(srv), '③ /api/runs/:id/events 先按租户确认单是自己的，再读事件');
  ok(/runEvents\.prune\(\)/.test(srv) && /runPruneAt > 86400000/.test(srv), '③ API 进程每天清一次过期事件');
  ok(/CREATE TABLE IF NOT EXISTS run_events/.test(read('src/main/database/pg/schema.sql')), '③ run_events 表进 schema（CREATE IF NOT EXISTS，老库自动补）');
  ok(/jobId: scope\.jobId \|\| null,\s*\n\s*runId: scope\.runId \|\| scope\.jobId \|\| null,/.test(read('src/main/api/trace.js')), '③ trace 每条 AI 调用带 jobId / runId（从事件能点到那次调用）');
  const ap = read('src/main/ipc/v2/autopath.handlers.js');
  ok(/runEv\('started'/.test(ap) && /runEv\('step', o,/.test(ap) && /runEv\('finished'/.test(ap), '③ 目标直达把开始 / 每一步 / 结束写进经过');
  const view = evalEsm('src/renderer/src/v2/workbench/run-events-view.js', ['describeRunEvent', 'runEventLevel', 'RUN_CHANNELS']);
  ok(view.describeRunEvent({ type: 'step', lessonNumber: 2, payload: { stage: 'design', ok: false, error: '复核未过' } }) === '第 2 节 教学设计：没成功——复核未过' && view.runEventLevel({ type: 'lesson.fail', payload: {} }) === 'bad', '③ 经过翻成人话（第 2 节 教学设计：没成功——复核未过）');
  ok(view.RUN_CHANNELS.includes('v2:autoPathRun') && view.RUN_CHANNELS.includes('v2:batchRun') && view.RUN_CHANNELS.includes('v2:imageBatchRun'), '③ 三种运行单都能看经过');
  const tc = read('src/renderer/src/v2/workbench/TaskConsole.jsx');
  ok(/function RunEvents\(\{ jobId, live \}\)/.test(tc) && /\/api\/runs\/\$\{jobId\}\/events\?after=/.test(tc) && /data-testid="wb-run-toggle"/.test(tc) && /RUN_CHANNELS\.includes\(j\.channel\)/.test(tc), '③ 任务台运行单行有「经过」按钮，在跑时每 5 秒增量拉');
  ok(/'verify-run-events'|verify-run-events\.js/.test(read('package.json').split('"verify:gate"')[1] || ''), '本门禁已串进 verify:gate');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { await client.closeAll(); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
