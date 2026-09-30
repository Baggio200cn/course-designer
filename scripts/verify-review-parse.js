#!/usr/bin/env node
'use strict';
/**
 * verify-review-parse.js — 讲稿 AI 审核「返回无法解析为 JSON」门禁（2026-09-29 课程会话 B2 遗留①）
 *
 * 根因（B2 真跑 trace 坐实）：审核 max_tokens=1200，FDE 有素材的课问题条目多，tokensOut=1200 顶满 →
 *   JSON 在字符串中间截断 → REVIEW_SKIPPED → 讲稿留草稿 → 该节测验 / 作业 / 微课全部受阻。
 * 零 AI、零花钱：用冻结的真跑原文（scripts/e2e/fixtures/review-reply-b2-fde.json，H15 冻结纪律）+ 假客户端验：
 *   ① fixture 冻结（sha256 锁死，防被重跑覆写）；B2 失败那次 tokensOut = 当时预算；新预算足量且真的传给客户端
 *   ② 真跑完整回复 / 围栏+前后缀 / 尾逗号 → 新解析都能解出，且与直解结果逐字段一致
 *   ③ 真跑截断原文（finish_reason=length）→ 判"被截断"，不拿半截结果当审核结论；旧客户端没有 lastMeta 也解析不出
 *   ④ 解析失败只重试审核一次：首次截断 + 重试成功 → reviewed、attempts=2、审核调用恰好 2 次；首次成功只调 1 次
 *   ⑤ 两次都失败 → reviewed=false（REVIEW_SKIPPED 语义），调用恰好 2 次（不是 3 次），skipReason 带原因 + 回复尾巴
 *   ⑥ 缺 score / 非对象 → 解析失败，不当"审核通过"（H10/H11）
 *   ⑦ 链路：两次失败的审核元数据 → 真 v2:lessonConfirm 判 REVIEW_SKIPPED、不落确认 → 批量整节单 ok:false + noRetry，错误信息带诊断片段
 *   ⑧ 广纺织回归红线：审核 system / user prompt 与改动前逐字相同（改动前用 mock 捕获的 sha256）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const RV = require(path.join(ROOT, 'src/main/services/review.service.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const FIXTURE = 'scripts/e2e/fixtures/review-reply-b2-fde.json';
const FIXTURE_SHA = 'c7fb24d0f6df37df582e16e0cb1f22bd7456a9b45f03b6e2487deffd4cc5ea51';
const fxText = read(FIXTURE);
const fx = JSON.parse(fxText);
const COMPLETE = fx.capturedComplete.raw;
const TRUNC = fx.capturedTruncated.raw;
const isReview = (a) => /讲稿质量审核专家/.test(String(a && a.systemPrompt || ''));

/** 假客户端：按序回复；每次记 lastMeta（与 ArkCourseClient._noteResponse 同形） */
function fakeClient(replies) {
  const c = { calls: [], reviewCalls: 0 };
  let k = 0;
  c.chatJson = async (args) => {
    c.calls.push(args);
    if (!isReview(args)) { c.lastMeta = { finishReason: 'stop', tokensOut: 10, maxTokens: args.maxTokens }; return '修订稿'.repeat(10); }
    c.reviewCalls++;
    const r = replies[Math.min(k++, replies.length - 1)];
    c.lastMeta = { finishReason: r.finish || 'stop', tokensIn: 7600, tokensOut: r.tokensOut || 500, reasoningTokens: 0, contentChars: r.text.length, maxTokens: args.maxTokens };
    return r.text;
  };
  return c;
}
const SCRIPT = '各位同学，今天我们动手部署托管智能体。'.repeat(60);
const CTX = { courseName: 'FDE 前置部署工程师实战课', softwareTools: 'Claude Code', referenceContext: '素材：上线清单', totalHours: 2, minutesPerHour: 60 };

(async () => {
  console.log('\n═══ verify-review-parse · 讲稿审核解析容错 + 重试一次 ═══\n');

  // ① fixture 冻结 + 根因 + 预算
  ok(sha(fxText) === FIXTURE_SHA, `① fixture 冻结（sha256 ${sha(fxText).slice(0, 12)}…），被重跑覆写即挂（H15）`);
  const b2 = fx.b2Trace || [];
  const failed = b2.find((t) => t.tokensOut === fx.b2BudgetAtFailure);
  ok(b2.length === 2 && failed && failed.outputChars > 2000 && /"text": "我们之前跑过21个场景，$/.test(failed.outputDigest) && /^\{/.test(failed.outputDigest),
    `① B2 失败那次：tokensOut=${failed && failed.tokensOut} = 当时预算 ${fx.b2BudgetAtFailure}，开头即 {（无围栏），尾巴停在字符串中间 = 截断`);
  const maxSeen = Math.max(...b2.map((t) => t.tokensOut));
  ok(RV.REVIEW_MAX_TOKENS >= 3 * maxSeen, `① 审核预算 ${RV.REVIEW_MAX_TOKENS} ≥ 3 × B2 实测最大 ${maxSeen}`);
  const c0 = fakeClient([{ text: COMPLETE }]);
  await RV.reviewAndRevise({ script: SCRIPT, notebookContext: CTX, aiClient: c0, autoRevise: false });
  ok(c0.calls.length === 1 && c0.calls[0].maxTokens === RV.REVIEW_MAX_TOKENS && c0.calls[0].temperature === 0.1, '① 预算真的传到客户端（温度 0.1 不变）');

  // ② 真跑完整 / 围栏 / 尾逗号
  const base = RV.parseReviewResult(COMPLETE, fx.capturedComplete.meta);
  ok(base.data && Number.isFinite(Number(base.data.score)) && Array.isArray(base.data.issues) && base.data.issues.length > 0, `② 真跑完整回复（finish=stop、${COMPLETE.length} 字）解析成功：score=${base.data && base.data.score}，${base.data && base.data.issues.length} 条问题`);
  const fenced = '好的，以下是审核结果：\n```json\n' + COMPLETE + '\n```\n以上为审核意见。';
  const f1 = RV.parseReviewResult(fenced, { finishReason: 'stop', tokensOut: 600, maxTokens: RV.REVIEW_MAX_TOKENS });
  ok(f1.data && JSON.stringify(f1.data) === JSON.stringify(base.data), '② 围栏 + 前后缀解释文字 → 解出，与直解逐字段一致');
  const lastBrace = COMPLETE.lastIndexOf('}');
  const lastBracket = COMPLETE.lastIndexOf(']');
  const comma = COMPLETE.slice(0, lastBracket) + ',\n  ' + COMPLETE.slice(lastBracket, lastBrace) + ',\n' + COMPLETE.slice(lastBrace);
  let strictFails = false; try { JSON.parse(comma); } catch (_) { strictFails = true; }
  const t1 = RV.parseReviewResult(comma, { finishReason: 'stop', tokensOut: 600, maxTokens: RV.REVIEW_MAX_TOKENS });
  ok(strictFails && t1.data && JSON.stringify(t1.data) === JSON.stringify(base.data), '② 尾逗号（数组尾 + 对象尾，JSON.parse 直接挂）→ 解出，与直解一致');
  const inStr = RV.parseReviewResult('{"score": 6, "issues": [], "summary": "列表写成 [a, b,] 也照原样"}', null);
  ok(inStr.data && inStr.data.summary === '列表写成 [a, b,] 也照原样', '② 字符串里的 ",]" 原样保留（去尾逗号只动字符串外）');

  // ③ 真跑截断原文
  const tr = RV.parseReviewResult(TRUNC, fx.capturedTruncated.meta);
  ok(!tr.data && /被截断/.test(tr.error) && /400\/400/.test(tr.error), `③ 真跑截断原文（finish=length、${TRUNC.length} 字）→ 判「${tr.error}」，不拿半截当结论`);
  const tr2 = RV.parseReviewResult(TRUNC, null);
  ok(!tr2.data && tr2.error, `③ 没有 lastMeta（旧客户端）时截断原文同样解析不出：${tr2.error && tr2.error.slice(0, 40)}…`);

  // ④ 重试一次
  const c1 = fakeClient([{ text: TRUNC, finish: 'length', tokensOut: RV.REVIEW_MAX_TOKENS }, { text: COMPLETE }]);
  const r1 = await RV.reviewAndRevise({ script: SCRIPT, notebookContext: CTX, aiClient: c1, autoRevise: false });
  ok(r1.reviewed === true && r1.attempts === 2 && c1.reviewCalls === 2 && r1.parseFailures.length === 1 && /被截断/.test(r1.parseFailures[0].reason) && r1.score === Number(base.data.score),
    `④ 首次截断 → 只重试审核一次 → 成功：reviewed、attempts=2、审核调用 ${c1.reviewCalls} 次、score=${r1.score}`);
  ok(c1.calls.every((a) => isReview(a)) && c1.calls.every((a) => a.userPrompt === c1.calls[0].userPrompt), '④ 重试的是同一份审核请求（不重生成讲稿、不改 prompt）');
  const c2 = fakeClient([{ text: COMPLETE }]);
  const r2 = await RV.reviewAndRevise({ script: SCRIPT, notebookContext: CTX, aiClient: c2, autoRevise: false });
  ok(r2.reviewed === true && r2.attempts === 1 && c2.reviewCalls === 1 && r2.parseFailures.length === 0, '④ 首次解析成功 → 不重试（审核调用 1 次）');
  const c2b = fakeClient([{ text: fenced }]);
  const r2b = await RV.reviewAndRevise({ script: SCRIPT, notebookContext: CTX, aiClient: c2b, autoRevise: false });
  ok(r2b.reviewed === true && c2b.reviewCalls === 1, '④ 围栏回复首次即解出，不浪费重试');

  // ⑤ 两次都失败
  const c3 = fakeClient([{ text: TRUNC, finish: 'length', tokensOut: RV.REVIEW_MAX_TOKENS }, { text: TRUNC, finish: 'length', tokensOut: RV.REVIEW_MAX_TOKENS }, { text: COMPLETE }]);
  const r3 = await RV.reviewAndRevise({ script: SCRIPT, notebookContext: CTX, aiClient: c3 });
  const tailSnip = TRUNC.replace(/\s+/g, ' ').trim().slice(-20);
  ok(r3.reviewed === false && c3.reviewCalls === 2 && c3.calls.length === 2 && r3.attempts === 2 && r3.revised === null,
    `⑤ 两次都失败 → reviewed=false、审核调用恰好 ${c3.reviewCalls} 次（第 3 条好回复没被取）、不修订`);
  ok(/^审核返回无法解析为 JSON（共 2 次均失败；末次：被截断/.test(r3.skipReason) && r3.skipReason.includes(tailSnip) && r3.skipReason.length <= 230,
    `⑤ skipReason 带原因 + 回复尾巴（${r3.skipReason.length} 字，进批量错误 / run_events 不被 300 字截掉）`);
  ok(r3.parseFailures.length === 2 && r3.parseFailures.every((f) => f.finishReason === 'length' && f.head.length > 0 && f.tail.length > 0 && f.tokensOut === RV.REVIEW_MAX_TOKENS), '⑤ parseFailures 每次都记 finish_reason / token / 回复首尾片段');
  const c4 = fakeClient([{ text: '抱歉，我无法完成审核。' }, { text: '' }]);
  const r4 = await RV.reviewAndRevise({ script: SCRIPT, notebookContext: CTX, aiClient: c4 });
  ok(r4.reviewed === false && c4.reviewCalls === 2 && /空回复/.test(r4.skipReason), '⑤ 无 JSON + 空回复 → 两次都失败，末次原因「空回复」');

  // ⑥ H10/H11：不是合法审核结论就不算审过
  const c5 = fakeClient([{ text: '{"shouldRevise": false, "issues": [], "summary": "看起来不错"}' }, { text: '{"score": "良好", "shouldRevise": false, "issues": []}' }]);
  const r5 = await RV.reviewAndRevise({ script: SCRIPT, notebookContext: CTX, aiClient: c5 });
  ok(r5.reviewed === false && c5.reviewCalls === 2 && r5.parseFailures.every((f) => /缺 score 字段或不是数字/.test(f.reason)), '⑥ 缺 score / score 非数字 → 解析失败 → 未审（旧逻辑会默认 5 分当审过）');
  ok(RV.reviewGate({ reviewSkipped: r3.reviewed === false, reviewSkipReason: r3.skipReason }).gate === 'acknowledge', '⑥ 两次失败的元数据 → reviewGate = acknowledge（不是 pass）');

  // ⑦ 链路：真 v2:lessonConfirm + 真批量整节单（其余打桩，零 AI）
  const lh = read('src/main/ipc/v2/lesson.handlers.js');
  ok(/reviewSkipped: reviewMeta \? reviewMeta\.reviewed === false : true,/.test(lh) && /reviewSkipReason: reviewMeta\?\.skipReason/.test(lh) && /reviewAttempts: reviewMeta\?\.attempts \|\| 0,/.test(lh) && /reviewParseFailures: Array\.isArray\(reviewMeta\?\.parseFailures\)/.test(lh),
    '⑦ 正式稿 qualityMeta：reviewSkipped 由 reviewed===false 推出；带 reviewAttempts / reviewParseFailures');
  ok(/else if \(reviewMeta && reviewMeta\.reviewed === false\) \{[\s\S]{0,200}AI 审核未完成/.test(lh), '⑦ 日志不再把"没审"打成「AI 审核通过：score=0」');
  ok(/const \{ reviewAndRevise \} = require\('\.\.\/\.\.\/services\/review\.service'\);/.test(lh) && /reviewMeta = await reviewAndRevise\(\{/.test(lh), '⑦ 接线：生产正式稿 v2:lessonGenerateFormal 调的就是本服务 reviewAndRevise');
  ok(/parseJudgeJson/.test(read('src/main/services/review.service.js')) && !/function parseJudgeJson|JSON\.parse\(/.test(read('src/main/services/review.service.js')), '⑦ 审核解析复用 l3-judge.parseJudgeJson（本服务不另写 JSON.parse）');

  const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  const fakeIpc = { handle: (ch, fn) => HANDLERS.set(ch, fn) };
  const store = new Map(); const updates = [];
  const db = {
    getNotebookById: async () => ({ id: 9, name: 'FDE 前置部署工程师实战课', school: '中国移动人工智能研究室' }),
    listArtifacts: async () => [{ id: 42, type: 'design_doc', stage: 'design', status: 'confirmed', confirmed: true, createdAt: '2026-09-29', metadata: { lessonNumber: 2, topic: '动手实操', theoryHours: 1, practiceHours: 1 } }],
    getArtifactById: async (id) => store.get(Number(id)) || null,
    updateArtifact: async (id, patch) => { updates.push({ id, patch }); return { id, ...patch }; },
  };
  require(path.join(ROOT, 'src/main/ipc/v2/lesson.handlers.js')).register(fakeIpc, () => ({ db, syncWorkflowStageAvailability: async () => {} }));
  require(path.join(ROOT, 'src/main/ipc/v2/batch-step.handlers.js')).register(fakeIpc, () => ({ db }));
  const seq = [];
  const stub = (ch, fn) => HANDLERS.set(ch, async (ev, p) => { seq.push(ch); return fn(p); });
  stub('v2:lessonGenerateDraft', () => ({ success: true, data: { draftScript: SCRIPT, lessonId: 901 } }));
  stub('v2:lessonGenerateFormal', () => ({ success: true, data: { finalScript: SCRIPT, qualityMeta: { reviewSkipped: r3.reviewed === false, reviewSkipReason: r3.skipReason, reviewAttempts: r3.attempts, reviewParseFailures: r3.parseFailures } } }));
  stub('v2:lessonSave', (p) => { store.set(901, { id: 901, content: p.content, metadata: {} }); return { success: true, data: { lessonId: 901 } }; });
  const realConfirm = HANDLERS.get('v2:lessonConfirm');
  let confirmPayload = null;
  HANDLERS.set('v2:lessonConfirm', async (ev, p) => { seq.push('v2:lessonConfirm'); confirmPayload = p; return realConfirm(ev, p); });
  const bs = await HANDLERS.get('v2:lectureLessonBatchStep')({ __job: null }, { notebookId: 9, lessonMeta: { lessonNumber: 2, topic: '动手实操' } });
  ok(bs.success && bs.data.ok === false && bs.data.noRetry === true && bs.data.code === 'REVIEW_SKIPPED' && updates.length === 0 && confirmPayload && confirmPayload.acknowledgeSkippedReview !== true,
    `⑦ 两次审核失败 → 真 lessonConfirm 判 REVIEW_SKIPPED、零确认写库、不替老师知情 → 整节单 ok:false + noRetry（${seq.join(' > ')}）`);
  ok(/审核返回无法解析为 JSON（共 2 次均失败；末次：被截断/.test(bs.data.error) && bs.data.error.includes(tailSnip) && String(bs.data.error).slice(0, 300).includes(tailSnip),
    '⑦ 批量错误信息（lesson.fail → run_events，截 300 字）里带失败原因 + 回复尾巴');

  // ⑧ 广纺织回归红线：prompt 逐字不变（改动前 mock 捕获的 sha256）
  const cap = async (ctx) => { const c = fakeClient([{ text: COMPLETE }]); await RV.reviewAndRevise({ script: '同学们好，今天我们学习服装产品传播。'.repeat(400), notebookContext: ctx, aiClient: c, autoRevise: false }); return c.calls[0]; };
  const gz = await cap({ courseName: '服装产品传播', softwareTools: '', jobTargets: '', industryScenarios: '', referenceContext: '第1节 服装产品传播基础认知 设计环节：启 授 创 展 拓', totalHours: 2, minutesPerHour: 40 });
  ok(sha(gz.systemPrompt) === '872218fa15f643c548ce10cbaaf615c13ca060669fdc033247fd7ee5e17fd90e' && sha(gz.userPrompt) === '89af7a870bb6233d5aa40a33cfac740eb1b20d68c09c6c074aab8c76a331dc87',
    '⑧ 广纺织审核 system + user prompt 与改动前逐字相同（sha256 比对，只动了预算与解析）');
  const fdeCall = await (async () => { const c = fakeClient([{ text: COMPLETE }]); await RV.reviewAndRevise({ script: '各位好，今天讲 Claude Code 工作流。'.repeat(400), notebookContext: { courseName: 'FDE 前置部署工程师实战课', softwareTools: 'Claude Code', jobTargets: '前置部署工程师', referenceContext: '素材：Managed Agents 上线清单'.repeat(300), totalHours: 2, minutesPerHour: 60 }, aiClient: c, autoRevise: false }); return c.calls[0]; })();
  ok(sha(fdeCall.systemPrompt) === '872218fa15f643c548ce10cbaaf615c13ca060669fdc033247fd7ee5e17fd90e' && sha(fdeCall.userPrompt) === '5683c18835476ba08eda7aacd27c74e96d2ecc9e4a6cf7fecba3ea341c99d5a6', '⑧ FDE（有素材）审核 prompt 同样逐字不变');

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
