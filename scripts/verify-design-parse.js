#!/usr/bin/env node
'use strict';
/**
 * verify-design-parse.js — 教学设计「JSON 解析失败：Expected ',' or '}'」门禁（2026-09-30）
 *
 * 根因（真 API 复现坐实，原文冻结在 scripts/e2e/fixtures/design-reply-fde-l2.json）：
 *   FDE 第 2 节同上下文改动前连跑 6 次失败 3 次，全部 finish_reason=stop、tokensOut≈3500/12000（不是截断）；
 *   失败位置都落在**字符串值里未转义的 ASCII 双引号**（`出现"看起来会了实际没做"的`、`grep -c "order_items"`）。
 * 零 AI、零花钱：冻结原文 + 假客户端验：
 *   ① fixture 冻结（sha256 锁死，H15）；根因：失败回复都是 stop 且远未顶预算，出错位置前一字符是字符串内的引号
 *   ② 未转义引号 → 新解析解出，原文引号作为正文保留（不丢字）；不浪费重试
 *   ③ 合法回复 / 围栏+前后缀 / 尾逗号 → 解出，且与原解析逐字段一致（合法输入产物不变）
 *   ④ 截断（finish_reason=length，真 API 原文）→ 判"被截断"作废；旧客户端没有 lastMeta 也解析不出
 *   ⑤ 解析失败只重试生成一次（同一请求）；两次都失败 → 报错（带原因 + 回复尾巴，≤230 字），调用恰好 2 次
 *   ⑥ AI 调用异常不重试；导入 structureFromText 同口径
 *   ⑦ 链路：真 v2:generateDesign / v2:importDesign（假库 + 打桩客户端）两次失败不落库；一次修好即落库
 *   ⑧ 广纺织 / FDE 红线：生成与导入的 system / user prompt、请求参数、normalize 产物与改动前逐字相同（改动前 mock 捕获的 sha256）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const D = require(path.join(ROOT, 'src/main/services/design.service.js'));
const { parseJudgeJson } = require(path.join(ROOT, 'src/main/services/l3-judge.service.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(String(s).replace(/\r\n/g, '\n')).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const noTs = (o) => JSON.stringify(o).replace(/"generatedAt":"[^"]*"/g, '');

const FIXTURE = 'scripts/e2e/fixtures/design-reply-fde-l2.json';
const FIXTURE_SHA = 'f2f7d4f41940544d7e22fe133325e0086cce518b0e62af5bdab57ccfc79258a2';   // LF 归一后
const fxText = read(FIXTURE).replace(/\r\n/g, '\n');
const fx = JSON.parse(fxText);
const QUOTES = fx.unescapedQuote;
const COMPLETE = fx.complete.raw;
const TRUNC = fx.truncated.raw;
const { parseDesignJson, parseDesignJsonStrict, normalizeDesign } = D._internal;

/** 假客户端：按序回复 {text, finish, tokensOut} 或 {throw}；每次记 lastMeta（与 ArkCourseClient._noteResponse 同形） */
function fakeClient(replies) {
  const c = { calls: [] }; let k = 0;
  c.chatJson = async (args) => {
    c.calls.push(args);
    const r = replies[Math.min(k++, replies.length - 1)];
    if (r.throw) throw new Error(r.throw);
    c.lastMeta = { finishReason: r.finish || 'stop', tokensIn: 5000, tokensOut: r.tokensOut || 3500, reasoningTokens: 0, contentChars: r.text.length, maxTokens: args.maxTokens };
    return r.text;
  };
  return c;
}
const strings = (o, acc = []) => { if (typeof o === 'string') acc.push(o); else if (o && typeof o === 'object') Object.values(o).forEach((v) => strings(v, acc)); return acc; };
const FDE_META = { lessonNumber: 2, topic: '动手实操：环境部署与验证实验', theoryHours: 1, practiceHours: 1, chapter: '二', weekRange: '第 2 周' };
const FDE_CTX = { school: '中国移动人工智能研究室', minutesPerHour: 60, totalHours: 4 };

(async () => {
  console.log('\n═══ verify-design-parse · 教学设计 JSON 解析容错 + 截断作废 + 重试一次 ═══\n');

  // ① fixture 冻结 + 根因
  ok(sha(fxText) === FIXTURE_SHA, `① fixture 冻结（sha256 ${sha(fxText).slice(0, 12)}…，LF 归一），被重跑覆写即挂（H15）`);
  ok(fx.b2FailureLogs.length === 2 && fx.b2FailureLogs.every((l) => /Expected ',' or '\}' after property value/.test(l)) && fx.reproBefore.runs === 6 && fx.reproBefore.oldParseFailed === 3,
    '① 现场两条报错 + 改动前真 API 复现 3/6 失败（同一报错）');
  const rootCause = QUOTES.map((q) => {
    let strictErr = ''; try { parseDesignJsonStrict(q.raw); } catch (e) { strictErr = e.message; }
    const t = q.raw.trim(); const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i); const cand = (fence ? fence[1].trim() : t);
    const s = cand.indexOf('{'); const slice = cand.slice(s, cand.lastIndexOf('}') + 1);
    const pos = Number((strictErr.match(/position (\d+)/) || [])[1]);
    return { strictErr, pos, prev: slice[pos - 1], at: slice[pos], stray: slice.slice(pos - 1, pos + 5), notTrunc: q.meta.finishReason === 'stop' && q.meta.tokensOut < q.maxTokens / 2 };
  });
  ok(rootCause.every((r) => /Expected ',' or '\}' after property value/.test(r.strictErr)), `① 三份失败原文用改动前解析复现同一报错：${rootCause.map((r) => 'pos ' + r.pos).join(' / ')}`);
  ok(rootCause.every((r) => r.notTrunc), `① 都不是截断：finish=stop，tokensOut ${QUOTES.map((q) => q.meta.tokensOut).join('/')} 远低于预算 ${QUOTES[0].maxTokens}`);
  ok(rootCause.every((r) => r.prev === '"' && !/[,}\]:\s]/.test(r.at)), `① 出错位置前一字符都是引号、后面紧跟正文（${rootCause.map((r) => JSON.stringify(r.stray)).join(' ')}）= 字符串内未转义引号`);

  // ② 未转义引号 → 修好
  const repaired = QUOTES.map((q) => { try { return parseDesignJson(q.raw, q.meta); } catch (e) { return { __err: e.message }; } });
  ok(repaired.every((o) => !o.__err && Array.isArray(o.inClass && o.inClass.phases) && o.inClass.phases.length >= 3 && o.teachingObjectives),
    `② 三份未转义引号原文 → 新解析全部解出（环节数 ${repaired.map((o) => o.inClass && o.inClass.phases && o.inClass.phases.length).join('/')}）`);
  ok(repaired.every((o, i) => strings(o).some((s) => s.includes(rootCause[i].stray))), '② 原文里的引号作为正文保留（出错点那段文字原样在字段值里，不丢字）');
  const qc = fakeClient([{ text: QUOTES[0].raw }]);
  const qr = await D.generate({ aiClient: qc, courseName: 'FDE 前置部署工程师实战课', lessonMeta: FDE_META, courseContext: FDE_CTX });
  ok(qr.success && qc.calls.length === 1 && qr.data.parseAttempts === 1 && qr.data.design.inClass.phaseMode === 'flexible', '② 生成：未转义引号回复首次即修好，不浪费重试（AI 调用 1 次），非五段课程标记 flexible');
  const plainJudge = (() => { try { parseJudgeJson(QUOTES[0].raw); return 'ok'; } catch (_) { return 'fail'; } })();
  ok(plainJudge === 'fail', '② 修引号只在显式 { repairQuotes: true } 时启用——判官 / 讲稿审核调用 parseJudgeJson 行为不变');

  // ③ 合法 / 围栏 / 尾逗号
  const base = parseDesignJsonStrict(COMPLETE);
  const nb = parseDesignJson(COMPLETE, fx.complete.meta);
  ok(same(nb, base) && Array.isArray(base.inClass.phases), `③ 真 API 完整回复（${COMPLETE.length} 字，带 \`\`\`json 围栏）：新解析与改动前解析逐字段一致`);
  const ctxN = { lessonMeta: { ...FDE_META, totalHours: 2 }, totalMin: 120, fivePhase: false };
  ok(noTs(normalizeDesign(nb, ctxN)) === noTs(normalizeDesign(base, ctxN)), '③ 同一合法输入 normalize 产物逐字相同（除生成时间戳）');
  const inner = COMPLETE.trim().replace(/^```(?:json)?\s*/, '').replace(/```\s*$/, '').trim();
  const fenced = '好的，以下是本节教学设计：\n```\n' + inner + '\n```\n如需调整请告诉我。';
  ok(same(parseDesignJson(fenced, null), base), '③ 无语言标记围栏 + 前后解释文字 → 解出，与直解一致');
  const lastBrace = inner.lastIndexOf('}'); const lastBracket = inner.lastIndexOf(']');
  const comma = inner.slice(0, lastBracket) + ',\n  ' + inner.slice(lastBracket, lastBrace) + ',\n' + inner.slice(lastBrace);
  let strictFails = false; try { parseDesignJsonStrict(comma); } catch (_) { strictFails = true; }
  ok(strictFails && same(parseDesignJson(comma, null), base), '③ 尾逗号（数组尾 + 对象尾，原解析直接挂）→ 解出，与直解一致');
  const extra = inner + '\n}';
  ok(same(parseDesignJson(extra, null), base), '③ 尾部多一个 } → 括号配平取第一个完整对象');
  ok(same(parseDesignJson('{"a": "列表写成 [x, y,] 也照原样", "b": "他说：\\"好\\""}', null), { a: '列表写成 [x, y,] 也照原样', b: '他说："好"' }), '③ 字符串里的 ",]" 与已转义引号原样保留');

  // ④ 截断
  let tErr = ''; try { parseDesignJson(TRUNC, fx.truncated.meta); } catch (e) { tErr = e.message; }
  ok(fx.truncated.meta.finishReason === 'length' && /^被截断（finish_reason=length，tokensOut=1500\/1500）/.test(tErr), `④ 真 API 截断原文（${TRUNC.length} 字）→「${tErr}」，不拿半截设计当结果`);
  let tErr2 = ''; try { parseDesignJson(TRUNC, null); } catch (e) { tErr2 = e.message; }
  ok(tErr2 && !/被截断/.test(tErr2), `④ 没有 lastMeta（旧客户端）截断原文同样解析不出：${tErr2.slice(0, 50)}…`);
  let stale = ''; try { parseDesignJson(COMPLETE, { finishReason: 'length', tokensOut: 1, maxTokens: 1, contentChars: 3 }); } catch (e) { stale = e.message; }
  ok(!stale, '④ lastMeta 的 contentChars 与本次回复长度对不上（别次调用的旧值）→ 不据此判截断');

  // ⑤ 重试一次
  const c1 = fakeClient([{ text: TRUNC, finish: 'length', tokensOut: 12000 }, { text: COMPLETE }]);
  const r1 = await D.generate({ aiClient: c1, courseName: 'FDE 前置部署工程师实战课', lessonMeta: FDE_META, courseContext: FDE_CTX });
  ok(r1.success && c1.calls.length === 2 && r1.data.parseAttempts === 2 && r1.data.parseFailures.length === 1 && /被截断/.test(r1.data.parseFailures[0].reason),
    `⑤ 首次截断 → 只重试一次 → 成功：attempts=2、AI 调用 ${c1.calls.length} 次`);
  ok(same(c1.calls[0], c1.calls[1]), '⑤ 重试的是同一份请求（system / user prompt、温度、预算逐字相同）');
  const c2 = fakeClient([{ text: COMPLETE }]);
  const r2 = await D.generate({ aiClient: c2, courseName: 'FDE 前置部署工程师实战课', lessonMeta: FDE_META, courseContext: FDE_CTX });
  ok(r2.success && c2.calls.length === 1 && r2.data.parseAttempts === 1 && r2.data.parseFailures.length === 0, '⑤ 首次成功 → 不重试（AI 调用 1 次）');
  const c3 = fakeClient([{ text: TRUNC, finish: 'length', tokensOut: 12000 }, { text: TRUNC, finish: 'length', tokensOut: 12000 }, { text: COMPLETE }]);
  const r3 = await D.generate({ aiClient: c3, courseName: 'FDE 前置部署工程师实战课', lessonMeta: FDE_META, courseContext: FDE_CTX });
  const tailSnip = TRUNC.replace(/\s+/g, ' ').trim().slice(-20);
  ok(!r3.success && c3.calls.length === 2 && r3.parseAttempts === 2, `⑤ 两次都失败 → success=false，AI 调用恰好 ${c3.calls.length} 次（第 3 条好回复没被取）`);
  ok(/^JSON 解析失败：教学设计回复共 2 次均无法解析（末次：被截断/.test(r3.error) && r3.error.includes(tailSnip) && r3.error.length <= 230,
    `⑤ 错误信息带原因 + 回复尾巴（${r3.error.length} 字 ≤ 230；以「JSON 解析失败」开头，trace 仍归 quality 类）`);
  ok(r3.parseFailures.length === 2 && r3.parseFailures.every((f) => f.finishReason === 'length' && f.tokensOut === 12000 && f.head.length > 0 && f.tail.length > 0), '⑤ parseFailures 每次记 finish_reason / token / 回复首尾片段');
  const c4 = fakeClient([{ text: '抱歉，我无法生成。' }, { text: '' }]);
  const r4 = await D.generate({ aiClient: c4, courseName: 'FDE 前置部署工程师实战课', lessonMeta: FDE_META, courseContext: FDE_CTX });
  ok(!r4.success && c4.calls.length === 2 && /末次：AI 返回内容为空/.test(r4.error) && /AI 未返回合法 JSON 对象/.test(r4.parseFailures[0].reason), '⑤ 无 JSON + 空回复 → 两次都失败，各自原因如实记录');

  // ⑥ 调用异常不重试；导入同口径
  const c5 = fakeClient([{ throw: 'fetch failed ETIMEDOUT' }, { text: COMPLETE }]);
  const r5 = await D.generate({ aiClient: c5, courseName: 'FDE 前置部署工程师实战课', lessonMeta: FDE_META, courseContext: FDE_CTX });
  ok(!r5.success && c5.calls.length === 1 && /^AI 调用失败：fetch failed ETIMEDOUT/.test(r5.error), '⑥ AI 调用异常（网络等）→ 不重试，立即报「AI 调用失败」（行为未变）');
  const IMPORT_TEXT = '第2节教学设计原文：导入 10 分钟，讲授验证概念，实操 bun install，复盘 20 分钟。'.repeat(3);
  const c6 = fakeClient([{ text: TRUNC, finish: 'length', tokensOut: 6000 }, { text: QUOTES[1].raw }]);
  const r6 = await D.structureFromText({ aiClient: c6, courseName: 'FDE 前置部署工程师实战课', rawText: IMPORT_TEXT, lessonMeta: { lessonNumber: 2 }, courseContext: FDE_CTX });
  ok(r6.success && c6.calls.length === 2 && r6.data.parseAttempts === 2 && r6.data.importedFromText === true, '⑥ 导入：首次截断 → 重试一次 → 第 2 次未转义引号回复被修好 → 成功');
  const c7 = fakeClient([{ text: TRUNC, finish: 'length', tokensOut: 6000 }, { text: TRUNC, finish: 'length', tokensOut: 6000 }, { text: COMPLETE }]);
  const r7 = await D.structureFromText({ aiClient: c7, courseName: 'FDE 前置部署工程师实战课', rawText: IMPORT_TEXT, lessonMeta: { lessonNumber: 2 }, courseContext: FDE_CTX });
  ok(!r7.success && c7.calls.length === 2 && /^JSON 解析失败：教学设计回复共 2 次均无法解析（末次：被截断/.test(r7.error) && r7.error.length <= 230, '⑥ 导入：两次失败 → 报错（调用恰好 2 次）');
  const src = read('src/main/services/design.service.js');
  ok(/const \{ parseJudgeJson \} = require\('\.\/l3-judge\.service'\);/.test(src) && /parseJudgeJson\(raw, \{ repairQuotes: true \}\)/.test(src) && (src.match(/JSON\.parse\(/g) || []).length === 1,
    '⑥ 宽容解析复用 l3-judge.parseJudgeJson（本服务只保留原解析里那一处 JSON.parse）');
  ok((src.match(/await chatDesignJson\(aiClient, /g) || []).length === 2 && !/await aiClient\.chatJson\(\{/.test(src), '⑥ 生成与导入两处都走 chatDesignJson（无裸 chatJson + 裸解析旁路）');

  // ⑦ 链路：真 handler + 假库 + 打桩 ArkCourseClient（零网络）
  const { ArkCourseClient } = require(path.join(ROOT, 'src/main/api/ark-course-client.js'));
  const origChat = ArkCourseClient.prototype.chatJson;
  let queue = []; let arkCalls = 0;
  ArkCourseClient.prototype.chatJson = async function (args) {
    arkCalls++; const r = queue.shift() || { text: '' };
    this.lastMeta = { finishReason: r.finish || 'stop', tokensIn: 5000, tokensOut: r.tokensOut || 3500, reasoningTokens: 0, contentChars: r.text.length, maxTokens: args.maxTokens };
    return r.text;
  };
  const writes = [];
  const db = {
    getNotebookById: async () => ({ id: 9, name: 'FDE 前置部署工程师实战课', school: '中国移动人工智能研究室', minutesPerHour: 60, totalHours: 4, courseMaterials: [] }),
    listArtifacts: async () => [],
    getApiKey: async (k) => ({ ai_provider: 'ark', ark: 'fake-key-not-used', ark_endpoint_text: 'ep-fake' }[k] || ''),
    createArtifact: async (a) => { writes.push(['create', a]); return { id: 700 + writes.length, ...a }; },
    updateArtifact: async (id, a) => { writes.push(['update', id, a]); return { id, ...a }; },
  };
  const H = new Map();
  require(path.join(ROOT, 'src/main/ipc/v2/design.handlers.js')).register({ handle: (ch, fn) => H.set(ch, fn) }, () => ({ db }));
  try {
    queue = [{ text: TRUNC, finish: 'length', tokensOut: 12000 }, { text: TRUNC, finish: 'length', tokensOut: 12000 }];
    const g1 = await H.get('v2:generateDesign')({}, { notebookId: 9, lessonMeta: FDE_META });
    ok(g1 && g1.success === false && arkCalls === 2 && writes.length === 0 && /^JSON 解析失败：教学设计回复共 2 次/.test(g1.error), `⑦ v2:generateDesign 两次失败 → success=false、AI 调用 ${arkCalls} 次、零写库`);
    arkCalls = 0; queue = [{ text: QUOTES[2].raw }];
    const g2 = await H.get('v2:generateDesign')({}, { notebookId: 9, lessonMeta: FDE_META });
    ok(g2 && g2.success === true && arkCalls === 1 && writes.length === 1 && writes[0][0] === 'create' && writes[0][1].status === 'draft' && writes[0][1].content.inClass.phases.length >= 3,
      '⑦ v2:generateDesign 未转义引号回复 → 修好、落 1 份草稿（未确认）');
    arkCalls = 0; writes.length = 0; queue = [{ text: TRUNC, finish: 'length', tokensOut: 6000 }, { text: TRUNC, finish: 'length', tokensOut: 6000 }];
    const i1 = await H.get('v2:importDesign')({}, { notebookId: 9, rawText: IMPORT_TEXT });
    ok(i1 && i1.success === false && arkCalls === 2 && writes.length === 0, '⑦ v2:importDesign 两次失败 → 零写库');
  } finally { ArkCourseClient.prototype.chatJson = origChat; }

  // ⑧ 红线：prompt / 请求参数 / 产物与改动前逐字相同（改动前用 mock 捕获的 sha256）
  const LEGAL_GZ = JSON.stringify({ teachingObjectives: { knowledge: ['认识服装传播'], skill: ['会写文案'], emotion: ['热爱专业'] }, keyPoints: ['传播渠道'], difficulties: ['受众分析'], teachingMethods: ['任务驱动'], preClass: { tasks: ['预习'] }, inClass: { phases: [
    { name: '导入新课', duration: 10, teacherActivity: '播放"秀场"视频', studentActivity: '观看' }, { name: '知识讲授', duration: 20, teacherActivity: '讲', studentActivity: '听' }, { name: '实操练习', duration: 25, teacherActivity: '指导', studentActivity: '练' }, { name: '互查反馈', duration: 15, teacherActivity: '点评', studentActivity: '互评' }, { name: '总结升华', duration: 10, teacherActivity: '总结', studentActivity: '记' }] },
    postClass: { homework: ['写文案'] }, assessment: { components: [{ name: '过程', weight: 60 }, { name: '成果', weight: 40 }] }, ideologicalElements: ['工匠精神', '文化自信'] });
  const LEGAL_FDE = JSON.stringify({ teachingObjectives: { knowledge: ['理解验证'], skill: ['会部署'], emotion: ['合规意识'] }, keyPoints: ['bun install'], difficulties: ['离线'], teachingMethods: ['演示'], preClass: { tasks: ['装 bun'] }, inClass: { phases: [
    { name: '需求澄清', duration: 20, teacherActivity: '讲 `window.__verify`', studentActivity: '记' }, { name: '动手实操', duration: 60, teacherActivity: '演示', studentActivity: '做' }, { name: '复盘', duration: 40, teacherActivity: '点评', studentActivity: '汇报' }] },
    postClass: { homework: ['写日志'] }, assessment: { components: [{ name: '实操', weight: 100 }] }, ideologicalElements: ['数据合规', '工程素养'] });
  const fake = (reply) => { const c = { calls: [] }; c.chatJson = async (a) => { c.calls.push(a); c.lastMeta = { finishReason: 'stop', tokensOut: 100, maxTokens: a.maxTokens }; return reply; }; return c; };
  const SCHED = { schedule: [{ session: 2, chapter: '二', chapterTitle: '部署篇', content: '动手实操：环境部署与验证实验', materialDetail: '部署 phase-3-verify 并调用 "__verify" 接口', method: '讲授+实操', homework: 1, hours: 2 }], experimentTopics: ['部署'], objective: '会部署' };
  const MATS = [{ kind: 'file', fileName: 'a.md', name: 'a.md', purposes: ['content'], purpose: 'content', text: '环境部署与验证实验：执行 bun install 与 bun run dev，打开 /verify 仪表盘，在控制台调用 window.__verify.runAll()。'.repeat(20) }];
  const cases = {
    gz: { courseName: '服装产品传播', lessonMeta: { lessonNumber: 1, topic: '服装产品传播基础认知', theoryHours: 1, practiceHours: 1, chapter: '一' }, courseContext: { school: '广州市纺织服装职业学校', minutesPerHour: 40, totalHours: 72, textbook: '服装营销' }, reply: LEGAL_GZ },
    fde: { courseName: 'FDE 前置部署工程师实战课', lessonMeta: { lessonNumber: 2, topic: '动手实操：环境部署与验证实验', theoryHours: 1, practiceHours: 1, chapter: '二', weekRange: '第 2 周' }, courseContext: { school: '中国移动人工智能研究室', minutesPerHour: 60, totalHours: 4, softwareTools: 'Claude Code、bun' }, reply: LEGAL_FDE, scheduleData: SCHED, courseMaterials: MATS },
  };
  // 改动前（2026-09-30，同一输入）mock 捕获：[system, user, 产物(去时间戳)] sha256；温度 / 预算
  const BEFORE = {
    // Generated system prompts captured independently from production bd9a404, normalized to LF.
    gen_gz: ['9a7d6ad95553fa7288851c7122c47b16a73618a0c7c41c5fd82263e767c54ee6', '09eab82974d21caa7daf656c89849c58411f4583421677b94b523fa7524d89c2', '1ce6e6d2207dcc8475caebf5caef1b3c26e0137d00979595ec50da02216528a2', 0.2, 12000],
    imp_gz: ['2aa8101e54cf5609e1c4651f28a1ba77fc74600d73c7c82392b83447bea71e1c', '279f536e57cd1b4fe2162f391c3dbbe94ef240d1624054d0d34c0d3a6e190e70', '9a8927b61ba7ff6a454c889d3b503d4b143abea8d76e8768790331c1def277fc', 0.1, 6000],
    // 2026-10-04 老师拍板：非五段课程的整门课工具清单改句（本节只写本节用到的，不抄整张清单）→ FDE user prompt sha 更新；广纺织不变
    gen_fde: ['f92cb107edba2db924ddb67637205390d9abdf6eecc99048404a43be6cda549c', '63acb5a3e82faf82698d22f3f41008ff767d42cfae102bb2b1feef5dc6f49973', '4022810c197b8b8ebe8c789023c41681484c184afab91b00ee567a9dd3b27c22', 0.2, 12000],
    imp_fde: ['f9ce6e5fac28ab4ecfe7011412edf79a825278dd263588a56dfe24f097859d72', '3ee20b7ce497876c371e54bf76efadf764bd309f66073c96b00cef90048fd2e0', 'a6df8eb34a7b9eabf4b3dd62445b6bbe4127152a0b7ad3d345f8095b27e84f22', 0.1, 6000],
  };
  const now = {};
  for (const [k, c] of Object.entries(cases)) {
    const f = fake(c.reply);
    const r = await D.generate({ aiClient: f, courseName: c.courseName, lessonMeta: c.lessonMeta, courseContext: c.courseContext, scheduleData: c.scheduleData || null, courseMaterials: c.courseMaterials || [] });
    now[`gen_${k}`] = [sha(f.calls[0].systemPrompt), sha(f.calls[0].userPrompt), sha(noTs(r.data.design)), f.calls[0].temperature, f.calls[0].maxTokens, f.calls.length];
    const f2 = fake(c.reply);
    const r2 = await D.structureFromText({ aiClient: f2, courseName: c.courseName, rawText: '第2节教学设计原文：导入 10 分钟，讲授 "验证" 概念，实操 bun install。'.repeat(5), lessonMeta: { lessonNumber: c.lessonMeta.lessonNumber, totalHours: 2 }, courseContext: c.courseContext });
    now[`imp_${k}`] = [sha(f2.calls[0].systemPrompt), sha(f2.calls[0].userPrompt), sha(noTs(r2.data.design)), f2.calls[0].temperature, f2.calls[0].maxTokens, f2.calls.length];
  }
  ok(same(now.gen_gz.slice(0, 2), BEFORE.gen_gz.slice(0, 2)) && now.gen_gz[3] === 0.2 && now.gen_gz[4] === 12000, '⑧ 广纺织生成：design.md system + user prompt 与改动前逐字相同，温度 / 预算不变');
  ok(same(now.imp_gz.slice(0, 2), BEFORE.imp_gz.slice(0, 2)) && now.imp_gz[3] === 0.1 && now.imp_gz[4] === 6000, '⑧ 广纺织导入：design-import.md system + user prompt 逐字相同');
  ok(same(now.gen_fde.slice(0, 2), BEFORE.gen_fde.slice(0, 2)) && now.gen_fde[3] === 0.2 && now.gen_fde[4] === 12000, '⑧ FDE 生成：design-flexible.md system + user prompt 逐字相同（含素材块与进度表行）');
  ok(same(now.imp_fde.slice(0, 2), BEFORE.imp_fde.slice(0, 2)), '⑧ FDE 导入：design-import-flexible.md system + user prompt 逐字相同');
  ok(['gen_gz', 'imp_gz', 'gen_fde', 'imp_fde'].every((k) => now[k][2] === BEFORE[k][2] && now[k][5] === 1), '⑧ 四种合法输入的 normalize 产物与改动前逐字相同，且只调用 1 次');

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
