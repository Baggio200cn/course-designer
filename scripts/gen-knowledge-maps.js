#!/usr/bin/env node
'use strict';
/**
 * gen-knowledge-maps.js — 从代码现状自动生成 .claude/ 下三张"地图"
 *
 *   .claude/ipc-map.md        ← 扫 src/main/ipc/**\/*.handlers.js，数 ipcMain.handle 与 channel 名
 *   .claude/verify-matrix.md  ← 扫 scripts/verify-*.js + package.json 的 verify:* 脚本与 gate 组成
 *   .claude/key-files.md      ← 手工维护的「关键文件」表（本文件内 KEY_FILES 常量）+ 自动核验每个路径是否存在
 *
 * 为什么要有这个脚本（2026-09-04 蒸馏时发现）：
 *   三张地图全靠手改，结果 ipc-map 写着 87 个 handler / v2 下 4 个文件，实际 232 个 / 17 个；
 *   key-files 还指向早已迁走的 .claude-memory/；verify-matrix 列的是 Phase-5/6 的脚本名。
 *   地图与领土差 2.7 倍，等于没有地图。从此地图只能生成、不能手改。
 *
 * 用法：node scripts/gen-knowledge-maps.js          # 写入三张地图
 *       node scripts/gen-knowledge-maps.js --check  # 只比对，有漂移则 exit 1（供 verify:docs 调用）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CHECK = process.argv.includes('--check');
const today = new Date().toISOString().slice(0, 10);

// ────────────────────────────────────────────────────────────────────
// 1) IPC 地图
// ────────────────────────────────────────────────────────────────────
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.js$/.test(e.name)) out.push(p);
  }
  return out;
}

function scanHandlers() {
  const base = path.join(ROOT, 'src/main/ipc');
  const files = walk(base).sort();
  const rows = [];
  let total = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const channels = [...src.matchAll(/ipcMain\.handle\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
    if (!channels.length) continue;
    total += channels.length;
    // 头注释第一行当作用途说明（handler 文件都有 /** ... */ 头）
    const head = (src.match(/\/\*\*\s*\n\s*\*\s*([^\n]+)/) || [])[1] || '';
    rows.push({ rel: path.relative(ROOT, f).replace(/\\/g, '/'), n: channels.length, head: head.trim(), channels });
  }
  return { rows, total };
}

function renderIpcMap({ rows, total }) {
  const v1 = rows.filter((r) => !r.rel.includes('/v2/'));
  const v2 = rows.filter((r) => r.rel.includes('/v2/'));
  const line = (r) => `| \`${r.rel.replace('src/main/ipc/', '')}\` | ${r.n} | ${r.head.replace(/\|/g, '\\|')} |`;
  return [
    '# IPC Handler 文件地图（自动生成，勿手改）',
    '',
    `> 生成：${today} · 由 \`scripts/gen-knowledge-maps.js\` 扫描 \`src/main/ipc/\` 产出。`,
    `> 共 **${rows.length} 个 handler 文件 · ${total} 个 channel**。改了 handler 后重跑生成脚本；\`npm run verify:docs\` 会比对漂移。`,
    '',
    '## 规则（不变）',
    '',
    '- `src/main/index.js` 只做启动 + 注册（H2）；新 handler 按业务领域进对应文件，通过 `_registry.js` 注册。',
    '- Web 版 `src/server/electron-shim.js` 会收集这里全部 handler，浏览器经 `POST /api/ipc/<channel>` 调用——**Web 服务直接复用这里的 handler**（桌面版已于 2026-09-29 删除，src/main 业务代码经 shim 在 Node 服务里运行）。',
    '- 新加 handler 五步：选对文件 → 文件末尾 `ipcMain.handle` → `_registry.js` 注册 → `src/preload/index.js` 暴露 → 真实点测。',
    '',
    `## v1 handlers（${v1.length} 文件 · ${v1.reduce((s, r) => s + r.n, 0)} channel）`,
    '',
    '| 文件 | channel 数 | 用途 |',
    '|---|---|---|',
    ...v1.map(line),
    '',
    `## v2 handlers（${v2.length} 文件 · ${v2.reduce((s, r) => s + r.n, 0)} channel）`,
    '',
    '| 文件 | channel 数 | 用途 |',
    '|---|---|---|',
    ...v2.map(line),
    '',
    '## 全部 channel 清单（按文件）',
    '',
    ...rows.map((r) => `- **${r.rel.replace('src/main/ipc/', '')}**：${r.channels.map((c) => `\`${c}\``).join(' · ')}`),
    '',
  ].join('\n');
}

// ────────────────────────────────────────────────────────────────────
// 2) 验证矩阵
// ────────────────────────────────────────────────────────────────────
function scanVerify() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const scripts = pkg.scripts || {};
  const verifyNpm = Object.entries(scripts).filter(([k]) => /^verify:/.test(k));
  const gate = String(scripts['verify:gate'] || '');
  const gateParts = gate.split('&&').map((s) => s.trim()).filter(Boolean);
  const files = fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => /^verify-.*\.js$/.test(f)).sort();
  const e2e = fs.existsSync(path.join(ROOT, 'scripts/e2e'))
    ? fs.readdirSync(path.join(ROOT, 'scripts/e2e')).filter((f) => /\.js$/.test(f)).sort() : [];
  return { verifyNpm, gateParts, files, e2e };
}

// 「改了什么 → 跑什么」这张表必须人写（机器不知道语义），但每条路径都会被核验存在
const CHANGE_TO_VERIFY = [
  ['src/server/*（server / context / shim）', 'npm run verify:web', '真实 spawn 服务：登录 / 隔离 / 401 / SSE / bridge'],
  ['src/server/browser-shim.js / 任何出图相关', 'npm run verify:render', '真开 chromium：SVG→PNG / 页图 / PDF / 并发闸 / 字体'],
  ['src/renderer/**（任何 UI）', 'npm run build:web → npm run verify:ui-shell + npm run verify:ui-seeded', 'H16：Playwright 网页真点 + elementFromPoint 命中测试，不是给 input.value 赋值（2026-09-29 拍板⑨，Electron verify:ui 已删）'],
  ['src/main/v2/contracts.js（H1 只读）', 'npm run verify:contracts', '阶段链 / 解锁 / 主产物类型'],
  ['src/main/v2/quality.js / ontology.js', 'npm run verify:gate', '质检与不变量是全链路的，跑全门禁'],
  ['src/main/export/*', 'npm run verify:export-content', '导出内容非空壳 / 文件名与内容一致'],
  ['src/main/services/*.service.js', 'npm run verify:integration', '工作流集成'],
  ['prompts/*.md', '走 prompt-experiment skill（全卷重考 ≥2 轮）', '改 prompt 不是改代码，读数不动的改动叫扰动'],
  ['AI endpoint / 模型', 'H15 重考：全卷 + L3 校准集', '换仪器必须重新校准'],
  ['scripts/deploy/*', 'ssh 到服务器跑 deploy.sh 看 healthz', '部署脚本本身没有单测，只能真跑'],
  ['CLAUDE.md / .claude/*.md', 'npm run verify:docs', '入口页 ≤200 行 / DECISIONS 入口 <700 行 / 地图无漂移'],
];

function renderVerifyMatrix({ verifyNpm, gateParts, files, e2e }) {
  return [
    '# 验证矩阵（自动生成，勿手改）',
    '',
    `> 生成：${today} · 由 \`scripts/gen-knowledge-maps.js\` 扫描 \`package.json\` 与 \`scripts/\` 产出。`,
    '> 原则：**修了什么 → 必须跑什么**。不确定就把改动范围告诉用户，让用户决定。门禁只加不删（H4）。',
    '',
    '## 改了什么 → 跑什么',
    '',
    '| 修改范围 | 必须运行 | 为什么 |',
    '|---|---|---|',
    ...CHANGE_TO_VERIFY.map(([a, b, c]) => `| ${a} | \`${b}\` | ${c} |`),
    '',
    `## \`npm run verify:gate\` 的组成（${gateParts.length} 步，全绿才允许部署重启）`,
    '',
    ...gateParts.map((p, i) => `${i + 1}. \`${p}\``),
    '',
    `## package.json 里全部 verify 命令（${verifyNpm.length} 个）`,
    '',
    '| 命令 | 内容 |',
    '|---|---|',
    ...verifyNpm.map(([k, v]) => `| \`npm run ${k}\` | \`${String(v).slice(0, 110)}${String(v).length > 110 ? '…' : ''}\` |`),
    '',
    `## scripts/ 下全部 verify 脚本（${files.length} 个）`,
    '',
    ...files.map((f) => `- \`scripts/${f}\``),
    '',
    `## scripts/e2e/（${e2e.length} 个）`,
    '',
    ...e2e.map((f) => `- \`scripts/e2e/${f}\``),
    '',
  ].join('\n');
}

// ────────────────────────────────────────────────────────────────────
// 3) 关键文件速查（表手写，路径自动核验）
// ────────────────────────────────────────────────────────────────────
const KEY_FILES = [
  ['核心架构', [
    ['阶段契约（只读 H1）', 'src/main/v2/contracts.js', '阶段顺序 / 依赖 / 主产物类型'],
    ['零 AI 质检层（H3）', 'src/main/v2/quality.js', '纯函数：字数 / 正则 / 结构 / 口播字数'],
    ['本体不变量', 'src/main/v2/ontology.js', 'INV1–5 硬 / INV8–13 软 / CIT1–5 引用核验'],
    ['数据库', 'src/main/database/db-simple.js', 'JSON 库 + 写入闸（INV5 确认顶旧）'],
    ['知识层单点注入', 'src/main/services/knowledge-graph.service.js', 'contextInjectionText：课程级事实 / 知识点 / 术语 / 衔接'],
    ['导出唯一出口', 'src/main/export/write-safe.js', '所有落盘走这里，被锁自动改名'],
    ['归档服务', 'src/main/services/auto-archive.service.js', '确认即归档到课程库；与手动导出同一函数'],
  ]],
  ['Web 运行时（Phase-11）', [
    ['入口 / 路由 / 管理面', 'src/server/server.js', '登录 · /api/ipc · SSE · files · 心跳保活 · 部署端点'],
    ['多租户上下文', 'src/server/context.js', 'runAs / 配额 / inside() 越权校验'],
    ['Electron 替身', 'src/server/electron-shim.js', 'ipcMain/dialog/shell/net 的浏览器替身，收集全部 handler'],
    ['出图替身', 'src/server/browser-shim.js', 'BrowserWindow → chromium；中文字体别名'],
    ['前端桥', 'src/preload/index.js', '被 api-bridge.js 包一层后在浏览器定义 window.electronAPI'],
  ]],
  ['AI 与 Prompt', [
    ['AI 客户端', 'src/main/api/ark-course-client.js', 'chatJson 自动降级 json_object'],
    ['Prompt 装配器（H12）', 'src/main/agent/prompt-assembler.js', 'systemPrompt 必须走装配'],
    ['讲稿生成', 'src/main/ipc/v2/lesson.handlers.js', '讲稿生成入口 v2:lessonGenerateDraft（专题讲义，prompt 在 prompts/lecture-topic.md；格式唯一实现 src/shared/lecture-format.js）'],
    ['URL 抓取单一咽喉（H13）', 'src/main/services/web-extractor.service.js', '4 层策略，零云依赖'],
  ]],
  ['导出', [
    ['报告 HTML 2.0', 'src/main/export/report-html2.js', '三种 mediaMode：embed / local / http'],
    ['Word', 'src/main/export/word.js', '讲稿表头学时取 lessonMeta（F92）'],
    ['进度表 Word', 'src/main/export/schedule-word.js', ''],
  ]],
  ['部署与运维', [
    ['一键部署', 'scripts/deploy/deploy.sh', '备份 → 拉码 → 装依赖 → 构建 → 门禁 → 绿才重启 → healthz；--rollback'],
    ['服务安装', 'scripts/deploy/setup-web-service.sh', 'systemd + Caddy 反代块'],
    ['夜跑', 'scripts/deploy/nightly-report.js', ''],
  ]],
  ['知识库入口', [
    ['入口页', 'CLAUDE.md', '≤200 行'],
    ['阶段快照', 'CONTEXT.md', ''],
    ['拍板台账', 'DECISIONS.md', '入口 <700 行；历史在 .claude/archive/'],
    ['治理知识库索引', '.claude/README.md', ''],
    ['Claude 私有记忆（仓库外）', '~/.claude/projects/<项目>/memory/MEMORY.md', '机器/人绑定，不进仓库'],
    ['推理笔记（仓库外）', '~/.claude/approaches/INDEX.md', '跨项目'],
  ]],
];

function renderKeyFiles() {
  const out = [
    '# 关键文件速查（表手写于 gen-knowledge-maps.js，路径自动核验）',
    '',
    `> 生成：${today}。表格内容维护在 \`scripts/gen-knowledge-maps.js\` 的 \`KEY_FILES\` 常量里——**改表就改那里再重跑**，不要直接编辑本文件。`,
    '> 标 ⚠ 的路径在生成时不存在，说明文件已迁移或改名，需要更新常量。',
    '',
  ];
  let missing = 0;
  for (const [group, items] of KEY_FILES) {
    out.push(`## ${group}`, '', '| 功能 | 文件 | 备注 |', '|---|---|---|');
    for (const [fn, file, note] of items) {
      const isExternal = file.startsWith('~');
      const exists = isExternal || fs.existsSync(path.join(ROOT, file));
      if (!exists) missing += 1;
      out.push(`| ${fn} | \`${file}\`${exists ? '' : ' ⚠ 不存在'} | ${note} |`);
    }
    out.push('');
  }
  return { text: out.join('\n'), missing };
}

// ────────────────────────────────────────────────────────────────────
function writeOrCheck(rel, content) {
  const p = path.join(ROOT, rel);
  const old = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  // 比对时忽略生成日期那一行
  const norm = (s) => s.replace(/> 生成：\d{4}-\d{2}-\d{2}/g, '> 生成：DATE');
  const same = norm(old) === norm(content);
  if (CHECK) {
    console.log((same ? '  ✓ ' : '  ✗ ') + rel + (same ? ' 无漂移' : ' 已漂移（请重跑 gen-knowledge-maps.js）'));
    return same;
  }
  fs.writeFileSync(p, content, 'utf8');
  console.log('  ✓ 写入 ' + rel + (same ? '（无变化）' : ''));
  return true;
}

const ipc = scanHandlers();
const vf = scanVerify();
const kf = renderKeyFiles();
console.log(`扫描：${ipc.rows.length} 个 handler 文件 / ${ipc.total} channel · ${vf.files.length} 个 verify 脚本 · gate ${vf.gateParts.length} 步`);
if (kf.missing) console.log(`  ⚠ key-files 里有 ${kf.missing} 个路径不存在，请更新 KEY_FILES 常量`);
const ok = [
  writeOrCheck('.claude/ipc-map.md', renderIpcMap(ipc)),
  writeOrCheck('.claude/verify-matrix.md', renderVerifyMatrix(vf)),
  writeOrCheck('.claude/key-files.md', kf.text),
].every(Boolean);
if (CHECK && !ok) process.exit(1);
