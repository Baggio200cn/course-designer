#!/usr/bin/env node
'use strict';
/**
 * run.js — 驭课评测 · 运行器（2026-10-05 Evals 重审 · 老师确认的设计稿）
 *
 *   真 boot + 真 handler + 内存库 + **真 ARK 调用**（开发侧独立 key）——与 scripts/e2e/capture-gz-golden.js 同一条生产路径，
 *   只是把假 AI 换成真 AI：
 *     教学设计  v2:generateDesign
 *     课件      v2:pptLessonBatchStep（规划 → 落库 → 质检；只出文字，不配图）
 *     讲稿      v2:lectureLessonBatchStep（专题讲义一步出稿，停在待确认）
 *
 *   每道题在**全新课程**里跑（独立租户 + 新课程，不受上一题残留影响）：
 *     · 输入 = 冻结的课程夹具（fixtures/courses/<课程>.json：课程信息 + 进度表 + 素材文字）；
 *     · 课件 / 讲稿题用**冻结的上游锚**（fixtures/anchors/<课程>/design-L<n>.json / ppt-L<n>.json）——
 *       课件分数变了一定是课件环节的原因；没有锚的题跳过并报出来（先跑设计、冻结锚，再跑下游）。
 *   每次调用都录下来（请求 / 回答 / token / 耗时），成绩单的花费与耗时、评判模型的输入、爬山时读失败记录都用这一份。
 *
 *   已知与线上不同处（记入每次运行的 meta，改变任何一项 = 成绩不可比）：
 *     · 检索只走关键词（YUKE_VECTOR_RETRIEVAL=0；线上有向量索引时走混合检索）；
 *     · 正向课件题只使用按课程单独确认、带来源指纹的冻结参考；
 *     · 课程级事实仅使用冻结夹具中已有的事实，并在建课后显式写入。
 *
 * 用法：
 *   node scripts/evals/run.js --out <目录> [--suite full|smoke] [--split train|heldout|all] [--products design,ppt,lecture]
 *                             [--courses fde,clean,gz] [--lessons 1,2] [--repeats 3] [--provider moma|ark] [--text-endpoint <模型ID或端点ID>] [--label 说明]
 *   同一个 --out 仅在内容指纹相同时续跑；旧目录无指纹或版本变化须用新目录，原结果不覆盖。
 *   基础设施/运行器仪器失败和缺锚题会补跑；真实产品失败保留，不重新抽样刷分。
 *   --model-revision <版本标识> 可记录端点部署版本；本地指纹无法查询服务商是否在后台重绑端点。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../..');
const R = (p) => require(path.join(ROOT, p));
const { casesFor, courseFixture, anchorPath, loadApprovedAnchor, DEFAULT_TEXT_EP } = require('./cases');
const { preflight, inspectCase, referenceSnapshot } = require('./fixture-preflight');
const graders = require('./graders');
const { gradeCtxOf, repairsOf } = require('./context');

const arg = (name, dflt = '') => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? String(process.argv[i + 1] || '') : dflt; };
const listArg = (name) => arg(name).split(',').map((x) => x.trim()).filter(Boolean);

const log = (s) => process.stdout.write(`[evals] ${s}\n`);

const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const FINGERPRINT_VERSION = 1;
const textFile = /\.(?:js|cjs|mjs|jsx|json|md|html|css|txt)$/i;
function fileManifest(root, dir, accept = textFile) {
  const files = [];
  const walk = (abs) => {
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const p = path.join(abs, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && accept.test(entry.name)) files.push({ path: path.relative(root, p).replace(/\\/g, '/'), sha256: sha(fs.readFileSync(p)) });
    }
  };
  walk(path.join(root, dir));
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

/** 只存路径和哈希；不读取密钥文件，不把素材或提示词原文放进 meta。 */
function createFingerprint(config, root = ROOT) {
  const manifests = {
    source: [...fileManifest(root, 'src'), ...fileManifest(root, 'resources')],
    prompts: fileManifest(root, 'prompts'),
    evaluators: fileManifest(root, 'scripts/evals', /\.(?:js|cjs|mjs)$/i),
    fixtures: fileManifest(root, 'scripts/evals/fixtures', /\.json$/i),
    dependencies: ['package.json', 'package-lock.json', 'scripts/dev-api-key.js'].map((p) => ({ path: p, sha256: fs.existsSync(path.join(root, p)) ? sha(fs.readFileSync(path.join(root, p))) : 'missing' })),
  };
  const groups = Object.fromEntries(Object.entries(manifests).map(([name, files]) => [name, { digest: sha(JSON.stringify(files)), files }]));
  const settings = { ...config, cases: [...config.cases].sort((a, b) => a.id.localeCompare(b.id, 'en')),
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    retrieval: 'keyword-only', references: 'independently-approved-course-reference-snapshots', courseFacts: 'frozen-fixture-after-create',
    modelRevision: config.modelRevision || 'unverified-provider-deployment',
  };
  const digest = sha(JSON.stringify({ version: FINGERPRINT_VERSION, settings, groups }));
  return { version: FINGERPRINT_VERSION, digest, settings, groups };
}

function resultFiles(out) { return fs.readdirSync(out).filter((f) => /\.r\d+\.json$/.test(f)); }
function verifyResult(r, c, repeat, fingerprint) {
  if (!r || r.fingerprint !== fingerprint.digest || r.repeat !== repeat || !r.case
    || ['id', 'course', 'lesson', 'product', 'split'].some((k) => r.case[k] !== c[k])) {
    throw new Error('结果指纹或考题身份不匹配，拒绝续跑；请使用新 --out 目录，原结果保留');
  }
}

/** 在读取开发 key / boot / 发请求之前完成检查；不对旧卷补盖新版本印章。 */
function prepareRun(out, fingerprint, meta) {
  fs.mkdirSync(out, { recursive: true });
  const metaFile = path.join(out, 'meta.json'); const existing = resultFiles(out);
  if (fs.existsSync(metaFile)) {
    let old; try { old = JSON.parse(fs.readFileSync(metaFile, 'utf8')); } catch (_) { throw new Error('meta 损坏，拒绝续跑；请使用新 --out 目录'); }
    if (!old.fingerprint || old.fingerprint.version !== FINGERPRINT_VERSION || old.fingerprint.digest !== fingerprint.digest
      || sha(JSON.stringify({ version: old.fingerprint.version, settings: old.fingerprint.settings, groups: old.fingerprint.groups })) !== old.fingerprint.digest) {
      throw new Error('运行目录缺少有效指纹或内容/配置已变化，拒绝续跑；请使用新 --out 目录，原结果保留');
    }
  } else if (existing.length) throw new Error('已有结果但缺 meta 指纹，拒绝续跑；请使用新 --out 目录');
  const expected = new Map(fingerprint.settings.cases.flatMap((c) => Array.from({ length: fingerprint.settings.repeats }, (_, i) => [`${c.id}.r${i + 1}.json`, { c, repeat: i + 1 }])));
  for (const f of existing) {
    let r; try { r = JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')); } catch (_) { throw new Error('结果文件损坏，无法核验其版本；请使用新 --out 目录'); }
    const e = expected.get(f); if (!e) throw new Error('目录包含本卷之外的结果，拒绝续跑；请使用新 --out 目录');
    verifyResult(r, e.c, e.repeat, fingerprint);
  }
  if (!fs.existsSync(metaFile)) fs.writeFileSync(metaFile, JSON.stringify({ ...meta, fingerprint }, null, 1));
  return metaFile;
}

function progressVerdict(c, r) {
  if (r.errorKind === 'fixture-blocked') return '正向考题前置资料未就绪，未评分';
  if (r.skipped) return `跳过（${r.skipped}）`;
  if (r.errorKind === 'infra') return `失败[infra] ${String(r.error || '').slice(0, 60)}`;
  if (r.errorKind === 'instrument' || r.instrument || (r.grade && (r.grade.instrumentErrors || []).length)) return '不可判定[运行器仪器问题]';
  // 留出题保护：进度日志不显示留出题的判定，也不打印产品错误或硬伤原文。
  if (c.split === 'heldout') return '已完成（留出题，不显示判定）';
  if (!r.artifact) return `失败[product] ${String(r.error || '生成失败').slice(0, 60)}`;
  if (!r.grade) return '不可判定[缺程序评分]';
  return r.grade.deliverable ? '合格' : `硬伤 ${(r.grade.hardFails || []).join(',')}`;
}

/** 实际运行循环；回归用注入的 runOne 检查落盘/续跑/故障继续，不模拟这层逻辑。 */
async function executeCases({ out, cases, repeats, fingerprint, runOne, checkFingerprint = () => {}, onProgress = log }) {
  let done = 0; let reused = 0; const total = cases.length * repeats;
  for (let repeat = 1; repeat <= repeats; repeat += 1) {
    for (const c of cases) {
      checkFingerprint();
      const file = path.join(out, `${c.id}.r${repeat}.json`);
      if (fs.existsSync(file)) {
        const old = JSON.parse(fs.readFileSync(file, 'utf8')); verifyResult(old, c, repeat, fingerprint);
        if (old.errorKind !== 'infra' && old.errorKind !== 'instrument' && !old.instrument && !old.skipped
          && !(old.grade && (old.grade.instrumentErrors || []).length)) { done += 1; reused += 1; continue; }
      }
      let r;
      try { r = await runOne(c, repeat); }
      catch (e) { r = { artifact: null, error: String(e && e.message || e), errorKind: INFRA_RE.test(String(e && e.message || e)) ? 'infra' : 'instrument' }; }
      if (!r || typeof r !== 'object') r = { artifact: null, error: '运行器未返回结果', errorKind: 'instrument' };
      let drift;
      try { checkFingerprint(); } catch (e) { drift = e; r = { ...r, errorKind: 'instrument', instrument: true, fingerprintMismatch: true, error: e.message }; }
      fs.writeFileSync(file, JSON.stringify({ ...r, case: c, repeat, at: new Date().toISOString(), fingerprint: fingerprint.digest }, null, 1));
      done += 1;
      onProgress(`${String(done).padStart(3)}/${total} ${c.id} r${repeat} · ${progressVerdict(c, r)} · ${(r.calls || []).length} 次调用 · ${r.cny == null ? '费用待对账' : '¥' + r.cny} · ${Math.round((Number(r.ms) || 0) / 1000)}s`);
      if (drift) throw drift;
    }
  }
  return { done, reused, total };
}

// ── 录音：包一层 fetch，记下每次文字调用 ─────────────────────────────────
const REC = { chain: null, calls: [] };
function installRecorder() {
  const real = global.fetch;
  global.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!/\/chat\/completions/.test(u)) return real(url, init);
    let body = {};
    try { body = JSON.parse(init.body || '{}'); } catch (_) { body = {}; }
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const text = (m) => (typeof (m && m.content) === 'string' ? m.content : JSON.stringify(m && m.content));
    const rec = {
      chain: REC.chain, model: body.model, temperature: body.temperature, max_tokens: body.max_tokens, reasoning_effort: body.reasoning_effort || null,
      system: text(msgs.find((m) => m.role === 'system')) || '', user: msgs.filter((m) => m.role === 'user').map(text).join('\n\n---\n\n'),
      output: '', tokensIn: 0, tokensOut: 0, reasoningTokens: 0, ms: 0, status: 0, error: '',
    };
    const t0 = Date.now();
    try {
      const res = await real(url, init);
      rec.status = res.status;
      try {
        const raw = await res.clone().text();
        let j = null;
        try { j = JSON.parse(raw); } catch (_) {
          // 流式：逐行 data: {...}
          const parts = raw.split('\n').filter((l) => l.startsWith('data:') && !/\[DONE\]/.test(l)).map((l) => { try { return JSON.parse(l.slice(5)); } catch (_) { return null; } }).filter(Boolean);
          if (parts.length) j = { choices: [{ message: { content: parts.map((p) => (p.choices && p.choices[0] && p.choices[0].delta && p.choices[0].delta.content) || '').join('') } }], usage: (parts.reverse().find((p) => p.usage) || {}).usage };
        }
        if (j) {
          rec.output = String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '');
          const us = j.usage || {};
          rec.tokensIn = Number(us.prompt_tokens) || 0; rec.tokensOut = Number(us.completion_tokens) || 0;
          rec.reasoningTokens = Number(us.completion_tokens_details && us.completion_tokens_details.reasoning_tokens) || 0;
          if (j.error) rec.error = String(j.error.message || j.error.code || '').slice(0, 200);
        }
      } catch (e) { rec.error = `录音读取失败：${e.message}`; }
      return res;
    } catch (e) { rec.error = String(e && e.message || e).slice(0, 200); throw e; }
    finally { rec.ms = Date.now() - t0; REC.calls.push(rec); }
  };
  return () => { global.fetch = real; };
}

const INFRA_RE = /夜跑基础设施预算|网络连接失败|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|timeout|超时|限流|429|5\d\d\b|突发流量|Too Many|rate limit|服务繁忙|overloaded/i;

async function main() {
  const OUT = path.resolve(arg('out') || path.join(ROOT, 'reports/evals/runs', new Date().toISOString().replace(/[:.]/g, '-')));
  const REPEATS = Number(arg('repeats', '1'));
  if (!Number.isInteger(REPEATS) || REPEATS < 1) throw new Error('--repeats 必须是正整数');
  const provider = arg('provider', 'moma');
  if (!['moma', 'ark'].includes(provider)) throw new Error('无效的评测服务商');
  const TEXT_EP = arg('text-endpoint', provider === 'moma' ? process.env.MOMA_EVAL_GENERATION_MODEL || 'deepseek-v4-pro-fy' : DEFAULT_TEXT_EP);
  if (!(provider === 'moma' ? /^[a-z0-9_.-]+$/i : /^ep-[a-z0-9_-]+$/i).test(TEXT_EP)) throw new Error('生成模型标识无效');
  if (!['full', 'smoke'].includes(arg('suite', 'full')) || !['train', 'heldout', 'all'].includes(arg('split', 'all'))) throw new Error('suite / split 参数无效');
  const selected = listArg('case-ids');
  const cases = casesFor({ suite: arg('suite', 'full'), split: arg('split', 'all'), products: listArg('products'), courses: listArg('courses'), lessons: listArg('lessons').map(Number) })
    .filter(item => !selected.length || selected.includes(item.id));
  if (selected.length && new Set(selected).size !== cases.length) throw new Error('--case-ids 含未知或不在指定范围内的题号');
  if (!cases.length) throw new Error('没有匹配的考题');
  const standaloneCheck = process.argv.includes('--preflight-only');
  const nightly = process.env.EVAL_NIGHTLY_PHASE === 'generation' && !standaloneCheck;
  const planned = nightly ? [] : preflight(cases);
  if (standaloneCheck) {
    process.stdout.write(JSON.stringify(planned, null, 2) + '\n');
    return;
  }
  const blocked = new Map(planned.filter(row => row.status !== 'ready').map(row => [row.id, row]));
  function blockedResult(c) {
    const row = blocked.get(c.id);
    return { artifact: null, errorKind: row.status, error: row.reason, preflight: row, calls: [] };
  }
  const packFile = arg('rule-pack');
  const rulePack = packFile ? JSON.parse(fs.readFileSync(path.resolve(packFile), 'utf8')) : null;
  if (packFile && (!rulePack?.id || !Number.isSafeInteger(rulePack.version)
    || !['five_phase', 'flexible'].includes(rulePack.teachingMode)
    || !Array.isArray(rulePack.extraRules) || rulePack.extraRules.some(rule => typeof rule.text !== 'string'))) {
    throw new Error('--rule-pack 需要规范包快照及已展开的规则文字');
  }
  const config = { provider, textEndpoint: TEXT_EP, modelRevision: arg('model-revision'), repeats: REPEATS, suite: arg('suite', 'full'), split: arg('split', 'all'), cases,
    ...(rulePack ? { rulePackHash: sha(JSON.stringify(rulePack)) } : {}) };
  const fingerprint = createFingerprint(config);
  const metaFile = prepareRun(OUT, fingerprint, {
    startedAt: new Date().toISOString(), label: arg('label'), git: (() => { try { return require('child_process').execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim(); } catch (_) { return ''; } })(),
    textEndpoint: TEXT_EP, provider, repeats: REPEATS, suite: config.suite, split: config.split,
    fidelityGaps: ['检索只走关键词', '课件只使用另行确认并冻结的课程参考', '课程级事实仅用冻结夹具中已有数据'],
  });
  const checkFingerprint = () => { if (createFingerprint(config).digest !== fingerprint.digest) throw new Error('运行期间文件/配置指纹变化，已停止；请使用新 --out 目录'); };
  if (blocked.size === cases.length) {
    await executeCases({ out: OUT, cases, repeats: REPEATS, fingerprint, checkFingerprint, runOne: blockedResult });
    return;
  }

  // ── 沙箱环境（与金样捕获同做法；区别：真 fetch、生产节流默认值）──
  for (const k of Object.keys(process.env)) if (/^YUKE_/.test(k)) delete process.env[k];
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-evals-'));
  const quiet = { log: console.log, warn: console.warn, info: console.info, error: console.error };
  let restoreRecorder = () => {};
  try {
    process.env.YUKE_DATA_ROOT = DATA;
    process.env.YUKE_PG_URL = 'pglite://memory';
    process.env.YUKE_VECTOR_RETRIEVAL = '0';
    process.env.YUKE_DEV_ACCOUNTING = '1';       // 评测调用记入开发侧台账（与老师真实使用分开）
    process.env.YUKE_DEV_TAG = 'eval';
    const API_KEY = provider === 'moma' ? process.env.MOMA_EVAL_GENERATION_API_KEY?.trim() : require('../dev-api-key').devApiKey();
    if (!API_KEY) throw new Error('缺少评测生成专用密钥 MOMA_EVAL_GENERATION_API_KEY');
    restoreRecorder = installRecorder();
    if (!process.argv.includes('--verbose')) { console.log = () => {}; console.warn = () => {}; console.info = () => {}; console.error = () => {}; }
    const boot = R('src/server/boot.js');
    const shim = R('src/server/electron-shim.js');
    const ctx = R('src/server/context.js');
    const Pg = R('src/main/database/db-pg.js');
    boot.install({ adminCodes: new Set(['YK-EVAL-ADMIN']) });
    const ap = R('src/main/ipc/v2/autopath.handlers.js');
    const bs = R('src/main/ipc/v2/batch-step.handlers.js');
    const segs = R('src/main/v2/course-flow-segments.js');
    const refGate = R('src/main/services/ppt-reference-gate.service.js');
    const align = R('src/shared/ppt-design-alignment.js');
    const PRICING = ctx.PRICING || { text_in_per_1k: 0.0008, text_out_per_1k: 0.002 };

    const currentMeta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    currentMeta.pricing = provider === 'moma' ? { note: 'MoMA 费用以账单为准' } : { text_in_per_1k: PRICING.text_in_per_1k, text_out_per_1k: PRICING.text_out_per_1k, note: '产品内置估算价，真实账单以火山控制台为准' };
    fs.writeFileSync(metaFile, JSON.stringify(currentMeta, null, 1));

    let seq = 0;
    const invoke = (tenant, ch, payload) => ctx.runAs({ userId: tenant }, async () => {
      const h = shim.handlers.get(ch);
      if (!h) return { success: false, error: `评测：通道不存在 ${ch}` };
      try { return await h({ sender: {} }, payload); } catch (e) { return { success: false, error: `throw: ${e && e.message}` }; }
    });

    /** 一道题：新租户 + 新课程 + 进度表 + 上游锚 → 生成 → 取产物 */
    async function runOne(c, repeat) {
      if (nightly) {
        const check = inspectCase(c);
        if (check.status !== 'ready') return { artifact:null, errorKind:check.status, error:check.reason, calls:[] };
      } else if (blocked.has(c.id)) return blockedResult(c);
      const fx = courseFixture(c.course);
      const tenant = `YK-EVAL-${c.course}-${Date.now().toString(36)}-${(seq += 1)}`;
      const db = () => Pg.fromTenant(tenant);
      const row = fx.schedule.find((r) => Number(r.session) === c.lesson);
      const nextRow = fx.schedule.find((r) => Number(r.session) === c.lesson + 1);
      const out = { artifact: null, error: '', skipped: '' };
      await ctx.runAs({ userId: tenant }, async () => {
        const d = db();
        await d.saveApiKey('ai_provider', provider);
        if (provider === 'moma') {
          await d.saveApiKey('moma', API_KEY);
          await d.saveApiKey('moma_model_text', TEXT_EP);
          await d.saveApiKey('moma_model_lecture_formal', TEXT_EP);
        } else {
          await d.saveApiKey('ark', API_KEY);
          await d.saveApiKey('ark_endpoint_text', TEXT_EP);
        }
      });
      // 课程级事实不是建课字段（createNotebook 白名单外）：线上是老师在知识层确认后写入的，这里同样建课后再写
      const { courseFacts, ...nbFields } = fx.notebook;
      const nb = await ctx.runAs({ userId: tenant }, () => db().createNotebook({ ...nbFields, courseMaterials: fx.materials }));
      const nbId = Number(nb && nb.id);
      if (rulePack) {
        const { visibleTo, ...snapshot } = rulePack;
        await ctx.runAs({ userId: tenant }, () => db().updateNotebook(nbId, {
          normPack: snapshot, normPackRef: { id: snapshot.id, version: snapshot.version },
        }));
      }
      if (courseFacts) await ctx.runAs({ userId: tenant }, () => db().updateNotebook(nbId, { courseFacts }));
      const sv = await invoke(tenant, 'v2:saveSchedule', { notebookId: nbId, schedule: { schedule: fx.schedule } });
      const schId = sv && sv.data && (sv.data.artifactId || (sv.data.artifact && sv.data.artifact.id));
      if (!schId) return { ...out, error: `进度表落库失败：${(sv && sv.error) || '无 artifactId'}`, instrument: true };
      await invoke(tenant, 'v2:confirmSchedule', { notebookId: nbId, artifactId: schId });

      // 上游锚：除本题自己要生成的那份以外，全课的设计都放进去（真实使用时老师是先做完全课设计再做课件 / 讲稿）
      const putDesign = async (ln, a) => ctx.runAs({ userId: tenant }, () => db().createArtifact({
        notebookId: nbId, type: 'design_doc', stage: 'design', title: a.title || `教学设计 第${ln}节`, content: a.content, format: 'json', status: 'confirmed', confirmed: true,
        metadata: { ...(a.metadata || {}), lessonNumber: ln },
      }));
      let design = null; let prevHomework = null;
      if (c.product !== 'design') {
        for (const r of fx.schedule) {
          const ln = Number(r.session);
          const a = loadApprovedAnchor(c.course, 'design', ln);
          if (ln === c.lesson) { if (!a) return { ...out, skipped: `缺上游锚：${path.relative(ROOT, anchorPath(c.course, 'design', ln))}` }; design = a; }
          if (a) await putDesign(ln, a);
          if (ln === c.lesson - 1 && a) prevHomework = align.homeworkOf(a.content);
        }
      }
      let pagesAnchor = null;
      if (c.product === 'lecture') {
        const p = loadApprovedAnchor(c.course, 'ppt', c.lesson);
        if (!p) return { ...out, skipped: `缺上游锚：${path.relative(ROOT, anchorPath(c.course, 'ppt', c.lesson))}` };
        pagesAnchor = p;
        await ctx.runAs({ userId: tenant }, () => db().createArtifact({ notebookId: nbId, type: 'ppt_outline', stage: 'ppt', title: p.title || `课件 第${c.lesson}节`, content: p.content, format: 'json', status: 'confirmed', confirmed: true, metadata: { ...(p.metadata || {}), lessonNumber: c.lesson } }));
      }
      const notebook = await ctx.runAs({ userId: tenant }, () => db().getNotebookById(nbId));
      // 上游输入随结果存档：成绩单按当前判据重判时用（context.gradeCtxOf）
      out.inputs = { design: design ? design.content : null, designConfirmation: design ? design.confirmation || null : null, pages: pagesAnchor ? (pagesAnchor.content.pptPages || pagesAnchor.content.pages || []) : [], prevHomework, nextTopic: nextRow ? nextRow.content : '' };

      REC.chain = `${c.id}#r${repeat}`;
      const before = REC.calls.length;
      const t0 = Date.now();
      try {
        if (c.product === 'design') {
          const g = await invoke(tenant, 'v2:generateDesign', { notebookId: nbId, courseName: notebook.name, lessonMeta: ap.lessonFormFromRow(row) });
          const aId = g && g.data && g.data.artifactId;
          if (!g || !g.success || !aId) out.error = (g && g.error) || '设计生成失败';
          else { const art = await ctx.runAs({ userId: tenant }, () => db().getArtifactById(Number(aId))); out.artifact = { title: art.title, content: art.content, metadata: art.metadata }; }
        } else if (c.product === 'ppt') {
          const snapshot = referenceSnapshot(c.course);
          if (snapshot) await ctx.runAs({ userId: tenant }, () => db().upsertWorkflowState(nbId, { pptExternalReferences: snapshot.references }));
          const wf = (await ctx.runAs({ userId: tenant }, () => db().getWorkflowState(nbId))) || {};
          const gate = await ctx.runAs({ userId: tenant }, () => refGate.checkPptReferenceGate(db(), nbId, { notebook, wf }));
          if (!gate.ok) {
            out.error = `课件参考闸门未过：${gate.error}`;
            out.errorKind = 'fixture-blocked';
          }
          else {
            const payload = segs.pptPayloadFromDb({ notebookId: nbId, lessonNumber: c.lesson, courseName: notebook.name, wf, notebook, refs: gate.refs });
            const r = await invoke(tenant, 'v2:pptLessonBatchStep', payload);
            const arts = await ctx.runAs({ userId: tenant }, () => db().listArtifacts({ notebookId: nbId }));
            const ppt = arts.filter((a) => a.stage === 'ppt' && a.type === 'ppt_outline' && a.status !== 'deleted' && Number(a.metadata && a.metadata.lessonNumber) === c.lesson).pop() || arts.filter((a) => a.stage === 'ppt' && a.type === 'ppt_outline' && a.status !== 'deleted').pop();
            const step = (r && r.data) || {};
            if (ppt) { out.artifact = { title: ppt.title, content: ppt.content, metadata: ppt.metadata }; out.stepNote = step.ok === false ? String(step.error || '') : ''; }
            else out.error = (r && r.error) || step.error || '课件生成失败';
          }
        } else if (c.product === 'lecture') {
          const dArt = await ctx.runAs({ userId: tenant }, () => bs.confirmedDesignFor(db(), nbId, c.lesson));
          const lm = bs.lessonMetaFromDesign(dArt);
          const r = await invoke(tenant, 'v2:lectureLessonBatchStep', { notebookId: nbId, lessonNumber: c.lesson, courseName: notebook.name, lessonMeta: lm });
          const arts = await ctx.runAs({ userId: tenant }, () => db().listArtifacts({ notebookId: nbId }));
          const lec = arts.filter((a) => a.stage === 'lecture' && a.status !== 'deleted').pop();
          const step = (r && r.data) || {};
          if (lec && lec.content && String(lec.content.finalScript || '').trim()) { out.artifact = { title: lec.title, content: lec.content, metadata: lec.metadata }; out.stepNote = step.ok === false ? String(step.error || '') : ''; }
          else out.error = (r && r.error) || step.error || '讲稿生成失败';
        }
      } catch (e) { out.error = `评测运行器异常：${e && e.message}`; out.instrument = true; }
      const calls = REC.calls.slice(before);
      REC.chain = null;
      out.ms = Date.now() - t0;
      out.calls = calls;
      out.tokensIn = calls.reduce((s, x) => s + x.tokensIn, 0);
      out.tokensOut = calls.reduce((s, x) => s + x.tokensOut, 0);
      out.cny = provider === 'moma' ? null : Math.round(((out.tokensIn / 1000) * PRICING.text_in_per_1k + (out.tokensOut / 1000) * PRICING.text_out_per_1k) * 10000) / 10000;
      // 管道检查：基础设施噪声不许混进成绩（网络 / 限流 / 5xx）→ 记 infra，不计分，下次续跑会重做
      const callErrs = calls.filter((x) => x.error || x.status >= 400).map((x) => `${x.status} ${x.error}`);
      if (out.error && (INFRA_RE.test(out.error) || callErrs.some((e) => INFRA_RE.test(e)))) out.errorKind = 'infra';
      else if (out.error && !out.errorKind) out.errorKind = out.instrument ? 'instrument' : 'product';
      if (out.artifact) {
        const gctx = gradeCtxOf({ case: c, artifact: out.artifact, inputs: out.inputs });
        out.grade = graders.grade(c.product, gctx);   // 当场判只为进度日志；成绩单以 report.js 按当前判据重判为准
        out.repairs = repairsOf(c.product, out.artifact, gctx);
      }
      return out;
    }

    const { done, reused } = await executeCases({ out: OUT, cases, repeats: REPEATS, fingerprint, runOne, checkFingerprint });
    const m = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    m.finishedAt = new Date().toISOString();
    fs.writeFileSync(metaFile, JSON.stringify(m, null, 1));
    log(`完成：${done} 份（其中沿用已有 ${reused}）→ ${OUT}`);
  } finally {
    Object.assign(console, quiet); restoreRecorder(); REC.chain = null;
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* 留给系统清 */ }
  }
}

module.exports = { createFingerprint, prepareRun, executeCases, progressVerdict, verifyResult, FINGERPRINT_VERSION, main };
if (require.main === module) main().then(() => process.exit(0)).catch((e) => { process.stderr.write(`[evals] 运行器失败：${e && e.stack || e}\n`); process.exit(1); });
