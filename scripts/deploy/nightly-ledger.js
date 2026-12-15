'use strict';
/**
 * nightly-ledger.js — 夜跑的"积攒 → 整理 → 出批次"纯函数层（2026-09-13）
 *
 * 为什么单独成模块：nightly-report.js 跑在服务器 systemd 里，本机测不了；
 * 把日志聚类 / 缺陷台账 / 修复批次这三件"算法"抽成纯函数，本机 node 直接喂合成输入验证。
 *
 * 夜跑的定位（2026-09-13 用户拍板）：不是每天体检完就算，而是
 *   ① 积攒：每晚的产品缺陷 + 仪器故障 + 服务日志簇 进同一本台账（nightly-ledger.json）
 *   ② 整理：连续 2 晚出现 = stable；未再观察到仅待核实，不代表修复
 *   ③ 出批次：stable ≥ BATCH_MIN 条 或 任一 stable ≥ BATCH_AGE 晚 → 写 fix-batch-<日期>.md，
 *      建议下一个补丁版本号；同一批（stable 键集合不变）只写一次
 *
 * 仪器（🟠）与产品（🔴）永远分开：仪器坏了 = 盲判，当晚必须修仪器，不进产品统计。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BATCH_MIN = 3;   // 稳定缺陷条数阈值
const BATCH_AGE = 5;   // 任一稳定缺陷连续晚数阈值

/** 归一化 code：数字→#、路径→…，让"1 道题"和"3 道题"合并成同一簇 */
function normKey(s) {
  return String(s || '')
    .replace(/\d+/g, '#')
    .replace(/[A-Za-z]:\\[^\s'"]+|\/[^\s'"]+/g, '…')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

/**
 * 服务日志提炼：journalctl 文本 → 错误簇 + 重启次数
 * @param {string} text  journalctl -u yuke-web --since "24 hours ago" -o short-iso 的原文
 */
function digestJournal(text) {
  const lines = String(text || '').split('\n').filter(Boolean);
  const NOISE = /verify|门禁|失败[：: ]*0|failed["\s:]*0|migrations|provider-config|\[nightly\]|晨报|考卷|完成：\d+ 页（失败 0/;
  const ERR = /异常|ERROR|Error|错误|失败|✗|timeout|ETIMEDOUT|ECONN|socket hang|unhandled|TypeError|ReferenceError|Failed with result/i;
  const clusters = new Map();
  const pids = new Set();
  let failedUnits = 0;
  for (const l of lines) {
    const m = l.match(/node\[(\d+)\]/); if (m) pids.add(m[1]);
    if (/Failed with result/.test(l)) failedUnits++;
    if (!ERR.test(l) || NOISE.test(l)) continue;
    const ts = (l.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/) || [])[1] || '';
    const body = l.replace(/^\S+\s+\S+\s+node\[\d+\]:\s*/, '').replace(/^\S+\s+\S+\s+systemd\[\d+\]:\s*/, 'systemd: ');
    const tag = (body.match(/^\[([^\]]{1,40})\]/) || [])[1] || body.slice(0, 28);
    const key = tag + ' | ' + normKey(body.replace(/^\[[^\]]*\]\s*/, '').slice(0, 70));
    const c = clusters.get(key) || { tag, key, n: 0, first: ts, last: ts, sample: body.slice(0, 170) };
    c.n++; if (ts) { if (!c.first || ts < c.first) c.first = ts; if (ts > c.last) c.last = ts; }
    clusters.set(key, c);
  }
  const top = [...clusters.values()].sort((a, b) => b.n - a.n).slice(0, 8);
  const loop=require('./course-improvement');
  const events=lines.map(loop.fromJournal).filter(Boolean);
  return { ...(events.length?{courseChecks:loop.summarize(events)}:{}), total: lines.length, errorLines: [...clusters.values()].reduce((s, c) => s + c.n, 0), clusters: top, restarts: Math.max(0, pids.size - 1), failedUnits };
}

const LEDGER_VERSION = 3;
function loadLedger(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && j.items && j.version === LEDGER_VERSION) return j;
    if (j && j.items) return { version: LEDGER_VERSION, items: {}, runs: [], lastBatchHash: '', migratedFrom: j.version || 1, legacy: j }; // 保留旧考卷全部证据，新范围重新计数
  } catch (e) { if (e.code !== 'ENOENT') throw e; /* only absent files start fresh */ }
  return { version: LEDGER_VERSION, items: {}, runs: [], lastBatchHash: '' };
}

/**
 * 台账升降级（v2，2026-09-13 同日重跑教训）。
 * "晚"按日期算：同一天多次运行，**最新一次覆盖当日**；稳定 = 今天最新一次 ∧ 上一个日期的最后一次都出现。
 * @param {object} ledger   loadLedger 结果（原地修改并返回）
 * @param {string} today    YYYY-MM-DD
 * @param {Array<{section:string, code:string, level:'block'|'warn'|'instr', detail:string}>} findings 本次全部发现
 * @param {string} [runId]  本次运行 id（默认当前时刻 ISO）
 */
function upsertLedger(ledger, today, findings, runId) {
  const cur = { id: runId || new Date().toISOString(), date: today };
  ledger.runs.push(cur);
  ledger.runs = ledger.runs.slice(-200);
  const seen = new Set();
  for (const f of findings) {
    const key = `${f.section}|${String(f.code).trim()}`; // B1/B2、P1/P2不能因数字归一化而被合并
    if (seen.has(key)) continue;
    seen.add(key);
    const it = ledger.items[key] || { section: f.section, code: String(f.code).slice(0, 120), level: f.level, detail: '', firstSeen: today, seen: [] };
    it.level = f.level; it.detail = String(f.detail || '').slice(0, 220); it.lastSeen = today;
    it.seen.push(cur.id); it.seen = it.seen.slice(-200);
    ledger.items[key] = it;
  }
  // 每个日期的"最后一次运行"= 该晚的正式结论
  const lastRunOfDate = {};
  for (const r of ledger.runs) lastRunOfDate[r.date] = r.id;
  const dates = Object.keys(lastRunOfDate).sort();
  const prevDate = dates.filter((d) => d < today).pop() || null;
  const consecutive = prevDate && Date.parse(today) - Date.parse(prevDate) === 86400000;
  const prevRunId = consecutive ? lastRunOfDate[prevDate] : null;
  const stable = [], observing = [], resolved = [], instr = [];
  for (const [key, it] of Object.entries(ledger.items)) {
    const seenNow = it.seen.includes(cur.id);
    const seenPrev = Boolean(prevRunId && it.seen.includes(prevRunId));
    if (it.level === 'instr') { if (seenNow) instr.push({ key, ...it }); continue; }
    if (seenNow && seenPrev) stable.push({ key, ...it, streak: streakOf(it, lastRunOfDate, dates, today) });
    else if (seenNow) observing.push({ key, ...it });
    else if (seenPrev) resolved.push({ key, ...it });
    // 长期未观察到也保留证据，由受控工作流明确关闭，不按天数删除。
  }
  stable.sort((a, b) => b.streak - a.streak || (a.level === 'block' ? -1 : 1));
  const migrated = ledger.migratedFrom ? `台账已升级到 v${LEDGER_VERSION}，旧考卷记录封存于legacy；按新范围重新计数，不能与旧17晚误报续算` : '';
  delete ledger.migratedFrom;
  return { stable, observing, resolved, instr, prevRun: prevDate, migrated };
}

/** 从今天倒数，按"每个日期的最后一次运行"连续出现的晚数 */
function streakOf(it, lastRunOfDate, dates, today) {
  let n = 0;
  for (let i = dates.indexOf(today); i >= 0; i--) {
    if (i < dates.indexOf(today) && Date.parse(dates[i + 1]) - Date.parse(dates[i]) !== 86400000) break;
    if (it.seen.includes(lastRunOfDate[dates[i]])) n++; else break;
  }
  return n;
}

function shouldBatch(stable) {
  return stable.length >= BATCH_MIN || stable.some((s) => s.streak >= BATCH_AGE);
}

function bumpPatch(version) {
  const m = String(version || '0.0.0').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : version;
}

/**
 * 修复批次文件（同一 stable 键集合只写一次）。返回 { written, file, hash, version }
 */
function maybeWriteFixBatch({ ledger, stable, digest, reportsDir, today, currentVersion }) {
  if (!shouldBatch(stable)) return { written: false, reason: `未达阈值（稳定 ${stable.length}/${BATCH_MIN} 条；最长连续 ${Math.max(0, ...stable.map((s) => s.streak))}/${BATCH_AGE} 晚）` };
  const hash = crypto.createHash('sha1').update(currentVersion + '\n' + stable.map((s) => s.key).sort().join('\n')).digest('hex').slice(0, 10);
  const version = bumpPatch(currentVersion);
  const file = path.join(reportsDir, `fix-batch-${today}.md`);
  if (ledger.lastBatchHash === hash && fs.existsSync(path.join(reportsDir, ledger.lastBatchFile || ''))) {
    return { written: false, reason: `批次未变（${ledger.lastBatchFile}），无需重写`, file: ledger.lastBatchFile, hash, version };
  }
  const bySection = {};
  for (const s of stable) (bySection[s.section] = bySection[s.section] || []).push(s);
  const L = [];
  L.push(`# 修复批次 · ${today} · 建议版本 v${version}`);
  L.push('');
  L.push(`> 由夜跑自动整理（nightly-ledger）。规则：连续 2 晚出现 = 稳定缺陷；稳定 ≥ ${BATCH_MIN} 条或任一 ≥ ${BATCH_AGE} 晚 → 出批次。`);
  L.push(`> 批次指纹 ${hash}；同一集合不重复生成。处理方式：开一个修复会话，按下表逐条复现 → 修根因 → verify → 发版 v${version}。`);
  L.push('');
  L.push(`## 稳定缺陷（${stable.length} 条，按连续晚数排序）`);
  L.push('');
  L.push('| 环节 | 级别 | 连续 | 首现 | 缺陷 | 最近一次详情 |');
  L.push('|---|---|---|---|---|---|');
  for (const s of stable) L.push(`| ${s.section} | ${s.level} | ${s.streak} 晚 | ${s.firstSeen} | \`${s.code.replace(/\|/g, '/')}\` | ${s.detail.replace(/\|/g, '/').slice(0, 160)} |`);
  L.push('');
  L.push('## 按环节分组');
  L.push('');
  for (const [sec, arr] of Object.entries(bySection)) { L.push(`- **${sec}**：${arr.length} 条 — ${arr.map((a) => a.code.slice(0, 50)).join('；')}`); }
  L.push('');
  if (digest && digest.clusters && digest.clusters.length) {
    L.push('## 同期服务日志簇（近 24h，供定位根因）');
    L.push('');
    for (const c of digest.clusters) L.push(`- ×${c.n} \`[${c.tag}]\` ${c.sample.slice(0, 140)}`);
    L.push('');
    L.push(`- PID切换至少 ${digest.restarts} 次（需结合部署记录核实）· systemd 失败 ${digest.failedUnits} 次`);
    L.push('');
  }
  L.push('## 出口条件');
  L.push('');
  L.push(`- 复现并分类 → 独立分支修复 → 针对性回归证据 → PR → 老师批准合并及部署。v${version}仅为版本建议。`);
  L.push('- 未再观察到不等于修复，不自动关闭；缺材料/仪器故障/语义待复核不直接修改产品或标准答案。处置记录进入 repair-queue.json。');
  fs.writeFileSync(file, L.join('\n'));
  ledger.lastBatchHash = hash; ledger.lastBatchFile = path.basename(file); ledger.lastBatchAt = today; ledger.lastBatchVersion = version;
  return { written: true, file: path.basename(file), hash, version };
}

/** 晨报里的台账段（Markdown 行数组） */
function renderLedgerSection({ stable, observing, resolved, instr, batch, prevRun, migrated }) {
  const L = [];
  L.push('## E · 缺陷积攒台账（连续两个日历日 = 重复信号；未再观察不代表修复）');
  if (migrated) L.push(`- ℹ ${migrated}`);
  L.push(`- 🔴 重复信号 ${stable.length} 条 · 👁 观察中 ${observing.length} 条 · 待复核未再观察 ${resolved.length} 条${prevRun ? `（上次记录 ${prevRun}；中断日期不续算）` : '（首晚，无上一晚可比）'}`);
  for (const s of stable) L.push(`  - 🔴 [${s.section}] \`${s.code.slice(0, 80)}\` · 连续 ${s.streak} 晚 · 首现 ${s.firstSeen} · ${s.detail.slice(0, 120)}`);
  for (const o of observing) L.push(`  - 👁 [${o.section}] \`${o.code.slice(0, 80)}\` · ${o.detail.slice(0, 120)}`);
  for (const r of resolved) L.push(`  - 待复核 [${r.section}] \`${r.code.slice(0, 80)}\` · 今晚未再观察，需核实覆盖范围及修复证据`);
  if (batch && batch.written) L.push(`- 📦 **修复候选批次：${batch.file}**（${stable.length} 条重复信号，建议版本 v${batch.version}）；先复现分类，PR通过并获批准后才部署`);
  else if (batch) L.push(`- 📦 修复批次：${batch.reason}`);
  return L;
}

module.exports = { digestJournal, loadLedger, upsertLedger, shouldBatch, maybeWriteFixBatch, renderLedgerSection, normKey, bumpPatch, BATCH_MIN, BATCH_AGE };
