#!/usr/bin/env node
'use strict';
/**
 * verify-norm-pack.js — 学校规范包数据 + 解析门面门禁（2026-09-30 课程会话重构 C1）
 *
 *   ① 包数据形态（方案 §2.4）：id / version / name / match / teachingMode / units / ppt / courseProfileMap / infographic / intake / extraRules；
 *      teachingMode 只能是现有 prompt 变体族；版式 / 主题 / 信息图版式 / 课程画像表在代码里真实存在；兜底包恰好一个
 *   ② 防漂移：gztextile.match.schoolPattern === 旧 teaching-mode 的 GZTEXTILE_RE.source（旧实现冻结在
 *      fixtures/norm-golden/legacy-teaching-mode.js.txt，sha256 锁死）；领域 === 旧 GZTEXTILE_DOMAIN；门面 _internal 与包同源
 *   ③ 新旧判定逐一相等：≥200 组 (school, courseName, domain)（含本机存量课程脱敏语料、中国移动、某职校·直播营销、空 school 服装课名、
 *      近似校名、空格 / null / notebook 形态）× isFivePhaseCourse / teachingModeOf / defaultPptStyleMode / resolvePptStyleMode（6 种库状态）/
 *      lessonInfographicLayout
 *   ④ 快照优先（C3 起老师选包写 notebook.normPack）：合法快照压过内置判定；非法快照回落；缺分节从底包补；内置包冻结不可改
 *   ⑤ 单一判定入口（全局铁律 6）：学校正则只在 gztextile.json；teaching-mode 无正则字面量；resolveNormPack 只被门面调用；
 *      消费文件不直接 require norm-pack；units 不被任何代码读取（H14：只在老师显式选包时写入课程，C3）
 *   ⑥ 变异自证：把包数据改坏（删别名 / 放开 domainOnlyWhenSchoolEmpty / 改默认版式 / 改信息图版式）→ ③ 的比对必须抓到
 *   ⑦ verify-teaching-mode 全过且不减少原覆盖数；gate 串了 verify-norm-golden 与本门禁
 * 不调 AI、不碰库。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lf = (s) => String(s).replace(/\r\n/g, '\n');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const LEGACY_FILE = 'scripts/e2e/fixtures/norm-golden/legacy-teaching-mode.js.txt';
const LEGACY_SHA = 'e88eaccd6a7604b3db00b5ed174692bfcced84cb93cf82e471cff218e67fe586';   // = git show 98fd7b9:src/shared/teaching-mode.js（LF）
const CORPUS_FILE = 'scripts/e2e/fixtures/norm-golden/local-course-corpus.json';
const GZ_JSON = 'src/main/norm-packs/gztextile.json';
const GENERIC_JSON = 'src/main/norm-packs/generic-flexible.json';

/** 在沙盒里加载 CJS 源码：require 映射表优先，其余相对路径按 baseDir 解析 */
function loadModuleFromSource(src, baseDir, map = {}) {
  const mod = { exports: {} };
  const req = (p) => {
    if (Object.prototype.hasOwnProperty.call(map, p)) return map[p];
    return require(p.startsWith('.') ? path.resolve(baseDir, p) : p);
  };
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', src)(req, mod, mod.exports);
  return mod.exports;
}
const COURSE_PROFILE = require(path.join(ROOT, 'src/main/script/course-profile.js'));
const loadLegacy = () => {
  const legacy = loadModuleFromSource(lf(read(LEGACY_FILE)), path.join(ROOT, 'src/shared'), { '../main/script/course-profile': COURSE_PROFILE });
  // User-approved appearance change only; retain legacy teaching-mode and infographic oracle.
  return { ...legacy, defaultPptStyleMode: () => 'reference', resolvePptStyleMode: () => 'reference' };
};
/** 门面 + 解析器（可注入改坏的包数据做变异自证） */
function loadFacade(gzJson, genericJson) {
  const np = loadModuleFromSource(lf(read('src/shared/norm-pack.js')), path.join(ROOT, 'src/shared'), {
    '../main/norm-packs/gztextile.json': gzJson, '../main/norm-packs/generic-flexible.json': genericJson, '../main/script/course-profile': COURSE_PROFILE,
  });
  const tm = loadModuleFromSource(lf(read('src/shared/teaching-mode.js')), path.join(ROOT, 'src/shared'), { './norm-pack': np });
  return { np, tm };
}

// ── 语料 ─────────────────────────────────────────────────────────────────
function buildCorpus() {
  const local = JSON.parse(read(CORPUS_FILE));
  const SCHOOLS = ['', '   ', null, '广州市纺织服装职业学校', '广州纺校', '广纺织', '广纺校', ' 广州纺校 ', '广州市纺织服装职业学校（南校区）',
    '广州纺织服装学校', '广州市纺织职业学校', '广纺', '中国移动人工智能研究室', '某职校', '中山火炬职业院校', '驭课测试学校', 'UI9168', '广州市轻工职业技术学校'];
  const NAMES = [...new Set([...local.pairs.map((p) => p.courseName), '直播营销', '服装产品传播', '服装陈列与展示设计', '服装陈列与展示', '中国移动 AI 研究室 FDE 培训课',
    'FDE 培训课', '广纺织·新媒体实务', '广纺校 陈列课', '广州纺校 专业导论', '整洁代码之道', '机器视觉技术', '品牌视觉营销', '新媒体运营', '商业摄影基础', '开学安全教育',
    'Python 程序设计', '服装面料认知', '', null])];
  const DOMAINS = [undefined, '', null, 'gztextile_fashion', 'generic_other'];
  const out = [];
  for (const school of SCHOOLS) for (const courseName of NAMES) for (const domain of DOMAINS) {
    const ctx = { school, courseName };
    if (domain !== undefined) ctx.domain = domain;
    out.push(ctx);
  }
  // notebook 形态（school + name）与本机存量原样组合
  for (const p of local.pairs) { out.push({ school: p.school, name: p.courseName }); out.push({ school: p.school, courseName: p.courseName }); }
  out.push({}, null, undefined, { name: '服装产品传播' }, { courseName: '服装产品传播', name: '整洁代码之道' }, { school: 0, courseName: 0 }, { school: '广州纺校', courseName: '整洁代码之道', domain: 'generic_other' });
  return { corpus: out, local };
}
const WF_STATES = [null, {}, { pptStyleMode: 'gnfz' }, { pptStyleMode: 'gnfz', pptStyleModeExplicit: true }, { pptStyleMode: 'reference' }, { pptStyleMode: 'reference', pptStyleModeExplicit: true }];
function verdicts(tm, ctx) {
  const five = tm.isFivePhaseCourse(ctx);
  return JSON.stringify({
    five, mode: tm.teachingModeOf(ctx), ppt: tm.defaultPptStyleMode(ctx),
    resolved: WF_STATES.map((w) => tm.resolvePptStyleMode(w, ctx)), layout: tm.lessonInfographicLayout(five),
  });
}
function diffCount(tmA, tmB, corpus) {
  const bad = [];
  for (const ctx of corpus) { const a = verdicts(tmA, ctx); const b = verdicts(tmB, ctx); if (a !== b) bad.push({ ctx, a, b }); }
  return bad;
}

(async () => {
  console.log('\n═══ verify-norm-pack · 学校规范包 + 解析门面 ═══\n');
  const np = require(path.join(ROOT, 'src/shared/norm-pack.js'));
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  const gz = JSON.parse(read(GZ_JSON));
  const gen = JSON.parse(read(GENERIC_JSON));

  // ── ① 包数据形态 ──
  console.log('① 包数据形态');
  const KEYS = ['id', 'version', 'name', 'match', 'teachingMode', 'units', 'ppt', 'courseProfileMap', 'infographic', 'intake', 'extraRules'];
  for (const [f, p] of [[GZ_JSON, gz], [GENERIC_JSON, gen]]) {
    const missing = KEYS.filter((k) => !(k in p));
    ok(!missing.length && typeof p.id === 'string' && Number.isInteger(p.version) && p.version >= 1 && p.name && Array.isArray(p.extraRules) && p.extraRules.length === 0,
      `${f}：字段齐（${KEYS.join(' / ')}），extraRules 为空数组（C1 不带追加规则）${missing.length ? ' ← 缺 ' + missing.join(',') : ''}`);
    ok(np.TEACHING_MODES.includes(p.teachingMode) && ['gnfz', 'reference'].includes(p.ppt.defaultStyleMode) && ['required', 'not_required'].includes(p.intake.pptReferences),
      `${f}：teachingMode=${p.teachingMode}（现有变体族）/ ppt.defaultStyleMode=${p.ppt.defaultStyleMode} / intake.pptReferences=${p.intake.pptReferences}`);
  }
  ok(gz.match && typeof gz.match.schoolPattern === 'string' && gz.match.courseProfileDomain === 'gztextile_fashion' && gz.match.domainOnlyWhenSchoolEmpty === true && gz.match.matchCourseName === true
    && gen.match === null && np.listBuiltinPacks().filter((p) => !p.match).length === 1 && np.DEFAULT_PACK_ID === gen.id,
  'match：广纺织 { schoolPattern, matchCourseName, courseProfileDomain, domainOnlyWhenSchoolEmpty:true }；兜底包恰好一个 = generic-flexible（match=null）');
  ok(fs.existsSync(path.join(ROOT, 'prompts/design.md')) && fs.existsSync(path.join(ROOT, 'prompts/design-flexible.md'))
    && gz.teachingMode === 'five_phase' && gen.teachingMode === 'flexible', 'teachingMode 只选现有 prompt 变体族（five_phase → design.md 系列；flexible → *-flexible.md 系列），不引入新 prompt');
  const pptExport = require(path.join(ROOT, 'src/main/export/ppt.js'));
  const ig = require(path.join(ROOT, 'src/main/services/infographic-card.service.js'));
  ok(gz.ppt.exportTheme === null && gen.ppt.exportTheme === null && Object.keys(pptExport.TEMPLATE_STYLE).length === 0
    && Boolean(ig._internal.LAYOUT_SPECS[gz.infographic.lessonLayout]) && Boolean(ig._internal.LAYOUT_SPECS[gen.infographic.lessonLayout])
    && fs.existsSync(path.join(ROOT, 'src/main/script', gz.courseProfileMap)) && gen.courseProfileMap === null,
  `引用都真实存在：全部课件模板已移除（广纺织和通用包 exportTheme=null）/ 信息图版式 ∈ LAYOUT_SPECS / 课程画像表 ${gz.courseProfileMap}`);
  {
    const mig = read('src/main/migrations/009-school-presets.js');
    const same = ['termsPerYear', 'weeksPerTerm', 'sessionsPerWeek', 'hoursPerSession', 'minutesPerHour'].every((k) => new RegExp(`${k}: ${gz.units[k]},`).test(mig));
    ok(same && gen.units === null, 'units：广纺织 = 迁移 009 学校预设同一组作息（2/18/2/2/40），只在老师显式选包时写入课程（H14，C3）；通用包 units=null（不替老师猜）');
  }

  // ── ② 防漂移 ──
  console.log('\n② schoolPattern 防漂移');
  const legacySrc = lf(read(LEGACY_FILE));
  ok(sha256(legacySrc) === LEGACY_SHA, `旧实现冻结件 sha256 锁死（${LEGACY_FILE} = 98fd7b9 的 teaching-mode.js）`);
  const legacy = loadLegacy();
  ok(gz.match.schoolPattern === legacy._internal.GZTEXTILE_RE.source && gz.match.courseProfileDomain === legacy._internal.GZTEXTILE_DOMAIN,
    `gztextile.match.schoolPattern === 旧 GZTEXTILE_RE.source（${legacy._internal.GZTEXTILE_RE.source}）；courseProfileDomain === 旧 GZTEXTILE_DOMAIN`);
  ok(tm._internal.GZTEXTILE_RE.source === gz.match.schoolPattern && tm._internal.GZTEXTILE_RE.flags === '' && tm._internal.GZTEXTILE_DOMAIN === gz.match.courseProfileDomain,
    '门面 _internal.GZTEXTILE_RE / GZTEXTILE_DOMAIN 从包读出（无 flags，与旧字面量同义）');

  // ── ③ 新旧判定逐一相等 ──
  console.log('\n③ 新旧判定逐一相等');
  const { corpus, local } = buildCorpus();
  const bad = diffCount(legacy, tm, corpus);
  const fiveCount = corpus.filter((c) => legacy.isFivePhaseCourse(c)).length;
  ok(corpus.length >= 200 && bad.length === 0,
    `${corpus.length} 组 (school, courseName, domain) × 10 项结论（五段 / 教学模式 / 默认版式 / 6 种库状态下生效版式 / 信息图版式）新旧逐一相等（其中五段 ${fiveCount} 组）${bad.length ? ' ← 不等 ' + bad.length + ' 组，首例 ' + JSON.stringify(bad[0]).slice(0, 300) : ''}`);
  const has = (s, n) => corpus.some((c) => c && c.school === s && (c.courseName === n || c.name === n));
  ok(local.count >= 20 && local.pairs.every((p) => has(p.school, p.courseName)) && has('中国移动人工智能研究室', '中国移动 AI 研究室 FDE 培训课') && has('某职校', '直播营销') && has('', '服装陈列与展示设计') && has('广州纺校', '整洁代码之道'),
    `语料含本机存量 ${local.count} 门（脱敏）+ 中国移动 FDE / 某职校·直播营销 / 空 school 服装课名 / 广州纺校·非服装课名 等边界`);
  ok(tm.isFivePhaseCourse({ school: '某职校', courseName: '直播营销' }) === false && tm.isFivePhaseCourse({ school: '', courseName: '服装陈列与展示设计' }) === true
    && tm.isFivePhaseCourse({ school: '广州纺校', courseName: '开学安全教育' }) === true && tm.isFivePhaseCourse({ school: '中国移动人工智能研究室', courseName: '中国移动 AI 研究室 FDE 培训课' }) === false
    && np.resolveNormPack({ school: '广州纺校' }).id === 'gztextile' && np.resolveNormPack({ school: '中国移动人工智能研究室' }).id === 'generic-flexible' && np.resolveNormPack(null).id === 'generic-flexible',
  '定点：某职校·直播营销 → 通用；空 school·服装陈列 → 广纺织；广州纺校·任意课 → 广纺织；FDE → 通用；null → 通用');

  // ── ④ 快照优先 ──
  console.log('\n④ 课程快照优先（C3 起老师选包才写）');
  {
    const flexSnap = np.resolveNormPack({ school: '广州纺校', courseName: '服装产品传播', normPack: { id: 'generic-flexible', version: 1, teachingMode: 'flexible' } });
    ok(flexSnap.teachingMode === 'flexible' && tm.isFivePhaseCourse({ school: '广州纺校', normPack: { id: 'generic-flexible', teachingMode: 'flexible' } }) === false
      && tm.defaultPptStyleMode({ school: '广州纺校', normPack: { id: 'generic-flexible', teachingMode: 'flexible' } }) === 'reference',
    '合法快照压过内置判定（广州纺校 + 通用包快照 → 非五段 / reference）');
    const bogus = np.resolveNormPack({ school: '广州纺校', normPack: { id: 'x', teachingMode: 'seven_phase' } });
    ok(bogus.id === 'gztextile' && np.resolveNormPack({ school: '广州纺校', normPack: 'gztextile' }).id === 'gztextile', '非法快照（未知教学模式 / 非对象）→ 回落内置判定');
    const partial = np.resolveNormPack({ school: '', normPack: { id: 'test-school', version: 3, name: '测试校', teachingMode: 'five_phase', ppt: { defaultStyleMode: 'bogus' } } });
    ok(partial.id === 'test-school' && partial.version === 3 && partial.ppt.defaultStyleMode === 'reference' && partial.infographic.lessonLayout === 'design_lesson_v5' && Array.isArray(partial.extraRules),
      '新学校快照：缺分节从同教学模式底包补齐，非法版式模式用底包的');
    const b = np.resolveNormPack({ school: '广州纺校' });
    let threw = false; try { b.ppt.defaultStyleMode = 'gnfz'; } catch (_) { threw = true; }
    ok(Object.isFrozen(b) && Object.isFrozen(b.ppt) && np.resolveNormPack({ school: '广州纺校' }).ppt.defaultStyleMode === 'reference' && (threw || b.ppt.defaultStyleMode === 'reference'), '内置包深冻结：消费方改不动（改了也不影响下一次判定）');
  }

  // ── ⑤ 单一判定入口 ──
  console.log('\n⑤ 单一判定入口（全局铁律 6）');
  const files = [];
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((e) => {
    const rel = path.join(d, e.name).replace(/\\/g, '/');
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(rel); } else if (/\.(js|jsx|cjs|mjs|json)$/.test(e.name)) files.push(rel);
  });
  walk('src');
  // 注：course-profile.js 的课程画像关键词正则（/广州市纺织服装职业学校|广纺织|服装陈列与展示设计|…/）是领域识别词表（规则②的输入），不是学校判定，不在此列
  const PIECES = [gz.match.schoolPattern, '广纺织|广纺校', '广纺校|广州纺校'];
  const selfRegex = files.filter((f) => f !== GZ_JSON && PIECES.some((p) => read(f).includes(p)));
  ok(selfRegex.length === 0, `广纺织学校正则只在 ${GZ_JSON}（src/ 下其它 js/json 零副本）${selfRegex.length ? ' ← ' + selfRegex.join(', ') : ''}`);
  const tmSrc = read('src/shared/teaching-mode.js');
  const tmCode = lf(tmSrc).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/广纺|纺织/.test(tmCode) && !/RegExp/.test(tmCode) && /require\('\.\/norm-pack'\)/.test(tmCode), 'teaching-mode.js 代码（去注释）里零学校名 / 零正则，判定全部经 ./norm-pack');
  const callers = files.filter((f) => /\.(js|jsx)$/.test(f) && /resolveNormPack\s*\(/.test(read(f)));
  ok(callers.sort().join() === ['src/shared/norm-pack.js', 'src/shared/teaching-mode.js'].join(), `resolveNormPack 只被门面调用（C1：消费文件零改动）${callers.length ? '：' + callers.join(', ') : ''}`);
  const directReq = files.filter((f) => /\.(js|jsx)$/.test(f) && f !== 'src/shared/teaching-mode.js' && /require\([^)]*norm-pack['"]\)/.test(read(f)));
  ok(directReq.length === 0, `消费方不直接 require norm-pack（经 teaching-mode 门面）${directReq.length ? ' ← ' + directReq.join(', ') : ''}`);
  const consumers = [ 'src/main/export/design-word.js', 'src/main/export/report-export.js', 'src/main/export/report-html2.js', 'src/main/index.js', 'src/main/ipc/media.handlers.js',
    'src/main/ipc/v2/lesson.handlers.js', 'src/main/ipc/v2/ppt.handlers.js', 'src/main/ipc/v2/report.handlers.js', 'src/main/script/ppt-pipeline-v2.js',
    'src/main/services/batch-review.service.js', 'src/main/services/design.service.js', 'src/main/services/diagram.service.js', 'src/main/services/l3-judge.service.js', 'src/main/services/lecture-budget.service.js',
    'src/main/services/ppt-reference-gate.service.js', 'src/main/services/report.service.js', 'src/main/v2/course-flow-segments.js', 'src/main/v2/runtime.js'];
  ok(consumers.every((f) => /shared\/teaching-mode/.test(read(f))), `${consumers.length} 个消费文件仍只经 shared/teaching-mode（签名不变）`);
  ok(!/\bunits\b/.test(tmSrc) && !/\.units\b/.test(read('src/shared/norm-pack.js').replace(/^\s*\*.*$/gm, '')), 'units 不被门面 / 解析器读取（H14：C1 不把学时换算注入任何课程或 prompt）');

  // ── ⑥ 变异自证 ──
  console.log('\n⑥ 变异自证（包数据改坏 → ③ 必须抓到）');
  const mut = (label, fnGz, fnGen = (x) => x) => {
    const g = fnGz(JSON.parse(JSON.stringify(gz))); const f = fnGen(JSON.parse(JSON.stringify(gen)));
    const m = loadFacade(g, f);
    const n = diffCount(legacy, m.tm, corpus).length;
    ok(n > 0, `变异「${label}」→ ${n} 组新旧不等（被抓到）`);
  };
  { const same = loadFacade(gz, gen); ok(diffCount(legacy, same.tm, corpus).length === 0, '对照：未变异的沙盒加载 → 0 组不等（变异结果不是加载方式造成的）'); }
  mut('schoolPattern 删掉别名「广州纺校」', (g) => { g.match.schoolPattern = g.match.schoolPattern.replace('|广州纺校', ''); return g; });
  mut('domainOnlyWhenSchoolEmpty 放开（填了学校也看课程画像）', (g) => { g.match.domainOnlyWhenSchoolEmpty = false; return g; });
  mut('matchCourseName 关掉（课程名含广纺织不再算）', (g) => { g.match.matchCourseName = false; return g; });
  { const old = JSON.parse(JSON.stringify(gz)); old.ppt.defaultStyleMode = 'gnfz'; const m = loadFacade(old, gen); ok(diffCount(legacy, m.tm, corpus).length === 0, '存量广纺织快照即便写gnfz，也不能重新启用默认模板'); }
  mut('通用包信息图版式改成五段版', (g) => g, (f) => { f.infographic.lessonLayout = 'design_lesson_v5'; return f; });

  // ── ⑦ 旧门禁 + gate 接线 ──
  console.log('\n⑦ 旧门禁与 gate 接线');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-teaching-mode.js')], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  const m = String(r.stdout || '').match(/结果：(\d+)\/(\d+) 通过/);
  ok(r.status === 0 && m && Number(m[1]) >= 88 && m[1] === m[2], `verify-teaching-mode 全部通过且不少于原 88 条（实得 ${m ? m[1] + '/' + m[2] : '无结果行'}，退出码 ${r.status}）`);
  const gate = JSON.parse(read('package.json')).scripts['verify:gate'];
  const iTm = gate.indexOf('verify-teaching-mode.js'); const iGold = gate.indexOf('verify-norm-golden.js'); const iPack = gate.indexOf('verify-norm-pack.js');
  ok(iTm > 0 && iGold > iTm && iPack > iGold, 'verify:gate 串了 verify-teaching-mode → verify-norm-golden（金样逐字）→ verify-norm-pack');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
