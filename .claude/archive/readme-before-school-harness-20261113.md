> 历史归档，保存于2026-11-13。下文含过时的能力与验收描述，不构成当前产品承诺。最新说明见 [README](README.md)。

# 驭课 Agent

> **新定位：驭课，帮学校把资料和教师经验变成有依据、能验收、可持续更新的价值资产。**
>
> **开发分支说明（2026-11-13）**：正在建设校本 Harness 与课程工作台，尚未发布。新功能的实施边界、教师操作标准及待完成验收见[建设方案](docs/internal/驭课校本Harness与课程工作台建设方案-待确认-20261112.md)。下文版本为既有版本记录，不能证明生产服务器当前版本；部署后须以健康检查和发布回执核实。
>
> 本次 PR 收尾会同步重整本文的技术与应用说明，移出过时的“当前状态”，补齐教师使用路径、架构与权限、模型配置、测试证据、部署回滚及已知限制。未完成的 CWC 第2节全流程与第3节补测不会写成已通过。

> **职业教育 9 阶段课程开发 Workflow Agent** — **Web 版**（浏览器访问，邀请码登录，零安装）；Electron 桌面版已于 2026-09-29 按老师拍板删除
>
> 当前版本：**v4.24.0**（2026-11-06，人工监督试运行）。讲稿按课件顺序关联讲内容素材，预审缺口、补充来源、对话修订与带封面 Word 输出；课件支持本地 GIF 制作与 PPT 导出。修复同课次设计版本溯源，加入10GiB空间警戒及冗余备份保护清理。教师内容三个月到期政策尚未启用。
> 最后更新：2026-11-06

---

## 项目概览

面向中职 / 职业院校教师的 AI 驱动课程开发工具。核心理念来自 **Harness Engineering**：

> 模型输出需要核查。系统通过来源记录、版本依赖、权限约束、回归评测与教师审核降低错误；程序检查通过不等于教学内容正确。

### 综合评价（2026-08-24）

**技术框架**：一套 React 源码跑在 Web 版上——Node 服务经宿主适配层 `src/main/host/electron.js` 提供 electron 形状的接口（electron 包本身已于 2026-09-30 卸载），`src/main` 的 IPC handler 原样跑在 HTTP 上，业务代码零改动（原 Electron 桌面壳已于 2026-09-29 删除）。四层架构落地：**数据层**（JSON 库 + 事务化写入）、**知识层**（素材标注 / 术语表 / 知识图谱 + 覆盖矩阵）、**语义层**（16 条不变量写入闸 + 引用溯源）、**Agent 层**（9 阶段工作流 + AI 先修老师批）。质量由 1300+ 条断言兜底（含两道真开浏览器点击的门禁），不靠模型自律。

**场景优势**：① **零门槛**——浏览器加邀请码即用，不装软件不配 API；② **产出即用**——交付 Word / PPTX / 互动测验 / PDF，直接进课堂，不是聊天记录；③ **反模板化**——学时、章节、考核实时读老师素材，缺了就报错让人补，杜绝千课一面；④ **成本可见**——每批生产显示 token 与费用；⑤ **自我体检**——每晚合成考生走真实路径自考出晨报；⑥ **分钟级上线**——一键部署含备份、门禁闸与自动回滚。

---

### 历史状态（原始记录，不能作为当前能力或验收结论）

| 项 | 详情 |
|---|---|
| 代码基线 | **v4.8.0**（2026-09-07 发版；第二轮四批 2026-09-06：三栏归位 / 目标直达自动铺路 / 依赖图失效传播 / 平台基线 / 导入替代 / 通用重试）· 本体 v2 一/二期 + 三期第一批 + 报告 2.0 + AI 先修老师批 |
| **生产形态** | **Web 版**（浏览器访问，邀请码登录，零安装）—— 唯一产品形态 |
| 桌面版 | **已删除**（2026-09-29 老师拍板）：Electron 打包 / 入口 / 桌面专属脚本与文档分批移除；`src/main` 业务代码经 `electron-shim` 由 Web 服务复用，保留 |
| 工作流 | **9 阶段**（material → schedule → design → ppt → lecture → quiz → homework → video → report），⓪ 备课空间可跳过；**目标直达**：备课空间确认后选「只要课件 / 讲稿 / 测验作业 / 微课」，必需的上游由 AI 自动铺路并标「AI 草稿·未复核」 |
| 工作区 | **三栏归位**（左栏 9 环节一条轨 / 中栏当前环节四段式 / 右栏抽屉新手默认收起），Anthropic 风米色主题；各环节侧列下沉 |
| 质量门禁 | **verify:gate 全绿**：canvas 954 + 工作流集成 316 + 合约 35 + 导出物语义 32 + Web 服务 78 + 出图替身 41 + **真点门禁 32（空课外壳）+ 26（种子课带数据页面：量精修预览宽高比 / 失效横幅 / 目标计划）** + 迁移/学时/启动/首页/文档一致性；地图（ipc-map / verify-matrix / key-files）由脚本生成，`--check` 漂移即挂 |
| 三层验收 | L1 verify:gate（静态断言）+ L2 verify-delivery-gate（交付门禁）+ L3 AI-as-judge（语义评审）|
| 夜跑自测 | **服务器 systemd timer 每日 03:30**：合成考生（YK-NIGHTLY）走真实 HTTP 生产路径跑考卷（进度表 → 设计 → 课件 → 讲稿 → 测验 全链，2026-09-06 起 5/5 段真跑）+ 真实用户用量汇总 + 出图体检 → 晨报 `/yuke/morning`（healthz 行标明 commit 与平台基线开关）|
| 升级纪律 | 六条发版原则 + 一键部署（备份 → 门禁 → 绿才切换 → 可回滚），见 `.claude/release-principles.md` |

---

## Web 版投产（Phase-11 · 2026-08-23 ~ 08-24）

> 老师拍板：「生产版必须改为 web 端，安装包形式太不利于潜在客户的测试工作」。

**核心做法：业务代码一行不改，只换"插座"。** 237 个 IPC handler、全部服务/本体/门禁原样运行在 Node HTTP 服务里。

| 构件 | 作用 |
|---|---|
| `src/server/server.js` | 零依赖 http 服务：邀请码登录（HMAC cookie）→ `POST /api/ipc/:channel` 转发到原 handler → SSE 推事件；`/api/upload` 大文件流式落盘；`/files` 按用户目录鉴权 |
| `src/server/electron-shim.js` | 劫持 `require('electron')` 与 `db-simple`：ipcMain→路由表、app.getPath→按用户目录、BrowserWindow 按**有无 preload** 分流（主窗口→SSE 广播 / 离屏渲染→playwright）、DB→多租户 Proxy |
| `src/server/browser-shim.js` | `playwright-core` 顶替 Electron 离屏窗口：页图合成 / 报告 PDF / SVG→PNG / 网页抓取。带**并发闸**（每 page 200-300MB，默认 2 路排队）+ browser 复用 + 空闲自动关 |
| `src/server/context.js` | AsyncLocalStorage 用户上下文、邀请码与配额（默认 ¥100 试用额度）、用量记账与**环节归因** |
| `api-bridge.js`（运行时生成）| 把 `src/preload/index.js` 原文包一层在浏览器里定义 `window.electronAPI`：`invoke`→HTTP、`on`→SSE。渲染层零改动 |

**多租户与计费**：一码一户（独立 JSON 库 + 独立课程目录，互不可见）；平台 key 调用计入配额，客户自填 key 不限量；管理员邀请码不限额。用量按 `{课程, 环节, 节次}` 归因 → 批量面板显示**本批 AI 账单**，课程头部显示累计花费。

**中文字体**：不改代码里 83 处 Windows 字体名，用 fontconfig 别名映射到开源可商用字体（雅黑→思源黑体、宋体→思源宋体、仿宋/楷体→霞鹜文楷、Consolas→更纱黑体等宽）。见 `scripts/deploy/99-yuke-cjk.conf`。

**部署与运维**（`scripts/deploy/`）：
- `install-server.sh` 一次性装机（chromium + 中文字体 + 别名，带自检清单）
- `setup-web-service.sh` 收官装配（数据目录 / 邀请码 / systemd 常驻 / Caddy 反代含备份校验自动回滚 / 夜跑定时器）
- `deploy.sh` 一键部署：备份数据 → git pull → 装依赖 → 服务器端构建前端 → 快速门禁 → **绿才重启**（红则旧版继续服务）→ healthz 复查；`--rollback` 一条命令回滚
- 管理面 `/api/admin/{status,logs,deploy,deploy/log}`（管理员邀请码）——远程诊断与触发部署，无需 SSH

**服务器 npm 铁则**：一律 `--ignore-scripts`。onnxruntime 等包的装后脚本会访问 GitHub 下二进制，国内必挂且失败会让 npm 回滚删光 node_modules。代价：抠图功能 Web 端暂不可用。

---

## v4.8 第二轮增量（2026-09-06 · 学校端试用反馈 + Codex 审计 · 四批一天落地）

> 输入：学校端老师 5 条反馈 + Codex 工程师审计报告；老师拍板四项：三栏归位 / 目标直达→导入替代 / 批次①②③④ / 修完一起部署。

| 批 | 落地 | 断言 |
|---|---|---|
| F100 | 建课重复且删不掉、备课空间锁死直落进度表——起点集合六份副本 → `v2/stage-starts.js` 从契约行为推导一份；建课 ref 级防重；首页卡片可删 | canvas ×17 |
| ① F101 | **三栏归位**：外壳五件抽到 `v2/shell/`（顶栏 / 左栏阶段轨 / 环节头四段式 / 底部常驻下一步 / 右栏抽屉）；九宫格、旧左栏、浮标、服务器路径退役；Anthropic 风主题（米色 / 墨线 / 橙点缀）；`verify-ui-shell-v48` 真开浏览器点 32 条 | ×18 + 真点 32 |
| ② F102 | **失效传播**改依赖图（`v2/stage-graph`，homework 改了不再误脏 video；确认即清脏；左栏/环节头显示"需重看"）；**目标直达**：`ipc/_invoke` 进程内调同一批 handler，`autopath.handlers` 只铺上游不生成目标，复核没过不自动确认，产物标 `metadata.autoPath`；报告闸拦未复核 | ×34 + 集成 2 |
| ③ F103 | healthz/顶栏带 git commit；**平台基线**在 AI 客户端唯一咽喉注入（`agent/platform-baseline`，幂等、可关），断言抓到两处绕过客户端的直连；审核跳过 → `reviewGate` acknowledge（确认要知情）；教材检索统一回执 | ×16 |
| ④ F104 | 课件 `.pptx` **导入替代生成**（同一确认入口，标「老师导入」）；`agent/quality-retry.withQualityRetry` 通用重试（讲稿 retry-loop 成为兼容包装，任务语义取消）| ×14 |
| F105–F107 | 真测抓出：课件参考区贴链接从未通过（读错抽取器返回形状）；精修预览被压扁（flex 子项被压缩，第一次修法没生效，靠量具抓到）；`verify-ui-seeded-v48` **带数据页面真点门禁**：不调 AI 种一门课，点进课件精修量宽高比、讲稿、目标计划、失效横幅 | ×4 + 真点 26 |

**拍板与对照**：平台基线默认开；同 commit 基线开/关各跑一轮夜跑，L2 block 0/0、warn 1/2、讲稿审核分 8/8.5，差异在 ±1 内 → 维持默认开。
**顺带发现**：夜跑考卷 C1-c 从 8 月 27 日起连续 10 晚 🔴 全是考卷传参错（confirm 没带页），后两段考题从没跑过；修后全链 5/5。
**挂账**：V2App 5615 行（只抽了外壳）；自动铺路成本只报次数不报钱；报告 Word 无图；安装手册截图仍是三栏归位前的界面。

---

## v4.7.0 增量（2026-08-17 ~ 2026-08-22）

- **本体 v2 知识层**：课程资料阶段「🧭 知识层」：① 标注素材库（段 id / 类型 / 数字锚点 / 权威级）② 术语表确认 ③ 课程级事实（平台 / 考核框架 / 篇章 / 衔接）—— 确认后注入设计/课件/讲稿/测验/作业/微课六条生成链路（只许引用不许自定义）。
- **知识图谱 + 覆盖矩阵**：教学设计阶段「🧩 知识点清单」从已确认设计抽知识点（老师过目）；覆盖矩阵 = 知识点 × 课件/讲稿/测验/作业/微课；缺口以 INV9 提示，课件可「AI 补漏/对齐」（扩写/新增/改写页，落库未确认）。
- **AI 先修老师批**：四阶段批量复核 → 可自动修项一键 AI 修 → 落库未确认 → 老师批；批量生成后默认自动先修一轮（可关）。
- **报告 2.0**：零 AI 课程成果档案（血缘矩阵 / KPI / 示例 / 质检留痕 / 实证附件 / 知识图谱与覆盖热力表）；应用内版式预览就地编辑（改动写回 DB）；HTML / Word / PDF 同源导出、自动落课程库。
- **确定性加固**：INV5 确认即顶旧（DB 层）；导出唯一出口 write-safe（被 Word 占用自动另存）；测验交付物=课堂互动 HTML（空题集拒写）；批量配图限流重试 + 失败汇总 + 进行中拦刷新；章节骨架/基础信息/实施数据输入本地草稿失焦提交。

## v4.6.1 增量（2026-08-05）

- **F6 根因修复（老师三次强调）**：建课弹窗新增**课程素材上传**（课标 / 人培方案 / 专业教学进程表 / 国家专业教学标准），AI 据此提取章节名（篇名），不再靠推测；素材解析上限由 5000/8000 提到 60000 字，schedule 注入上限 40000 字并在截断时告警
- **篇名溯源校验**：AI 产出的每个篇名必须能在老师素材原文中找到，找不到即在界面标黄提示"疑似 AI 自拟，请核对"（确定性校验，非 AI 判官）
- **教学设计三 bug**：导入并结构化不再凭空新建一节、删除节课后课次编号重排、切换节课不再静默丢弃未保存修改（数据丢失级）
- **F1 封面**：书名号不再占字数（《服→服装产品传播）+ 支持自定义封面图/配色
- **F2/F3/F5 文案与交互**：首页与建课弹窗文案按老师原话修正、阶段数改为动态取值（永不再漂）、输入框可纵向拉伸、进阶诊断面板可滚动
- **量纲加固**：进度表输出 maxTokens 按实际次课数动态计算（144 学时 72 行不再截断）

## v4.6.0 增量（2026-08-03 ~ 08-04）

- **PPT 双档化**（P1 实验采纳，五步纪律 6 轮全卷重考）：2 学时新增 10-12 页精讲骨架档（对齐《服装产品传播》MOOC 35 份老师定稿实证），4 学时 16-18 页课堂档不变；plan/outline/page-detail/quality.js/G5 门禁五层口径一次对齐
- **管线去重修正**：知识讲解/课堂练习移出宽松去重，同环节多页不再被误折叠
- **治理层**：CLAUDE/CONTEXT/README 版本口径对齐 + H14 详情补录 + verify-doc-consistency.js 入 gate
- **校准资产**：MOOC 36 份定稿入 fixtures（来源打标防自指）+ rubric-ppt v0.3
- 已知项：总结页作业条偶发不够具体（warn 级，1/3 频率），根因在 design 素材缺具体作业，下一迭代跨阶段修复

## v4.5.1 增量（2026-07-10 ~ 07-14）

### 真机版本测试（代吕老师 · 机器视觉第2章 10 学时 5 节 · 8 阶段全流程 + 录屏汇报）
七缺陷 D1-D7 全清，均带防回归断言：
- **D1(P0) 学时守恒拒存**：老师填的学时冲突时显式报错（含行明细），系统不再静默改数
- D2 编辑模式数字列回显 · D3 编造守卫补学时拆分三字段 · D6 管线限流感知退避（30s/60s/120s）
- D4 新建课程自动切工作区 · D5 空态直接粘贴导入 JSON（不消耗 AI 额度）· D7 markArtifactConfirmed 统一入口

### 启动期硬化（真机故障复盘 → 工程化防御）
- 🛡 **白屏防御**：`app.disableHardwareAcceleration()`——最大化崩渲染进程会写坏着色器缓存导致永久白屏（老旧核显易中招），禁 GPU 合成后无缓存可损坏
- 🔒 **单实例锁**：`requestSingleInstanceLock()`——第二个实例秒退并聚焦已开窗口，根治"多实例并发写 JSON 库把好数据盖掉"
- （历史记录：以上两条随桌面版于 2026-09-30 删除；`verify:boot` 改守 Web 启动硬化，见「验证套件职责」）
- 📊 **首页进度环修复**：X/8 按"已确认主产物的阶段数"计（与详情阶段卡同判据），不再用 currentStage 下标（回看早期阶段会误归零）；「进行到」取最远已确认阶段

### 帮助中心
- ❓ app 内中文帮助面板（快速上手 / 8 阶段流程 / API 配置指南 / 常见问题 / 关于），替代原生英文菜单；保留 F12 / Ctrl+R 快捷键

---

## v4.4.0 ~ v4.5.0 增量（2026-06-20 ~ 07-09）

- 🎨 **运营版 UI**：开场屏（首次完整版 / 日常快版）+ 缰绳环品牌标识 + 课程卡片墙首页
- 🧪 **eval 考卷体系**：10 道考题（常规 C / 边缘 E / 拒答 B 三类）每日轮转，周日全卷收官考
- 🌙 **差距引擎夜跑**：每日定时自测 → 差距台账 → 晨报（stable 缺陷连续复现自动立项）
- 🎯 **提示词优化轮第一枪**：过渡·活动页族空心根治（全卷回归 hollow-retry 9→0）
- 📄 **L3 AI-as-judge**：语义评审员上岗（校准 6/6），拦"格式对但内容空"
- 🎤 **声音复刻**：火山 openspeech 接入，讲稿可用老师真声朗读

---

## v4.3.3 累积里程碑（Round 1-19）

### 新增功能
- 🎬 **微课视频方案 Word 导出**（Round 18）：MicroVideoStage 加"📄 导出 Word"按钮，按真实 schema 渲染 6 大段
- 🖼 **新版 icon**（v4.3.3 新版 · 2026-05-20）：绿底金马·驭字 logo，多尺寸 ICO（16/24/32/48/64/128/256）
- 🔍 **4 个预览页面最大化**：教学设计 / PPT 大纲 / 讲稿 / 实施报告 都支持全屏阅读，Esc 退出
- 📋 **报告 5 段法完整渲染**（Round 19）：含 duration + teacherActions + studentActions

### 关键 Bug 修复
- ✅ web-extractor 非 Electron 环境平静降级（不再 `BrowserWindow is not a constructor`）
- ✅ schedule/report/micro-video 三个 export 入口加 schema 守卫，错字段名立刻报错
- ✅ micro-video Word 导出 5 字段对齐 service 真实输出（targetAudience/rhythm/transitions/subtitles/platforms）
- ✅ report.service.normalizeReport 不再压扁 5 段法到只剩 highlight
- ✅ 课中 5 段法"评价"→"设计意图"前端预览修齐

### 治理层升级
- ⭐ **导出物级质量门禁**（Round 19）：真实生成 .docx → 解包 → 断言关键字段出现在正文
- ⭐ **schema 守卫 + 测试两层防御**：caller 写错字段名立刻 throw，docx 不再静默生成空文档
- ⭐ **mock E2E 8 阶段闭环**：schedule → ... → report 全跑通 + artifact validator 后置 strict

---

## v4.3.3 六月增量（2026-06-01 ~ 06-13）

### 新功能
- 🏭 **广纺织课件标准**：全校统一 navy+cyan 深藏青视觉、全幅图优先、页数收敛；删除色块/配图风格选择，开箱即标准
- 📚 **多节批量·5 阶段**：PPT/讲稿/测验/作业/微课全部支持"先做完所有节再下一步"；真·秒停（当前节也立即停）+ 断点续做 + 单节完成即可预览
- 🔍 **参考借鉴**：上传参考课件/参考图 → AI 视觉解读风格 → 确认后整课配图借鉴（只影响图片层，不破坏统一版式）
- 📥 **导入已有教学设计**：docx 上传/粘贴 → 忠实结构化（不编造，缺字段标注）
- 📖 **按节视图**：PPT 阶段"当前:第N节▼"逐节浏览/编辑，编辑器翻页锁定本节
- 🗂 **教师日志枢纽 P1**：成品文件筛选、⬇下载（自动带全部配图）、按节 PPT 下载、点击跳转到对应阶段+节次
- ⏱ **每学时分钟数老师自选**（40/45/50），全流程按配置换算，删最后一处 `||45` 兜底（H14）
- 📝 **报告红字代填导出**：`_assumedFill`/`〔代填〕`标记 → AI 假设填写内容整段红字

### 吕老师反馈修复（详见 dist/安装指南 0613 增订版 第二节）
- 导出=屏幕所见（微课/教学设计，改了没保存也照导，不再"先确认才对"）
- 配图断链根治（预览/下载/按节编辑统一贴图；批量 fetch 180s 超时不再"跑一会自停"；尺寸下限适配 seedream4.5）
- 讲稿字数按节点名（不再"28学时建议61600-84000字"巨数）
- 多节合并报告崩溃修复（upstream is not defined）
- H14 清残留：3 处"广州纺校"硬编码兜底

### 真机验收
吕老师 2 节教学设计 docx 导入 → 8 阶段全流程真 API 跑通（设计+信息图/每页带图 PPT/讲稿/互动测验 HTML/作业/微课/红字完整版合并报告），桌面交付 20+ 文件。

---

## 9 阶段工作流

```
教师备课空间 → 教学进度表 → 教学设计 → 教学课件 → 课堂讲稿 → 在线测验 → 课后作业 → 微课视频 → 教学实施报告
  material      schedule     design      ppt        lecture     quiz       homework     video        report
    ⓪(可跳过)      ①            ②           ③           ④           ⑤          ⑥           ⑦           ⑧
```

| 阶段 | 关键产物（artifact_type）| AI 输入依据 | 输出格式 |
|---|---|---|---|
| ⓪ 教师备课空间 | `course_context` | 课标 / 人才培养方案 / 教材 / 往期教案（整文件夹拖入）| 课程语境档案（章节骨架 / 专业定位 / 能力目标 / 考核权重），注入后续全部阶段 |
| ① 教学进度表 | `schedule_table` | 老师上传 Word 进度表 + 课程基本信息（或 ⓪ 的骨架）| JSON + Word |
| ② 教学设计 | `design_doc` | 进度表 + 教学要求 | 5 段法 + 信息图嵌入 + 思政 + Word |
| ③ 教学课件 | `ppt_outline` + 配图 | 教学设计 + 老师选目标 | 页级框架 + AI 配图 + .pptx |
| ④ 课堂讲稿 | `lecture_final` | PPT 骨架 + 素材 80% 深度 | 逐页教师口播稿 |
| ⑤ 在线测验 | `quiz_set` | PPT 每页 + 讲稿 | 5 题型（单/多/判/填/简）+ HTML 翻卡 |
| ⑥ 课后作业 | `homework_set` | 讲稿 + PPT | 4-6 道作业 + 评分标准 + Word |
| ⑦ 微课视频 | `video_prompt` | 讲稿 + PPT | 旁白 + 分镜 + 即梦提示词 + Word ⭐NEW |
| ⑧ 实施报告 | `implementation_report` | 上游 7 阶段产物 | AI 汇总 + 老师手填 + Word/MD/HTML/PDF |

---

## 安装与使用

### 给老师（终端用户）· 推荐 Web 版，零安装

1. **浏览器打开** 驭课地址 → 输入**邀请码**登录（无需安装任何软件、无需配置 API）
2. **新建课程** → 到「⓪ 备课空间」把课标 / 教材 / 案例整文件夹拖进来（可跳过）
3. **备课空间确认后弹「这次要做什么」**：全流程逐阶段走；或选「只要课件 / 讲稿 / 测验作业 / 微课」，必需的上游由 AI 自动铺路（标「AI 草稿·未复核」，随时回头看）；手上已有课件可在课件环节「导入替代生成」
4. **走各阶段**：左栏一条轨看进度，中栏四段式（生成 → 复核 → 修改 → 确认），底部常驻「进入下一环节」；上游改过时下游会标「需重看」

试用期自带平台 AI 额度（默认 ¥100，用量实时可见）；额度用尽后在右上角「设置」填自己的火山方舟 Key 即可不限量继续。课程数据存在云端邀请码账号下，换电脑登录同一邀请码即可继续。app 内「❓ 帮助」有完整中文指南。

### 给开发者

```bash
git clone https://github.com/Baggio200cn/course-designer.git
cd course-designer
npm install

# ── Web 版（唯一形态）────────────────────────────────────
# 构建 Web 前端（→ dist/web，base=/yuke/）
npm run build:web

# 起 Web 服务（数据根必须显式指定，否则拒绝启动——防数据写进代码目录）
YUKE_DATA_ROOT=./.yuke-dev-data YUKE_PORT=8300 npm run serve:web
# 浏览器打开 http://127.0.0.1:8300/yuke/

# 上线：服务器上一键部署（备份 → 门禁 → 绿才切换 → 可回滚），见 .claude/release-principles.md
# ssh yuke "bash /opt/yuke/app/scripts/deploy/deploy.sh"

# ── 门禁 ──────────────────────────────────────────────────
npm run verify:gate      # 全套（含 Web 服务 31 + 出图替身 39 断言）
npm run verify:web       # 只跑 Web 服务门禁（真 spawn 服务打 HTTP）
npm run verify:render    # 只跑出图替身门禁（真开 chromium 截图/打印 PDF）
npm run verify:release    # 发版自检（四套核心 verify + Web 前端构建）
npm run verify:ui-shell   # H16 网页真点门禁（空课外壳；先 build:web）
npm run verify:ui-seeded  # H16 网页真点门禁（种子课带数据页面；先 build:web）
```

> Web 门禁与出图门禁都是**真实路径**验证（真起服务、真开浏览器、真截图），不 mock（H9）。

---

## 质量门禁（v4.5.1）

### 验证脚本

7 套自动验证（共 348 条断言）：

```bash
# 快速门禁（开发期、PR、CI 普通分支必跑）—— 跑全部 7 套
npm run verify:gate         # 全绿才允许发版

# 发版门禁（部署前本机跑这个）—— 四套核心 verify + Web 前端构建（vite.config.web.cjs）
npm run verify:release      # 任一失败即 exit 1
```

**职责分工**：
- `verify:gate` = **快速门禁**（7 套验证全过）
- `verify:release` = **发版门禁**（核心 verify + Web 前端构建，部署前跑；服务器上 `deploy.sh` 另跑快速门禁 web / render / db-async / db-parity，绿才切换）
- `verify-delivery-gate` = **交付门禁**（L2 · 导出路径硬拦截空心页/占位话术/页数异常）

拆开跑（CI 单步可见）：

```bash
npm run verify:contracts        # 35/35 · 9 阶段 STAGE_ORDER / REQUIREMENTS / unlock 链合约自检
npm run verify:integration      # 231/231 · 工作流集成 + 治理收口防回归
npm run verify:migrations       # 21/21 · 数据迁移行为验证（runner + 迁移 + D7 confirm 语义）
npm run verify:export-content   # 32/32 · 导出物级正文断言
npm run verify:hours            # 12/12 · 学时守恒（D1 拒存 + D3 拆分派生）⭐ v4.5.1
npm run verify:boot             # 14/14 · Web 启动硬化（数据根 / PG 闸 · 初始化顺序 · 广播窗口 SSE）⭐ 2026-09-30 改写
npm run verify:home-progress    # 11/11 · 首页进度环判据 ⭐ v4.5.1
npm run verify:e2e:mock         # mock 8 阶段闭环 + artifact validator strict 模式
```

### 验证套件职责

| 套件 | 防什么 | 关键文件 |
|---|---|---|
| `verify:contracts` | 9 阶段链不被破坏 | `verify-contracts-v8.js` |
| `verify:integration` | IPC / runtime / V2App / handler 集成不回归 | `verify-workflow-integration-v8.js` |
| `verify:migrations` | 跨版本升级数据不丢 | `verify-migrations-runner-v8.js` |
| `verify:export-content` | docx 正文真实含老师填的字段 | `verify-export-content-v8.js` |
| `verify:hours` ⭐ | 老师填的学时被静默改动 | `verify-schedule-hours-conservation.js` |
| `verify:boot` ⭐ | Web 启动闸被挪位（缺 YUKE_DATA_ROOT / Worker 缺 Postgres 仍启动）、初始化顺序乱、隐藏广播窗口被删致 v2:invalidate 静默消失、桌面启动段回流 | `verify-boot-hardening.js` |
| `verify:home-progress` ⭐ | 首页 X/8 环退回 currentStage 老判据 | `verify-home-progress.js` |
| `verify:e2e:mock` | 8 阶段端到端能跑通 | `scripts/e2e/run-e2e-v8.js` |

---

## 项目结构

```
course-designer/
├── README.md                              ← 你正在读
├── CLAUDE.md                              ← Claude Code 工作约束（H1-H16 硬约束）
├── DECISIONS.md                           ← 拍板结论落盘（铁律 1：结论不重复推导）
├── package.json                           ← verify / build:web / serve:web / worker 脚本
├── vite.config.web.cjs                    ← Web 前端构建配置（base=/yuke/）
├── dist/
│   ├── anzhuang/                          ← Web 版使用手册（随 git 部署）
│   └── web/                               ← Web 版前端产物（npm run build:web）
├── prompts/                               ← AI Prompt 文件（H5 必须在这）
├── scripts/
│   ├── verify-contracts-v8.js
│   ├── verify-workflow-integration-v8.js
│   ├── verify-migrations-runner-v8.js
│   ├── verify-export-content-v8.js        ← 导出物级正文断言
│   ├── verify-schedule-hours-conservation.js ← 学时守恒（D1/D3）⭐ v4.5.1
│   ├── verify-boot-hardening.js           ← Web 启动硬化（数据根 / PG 闸 + 初始化顺序 + 广播窗口）
│   ├── verify-home-progress.js            ← 首页进度环判据 ⭐ v4.5.1
│   ├── verify-delivery-gate.js            ← L2 交付门禁（拦空心页/占位话术）
│   ├── verify-web-server.js               ← Web 服务门禁 31 断言（真 spawn 服务打 HTTP）⭐ Web
│   ├── verify-render-shim.js              ← 出图替身门禁 39 断言（真开 chromium）⭐ Web
│   ├── deploy/                            ← 服务器部署资产 ⭐ Web
│   │   ├── install-server.sh              ← 装机：chromium + 中文字体 + fontconfig 别名
│   │   ├── setup-web-service.sh           ← 收官：数据目录/邀请码/systemd/Caddy/夜跑定时器
│   │   ├── deploy.sh                      ← 一键部署（备份→门禁→绿才切换→可回滚）
│   │   ├── nightly-report.js              ← 夜跑合成考生 + 晨报生成
│   │   └── 99-yuke-cjk.conf               ← 字体别名（雅黑→思源黑体 等）
│   ├── e2e/
│   │   └── run-e2e-v8.js                  ← mock 8 阶段闭环
│   └── legacy/                            ← v4.1.x / v4.2.x 老脚本（H4 不可删）
└── src/
    ├── server/                            ← ⭐ Web 版（业务代码零改动，只换"插座"）
    │   ├── server.js                      ← 零依赖 http：登录/IPC 转发/SSE/上传/管理面
    │   ├── electron-shim.js               ← 劫持 require('electron') 与 db-simple（多租户）
    │   ├── browser-shim.js                ← playwright 顶替离屏窗口（出图/PDF，带并发闸）
    │   └── context.js                     ← 用户上下文/邀请码/配额/用量归因记账
    ├── main/                              ← 业务代码（原 Electron 主进程，经 electron-shim 由 Web 服务原样复用）
    │   ├── index.js
    │   ├── migrations/                    ← 跨版本数据迁移
    │   │   ├── runner.js                  ← Round 10 抽离的扫描+执行器
    │   │   ├── 001-recover-orphan-artifacts.js
    │   │   ├── 002-add-schemaversion-dirty.js
    │   │   ├── 003-rename-artifact-types.js
    │   │   └── 004-notebooks-currentstage.js
    │   ├── v2/
    │   │   └── contracts.js               ← STAGE_ORDER 9 阶段 + REQUIREMENTS（拓扑排序解锁；H1 例外）
    │   ├── ipc/v2/                        ← 各 stage 的 handlers（含 material 备课空间 / knowledge 知识图谱）
    │   │   ├── schedule.handlers.js
    │   │   ├── design.handlers.js
    │   │   ├── ppt.handlers.js
    │   │   ├── lesson.handlers.js
    │   │   ├── quiz.handlers.js
    │   │   ├── homework.handlers.js
    │   │   ├── micro-video.handlers.js    ← + v2:exportMicroVideoWord ⭐
    │   │   ├── report.handlers.js
    │   │   └── report-upstream.helper.js  ← Round 17 抽离的纯模块（含 12 条单测）
    │   ├── services/
    │   │   ├── schedule.service.js
    │   │   ├── design.service.js
    │   │   ├── lecture-importer.service.js
    │   │   ├── quiz.service.js
    │   │   ├── homework.service.js
    │   │   ├── micro-video.service.js
    │   │   ├── report.service.js
    │   │   ├── web-extractor.service.js   ← Round 18 加 BrowserWindow 环境守卫
    │   │   ├── artifact-validator.service.js  ← 5 种 artifact 类型 validator
    │   │   ├── ppt-images-pipeline.service.js ← Round 18 consistencyEnabled 可观测
    │   │   └── ...
    │   └── export/
    │       ├── schedule-word.js           ← Round 18 加 assertScheduleSchema
    │       ├── report-export.js           ← Round 18 加 assertReportSchema + Round 19 渲染 5 段法
    │       ├── micro-video-word.js        ← Round 18 新建 + Round 19 字段对齐 ⭐
    │       ├── design-word.js
    │       ├── ppt.js
    │       ├── quiz.js
    │       └── word.js                    ← lecture 用通用 docx
    ├── preload/index.js                   ← IPC API 暴露（含 exportMicroVideoWordV2）
    └── renderer/src/
        ├── assets/
        │   ├── logo.png                   ← 256×256 启动屏/标题栏
        │   └── favicon.ico
        └── v2/
            ├── V2App.jsx                  ← 主路由 + 全局 state
            ├── PreviewFullscreen.jsx      ← 通用最大化预览组件 ⭐
            ├── ScheduleStage.jsx
            ├── DesignStage.jsx            ← 含最大化预览
            ├── PptStage.jsx               ← 含最大化预览
            ├── LectureStage.jsx           ← 含最大化阅读模式
            ├── QuizStage.jsx
            ├── HomeworkStage.jsx
            ├── MicroVideoStage.jsx        ← + 📄 导出 Word 按钮 ⭐
            ├── ReportStage.jsx            ← 含最大化预览
            └── MyWorkbench.jsx            ← 教师日志（前称"我的工作台"）
```

---

## 关键约束（CLAUDE.md H1-H16）

- **H1**：`contracts.js` 是核心契约，改它需要明确批准（v4.3.3 已批 1 次：6→8 阶段）
- **H2**：禁止在 `index.js` 加 IPC handler，必须写到 `ipc/v2/*.handlers.js`
- **H4**：`scripts/legacy/` 老脚本不可删，可作历史参考
- **H5**：AI Prompt 必须放 `prompts/*.md`，不可硬编码
- **H6**：单任务限 1-2 个文件改动（除非用户明确批准大重构）
- **H8**：加新 npm 依赖需要明确批准（v4.3.3 已批 pdf-parse）
- **H9**：selfCheck mock 通过 ≠ 功能就绪，必须真实路径覆盖
- **H14**（v4.3.0 新增）：禁止任何教学参数（学时 / 周次 / 学校 / 教师 / 课程名）硬编码 default

完整说明 → [`.claude/hard-constraints.md`](.claude/hard-constraints.md)

---

## 数据存储位置

### Web 版（生产）

| 内容 | 位置 |
|---|---|
| 每用户课程库 / 产物 / 下载 | 服务器 `$YUKE_DATA_ROOT/users/<邀请码>/`（默认 `/opt/yuke/data`）|
| 邀请码与配额 | `$YUKE_DATA_ROOT/invites.json` |
| 用量台账（含环节归因）| `users/<邀请码>/usage.jsonl`（不落明文 key，只记末 4 位）|
| 夜跑晨报 | `$YUKE_DATA_ROOT/reports/morning-YYYY-MM-DD.{md,html}` → `/yuke/morning` |
| 部署备份 | `/opt/yuke/backups/data-*.tgz`（每次部署前自动打包，留最近 3 份）|

> `YUKE_DATA_ROOT` **必须显式指定**，否则服务拒绝启动 —— 防止老师数据写进代码目录被 `git pull` 冲掉。

> 桌面版已于 2026-09-29 删除，不再有本机数据目录。开发机上旧的 `%APPDATA%\驭课 Agent\course-designer-data.json` 仍被夜跑 gap-engine 当作 PROD_DB 读取，**不要删**（JSON 账本另行立项处理）。

---

## 版本历史

| 版本 | 日期 | 关键改动 |
|---|---|---|
| **v4.5.2** | 2026-07-14 | 老师首用四缺陷收口：D8 首页启动竞态重试 + D8b 单课隔离/wx 建库/诊断日志 + D9 报告编辑打字修复（全阶段编辑器真机探针 8/8）|
| v4.5.1 | 2026-07-14 | **真机版本测试 D1-D7 七缺陷全清**（学时守恒拒存 / 限流退避 / 空态导入等）+ 启动硬化（白屏防御 + 单实例锁）+ 首页进度环修复 + app 内帮助中心 |
| v4.5.0 | 2026-07-09 | 提示词优化轮第一枪（空心页 9→0）+ 测试第一轮四判据收官 + 声音复刻 |
| v4.4.0 | 2026-07-04 | 运营版 UI 一期（开场屏 + 缰绳环标识 + 卡片墙）+ 差距引擎夜跑 + eval 考卷 10/10 + L3 AI-as-judge |
| v4.3.3 Codex审计R1 | 2026-05-30 | **Bug1 真根因** createArtifact 存 metadata + 统一多来源节次解析（quiz/homework/report 防串课）+ migration 005 回填 + 进度表输入边界 + 讲稿分段朗读 |
| v4.3.3 老师反馈 | 2026-05-29 | Bug1 测验找 PPT 回退 + Bug2 报告解锁提示 + 功能3 进度表可编辑 + 功能4 卡通老师助手 + 功能5 讲稿朗读 |
| v4.3.3 dcecca8 | 2026-05-20 | **Round 19 收口** · 导出物级语义验证 + report 5 段法字段保留 + micro-video 5 字段对齐 |
| v4.3.3 f61216b | 2026-05-20 | **Round 18 · 端到端测试报告 4 项修复** · A web-extractor / B 微课 Word 导出 / C 三入口 schema 守卫 / D Vision 可观测 |
| v4.3.3 238d8a6 | 2026-05-20 | **新 icon（绿底金马·驭字）** + 4 个预览页面最大化 + 排版升级 |
| v4.3.3 304ca17 | 2026-05-19 | Round 17 · report-upstream.helper 抽独立模块 + 10 条真行为单测 |
| v4.3.3 dc5ec0f | 2026-05-19 | Round 16 · saveReport 新建分支补血缘 + 抽 helper |
| v4.3.3 1b95456 | 2026-05-19 | Round 15 · 真实报告血缘 + mock 报告吃 8 阶段 + 全工程老注释扫描 |
| v4.3.3 b0b005c | 2026-05-19 | Round 14 · report 真正吃 8 阶段（quiz/homework 读取）+ schedule validator + 5 项修复 |
| v4.3.3 b57607d | 2026-05-19 | Round 13 · mock E2E 升级 8 阶段闭环 + validator strict + video_prompt validator |
| v4.3.3 43dc4c5 | 2026-05-19 | Round 11 · verify:e2e:mock 7 阶段闭环 + H14 反兜底 + runner failed 计入 |
| v4.3.3 8a0bc9a | 2026-05-19 | Round 10 · migration runner 抽离 + artifact validator + 真实使用路径工程化 |
| v4.3.0 | 2026-05-18 | D6-D9 · 讲稿一步出稿 + 右侧 AI 对话 + PPT 骨架自动预填 + 三路径自动保存 |
| v4.2.0 | 2026-05-17 | 6 阶段架构升级（PPT 在 lecture 前）+ 会话上下文 |
| v4.1.4 | 2026-05-16 | 多节课模式 + 9 维度质量审核 |
| v4.0.0 | 2026-05-10 | 6 阶段工作流首版（Phase-9 完成）|

---

## 致谢

- **设计 / 老师反馈**：Baggio（项目方）+ 试用老师群
- **技术实现**：Claude Code（Anthropic Claude Opus 4.7 / Sonnet 4.5）
- **AI 模型**：火山引擎（豆包）系列 endpoint
- **结构性诊断 + 19 轮代码审计**：Codex AI 代理

---

> 📚 治理结构：[`CLAUDE.md`](CLAUDE.md) + [`.claude/README.md`](.claude/README.md) + [发版原则](.claude/release-principles.md)
> 🌐 产品形态：**Web 版**（邀请码登录，零安装）· 桌面版已于 2026-09-29 删除
