# 二次修复与优化方案 · 四板块（素材库 / 知识图谱 / 语义本体 / 智能体）

> 状态：candidate（2026-08-21，老师要求"根据整个流程交付素材进行全面系统的二次修复和优化"）
> 依据：服装产品传播 9 节全链路交付 + 二次审计（block 0 / warn 5 / info 2）+ 报告 2.0 课程成果档案真实指标
> 升级条件：老师拍板方向 → 分期开工 → 实测验证后升入 .claude/ 正式规则

## 0. 审计告诉我们什么（方案的出发点）
- 链路已经"通"且"稳"：54/54 产物、质检 54/54、page 级对齐 8/9 节、引用锚点 45 处、配图率 74%。剩下的问题不再是"断"，而是**"各节各自为政"与"素材只被当文本用"**：
  1. 课程级事实（考核权重 9 种方案、平台名、职业身份）没有单一来源——每节 AI 各编一套；
  2. 素材池 7 份被引用 6 份，但引用是"按段落号"的扁平锚点，没有"概念级"的结构——同一个概念（如"指令查询分离"）散在 3 份素材里，系统不知道它们是同一件事；
  3. 微课/测验/作业对课件的对齐靠 sourcePageNumber 与主题字面相似，没有"知识点"这一层；
  4. 智能体（各环节 handler + prompt）彼此不知道对方的质量判断——修复是事后的，不是生成时的。

## 1. 素材库（Material Library）—— 从"文本池"到"结构化资产"
- **现状**：notebook.courseMaterials = [{fileName, text, kind}]，检索按相似度+关键词，引用锚点=文件·第N段。
- **优化**：
  - 素材对象化（本体 Material 已定义，落实字段）：`{id, fileName, kind(课标/进度表/教材/参考课件/案例库/实测数据), lessonScope[], segments[{idx, text, concepts[], numbers[], cases[]}]}`——入库时一次性切段并抽取**概念/数字/案例**三类锚点（确定性 + 一次 AI 抽取，结果落库）。
  - 按课绑定：素材 ↔ 节（lessonScope）显式链接（本体 Link 4 已定义），检索先走绑定再走相似度——解决"第 01 课参考课件从未被引用"这类盲区。
  - 数字锚点索引：unanchoredRiskNumbers 的反向索引——每个数字在哪份素材哪一段，质检与生成共用。
  - 课程库 00-课程资料 即素材库的磁盘镜像（本次已落地正文 .md + 清单），增加 `concepts.json` 索引文件。

## 2. 知识图谱（Knowledge Graph）—— 节 → 知识点 → 素材段 → 产物
- **现状**：没有"知识点"这一层；对齐靠页标题/主题字面。
- **优化**：
  - 节点：Course / Lesson / KnowledgePoint / MaterialSegment / Artifact(page/问题/任务/分镜)。
  - 边：Lesson→KP（设计的 keyPoints/objectives 抽取）；KP→MaterialSegment（素材概念锚点）；KP→Page（课件页 knowledgePoint 字段已有）；KP→Question（测验 knowledgePoint 字段已有）；KP→Task（作业 knowledgePoints 已有）；KP→Shot（微课分镜补 knowledgePoint）。
  - 价值：①对齐检查从"字面相似"升级为"同一 KP 是否被课件讲了、讲稿展开了、测验考了、作业练了、微课复习了"（覆盖矩阵 KP × 产物）；②跨节去重/衔接（KP 在第 3 节引入、第 7 节深化→自动生成"上节回顾/下节预告"而不是靠 prompt 提醒）；③报告 2.0 的"课程逻辑框架图"从"产物矩阵"升级为"知识图谱视图"。
  - 落地形态：`knowledge-graph.service.js`（零 AI 构图 + 一次 AI 抽 KP）+ 课程库 `00-课程资料/knowledge-graph.json` + HTML 报告里可交互的图谱（节点点开看素材段/产物）。

## 3. 语义本体（Ontology）—— 从"结构不变量"到"语义不变量"
- **现状**：本体 v1 = 7 对象/5 链接/5 动作/7 不变量（INV1-5 + CIT1-3 + 现役定义），全部是结构/引用层面。
- **优化（v2 条款草案）**：
  - INV8 课程级事实唯一：考核框架 / 平台名 / 职业身份 / 术语表 作为 Course 对象属性（CourseFacts），按节产物只许引用不许自定义——`facts.json` 单点注入所有 prompt；质检按字面核对。**直接解决考核权重 9 种**。
  - INV9 知识点覆盖：每个设计 KP 在课件/讲稿中至少出现一次（图谱可算）；测验/作业的 KP 必须 ∈ 本节 KP 集（越界=跨节污染）。
  - INV10 预告/回顾链：第 N 节末尾必含第 N+1 节主题，第 N 节开头回顾第 N-1 节 KP（用图谱而非 prompt 提醒来保证）。
  - INV11 引用语义一致：CIT3 从"词汇重合"升级为"引用段落的概念 ∈ 前文概念"（用素材 segments.concepts）。
  - 体检（checkup）按课程出"语义健康报告"并入报告 2.0 的"质量与过程留痕"。

## 4. 智能体（Agents）—— 从"按环节的生成器"到"共享事实的协作体"
- **现状**：每环节一个 handler+prompt，输入靠各自拼接；质量修复在②复核事后做。
- **优化**：
  - 共享上下文包（Context Pack）：每次生成前由确定性代码组装 `{courseFacts, lessonKPs, materialSegmentsForKPs, upstreamArtifactsSummary, qualityHistory(这节上次哪里被修/被忽略)}`——所有环节同一个装配器（prompt-assembler 已有，扩成 pack）。
  - 生成时自检（shift-left）：把 batch-review 的确定性检查嵌入生成循环（生成→检查→不过就带着问题清单重试一次）——把"AI 先修"前移到"AI 先不犯"；②复核仍保留作为最后闸门。
  - 角色分工明确：生成体（各环节）/审校体（质检+autofix）/装配体（Context Pack）/记录体（台账+体检），对应 Ontology 的 Action 定义，每个动作有前置条件与副作用声明。
  - 老师偏好学习：reject/ignore 台账 → 规则候选 → 进 Context Pack 的"老师偏好"区（同类问题 2 次进 rubric、3 次进考题的既定纪律）。

## 5. 分期建议（供拍板）
- 第一期（1-2 天，确定性为主）：CourseFacts 单点注入（INV8）+ 素材切段与概念/数字锚点索引 + 课程库 concepts.json；立刻解决考核权重各自为政与素材盲区。
- 第二期（2-3 天）：知识图谱构建 + KP 覆盖矩阵（INV9）+ 报告 2.0 图谱视图 + 预告/回顾链（INV10）。
- 第三期（持续）：Context Pack 装配器 + 生成时自检（shift-left）+ 老师偏好区；CIT3 语义化（INV11）。
- 每期以服装 9 节为校准集：改前改后跑同一审计脚本（block/warn/info 三数 + 覆盖矩阵），不劣化才采纳。
