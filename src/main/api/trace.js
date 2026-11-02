'use strict';
/**
 * trace.js — AI 调用全链路追踪（2026-08-24，AI Engineering 上线检查第 ⑤ 条）
 *
 * 为什么做：审计发现 `generation_audit` 表建于 Phase-7.6 却 **0 条记录**，链路从未启用。
 *   后果实证：Phase-9「第 8 节配图未生成」只能靠加 console.log + 老师贴终端输出定位（30 分钟）。
 *   文章原话：「一次运行的完整过程：输入、检索内容、工具调用、模型输出、耗时与成本。
 *              **没有 trace 就难以诊断**。」
 *
 * 设计三原则：
 *   1) **只写不读、绝不抛错** —— 任何 trace 故障都必须被吞掉，不能影响老师正在跑的生成。
 *   2) **不进主库** —— 写 jsonl 追加文件。course-designer-data.json 已 16MB，塞 trace 会拖慢全库读写。
 *   3) **两端同源** —— 落盘位置取 `app.getPath('userData')`：桌面版=本机 userData；
 *      Web 版经 electron-shim 自动变成"当前登录用户的目录"（多租户天然隔离，零额外代码）。
 *
 * 隐私与体积：只记 prompt/输出的**首尾摘要 + 长度 + 指纹**，不落全文
 *   —— 定位问题够用，且不把老师素材原文复制一份出来。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BYTES = 20 * 1024 * 1024;   // 单文件 20MB 后轮转，最多留 2 份
const HEAD = 220;                     // 摘要取头部字符数
const TAIL = 120;                     // 摘要取尾部字符数

let warned = false;

/** trace 文件位置：桌面=userData；Web=当前用户目录（electron-shim 按 ALS 解析） */
function traceFile() {
  // 2026-09-13 仪器修复：桌面差距引擎用纯 node 跑（无 electron app），这里连续多晚
  //   「Cannot read properties of undefined (reading 'getPath')」刷成假稳定缺陷。
  //   兜底顺序：electron userData → YUKE_TRACE_DIR → 系统临时目录；行为对 Electron/Web 路径不变。
  let dir = null;
  try { const { app } = require('../host/electron'); if (app && typeof app.getPath === 'function') dir = app.getPath('userData'); } catch (_) { /* 非 electron 进程 */ }
  if (!dir) {
    dir = process.env.YUKE_TRACE_DIR || path.join(require('os').tmpdir(), 'yuke-trace');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  }
  return path.join(dir, 'trace.jsonl');
}

/** 超限轮转：trace.jsonl → trace.1.jsonl（只留一代，防止无限增长） */
function rotateIfNeeded(f) {
  try {
    const st = fs.statSync(f);
    if (st.size < MAX_BYTES) return;
    const old = f.replace(/\.jsonl$/, '.1.jsonl');
    try { fs.unlinkSync(old); } catch (_) { /* 不存在 */ }
    fs.renameSync(f, old);
  } catch (_) { /* 文件不存在=无需轮转 */ }
}

/** 长文本 → 首尾摘要（中间省略），便于人眼一扫看出"喂进去的是什么" */
function digest(s) {
  const t = String(s == null ? '' : s);
  if (t.length <= HEAD + TAIL) return t;
  return t.slice(0, HEAD) + `\n…〔省略 ${t.length - HEAD - TAIL} 字〕…\n` + t.slice(-TAIL);
}
function sha8(s) {
  try { return crypto.createHash('sha256').update(String(s || '')).digest('hex').slice(0, 8); } catch (_) { return ''; }
}

/** 从请求体里提取 system/user prompt（Ark chat 格式），失败返回空 */
function extractPrompt(body) {
  try {
    const msgs = body && body.messages;
    if (!Array.isArray(msgs)) {
      // 2026-09-02 B7：图片文生图（T2I）走 images/generations，body 是 { model, prompt, size }
      //   而非 chat 的 messages 数组。此前只认 messages → 图片通道 trace 恒为 promptChars:0，
      //   方舟 sensitive 拦截查不到是哪段提示词触发（维护工程师 8-25 盲区实证）。这里补 body.prompt。
      const t2i = body && typeof body.prompt === 'string' ? body.prompt : '';
      return { system: '', user: t2i, chars: t2i.length };
    }
    const pick = (role) => msgs.filter((m) => m && m.role === role)
      .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    const system = pick('system'); const user = pick('user');
    return { system, user, chars: system.length + user.length };
  } catch (_) { return { system: '', user: '', chars: 0 }; }
}

/** 从响应里提取输出文本（chat / 生图两种形态） */
function extractOutput(result) {
  try {
    if (result && Array.isArray(result.choices)) {
      return result.choices.map((c) => (c && c.message && c.message.content) || '').join('\n');
    }
    if (result && Array.isArray(result.data)) return `〔生图返回 ${result.data.length} 张〕`;
    return '';
  } catch (_) { return ''; }
}

/**
 * 记一条 trace。**永不抛错**。
 * @param {object} rec { url, body, result, error, ms, ok, retries, kind }
 */
/**
 * 失败归因四分类（2026-08-27 B5）：ratelimit 限流 / censor 平台内容预审 /
 * network 网络与超时 / quality 生成质量（JSON 解析、校验拒收）/ other。
 * 分类是确定性正则（零 AI）；晨报按类聚合，SPC 纪律只对连续复现的类立项。
 */
function classifyFailure(msg) {
  const m = String(msg || '');
  if (/429|请求过多|rate ?limit|traffic|限流|too many request/i.test(m)) return 'ratelimit';
  if (/sensitive information|敏感/i.test(m)) return 'censor';
  if (/ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|timeout|timed out|network|socket hang|fetch failed|aborted/i.test(m)) return 'network';
  if (/JSON|解析|拒收|schema|校验|parse|Unexpected token|空心|empty/i.test(m)) return 'quality';
  return 'other';
}

function record(rec = {}) {
  try {
    const f = traceFile();
    rotateIfNeeded(f);

    const p = extractPrompt(rec.body);
    const out = extractOutput(rec.result);
    // 归因 scope：Web 版由 IPC 路由写入（哪门课/哪个环节/哪一节）；桌面版暂无 → 留空
    let scope = {};
    try { const ctx = global.__yukeScopeGetter; if (typeof ctx === 'function') scope = ctx() || {}; } catch (_) { /* ignore */ }

    const entry = {
      at: new Date().toISOString(),
      ok: rec.ok !== false,
      ms: Number(rec.ms) || 0,
      kind: rec.kind || 'text',
      // —— 归因（对应 P1 用量归因的同一套 scope）——
      channel: scope.channel || '',
      notebookId: scope.notebookId || null,
      lessonNumber: scope.lessonNumber == null ? null : scope.lessonNumber,
      // 2026-09-27 服务端托管化第三块：哪张单 / 哪一批（Worker 在 scope 里放 jobId；批量运行单内同进程执行时另有 runId）
      jobId: scope.jobId || null,
      runId: scope.runId || scope.jobId || null,
      // —— 模型侧 ——
      endpoint: String((rec.body && rec.body.model) || ''),
      urlTail: String(rec.url || '').split('/').slice(-2).join('/'),
      temperature: rec.body && rec.body.temperature,
      maxTokens: rec.body?.max_tokens ?? null,
      reasoningEffort: rec.body?.reasoning_effort ?? null,
      thinking: rec.body?.thinking?.type ?? null,
      finishReason: rec.result?.choices?.[0]?.finish_reason ?? null,
      reasoningTokens: rec.result?.usage?.completion_tokens_details?.reasoning_tokens ?? null,
      usageReported: !!rec.result?.usage,
      // —— 输入（摘要 + 指纹，不落全文）——
      promptChars: p.chars,
      promptHash: sha8(p.system + p.user),
      systemHead: digest(p.system),
      userHead: digest(p.user),
      // —— 输出 ——
      outputChars: out.length,
      outputHead: digest(out),
      tokensIn: Number(rec.result && rec.result.usage && rec.result.usage.prompt_tokens) || 0,
      tokensOut: Number(rec.result && rec.result.usage && rec.result.usage.completion_tokens) || 0,
      retries: Number(rec.retries) || 0,
      // —— 失败信息（失败的 trace 比成功的更有价值）——
      ...(rec.ok === false ? {
        errorCode: String((rec.error && (rec.error.code || rec.error.status)) || ''),
        errorMsg: String((rec.error && rec.error.message) || rec.error || '').slice(0, 300),
        // 2026-08-27 B5（审计🟡分诊）：失败归因四分类——晨报按类聚合看趋势，
        //   前三类看基础设施，第四类（生成质量）才逐条看 promptHash 是否同源
        failClass: classifyFailure(String((rec.error && rec.error.message) || rec.error || '')),
      } : {}),
    };
    fs.appendFileSync(f, JSON.stringify(entry) + '\n', 'utf8');
  } catch (e) {
    // 只在首次失败时提醒一次，避免刷屏；绝不向上抛
    if (!warned) { warned = true; try { console.warn('[trace] 记录失败（不影响生成）：', e.message); } catch (_) { /* ignore */ } }
  }
}

/** 读取最近 N 条（供管理端点回放）。失败返回空数组。 */
function tail(n = 50, filter = {}) {
  try {
    const f = traceFile();
    if (!fs.existsSync(f)) return [];
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < n; i--) {
      let j; try { j = JSON.parse(lines[i]); } catch (_) { continue; }
      if (filter.notebookId && Number(j.notebookId) !== Number(filter.notebookId)) continue;
      if (filter.lessonNumber != null && String(j.lessonNumber) !== String(filter.lessonNumber)) continue;
      if (filter.onlyFailed && j.ok !== false) continue;
      if (filter.channel && !String(j.channel || '').includes(filter.channel)) continue;
      out.push(j);
    }
    return out;
  } catch (_) { return []; }
}

/**
 * aggregateByNotebook — 按课程聚合 AI 用量（2026-08-27 F38，六项任务②"每阶段耗时/tokens"）。
 * 口径：当前 trace 文件全量扫描（轮转出去的旧日志不计入——界面如实标注"按调用日志聚合"）；
 * channel 关键字映射到 8 阶段，映射不到的归 other。确定性聚合，零 AI。
 */
function stageOfChannel(ch) {
  const c = String(ch || '').toLowerCase();
  if (!c) return 'other';
  if (/schedule/.test(c)) return 'schedule';
  if (/design/.test(c)) return 'design';
  if (/ppt/.test(c)) return 'ppt';
  if (/lecture|lesson/.test(c)) return 'lecture';
  if (/quiz/.test(c)) return 'quiz';
  if (/homework/.test(c)) return 'homework';
  if (/video|micro/.test(c)) return 'video';
  if (/report/.test(c)) return 'report';
  if (/material|coursecontext|courseinfo|knowledge|glossary|coursefacts|fetchurl|skeleton/.test(c)) return 'material';
  return 'other';
}

function aggregateByNotebook(notebookId) {
  const empty = () => ({ calls: 0, fails: 0, ms: 0, tokensIn: 0, tokensOut: 0 });
  const byStage = {};
  const total = empty();
  try {
    const f = traceFile();
    if (!fs.existsSync(f)) return { byStage, total };
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch (_) { continue; }
      if (Number(j.notebookId) !== Number(notebookId)) continue;
      const s = stageOfChannel(j.channel);
      const b = byStage[s] || (byStage[s] = empty());
      for (const t of [b, total]) {
        t.calls += 1;
        if (j.ok === false) t.fails += 1;
        t.ms += Number(j.ms) || 0;
        t.tokensIn += Number(j.tokensIn) || 0;
        t.tokensOut += Number(j.tokensOut) || 0;
      }
    }
  } catch (_) { /* 聚合失败返回空，不影响主流程 */ }
  return { byStage, total };
}

module.exports = { record, tail, traceFile, digest, sha8, classifyFailure, stageOfChannel, aggregateByNotebook };
