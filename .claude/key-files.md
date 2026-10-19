# 关键文件速查（表手写于 gen-knowledge-maps.js，路径自动核验）

> 生成：2026-10-18。表格内容维护在 `scripts/gen-knowledge-maps.js` 的 `KEY_FILES` 常量里——**改表就改那里再重跑**，不要直接编辑本文件。
> 标 ⚠ 的路径在生成时不存在，说明文件已迁移或改名，需要更新常量。

## 核心架构

| 功能 | 文件 | 备注 |
|---|---|---|
| 阶段契约（只读 H1） | `src/main/v2/contracts.js` | 阶段顺序 / 依赖 / 主产物类型 |
| 零 AI 质检层（H3） | `src/main/v2/quality.js` | 纯函数：字数 / 正则 / 结构 / 口播字数 |
| 本体不变量 | `src/main/v2/ontology.js` | INV1–5 硬 / INV8–13 软 / CIT1–5 引用核验 |
| 数据库 | `src/main/database/db-simple.js` | JSON 库 + 写入闸（INV5 确认顶旧） |
| 知识层单点注入 | `src/main/services/knowledge-graph.service.js` | contextInjectionText：课程级事实 / 知识点 / 术语 / 衔接 |
| 导出唯一出口 | `src/main/export/write-safe.js` | 所有落盘走这里，被锁自动改名 |
| 归档服务 | `src/main/services/auto-archive.service.js` | 确认即归档到课程库；与手动导出同一函数 |

## Web 运行时（Phase-11）

| 功能 | 文件 | 备注 |
|---|---|---|
| 入口 / 路由 / 管理面 | `src/server/server.js` | 登录 · /api/ipc · SSE · files · 心跳保活 · 部署端点 |
| 多租户上下文 | `src/server/context.js` | runAs / 配额 / inside() 越权校验 |
| Electron 替身 | `src/server/electron-shim.js` | ipcMain/dialog/shell/net 的浏览器替身，收集全部 handler |
| 出图替身 | `src/server/browser-shim.js` | BrowserWindow → chromium；中文字体别名 |
| 前端桥 | `src/preload/index.js` | 被 api-bridge.js 包一层后在浏览器定义 window.electronAPI |

## AI 与 Prompt

| 功能 | 文件 | 备注 |
|---|---|---|
| AI 客户端 | `src/main/api/ark-course-client.js` | chatJson 自动降级 json_object |
| Prompt 装配器（H12） | `src/main/agent/prompt-assembler.js` | systemPrompt 必须走装配 |
| 讲稿生成 | `src/main/ipc/v2/lesson.handlers.js` | 讲稿生成入口 v2:lessonGenerateDraft（专题讲义，prompt 在 prompts/lecture-topic.md；格式唯一实现 src/shared/lecture-format.js） |
| URL 抓取单一咽喉（H13） | `src/main/services/web-extractor.service.js` | 4 层策略，零云依赖 |

## 导出

| 功能 | 文件 | 备注 |
|---|---|---|
| 报告 HTML 2.0 | `src/main/export/report-html2.js` | 三种 mediaMode：embed / local / http |
| Word | `src/main/export/word.js` | 讲稿表头学时取 lessonMeta（F92） |
| 进度表 Word | `src/main/export/schedule-word.js` |  |

## 部署与运维

| 功能 | 文件 | 备注 |
|---|---|---|
| 一键部署 | `scripts/deploy/deploy.sh` | 备份 → 拉码 → 装依赖 → 构建 → 门禁 → 绿才重启 → healthz；--rollback |
| 服务安装 | `scripts/deploy/setup-web-service.sh` | systemd + Caddy 反代块 |
| 夜跑 | `scripts/deploy/nightly-report.js` |  |

## 知识库入口

| 功能 | 文件 | 备注 |
|---|---|---|
| 入口页 | `CLAUDE.md` | ≤200 行 |
| 阶段快照 | `CONTEXT.md` |  |
| 拍板台账 | `DECISIONS.md` | 入口 <700 行；历史在 .claude/archive/ |
| 治理知识库索引 | `.claude/README.md` |  |
| Claude 私有记忆（仓库外） | `~/.claude/projects/<项目>/memory/MEMORY.md` | 机器/人绑定，不进仓库 |
| 推理笔记（仓库外） | `~/.claude/approaches/INDEX.md` | 跨项目 |
