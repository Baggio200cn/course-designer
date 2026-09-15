#!/usr/bin/env node
'use strict';
/**
 * verify-l3-judge-budget.js — L3 判官"仪器预算"门禁（2026-09-15，兑现夜跑 09-10 → 09-14 四晚盲判）
 *
 * 根因：判官端点是推理型模型，思考也算输出 token，原预算 2200 被吃光 → 正文为空 / JSON 截断，
 *      下游只报"未找到 JSON"，四晚没人知道是预算问题。零 AI、零花钱，用假客户端验行为：
 *   ① 预算 ≥ 6000，且 judgePptLesson 真的把它传给客户端
 *   ② 客户端记录 lastMeta（finish_reason / tokens / 正文长度 / 预算）
 *   ③ 正文为空 或 finish_reason=length → 抛仪器错误（code JUDGE_TRUNCATED，带 token 数），不是"未找到 JSON"
 *   ④ 正常回复照常判定；带围栏 / 尾巴的脏 JSON 仍能解析
 *   ⑤ gap-engine 与校准脚本给判官客户端显式设了推理档位（不再让端点默认思考）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const J = require(path.join(ROOT, 'src/main/services/l3-judge.service.js'));
const { ArkCourseClient } = require(path.join(ROOT, 'src/main/api/ark-course-client.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const GOOD = JSON.stringify({ items: J.JUDGE_ITEM_IDS.map((id) => ({ id, pass: true, severity: '致命', evidence: 'ok', fix_hint: '' })), driftDetected: false, summary: '全过' });
const common = { designContent: { goals: ['x'] }, pages: [{ pageNumber: 1, title: 't', keyContent: ['k'] }], lessonMeta: { lessonNumber: 1, topic: 't' } };
function fakeClient(reply, meta) {
  const c = { calls: [] };
  c.chatJson = async (args) => { c.calls.push(args); c.lastMeta = { finishReason: 'stop', tokensIn: 100, tokensOut: 300, reasoningTokens: 0, contentChars: reply.length, maxTokens: args.maxTokens, ...(meta || {}) }; return reply; };
  return c;
}

(async () => {
  console.log('\n═══ verify-l3-judge-budget · 判官预算与截断仪器错误 ═══\n');
  ok(J.JUDGE_MAX_TOKENS >= 6000, `① 判官输出预算 ≥ 6000（实际 ${J.JUDGE_MAX_TOKENS}）`);
  const c1 = fakeClient(GOOD);
  const r1 = await J.judgePptLesson({ aiClient: c1, ...common });
  ok(c1.calls[0].maxTokens === J.JUDGE_MAX_TOKENS && r1.lessonVerdict === 'pass', '① 预算真的传到客户端；正常回复照常判定 pass');

  const ark = new ArkCourseClient({ apiKey: 'k', endpointId: 'ep-test' });
  const content = ark._noteResponse({ choices: [{ finish_reason: 'length', message: { content: '' } }], usage: { prompt_tokens: 3597, completion_tokens: 2201, completion_tokens_details: { reasoning_tokens: 2201 } } }, 2200);
  ok(content === '' && ark.lastMeta.finishReason === 'length' && ark.lastMeta.tokensOut === 2201 && ark.lastMeta.reasoningTokens === 2201 && ark.lastMeta.maxTokens === 2200, '② 客户端记下 lastMeta（复刻 09-14 那次：finish=length、tokensOut 2201、正文 0）');

  let e1 = null; try { await J.judgePptLesson({ aiClient: fakeClient('', { finishReason: 'length', tokensOut: 2201, maxTokens: 2200 }), ...common }); } catch (e) { e1 = e; }
  ok(e1 && e1.code === 'JUDGE_TRUNCATED' && e1.instrument === true && /被截断/.test(e1.message) && /2201\/2200/.test(e1.message) && !/未找到 JSON/.test(e1.message), `③ 空正文 + length → 仪器错误：「${e1 && e1.message.slice(0, 60)}…」`);
  let e2 = null; try { await J.judgePptLesson({ aiClient: fakeClient('{"items":[]}', { finishReason: 'length' }), ...common }); } catch (e) { e2 = e; }
  ok(e2 && e2.code === 'JUDGE_TRUNCATED' && /被截断/.test(e2.message), '③ 有正文但 finish_reason=length（截断的半截 JSON）→ 同样判仪器错误，不拿半截结果当判定');
  let e3 = null; try { await J.judgePptLesson({ aiClient: fakeClient('   ', { finishReason: 'stop' }), ...common }); } catch (e) { e3 = e; }
  ok(e3 && e3.code === 'JUDGE_TRUNCATED' && /为空/.test(e3.message), '③ 正文为空但 finish=stop → 仪器错误「为空」');
  let e4 = null; try { await J.judgePptLesson({ aiClient: { chatJson: async () => '' }, ...common }); } catch (e) { e4 = e; }
  ok(e4 && e4.code === 'JUDGE_TRUNCATED', '③ 客户端没有 lastMeta（旧客户端）时空正文也判仪器错误');

  const dirty = '```json\n' + GOOD + '\n```\n以上是判定。}';
  const r4 = await J.judgePptLesson({ aiClient: fakeClient(dirty), ...common });
  ok(r4.lessonVerdict === 'pass' && r4.items.length === 6, '④ 带围栏 + 尾巴的脏 JSON 仍能解析（09-13 容错保留）');

  const ge = fs.readFileSync(path.join(ROOT, 'scripts/autopilot/gap-engine.js'), 'utf8');
  const vl = fs.readFileSync(path.join(ROOT, 'scripts/e2e/verify-l3-judge.js'), 'utf8');
  ok(/judgeClient = new ArkCourseClient\(\{[^}]*reasoningEffort:/.test(ge) && /JUDGE_REASONING_EFFORT/.test(ge), '⑤ gap-engine 判官客户端显式设推理档位（引用 JUDGE_REASONING_EFFORT）');
  ok(/reasoningEffort:/.test(vl) && /JUDGE_REASONING_EFFORT/.test(vl), '⑤ 校准脚本 verify-l3-judge 同款设置（校准与夜跑同口径）');
  ok(['minimal', 'low', 'medium', 'high'].includes(J.JUDGE_REASONING_EFFORT), `⑤ 档位取值合法（${J.JUDGE_REASONING_EFFORT}）`);

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('  ✗ 异常：' + (e && e.stack || e)); process.exit(1); });
