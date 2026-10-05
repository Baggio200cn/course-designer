# 第1课 我们如何用 Claude Code：从访谈到可验证交付（原 workshop：How We Claude Code）

> **授课对象**：中国移动人工智能研究室 业务类 FDE（前置部署工程师）｜**学时**：2 学时（每学时 60 分钟，共 120 分钟）｜**先修要求**：会用命令行；能读懂基础 Python/TypeScript；知道什么是网页、浏览器开发者工具（F12 控制台）；无需前端开发经验｜**源码位置**：cwc workshops/how-we-claude-code/（下设 `phase-1-exploration/`、`phase-2-planning/`、`phase-3-verify/`）｜**代码基线**：anthropics/cwc-workshops main@068b84b（2026-08-20），本目录内容自 7304cf0（2026-05-06）起未再变动，详见 6.0 节

---

## 一、课程概述

这个 workshop 用一条完整链路演示"AI 辅助的产品开发工作流"：

- **阶段 1**：只给一句提示词——"我想做一个分账（bill-splitting）应用，先和我一起头脑风暴受众是谁，再用 `AskUserQuestion` 工具深度访谈我，重点挖出模糊点，形成 spec"。注意：提示词本身**只说了"分账应用"**；仓库根目录 `README.md` 描述的"免注册、靠链接分享的分账应用（no-account, link-based）"是原作者按这句提示词跑出来的访谈结果，学员自己跑时结论可能不同。
- **阶段 2**：让 Claude 读取这份 spec，探索 4 套不同的整体设计，每套都产出"关键页面"的 HTML 文件，便于并排比较。
- **阶段 3**：一个另起炉灶、已完整实现的 Vite + React 待办（todo）应用，演示"可验证组件架构"：每个组件都在页面 DOM 上输出机器可读的 `data-verify-*` 契约，并声明 fixtures（固定场景）与 invariants（不变量），让 AI agent、人和 CI 在运行时验收。

阶段 1、2 在仓库里**只有提示词**（各 4 行的 PROMPT.MD，正文各 1 句），需要学员自己跑；阶段 3 是完整成品（`phase-3-verify/` 下 43 个文件，不含锁文件）。

对 FDE 来说，这节课的价值是一套可复用的方法：**先访谈出规格 → 再发散出方案 → 最后交付一个"能自证正确"的系统**。

**学完能做什么**

- [ ] 用一句话提示词驱动 Claude Code 对客户需求做结构化访谈，产出可评审的 spec 初稿。
- [ ] 让 Claude 基于 spec 一次生成多套对比方案（HTML 原型），用于售前 POC 选型会。
- [ ] 在本地启动 `phase-3-verify`，打开 `/verify` 仪表盘、在浏览器控制台调用 `window.__verify`，读懂 PASS/FAIL/BLOCKED/SKIP 与 ok/fail/warn/probe。
- [ ] 故意"弄坏"一个组件，看验证系统如何精确报错；并能新增一个 probe（对抗性）场景，看测试数从 27 变为 28。
- [ ] 向客户解释"为什么这个交付物可以被机器验收"，也能说清它**验不到什么**；识别海外服务、数据出境、脱敏、依赖安全等交付风险。

---

## 二、学情分析

| 维度 | 业务类 FDE 的典型情况 | 教学对策 |
|---|---|---|
| 起点 | 熟悉客户业务与需求沟通，写过需求文档/方案书；会跑脚本，但对 React、Vite、TypeScript 类型系统不熟 | 阶段 1、2 从"需求访谈、方案比选"切入，这是他们的主场；阶段 3 只要求"会看、会跑、会改一行" |
| 难点 | ①"验证（verification）"和"测试（testing）"的区别；② DOM、props、fixture、invariant 等前端概念；③ 为什么 BLOCKED 和 FAIL 要分开；④ "PASS 里也可能带 warn" | 每个概念配白话解释 + 业务类比（验收单、巡检表、工单状态）；用"故意弄坏"实验让抽象变具体 |
| 兴趣点 | 怎么更快写出客户认可的需求；怎么在 POC 现场演示"AI 做出来的东西靠得住"；怎么降低交付返工 | 第 2 学时全程动手，并做业务场景迁移讨论 |
| 风险点 | 课堂网络可能无法直连海外服务与 npm 源；部分学员电脑未装 bun；公司代理环境下依赖下载可能中断 | 第九节提供离线替代方案（教师机预装依赖、`phase-3-verify/docs/verification.html` 纯静态导览、预录屏） |

---

## 三、教学目标

**知识目标**

1. 说出三个阶段各自的输入、输出与所用提示词（`phase-1-exploration/PROMPT.MD`、`phase-2-planning/PROMPT.MD`）。
2. 解释 `data-verify-*` DOM 契约、VerifiableUnit、Fixture、Invariant、Verifier 五个概念及其关系。
3. 区分四种判定 `PASS | FAIL | BLOCKED | SKIP` 和四种检查状态 `ok | fail | warn | probe`，并知道只有 `fail` 会把判定拉成 FAIL。

**能力目标**

1. 能在本地运行 `bun run dev` 与 `bun run verify`，并解读仪表盘与命令行输出。
2. 能通过 `window.__verify.manifest()` / `current()` / `runAll()` 获取结构化验证结果，并知道 `manifest()` 里的 `route` 是函数、序列化成 JSON 时会丢失。
3. 能修改一个组件制造缺陷，定位是哪个 verifier、哪条 invariant 报错；能新增一个 `probe: true` 的 fixture。
4. 能把"访谈→方案→可验证交付"映射到一个中国移动政企场景，写出一页 POC 方案要点。

**素养目标**

1. 建立"交付物要能自证"的工程意识：宁可误报 FAIL，不要虚假 PASS；同时清楚"没有 schema / 没有不变量"在本框架里只记 warn，不会自动 FAIL。
2. 建立数据合规意识：演示数据用合成数据，不把客户真实数据放进 fixtures 或提示词。
3. 建立依赖与供应链意识：示例仓库声明"不维护、不接受贡献"，拿到客户项目里用前要自己做依赖审计。

---

## 四、教学重点与难点

**重点**

1. 三阶段工作流的"产物链"：一句提示词 → spec → 4 套 HTML 设计 → 可验证应用。
2. "DOM 就是机器可读的表面"：组件把自身状态写到 `data-verify-*` 属性上，验证者只读这层契约，不碰内部实现。
3. 同一个判定函数 `runFixture()` 服务多类消费者：仪表盘 Run all（人）、`window.__verify.runAll()`（agent）、`bun run verify`（CI）完整走同一路径；隔离页与回放页则自己负责挂载和驱动，只复用"读契约→跑验证器→出判定"后半段（6.4 节详解）。

**难点**

1. **验证 ≠ 测试**：源码原话是 verification 是"在表面上的运行时观察"，测试和类型检查是 CI 的事。学员容易把二者混为一谈。
2. **故意失败的 probe**：`TodoStats::inconsistent-counts` 被设计成必须 FAIL，而且 `phase-3-verify/src/verify/matrix.test.ts` 断言它 FAIL，否则 CI 反而挂——这是"反直觉"的设计。
3. **BLOCKED 与 FAIL 的区别**：前者是"没法观察"（挂载或驱动动作抛错、没有可用验证器），后者是"观察到了且不对"。

---

## 五、核心概念速览

| 概念 | 白话解释 | 在本项目中的位置（文件） |
|---|---|---|
| `AskUserQuestion` 访谈 | 白话：让 AI 当"需求分析师"，在终端里一轮轮向你出选择题，把含糊处问清楚 | `phase-1-exploration/PROMPT.MD` |
| spec（产品规格） | 白话：需求说明书——给谁用、做什么、不做什么 | 阶段 1 的产出（仓库未附，需自己跑） |
| 发散设计探索 | 白话：同一份需求，让 AI 出 4 套风格迥异的方案并排比较 | `phase-2-planning/PROMPT.MD` |
| DOM | 白话：浏览器里网页的"结构树"，页面上每个按钮、文字都是树上的节点 | `phase-3-verify/src/features/todos/` 下各组件渲染的结果 |
| DOM 契约 `data-verify-*` | 白话：组件在自己身上贴的"铭牌"，写明当前状态（总数、完成数等），机器一读就懂 | `phase-3-verify/src/verify/core/contract.ts`（`verifyAttrs()`、`readContract()`、`readAllContracts()`） |
| VerifiableUnit（可验证单元） | 白话：一个"待验收件"，可以是单个组件（`kind: "component"`），也可以是整个功能切片（`kind: "feature"`） | 类型定义在 `phase-3-verify/src/verify/core/types.ts`；注册于 `phase-3-verify/src/verify/specs/` 下 5 个 spec 文件 |
| props / Zod schema | 白话：props 是组件的"输入参数"；Zod schema 是参数的"格式校验规则" | 各 spec 的 `propsSchema`；`phase-3-verify/src/verify/verifiers/schema.ts` |
| Fixture（固定场景） | 白话：可复现的"测试工况"：给定输入，必要时再执行点击/输入动作 | 各 spec 的 `fixtures`，可带 `act()`；全仓共 21 个 |
| probe（探针场景） | 白话：专门找茬的边界工况，如空文本、500 字长文本、只输空格 | `probe: true` 标记，全仓共 7 个；`phase-3-verify/src/verify/matrix.test.ts` 强制每个单元至少一个 |
| Invariant（不变量） | 白话："无论何时都必须成立"的规则，如"总数 = 已完成 + 未完成" | 各 spec 的 `invariants`，全仓共 24 条；`phase-3-verify/src/verify/verifiers/invariants.ts` |
| Verifier（验证器） | 白话：可插拔的"质检员"，每种负责一类检查 | `phase-3-verify/src/verify/verifiers/` 下 `schema`、`invariants`、`dom-contract`、`a11y` 四个 |
| Check（检查项） | 白话：质检员写下的一条记录，状态为 ok / fail / warn / probe | `phase-3-verify/src/verify/core/types.ts` 第 36–48 行 |
| Verdict（判定） | 白话：最终结论——PASS 通过 / FAIL 不通过 / BLOCKED 无法观察 / SKIP 无可观察 | `phase-3-verify/src/verify/core/types.ts` 第 27 行；`phase-3-verify/src/verify/core/runner.ts` |
| Runner（执行器） | 白话：统一流程——挂载 → 执行动作 → 读契约 → 跑验证器 → 出判定 | `phase-3-verify/src/verify/core/runner.ts`（`runFixture()`、`runUnit()`、`verdictOf()`） |
| Registry（注册表） | 白话：所有单元和验证器的"花名册"，靠显式 import 登记，不自动扫描 | `phase-3-verify/src/verify/core/registry.ts` |
| `window.__verify` | 白话：挂在浏览器全局的"agent 接口"，AI 或脚本直接调用拿 JSON | `phase-3-verify/src/verify/harness/handle.ts` |
| 隔离渲染路由 | 白话：每个单元×场景都有独立网址，只渲染这一个组件 | `/verify/:unitId/:fixtureId`，`phase-3-verify/src/verify/harness/UnitPage.tsx` |
| 仪表盘 / 回放 | 白话：给人看的界面——一键全跑、逐个回放并可录屏 | `phase-3-verify/src/verify/harness/Dashboard.tsx`、`phase-3-verify/src/verify/harness/ReplayPage.tsx`、`phase-3-verify/src/verify/harness/recorder.ts`、`phase-3-verify/scripts/record.ts` |
| a11y（无障碍） | 白话：让读屏软件等辅助工具也能用——按钮要有名字、输入框要有标签 | `phase-3-verify/src/verify/verifiers/a11y.ts` |
| vitest + jsdom | 白话：在命令行里"模拟一个浏览器"跑检查的工具，CI 用 | `phase-3-verify/vitest.config.ts`、`phase-3-verify/src/verify/matrix.test.ts` |

---

## 六、项目架构与代码精读

### 6.0 代码基线与版本说明

**（1）提交与改动历史**

| 项目 | 内容（均为命令实测） |
|---|---|
| 仓库 | anthropics/cwc-workshops，远程 main 最新提交 068b84b（2026-08-20，"ship-your-first: teach Skills alongside the four core resources (#23)"） |
| 本 workshop 目录的提交 | `git log --all -- how-we-claude-code` 仅有 1 条：7304cf0（2026-05-06，"Add Code with Claude 2026 workshop materials"，一次性新增 47 个文件） |
| 本目录最后修改日期 | 2026-05-06。此后 main 上的提交（059482d 新增 Research Desk、970b040 删除 morning.md、068b84b 改 ship-your-first 等）**都不涉及本目录** |
| 本地源码与 main 是否一致 | `diff -r` 逐文件比对完全一致 |
| 未合并分支 | 2026-08-27 的 jasonnoll/r1d-sec-{agent-battle-bot, agent-battle-event, research-desk} 三个安全刷新分支只改各自工作坊的 package-lock.json；`git diff --stat main...分支 -- how-we-claude-code` 输出为空，**本 workshop 没有任何锁文件安全刷新**。其余分支（add-production-ready-agent、fix-flattened-paths、ship-your-first-skills、felixfbecker-patch-1）同样不涉及本目录 |
| 维护状态 | 根目录与本目录 `README.md` 均声明"Not maintained and not accepting contributions" |

**对教学的影响**：本课所讲内容与 2026-05 的 Code with Claude 现场版本一致，四个月内上游没有修过 bug，也不会再修。因此本课件中实测发现的几处"README 说法与代码不符"（见 6.4 与第十三节）需要讲师自己口头纠正；学员若要把这套框架带进客户项目，依赖升级与安全审计要自己负责。

**（2）依赖基线**（本 workshop 只有 `phase-3-verify/package.json` 与 `phase-3-verify/bun.lock`，没有 pyproject.toml / requirements.txt，也没有任何 Anthropic SDK 依赖）

| 包 | package.json 声明 | bun.lock 实际锁定 | 用途 |
|---|---|---|---|
| react / react-dom | ^18.3.1 | 18.3.1 | UI 框架（React 18，`createRoot` + `flushSync`） |
| react-router-dom | ^6.26.0 | 6.30.3 | 路由：`/`、`/verify`、`/verify/replay`、`/verify/:unitId/:fixtureId` |
| zod | ^3.23.8 | 3.25.76 | props 运行时校验（`z.function()`、`.refine()`） |
| typescript | ^5.5.3 | 5.9.3 | `bun run typecheck` |
| vite | ^5.4.1 | 5.4.21 | 开发服务器与构建 |
| vitest | ^4.1.5 | 4.1.5（其自带的嵌套 vite 为 8.0.10） | CI 矩阵测试 |
| jsdom | ^29.1.1 | 29.1.1 | 命令行里的模拟 DOM |
| @vitejs/plugin-react | ^4.3.1 | 4.7.0 | JSX 转换 |
| playwright | ^1.59.1 | 1.59.1 | `bun run record` 自动录屏 |
| @types/node / @types/react / @types/react-dom | ^25.6.0 / ^18.3.3 / ^18.3.0 | 25.6.0 / 18.3.28 / 18.3.7 | 类型声明 |

白话："声明版本"是允许的范围，"锁定版本"是实际装上的那一个；FDE 做安全审计要看后者。一个值得注意的细节：开发用的是 vite 5.4.21，而 vitest 4.1.5 要求 vite ≥6，所以锁文件里另装了一份 vite 8.0.10 专供测试使用——两套构建工具并存，`bun run verify` 时会打印几行 "esbuild option … is deprecated, please use oxc" 的黄色警告，属正常现象（实测不影响 27 条通过）。

**（3）模型 ID、beta 头与预览特性**

- 源码中**没有任何模型 ID、API Key、`anthropic-beta` 请求头或 Anthropic SDK 调用**（`grep -rniE 'claude-|beta|sonnet|opus|haiku|api_key'` 无命中）。Claude 只出现在阶段 1、2 的"在 Claude Code 里输入提示词"这一步，用什么模型由讲师本机的 Claude Code 决定，源码未体现。
- 代码里用到的"预览/前瞻"开关都是前端生态的：React Router 的 future flags `v7_relativeSplatPath`、`v7_startTransition`（`phase-3-verify/src/main.tsx` 第 28、33 行，白话：提前按下一大版本的行为运行，消除升级警告）；Chrome 专有的 Region Capture 接口 `CropTarget` + `track.cropTo`，以及 `getDisplayMedia` 的非标准提示参数 `preferCurrentTab`、`selfBrowserSurface`（`phase-3-verify/src/verify/harness/recorder.ts` 第 60–68、77–94 行）。

**（4）本课件实测环境**：Windows 11、bun 1.3.12、Node 24.19.0（2026-09-28）。在副本目录中实测：`bun install --frozen-lockfile` 成功；`bun run verify` 27/27 通过；`bun run typecheck` 退出码 0；`bun run build` 成功（72 个模块，JS 约 308 KB）；`npm run verify` 同样 27/27 通过；`bun run lint` 失败（找不到 eslint）；同时启动两个 dev 服务，第二个报 "Port 5199 is already in use"。`bun run record` 未实测（需下载 Chromium）。

### 6.1 目录结构

```
how-we-claude-code/
├─ README.md                        三阶段总览与 phase-3 启动命令
├─ phase-1-exploration/PROMPT.MD    阶段1：头脑风暴+AskUserQuestion 访谈 → spec
├─ phase-2-planning/PROMPT.MD       阶段2：读 spec，探索 4 种设计，各出 HTML 页面
└─ phase-3-verify/                  阶段3：可验证的 React 待办应用（完整成品）
   ├─ README.md                     "六大思想"设计说明
   ├─ docs/verification.html        验证系统深度导览（纯静态，可离线打开）
   ├─ package.json / bun.lock       脚本：dev / build / lint / preview / typecheck / verify / verify:watch / record
   ├─ vite.config.ts                开发端口 5199，strictPort
   ├─ vitest.config.ts              environment: "jsdom"，globals: true
   ├─ tsconfig.json                 strict；include 仅 ["src"]
   ├─ scripts/record.ts             Playwright 自动录制整段回放视频
   └─ src/
      ├─ main.tsx                   注册 verifiers/specs、安装 __verify、配置 4 条路由
      ├─ App.tsx                    应用首页（2 条种子待办）
      ├─ features/todos/            业务组件：TodoApp/Input/List/Item/Stats + useTodos + types
      └─ verify/
         ├─ core/                   types · contract · registry · runner
         ├─ verifiers/              schema · invariants · dom-contract · a11y（+ index 汇总 import）
         ├─ specs/                  每个单元一个 *.verify.ts（共 5 个单元）+ index
         ├─ harness/                handle · Dashboard · UnitPage · ReplayPage
         │                          · Report · Badge · visibleAct · recorder
         └─ matrix.test.ts          CI 路径：全矩阵跑一遍并断言判定
```

5 个可验证单元的规模（据 specs 源码统计并经 vitest 实测）：

| 单元 id | kind | fixture 数 | 其中 probe | invariant 数 | 每个场景产生的检查项数 |
|---|---|---|---|---|---|
| `TodoItem` | component | 4 | 2 | 4 | 9 |
| `TodoInput` | component | 3 | 1 | 2 | 7 |
| `TodoList` | component | 4 | 1 | 4（其中 1 条只作用于 empty） | 8 / 9 |
| `TodoStats` | component | 4 | 1 | 4 | 8 |
| `todos.feature` | feature | 6 | 2 | 10（其中 5 条用 `onlyFixtures` 限定场景） | 10 / 11 |
| 合计 | — | 21 | 7 | 24 | 全矩阵共 189 条检查 |

`bun run verify` 的 27 条测试 = 1 条"已注册单元"检查 + 5 条"每单元至少一个 probe"检查 + 21 个场景，与 `phase-3-verify/docs/verification.html` 末尾"27/27 passing"一致（实测）。

### 6.2 三阶段产物链与运行时调用流程

```mermaid
flowchart LR
  P1["阶段1 PROMPT<br/>头脑风暴+AskUserQuestion访谈"] --> S["spec<br/>(原作者跑出：免注册链接式分账App)"]
  S --> P2["阶段2 PROMPT<br/>4种设计方向"] --> H["4套静态HTML页面<br/>并排比较"]
  H -. 方法论延续 .-> P3["阶段3 可验证React应用<br/>(另一个todo示例)"]
```

```mermaid
flowchart TD
  C["features/todos 组件<br/>输出 data-verify-*"] --> SP["specs/*.verify.ts<br/>registerUnit：schema+fixtures+invariants"]
  V["verifiers/*<br/>registerVerifier"] --> R["registry.ts"]
  SP --> R
  R --> RUN["runner.ts runFixture()<br/>挂载→act→readContract→跑验证器→verdictOf"]
  RUN --> D["/verify 仪表盘 Run all（完整路径）"]
  RUN --> W["window.__verify.runAll()（完整路径）"]
  RUN --> CI["bun run verify<br/>matrix.test.ts (vitest+jsdom)（完整路径）"]
  RUN -. alreadyMounted .-> U["/verify/:unit/:fixture 隔离页<br/>自己挂载+act，再调 runFixture"]
  RUN -. alreadyMounted .-> RP["/verify/replay 回放+录屏<br/>可视驱动 act，再调 runFixture"]
```

注意：阶段 3 的 todo 应用与阶段 1、2 的分账应用**不是同一个产品**（根目录 `README.md` 原文称其为 "A separate Vite + React todo app"），它演示的是"最后一公里怎么交付得可验证"。

### 6.3 逐文件职责总表

行数用 `wc -l` 实测；"学员改动"指本课实操是否需要动它。共 46 个文件（另有 `phase-3-verify/bun.lock` 487 行，锁文件不列入），合计 5263 行。

| 文件（相对 workshop 根目录） | 行数 | 职责一句话 | 学员改动 |
|---|---|---|---|
| `README.md` | 36 | 三阶段总览表与 phase-3 启动命令 | 否 |
| `phase-1-exploration/PROMPT.MD` | 4 | 阶段 1 提示词：头脑风暴受众 + `AskUserQuestion` 访谈 → spec | 选做时照抄使用 |
| `phase-2-planning/PROMPT.MD` | 4 | 阶段 2 提示词：读 spec，探索 4 种设计并出 HTML；路径写错为 `../phase-1-planning` | 选做时需改路径 |
| `phase-3-verify/.gitignore` | 5 | 忽略 node_modules、dist、.tmp 等；未忽略录屏输出目录 recordings | 否 |
| `phase-3-verify/README.md` | 137 | "六大思想"设计说明与 agent 体验三步 | 否 |
| `phase-3-verify/docs/verification.html` | 764 | 12 节深度导览（纯静态，离线可开） | 否 |
| `phase-3-verify/index.html` | 14 | Vite 入口 HTML，挂载 `#root` | 否 |
| `phase-3-verify/package.json` | 34 | 8 个脚本与依赖声明 | 否 |
| `phase-3-verify/tsconfig.json` | 22 | 严格模式；只检查 `src`，不含 scripts 与配置文件 | 否 |
| `phase-3-verify/vite.config.ts` | 10 | 端口 5199、`strictPort: true` | 端口冲突时可改 |
| `phase-3-verify/vitest.config.ts` | 13 | jsdom 环境、全局 API | 否 |
| `phase-3-verify/scripts/record.ts` | 135 | Playwright 有头浏览器录整段回放为 webm | 否 |
| `phase-3-verify/src/main.tsx` | 35 | 副作用 import 注册、安装 `__verify`、定义 4 条路由 | 否 |
| `phase-3-verify/src/App.tsx` | 29 | 首页外壳与 2 条种子待办 | 否 |
| `phase-3-verify/src/styles.css` | 587 | 全部样式（应用、仪表盘、回放舞台） | 否 |
| `phase-3-verify/src/features/todos/types.ts` | 11 | `Todo`、`Filter` 类型 | 否 |
| `phase-3-verify/src/features/todos/useTodos.ts` | 53 | 状态钩子：增删改、筛选、统计；`add()` 先 trim 再拒空 | 否 |
| `phase-3-verify/src/features/todos/TodoApp.tsx` | 43 | 功能切片根组件，输出 TodoApp 契约（6 个字段） | **是**（弄坏实验） |
| `phase-3-verify/src/features/todos/TodoInput.tsx` | 47 | 输入表单，契约含 value、can-submit | 否 |
| `phase-3-verify/src/features/todos/TodoItem.tsx` | 43 | 单行待办，契约含 id、done、empty、len | 否 |
| `phase-3-verify/src/features/todos/TodoList.tsx` | 34 | 列表或空态，契约含 count、done-count、empty | 否 |
| `phase-3-verify/src/features/todos/TodoStats.tsx` | 63 | 统计栏与筛选按钮，契约含自报的 consistent | 否 |
| `phase-3-verify/src/verify/core/types.ts` | 220 | 全部核心类型与 `window.__verify` 声明 | 否 |
| `phase-3-verify/src/verify/core/contract.ts` | 62 | 契约写（`verifyAttrs`）与读（`readContract`/`readAllContracts`） | 否 |
| `phase-3-verify/src/verify/core/registry.ts` | 76 | 单元/验证器注册表、`verifiersFor`、`buildManifest` | 否 |
| `phase-3-verify/src/verify/core/runner.ts` | 208 | 唯一判定路径：`runFixture`/`runUnit`/`verdictOf`/`makeActContext` | 否 |
| `phase-3-verify/src/verify/verifiers/index.ts` | 11 | 以副作用 import 汇总 4 个验证器 | 新增验证器时加一行 |
| `phase-3-verify/src/verify/verifiers/schema.ts` | 50 | 用 Zod 校验 fixture props | 否 |
| `phase-3-verify/src/verify/verifiers/invariants.ts` | 63 | 逐条执行单元声明的不变量 | 否 |
| `phase-3-verify/src/verify/verifiers/dom-contract.ts` | 72 | 检查契约存在、自报 unit、component 单元是否多节点 | 否 |
| `phase-3-verify/src/verify/verifiers/a11y.ts` | 107 | 简易无障碍检查：按钮名、输入标签、图片 alt | 否 |
| `phase-3-verify/src/verify/specs/index.ts` | 12 | 以副作用 import 汇总 5 个 spec | 新增单元时加一行 |
| `phase-3-verify/src/verify/specs/TodoItem.verify.ts` | 113 | TodoItem 单元：4 场景 4 不变量 | 可选 |
| `phase-3-verify/src/verify/specs/TodoInput.verify.ts` | 73 | TodoInput 单元：3 场景 2 不变量 | **是**（新增 probe，可选其一） |
| `phase-3-verify/src/verify/specs/TodoList.verify.ts` | 117 | TodoList 单元：4 场景 4 不变量 | **是**（新增 probe 示范） |
| `phase-3-verify/src/verify/specs/TodoStats.verify.ts` | 135 | TodoStats 单元，含必败探针 inconsistent-counts | 否（只读） |
| `phase-3-verify/src/verify/specs/todos.feature.verify.ts` | 214 | 功能切片单元：6 场景 10 不变量，用 `act()` 驱动 | 否（只读） |
| `phase-3-verify/src/verify/matrix.test.ts` | 69 | CI 矩阵：断言 probe 存在与每个场景的判定 | 否 |
| `phase-3-verify/src/verify/harness/handle.ts` | 41 | 安装 `window.__verify`，维护 current 结果与 JSON 落点 | 否 |
| `phase-3-verify/src/verify/harness/Dashboard.tsx` | 171 | `/verify` 仪表盘：Run all、汇总、原始 manifest | 否 |
| `phase-3-verify/src/verify/harness/UnitPage.tsx` | 180 | 隔离页：可见挂载、支持 `?chrome=0`、`?slow=1` | 否 |
| `phase-3-verify/src/verify/harness/ReplayPage.tsx` | 738 | 回放页：逐场景可视驱动、键盘控制、按场景录屏 | 否 |
| `phase-3-verify/src/verify/harness/visibleAct.ts` | 122 | "可视版"动作驱动：逐字输入、点击前高亮 | 否 |
| `phase-3-verify/src/verify/harness/recorder.ts` | 219 | 浏览器内录屏：一次授权、按场景切 webm 片段 | 否 |
| `phase-3-verify/src/verify/harness/Report.tsx` | 41 | 单个结果的报告卡渲染 | 否 |
| `phase-3-verify/src/verify/harness/Badge.tsx` | 26 | 判定徽章与检查图标 | 否 |

### 6.4 核心模块深度解析

下面挑 8 个最关键的模块。每段摘录的行号均与当前文件逐行核对过。

#### 模块 1：DOM 契约的写与读（`phase-3-verify/src/verify/core/contract.ts`）

摘录（`phase-3-verify/src/verify/core/contract.ts:20-29`）：

```ts
export function verifyAttrs(
  attrs: Record<string, string | number | boolean | null | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue;
    out[`${VERIFY_PREFIX}${key}`] = String(value);
  }
  return out;
}
```

- **签名与输入输出**：输入普通对象，输出 `{"data-verify-xxx": 字符串}`，由组件用 `{...verifyAttrs({...})}` 展开到根元素上。读方向有两个：`readContract(root)`（第 33–43 行）只读"第一个"带 `data-verify-unit` 的元素；`readAllContracts(root)`（第 46–57 行）读所有带契约的后代。
- **控制流要点**：`findContractRoot`（第 59–62 行）先看容器自己，再用 `querySelector` 取文档顺序第一个——也就是最外层的那个组件。所以功能单元读到的是 `TodoApp` 的契约，而不是里面子组件的。
- **为什么这样设计**：验证者只读"铭牌"，不读 React 内部状态，组件内部怎么重构都不影响验收（README："keeps the surface stable across refactors"）。白话：像设备铭牌，换了内部零件，铭牌格式不变，巡检员照样读。
- **边界与失败模式**：① 值一律变成字符串，`null/undefined` 直接不输出——所以"删掉一个字段"在读取端表现为 `undefined`，`Number(undefined)` 得 `NaN`，这正是弄坏实验里 `total=NaN` 的来源；② 布尔值变成 `"true"/"false"`，比较时要写 `=== "true"`；③ 字段名不做校验，拼错了也不会报错。
- **FDE 现场要点**：和客户谈验收时，把"页面必须暴露哪些状态字段、字段名、取值格式"写进验收标准；契约里只放业务状态，**不要放手机号、工单原文等敏感信息**——它们会明文出现在页面 DOM 和录屏里。

业务组件如何贴铭牌（`phase-3-verify/src/features/todos/TodoStats.tsx:27-37`）：

```tsx
    <footer
      className="todo-stats"
      {...verifyAttrs({
        unit: "TodoStats",
        total,
        done,
        active,
        filter,
        consistent: total === done + active,
      })}
    >
```

`consistent` 是组件"自报"的健康标志，spec 里的不变量 `contract-consistency-flag` 再去核对这个自报是否属实。可类比告警看板上"告警总数 = 已处理 + 未处理"的守恒字段。

#### 模块 2：执行器 `runFixture()`（`phase-3-verify/src/verify/core/runner.ts`）

- **签名**：`runFixture<P>(unit: VerifiableUnit<P>, fixture: Fixture<P>, opts: RunOptions = {}): Promise<VerifyResult>`（第 39–43 行）。`RunOptions` 有两个开关：`container`（用给定元素挂载）与 `alreadyMounted`（已挂好，只读和验）。
- **输出**：`VerifyResult`，字段为 `unitId、fixtureId、verdict、checks、domSnapshot、durationMs、blockedReason?、timestamp`（`phase-3-verify/src/verify/core/types.ts:51-63`），全部可 JSON 序列化。

```mermaid
sequenceDiagram
  participant C as 调用方(仪表盘/runAll/CI)
  participant R as runFixture
  participant Reg as registry.verifiersFor
  participant DOM as 屏幕外容器
  participant V as 各验证器
  C->>R: runFixture(unit, fixture)
  R->>Reg: 取适用验证器
  alt 0 个验证器
    R-->>C: BLOCKED（No verifiers registered）
  end
  R->>DOM: 创建 left:-10000px 容器，createRoot + flushSync(render)
  R->>R: tick()（setTimeout 0，让副作用跑完）
  opt fixture.act 存在
    R->>DOM: act(makeActContext) 后再 tick()
  end
  Note over R,DOM: 挂载或 act 抛错 → catch → BLOCKED（Mount failed: …）
  R->>DOM: readContract(container)
  loop 每个验证器
    R->>V: v.run({unit, fixture, root, contract})
    V-->>R: Check[]（验证器自身抛错 → 记一条 fail）
  end
  R-->>C: verdictOf(checks)：有 fail 即 FAIL，否则 PASS
  R->>DOM: finally：unmount 并移除容器
```

挂载与驱动段（`phase-3-verify/src/verify/core/runner.ts:67-90`）：

```ts
  try {
    if (!opts.alreadyMounted) {
      if (!container) {
        ownContainer = document.createElement("div");
        ownContainer.setAttribute("data-verify-sandbox", "true");
        // Off-screen but in the DOM so layout/a11y queries work.
        ownContainer.style.position = "fixed";
        ownContainer.style.left = "-10000px";
        ownContainer.style.top = "0";
        ownContainer.style.width = "800px";
        document.body.appendChild(ownContainer);
        container = ownContainer;
      }
      ownRoot = createRoot(container);
      flushSync(() => {
        ownRoot!.render(unit.render(fixture.props));
      });
      // Let effects run.
      await tick();
      if (fixture.act) {
        await fixture.act(makeActContext(container));
        await tick();
      }
    }
```

验证器循环与"异常不吞"（`phase-3-verify/src/verify/core/runner.ts:106-124`）：

```ts
    for (const v of applicable) {
      try {
        const produced = await v.run({
          unit: unit as VerifiableUnit<unknown>,
          fixture: fixture as Fixture<unknown>,
          root: container,
          contract,
        });
        checks.push(...produced);
      } catch (err) {
        checks.push({
          verifier: v.id,
          status: "fail",
          label: `Verifier "${v.id}" threw`,
          detail: String(err),
          evidence: err instanceof Error ? err.stack : err,
        });
      }
    }
```

判定规则只有 4 行（`phase-3-verify/src/verify/core/runner.ts:172-175`）：

```ts
export function verdictOf(checks: Check[]): Verdict {
  if (checks.some((c) => c.status === "fail")) return "FAIL";
  return "PASS";
}
```

- **四种判定各从哪来**：BLOCKED 有三处——无适用验证器（第 51–61 行）、`alreadyMounted` 却没给容器（第 92–101 行）、挂载或 act 抛错（第 133–141 行）；SKIP 只在 `runUnit()` 发现单元没有任何 fixture 时返回（第 151–164 行）；FAIL/PASS 由 `verdictOf` 决定。
- **为什么这样设计**：源码注释 "When in doubt, FAIL"——虚假 PASS 会把缺陷送上线，虚假 FAIL 只是多看一眼。白话：宁可让质检员多喊一次"停"，也不能漏放一件次品。
- **边界与失败模式**：① `warn` 永远不会让判定变 FAIL；② act 里选择器写错时，报错文字是 "Mount failed: Error: act.click: no element matching …"——虽然写的是 Mount，实际是驱动失败；③ `tick()` 只等一个宏任务，如果组件有真实网络请求或长动画，需要在 act 里显式 `ctx.wait()`，否则读到的是中间状态；④ `makeActContext` 的 `type()`（第 195–203 行）用原生 value setter 赋值再派发 `input` 事件，这是 React 18 受控输入能感知变化的必要写法，自己直接改 `el.value` 不会触发 `onChange`。
- **FDE 现场要点**：客户验收报告里要区分"测了不过"（FAIL）和"没测成"（BLOCKED，如环境不通），后者既不能算失败，更不能算通过，必须附 `blockedReason`。

#### 模块 3：注册表与清单（`phase-3-verify/src/verify/core/registry.ts`）

摘录（`phase-3-verify/src/verify/core/registry.ts:51-56`）：

```ts
export function verifiersFor(unit: VerifiableUnit<any>): Verifier[] {
  if (!unit.verifiers) return allVerifiers();
  return unit.verifiers
    .map((id) => verifiers.get(id))
    .filter((v): v is Verifier => Boolean(v));
}
```

- **机制**：`registerUnit`/`registerVerifier`（第 17–30 行）把对象放进两个 `Map`，同 id 重复注册则替换（为热更新友好）。谁被注册，完全取决于 `phase-3-verify/src/verify/specs/index.ts` 与 `phase-3-verify/src/verify/verifiers/index.ts` 里的 import 行——注释原话 "no magic globs, no build-time codegen"。
- **边界**：单元声明 `verifiers: [...]` 时，写错的 id 会被**静默丢弃**；若全写错导致 0 个验证器，runner 返回 BLOCKED。当前 5 个 spec 都没有声明该字段，因此全部跑 4 个验证器（实测 manifest 中每个单元的 `verifiers` 均为 `schema, invariants, dom-contract, a11y`）。
- **`buildManifest()` 的隐患**（第 58–76 行）：清单里的 `route` 是一个**函数** `(fixtureId) => string`。实测把 `manifest()` 结果做 `JSON.stringify` 后 `route` 字段消失。白话：通过浏览器远程调试协议（CDP）或 Playwright `evaluate` 把清单取回脚本端时，拿到的是 JSON，路由函数就丢了。agent 需自己拼 `/verify/{unitId}/{fixtureId}`；仪表盘的"Raw manifest"区块也是把 `route` 替换成字符串模板后才显示的（`phase-3-verify/src/verify/harness/Dashboard.tsx:159-165`）。
- **FDE 现场要点**：给客户设计"自检接口"时，对外返回的结构只放可序列化的数据，不放函数。

#### 模块 4：四个验证器（`phase-3-verify/src/verify/verifiers/`）

schema 验证器核心（`phase-3-verify/src/verify/verifiers/schema.ts:29-48`）：

```ts
    const result = unit.propsSchema.safeParse(fixture.props);
    if (result.success) {
      const check: Check = {
        verifier: "schema",
        status: fixture.probe ? "probe" : "ok",
        label: "Props match schema",
      };
      return [check];
    }
    return [
      {
        verifier: "schema",
        status: "fail",
        label: "Props violate schema",
        detail: result.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
        evidence: result.error.issues,
      },
    ];
```

| 验证器 | 每场景产出 | 何时 fail | 何时仅 warn |
|---|---|---|---|
| `schema` | 1 条 | props 不符合 Zod 规则（含 `.refine()`） | 单元没声明 `propsSchema` |
| `invariants` | 每条适用不变量 1 条 | 谓词返回 `false`、字符串或抛错 | 该场景一条不变量都没有 |
| `dom-contract` | 2–3 条 | 容器里完全找不到契约 | 缺 `data-verify-unit`；component 单元出现多个契约节点 |
| `a11y` | 1–3 条 | 按钮无名称、输入框无标签、图片无 alt | 从不 warn |

- **实测发现 1：基线里本来就有 3 条 warn**。`TodoList` 的 populated、all-done、long-text 三个场景各有一条 "[dom-contract] warn Multiple contract nodes found (4/3/3)"——因为列表里的每个 `TodoItem` 也带着自己的契约。判定仍是 PASS。讲课时要提前说明，避免学员以为"出问题了"。
- **实测发现 2：README 的弄坏说法不准确**。`phase-3-verify/README.md` 第 125–128 行说删掉 `data-verify-total` 后 "`dom-contract` and `counts-add-up` checks fail"。看 `phase-3-verify/src/verify/verifiers/dom-contract.ts:23-55`：它只检查"有没有契约""有没有 unit 字段"，并不检查具体字段，所以删掉 total 后 dom-contract 仍是通过；真正报错的是不变量（见第八节第 3 环节的实测结果）。
- **设计缺口（讲给 FDE 听）**：① `dom-contract` 只看 `contract.unit` 是否存在，**不核对它等于单元 id**（功能单元 id 是 `todos.feature`，契约里写的是 `TodoApp`），这个核对是 spec 里的 `app-has-contract` 不变量补上的；② `a11y` 的 `accessibleName` 把 `aria-labelledby` 的属性值直接当名字，不去解析引用的元素，源码也自称 "Not a replacement for axe-core"；③ "没有 schema / 没有不变量"只记 warn——与"When in doubt, FAIL"的口号并不完全一致，客户项目若要更严，可把这两处改成 fail。
- **Zod 版本提示**：`propsSchema` 大量使用 `z.function()`。锁定版本 zod 3.25.76 下正常；若客户项目用 Zod 4，`z.function()` 的语义已变化（不再是普通 schema），直接照抄可能出错，需讲师/学员实测后再迁移。

#### 模块 5：必败探针与 CI 矩阵（`phase-3-verify/src/verify/specs/TodoStats.verify.ts` 与 `phase-3-verify/src/verify/matrix.test.ts`）

探针的规则与数据（`phase-3-verify/src/verify/specs/TodoStats.verify.ts:18-29` 与 `:67-75`）：

```ts
  propsSchema: z
    .object({
      total: z.number().int().nonnegative(),
      done: z.number().int().nonnegative(),
      active: z.number().int().nonnegative(),
      filter: z.enum(["all", "active", "done"]),
      onFilter: z.function(),
      onClearDone: z.function(),
    })
    .refine((d) => d.total === d.done + d.active, {
      message: "total must equal done + active",
    }),
  // ……（第 30–66 行为三个正常场景）
    {
      id: "inconsistent-counts",
      probe: true,
      description:
        "Probe: total !== done + active. The schema refine should FAIL this — demonstrates the framework catching a lie.",
      props: {
        total: 10,
        done: 3,
        active: 4, // 3 + 4 = 7, not 10 — intentional violation
```

CI 断言（`phase-3-verify/src/verify/matrix.test.ts:43-65`）：

```ts
      for (const fixture of unit.fixtures) {
        const key = `${unit.id}::${fixture.id}`;
        const shouldFail = EXPECTED_FAIL.has(key);
        it(`${fixture.probe ? "🔍 " : ""}${fixture.id} → ${shouldFail ? "FAIL (by design)" : "PASS"}`, async () => {
          const results = await runUnit(unit);
          const r = results.find((x) => x.fixtureId === fixture.id);
          expect(r, `no result for ${key}`).toBeDefined();
          if (shouldFail) {
            expect(
              r!.verdict,
              `Expected FAIL but got ${r!.verdict}:\n${JSON.stringify(r!.checks, null, 2)}`
            ).toBe("FAIL");
          } else {
            expect(
              r!.verdict,
              `Expected PASS but got ${r!.verdict}:\n${JSON.stringify(
                r!.checks.filter((c) => c.status === "fail"),
                null,
                2
              )}\nblocked: ${r!.blockedReason ?? "—"}`
            ).toBe("PASS");
          }
        });
```

- **实测结果**：该场景 8 条检查中只有 1 条 fail，文字为 "[schema] Props violate schema — : total must equal done + active"（`.refine()` 作用于整个对象，路径为空，所以冒号前是空的）；不变量 `contract-consistency-flag` 反而是通过（组件诚实报告了 `consistent="false"`）；`active-count-rendered` 也通过（页面确实显示 4）。
- **必败名单**：`EXPECTED_FAIL` 只有 `TodoStats::inconsistent-counts` 一项（第 24 行）。若有人把 `.refine()` 删掉"修好"它，这条测试会因"期望 FAIL 却得到 PASS"而挂掉——这就是"验证系统自己也被验证"。
- **每单元至少一个 probe**：第 35–41 行对每个单元断言 `fixtures.some(f => f.probe)`，注释引用了 Claude Code 内部的一条规则："a Steps list that's all ✅ and no 🔍 is a happy-path replay"。
- **性能边界**：每条场景测试都调用一次 `runUnit(unit)`（第 47 行），即把整个单元的全部场景重跑一遍再挑出自己那条。21 个场景实际触发 4²+3²+4²+4²+6²=93 次 `runFixture`。实测 `todos.feature` 每条约 300 ms，单元的场景数一多，CI 时长按平方增长。客户项目扩大规模前应改成"每个单元只跑一次、结果缓存复用"。
- **FDE 现场要点**：向客户演示 AI 交付物时，**主动演示一个"应该失败且确实失败"的用例**，比展示 100 个绿灯更有说服力；验收用例清单里应强制包含异常工况（空输入、超长输入、重复提交）。

#### 模块 6：功能切片单元与行为探针（`phase-3-verify/src/verify/specs/todos.feature.verify.ts`）

摘录（`phase-3-verify/src/verify/specs/todos.feature.verify.ts:88-101`）：

```ts
    {
      id: "whitespace-submit",
      probe: true,
      description:
        "Probe: type whitespace, submit. Count must NOT change — form must block it.",
      props: {},
      act: async (ctx) => {
        await ctx.type("input[type=text]", "   ");
        // Try to submit anyway.
        const form = ctx.root.querySelector("form");
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await ctx.wait(16);
      },
    },
```

- **它测的是什么**：提交按钮在只输空格时是禁用的，这个探针**绕过按钮直接派发 submit 事件**，检验的是"第二道防线"——`phase-3-verify/src/features/todos/TodoInput.tsx` 的 `canSubmit` 判断与 `phase-3-verify/src/features/todos/useTodos.ts` 第 15–16 行的 `trim()` 拒空。白话：不只看门锁了没有，还要试试翻窗能不能进。
- **跨组件不变量**：`counts-add-up`（第 112–123 行）检查 TodoApp 契约"总数 = 已完成 + 未完成"；`child-stats-consistent-with-app`（第 151–164 行）检查子组件 TodoStats 的 total 与父组件一致——这是组件级 spec 验不到的"协同"问题。
- **实测结果**：该场景 11 条检查（schema 1 + dom-contract 2 + a11y 2 + 不变量 6）全部为 probe/ok，判定 PASS，契约快照为 `{unit:"TodoApp", total:"0", done:"0", active:"0", filter:"all", visible:"0"}`，与 `phase-3-verify/docs/verification.html` 第 10 节的走查一致。
- **边界**：`filter-active` 场景的 act 里用 `?.click()` 找按钮，找不到时**不抛错**，而是靠不变量 `active-filter-hides-done` 检查 `filter` 是否真的变成 active 来兜底——写 act 时"找不到就静默"很危险，必须有对应不变量。

#### 模块 7：agent 接口与隔离页（`phase-3-verify/src/verify/harness/handle.ts`、`phase-3-verify/src/verify/harness/UnitPage.tsx`）

摘录（`phase-3-verify/src/verify/harness/handle.ts:17-41`）：

```ts
let currentResult: VerifyResult | null = null;

export function setCurrentResult(r: VerifyResult | null) {
  currentResult = r;
  // Also stash in a discoverable spot for agents that can only read DOM.
  const host = document.getElementById("verify-result-json");
  if (host) host.textContent = r ? JSON.stringify(r, null, 2) : "";
}

export function installVerifyHandle() {
  const handle: VerifyHandle = {
    version: "1.0",
    manifest: () => buildManifest(),
    current: () => currentResult,
    runAll: async () => {
      const out: VerifyResult[] = [];
      for (const unit of allUnits()) {
        out.push(...(await runUnit(unit)));
      }
      return out;
    },
  };
  window.__verify = handle;
  return handle;
}
```

隔离页如何驱动（`phase-3-verify/src/verify/harness/UnitPage.tsx:64-83`）：

```tsx
      if (fixture.act) {
        try {
          const ctx: ActContext = slow
            ? makeVisibleActContext(container, { isCancelled: () => cancelled })
            : makeActContext(container);
          await fixture.act(ctx);
        } catch {
          /* verifiers will report whatever state we're in */
        }
        await raf();
        if (cancelled) return disposeInner(inner);
      }

      const res = await runFixture(unit, fixture, {
        container,
        alreadyMounted: true,
      });
      if (cancelled) return disposeInner(inner);
      setResult(res);
      setCurrentResult(res);
```

- **接口清单**：`version` 为 `"1.0"`；`manifest()` 返回 5 个单元的清单；`current()` 仅在隔离页运行完成后有值；`runAll()` 在屏幕外跑全矩阵，实测返回 21 条。另有两个"非正式"全局变量：仪表盘点 Run all 后写入 `window.__verify_lastRun`（`phase-3-verify/src/verify/harness/Dashboard.tsx:37-39`），回放页维护 `window.__verify_replay`（供录屏脚本轮询）。
- **不能执行 JS 的 agent 怎么办**：隔离页底部有 `<script id="verify-result-json" type="application/json">`（`phase-3-verify/src/verify/harness/UnitPage.tsx:158`），`setCurrentResult()` 会把结果 JSON 写进去，只会读 DOM 的工具也能拿到。
- **"同一真相"的精确边界（重要）**：隔离页自己挂载、自己跑 act，再以 `alreadyMounted: true` 调 `runFixture()`。因此：① act 抛错时，Run all / runAll / CI 判为 BLOCKED，而隔离页会**吞掉异常**继续验证，可能显示 FAIL 甚至 PASS；② 隔离页等待用两帧 `requestAnimationFrame`，runner 用 `setTimeout(0)`，时序不同；③ 加 `?slow=1` 时隔离页改用可视驱动（逐字 60 ms、点击前高亮 220 ms）。README 说的"Agent and human see the same truth"在当前 21 个场景下成立（act 均不抛错），但写 act 出错时两边可能不一致。
- **FDE 现场要点**：给客户的自检接口要带 `version`；向客户承诺"结论一致"时，要说明一致的前提是"动作脚本本身不出错"，而动作脚本出错在 CI 里会以 BLOCKED 明示。

#### 模块 8：回放与录屏（`phase-3-verify/src/verify/harness/ReplayPage.tsx`、`phase-3-verify/src/verify/harness/recorder.ts`、`phase-3-verify/scripts/record.ts`）

URL 参数解析（`phase-3-verify/src/verify/harness/ReplayPage.tsx:62-66`）：

```tsx
  const dwell = clampInt(params.get("dwell"), 1500, 200, 30_000);
  const preActMs = clampInt(params.get("pre"), 350, 0, 5_000);
  const keystrokeMs = clampInt(params.get("key"), 60, 0, 500);
  const chromeless = params.get("chrome") === "0";
  const autoStart = params.get("auto") !== "0";
```

Region Capture 裁剪（`phase-3-verify/src/verify/harness/recorder.ts:77-94`）：

```ts
    try {
      const CropTarget = (globalThis as { CropTarget?: CropTargetCtor })
        .CropTarget;
      if (CropTarget && track?.cropTo) {
        const ct = await CropTarget.fromElement(target);
        await track.cropTo(ct);
        cropped = true;
      } else {
        console.warn(
          "[recorder] Region Capture not available — recording full tab."
        );
      }
    } catch (e) {
      console.warn(
        "[recorder] cropTo failed (did you pick a window/screen instead of this tab?) — recording full tab.",
        e
      );
    }
```

- **回放页**：逐个挂载 21 个场景，act 前先停 `pre` 毫秒（默认 350，范围 0–5000），用可视驱动逐字输入（`key` 默认 60 ms/字，范围 0–500），出结果后停 `dwell` 毫秒（默认 1500，范围 200–30000）；`chrome=0` 隐藏控件，`auto=0` 进入时暂停。超出范围的值被截断，非数字则用默认值。键盘：空格暂停/继续、→ 跳过、Esc 结束并汇总。文件头注释只列了 dwell/chrome/auto，`pre`/`key` 只能从代码里看到。
- **浏览器内录屏**：点"⏺ Record clips"只弹一次屏幕共享授权，之后每个场景一个 MediaRecorder 片段，命名为"单元__场景"，汇总页可逐个或一次性下载 .webm。编码按 vp9 → vp8 → webm → mp4 顺序择优。选"此标签页"时才能裁剪到舞台区域，否则界面显示 "full-tab (crop unsupported)" 并整页录制。
- **命令行录屏**：`bun run record` 以有头模式（`headless: false`）启动 Chromium，打开 `/verify/replay?dwell=…&key=…&auto=1`，轮询 `window.__verify_replay.done`（最长 10 分钟），视频保存为 phase-3-verify/recordings/replay-时间戳.webm，最后打印"通过/失败/受阻/总数"。支持 `--dwell`、`--key`、`--base`、`--url` 参数。
- **边界与失败模式**：Region Capture 是 Chrome 专有能力；`phase-3-verify/.gitignore` 没有忽略录屏输出目录，录完容易被误提交进仓库；`phase-3-verify/tsconfig.json` 只检查 `src`，所以 `bun run typecheck` 不会检查 `phase-3-verify/scripts/record.ts`。
- **FDE 现场要点**：录屏里会出现页面上的一切内容，给客户的验收录屏只能用合成数据；在客户终端上共享屏幕须按客户的安全规定事先报备。

---

## 七、第1学时教学设计（理念与工作流，讲授+演示为主）

| 环节 | 时长(分钟) | 教学活动 | 学员活动 | 产出 |
|---|---|---|---|---|
| 1. 情境导入 | 5 | 抛问题："客户说'AI 做的系统我不放心'，你怎么回应？" | 自由发言 | 痛点清单 |
| 2. 三阶段工作流总览 | 10 | 讲解根目录 `README.md` 的三阶段表格与产物链；说明代码基线（6.0 节） | 画出"提示词→spec→设计→可验证应用"链条 | 产物链草图 |
| 3. 阶段1：访谈出规格 | 12 | 精读 `phase-1-exploration/PROMPT.MD`；教师演示或播放 Claude 用 `AskUserQuestion` 提问的过程 | 记录 AI 提了哪几类问题 | 访谈问题分类表 |
| 4. 阶段2：四套设计发散 | 10 | 精读 `phase-2-planning/PROMPT.MD`；讲"为什么要 4 套而不是 1 套"，指出路径笔误 | 讨论在售前选型会上怎么用多方案 | 方案比选要点 |
| 5. 阶段3：六大思想 | 15 | 按 `phase-3-verify/README.md` 讲 DOM 契约、单元/fixture/invariant、隔离路由、可插拔验证器、`window.__verify`、统一判定 | 对照第五节概念表做笔记 | 概念关系图 |
| 6. 小结与预告 | 8 | 用 6.4 节模块 2、5 讲"故意失败"和"BLOCKED≠FAIL"；布置第 2 学时环境检查 | 完成 2 道即时小问 | 疑问清单 |

合计：60 分钟

**各环节讲授要点 / 话术提示**

1. **情境导入（5′）**：话术——"今天不教大家写前端，而是教一套让客户'敢签字'的交付方法。先回忆一次 POC 被客户质疑的经历。"引出三个关键词：需求说不清、方案拍脑袋、交付无法自证。
2. **总览（10′）**：强调阶段 1、2 仓库里只有提示词，"成品需要你自己跑出来"；阶段 3 是另一个 todo 示例，别和分账应用混为一谈。说明本目录自 2026-05-06 后上游未再改动、官方不再维护——"我们今天讲的就是它的最终版，发现的问题要靠自己绕开"。
3. **阶段 1（12′）**：逐句拆解提示词的三个动作：①先和我一起头脑风暴"受众是谁"；②再用 `AskUserQuestion` 工具**深度访谈**我；③重点**挖出模糊点**，最后写 spec。白话：`AskUserQuestion` 就是 Claude Code 在终端里弹出选择题问你。强调：提示词只写了"分账应用"，"免注册、链接分享"是原作者访谈出来的结论——同一句提示词、不同的回答者，会得到不同的 spec，这正说明访谈的价值。业务映射：政企客户需求调研会前，可以先让 AI 扮演"刁钻的需求分析师"问自己一遍，提前发现漏项。提醒：访谈内容若涉及客户真实信息，先脱敏再输入。
4. **阶段 2（10′）**：提示词要求"读 spec → 探索 4 种不同设计 → 每种做关键页面的 HTML"。讲解要点：发散是为了**让客户做选择题而不是填空题**；静态 HTML 零依赖，双击就能在客户电脑上打开，适合现场演示。顺带指出一个真实的坑：提示词里写的是 `../phase-1-planning`，而实际目录名是 `phase-1-exploration`，照抄会读不到 spec（见第十三节）。
5. **阶段 3（15′）**：先讲一句核心理念——"验证是在表面上的运行时观察：把东西跑起来、操作它、读它真正显示了什么"。白话：测试像"在车间里检查零件"，验证像"把车开上路看仪表盘"。再按六大思想逐条讲，每条配一个业务类比：DOM 契约≈设备铭牌；fixture≈标准工况；probe≈极端工况；verifier≈不同工种的质检员；`window.__verify`≈给机器人巡检员的接口；统一判定≈统一的验收结论格式。补一句"准确说法"：仪表盘 Run all、agent 的 `runAll()`、CI 三者完全走同一路径；隔离页和回放页只复用后半段。
6. **小结（8′）**：即时小问——①"BLOCKED 是不是失败？"②"为什么要有一个必须失败的用例？"预告下节动手：请学员课间确认已安装 bun、能打开终端；无法联网的学员向教师领取预装好依赖的目录。

---

## 八、第2学时教学设计（动手实操为主）

| 环节 | 时长(分钟) | 教学活动 | 学员活动 | 产出 |
|---|---|---|---|---|
| 1. 环境启动 | 8 | 教师带做 `bun install`、`bun run dev` | 启动应用，打开 `http://localhost:5199` 和 `/verify` | 能访问的仪表盘 |
| 2. 仪表盘与 agent 接口 | 10 | 演示 Run all、隔离页、`?chrome=0`、`?slow=1`、控制台调用 `__verify` | 在控制台执行 `manifest()`、`runAll()`、`current()` | 结果截图 |
| 3. 故意弄坏一个组件 | 12 | 按 README 指引删除 `phase-3-verify/src/features/todos/TodoApp.tsx` 中的 `total` 契约字段 | 观察仪表盘、`bun run verify`、`__verify` 三处同时报错 | 报错定位记录 |
| 4. 新增一个 probe 场景 | 12 | 讲解 spec 结构，示范新增 fixture | 给 `TodoInput` 或 `TodoList` 加一个 `probe: true` 场景并跑通 | 新 fixture 通过 |
| 5. 回放与录屏演示 | 8 | 演示 `/verify/replay` 的 `dwell`/`key`/`chrome` 参数、录制按钮与 `bun run record` | 观看/试用回放，思考如何用于客户汇报 | 演示素材思路 |
| 6. 业务迁移小组讨论 | 7 | 布置场景卡（第十节） | 3–4 人一组，写一页 POC 要点 | POC 要点卡 |
| 7. 课堂测验与总结 | 3 | 公布测验、布置作业 | 领取测验 | 测验卷 |

合计：60 分钟

**各环节讲授要点 / 话术提示**

1. **环境启动（8′）**：在 `phase-3-verify` 目录执行 `bun install`、`bun run dev`。终端出现 "VITE v5.4.21 ready" 与 `http://localhost:5199/`。强调端口固定为 5199 且 `strictPort: true`，被占用时直接报 "Port 5199 is already in use"，不会换端口。首页有两条种子待办（"Read the /verify dashboard""Open the console: window.__verify"），页脚写着"每个组件都输出 `data-verify-*` 契约"。
2. **仪表盘与接口（10′）**：仪表盘顶部显示"5 unit(s) · 4 verifier(s) · 21 fixture(s)"。点 **Run all**，汇总栏显示"✅ 20 ❌ 1 ⛔ 0 / 21"，那个 FAIL 就是 `TodoStats::inconsistent-counts`。注意汇总栏不统计 SKIP（当前也没有 SKIP）。点任一行的 `open →` 进入隔离页，URL 形如 `/verify/todos.feature/add-then-toggle`；加 `?chrome=0` 可得到干净截图，加 `?slow=1` 能看到逐字输入和点击高亮。再打开 `/verify/TodoList/populated`，让学员找到那条 ⚠️ "Multiple contract nodes found (4)"——"PASS 里也可以有 warn"。按 F12 打开控制台演示：
   ```js
   __verify.version            // "1.0"
   __verify.manifest().length  // 5
   (await __verify.runAll()).length  // 21
   __verify.current()          // 在隔离页运行完成后才有值，其他页面为 null
   JSON.stringify(__verify.manifest()[0]).includes("route")  // false：route 是函数，序列化会丢
   ```
   话术："AI agent 就是这样验收的——不猜选择器、不爬页面，直接拿 JSON。"
3. **故意弄坏（12′）**：打开 `phase-3-verify/src/features/todos/TodoApp.tsx`，删掉第 23 行 `total: t.stats.total,` 并保存。三处现象（均已实测）：
   - 仪表盘 Run all：`todos.feature` 的 **6 个场景全部变 FAIL**，汇总变为"✅ 14 ❌ 7 ⛔ 0 / 21"；
   - 终端 `bun run verify`：6 条失败、21 条通过，失败信息为 "Expected PASS but got FAIL"；
   - 控制台 `runAll()`：`counts-add-up` 的 `detail` 为 `total=NaN !== done=0 + active=0`（数字随场景变化），同时 `child-stats-consistent-with-app` 报 `TodoStats total=0 disagrees with TodoApp total=undefined`，5 个场景还会报 `visible-matches-filter`；`add-then-verify` 与 `whitespace-submit` 各多一条场景专属不变量失败。
   纠正 README：`dom-contract` 并**不会**报错，因为它只检查契约存在与否（见 6.4 模块 4）。话术："同一个 `runFixture()` 被三方调用，所以不会出现'CI 过了但 agent 说不过'。"做完**务必恢复**这一行，重跑确认回到 27 条通过。
4. **新增 probe（12′）**：以 `phase-3-verify/src/verify/specs/TodoList.verify.ts` 为例，在 `fixtures` 数组末尾（第 71 行 `},` 之后、第 72 行 `],` 之前）仿照 `long-text` 写一个新场景，例如 3 条文本全为空字符串的待办，标记 `probe: true`。保存后跑 `bun run verify`，测试数从 27 变为 28（已实测）。提醒：新增单元需在 `phase-3-verify/src/verify/specs/index.ts` 加一行 import；新增验证器需在 `phase-3-verify/src/verify/verifiers/index.ts` 加一行 import——源码注释称 "add a file + add a line here. Nothing else changes."
5. **回放录屏（8′）**：`/verify/replay` 会逐个挂载每个场景、用可视驱动逐字输入、高亮点击，再显示判定；空格暂停、→ 跳过、Esc 结束。URL 参数：`dwell`（每个场景停留毫秒，默认 1500，范围 200–30000）、`pre`（动作前停顿，默认 350）、`key`（每字符毫秒，默认 60，范围 0–500）、`chrome=0`、`auto=0`。"⏺ Record clips"按钮调用浏览器屏幕共享，每个场景生成一个 .webm 片段。命令行 `bun run record` 用 Playwright 录整段视频（需先 `bunx playwright install chromium`，且 dev 服务在运行、机器有图形界面）。业务价值：给客户的验收汇报可以直接附"每个用例一段录屏"。
6. **小组讨论（7′）**：从第十节三个场景中任选一个，写出"契约字段 3 个 + 正常 fixture 2 个 + probe 1 个 + 不变量 2 条"。
7. **测验总结（3′）**：发放第十二节测验，布置第十四节作业。

---

## 九、实操任务单

> 图例：🌐 = 需要联网；🔑 = 需要 Claude 账号/API Key；💻 = 纯本地即可。

| 步骤 | 操作 | 预期结果 | 检查点 | 需求 |
|---|---|---|---|---|
| 0 | 安装 bun（本仓库脚本均以 bun 书写，锁文件为 `phase-3-verify/bun.lock`） | `bun --version` 有输出（课件实测 1.3.12） | 版本号可见 | 🌐（安装时） |
| 1 | `cd phase-3-verify`，执行 `bun install` | 生成 node_modules | 无报错 | 🌐（下载依赖；公司代理下若中途 ConnectionClosed，重跑一次通常即可续装） |
| 2 | `bun run dev` | 终端显示 `http://localhost:5199/` | 浏览器打开看到 Todos 与 2 条种子待办 | 💻 |
| 3 | 访问 `/verify`，点 **Run all** | 汇总"✅ 20 ❌ 1 ⛔ 0 / 21" | FAIL 的是 `TodoStats::inconsistent-counts` | 💻 |
| 4 | 进入 `/verify/TodoStats/inconsistent-counts`，查看报告 | `[schema] Props violate schema — : total must equal done + active` | 能说出是哪个 verifier 报的错，以及为什么 `contract-consistency-flag` 反而通过 | 💻 |
| 5 | 控制台执行 `__verify.manifest().length` 与 `(await __verify.runAll()).length` | 分别为 5 与 21 | 数字对上 | 💻 |
| 6 | 新开终端执行 `bun run verify` | "Tests 27 passed (27)"；开头几行黄色 vite 弃用警告可忽略 | "FAIL (by design)" 那条也算通过 | 💻 |
| 7 | 执行 `bun run typecheck` | 无输出错误 | 退出码 0 | 💻 |
| 8 | 删除 `phase-3-verify/src/features/todos/TodoApp.tsx` 第 23 行 `total` 契约字段，重跑 3、6 | 仪表盘"✅ 14 ❌ 7"；vitest "6 failed / 21 passed" | 找到 `counts-add-up` 的 detail `total=NaN !== …` | 💻 |
| 9 | 恢复第 8 步修改；在 `TodoList` 或 `TodoInput` 的 spec 新增一个 `probe: true` fixture | `bun run verify` 变为 28 条通过 | 新 fixture 在仪表盘出现并带 🔍 | 💻 |
| 10（选做） | `/verify/replay` 点 "⏺ Record clips"，共享时选"此标签页" | 每个场景一个 .webm，按钮旁显示 stage-cropped | 汇总页可下载 | 💻（建议 Chrome，区域裁剪依赖 Region Capture） |
| 11（选做） | 在 Claude Code 中运行 `phase-1-exploration/PROMPT.MD` 的提示词，完成访谈 | 得到一份 spec | spec 包含受众、功能范围、未决问题 | 🌐🔑 |
| 12（选做） | 运行 `phase-2-planning/PROMPT.MD`（先把 `../phase-1-planning` 改成实际目录） | 4 组 HTML 设计文件 | 能在浏览器并排打开对比 | 🌐🔑 |

**无法联网时的替代演示方案**

1. **依赖无法下载**：由教师提前在一台机器上完成 `bun install`，把整个 `phase-3-verify`（含 node_modules，约 100 个顶层包）拷贝给学员；或只在教师机投屏演示第 2–9 步。
2. **完全无法运行**：直接用浏览器打开 `phase-3-verify/docs/verification.html`（纯静态页，无需服务，不引用外部资源），它完整展示了架构图、判定分类和端到端走查；配合阅读 `phase-3-verify/src/verify/specs/` 下的 spec 做"纸面推演"：给定 fixture，手算每条 invariant 的结果，再与 6.1 节表格中的检查项数对照。
3. **无法访问 Claude（第 11、12 步）**：教师课前录制访谈过程与 4 套设计产物；或由学员两两结对，一人按提示词精神扮演"AI 访谈者"向另一人提选择题，手写 spec。
4. **合规提示**：Claude 属于海外服务，在单位网络中的访问须遵守所在单位的网络与信息安全规定；提示词和 fixtures 中**不得放入客户真实数据**（号码、工单原文、网络拓扑等），一律使用合成或脱敏数据。
5. **npm 替代**：已实测在 Node 24.19 下 `npm run verify` 可用（27/27 通过）；但 `npm run record` 内部仍调用 `bun scripts/record.ts`，必须装 bun。

---

## 十、业务场景迁移

> 以下均为"可类比为"的示例，不代表任何真实内部系统。

### 场景 A：政企客户售前 POC 的需求访谈与方案比选

- **客户痛点**：客户需求表述模糊，调研会一轮下来仍有大量"待确认"；方案只有一套，客户没得选，反复返工。
- **用本课技术怎么做**：①把阶段 1 提示词改写为"我要为某行业客户做一个智能工单助手，请先和我头脑风暴使用者是谁，再用 AskUserQuestion 深度访谈我，重点挖出模糊点，形成 spec"；②FDE 先自己被访谈一遍，把 AI 提出的问题整理成调研提纲；③调研后用阶段 2 提示词生成 4 套界面方向的 HTML，在选型会上并排展示。
- **演示要点**：现场展示"AI 提问 → 你选择 → spec 逐步成形"的过程；4 套 HTML 离线即可打开。
- **风险与成本**：访谈输入不含客户敏感信息；AI 生成的 spec 必须经 FDE 与客户逐条确认，不能直接当合同附件；模型调用费用与轮次相关，源码未提供成本数据，应在项目预算中单列并先小规模试用估算。

### 场景 B：智慧客服坐席工作台的可验证交付

- **客户痛点**：坐席界面迭代频繁，每次上线都靠人工点一遍，漏测导致投诉。
- **用本课技术怎么做**：参照 `verifyAttrs()` 给关键组件贴契约，例如会话列表 `data-verify-count`、未读数 `data-verify-unread`、工单面板 `data-verify-status`；为"空会话、超长客户留言、绕过按钮直接提交"写 `probe: true` fixture（参考 `whitespace-submit` 的写法）；不变量如"未读数 ≤ 会话总数"。
- **演示要点**：按第八节第 3 环节的方式，现场"弄坏"一个字段，展示仪表盘、命令行、agent 接口三处同时报错；用 `/verify/replay` 录屏作为验收附件。
- **风险与成本**：需要客户开发团队配合在组件上加契约属性（有少量改造成本）；契约与录屏中不得出现客户号码等敏感字段；本示例的 `a11y` 验证器自称 "Not a replacement for axe-core"，正式无障碍验收需另选工具；场景数较多时要先优化 `phase-3-verify/src/verify/matrix.test.ts` 的重复运行（见 6.4 模块 5）。

### 场景 C：网络运维告警看板的"数字守恒"自检

- **客户痛点**：告警看板上的汇总数字与明细对不上，运维人员不信任看板。
- **用本课技术怎么做**：借鉴 `TodoStats` 的 `consistent` 字段与 `.refine()` 规则，把"告警总数 = 已处理 + 未处理""各地市之和 = 全省总数"做成 schema 规则与 invariant；再借鉴 `child-stats-consistent-with-app` 这类跨组件不变量，校验"汇总卡片"与"明细列表"是否一致。
- **演示要点**：像 `inconsistent-counts` 一样，故意放一个"数字对不上"的探针场景，并把它列入 CI 的必败名单，展示系统能自动抓出来。
- **风险与成本**：本示例只验证前端渲染层；数据源本身是否正确属于后端问题，源码未体现相关做法。fixtures 中的地市、设备信息须用合成数据。

---

## 十一、课堂讨论题

1. 阶段 1 的提示词要求"先头脑风暴受众，再访谈"，而不是直接"帮我写需求"。这个顺序对政企需求调研有什么启发？为什么同一句提示词会跑出不同的 spec？
2. 为什么 `phase-3-verify/src/verify/matrix.test.ts` 要求每个单元至少有一个 probe 场景？在你负责的项目里，最容易被忽略的"异常工况"是什么？
3. 源码把 BLOCKED（无法观察）和 FAIL（观察到错误）严格分开。如果客户验收时因为网络不通导致用例没跑，报告该怎么写？
4. "验证者只读 DOM 契约，不读内部实现"有什么好处？它的代价是什么（提示：组件需要额外维护契约字段；`dom-contract` 验证器并不检查具体字段）？
5. 本框架对"没有 schema""没有不变量"只记 warn。如果你是客户项目的技术负责人，会不会把它们改成 fail？理由是什么？

---

## 十二、课后测验

**单选题**

1. 在本 workshop 中，阶段 1、阶段 2 在仓库里提供的是什么？
   A. 完整的分账应用源码　B. 仅提示词文件 PROMPT.MD　C. 设计稿 PNG　D. 测试脚本
2. 组件把自身状态写到 DOM 上所用的辅助函数是：
   A. `readContract()`　B. `registerUnit()`　C. `verifyAttrs()`　D. `runAll()`
3. 以下哪种情况 `runFixture()` 会返回 BLOCKED？
   A. 某条 invariant 返回字符串　B. 有一条 `warn` 检查　C. 单元挂载或 act 时抛出异常　D. fixture 标记了 `probe: true`
4. `TodoStats::inconsistent-counts` 的判定为 FAIL，由哪个验证器报出？
   A. `schema`　B. `a11y`　C. `dom-contract`　D. `invariants` 中的 `contract-consistency-flag`
5. 删除 `phase-3-verify/src/features/todos/TodoApp.tsx` 契约中的 `total` 字段后，下列说法正确的是：
   A. `dom-contract` 验证器报 fail　B. 只有 `add-then-verify` 一个场景失败　C. `todos.feature` 的 6 个场景全部 FAIL，报错来自 `invariants`　D. 结果为 BLOCKED

**简答题**

6. 简述"同一条执行路径，多类消费者"指什么、它的边界在哪里，以及对交付的意义。
7. 如果要新增一种"性能预算"验证，需要改动哪些文件？是否需要修改业务组件？

**参考答案与解析**

1. **B**。根目录 `README.md`：Phases 1 and 2 ship as prompts only；阶段 3 才是完整成品。
2. **C**。`verifyAttrs()` 负责写；`readContract()` 负责读；`registerUnit()` 是注册单元；`runAll()` 属于 agent 接口。
3. **C**。`phase-3-verify/src/verify/core/runner.ts` 在第 133–141 行的 catch 分支返回 `BLOCKED` 并附 `blockedReason: "Mount failed: ..."`，act 里的异常也落在这里；A 属于 FAIL，B、D 不影响 PASS。
4. **A**。Zod `.refine()` 校验 total ≠ done + active 失败，`schema` 验证器产出唯一一条 `fail`。`contract-consistency-flag` 检查的是组件是否"如实报告" `consistent="false"`，此时它成立。
5. **C**。实测 6 个场景全部 FAIL，失败检查均为不变量（`counts-add-up`、`child-stats-consistent-with-app` 等）；`dom-contract` 只检查契约是否存在，不会报错——这也说明 `phase-3-verify/README.md` 第 125–128 行的说法不准确。
6. 参考：唯一产生判定的函数是 `runFixture()`。仪表盘"Run all"（人）、`window.__verify.runAll()`（AI agent）、`bun run verify` 即 `phase-3-verify/src/verify/matrix.test.ts`（CI）完整调用它；隔离页与回放页自己挂载和驱动，再以 `alreadyMounted: true` 调用它的后半段，因此 act 出错时隔离页可能与 CI 结论不同。意义：结论口径统一，客户、开发、自动化巡检看到的是同一份事实；边界要在验收说明中写清。
7. 参考：在 `phase-3-verify/src/verify/verifiers/` 下新建一个文件（例如 perf.ts，用 `registerVerifier()` 注册），再在 `phase-3-verify/src/verify/verifiers/index.ts` 加一行 import 即可；它会自动作用于所有已有的单元×场景，**不需要修改任何业务组件**（`phase-3-verify/docs/verification.html` 第 11 节即以 perf 为例）。单元若只想用部分验证器，可在 spec 中声明 `verifiers: [...]`，但要注意写错的 id 会被静默丢弃。

---

## 十三、常见问题与排错

| 现象 | 原因（源码依据） | 处理办法 |
|---|---|---|
| 跑阶段 2 提示词时 Claude 找不到 spec | `phase-2-planning/PROMPT.MD` 写的是 `../phase-1-planning`，实际目录为 `phase-1-exploration` | 运行前把提示词中的路径改成实际目录，或告诉 Claude spec 的真实位置 |
| `bun install` 中途报 ConnectionClosed | 代理或网络不稳定导致某个包下载中断（课件实测出现过一次） | 直接重跑，bun 会续装；仍失败则改用教师预装目录 |
| `bun run dev` 报 "Port 5199 is already in use" | `phase-3-verify/vite.config.ts` 设定 `port: 5199, strictPort: true`，不会自动换端口 | 关闭占用 5199 的程序（常见是上一次没关的 dev 服务）后重试 |
| `bun run verify` 开头有黄色 "esbuild … deprecated, please use oxc" 警告 | vitest 4.1.5 使用自带的 vite 8.0.10，而 react 插件 4.7.0 仍按旧版写配置 | 属正常，不影响结果；看最后一行"Tests 27 passed" |
| Run all 后有 1 个 FAIL，以为程序坏了 | `TodoStats::inconsistent-counts` 按设计必须 FAIL，`phase-3-verify/src/verify/matrix.test.ts` 第 24 行 `EXPECTED_FAIL` 断言它为 FAIL | 属正常现象；若它变成 PASS 反而说明校验规则被放松了 |
| TodoList 场景是 PASS 却有 ⚠️ | `phase-3-verify/src/verify/verifiers/dom-contract.ts` 第 57–68 行：component 单元出现多个契约节点记 warn；列表内每个 TodoItem 都有契约 | 属正常；warn 不影响判定 |
| 删掉 `total` 后没看到 dom-contract 报错 | `dom-contract` 只检查契约是否存在、是否有 unit 字段，README 说法不准 | 看 `invariants` 的报错即可 |
| `__verify.current()` 返回 `null` | 只有在 `/verify/:unit/:fixture` 隔离页运行完成后才有值；运行开始与离开页面时都会被清空 | 先进入隔离页，等报告出现后再调用 |
| 脚本端拿到的 manifest 没有 `route` | `route` 是函数，JSON 序列化会丢弃（实测） | 自行拼接 `/verify/{unitId}/{fixtureId}` |
| 自己写的 `act` 里 `type` 了但组件状态没变 | React 18 需通过原生 value setter 赋值再派发 `input` 事件，`makeActContext` 已这样实现；自己直接改 `el.value` 不会触发 `onChange` | 一律用 `ctx.type()` / `ctx.click()`，并且 `await`（`phase-3-verify/src/verify/core/types.ts` 注释要求 always await，因为可视驱动是异步的） |
| 选择器写错导致场景出错 | `ctx.click/type` 找不到元素会抛错 `act.click: no element matching ...` | 在 Run all / CI 中这会变成 BLOCKED（原因文字写作 "Mount failed"）；在隔离页和回放页则被吞掉、由验证器报告当时状态。检查选择器 |
| 录制按钮只录到整个标签页 | `phase-3-verify/src/verify/harness/recorder.ts` 依赖 Chrome Region Capture（`CropTarget` + `cropTo`），选了窗口/整个屏幕时退回全标签页并在控制台警告 | 用 Chrome，并在共享弹窗中选择"此标签页" |
| `bun run record` 报没有生成视频 | `phase-3-verify/scripts/record.ts` 需要先 `bunx playwright install chromium`，且 dev 服务在 5199 运行；它以 `headless: false` 启动浏览器 | 按注释完成两项前置条件；需要有图形界面的环境 |
| 录屏文件出现在 git 待提交列表 | `phase-3-verify/.gitignore` 未忽略录屏输出目录 recordings | 手工加入忽略规则，避免把含演示数据的视频提交出去 |
| `bun run lint` 失败 | `phase-3-verify/package.json` 有 `"lint": "eslint ."`，但依赖中没有 eslint，也没有 eslint 配置文件（实测报 "command not found: eslint"） | 本课不使用该命令；如需要请自行安装配置 |
| 新写的 spec 没出现在仪表盘 | 注册表无自动扫描（`phase-3-verify/src/verify/core/registry.ts`："no magic globs, no build-time codegen"） | 在 `phase-3-verify/src/verify/specs/index.ts` 添加 import；验证器同理在 `phase-3-verify/src/verify/verifiers/index.ts` |
| 能否用 npm 代替 bun | `record` 脚本写死为 `bun scripts/record.ts`；其余脚本调用 vite/vitest/tsc | 已实测 `npm run verify` 在 Node 24.19 下 27/27 通过；录屏仍需 bun |
| 回放页参数不生效 | `phase-3-verify/src/verify/harness/ReplayPage.tsx` 第 62–66 行支持 `dwell`（200–30000）、`pre`（0–5000）、`key`（0–500）、`chrome`、`auto`，超出范围会被截断 | 按范围设置；`?slow=1` 是隔离页参数，对回放页无效 |
| 改了 `phase-3-verify/scripts/record.ts` 有类型错误却没被发现 | `phase-3-verify/tsconfig.json` 的 `include` 只有 `src` | 需要时单独对脚本做类型检查 |

---

## 十四、课后作业与延伸阅读

**作业（二选一，下次课前提交）**

1. **访谈实战**：用阶段 1 的提示词结构，为一个你熟悉的政企场景（如智能工单、营业厅排队、IDC 巡检）完成一次 AI 访谈，提交：AI 提出的问题清单 + 你整理的 spec（1–2 页，全部使用脱敏信息）。
2. **可验证设计**：为第十节任一场景写一份"验证规格"：3–5 个契约字段、至少 3 个 fixture（其中至少 1 个 `probe: true`、1 个"必须失败"的场景）、至少 3 条 invariant，并说明每条对应的业务规则。有能力的学员可仿照 `phase-3-verify/src/verify/specs/TodoStats.verify.ts` 写成真实代码，把必败场景加入 `EXPECTED_FAIL`，并跑通 `bun run verify`。

**延伸阅读（均在源码目录内）**

- `phase-3-verify/README.md`：六大思想原文与"Try it with an agent"三步体验（注意第 125–128 行关于 dom-contract 的说法需按本课更正理解）。
- `phase-3-verify/docs/verification.html`：第 1 节"verification ≠ testing"对比表、第 10 节 `whitespace-submit` 端到端走查（其"11 条检查、6 条不变量"已实测吻合）、第 12 节设计原则复述。
- `phase-3-verify/src/verify/specs/todos.feature.verify.ts`：功能级单元如何用 `act()` 驱动交互、如何写跨组件一致性不变量。
- `phase-3-verify/src/verify/harness/visibleAct.ts` 与 `phase-3-verify/src/verify/harness/ReplayPage.tsx`：同一 `ActContext` 接口的"快速版"与"可视版"如何切换。

---

## 附录：术语表（中英对照）

| 英文 | 中文 | 说明 |
|---|---|---|
| Forward Deployed Engineer (FDE) | 前置部署工程师 | 驻场客户、把 AI 能力落成业务方案的工程师 |
| Spec | 产品规格说明 | 阶段 1 的产物 |
| Design exploration | 设计探索 / 方案发散 | 阶段 2 的 4 套方向 |
| AskUserQuestion | 用户提问工具 | Claude Code 中向用户发起选择式提问的工具 |
| Verification | 验证 | 运行时在表面上的观察，区别于测试 |
| Surface | 表面 | 用户与系统接触的边界；对 React 应用即渲染后的 DOM |
| DOM contract | DOM 契约 | `data-verify-*` 属性集合 |
| VerifiableUnit | 可验证单元 | `kind` 为 `component` 或 `feature` |
| Fixture | 固定场景 / 夹具 | 可复现的渲染配置，可带 `act()` |
| Probe | 探针（对抗性场景） | `probe: true`，边界与异常工况 |
| Invariant | 不变量 | 必须始终成立的谓词，可用 `onlyFixtures` 限定场景 |
| Verifier | 验证器 | 可插拔的检查器 |
| Check | 检查项 | 状态为 ok / fail / warn / probe |
| Verdict | 判定 | PASS / FAIL / BLOCKED / SKIP |
| Runner | 执行器 | `runFixture()` / `runUnit()` |
| Registry | 注册表 | 单元与验证器的中心登记处 |
| Manifest | 清单 | `__verify.manifest()` 返回的单元×场景×验证器目录 |
| Harness | 测试台 / 支架 | 仪表盘、隔离页、回放页等人机界面 |
| Isolated render target | 隔离渲染目标 | `/verify/:unitId/:fixtureId` |
| Zod schema | Zod 模式 | TypeScript 运行时数据校验库定义的规则 |
| a11y (accessibility) | 无障碍 | 按钮命名、输入框标签、图片替代文本 |
| jsdom | 模拟 DOM 环境 | 在 Node 中模拟浏览器，供 vitest 使用 |
| CI (Continuous Integration) | 持续集成 | 每次提交自动运行检查 |
| Region Capture | 区域捕获 | Chrome 的屏幕共享裁剪能力，录屏时使用 |
| Lockfile | 锁文件 | 记录依赖实际安装版本的文件，本项目为 bun.lock |
| Future flag | 前瞻开关 | 提前启用下一大版本行为的配置项，如 React Router 的 v7_* |
| Desensitization | 脱敏 | 去除或替换敏感信息 |
