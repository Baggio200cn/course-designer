# gap-ledger.md — 差距台账（自优化循环的跨轮记忆 · 人工分析层）

> 父文件：[`VISION.md`](VISION.md) · 规则：每轮修 1 个根因；新发现的差距只登记不扩战线；
> 连续 2 轮真实数据复现的才算"稳定缺陷"，一次性现象先挂"观察中"。
>
> **心跳（2026-07-06 R9 起）**：差距引擎每晚 03:30 自动跑 8 场景（Windows 任务 `YukeGapEngine`，
> 手动触发 `npm run autopilot:nightly`）。机器发现 → [`gap-ledger-auto.md`](gap-ledger-auto.md)（自动生成勿手改）；
> 人工确认后升级到本文件立项修复。run 明细在 `gap-runs/`（gitignore，本地留存）。

## 状态图例
✅ 已修复（附验证证据） · 🔨 修复中 · ⬜ 待修 · 👁 观察中（未确认稳定复现）

---

## 已修复

### G1 · PPT 逐页内容空心（rubric-ppt 根因 A）✅ 2026-07-03 第1轮
- **来源**：L3 评分卡校准（0613 真测 a1"一句话重复三遍" + a2"全图一句图注"）
- **修复**：
  - `scripts/verify-delivery-gate.js`：新增 `pageIsHollow` 谓词 + `checkEchoPages`（回声空心检测，AI 生图不豁免、代码 diagram 豁免）+ PLACEHOLDER_RE 加"反占位铁律"指令泄漏模式
  - `src/main/script/ppt-pipeline-v2.js`：逐页详情产出后就地质检，空心→升级指令重试 1 次，仍空心标 `_hollow` 计入 failedCount（不静默交付）；与门禁共用同一把尺（单一真相源）
- **校准证据**（真实 DB 数据）：负样本 a1 拦 2 处(empty P8/P12)、a2 拦 5 处(占位泄漏 P8 + empty P11 + 空心 P5/P9/P10)；正样本 4 套 86 页零误伤
- **防回归**：verify:gate 4 套 317 条全绿（35+231+19+32）+ mock e2e 闭环过；export-content 两处 fixture 误伤靠**调检测器阈值**解决（互异关键词≥3 豁免），未改测试

---

### G2 · 封面/收尾模板桩（rubric-ppt 根因 B）✅ 2026-07-03 第2轮
- **修复**：`prompts/ppt-outline.md`（封面本讲主题说明 + 总结与作业四件套 + 页数双向硬约束）；
  `prompts/ppt-page-detail.md`（封面 subtitle=「主题·第N节·X学时」+ 总结收束四件套规则，**下节预告无素材严禁编造**）
- **真 API 验证**（`scripts/e2e/verify-r2-ppt-real.js`，0613 第1节 design_doc 重跑，7/7 过）：
  - R1 空心重试**真实触发 3 次（P5/P8/P10）且全部重试成功**，0 页 _hollow 残留，门禁 0 block
  - 封面 subtitle="开学安全教育与课程整体介绍 · 第 1 节 · 2 学时"（修复前只有节次学时）
  - 收尾 3 条：回顾+作业+素养（预告因素材无下节信息**正确留空未编造**）；13 页落 2 学时区间
- 遗留：导出层 addCoverSlide 渲染本身不用改（subtitle 通道已通）

### G5 · 页数量纲 ✅ 2026-07-04 第5轮
- 门禁加 `checkPageCountSanity`（warn 级）：分学时档位（1→8-10 / 2→12-14 / 4→16-18，与 outline prompt 表一致），
  未知学时用宽松界 [8,22]；`checkPptPagesForExport` 第三参 `opts.lessonHours` 可选传入
- **修正记录**：rubric P10 笼统写的"16-18"实为 4 学时档——0613 a1 的 13 页按 2 学时档在界内，
  其真缺陷是空心（R1-R4 已封死），不是页数。rubric 下次修订时 P10 改为分学时档

### G8 · 下节预告注入 nextLessonTopic ✅ 2026-07-04 第6轮
- **修复**：ppt.handlers 从真实上游取下一讲标题（来源①schedule_table.schedule[] 按 session=N+1；
  来源②下一节 design_doc 的 lessonMeta.topic），传入 generatePptPlanV2 → pipeline 只对
  总结收束页把它追加进素材切片 → prompt（R2 已就位）"素材里有才写"
- **真 API 验证 8/8**：总结页出现「下节绘制个人学习档案与能力图谱」= 下一节 design_doc 的真实标题；
  收尾四件套齐（回顾+作业+素养+预告）。取不到时静默不注入，绝不编造（H14 精神）

## 待修（按优先级）

### G11 · ppt prompt 未编码 mooc10 十页骨架（rubric-ppt v0.3 新证据）⬜ 2026-07-28 立项
- **证据（fixtures/mooc-ref/facts.json，36 份定稿全量）**：老师主导格式为 10 页固定骨架
  （封面/三分类目标/双导入/讲授×3含评价标准/实操带时间预算/展示互评/收尾四件套），29/36 份完全一致；
  现行 `prompts/ppt-outline.md` 页数表 2 学时=12-14 且无骨架模板 → 生成物与老师主导格式系统性偏离
- **已完成的非 prompt 侧**：rubric-ppt v0.3（P8b/P13/P14/P15 新增+P9/P10 修订）；门禁 2 学时档 12→10
  （verify:gate 全绿）；`scripts/e2e/verify-mooc-ref-regression.js` 36 份正样本 0 误伤（新防回归网）
- **待做（必须走 prompt-experiment 五步，单变量）**：
  - 枪1：ppt-outline.md 注入 mooc10 骨架模板 + 页数表 2 学时改 10-14（基线=当前考卷跑分，重考≥2轮）
  - 枪2：ppt-page-detail.md 目标页三分类/评标前置/收尾四件套单页规则
- **联动挂账（H15）**：`prompts/l3-judge-ppt.md` 同步 v0.3 条目属评审侧变更，须冻结校准集重跑通过才上岗
- **明确不做**：micro-video.md 不动（2026-07-28 用户拍板，见 DECISIONS）

### G3 · diagram 在 JSON 里 ≠ 真渲染出来了 ✅ 2026-07-04 第4轮
- 0613 a1 P2(timeline)/P7(flowchart) 带 diagram 字段被门禁豁免，但渲染成品里**没有图**——
  配图阶段没跑完时导出层退化成文字版式，空心逃逸（当时唯一还开着的逃逸口）
- **修复**（verify-delivery-gate.js）：diagram 豁免收紧为"**已渲染**的 diagram"——判据=页上有
  `imagePath/imageUrl`（与导出层实际消费的字段严格对齐，不认 imageDataUri）。未渲染+正文空心 →
  新 block 码 `diagram-not-rendered`，提示"先执行一键生成配图"（修复动作可执行，区别于重写文字）
- **分层语义**：pipeline 生成侧豁免**保持不变**（生成时 diagram 未渲是合法内容计划）；
  导出时（G4 已下沉的门禁）才要求渲染覆盖——文本 harness 的门禁断言同步排除该码
- **验证**：a1 P2/P7 以 diagram-not-rendered 现形（负样本拦 4/7 处）；正样本 4 套零误伤；
  教师日志真实路径导出 a1 被拦、消息含"先配图"提示；4 套 verify 317 条+mock e2e 全绿
- **契约升级说明**：verify-export-content 原"有 diagram 就不算空"断言被真实证据推翻，
  已升级为双面断言（未渲染拦/已渲染放）——这是契约演进，不是刷绿
- **行为变化（老师可见）**：配图前导出带内容图的 PPT 会被拦并提示先配图——设计意图

### G4 · harness 直调 exportCoursePpt 绕过门禁 ✅ 2026-07-03 第3轮
- 0613 交付即此路径：教师日志下载（workbench.handlers L126）+ 全部 e2e/harness 脚本直调导出函数，gate 挂在 IPC 层没生效
- **修复**：`checkPptPagesForExport` 下沉进 `exportCoursePpt` 入口（src/main/export/ppt.js）——
  block 级问题抛 `DELIVERY_GATE_BLOCK` 带问题页清单；**遵 H10 无跳过开关**，IPC/日志下载/脚本全走同一道闸
- **真实数据验证**：负样本 a2 被拦（5 处问题页清单可读）；正样本 20 页 + R2 新管线 13 页正常导出；
  verify:gate 317/317 + mock e2e 全绿（IPC 主路原有门禁成为双保险，行为不变）
- 注意：老师下载**旧的带空心页 PPT** 现在会报"门禁拦截+问题页清单"而不是拿到坏件——这是设计意图（逼重生成），若老师反馈"下载不了旧课件"即此机制生效

### G5 · 页数量纲（rubric-ppt 根因 C）⬜
- a1=13 页 < 广纺织标准 16-18；prompt 已要求（#97）但无检查兜底
- 靶点：门禁加页数 warn（16-18 之外提示，不 block——rubric P10 是"重要"级）

## 观察中

### G9 · minutesPerHour 管道断点 ✅ 2026-07-06 第10轮
- 根因：handler 传了（notebookContext.minutesPerHour ✓），断在 formal-generator **内部**——
  `sanitizeFormalScript`（无 hours/mph 形参）→`canonicalizeLectureHeadings`、`buildFormalFromSelectedDraft`
  （无 mph 形参）→`rebuildCanonicalLecture`、主流程 `countCanonicalSections`，三条链全漏传
- 修复：formal-generator.js 内 mphCtx 一次取值 + 三条链全透传（老师配置 40/45/50 全链生效，无 45 兜底）
- **验证**：引擎第 2 跑（真 API）该告警**消失**（首跑同段日志有 4+ 次；run-2 收割 findings 中 0 次）

### G10 · quiz sourcePageNumber 越界只警不拦 ✅ 代码收口 / 👁 真实触发待自然复现
- 修复：quiz.service 规范化时越界页码**降级为 0（跨页综合题既有语义）**——不编造页码、不产死链；
  console.warn 保留（引擎收割用）
- 诚实边界：钳制是确定性代码，但引擎第 2 跑 AI 恰好全给有效页码，**钳制分支未被真实数据踩到**——
  等夜跑自然复现越界样本后在 run json 里确认"有告警收割 + 产物页码=0"再画勾

### 引擎 v2 · console 告警自动收割 ✅ 2026-07-06 第10轮
- console.warn 劫持 → finding（stage 归属标记 + 数字/「标题」归一 slug，跨夜可配对触发稳定性规则）
- 第 2 跑实证：2 条空心重试信号被自动收割且归属 ppt 阶段（首跑同类信号靠人肉捞）

### G6 · prompt 指令原文泄漏进正文 👁→✅ 部分修复
- 0613 a2 P8 keyContent=["遵守反占位铁律",…]——生成模型把 prompt 指令抄进内容
- 第1轮已加正则拦截"反占位铁律"字样；**其它指令词是否也泄漏，待更多真实数据**

### G7 · 收尾内容课程级漂移 —— **检测已自动化 ✅（2026-07-04 第7轮 L3 judge 落地），生成侧修复 ⬜**
- 缺陷本体：总结页课程级话术（"回顾服装产品传播核心要点"），两次真 API 复现，静态门禁无解
- **L3 judge 落地**（命门工程第一期·文本项）：
  - `prompts/l3-judge-ppt.md`（质检员视角·6 条语义是非题·强制页码+原文证据·宁严勿宽·含渲染契约知识）
  - `src/main/services/l3-judge.service.js`（只判不写；aiClient 注入可配独立 endpoint；漏条按宁严勿宽兜底；
    **禁止被 quality.js/delivery-gate 依赖**——那两层保持确定性 H3，judge 属"差距引擎"离线审计位）
  - `scripts/e2e/verify-l3-judge.js`（校准 harness：老师品质正样本 + a1 负样本 + R6 漂移样本）
- **校准 6/6 上岗**：判过老师品质样本（不太严）、判挂 a1（不太松、J-P1/J-P6 与人肉表一致）、
  **机器复现 G7**（J-P4 证据引用的正是人肉抓的那句）；还超额抓到 L2 正则误放的假素养
  （"树立正确的传播价值观"——正则 /素养|价值观/ 判过、语义判挂）
- 校准过程记录：首轮 5/6——judge 不知道"封面只渲 title/subtitle"的渲染契约，把 a1 封面判过了；
  把渲染契约写进 prompt 后 6/6，且同一规则下正确区分 a1（挂）与 R6（过）
- **生成侧修复 ✅ 2026-07-04 第8轮（第一圈完整闭环：L3发现→修根因→L3复检通过）**：
  - **真根因**：detail 阶段 userPrompt 只有课程名，**本讲主题从未传入**——模型不知道本节讲什么，
    只能锚在课程名上 → 课程级漂移是必然产物（只有封面因 lessonMeta 切片碰巧看得到主题）
  - **修复**：pipeline 给每页 detail 注入 `本讲主题`（含反漂移铁律一行）；
    ppt-page-detail.md 总结收束加真实反例对照（漂移版 vs 老师版）+ 自检问句
    "这句话放到其它任何一节是否也成立？成立就重写"（经验5：反例比正面约束有效）
  - **闭环证据（真 API）**：重生成后收尾从"回顾服装产品传播核心要点"变为
    "回顾开学安全教育核心要点/完成学习通安全测试作业/安全是职业素养/预告下节个人学习档案"
    ——几乎复刻老师 ref1 s16；静态断言 8/8；**L3 judge 复检 6/6 全过、drift=false**；
    R1 空心重试第三次运行仍全救活；verify:gate 317/317 + mock e2e 全绿
- 二期 ⬜：vision 项自动化（P5 乱码/P11 版式/P12 配图相关性，需渲染+vision endpoint）；
  judge 独立 endpoint 配置化（现与生成侧同 endpoint、不同 prompt 视角）；
  judge 判定稳定性（同样本重跑一致率）未测

### G8 · 下节预告需要 pipeline 注入 nextLessonTopic ⬜
- prompt 已守"无素材不编造"，但代价是预告永远缺席（P8 打折）
- 靶点：handler 从 schedule_table/批量上下文取下一讲真实标题 → 注入 detail 阶段素材切片
