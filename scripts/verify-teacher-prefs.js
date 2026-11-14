#!/usr/bin/env node
'use strict';
/**
 * verify-teacher-prefs.js — 老师偏好记忆门禁（2026-09-30 课程会话重构 D1 · 方案 §2.5 / §5 D1 判据）
 *
 *   ① 纯函数（services/teacher-prefs.service）：规范化去重（全半角 / 标点）、二元组 Jaccard ≥ 0.8 同义合并（保留新的、hits+1）、
 *      作用范围不同 / 已停用不合并；第 11 条进 proposed 不注入；整块 ≤ 600 字（数据绕过上限也截得住）；按节偏好只在该节；
 *      按环节过滤；retired / proposed 不注入；为空返回 ''；REJECT_REASONS → 规范句映射确定性（零 AI，映射表在 prompts/ 下，H5 / H14）；入参不改。
 *   ② 金样对照（capture-gz-golden 的两个对照用例，真 boot + 真 handler + 假 fetch）：
 *      gz-prefs-empty（只有停用 / 提议条目）→ 全部请求与金样 gz-full 逐字相等（为空不输出）；
 *      gz-prefs（6 条生效 / 停用 / 提议混合）→ 6 条注入链（设计 / 课件 / 讲稿 / 测验 / 作业 / 微课）的 userPrompt 都含偏好块，
 *      且 after.replace(块, '') 后与金样逐字相等（块 = 该链包装 + prefsBlock 原文）；其余链请求逐字相等。
 *   ③ 两个数据后端（pglite / JSON 账本）经真通道 v2:teacherPrefsList / Save 同一串操作，持久化结果一致；verify-db-pg-parity 覆盖白名单。
 *   ④ 接线：不满意（v2:rejectArtifact）→ proposed；课程会话 approveSample → proposed + 反馈台账，steer → 按节生效偏好（D2）；注入唯一入口；
 *      7 处 contextInjectionText 调用都带环节；_registry / preload / EXCLUDE / gate。
 */
//   ⑤ D2 一句话引导（capture --cases steer）：写偏好前 20 条链 = 金样；课件 / 讲稿 / 测验 / 作业 / 微课 / 设计各一条按节偏好 → 第 1 节该环节 userPrompt 含这句话、
//      第 2 节零出现、去块后与金样逐字相等、调用次数同金样（零新增 AI）；升为全课后第 2 节也带上。
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lf = (s) => String(s).replace(/\r\n/g, '\n');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const stripComments = (s) => lf(s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const P = require(path.join(ROOT, 'src/main/services/teacher-prefs.service.js'));
const G = require(path.join(ROOT, 'scripts/e2e/capture-gz-golden.js'));
const NOW = '2026-09-30T03:00:00.000Z';
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const nbWith = (items) => ({ id: 1, teacherPrefs: { v: 1, items } });

// ════════════════════════════════════════════════════════════════════════
// ① 纯函数
// ════════════════════════════════════════════════════════════════════════
function partPure() {
  console.log('\n═══ verify-teacher-prefs · 老师偏好记忆（D1）═══\n');
  console.log('① 纯函数：去重 / 同义合并 / 上限 / 过滤 / 映射');
  ok(P.normKey('ＡＢＣ１２３，每页要点！') === P.normKey('abc123每页要点') && P.normKey(' 每页 要点。') === '每页要点', '规范化键：全角→半角、去标点 / 空白（相同即重复）');
  let r = P.addItem(P.emptyPrefs(), { text: '每页要点不超过三条。', stages: ['ppt'] }, { now: NOW });
  r = P.addItem(r.prefs, { text: '每页要点不超过三条', stages: ['ppt'] }, { now: NOW });
  ok(r.prefs.items.length === 1 && r.action === 'merged' && r.item.hits === 2 && r.item.text === '每页要点不超过三条' && r.mergedFrom.how === 'duplicate', '规范化后相同 → 并成一条（保留新的文字、hits=2）');
  const A = '实操环节要写清楚学生具体做什么、最后交什么成果'; const B = '实操环节要写清楚学生具体做什么，最后要交什么成果';
  const jAB = P.jaccard(A, B);
  let s = P.addItem(P.emptyPrefs(), { text: A, stages: ['*'] }, { now: NOW });
  const firstId = s.item.id;
  s = P.addItem(s.prefs, { text: B, stages: ['*'], source: { kind: 'steer' } }, { now: '2026-09-30T04:00:00.000Z' });
  ok(jAB >= 0.8 && s.prefs.items.length === 1 && s.action === 'merged' && s.item.id === firstId && s.item.text === B && s.item.hits === 2 && s.item.source.kind === 'steer' && s.mergedFrom.how === 'synonym',
    `同义两条合并为一条（二元组 Jaccard ${jAB.toFixed(2)} ≥ 0.8；保留新的文字与来源、id 不变、hits+1）`);
  const C = '每页要点不超过三条'; const D = '每页要点不要超过三条';
  let d = P.addItem(P.emptyPrefs(), { text: C, stages: ['ppt'] }, { now: NOW });
  d = P.addItem(d.prefs, { text: D, stages: ['ppt'] }, { now: NOW });
  ok(P.jaccard(C, D) < 0.8 && d.prefs.items.length === 2, `相似但不够同义（Jaccard ${P.jaccard(C, D).toFixed(2)} < 0.8）→ 不合并，两条都留（有鉴别力）`);
  let e = P.addItem(P.emptyPrefs(), { text: C, stages: ['ppt'] }, { now: NOW });
  e = P.addItem(e.prefs, { text: C, stages: ['quiz'] }, { now: NOW });
  e = P.addItem(e.prefs, { text: C, stages: ['ppt'], lessonScope: [2] }, { now: NOW });
  ok(e.prefs.items.length === 3, '作用范围不同（环节 / 节次）不合并');
  let f = P.addItem(P.emptyPrefs(), { text: C, stages: ['ppt'], status: 'active' }, { now: NOW });
  f = P.setStatus(f.prefs, f.item.id, 'retired', { now: NOW });
  f = P.addItem(f.prefs, { text: C, stages: ['ppt'] }, { now: NOW });
  ok(f.prefs.items.length === 2 && f.action === 'added' && f.prefs.items[0].status === 'retired' && f.prefs.items[1].status === 'proposed', '已停用的不参与合并：同一句再被提出 → 新的一条提议');
  const g0 = P.addItem(P.emptyPrefs(), { text: C, stages: ['ppt'], status: 'active' }, { now: NOW });
  const g1 = P.addItem(g0.prefs, { text: C + '。', stages: ['ppt'] }, { now: NOW });
  ok(g1.item.status === 'active' && g1.item.hits === 2, '提议并入已生效的同义条目：不降级（仍 active）');

  // 上限：第 11 条
  let lim = P.emptyPrefs();
  for (let i = 1; i <= 10; i++) lim = P.addItem(lim, { text: `偏好第${'一二三四五六七八九十'[i - 1]}条短句甲乙丙`, stages: ['*'], status: 'active' }, { now: NOW }).prefs;
  const eleventh = P.addItem(lim, { text: '第十一条偏好不应该注入', stages: ['*'], status: 'active' }, { now: NOW });
  const blk = P.prefsBlock(nbWith(eleventh.prefs.items), { stage: 'design', lessonNumber: 1 });
  let limErr = null; try { P.setStatus(eleventh.prefs, eleventh.item.id, 'active', { now: NOW }); } catch (x) { limErr = x; }
  ok(eleventh.prefs.items.filter((x) => x.status === 'active').length === 10 && eleventh.item.status === 'proposed' && /10 条/.test(eleventh.notice || '') && !blk.includes('第十一条') && limErr && limErr.code === 'PREFS_LIMIT',
    '第 11 条：留在 proposed（notice 写明上限）、不注入；采纳也被拦（PREFS_LIMIT）');
  // 上限：整块 600 字
  let big = P.emptyPrefs(); let refused = null;
  for (let i = 0; i < 8; i++) {
    // 每条 100 字、字彼此不重（二元组不交叠，不会被当成同义合并）
    const t = Array.from({ length: 100 }, (_, k) => String.fromCharCode(0x4e00 + i * 400 + k * 3)).join('');
    const rr = P.addItem(big, { text: t, stages: ['*'], status: 'active' }, { now: NOW });
    big = rr.prefs; if (rr.notice && !refused) refused = { i, notice: rr.notice };
  }
  const bigBlock = P.prefsBlock(nbWith(big.items), { stage: 'ppt', lessonNumber: 1 });
  const lim2 = P.limitsOf(big);
  ok(refused && /600 字/.test(refused.notice) && lim2.blockChars <= 600 && bigBlock.length <= 600 && bigBlock.length > 0, `整块 ≤ 600 字：第 ${refused && refused.i + 1} 条起留在提议（${refused && refused.notice.slice(0, 26)}…）；生效块 ${lim2.blockChars} 字，注入块 ${bigBlock.length} 字`);
  // 数据绕过上限（直接写库 12 条长生效）→ 注入仍 ≤ 10 条、≤ 600 字
  const raw = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, text: `绕过上限的第${i}条：` + '每页都要有一个真实案例和一个学生活动'.repeat(3), stages: ['*'], lessonScope: null, status: 'active', hits: 1, createdAt: NOW, updatedAt: NOW, source: { kind: 'manual', at: NOW } }));
  const rawBlock = P.prefsBlock(nbWith(raw), { stage: 'ppt', lessonNumber: 1 });
  ok(rawBlock.length <= 600 && rawBlock.split('\n').length - 1 <= 10, `库里被写进 12 条超长生效偏好（绕过通道）→ 注入块仍 ≤ 600 字（${rawBlock.length}）、≤ 10 条（${rawBlock.split('\n').length - 1}）`);

  // ── 2026-09-30 部署准备：上限按链算（某节 × 某环节实际注入的条数 ≤10、字数 ≤600；全课生效另设宽上限 60）──
  //   steer 写的就是这种形状：{ stages:[该件环节], lessonScope:[该节], status:'active', source.kind:'steer' }（course-flow.handlers.steerPrefInput）
  const steerIn = (n, stage, text) => ({ text, stages: [stage], lessonScope: [n], status: 'active', source: { kind: 'steer', lessonNumber: n, stage } });
  const NINE = ['课件', '讲稿', '测验', '作业', '微课', '设计', '互评', '实训', '案例'];
  let nine = P.emptyPrefs(); const nineNotices = [];
  for (let n = 1; n <= 9; n++) {
    for (const [k, stage] of [[0, 'ppt'], [1, n % 2 ? 'quiz' : 'ppt']]) {
      const rr = P.addItem(nine, steerIn(n, stage, `第${n}节${NINE[n - 1]}${k ? '再补一个真实场景' : '每页只留三条要点'}${'甲乙丙丁戊己庚辛壬'[n - 1]}`), { now: NOW });
      nine = rr.prefs; if (rr.notice || rr.item.status !== 'active') nineNotices.push(rr.notice || rr.item.status);
    }
  }
  const nineLim = P.limitsOf(nine);
  const nineAct = nine.items.filter((x) => x.status === 'active').length;
  const nb9 = nbWith(nine.items);
  const inj9 = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => P.prefsBlock(nb9, { stage: 'ppt', lessonNumber: n }).split('\n').length - 1);
  ok(nineNotices.length === 0 && nineAct === 18 && nineLim.activeCount === 18 && nineLim.chainCount === 2 && nineLim.full === false && inj9.every((c) => c >= 1 && c <= 2),
    `9 节各 steer 2 次（共 18 条按节生效偏好）不触发上限：全课生效 ${nineAct}/${P.MAX_ACTIVE_TOTAL}、最满一条链 ${nineLim.chainCount}/${P.MAX_ACTIVE} 条（旧口径全课共用 10 条，第 11 次 steer 就会 PREFS_LIMIT）；每节课件链实际注入 ${inj9.join('/')} 条`);
  // 同一节同一环节第 11 条 → 触发
  let same = nine; let eleventhSame = null;
  for (let i = 1; i <= 9; i++) { eleventhSame = P.addItem(same, steerIn(3, 'quiz', `第三节测验追加要求编号${i}${'子丑寅卯辰巳午未申'[i - 1]}题型`), { now: NOW }); same = eleventhSame.prefs; }
  const tenOk = same.items.filter((x) => x.status === 'active' && x.stages.includes('quiz') && (x.lessonScope || []).includes(3)).length;
  eleventhSame = P.addItem(same, steerIn(3, 'quiz', '第三节测验第十一条不该生效的要求'), { now: NOW });
  const otherLesson = P.addItem(eleventhSame.prefs, steerIn(4, 'quiz', '第四节测验照样能加一条'), { now: NOW });
  ok(tenOk === 10 && eleventhSame.item.status === 'proposed' && /第 3 节·测验/.test(eleventhSame.notice || '') && /11 条/.test(eleventhSame.notice || '') && otherLesson.item.status === 'active',
    `同一节同一环节（第 3 节·测验）第 11 条 → 留在提议（notice「${String(eleventhSame.notice || '').slice(0, 34)}…」）；别的节同环节照样能生效`);
  let limErr11 = null; try { P.setStatus(eleventhSame.prefs, eleventhSame.item.id, 'active', { now: NOW }); } catch (x) { limErr11 = x; }
  ok(limErr11 && limErr11.code === 'PREFS_LIMIT' && /每条链上限 10 条/.test(limErr11.message), '同一节同一环节第 11 条：手动采纳也被拦（PREFS_LIMIT）');
  // 不限节的条目进它所在环节的每一节：某节已有 10 条按节课件偏好时，一条「全课·课件」偏好会让那节到 11 条 → 拦
  let wide = P.emptyPrefs();
  for (let i = 1; i <= 10; i++) wide = P.addItem(wide, steerIn(5, 'ppt', `第五节课件要求序号${i}${'一二三四五六七八九十'[i - 1]}页面`), { now: NOW }).prefs;
  const wideCourse = P.addItem(wide, { text: '全课课件都用深色底', stages: ['ppt'], lessonScope: null, status: 'active' }, { now: NOW });
  const wideQuiz = P.addItem(wide, { text: '全课测验都要有情境题', stages: ['quiz'], lessonScope: null, status: 'active' }, { now: NOW });
  ok(wideCourse.item.status === 'proposed' && /第 5 节·课件/.test(wideCourse.notice || '') && wideQuiz.item.status === 'active',
    '不限节的偏好按它进入的每一节算：第 5 节课件已有 10 条 → 「全课·课件」一条被拦（点名第 5 节·课件）；「全课·测验」不进那条链 → 照样生效');
  // 全课宽上限 60
  let many = P.emptyPrefs();
  for (let i = 0; i < 60; i++) many = P.addItem(many, steerIn(1 + (i % 12), P.STAGES[Math.floor(i / 12) % 6], `宽上限测试第${i}条${String.fromCharCode(0x4e00 + i * 7)}${String.fromCharCode(0x4f00 + i * 5)}`), { now: NOW }).prefs;
  const n60 = many.items.filter((x) => x.status === 'active').length;
  const r61 = P.addItem(many, steerIn(20, 'video', '第六十一条全课总数超了'), { now: NOW });
  ok(n60 === 60 && P.limitsOf(many).full === true && r61.item.status === 'proposed' && /60 条/.test(r61.notice || '') && P.limitsOf(many).chainCount <= 10,
    `全课生效宽上限：60 条都在不同链上时可全部生效（最满一条链 ${P.limitsOf(many).chainCount} 条），第 61 条留在提议（「${String(r61.notice || '').slice(0, 20)}…」）`);
  // 改写：把一条挪进已满的链 → 拦
  const seven = P.addItem(wide, steerIn(7, 'ppt', '第七节课件一条可以挪的要求'), { now: NOW });
  let mvErr = null; try { P.rewrite(seven.prefs, seven.item.id, { lessonScope: [5] }, { now: NOW }); } catch (x) { mvErr = x; }
  ok(seven.item.status === 'active' && mvErr && mvErr.code === 'PREFS_LIMIT' && /改完后「第 5 节·课件」/.test(mvErr.message), '改写把一条生效偏好挪进已有 10 条的第 5 节·课件 → PREFS_LIMIT（按改后会进入的链判）');

  // 过滤：按节 / 按环节 / 状态
  const mix = [
    { id: 'a', text: '全部环节都要的要求', stages: ['*'], lessonScope: null, status: 'active' },
    { id: 'b', text: '只给课件的要求', stages: ['ppt'], lessonScope: null, status: 'active' },
    { id: 'c', text: '只给第二节的要求', stages: ['*'], lessonScope: [2], status: 'active' },
    { id: 'd', text: '已停用的要求', stages: ['*'], lessonScope: null, status: 'retired' },
    { id: 'e', text: '还在提议的要求', stages: ['*'], lessonScope: null, status: 'proposed' },
  ].map((x) => ({ ...x, hits: 1, createdAt: NOW, updatedAt: NOW, source: { kind: 'manual', at: NOW } }));
  const nb = deepFreeze(nbWith(mix));
  const b1 = P.prefsBlock(nb, { stage: 'design', lessonNumber: 1 });
  const b2 = P.prefsBlock(nb, { stage: 'design', lessonNumber: 2 });
  const bp = P.prefsBlock(nb, { stage: 'ppt', lessonNumber: 1 });
  const bn = P.prefsBlock(nb, { stage: null, lessonNumber: 0 });
  ok(b1.startsWith(P.blockHeader()) && b1.includes('- 【全部环节】全部环节都要的要求') && !b1.includes('只给第二节') && b2.includes('- 【全部环节·本节】只给第二节的要求'), '按节偏好只在该节注入（第 2 节有、第 1 节没有），每条带【环节】标签');
  ok(bp.includes('- 【课件】只给课件的要求') && !b1.includes('只给课件') && bn === P.blockHeader() + '\n- 【全部环节】全部环节都要的要求', '按环节过滤：课件偏好只进课件链；不传环节只注入「全部环节」的');
  ok(![b1, b2, bp, bn].some((b) => b.includes('已停用') || b.includes('还在提议')), 'retired / proposed 不注入');
  ok(P.prefsBlock({}, { stage: 'ppt', lessonNumber: 1 }) === '' && P.prefsBlock(nbWith([]), { stage: 'ppt', lessonNumber: 1 }) === '' && P.prefsBlock(nbWith(mix.filter((x) => x.status !== 'active')), { stage: 'ppt', lessonNumber: 1 }) === '',
    '为空不输出：没有偏好 / 空列表 / 只有停用与提议 → 注入块为 ""');
  ok(P.blockHeader() === '## 老师偏好（本课程老师在样章 / 验收中明确提出；与课程事实冲突以课程事实为准；不得据此编造素材）', '块标题逐字 = 方案原文（放 prompts/teacher-prefs/block-header.md，H5）');

  // REJECT_REASONS 映射：确定性、覆盖、H14
  const src = lf(read('src/main/ipc/v2/review.handlers.js'));
  const codes = [...(/const REJECT_REASONS = \[([\s\S]*?)\];/.exec(src) || ['', ''])[1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  const map = P.rejectReasonMap();
  const mapped = codes.filter((c) => c !== 'other');
  ok(codes.length === 6 && mapped.every((c) => map[c] && map[c].length <= 120 && !/\d/.test(map[c])) && !map.other && Object.keys(map).every((k) => codes.includes(k)),
    `REJECT_REASONS ${codes.length} 个原因码：除 other 外全有规范句（≤120 字、零数字，H14）；映射表里没有多余码`);
  const inp = { reasons: ['practice-unclear', 'case-too-generic', 'other', 'no-such', 'case-too-generic'], note: '  案例换成本地企业产线的真实检测工位  ', stage: 'ppt', lessonNumber: 3, artifactId: 9, at: NOW };
  const m1 = P.rejectReasonPrefs(inp); const m2 = P.rejectReasonPrefs(JSON.parse(JSON.stringify(inp)));
  ok(JSON.stringify(m1) === JSON.stringify(m2) && m1.length === 3 && m1[0].text === map['practice-unclear'] && m1[1].text === map['case-too-generic'] && m1[2].text === '案例换成本地企业产线的真实检测工位'
    && m1.every((x) => x.status === 'proposed' && x.stages.join() === 'ppt' && x.source.kind === 'reject_ledger'),
    '映射确定性：同输入两次逐字相同；按勾选顺序、去重、跳过 other / 未知码；老师原话另成一条；环节 = 被否决的那件；全是 proposed');
  ok(P.rejectReasonPrefs({ reasons: [], note: '' }).length === 0 && P.rejectReasonPrefs({ reasons: ['other'], note: '', stage: 'bogus' }).length === 0, '没勾原因也没写话 / 只勾 other → 不提议');
  let tl = null; try { P.addItem(P.emptyPrefs(), { text: '长'.repeat(121) }, { now: NOW, strict: true }); } catch (x) { tl = x; }
  const auto = P.addItem(P.emptyPrefs(), { text: '长'.repeat(300) }, { now: NOW });
  ok(tl && tl.code === 'TEXT_TOO_LONG' && auto.item.text.length === 120, '老师手填超 120 字 → TEXT_TOO_LONG；自动提议截到 120 字');
  // D2 一句话引导：原话 + 原因规范句合成一条（零 AI）
  const cs1 = P.composeSteerText({ note: '  每页加一个客户现场的真实场景 ', reasons: ['case-too-generic', 'other', 'no-such', 'case-too-generic'] });
  const cs2 = P.composeSteerText({ note: '', reasons: ['practice-unclear'] });
  const cs3 = P.composeSteerText({ note: map['case-too-generic'] + '。', reasons: ['case-too-generic'] });
  const cs4 = P.composeSteerText({ note: '长'.repeat(110), reasons: ['case-too-generic', 'ideological-stiff'] });
  let cs5 = null; try { P.composeSteerText({ note: '长'.repeat(121) }); } catch (x) { cs5 = x; }
  ok(cs1.text === `每页加一个客户现场的真实场景；${map['case-too-generic']}` && cs2.text === map['practice-unclear'] && cs3.text === map['case-too-generic'] + '。' && cs4.text === '长'.repeat(110) && cs4.dropped.length === 2
    && cs5 && cs5.code === 'TEXT_TOO_LONG' && P.composeSteerText({ note: '', reasons: ['other'] }).text === '' && JSON.stringify(P.composeSteerText({ note: 'a', reasons: ['practice-unclear'] })) === JSON.stringify(P.composeSteerText({ note: 'a', reasons: ['practice-unclear'] })),
  'D2 一句话合成（composeSteerText）：原话在前 + 原因规范句（D1 同一张映射表；去重、跳过 other / 未知码、与原话相同的不重复）→ 一条 ≤120 字；只点原因 = 规范句；原话超 120 字 TEXT_TOO_LONG（不截老师的话）；放不下的原因句丢掉并回报；确定性');
  const frozen = deepFreeze(JSON.parse(JSON.stringify(s.prefs)));
  let threw = null; try { P.addItem(frozen, { text: '新加一条', stages: ['*'] }, { now: NOW }); P.setStatus(frozen, frozen.items[0].id, 'active', { now: NOW }); P.rewrite(frozen, frozen.items[0].id, { text: '改写后的文字' }, { now: NOW }); P.removeItem(frozen, frozen.items[0].id); } catch (x) { threw = x; }
  ok(!threw, '纯函数不改入参（深冻结的偏好上跑 add / status / rewrite / remove 不抛）');
}

// ════════════════════════════════════════════════════════════════════════
// ② 金样对照
// ════════════════════════════════════════════════════════════════════════
const INJECT = { 'design-L1': ['design', 1], 'design-L2': ['design', 2], 'ppt-L1': ['ppt', 1], 'lecture-L1': ['lecture', 1], 'quiz-L1': ['quiz', 1], 'homework-L1': ['homework', 1], 'video-L1': ['video', 1] };
// 各链把 contextInjectionText 包进 userPrompt 的方式（原来为空时这些包装也不出现）：块 = 前缀 + prefsBlock + 后缀
const WRAP = { design: ['\n', '\n'], ppt: ['- 上下文：', '\n'], lecture: ['\n\n', ''], quiz: ['', '\n'], homework: ['', '\n'], video: ['\n', '\n'] };
const TIME_DERIVED = /^(spanMs|totalSpanMs|spanText|totalSpanText)$/;
const stripKeys = (v, re) => { if (Array.isArray(v)) return v.map((x) => stripKeys(x, re)); if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) if (!re.test(k)) o[k] = stripKeys(v[k], re); return o; } return v; };
function capture(cases) {
  const out = tmp('yuke-prefs-cap-');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/e2e/capture-gz-golden.js'), '--cases', cases, '--out', out], { cwd: ROOT, encoding: 'utf8', timeout: 600000 });
  if (r.status !== 0 || !/violations=0 unknownPrompts=0/.test(r.stdout || '')) return { error: `捕获失败（${r.status}）：${String(r.stderr || r.stdout).slice(-400)}`, out };
  return { g: G.loadGolden(out), out };
}
function partGolden() {
  console.log('\n② 金样对照（真 boot + 真 handler + 假 fetch）');
  const gold = G.loadGolden(G.FIXTURE_DIR).cases['gz-full'];
  const E = capture('prefs-empty');
  if (E.error) ok(false, E.error); else {
    const c = E.g.cases['gz-prefs-empty'];
    const diff = Object.keys(gold).filter((ch) => JSON.stringify(gold[ch].callShas) !== JSON.stringify((c[ch] || {}).callShas));
    const nCalls = Object.values(gold).reduce((a, v) => a + v.callCount, 0);
    ok(diff.length === 0, `只有停用 / 提议条目：${Object.keys(gold).length} 条链 ${nCalls} 个请求与金样 gz-full 逐字相等（6 条注入链的 prompt 同金样）${diff.length ? ' ← 不同：' + diff.join(', ') : ''}`);
  }
  if (!E.error) ok(E.g.cases['gz-prefs-empty']['lecture-L1'].result.artifact.content.qualityMeta.sourceFingerprint === gold['lecture-L1'].result.artifact.content.qualityMeta.sourceFingerprint,
    '停用 / 提议偏好不改变讲稿来源指纹');
  const W = capture('prefs');
  if (W.error) { ok(false, W.error); return; }
  const cur = W.g.cases['gz-prefs'];
  const nb = { teacherPrefs: G.PREFS_CASES[0].teacherPrefs };
  const bad = [];
  const blocks = {};
  for (const [ch, [stage, ln]] of Object.entries(INJECT)) {
    const block = P.prefsBlock(nb, { stage, lessonNumber: ln });
    blocks[ch] = block;
    const [pre, post] = WRAP[stage];
    const wrapped = pre + block + post;
    const calls = cur[ch].calls;
    const withBlock = calls.filter((x) => x.user.includes(block));
    const restored = calls.map((x) => ({ ...x, user: x.user.includes(block) ? x.user.replace(wrapped, '') : x.user }));
    const shas = restored.map((x) => G.callSha(x)).sort();
    if (!block || !withBlock.length || JSON.stringify(shas) !== JSON.stringify(gold[ch].callShas.slice().sort()) || calls.some((x) => x.user.split(block).length > 2)) bad.push(`${ch}（含块 ${withBlock.length}/${calls.length}）`);
  }
  ok(bad.length === 0, `6 条注入链（设计 L1/L2 · 课件 · 讲稿 · 测验 · 作业 · 微课）userPrompt 都含偏好块，且 after.replace(块, '') 后与金样逐字相等（system / 温度 / 预算也不变）${bad.length ? ' ← 不符：' + bad.join(', ') : ''}`);
  const others = Object.keys(gold).filter((ch) => !INJECT[ch]).filter((ch) => JSON.stringify(gold[ch].callShas) !== JSON.stringify(cur[ch].callShas));
  ok(others.length === 0, `其余链（进度表 / 设计导入 / L3 判官 / 报告 …）请求逐字相等${others.length ? ' ← 不同：' + others.join(', ') : ''}`);
  const allUser = Object.values(cur).flatMap((v) => v.calls.map((x) => x.user)).join('\n');
  ok(!allUser.includes('已停用的偏好') && !allUser.includes('还在提议中的偏好'), 'retired / proposed 条目在全部请求里零出现');
  ok(blocks['design-L2'].includes('第二节多安排') && !blocks['design-L1'].includes('第二节多安排') && !Object.entries(blocks).some(([ch, b]) => ch !== 'design-L2' && b.includes('第二节多安排')), '按节偏好（第 2 节）只进第 2 节设计的 prompt');
  ok(blocks['ppt-L1'].includes('每页要点不超过三条') && blocks['quiz-L1'].includes('测验题干不要出现否定句') && Object.entries(blocks).filter(([, b]) => b.includes('每页要点')).length === 1 && Object.entries(blocks).filter(([, b]) => b.includes('测验题干')).length === 1,
    '按环节偏好：课件那条只进课件链、测验那条只进测验链');
  ok(Object.values(blocks).every((b) => b.length <= 600 && b.startsWith(P.blockHeader())), `各链偏好块 ≤ 600 字（最长 ${Math.max(...Object.values(blocks).map((b) => b.length))} 字）且以标题开头`);
  const resDiff = Object.keys(gold).filter((ch) => gold[ch].resultSha256 !== cur[ch].resultSha256);
  const nbOnly = ['setup', 'notebook'].every((ch) => JSON.stringify(stripKeys(gold[ch].result, /^teacherPrefs$/)) === JSON.stringify(stripKeys(cur[ch].result, /^teacherPrefs$/)));
  const reportOnlyTime = JSON.stringify(stripKeys(gold['report-L1'].result, TIME_DERIVED)) === JSON.stringify(stripKeys(cur['report-L1'].result, TIME_DERIVED));
  const lectureBefore = JSON.parse(JSON.stringify(gold['lecture-L1'].result));
  const lectureAfter = JSON.parse(JSON.stringify(cur['lecture-L1'].result));
  const beforeMeta = lectureBefore.artifact.content.qualityMeta;
  const afterMeta = lectureAfter.artifact.content.qualityMeta;
  ok(/^[a-f0-9]{64}$/.test(afterMeta.sourceFingerprint) && afterMeta.sourceFingerprint !== beforeMeta.sourceFingerprint,
    '实际注入的生效偏好改变讲稿来源指纹，使旧稿需要复核');
  // Only this exact provenance field may differ; still compare body and approval.
  delete beforeMeta.sourceFingerprint;
  delete afterMeta.sourceFingerprint;
  const lectureOnlySource = JSON.stringify(lectureBefore) === JSON.stringify(lectureAfter);
  ok(resDiff.every((ch) => ['setup', 'notebook', 'report-L1', 'lecture-L1'].includes(ch)) && nbOnly && reportOnlyTime && lectureOnlySource,
    `产物 / 结论：仅课程偏好、报告计时及讲稿来源指纹允许变化，正文和确认态仍须相等${resDiff.length ? '（不同的链：' + resDiff.join(' / ') + '）' : ''}`);
  for (const d of [E.out, W.out]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
}

// ════════════════════════════════════════════════════════════════════════
// ③ 两个数据后端 · 真通道
// ════════════════════════════════════════════════════════════════════════
async function runOps(db, nbId) {
  const reg = new Map();
  require(path.join(ROOT, 'src/main/ipc/v2/teacher-prefs.handlers.js')).register({ handle: (ch, fn) => reg.set(ch, fn) }, () => ({ db }));
  const L = (p) => reg.get('v2:teacherPrefsList')({}, p);
  const S = (p) => reg.get('v2:teacherPrefsSave')({}, { notebookId: nbId, ...p });
  const log = [];
  const snap = (r) => ({ success: r.success, code: r.code || null, items: ((r.data && r.data.prefs && r.data.prefs.items) || []).map((x) => [x.text, x.stages.join('|'), (x.lessonScope || []).join(','), x.status, x.hits]), limits: r.data && r.data.limits, action: r.data && r.data.result && r.data.result.action });
  log.push(snap(await L({ notebookId: nbId })));
  const a1 = await S({ op: 'add', text: '每页要点不超过三条', stages: ['ppt'] }); log.push(snap(a1));
  const a2 = await S({ op: 'add', text: '每页要点不超过三条！', stages: ['ppt'] }); log.push(snap(a2));
  const a3 = await S({ op: 'add', text: '案例要具体到真实品牌', stages: ['*'], lessonScope: [2], status: 'proposed' }); log.push(snap(a3));
  const id3 = a3.data.result.item.id; const id1 = a1.data.result.item.id;
  log.push(snap(await S({ op: 'status', id: id3, status: 'active' })));
  log.push(snap(await S({ op: 'update', id: id3, text: '案例要具体到真实的品牌和人物' })));
  log.push(snap(await S({ op: 'status', id: id1, status: 'retired' })));
  log.push(snap(await S({ op: 'add', text: '长'.repeat(121) })));
  log.push(snap(await S({ op: 'delete', id: 'no-such' })));
  log.push(snap(await S({ op: 'bogus' })));
  log.push(snap(await S({ op: 'delete', id: id1 })));
  const final = await db.getNotebookById(nbId);
  return { log, final: P.readPrefs(final), rawKeys: Object.keys(final.teacherPrefs || {}) };
}
async function partBackends() {
  console.log('\n③ 两个数据后端（pglite / JSON 账本）· 真通道 v2:teacherPrefsList / Save');
  const DATA = tmp('yuke-prefs-data-');
  process.env.YUKE_DATA_ROOT = DATA;
  process.env.YUKE_PG_URL = 'pglite://memory';
  const Pg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
  const pgDb = Pg.fromTenant('verify-prefs');
  const pgNb = await pgDb.createNotebook({ name: '偏好课', totalHours: 4 });
  const plain = await pgDb.getNotebookById(pgNb.id);
  ok(!('teacherPrefs' in plain), '没加过偏好的课程：notebook 无 teacherPrefs 键（字段集与改动前相同）');
  const rp = await runOps(pgDb, pgNb.id);
  const tmpRoot = tmp('yuke-prefs-json-');
  require(path.join(ROOT, 'src/main/host/electron.js')).__setHost({ app: { getPath: () => tmpRoot, isPackaged: false } });
  const Json = require(path.join(ROOT, 'src/main/database/db-simple.js'));
  const jDb = new Json();
  const jNb = await jDb.createNotebook({ name: '偏好课', totalHours: 4 });
  const rj = await runOps(jDb, jNb.id);
  ok(JSON.stringify(rp.log) === JSON.stringify(rj.log) && JSON.stringify(rp.final.items.map((x) => [x.text, x.status, x.hits])) === JSON.stringify(rj.final.items.map((x) => [x.text, x.status, x.hits])) && rp.rawKeys.join() === 'v,items',
    `两个后端同一串 11 步操作（列表 / 加 / 同义并入 / 采纳 / 改写 / 停用 / 超长 / 删不存在 / 非法 op / 删）逐步结果一致，库里 teacherPrefs = { v, items }`);
  const L = rp.log;
  ok(L[2].action === 'merged' && L[2].items.length === 1 && L[2].items[0][4] === 2 && L[3].items[1][3] === 'proposed' && L[4].items[1][3] === 'active' && L[5].items[1][0] === '案例要具体到真实的品牌和人物'
    && L[6].items[0][3] === 'retired' && L[7].code === 'TEXT_TOO_LONG' && L[8].code === 'NOT_FOUND' && L[9].code === 'BAD_ARGS' && L[10].items.length === 1,
  '通道语义：同义并入（hits 2）/ 提议 → 采纳 / 改写 / 停用 / 超 120 字 TEXT_TOO_LONG / 删不存在 NOT_FOUND / 非法 op BAD_ARGS / 删除');
  const par = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-db-pg-parity.js')], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  const out = String(par.stdout || '');
  ok(par.status === 0 && /✓ \[\d+\] createNotebook nb4（带 teacherPrefs）/.test(out) && /✓ \[\d+\] nb2 没带偏好 → 无 teacherPrefs 键/.test(out) && /✓ \[\d+\] updateNotebook nb4 偏好/.test(out),
    'verify-db-pg-parity：两个后端建课带偏好 / 读回 / 没带无键 / 更新逐项一致（createNotebook 白名单两边同步）');

  // 不满意 → proposed（真 review handler，pglite）
  const reg = new Map();
  require(path.join(ROOT, 'src/main/ipc/v2/review.handlers.js')).register({ handle: (ch, fn) => reg.set(ch, fn) }, () => ({ db: pgDb }));
  process.env.YUKE_FEEDBACK_JSONL_DIR = tmp('yuke-prefs-jsonl-');
  const nb2 = await pgDb.createNotebook({ name: '不满意课', totalHours: 4 });
  const rj1 = await reg.get('v2:rejectArtifact')({}, { notebookId: nb2.id, stage: 'ppt', lessonNumber: 1, artifactId: 3, machineStatus: 'ok', reasons: ['case-too-generic', 'other'], note: '案例换成本地企业' });
  const rj2 = await reg.get('v2:rejectArtifact')({}, { notebookId: nb2.id, stage: 'ppt', lessonNumber: 2, artifactId: 4, machineStatus: 'ok', reasons: ['case-too-generic'], note: '' });
  const items = P.readPrefs(await pgDb.getNotebookById(nb2.id)).items;
  const map = P.rejectReasonMap();
  ok(rj1.success && JSON.stringify(Object.keys(rj1.data)) === JSON.stringify(['escalate', 'totalRejects', 'machineMissed']) && items.length === 2 && items.every((x) => x.status === 'proposed' && x.stages.join() === 'ppt' && x.source.kind === 'reject_ledger')
    && items[0].text === map['case-too-generic'] && items[0].hits === 2 && items[1].text === '案例换成本地企业' && P.prefsBlock({ teacherPrefs: { v: 1, items } }, { stage: 'ppt', lessonNumber: 1 }) === '',
  '标「不满意」→ 规范句 + 老师原话写成 proposed（第二次同原因并入、hits 2）；不注入；通道返回形状不变');
  try { fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(tmpRoot, { recursive: true, force: true }); fs.rmSync(process.env.YUKE_FEEDBACK_JSONL_DIR, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}

// ════════════════════════════════════════════════════════════════════════
// ④ 接线
// ════════════════════════════════════════════════════════════════════════
function partWiring() {
  console.log('\n④ 接线');
  const kg = stripComments(read('src/main/services/knowledge-graph.service.js'));
  const srcFiles = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(js|jsx)$/.test(f.name)) srcFiles.push(p); } };
  walk(path.join(ROOT, 'src'));
  const callers = srcFiles.filter((p) => /prefsBlock\(/.test(stripComments(fs.readFileSync(p, 'utf8')))).map((p) => path.relative(ROOT, p).replace(/\\/g, '/'));
  const lectureContext = stripComments(read('src/main/services/lecture-context.service.js'));
  ok(/teacher-prefs\.service'\)\.prefsBlock\(notebook, \{ stage: \(opts && opts\.stage\) \|\| null/.test(kg)
    && /prefsBlock\(notebook, \{ stage:'lecture', lessonNumber:ln \}\)/.test(lectureContext)
    && JSON.stringify(callers.sort()) === JSON.stringify(['src/main/services/knowledge-graph.service.js', 'src/main/services/lecture-context.service.js', 'src/main/services/teacher-prefs.service.js']),
    `偏好仅经通用上下文及当前课次讲稿上下文注入，讲稿固定lecture环节——${callers.join('、')}`);
  const sites = [];
  for (const p of srcFiles) {
    const t = stripComments(fs.readFileSync(p, 'utf8'));
    for (const m of t.matchAll(/contextInjectionText\(([^;]*?)\)(?:;|\s*\}|\s*$)/gm)) if (!/function contextInjectionText/.test(t.slice(Math.max(0, m.index - 10), m.index + 30))) sites.push({ f: path.relative(ROOT, p).replace(/\\/g, '/'), args: m[1] });
  }
  const real = sites.filter((s) => !/services\/knowledge-graph\.service\.js$/.test(s.f));
  const want = { 'design.handlers.js': 'design', 'homework.handlers.js': 'homework', 'quiz.handlers.js': 'quiz', 'lesson.handlers.js': 'lecture', 'micro-video.handlers.js': 'video', 'ppt.handlers.js': 'ppt' };
  const okSites = real.filter((s) => { const w = want[path.basename(s.f)]; return w && new RegExp(`stage: '${w}'`).test(s.args); });
  const studio=real.filter(s=>s.f==='src/main/services/stage-unit-review.service.js' && /data\.book,ln,\{stage\}/.test(s.args));
  const lectureHandler = stripComments(read('src/main/ipc/v2/lesson.handlers.js'));
  ok(real.length===7 && okSites.length===6 && studio.length===1
    && /lecture-context\.service'\)\.build\(\{ notebook:nb, lessonNumber:Number\(lessonNumber\) \|\| 0, artifacts \}\)/.test(lectureHandler),
    '六处通用生成调用带固定环节；讲稿经当前课次来源入口；四环节审阅按当前课次读取偏好');
  const reg = read('src/main/ipc/_registry.js');
  const h = read('src/main/ipc/v2/teacher-prefs.handlers.js');
  ok(/require\('\.\/v2\/teacher-prefs\.handlers'\)/.test(reg) && /v2TeacherPrefsHandlers\.register\(ipcMain, getDeps\)/.test(reg) && ['v2:teacherPrefsList', 'v2:teacherPrefsSave'].every((c) => h.includes(`ipcMain.handle('${c}'`)) && !/v2:teacherPrefs/.test(read('src/main/index.js')),
    '通道经 _registry 注册（H2，index.js 零新增）');
  const pre = read('src/preload/index.js');
  ok(/teacherPrefsListV2:/.test(pre) && /teacherPrefsSaveV2:/.test(pre), 'preload 暴露 teacherPrefsListV2 / teacherPrefsSaveV2');
  const gj = read('scripts/gen-job-channels.js'); const jc = JSON.parse(read('src/main/jobs/job-channels.json'));
  ok(['v2:teacherPrefsList', 'v2:teacherPrefsSave'].every((c) => gj.includes(`'${c}'`) && !jc.channels.includes(c)), 'gen-job-channels EXCLUDE 两个秒级通道，job-channels.json 不含它们');
  const cf = stripComments(read('src/main/ipc/v2/course-flow.handlers.js'));
  // D2 改口（2026-09-30）：D1 的 proposeFlowPrefs（样章通过 / steer 都写 proposed）拆成两条——样章通过仍写 proposed（总理由 + 逐件理由，来源 sample_edit）；
  //   steer 改为在登记重做之前写一条按节**生效**偏好（来源 steer），不再写 sample_reject 提议。
  ok(/async function proposeApprovePrefs/.test(cf) && /kind: 'sample_edit'/.test(cf) && /prefsSvc\.proposeMany\(/.test(cf) && /feedback\.record\('sample_edit'/.test(cf) && /feedback\.record\('steer'/.test(cf)
    && /async function writeSteerPref/.test(cf) && /status: 'active'/.test(cf) && /source: \{ kind: 'steer'/.test(cf) && !/sample_reject/.test(cf),
  '课程会话：样章通过在转移落库后写 proposed（sample_edit：总理由 + 逐件理由）+ 反馈台账；steer 在登记重做前写按节生效偏好（steer）+ 台账；不再产出 sample_reject');
  const kgs = stripComments(read('src/main/services/knowledge-graph.service.js'));
  ok(/lessonNumber: Number\(\(opts && opts\.prefsLessonNumber\) \|\| lessonNumber\) \|\| 0/.test(kgs) && /prefsLessonNumber: Number\(lessonMeta && lessonMeta\.lessonNumber\) \|\| 0/.test(read('src/main/ipc/v2/ppt.handlers.js')) && /prefsLessonNumber: lessonNumber \}/.test(read('src/main/ipc/v2/quiz.handlers.js')),
    'D2 顺修：课件 / 测验两处注入的节次历来是 0 → 按节偏好对不上；只给偏好块传真节次（prefsLessonNumber），课程事实 / 知识层仍用原 lessonNumber（金样不动）');
  const rh = stripComments(read('src/main/ipc/v2/review.handlers.js'));
  ok(/rejectReasonPrefs\(/.test(rh) && /proposeMany\(/.test(rh), 'v2:rejectArtifact：不满意 → 映射表 → proposed');
  const svc = stripComments(read('src/main/services/teacher-prefs.service.js'));
  ok(!/aiClient|createAiClient|chatJson|fetch\(/.test(svc) && fs.existsSync(path.join(ROOT, 'prompts/teacher-prefs/block-header.md')) && fs.existsSync(path.join(ROOT, 'prompts/teacher-prefs/reject-reasons.md')), '偏好服务零 AI；块标题与映射表在 prompts/teacher-prefs/（H5）');
  const panel = read('src/renderer/src/v2/flow/PrefsPanel.jsx');
  ok(/teacherPrefsListV2/.test(panel) && /teacherPrefsSaveV2/.test(panel) && /FlowModal/.test(panel) && !/createPortal/.test(panel.replace(/\/\*[\s\S]*?\*\//g, '')) && /PrefsPanel/.test(read('src/renderer/src/v2/flow/FlowSidePanel.jsx')) && /PrefsPanel/.test(read('src/renderer/src/v2/flow/AcceptanceBoard.jsx')) && !/PrefsPanel/.test(read('src/renderer/src/v2/V2App.jsx')),
    'PrefsPanel：接样章右栏 + 验收页；弹窗走 FlowModal（createPortal + .v2-modal-mask）；V2App 不碰（F101）');
  const gate = JSON.parse(read('package.json')).scripts['verify:gate'] || '';
  ok(/verify-teacher-prefs\.js/.test(gate) && /verify-teacher-prefs\.js/.test(JSON.parse(read('package.json')).scripts['verify:teacher-prefs'] || ''), '进 verify:gate，另设 npm run verify:teacher-prefs');
}

// ════════════════════════════════════════════════════════════════════════
// ⑤ D2 一句话引导 · 真 prompt 层（capture --cases steer：真 boot + 真 handler + 假 fetch）
// ════════════════════════════════════════════════════════════════════════
function partSteer() {
  console.log('\n⑤ D2 一句话引导：各环节 steer → 该环节该节的 userPrompt 含这句话、其它节不含（真 handler，假 fetch）');
  const gold = G.loadGolden(G.FIXTURE_DIR).cases['gz-full'];
  const S = capture('steer');
  if (S.error) { ok(false, S.error); return; }
  const cur = S.g.cases['gz-steer'];
  const diff = Object.keys(gold).filter((ch) => JSON.stringify(gold[ch].callShas) !== JSON.stringify((cur[ch] || {}).callShas));
  ok(diff.length === 0, `steer 用例在写偏好之前的 ${Object.keys(gold).length} 条链与金样 gz-full 逐字相等（空偏好 = 金样）${diff.length ? ' ← 不同：' + diff.join(', ') : ''}`);
  const cf = require(path.join(ROOT, 'src/main/ipc/v2/course-flow.handlers.js'));
  const lines = [];
  let bad = [];
  for (const st of ['ppt', 'lecture', 'quiz', 'homework', 'video']) {
    const say = G.STEER_SAY[st];
    const sIn = cf.steerPrefInput({}, { item: `L1:${st}`, note: say });
    const block = P.prefsBlock({ teacherPrefs: P.addItem(P.emptyPrefs(), sIn.input, { now: NOW }).prefs }, { stage: st, lessonNumber: 1 });
    const [pre, post] = WRAP[st];
    const l1 = cur[`steer-${st}-L1`].calls; const l2 = cur[`steer-${st}-L2`].calls;
    const withSay = l1.filter((x) => x.user.includes(say)).length;
    const restored = l1.map((x) => ({ ...x, user: x.user.replace(pre + block + post, '') })).map((x) => G.callSha(x)).sort();
    const same = JSON.stringify(restored) === JSON.stringify(gold[`${st}-L1`].callShas.slice().sort());
    lines.push(`${st} ${withSay}/${l1.length}`);
    if (!(withSay >= 1 && block.includes(`【${P.STAGE_LABEL[st]}·本节】${say}`) && !l2.some((x) => x.user.includes(say)) && same && l1.length === gold[`${st}-L1`].callCount)) bad.push(`${st}（含 ${withSay}/${l1.length}，第 2 节含 ${l2.filter((x) => x.user.includes(say)).length}，去块后同金样 ${same}）`);
  }
  ok(bad.length === 0, `课件 / 讲稿 / 测验 / 作业 / 微课各一条 steer：第 1 节该环节 userPrompt 含这句话（${lines.join('、')} 次调用），第 2 节零出现；去掉偏好块后与金样逐字相等、调用次数与金样相同（零新增 AI 调用）${bad.length ? ' ← ' + bad.join('；') : ''}`);
  const dl1 = cur['steer-design-L1'].calls; const dl2 = cur['steer-design-L2'].calls;
  const dsay = G.STEER_SAY.design;
  ok(dl1.length === gold['design-L1'].callCount && dl1.every((x) => x.user.split(dsay).length - 1 >= 2) && !dl2.some((x) => x.user.includes(dsay)),
    '教学设计 steer：第 1 节 userPrompt 里这句话出现两处（teacherInstruction + 偏好块，两处一致），第 2 节零出现；调用次数同金样');
  const pc = cur['steer-ppt-L2-course'].calls;
  ok(pc.filter((x) => x.user.includes(G.STEER_SAY.ppt)).length === cur['steer-ppt-L1'].calls.filter((x) => x.user.includes(G.STEER_SAY.ppt)).length && pc.length === gold['ppt-L1'].callCount,
    `「升为全课」（lessonScope=null）后第 2 节课件也带上这句话（${pc.filter((x) => x.user.includes(G.STEER_SAY.ppt)).length}/${pc.length} 次调用：单页详情带、大纲规划与视觉叙事板本来就不走注入口）`);
  try { fs.rmSync(S.out, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}

(async () => {
  partPure();
  partGolden();
  partSteer();
  await partBackends();
  partWiring();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { await require(path.join(ROOT, 'src/main/database/db-pg.js')).closeAll(); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
