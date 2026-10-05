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
 *     · 非五段法课程的三类课件参考用夹具里的固定文本（线上是老师上传并确认的）；
 *     · 课程级事实（courseFacts）为空。
 *
 * 用法：
 *   node scripts/evals/run.js --out <目录> [--suite full|smoke] [--split train|heldout|all] [--products design,ppt,lecture]
 *                             [--courses fde,clean,gz] [--lessons 1,2] [--repeats 3] [--text-endpoint ep-…] [--label 说明]
 *   同一个 --out 可重复执行：已有结果的题跳过（断点续跑）；基础设施失败（网络 / 限流）的题会重跑。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const R = (p) => require(path.join(ROOT, p));
const { casesFor, courseFixture, anchorPath, loadAnchor, DEFAULT_TEXT_EP } = require('./cases');
const graders = require('./graders');
const { gradeCtxOf, repairsOf } = require('./context');

const arg = (name, dflt = '') => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? String(process.argv[i + 1] || '') : dflt; };
const listArg = (name) => arg(name).split(',').map((x) => x.trim()).filter(Boolean);

const OUT = path.resolve(arg('out') || path.join(ROOT, 'reports/evals/runs', new Date().toISOString().replace(/[:.]/g, '-')));
const REPEATS = Math.max(1, Number(arg('repeats', '1')) || 1);
const TEXT_EP = arg('text-endpoint', DEFAULT_TEXT_EP);
const log = (s) => process.stdout.write(`[evals] ${s}\n`);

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
}

const INFRA_RE = /网络连接失败|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|timeout|超时|限流|429|5\d\d\b|突发流量|Too Many|rate limit|服务繁忙|overloaded/i;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const cases = casesFor({ suite: arg('suite', 'full'), split: arg('split', 'all'), products: listArg('products'), courses: listArg('courses'), lessons: listArg('lessons').map(Number) });
  if (!cases.length) { log('没有匹配的考题'); process.exit(2); }

  // ── 沙箱环境（与金样捕获同做法；区别：真 fetch、生产节流默认值）──
  for (const k of Object.keys(process.env)) if (/^YUKE_/.test(k)) delete process.env[k];
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-evals-'));
  process.env.YUKE_DATA_ROOT = DATA;
  process.env.YUKE_PG_URL = 'pglite://memory';
  process.env.YUKE_VECTOR_RETRIEVAL = '0';
  process.env.YUKE_DEV_ACCOUNTING = '1';       // 评测调用记入开发侧台账（与老师真实使用分开）
  process.env.YUKE_DEV_TAG = 'eval';
  const API_KEY = require('../dev-api-key').devApiKey();
  installRecorder();

  const quiet = { log: console.log, warn: console.warn, info: console.info, error: console.error };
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

  const meta = {
    startedAt: new Date().toISOString(), label: arg('label'), git: (() => { try { return require('child_process').execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim(); } catch (_) { return ''; } })(),
    textEndpoint: TEXT_EP, repeats: REPEATS, suite: arg('suite', 'full'), split: arg('split', 'all'),
    fidelityGaps: ['检索只走关键词', '非五段法课程的课件参考用夹具固定文本', '课程级事实为空'],
    pricing: { text_in_per_1k: PRICING.text_in_per_1k, text_out_per_1k: PRICING.text_out_per_1k, note: '产品内置估算价，真实账单以火山控制台为准' },
  };
  const metaFile = path.join(OUT, 'meta.json');
  if (!fs.existsSync(metaFile)) fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));

  let seq = 0;
  const invoke = (tenant, ch, payload) => ctx.runAs({ userId: tenant }, async () => {
    const h = shim.handlers.get(ch);
    if (!h) return { success: false, error: `评测：通道不存在 ${ch}` };
    try { return await h({ sender: {} }, payload); } catch (e) { return { success: false, error: `throw: ${e && e.message}` }; }
  });

  /** 一道题：新租户 + 新课程 + 进度表 + 上游锚 → 生成 → 取产物 */
  async function runOne(c, repeat) {
    const fx = courseFixture(c.course);
    const tenant = `YK-EVAL-${c.course}-${Date.now().toString(36)}-${(seq += 1)}`;
    const db = () => Pg.fromTenant(tenant);
    const row = fx.schedule.find((r) => Number(r.session) === c.lesson);
    const nextRow = fx.schedule.find((r) => Number(r.session) === c.lesson + 1);
    const out = { artifact: null, error: '', skipped: '' };
    await ctx.runAs({ userId: tenant }, async () => {
      const d = db();
      await d.saveApiKey('ark', API_KEY);
      await d.saveApiKey('ark_endpoint_text', TEXT_EP);
    });
    const nb = await ctx.runAs({ userId: tenant }, () => db().createNotebook({ ...fx.notebook, courseMaterials: fx.materials }));
    const nbId = Number(nb && nb.id);
    const sv = await invoke(tenant, 'v2:saveSchedule', { notebookId: nbId, schedule: { schedule: fx.schedule } });
    const schId = sv && sv.data && (sv.data.artifactId || (sv.data.artifact && sv.data.artifact.id));
    if (!schId) return { ...out, error: `进度表落库失败：${(sv && sv.error) || '无 artifactId'}`, instrument: true };
    await invoke(tenant, 'v2:confirmSchedule', { notebookId: nbId, artifactId: schId });

    // 上游锚：除本题自己要生成的那份以外，全课的设计都放进去（真实使用时老师是先做完全课设计再做课件 / 讲稿）
    const putDesign = async (ln, a, stub) => ctx.runAs({ userId: tenant }, () => db().createArtifact({
      notebookId: nbId, type: 'design_doc', stage: 'design', title: a.title || `教学设计 第${ln}节`, content: a.content, format: 'json', status: 'confirmed', confirmed: true,
      metadata: { ...(a.metadata || {}), lessonNumber: ln, ...(stub ? { _evalStub: true } : {}) },
    }));
    let design = null; let prevHomework = null;
    if (c.product !== 'design') {
      for (const r of fx.schedule) {
        const ln = Number(r.session);
        const a = loadAnchor(c.course, 'design', ln);
        if (ln === c.lesson) { if (!a) return { ...out, skipped: `缺上游锚：${path.relative(ROOT, anchorPath(c.course, 'design', ln))}` }; design = a; }
        if (a) await putDesign(ln, a, false);
        else if (ln === c.lesson + 1) await putDesign(ln, { title: `教学设计 第${ln}节`, content: { lessonMeta: { lessonNumber: ln, topic: r.content, totalHours: r.hours } }, metadata: { topic: r.content } }, true);   // 只为「下一讲主题」提供真标题
        if (ln === c.lesson - 1 && a) prevHomework = align.homeworkOf(a.content);
      }
    }
    let pagesAnchor = null;
    if (c.product === 'lecture') {
      const p = loadAnchor(c.course, 'ppt', c.lesson);
      if (!p) return { ...out, skipped: `缺上游锚：${path.relative(ROOT, anchorPath(c.course, 'ppt', c.lesson))}` };
      pagesAnchor = p;
      await ctx.runAs({ userId: tenant }, () => db().createArtifact({ notebookId: nbId, type: 'ppt_outline', stage: 'ppt', title: p.title || `课件 第${c.lesson}节`, content: p.content, format: 'json', status: 'confirmed', confirmed: true, metadata: { ...(p.metadata || {}), lessonNumber: c.lesson } }));
    }
    const notebook = await ctx.runAs({ userId: tenant }, () => db().getNotebookById(nbId));
    const fivePhase = R('src/shared/teaching-mode.js').isFivePhaseCourse(notebook);
    // 上游输入随结果存档：成绩单按当前判据重判时用（context.gradeCtxOf）
    out.inputs = { design: design ? design.content : null, pages: pagesAnchor ? (pagesAnchor.content.pptPages || pagesAnchor.content.pages || []) : [], prevHomework, nextTopic: nextRow ? nextRow.content : '' };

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
        if (!fivePhase && Array.isArray(fx.pptReferences)) await ctx.runAs({ userId: tenant }, () => db().upsertWorkflowState(nbId, { pptExternalReferences: fx.pptReferences }));
        const wf = (await ctx.runAs({ userId: tenant }, () => db().getWorkflowState(nbId))) || {};
        const gate = await ctx.runAs({ userId: tenant }, () => refGate.checkPptReferenceGate(db(), nbId, { notebook, wf }));
        if (!gate.ok) out.error = `课件参考闸门未过：${gate.error}`;
        else {
          const payload = segs.pptPayloadFromDb({ notebookId: nbId, lessonNumber: c.lesson, courseName: notebook.name, wf, notebook, templateKey: 'magazine_editorial', refs: gate.refs });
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
    out.cny = Math.round(((out.tokensIn / 1000) * PRICING.text_in_per_1k + (out.tokensOut / 1000) * PRICING.text_out_per_1k) * 10000) / 10000;
    // 管道检查：基础设施噪声不许混进成绩（网络 / 限流 / 5xx）→ 记 infra，不计分，下次续跑会重做
    const callErrs = calls.filter((x) => x.error || x.status >= 400).map((x) => `${x.status} ${x.error}`);
    if (out.error && (INFRA_RE.test(out.error) || callErrs.some((e) => INFRA_RE.test(e)))) out.errorKind = 'infra';
    else if (out.error) out.errorKind = out.instrument ? 'instrument' : 'product';
    if (out.artifact) {
      const gctx = gradeCtxOf({ case: c, artifact: out.artifact, inputs: out.inputs });
      out.grade = graders.grade(c.product, gctx);   // 当场判只为进度日志；成绩单以 report.js 按当前判据重判为准
      out.repairs = repairsOf(c.product, out.artifact, gctx);
    }
    return out;
  }

  let done = 0; let skippedExisting = 0;
  const total = cases.length * REPEATS;
  for (let rep = 1; rep <= REPEATS; rep += 1) {
    for (const c of cases) {
      const file = path.join(OUT, `${c.id}.r${rep}.json`);
      if (fs.existsSync(file)) {
        try { const old = JSON.parse(fs.readFileSync(file, 'utf8')); if (old.errorKind !== 'infra' && !old.skipped) { skippedExisting += 1; done += 1; continue; } } catch (_) { /* 坏文件重跑 */ }
      }
      const r = await runOne(c, rep);
      fs.writeFileSync(file, JSON.stringify({ case: c, repeat: rep, at: new Date().toISOString(), ...r }, null, 1));
      done += 1;
      const g = r.grade;
      // 留出题保护：进度日志不显示留出题的判定（爬山的人不看留出题哪里错了）；基础设施 / 跳过照常显示
      const verdict = c.split === 'heldout' ? '已完成（留出题，不显示判定）' : (g.deliverable ? '合格' : `硬伤 ${g.hardFails.join(',')}`);
      log(`${String(done).padStart(3)}/${total} ${c.id} r${rep} · ${r.skipped ? `跳过（${r.skipped}）` : r.error && !r.artifact ? (c.split === 'heldout' && r.errorKind === 'product' ? '已完成（留出题，不显示判定）' : `失败[${r.errorKind}] ${r.error.slice(0, 60)}`) : `${verdict} · ${r.calls.length} 次调用 · ¥${r.cny} · ${Math.round(r.ms / 1000)}s`}`);
    }
  }
  Object.assign(console, quiet);
  const m = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  m.finishedAt = new Date().toISOString();
  fs.writeFileSync(metaFile, JSON.stringify(m, null, 1));
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* 留给系统清 */ }
  log(`完成：${done} 份（其中沿用已有 ${skippedExisting}）→ ${OUT}`);
  process.exit(0);
}

main().catch((e) => { process.stderr.write(`[evals] 运行器失败：${e && e.stack || e}\n`); process.exit(1); });
