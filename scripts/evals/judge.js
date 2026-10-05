#!/usr/bin/env node
'use strict';
/**
 * judge.js — 驭课评测 · 评判模型判据（2026-10-05 Evals 重审 · 老师确认：用现有的独立 ARK 评判端点，Claude 离线抽查校准）
 *
 *   程序判不了的开放性问题，写成「通过 / 不通过 + 证据原句 + 依据」的断言交给评判模型（不打 1–5 分）。
 *   判定写回各自的结果文件（result.judge），成绩单把不通过的硬判据计入「交付合格率」。
 *
 *   核对任务（每条对应真实事故，见 JUDGE_ITEMS 的 from；评判只列核对过程，结论由程序算）：
 *     J-commit      平台 / 提交方式 / 答疑批改时效 / 评分承诺 / 签署手续，都有依据
 *     J-facts       对素材内容的具体陈述与素材原文不矛盾
 *     J-coverage    设计的每条教学重点（讲稿含难点）都被展开讲到
 *     J-consistent  课件的任务与安排不与教学设计冲突
 *     J-readable    讲稿是连贯的文章
 *
 *   纪律：
 *     · 评判端点 ≠ 生成端点（.claude/autopilot/judge-endpoint.txt）；同源时拒绝运行（亲缘偏差）。
 *     · 回复被截断 / 为空 / 不是 JSON = 仪器错误，不计分（不许把仪器问题记成产物问题）。
 *     · --twice：同一份产物判两次，报告两次判定不一致的条目（评分器自己的噪声）。
 *     · 换评判端点或改断言措辞 = 换仪器：先跑 verify-eval-judge 校准集（已知答案），再信分数。
 *
 * 用法：node scripts/evals/judge.js --run <运行目录> [--products ppt,lecture] [--split train|heldout] [--ids 题号,…] [--twice] [--force] [--concurrency 3]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const R = (p) => require(path.join(ROOT, p));
const { gradeCtxOf } = require('./context');
const { DEFAULT_TEXT_EP } = require('./cases');

const arr = (v) => (Array.isArray(v) ? v : []);
const s = (v) => (v == null ? '' : typeof v === 'string' ? v : (v.text || v.main || v.name || JSON.stringify(v)));

/**
 * 断言 v2（2026-10-05 首次校准后重写）：v1 让评判直接回答「通过 / 不通过」，同一份产物判两次 19 条里 5 条不一致、
 *   已知答案判错 2 条。v2 改成**评判只做逐条核对（checks），结论由程序按固定规则从 checks 算出**：
 *   核对项是有限的、点了名的（每条教学重点、四个固定方面、按出现顺序的前 8 条陈述），不留「挑哪几条看」的自由度。
 */
const JUDGE_ITEMS = {
  'J-commit': { hard: true, needs: 'materials', products: ['design', 'ppt', 'lecture'], from: '2026-10-02「助教 24 小时回复」；2026-10-04「签署线上合规确认书提交 MoMA 平台」「教师 3 个工作日内批阅」',
    title: '平台、时效、评分规则、手续都有依据',
    ask: '找出产物里所有**具体的**承诺或平台信息，只找这四类：① 点了名的平台 / 系统（如「学习通」「某某平台」）；② 带数字的时效（如「24 小时内回复」「3 个工作日内批阅」）；③ 具体的评分 / 扣分规则（如「迟交扣 10 分」「不予评分」）；④ 要求学生签署或提交的手续文件（如「签署确认书」）。'
      + '泛泛的说法（「课后可以找老师」「在班级群里交流」）不算；考核权重百分比不算；写「待老师补充」的不算。每找到一条，到素材、教学设计、课程信息里找依据。一条都没有就给空数组。',
    shape: '{"checks":[{"quote":"产物原句（照抄，≤60字）","type":"平台|时效|评分规则|手续","basis":"依据原句（照抄，≤60字）；找不到就写 未找到"}]}',
    decide: (o) => { const bad = arr(o.checks).filter((c) => /未找到|^$/.test(String((c && c.basis) || '').trim())); return { pass: bad.length === 0, evidence: bad.map((c) => `[${c.type}] ${c.quote}`).slice(0, 3).join('；'), basis: bad.length ? '素材与设计中均未找到' : '' }; } },
  'J-facts': { hard: true, needs: 'materials', products: ['design', 'ppt', 'lecture'], from: '2026-10-03「原型需符合 data-verify 规则」（与素材相反）；课件「仪表盘展示全量 27 项」（素材是 21 个）',
    title: '对素材内容的陈述与素材原文不矛盾',
    ask: '按在产物中出现的先后顺序，取前 8 条**含数字、命令、文件名或专有名词**并且在讲述素材内容的陈述（不足 8 条就有几条取几条；讲课堂安排、时长、考核的句子不取）。逐条到素材原文里找对应的话，判断：一致 / 矛盾（说反了、张冠李戴、数字不对、把甲环节的东西说成乙环节的）/ 无法核对（素材里没写）。',
    shape: '{"checks":[{"quote":"产物原句（≤60字）","source":"素材原句（≤60字）；找不到就写 未找到","verdict":"一致|矛盾|无法核对"}]}',
    decide: (o) => { const bad = arr(o.checks).filter((c) => String(c && c.verdict).trim() === '矛盾'); return { pass: bad.length === 0, evidence: bad.map((c) => c.quote).slice(0, 2).join('；'), basis: bad.map((c) => c.source).slice(0, 2).join('；') }; } },
  'J-coverage': { hard: true, needs: 'design', products: ['ppt', 'lecture'], from: '2026-10-04 广纺织第 4 节课件：14 页里 5 页复述目标 / 难点 / 思政，核心内容没有讲解页',
    title: '每条教学重点都被具体展开',
    ask: { ppt: '对教学设计里的**每一条教学重点**，找出课件里讲它的讲解类页面（封面、学习目标、路线图、考核 / 验收标准、总结、致谢页不算），并照抄该页里讲到这条重点**具体内容**的要点（定义、规律本身、步骤、例子、数据）。只重复重点名称、或「掌握 / 分析 / 学习……方法」「结合……案例分析……」这类目标式、任务式句子，不算具体内容。找到两条及以上具体内容要点才算 covered=true。',
      lecture: '对教学设计里的**每一条教学重点**，找出讲稿里展开它的板块，并照抄其中两句讲到具体内容（定义、原理、步骤、例子）的原句。找到两句及以上才算 covered=true。' },
    shape: { ppt: '{"checks":[{"point":"教学重点原文","page":讲解页页码（没有写 0）,"quotes":["具体内容要点原句（≤50字）"],"covered":true或false}]}',
      lecture: '{"checks":[{"point":"教学重点原文","section":"板块标题（没有写空串）","quotes":["原句（≤50字）"],"covered":true或false}]}' },
    decide: (o) => { const cs = arr(o.checks); const bad = cs.filter((c) => !(c && c.covered === true && arr(c.quotes).filter((q) => String(q || '').trim().length >= 6).length >= 2)); return { pass: cs.length > 0 && bad.length === 0, evidence: bad.map((c) => `重点「${c.point}」没有被具体展开`).slice(0, 3).join('；'), basis: cs.length ? '' : '评判没有列出任何教学重点' }; } },
  'J-consistent': { hard: true, needs: 'design', products: ['ppt'], from: '2026-10-03「当堂完成环境部署」与设计「课前任务」冲突；总结页作业与设计课后作业不符',
    title: '课件的任务与安排不与教学设计冲突',
    ask: '按下面四个方面逐一对比课件与教学设计：课前任务、课中任务与产出物、课后作业、环节顺序与时长。每个方面：照抄课件里的相关原句（课件没提就写「课件未提」）和教学设计里的相关原句，再判断是否冲突。课件没提、或只是比设计写得简略，不算冲突；说法相反或对象不同才算冲突（例：设计要求课前完成、课件说当堂完成；设计的作业是甲、课件布置的作业是乙）。',
    shape: '{"checks":[{"aspect":"课前任务|课中任务与产出物|课后作业|环节顺序与时长","ppt":"课件原句（≤60字）或 课件未提","design":"设计原句（≤60字）","conflict":true或false}]}（四个方面各一条，顺序同上）',
    decide: (o) => { const bad = arr(o.checks).filter((c) => c && c.conflict === true); return { pass: arr(o.checks).length >= 4 && bad.length === 0, evidence: bad.map((c) => `[${c.aspect}] ${c.ppt}`).slice(0, 2).join('；'), basis: bad.map((c) => c.design).slice(0, 2).join('；') || (arr(o.checks).length < 4 ? '评判没有把四个方面核对完' : '') }; } },
  'J-readable': { hard: false, needs: 'design', products: ['lecture'], from: '2026-10-04 老师：讲稿应是师生课后能流畅阅读的专题报告',
    title: '讲稿是连贯的文章（主观项，只提醒不计入合格率）',
    ask: '通读讲稿，找出这三类问题：空话（整段删掉也不影响理解的段落）、重复（同一件事在两个以上板块各讲了一遍；开场预告与小结回顾不算）、断裂（相邻板块之间内容接不上）。没有就给空数组。',
    shape: '{"checks":[{"type":"空话|重复|断裂","quote":"原句（≤60字）","why":"一句话原因"}]}',
    decide: (o) => { const cs = arr(o.checks); return { pass: cs.length < 2, evidence: cs.map((c) => `[${c.type}] ${c.quote}`).slice(0, 2).join('；'), basis: '' }; } },
};
const pick = (v, product) => (typeof v === 'string' ? v : v[product]);
const itemsFor = (product) => Object.entries(JUDGE_ITEMS).filter(([, v]) => v.products.includes(product)).map(([id, v]) => ({ id, hard: v.hard, needs: v.needs, title: v.title, ask: pick(v.ask, product), shape: pick(v.shape, product), decide: v.decide }));

const SYSTEM = [
  '你是职业教育课程产物的质检员，只做核对，不改写、不润色、不下总评。',
  '我会给你：课程信息、本节素材原文、教学设计（若待检产物不是教学设计）、待检产物，以及若干项核对任务。',
  '每项任务都要求你把核对过程逐条列出来（checks）。最终是否合格由系统根据你列出的 checks 计算，你不需要给结论。',
  '规则：',
  '1. 只依据给你的材料，不凭印象，不引入材料以外的知识。',
  '2. 引用一律逐字照抄原句，不要改写、概括或拼接。',
  '3. 产物里的〔来源：…〕标注、文末「参考与出处」清单不算内容，不要核对它们。',
  '4. 拿不准时按对产物有利的方向填（一致 / 无法核对 / 不冲突 / covered=true），不要勉强挑错。',
  '5. 只输出一个 JSON 对象，不要任何解释，不要代码围栏。顶层的键是任务编号，值是该任务要求的结构。',
].join('\n');


function renderDesign(d) {
  if (!d) return '（无）';
  const o = d.teachingObjectives || {};
  const L = [];
  [['知识目标', o.knowledge], ['技能目标', o.skill], ['素养目标', o.emotion || o.quality]].forEach(([k, v]) => { if (arr(v).length) L.push(`${k}：${arr(v).map(s).join('；')}`); });
  if (arr(d.keyPoints).length) L.push('教学重点：', ...arr(d.keyPoints).map((x, i) => `  ${i + 1}. ${s(x)}`));
  if (arr(d.difficulties).length) L.push('教学难点：', ...arr(d.difficulties).map((x, i) => `  ${i + 1}. ${s(x)}`));
  const r = d.teachingResources || {};
  const res = [['教材', r.textbook], ['平台', r.platform], ['软件工具', arr(r.softwareTools).join('、')], ['场地', arr(r.venues).join('、')], ['参考资料', arr(r.supplementary).join('、')]].filter(([, v]) => String(v || '').trim());
  if (res.length) L.push(`教学资源：${res.map(([k, v]) => `${k}=${v}`).join('；')}`);
  if (d.preClass) L.push(`课前任务：${arr(d.preClass.tasks).map(s).join('；')}${d.preClass.expectedOutcome ? `（预期：${d.preClass.expectedOutcome}）` : ''}`);
  arr(d.inClass && d.inClass.phases).forEach((p) => L.push(`【环节】${s(p.phase)}（${s(p.duration)}）`, `  教师：${s(p.teacherActions)}`, `  学生：${s(p.studentActions)}`));
  if (d.postClass) L.push(`课后作业：${arr(d.postClass.homework).map(s).join('；')}`, `反馈方式：${s(d.postClass.feedback)}${arr(d.postClass.platforms).length ? `；平台：${arr(d.postClass.platforms).join('、')}` : ''}`);
  if (d.informatization) L.push(`信息化手段：平台=${s(d.informatization.platform)}；工具=${arr(d.informatization.tools).join('、')}；行业平台=${arr(d.informatization.industryPlatforms).join('、')}`);
  if (d.assessment) L.push(`考核评价：${s(d.assessment.approach)}；${arr(d.assessment.components).map((c) => `${c.name} ${c.weight}%（${s(c.criteria)}）`).join('；')}`);
  return L.join('\n');
}
function renderPages(pages) {
  return arr(pages).map((p) => [`【第${p.pageNumber}页 · ${s(p.pageType)}】${s(p.title)}${p.subtitle ? ` ｜ ${p.subtitle}` : ''}`, ...arr(p.keyContent).map((k) => `  - ${s(k)}`), p.speakerNotes ? `  讲者备注：${s(p.speakerNotes)}` : ''].filter(Boolean).join('\n')).join('\n');
}

/**
 * 评判请求（纯函数：校准与离线抽查都能复现同一份请求）。
 *   2026-10-05 第二次校准：课件 4 项任务挤在一次调用里，回复被截断 → 按所需材料拆成两组各调一次：
 *   materials 组（J-commit / J-facts）带素材原文；design 组（J-coverage / J-consistent / J-readable）只带设计与产物。
 */
function buildJudgeRequest(result, group = '') {
  const c = result.case;
  const g = gradeCtxOf(result);
  const tr = R('src/main/services/textbook-retrieval.service.js');
  const mats = tr.materialsForLesson(g.notebook.courseMaterials, c.lesson);
  let budget = 70000;
  const matText = mats.map((m) => { const t = String(m.text || '').slice(0, Math.max(0, budget)); budget -= t.length; return t ? `=== 素材：${m.fileName} ===\n${t}` : ''; }).filter(Boolean).join('\n\n');
  const items = itemsFor(c.product).filter((it) => !group || it.needs === group);
  const withMaterials = !group || group === 'materials';
  const productText = c.product === 'design' ? renderDesign(g.design) : c.product === 'ppt' ? renderPages(g.pages) : String(g.lecture && g.lecture.finalScript || '');
  const nb = g.notebook;
  const user = [
    '## 课程信息',
    `课程：${nb.name}；学校 / 单位：${nb.school || '（未填）'}；本节：第 ${c.lesson} 节「${(g.scheduleRow && g.scheduleRow.content) || ''}」，${g.hours} 学时，每学时 ${nb.minutesPerHour} 分钟；下一节：${g.nextTopic || '（本节是最后一节）'}`,
    nb.description ? `课程定位：${nb.description}` : '',
    ...(withMaterials ? ['', '## 本节素材原文', matText || '（本节没有素材）'] : []),
    ...(c.product === 'design' ? [] : ['', '## 教学设计', renderDesign(g.design)]),
    '', `## 待检产物（${{ design: '教学设计', ppt: '课件', lecture: '讲稿' }[c.product]}）`, productText,
    '', '## 核对任务', ...items.map((it, i) => `${i + 1}. 【${it.id}】${it.ask}\n   输出结构："${it.id}": ${it.shape}`),
    '', `请输出 JSON：{${items.map((it) => `"${it.id}": {…}`).join(', ')}}`,
  ].filter((x) => x !== null && x !== undefined).join('\n');
  return { system: SYSTEM, user, items };
}

function parseJudge(raw, items) {
  const { parseJudgeJson } = R('src/main/services/l3-judge.service.js');
  const j = parseJudgeJson(raw) || {};
  return items.map((it) => {
    const o = j[it.id];
    if (!o || typeof o !== 'object' || !Array.isArray(o.checks)) return { id: it.id, hard: it.hard, pass: null, evidence: '', basis: '', note: '评判没有给出这一项的核对清单（仪器问题）', checks: [] };
    const d = it.decide(o);
    return { id: it.id, hard: it.hard, pass: Boolean(d.pass), evidence: String(d.evidence || '').slice(0, 300), basis: String(d.basis || '').slice(0, 300), note: '', checks: o.checks.slice(0, 12) };
  });
}

async function judgeOne(client, result) {
  const groups = [...new Set(itemsFor(result.case.product).map((it) => it.needs))];
  const parts = await Promise.all(groups.map(async (g) => {
    const req = buildJudgeRequest(result, g);
    // 每组一个独立客户端：lastMeta 是实例上的字段，并行共用会串
    const cl = client.fork ? client.fork() : client;
    const raw = await cl.chatJson({ systemPrompt: req.system, userPrompt: req.user, temperature: 0, maxTokens: 9000 });
    const meta = cl.lastMeta || {};
    if (!String(raw || '').trim() || meta.finishReason === 'length') { const e = new Error(`评判回复${meta.finishReason === 'length' ? '被截断' : '为空'}（${g} 组，tokensOut=${meta.tokensOut}）`); e.instrument = true; throw e; }
    return { items: parseJudge(raw, req.items), tokensIn: meta.tokensIn || 0, tokensOut: meta.tokensOut || 0, promptChars: req.user.length };
  }));
  const order = itemsFor(result.case.product).map((it) => it.id);
  const items = parts.flatMap((x) => x.items).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return { items, tokensIn: parts.reduce((n, x) => n + x.tokensIn, 0), tokensOut: parts.reduce((n, x) => n + x.tokensOut, 0), promptChars: parts.reduce((n, x) => n + x.promptChars, 0) };
}

/** 评判客户端（独立端点；fork() 给并行调用各自一份实例） */
function makeJudgeClient(endpointId) {
  const { ArkCourseClient } = R('src/main/api/ark-course-client.js');
  const { JUDGE_REASONING_EFFORT } = R('src/main/services/l3-judge.service.js');
  const apiKey = require('../dev-api-key').devApiKey();
  const mk = () => { const c = new ArkCourseClient({ apiKey, endpointId, reasoningEffort: JUDGE_REASONING_EFFORT }); c.fork = mk; return c; };
  return mk();
}

async function main() {
  const arg = (name, dflt = '') => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? String(process.argv[i + 1] || '') : dflt; };
  const listArg = (name) => arg(name).split(',').map((x) => x.trim()).filter(Boolean);
  const RUN = path.resolve(arg('run'));
  const products = listArg('products'); const ids = listArg('ids'); const split = arg('split', 'all');
  const twice = process.argv.includes('--twice'); const force = process.argv.includes('--force');
  let ep = '';
  try { ep = fs.readFileSync(path.join(ROOT, '.claude/autopilot/judge-endpoint.txt'), 'utf8').trim(); } catch (_) { ep = ''; }
  let genEp = DEFAULT_TEXT_EP;
  try { genEp = JSON.parse(fs.readFileSync(path.join(RUN, 'meta.json'), 'utf8')).textEndpoint || genEp; } catch (_) { /* 用默认 */ }
  if (!/^ep-[\w-]+$/.test(ep)) { process.stderr.write('没有配置独立评判端点（.claude/autopilot/judge-endpoint.txt）——不运行\n'); process.exit(2); }
  if (ep === genEp) { process.stderr.write('评判端点与生成端点相同（亲缘偏差）——不运行\n'); process.exit(2); }
  process.env.YUKE_DEV_ACCOUNTING = '1'; process.env.YUKE_DEV_TAG = 'eval-judge';
  const client = makeJudgeClient(ep);
  const files = fs.readdirSync(RUN).filter((x) => /\.r\d+\.json$/.test(x)).sort();
  const todo = [];
  for (const f of files) {
    const file = path.join(RUN, f);
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!r.artifact || r.errorKind === 'infra' || r.skipped) continue;
    if (products.length && !products.includes(r.case.product)) continue;
    if (ids.length && !ids.includes(r.case.id)) continue;
    if (split !== 'all' && r.case.split !== split) continue;
    if (r.judge && Array.isArray(r.judge.items) && !r.judge.instrument && !force && !(twice && !r.judge2)) continue;
    todo.push(file);
  }
  let n = 0; let bad = 0; let flips = 0; let cny = 0; let cursor = 0;
  const POOL = Math.max(1, Number(arg('concurrency', '3')) || 3);
  const worker = async () => {
    while (cursor < todo.length) {
      const file = todo[cursor]; cursor += 1;
      const r = JSON.parse(fs.readFileSync(file, 'utf8'));
      const hide = r.case.split === 'heldout';   // 留出题保护：日志不显示留出题的判定
      try {
        if (!r.judge || r.judge.instrument || force) { const j = await judgeOne(client, r); r.judge = { endpoint: ep, at: new Date().toISOString(), ...j }; cny += (j.tokensIn / 1000) * 0.0008 + (j.tokensOut / 1000) * 0.002; }
        if (twice) { const j2 = await judgeOne(client, r); r.judge2 = { endpoint: ep, at: new Date().toISOString(), ...j2 }; flips += r.judge.items.filter((x) => { const y = j2.items.find((z) => z.id === x.id); return y && y.pass !== x.pass; }).length; cny += (j2.tokensIn / 1000) * 0.0008 + (j2.tokensOut / 1000) * 0.002; }
        n += 1;
        const fails = r.judge.items.filter((x) => x.pass === false).map((x) => x.id);
        process.stdout.write(`[judge] ${String(n + bad).padStart(3)}/${todo.length} ${r.case.id} r${r.repeat} · ${hide ? '已判（留出题，不显示判定）' : (fails.length ? `不通过 ${fails.join(',')}` : '全部通过')}${r.judge.items.some((x) => x.pass === null) ? ' · 有漏判条目' : ''}\n`);
      } catch (e) {
        bad += 1;
        r.judge = { endpoint: ep, at: new Date().toISOString(), instrument: true, error: String(e && e.message || e).slice(0, 200) };
        process.stdout.write(`[judge] ${String(n + bad).padStart(3)}/${todo.length} ${r.case.id} r${r.repeat} · 仪器错误：${r.judge.error}\n`);
      }
      fs.writeFileSync(file, JSON.stringify(r, null, 1));
    }
  };
  await Promise.all(Array.from({ length: POOL }, worker));
  process.stdout.write(`[judge] 完成：判 ${n} 份 · 仪器错误 ${bad} 份${twice ? ` · 两次判定不一致 ${flips} 条` : ''} · 约 ¥${cny.toFixed(2)}\n`);
}

module.exports = { JUDGE_ITEMS, itemsFor, buildJudgeRequest, parseJudge, judgeOne, makeJudgeClient, renderDesign, renderPages, SYSTEM };
if (require.main === module) main().catch((e) => { process.stderr.write(`[judge] 失败：${e && e.stack || e}\n`); process.exit(1); });
