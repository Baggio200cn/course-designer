# CLAUDE.md — 驭课 Agent v4.8.0 项目入口

> **这是 Claude Code 工作的入口页。**
> **本页只放高频核心原则**——具体规则、地图、阶段历史按知识层级拆到 `.claude/` 目录。
> **入口页规则**：本文件保持 ≤ 200 行，新内容默认归到 `.claude/` 对应文件而不是堆这里。
>
> **最后更新**：2026-09-07（v4.8.0 · Web 生产版 · 三栏归位 / 目标直达 / 真点门禁；此前 v4.7.0 · 8 阶段架构 · 本体 v2 一/二期 + 三期第一批 · 报告 2.0 · AI 先修老师批 · 504 断言 gate）

---

## 〇、工作模式约定（每次会话开始必读）

> **本节是为防止"verify 通过 = 功能就绪"的认知错误而新增。**

### 0.1 完成的真实定义

| 错误的"完成"标准 | 正确的"完成"标准 |
|----------------|---------------|
| ❌ "我写了代码" | ✅ "我写的代码在生产真实路径上跑通了" |
| ❌ "selfCheck 过了" | ✅ "mock 路径 + 真实路径都覆盖了，且证据可见" |
| ❌ "verify N/N 全过" | ✅ "verify 覆盖了关键路径（含真实 API 接通），且我能列出**还可能在哪里翻车**" |
| ❌ "符合 H 约束" | ✅ "对照 H1-H16 逐条检查过，找出本次改动可能违反的精神" |

### 0.2 每次改动后必做的"对手审计 5 问"

写完代码后，用 codex 视角主动质问自己：

1. **生产环境真的会调到这条路径吗？** —— 注入链路完整吗？
2. **Mock 是不是在骗我？** —— mock 默认通过的路径有多大概率覆盖真实失败？
3. **测试覆盖了"关键失败"吗？** —— 不是"功能正确"，而是"质量门槛能拦住低质量"
4. **用户填错时怎样？** —— 缺 endpoint / 网络挂 / API 限流 / 旧数据迁移
5. **H1-H16 哪一条最容易被本次改动悄悄违反？** —— 把硬约束当**质问清单**

### 0.3 报告时禁用的总结性大词

✅ **可以说**：「我做了 X / 用 verify A 测了 / 还可能在 B 翻车」
❌ **不要说**：「全部完成 / 全套通过 / 已就绪 / Phase 完成」（替用户判断 = 剥夺审视空间）

### 0.4 对照本入口页工作的方式

每次会话开始：
1. 读 `CLAUDE.md`（本文件）
2. 读 `CONTEXT.md`（当前阶段快照）
3. 读 `.claude/README.md`（治理知识库索引）
4. 任务范围内对照 `.claude/hard-constraints.md` 列出"可能违反的硬约束"
5. 工作过程中持续用 0.2 节的 5 问审视

---

## 一、硬约束 H1-H16（仅标题，详见 `.claude/hard-constraints.md`）

> **违反任何一条必须停下来问用户，不能自行处理。**

| # | 标题 | 一句话摘要 |
|---|------|---------|
| H1 | 不要修改 contracts.js | Stage 依赖链是命脉，只读 |
| H2 | 不要在 index.js 添加新 IPC handler | 必须写到 `ipc/` 子文件 |
| H3 | 不要让 quality.js 依赖生成模型 | 验证层独立，禁 AI 调用 |
| H4 | 不要删除或重命名 verify 脚本 | 回归防护网，只能加不能删 |
| H5 | 不要直接写 Prompt 到代码里 | Prompt 必须放 `prompts/*.md` |
| H6 | 不要在单次任务中同时重构多个模块 | 单任务限 1-2 个文件 |
| H7 | 不要跳过验证直接交付 | 每次改动必须告诉用户跑哪个 verify |
| H8 | 不要修改 package.json 依赖项（未经允许）| 加新依赖必须先问 |
| H9 | 不允许"selfCheck mock 通过 = 功能就绪"的认知 | 必须有真实路径用例 |
| H10 | 不允许"force accept"作为质量门槛兜底 | Agent 不能传 userForceAccept=true |
| H11 | 不允许"流程完成 = 任务完成"的判断 | 必须检查 quality.valid + 字段齐全 |
| H12 | 不允许业务关键路径绕过 prompt-assembler | systemPrompt 必须走装配器 |
| H13 | URL 抓取必须走 web-extractor.service.js | 不允许内嵌 fetch / BrowserWindow |
| H14 | 反模板化铁律（v4.3.0 新增 2026-05-17）| 任何教学参数（学时/周/章/班/学期/PPT 页数/讲稿字数/产出物数）禁止在代码/prompt example/IPC 兜底里硬编码默认值；AI 必须从老师上传素材实时读取，缺失则上层显式报错让老师补，不允许猜测；常被违反的兜底关键字：`\|\| 72` / `\|\| 4` / `\|\| 45` / `\|\| 60` / "广州纺校" / "周成锦" / "23级流行资讯" |
| H15 | 模型/端点变更必须重考（2026-07-21 新增）| 更换任何 AI endpoint/模型（生成侧或评审侧）→ 发版前必须：全卷重考（10 道 eval）三数不劣化 + L3 校准集重跑通过 + prompt 复审；评审端点变更还须防"仪器换了没人校准"。校准 fixture 必须冻结（scripts/e2e/fixtures/），禁读共享输出目录 |
| H16 | UI 改动必须真实鼠标键盘验证（2026-08-06 新增；2026-09-29 老师拍板⑨改为网页真点）| 触及 `src/renderer/` 的改动交付前必须 `npm run build:web` 后跑 `npm run verify:ui-shell` 与 `npm run verify:ui-seeded`（Playwright 网页真点 + `elementFromPoint` 命中测试）——给 `input.value` 赋值不算验证；Electron `verify:ui` 已随桌面版删除，不再作门禁。新增模态框必须 `createPortal` 到 body 且 mask 用 `.v2-modal-mask`（应用内已有 3 个 z-index ≥ 9999 的全屏层会压住内联弹窗）|

**完整说明 + 元数据**（适用范围 / 引入日期 / 触发原因 / 过期条件）→ `.claude/hard-constraints.md`

---

## 二、知识地图（按需深读）

```
项目根/
├── CLAUDE.md                       ← 你正在读（入口页 ≤ 200 行）
├── CONTEXT.md                      ← 当前阶段快照
├── DECISIONS.md                    ← 拍板台账（追加式；入口 <700 行，历史在 .claude/archive/）
├── ~/.claude/projects/<项目>/memory/ ← Claude 私有记忆（仓库外，机器/人绑定，不搬）
├── ~/.claude/approaches/           ← 推理笔记库（仓库外，跨项目）
└── .claude/                        ← 治理知识库（按需深读）
    ├── README.md                   ← 知识库索引
    ├── file-placement-guide.md     ← 📌 新建文件归属决策表（必读）
    ├── hard-constraints.md         ← H1-H16 详细 + 身份证元数据
    ├── ipc-map.md                  ← IPC handler 文件地图
    ├── verify-matrix.md            ← 修改了什么 → 跑什么 verify
    ├── key-files.md                ← 关键文件速查
    ├── ark-client-spec.md          ← AI 客户端调用规范
    ├── code-style.md               ← 代码风格约束
    ├── trigger-stop.md             ← 必须停下来问用户的触发条件
    ├── prompt-registry-spec.md     ← Prompt Registry 规范
    ├── phases/roadmap.md           ← 路线规划（已完结 phase 见 archive/）
    ├── skills/                     ← 项目技能包（审核晨报 / prompt实验，说触发语即用）
    ├── autopilot/                  ← 评测驱动体系（考卷/评分卡/夜跑台账/晨报）
    ├── notes/                      ← 临时笔记（出现 1 次的问题）
    ├── candidates/                 ← 候选规则（重复出现 2-3 次）
    └── archive/                    ← 已完结 phase/notes 归档（只读）
```

---

## 三、新建任何文件之前——查 file-placement-guide

**铁律**：项目根目录除了 4 个入口文件（CLAUDE.md / CONTEXT.md / README.md / package.json），**禁止放任何业务 .md / 临时脚本 / 报告 / 笔记**。

| 我要新建 | 应该放哪？ |
|---------|---------|
| 一次性问题/现象 | `.claude/notes/YYYY-MM-DD-xxx.md` |
| 重复 2-3 次的规则草稿 | `.claude/candidates/xxx.md` |
| Phase 完工总结 | `.claude/phases/phase-X.md` |
| 开发期调研报告 | `reports/` |
| 老师面向文档 | `dist/` |
| 测试脚本 | `scripts/` |
| AI Prompt | `prompts/` |
| 其他不确定 | **必查 `.claude/file-placement-guide.md`** |

---

## 四、开始工作前的检查清单

每次新会话开始，**Claude Code 必须先做**：

- [ ] 读 `CLAUDE.md`（本入口页）
- [ ] 读 `CONTEXT.md`（当前阶段状态）
- [ ] 读 `.claude/README.md`（治理知识库索引）
- [ ] 任务范围内对照 `.claude/hard-constraints.md` 预判风险
- [ ] 想新建文件先查 `.claude/file-placement-guide.md`
- [ ] 确认任务范围，如有疑问先问

**不允许跳过上述步骤直接开始写代码。**

---

## 五、版本快讯

| 项 | 状态 |
|---|------|
| 当前版本 | **v4.8.0**（2026-09-07 发版 · 第二轮四批：三栏归位 / 目标直达自动铺路 / 依赖图失效传播 / 平台基线 / 导入替代 / 真点门禁；上一版 v4.7.0 2026-08-22 发版 · 正式可用版：本体 v2 知识层三件套 + 知识图谱/覆盖矩阵 + 报告 2.0 版式预览 + AI 先修老师批 + 三期第一批 · 504 断言 gate）|
| 当前阶段 | v4.7.0 交老师批量生产实测（整洁代码之道 10 节已跑通；广纺织 9 节交付包已出）→ 老师反馈进 v4.7.1-4.7.9 小版本 → 三期余项（Context Pack / 老师偏好 / 页图瘦身）+ V2App 拆分 |
| 完整路线 | `.claude/phases/roadmap.md` · 评测体系 `.claude/autopilot/` |

---

## 五·二、高频陷阱（已外迁）

Phase-9 七条经验（同名副本必查全局 / preload 改了必重启 / 真实日志≠看截图猜 / endpoint 带降级 / 反例写形态不写具体数 / 例外要批准记代价 / verify 全过≠能启动）**已外迁**到推理笔记库：
`~/.claude/approaches/2026-09-04-phase9-lessons-from-claude-md.md`（跨项目可用，2026-09-04）。
入口页只放宪法，不放会话级教训——这是 2026-09-04 蒸馏时定的规矩。

---

## 六、维护责任

- **维护人**：Baggio（项目方）
- **审查频率**：每版本发布前 + 每月体检
- **本入口页超过 200 行时** → Claude 必须在响应中提示用户「需要拆分内容到 .claude/」

---

> 📚 **理论支撑**：本治理结构参考"如何避免 Claude Code 的'现场补丁'越堆越乱"信息图（2026-05-02 引入），核心原则是"知识分层 + 身份证 + 三种状态升级"。
