#!/usr/bin/env node
/*
 * verify-doc-consistency.js — 治理层文档一致性门禁（2026-08-03 A1 上下文审计立项）
 *
 * 背景：CONTEXT.md 过期 2.5 个月（"投毒"）、CLAUDE.md 头部 v4.3.3 vs 快讯 v4.5.2、
 *       H1-H13 标题 vs 表格 H15、hard-constraints.md 漏 H14 —— 四处漂移无机制拦截。
 * 依据：上下文工程指南第 9/10 章（混淆/投毒失效模式 + 上下文审计常态化）。
 * 纪律：H4 精神——verify 只加不删。
 *
 * 断言：
 *   ① README / CLAUDE.md(头部+快讯) / CONTEXT.md 四处版本号一致
 *   ② CLAUDE.md 硬约束表 H 编号连续，且条目数 = hard-constraints.md 的 "## H" 数
 *   ③ CLAUDE.md 正文引用的 H 区间（H1-Hn）与表格最大编号一致
 *   ④ CONTEXT.md 快照日期距今 ≤ 45 天（超时黄色警告，不红；>90 天才算失败）
 *
 * 用法：node scripts/verify-doc-consistency.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0, warn = 0;
const ok = (name) => { pass++; console.log(`  ✅ ${name}`); };
const bad = (name, detail) => { fail++; console.log(`  ❌ ${name}\n     ${detail}`); };
const yellow = (name, detail) => { warn++; console.log(`  ⚠️  ${name} — ${detail}`); };

const readme = read('README.md');
const claude = read('CLAUDE.md');
const context = read('CONTEXT.md');
const hard = read('.claude/hard-constraints.md');

// ① 版本号一致
const vReadme = (readme.match(/当前版本：\*\*(v\d+\.\d+\.\d+(?:-[\w.-]+)?)\*\*/) || [])[1];
const vClaudeHead = (claude.match(/驭课 Agent (v\d+\.\d+\.\d+(?:-[\w.-]+)?) 项目入口/) || [])[1];
const vClaudeNews = (claude.match(/当前版本 \| \*\*(v\d+\.\d+\.\d+(?:-[\w.-]+)?)\*\*/) || [])[1];
const vContext = (context.match(/·\s*(v\d+\.\d+\.\d+(?:-[\w.-]+)?)\s*·/) || [])[1];
const versions = { 'package.json': 'v' + JSON.parse(read('package.json')).version, 'README.md': vReadme, 'CLAUDE.md 头部': vClaudeHead, 'CLAUDE.md 版本快讯': vClaudeNews, 'CONTEXT.md': vContext };
const missing = Object.entries(versions).filter(([, v]) => !v);
if (missing.length) {
  bad('版本号可提取', `未匹配到版本号：${missing.map(([k]) => k).join(' / ')}`);
} else {
  const uniq = [...new Set(Object.values(versions))];
  if (uniq.length === 1) ok(`版本号五处一致（${uniq[0]}）`);
  else bad('版本号五处一致', Object.entries(versions).map(([k, v]) => `${k}=${v}`).join(' · '));
}

// ② H 编号连续 + 与详情文件条目数一致
const tableHs = [...claude.matchAll(/^\| H(\d+) \|/gm)].map((m) => Number(m[1])).sort((a, b) => a - b);
const detailHs = [...hard.matchAll(/^## H(\d+)：/gm)].map((m) => Number(m[1])).sort((a, b) => a - b);
if (!tableHs.length) {
  bad('CLAUDE.md 硬约束表可解析', '未匹配到 | Hn | 行');
} else {
  const contiguous = tableHs.every((h, i) => h === i + 1);
  if (contiguous) ok(`CLAUDE.md 硬约束表 H1-H${tableHs.length} 连续`);
  else bad('CLAUDE.md 硬约束表编号连续', `实际序列：${tableHs.join(',')}`);
  const missingInDetail = tableHs.filter((h) => !detailHs.includes(h));
  if (!missingInDetail.length && detailHs.length === tableHs.length) {
    ok(`hard-constraints.md 条目与表格一一对应（${detailHs.length} 条）`);
  } else {
    bad('hard-constraints.md 条目与表格一致',
      `表格 ${tableHs.length} 条 vs 详情 ${detailHs.length} 条；详情缺失：${missingInDetail.length ? 'H' + missingInDetail.join(',H') : '无'}；多余：${detailHs.filter((h) => !tableHs.includes(h)).map((h) => 'H' + h).join(',') || '无'}`);
  }
}

// ③ 正文 H 区间引用与最大编号一致
const maxH = tableHs[tableHs.length - 1];
const rangeRefs = [...claude.matchAll(/H1-H(\d+)/g)].map((m) => Number(m[1]));
if (maxH && rangeRefs.length) {
  const stale = rangeRefs.filter((n) => n !== maxH);
  if (!stale.length) ok(`正文 H1-H${maxH} 区间引用一致（${rangeRefs.length} 处）`);
  else bad('正文 H 区间引用一致', `存在过期引用 H1-H${[...new Set(stale)].join('/H1-H')}（应为 H1-H${maxH}）`);
}

// ⑤ 界面版本无硬编码（2026-08-04 v4.6.0 发版事故：安装包界面仍显示 v4.5.2）
//    版本唯一来源 = package.json：渲染层经 vite define __APP_VERSION__，主进程经 app.getVersion()
try {
  const checks = [
    ['src/renderer/index.html 标题不含硬编码版本', !/v\d+\.\d+\.\d+/.test((read('src/renderer/index.html').match(/<title>[^<]*<\/title>/) || [''])[0])],
    ['V2App.jsx 使用 __APP_VERSION__ 注入', read('src/renderer/src/v2/V2App.jsx').includes('__APP_VERSION__')],
    ['V2App.jsx 徽章无硬编码版本', !/v2-title-version">v\d/.test(read('src/renderer/src/v2/V2App.jsx'))],
    ['HelpPanel.jsx 使用 __APP_VERSION__ 注入', read('src/renderer/src/v2/HelpPanel.jsx').includes('__APP_VERSION__')],
    ['main/index.js 窗口标题用 app.getVersion()', /title:.*app\.getVersion\(\)/.test(read('src/main/index.js'))],
    ['package.json description 不含版本号（exe 文件说明元数据来源）', !/v?\d+\.\d+\.\d+/.test(JSON.parse(read('package.json')).description || '')],
  ];
  const failed = checks.filter(([, pass]) => !pass);
  if (!failed.length) ok(`界面版本唯一来源（${checks.length} 处显示源均无硬编码）`);
  else failed.forEach(([name]) => bad(name, '版本显示源出现硬编码回归——发版会再现"装了新版界面显示旧版"'));
} catch (e) {
  bad('界面版本源文件可读', String(e.message || e));
}

// ④ CONTEXT.md 快照新鲜度
const dateM = context.match(/（(\d{4})-(\d{2})-(\d{2})/);
if (!dateM) {
  bad('CONTEXT.md 快照日期可提取', '首行未匹配（YYYY-MM-DD');
} else {
  const days = Math.floor((Date.now() - new Date(`${dateM[1]}-${dateM[2]}-${dateM[3]}`)) / 86400000);
  if (days <= 45) ok(`CONTEXT.md 快照 ${days} 天前更新（≤45 天）`);
  else if (days <= 90) yellow('CONTEXT.md 快照偏旧', `${days} 天未更新（>45 天，请在下次会话重写快照）`);
  else bad('CONTEXT.md 快照过期', `${days} 天未更新（>90 天，等同投毒，必须重写）`);
}

// ⑦ 入口页漏登检测（2026-08-24 新增）
//   起因：H16 在 .claude/hard-constraints.md 里有完整定义，CLAUDE.md 的 H 表却只到 H15。
//   原有断言②只比对"两者条目数相等"，交集自洽就通过 —— 漏登的那条永远发现不了。
//   CLAUDE.md 是每次会话必读的唯一入口，漏登 = 该硬约束事实上失效。
{
  const hcNums = [...hard.matchAll(/^## (H\d+)/gm)].map((m) => m[1]);
  const tblNums = [...claude.matchAll(/^\| (H\d+) \|/gm)].map((m) => m[1]);
  const miss = hcNums.filter((x) => !tblNums.includes(x));
  if (miss.length === 0) ok(`入口页 CLAUDE.md 登记了全部硬约束（${hcNums.length} 条）`);
  else bad('入口页 CLAUDE.md 漏登硬约束', `hard-constraints.md 有但 CLAUDE.md 缺：${miss.join("、")} —— 入口页是每次会话必读的唯一入口，漏登等于该约束失效`);
}

console.log(`\nverify-doc-consistency: ${pass} 过 / ${fail} 挂 / ${warn} 黄`);
process.exit(fail ? 1 : 0);
