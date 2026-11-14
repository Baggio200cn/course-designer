#!/usr/bin/env node
'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ops = require('./deploy/nightly-ops');
const ledger = require('./deploy/nightly-ledger');
const { advance } = require('./deploy/repair-workflow');
const { expectedRejection, imageEvidence, runEval } = require('./deploy/nightly-eval');
const { install } = require('./evals/nightly-budget');
const { transitions } = require('./evals/nightly');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-nightly-gate-'));
let passed = 0;
async function test(name, fn) { await fn(); console.log(`✓ ${name}`); passed++; }
(async () => {
  try {
    await test('暂停保护覆盖独立评测入口，旧本机入口在读凭据前退出', () => {
      const { spawnSync } = require('child_process');
      const paused = path.join(tmp, 'paused'); fs.mkdirSync(paused);
      fs.writeFileSync(path.join(paused, 'nightly-paused.flag'), 'user-request');
      const r = spawnSync(process.execPath, [path.join(__dirname, 'evals/nightly.js')], {
        env: { ...process.env, YUKE_DATA_ROOT: paused, EVAL_NIGHTLY_RUNS_ROOT: path.join(paused, 'runs') }, encoding: 'utf8', timeout: 10000,
      });
      assert.equal(r.status, 1); assert.match(r.stderr, /暂停/); assert.equal(fs.existsSync(path.join(paused, 'runs')), false);
      const platformRuns = path.join(paused, 'invalid-runs-root');
      fs.writeFileSync(platformRuns, '');
      const runPlatform = () => spawnSync(process.execPath, [path.join(__dirname, 'evals/nightly.js')], {
        env: { ...process.env, YUKE_PLATFORM_NIGHTLY: '1', YUKE_DATA_ROOT: paused, EVAL_NIGHTLY_RUNS_ROOT: platformRuns },
        encoding: 'utf8', timeout: 10000,
      });
      const legacyOnly = runPlatform();
      assert.equal(legacyOnly.status, 1);
      assert.match(legacyOnly.stderr, /预检未通过|EEXIST|ENOTDIR/);
      fs.writeFileSync(path.join(paused, 'platform-eval-paused.flag'), 'user-request');
      const platformPaused = runPlatform();
      assert.equal(platformPaused.status, 1);
      assert.match(platformPaused.stderr, /暂停/);
      const old = spawnSync(process.execPath, [path.join(__dirname, 'autopilot/gap-engine.js')], { encoding: 'utf8', timeout: 10000 });
      assert.equal(old.status, 2); assert.match(old.stderr, /退役/); assert.equal(old.stdout, '');
    });
    await test('北京时间日期跨UTC边界，日报和昨日窗口一致', () => {
      assert.equal(ops.dayOf(Date.parse('2026-10-16T19:33:41Z')), '2026-10-17');
      assert.equal(ops.dayOf(Date.parse('2026-10-16T15:59:59Z')), '2026-10-16');
    });
    await test('错因拒答不能报通过；真实拒答可以识别', () => {
      assert.equal(expectedRejection('B1', { success: false, error: '其他学校参考模式需先确认三类参考' }), false);
      assert.equal(expectedRejection('B1', { success: false, error: 'v4.2.0 PPT 阶段需要先在『教学设计』阶段完成并确认节课设计。' }), true);
      assert.equal(expectedRejection('B2', { success: false, error: '本笔记本尚未生成任何 PPT。' }), true);
      assert.equal(expectedRejection('B2', { success: false, error: 'HTTP 503' }), false);
    });
    await test('图片按生产返回字段取证，空成功不能通过', () => {
      assert.equal(imageEvidence({ success: true, data: { candidates: [] } }).ok, false);
      assert.deepEqual(imageEvidence({ success: true, data: { page: { imagePath: '/tmp/test.png' }, artifact: { content: { candidateCount: 2 } } } }), { ok: true, count: 2 });
    });
    await test('9题严格区分缺题、跳过、待人工、故障和重复记录', () => {
      const expected = Array.from({ length: 9 }, (_, i) => ({ id: String(i) }));
      const kinds = ['review', 'pending', 'skipped', 'infra', 'instrument'];
      const rows = kinds.map((kind, i) => ({ id: String(i), kind, hardFails: [] }));
      rows.push({ id: '5', kind: 'scored', hardFails: ['P-x'], deliverable: false }, { id: '6', kind: 'scored', hardFails: [], deliverable: true });
      const c = ops.coverage(rows, expected);
      assert.equal(c.counts.missing, 2); assert.equal(c.counts.review, 1); assert.equal(c.counts.failed, 1); assert.equal(c.complete, false);
      assert.equal(ops.coverage([...rows, rows[6]], expected).counts.instrument, 2);
      assert.equal(ops.coverage([{ id: 'a', kind: 'scored', hardFails: [], deliverable: true }], [{ id: 'a' }], [{ name: 'judge', status: null, signal: 'SIGKILL' }]).complete, false);
    });
    await test('缺卷或待复核不能被记成昨日问题修复', () => {
      const prior = [{ id: 'a', kind: 'scored', hardFails: ['P-x'] }];
      assert.equal(transitions([], prior, '2026-10-17', '2026-10-16').gone.length, 0);
      assert.equal(transitions([{ id: 'a', kind: 'review', hardFails: [] }], prior, '2026-10-17', '2026-10-16').gone.length, 0);
    });
    await test('锁阻止同时运行，旧锁不擅自清理', () => {
      const file = path.join(tmp, 'lock'); const release = ops.lock(file);
      assert.throws(() => ops.lock(file), /EEXIST/); release(); ops.lock(file)();
    });
    await test('两个子阶段共享调用预算，用完后不再发请求', async () => {
      let sent = 0; const config = { file: path.join(tmp, 'budget.json'), deadline: Date.now() + 10000, limit: 2 };
      let restore = install(config, async () => { sent++; return {}; });
      await global.fetch('https://example.invalid/chat/completions'); restore();
      restore = install(config, async () => { sent++; return {}; });
      try { await global.fetch('https://example.invalid/chat/completions'); await assert.rejects(global.fetch('https://example.invalid/chat/completions'), /预算/); assert.equal(sent, 2); }
      finally { restore(); }
    });
    await test('生成用尽阶段预算后仍保留评判额度，总上限和截止时间仍生效', async () => {
      let sent = 0; const config = { file: path.join(tmp, 'phased-budget.json'), deadline: Date.now() + 10000, limit: 3 };
      let restore = install({ ...config, phase: 'generation', phaseLimit: 1 }, async () => { sent++; return {}; });
      try { await global.fetch('https://example.invalid/chat/completions'); await assert.rejects(global.fetch('https://example.invalid/chat/completions'), /generation/); } finally { restore(); }
      restore = install({ ...config, phase: 'judgement', phaseLimit: 2 }, async () => { sent++; return {}; });
      try { await global.fetch('https://example.invalid/chat/completions'); await global.fetch('https://example.invalid/chat/completions'); await assert.rejects(global.fetch('https://example.invalid/chat/completions'), /预算/); } finally { restore(); }
      assert.equal(sent, 3);
      const state = JSON.parse(fs.readFileSync(config.file));
      assert.equal(state.phases.generation.calls, 1); assert.equal(state.phases.judgement.calls, 2);
      restore = install({ file: path.join(tmp, 'expired.json'), deadline: Date.now() - 1, limit: 3 }, async () => { sent++; });
      try { await assert.rejects(global.fetch('https://example.invalid/chat/completions'), /预算/); } finally { restore(); }
      assert.equal(sent, 3);
    });
    await test('旧台账保留原证据，间隔日期不算连续，B1与B2不合并', () => {
      const file = path.join(tmp, 'ledger.json'); ops.writeJson(file, { version: 2, items: { old: { count: 17 } }, runs: [] });
      const l = ledger.loadLedger(file); assert.equal(l.legacy.items.old.count, 17);
      const f = code => ({ section: 'HTTP', code, level: 'block', detail: 'test' });
      ledger.upsertLedger(l, '2026-10-14', [f('B1'), f('B2')], 'a');
      assert.equal(ledger.upsertLedger(l, '2026-10-16', [f('B1')], 'b').stable.length, 0);
      const r = ledger.upsertLedger(l, '2026-10-17', [f('B1')], 'c'); assert.equal(r.stable[0].streak, 2); assert.equal(Object.keys(l.items).length, 2);
      assert.equal(ledger.digestJournal('2026-10-17T01:00:00 x node[123]: ready').restarts, 0);
      fs.writeFileSync(file, '{broken'); assert.throws(() => ledger.loadLedger(file));
    });
    await test('候选汇总保留缺卷与历史问题，不因未出现自动关闭', () => {
      const expected = [{ id: 'a' }];
      const lines = ops.collectOps({ reportsDir: tmp, day: '2026-10-16', version: '4.8.1', findings: [], evalSummary: ops.coverage([], expected) });
      assert(lines.join('\n').includes('不能自动发布'));
      ops.collectOps({ reportsDir: tmp, day: '2026-10-17', version: '4.8.1', findings: [], evalSummary: ops.coverage([{ id: 'a', kind: 'scored', hardFails: [], deliverable: true }], expected) });
      const q = JSON.parse(fs.readFileSync(path.join(tmp, 'ops/repair-queue.json'))); assert.equal(Object.values(q.items)[0].state, 'candidate');
    });
    await test('修复工作流禁止跳过复现、回归或审批证据', () => {
      const item = { state: 'candidate', category: 'instrument' };
      assert.throws(() => advance(item, 'pr', {})); assert.throws(() => advance(item, 'reproduced', {}));
      const r = advance(item, 'reproduced', { reproduction: '使用固定请求复现', classification: '仪器' });
      assert.throws(() => advance(r, 'tested', { checks: [{ exitCode: 1 }] }));
      assert.throws(() => advance({ state: 'pr' }, 'closed', { healthCheck: 'ok' }));
    });
    await test('合成课程准备失败时，全链显式未测而不是产品硬伤', async () => {
      const r = await runEval(async () => ({ status: 503, json: {} }), 'test');
      assert.equal(r.stats.stagesOk, 0); assert(r.stats.instrument.length); assert(r.stats.pending.length); assert.equal(r.stats.findings.length, 0);
    });
    await test('HTTP编排使用当前批量通道，保留讲稿待确认且分开L2级别', async () => {
      const seen = [];
      const data = {
        'notebook:getAll': { data: [] }, 'notebook:create': { data: { id: 1, name: '测试' } },
        'v2:savePptReferences': {}, 'v2:pptReferenceGate': { data: { ok: true } },
        'v2:generatePptPlan': { success: false, error: 'PPT 阶段需要先在教学设计阶段完成并确认节课设计' },
        'v2:quizGenerate': { success: false, error: '尚未生成任何 PPT' },
        'v2:generateSchedule': { data: { schedule: { schedule: [] } } }, 'v2:saveSchedule': { data: { artifactId: 1 } }, 'v2:confirmSchedule': {},
        'v2:getScheduleData': { data: { schedule: { schedule: [{ session: 1, content: '合成主题', week: 1 }] } } },
        'v2:generateDesign': { data: { artifactId: 2 } }, 'v2:confirmDesign': {},
        'v2:getDesignData': { data: { confirmed: true, design: { lessonMeta: { lessonNumber: 1, topic: '合成主题', theoryHours: 1, practiceHours: 1 } } } },
        'v2:reviewStageBatch': { data: { items: [{ findings: [{ code: 'P1', level: 'block' }, { code: 'P2', level: 'warn' }] }] } },
        'v2:pptLessonBatchStep': { data: { ok: true, pages: 4 } },
        'v2:lectureLessonBatchStep': { data: { ok: true, lessonId: 3, awaitingConfirm: true } },
        'v2:quizLessonBatchStep': { data: { ok: true } },
        'v2:generatePptPageCandidates': { data: { page: { imagePath: '/tmp/probe.png' } } },
      };
      const req = async (_method, url, { body }) => {
        const channel = decodeURIComponent(url.split('/').pop()); seen.push(channel);
        assert(data[channel], `未预期的旧通道 ${channel}`);
        assert.equal(body.args[0]?.acknowledgeSkippedReview, undefined);
        assert.equal(body.args[0]?.autoConfirm, undefined);
        return { status: 200, json: { __result: { success: true, ...data[channel] } } };
      };
      const r = await runEval(req, 'test');
      assert.equal(r.stats.stagesOk, 5); assert.equal(r.stats.rejectPass, 2); assert.equal(r.stats.pending.length, 0);
      assert.equal(r.stats.findings.filter(f => f.level === 'block').length, 4);
      assert.equal(r.stats.findings.filter(f => f.level === 'warn').length, 4);
      assert(seen.indexOf('v2:savePptReferences') < seen.indexOf('v2:generatePptPlan'));
      assert.equal(r.stats.instrument.length, 0);
      data['v2:generatePptPlan'] = { success: false, error: 'HTTP 503' };
      data['v2:reviewStageBatch'] = { data: { items: [{ findings: [] }] } };
      data['v2:generatePptPageCandidates'] = { success: false, error: 'network timeout' };
      const faulty = await runEval(req, 'test');
      assert.equal(faulty.level, '🟡', '错因拒答不能标成产品红灯');
      assert(faulty.stats.instrument.includes('B1 拒答原因不匹配'));
      assert(faulty.stats.findings.some(f => f.section === 'HTTP/图片探针'), '图片失败进入候选台账');
    });
    await require('./verify-eval-incident-replay')(test, tmp);
    console.log(`verify-nightly-ops: ${passed} scenarios passed`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
