# Phase-11 · 驭课 Web 版（生产版转 web，老师拍板 2026-08-23）

> 老师原话："我们必须要把生产版改为 web 端的，安装包形式太不利于潜在客户的测试工作了。"
> 本文件 = 立项依据与施工图。已有结论禁止重推导。

## 一、侦察结论（2026-08-23，只读代码统计）

| 项 | 数字 | 含义 |
|---|---|---|
| IPC 通道 | 224（`ipcMain.handle`） | 全部业务入口；**不改业务代码**，只换调用通道 |
| preload 暴露 api | 209 | 渲染层通过 `window.api.xxx(payload)` 调用，可机械生成 HTTP 影子 |
| 渲染层直接依赖 electron/Node | **0 处** | React 应用可原样跑在浏览器里 |
| 主进程 Electron 专属 API | dialog 24 处 / BrowserWindow 55 / app.getPath 19 / shell 10 / webContents 29 / protocol 2 / printToPDF 5 | 需要"替身"的全部面；集中在 ~10 个文件 |
| 服务层 fs 读写 | 26 个文件 | 只需把"根目录"换成"每用户目录"，函数不变 |
| DB | JSON 文件，路径来自 userData/env | 每用户一个目录即多租户 |

**结论**：Harness 的回报来了——224 个 handler 一个不用重写；要做的是 **① IPC→HTTP 桥 ② 十个 Electron 替身 ③ 多租户目录与登录 ④ 文件流 ⑤ 部署流水线**。

## 二、架构（一张图）

```
浏览器（React 原样 + window.api 的 HTTP 影子）
   │ POST /api/ipc/:channel {payload}   /files/<user>/...   /upload
   ▼
Node 服务（express）──  fake ipcMain 注册 224 个 handler（复用 src/main/ipc/_registry.js）
   │  getDeps() → 按登录用户返回 { db: 该用户 JSON 库, workspaceRoot: data/users/<id>/课程库 }
   │  替身：dialog→返回服务端路径+下载链接 · BrowserWindow/printToPDF/web-extractor→playwright-chromium
   │        app.getPath→用户目录 · shell→no-op+URL · local-img://→/files 路由 · clipboard→no-op
   ▼
data/users/<id>/{course-designer-data.json, 课程库/, _生成图片/}     Ark API（平台 key+配额 或 BYO）
Caddy：/yuke/ → 127.0.0.1:8300 ；更新=git pull && build && pm2 restart（前端刷新即新）；cron 夜跑 gap-engine
```

## 三、里程碑与判据

| 里程碑 | 内容 | 判据 | 估时 |
|---|---|---|---|
| W0 桥接骨架 | fake-ipcMain 加载 _registry；HTTP 影子生成器（解析 preload 209 条）；登录（邀请码）；每用户目录 | 浏览器里：登录 → 新建课程 → 上传素材 → 生成进度表 → 确认，全程真实 API | 2 天 |
| W1 八阶段跑通 | 文件上传（素材/证据/参考图）、下载（导出物/课程库 zip）、图片静态路由、playwright 替身（页图合成/报告 PDF/网页抓取）、批量配图 | 两门课在 web 端从 ⓪ 跑到 ⑧，verify:gate 全绿 + 一次 10 节审计 | 4-5 天 |
| W2 多租户/安全 | 邀请码管理、每用户配额（Ark 花费）、并发锁（JSON 库写入串行化）、日志与崩溃上报、HTTPS（已有） | 3 个账号同时跑不串库；配额耗尽有提示 | 2-3 天 |
| W3 流水线 | `deploy.sh`：git pull → npm ci → vite build → pm2 reload；版本号+构建戳；cron 夜跑 + 晨报页；体验站（两门课成品在线浏览/下载） | 我推一次 = 老师刷新即新；晨报每天出现在 /yuke-morning/ | 1-2 天 |
| W4 试用 | 老师 + 2-3 位潜在客户试用；反馈→断言 | block 0；客户能独立跑完一门课 | 1 周 |

总计约 3 周到"可给客户测试"。桌面版保留为离线/个人版（同一代码库，Electron 只是另一个壳）。

## 四、老师拍板（2026-08-23 已定）

| # | 项 | 拍板 | 落地方式 |
|---|---|---|---|
| 1 | 登录 | **邀请码**；每码一个试用额度（默认 **¥100**），超出后让客户**自己付费**（自填 Ark key 继续用） | context.js invites.json（code/name/quotaCNY）；quotaStatus；QUOTA_EXCEEDED 提示文案引导到「API 配置」 |
| 2 | API key | **平台统一 key + 每人配额**（同 1，¥100 阈值）；客户自填 key 不计入配额 | request-utils.postJsonWithRetry 单咽喉：前置 __yukeQuotaGate，成功后 __yukeUsageHook 记 usage.jsonl；PLATFORM_KEYS 判别 |
| 3 | 体验站 | **先不做**；等老师把精品课示例做好 → web 页加「成功案例」按钮，可在线逐环节预览与下载 | W3 末尾；入口放首页（我的课程页）右上；数据源=老师指定的两门课课程库目录只读镜像 |
| 4 | 服务器 | 现有 ECS 2vCPU/4GB 先顶试用；客户 **>10 并发**再升配，**要有提醒** | W2：进程内并发计数 + /healthz 暴露 active/峰值；超 10 → 晨报/日志告警 + 首页横幅「当前人多，生成会慢」 |

### W0 进展（2026-08-23）—— 判据达成（浏览器里真实 API 全程）
| 步骤 | 证据 |
|---|---|
| 服务启动 | `node src/server/server.js` → /healthz handlers=224 |
| 登录 | /yuke/login.html 邀请码 → cookie → /yuke/ 完整应用（api-bridge 211 个函数） |
| 多租户 | YK-TEST01 / YK-TEST02 各自 JSON 库与目录，互不可见；未登录 401；/files 越权 403 |
| 建课 | 中文课名正常（早先 curl 乱码是 Git Bash 编码，非服务问题） |
| 上传素材 | 备课空间拖入 .md → 入池 225 字；docx 走 system:readDocxContent base64 通道解析成功（<20MB 的 pdf/pptx/docx/xlsx/epub/图片 OCR 都是这条 base64 链路，Web 端零改动） |
| 生成进度表（AI） | Ark 突发流量保护重试 2 次后成功；usage.jsonl：tokensIn 5927 / tokensOut 4007 / ¥0.0128；/api/me 配额 used 同步 |
| 确认 | v2:confirmSchedule → 教学设计解锁，批量面板显示 4 节 |
| 导出 | v2:exportScheduleWord → 写到 users/<码>/downloads → 结果带 __downloads → 浏览器自动下载（Content-Disposition attachment，9.5KB docx） |
| SSE | v2:invalidate / v2:pptProgress 经 event.sender.send / webContents.send → 本用户 EventSource 收到 |
| 门禁 | 新增 `scripts/verify-web-server.js`（真实 spawn 服务，15 断言：健康/401/登录/配额/隔离/工作区/docx/SSE/403/bridge 编译）；`npm run verify:web`；已并入 verify:gate 末尾 |

踩坑：① bridge 把 preload 原文直接拼进外层作用域，与 `const { contextBridge }` 重名 → SyntaxError 整页白屏 → 内层函数包一层；② 新建课程若不走 UI（直接 IPC）不会 setWorkflowStage('material')，备课空间显示"未解锁"——是 UI 侧的两步调用，不是 Web 缺陷；③ mammoth 对 <20 字 docx 报"内容过少"，门禁夹具要够长。

W0 遗留（进 W1）：>20MB 文件浏览器拿不到 file.path → 需 /api/upload 落盘再走 filePath 解析；导出"打开文件夹"按钮在 Web 无意义，改为"再次下载"。

### W1 开工前的 H8 决策（待老师批）
media.handlers / index.js / report-export / web-extractor / prompt.handlers / export.handlers / svg-png / system.handlers / ppt.handlers 共 9 个文件用到 Electron 离屏渲染（printToPDF / capturePage / executeJavaScript）——页图合成、报告 PDF、网页抓取（H13）、SVG→PNG。Web 版服务器上没有 Electron 窗口，需要一个替身：
- **推荐：`playwright-core`（不自带浏览器，~3MB）+ 服务器 apt 装 chromium + fonts-noto-cjk**。替身实现集中在 electron-shim 的 FakeWebContents（loadURL→page.setContent、printToPDF→page.pdf、capturePage→page.screenshot、executeJavaScript→page.evaluate），9 个业务文件一行不改。
- 备选：服务器直接跑 Electron（devDependency 已有）+ xvfb——重、难维护，不推荐。
- 按 H8，加 playwright-core 依赖需老师一句"同意"再动。

## 五、已知风险（不回避）

- Windows 路径/PowerShell 残留（导出/归档代码里的 `\\`、`soffice`）要逐处过一遍；
- JSON 库多用户并发：每用户独立文件 + 进程内写锁可解，单用户内仍是串行；
- 报告 PDF / 页图合成依赖 Chromium 替身：playwright 在 Linux 的中文字体需装 Noto CJK；
- 安全：上传文件类型白名单、路径穿越、配额、下载鉴权；
- 成本：批量配图是 token 大头，平台 key 必须有配额与日志。
