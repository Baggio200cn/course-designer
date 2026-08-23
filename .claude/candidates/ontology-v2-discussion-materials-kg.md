# 讨论稿：素材库标注 · 知识图谱底层逻辑 · 语义本体 v2 设定

> 状态：candidate（2026-08-21，老师要求"先讨论清楚再开工"）
> 依据：服装产品传播 9 节真实产物取样（见 §0）；本体 v1（7 对象/5 链接/5 动作/7 不变量 + CIT1-3）；二次审计结论。
> 方法：每个问题先列"项目里的真实证据" → 再"借鉴什么" → 再"推理演绎出本项目的设定"。

## 0. 真实取样说明了什么（三个问题共同的地基）

| 取样 | 观察 | 推出的需求 |
|---|---|---|
| 第4节设计 keyPoints：`["服装历史文化的主要传播载体类型","非遗、历代服饰复原的传播逻辑〔来源：结构明细表·第6段〕"]` | 知识点是**复合句**，且已自带〔来源〕锚点 | 知识点需要**原子化**（一个 KP=一个可考的最小单位）；锚点体系已存在，可升级不必推倒 |
| 同一知识点三种写法：设计"服装历史文化的主要传播载体类型" / 测验"服装历史传播的核心载体类型" / 作业"服装历史文化传播载体类型" | 系统现在**不知道这是同一件事** | 需要**术语表（受控词表）**：正式名 + 别名，所有产物归一到 KP id |
| 课件页只有 pageType/title/dataPoint/sourceSection，**没有 knowledgePoint 字段**；测验/作业有自由文本 knowledgePoint(s) | 产物对 KP 的标注不齐、不规范 | KP→产物的边要"抽取+归一"得到，不能指望字段天然对齐 |
| 讲稿引用 `〔来源：文件·第18段〕`，段号=解析正文非空行序号 | 序号锚点**脆弱**（重解析/编辑即漂移） | 段落需要**稳定 id（内容哈希）**，旧序号做兼容映射 |
| 《课程结构明细表.xlsx》列：周次/课次/章节/标题/内容/篇章/学时/授课方式/作业次数/数字人微课/案例/三师同堂/实训录制 | 这是**课程级事实的结构化源头**，现在只当文本用 | CourseFacts 对象直接从它解析（篇章结构/学时/作业次数/微课计划） |
| 考核权重 9 节 9 套；平台名曾不一致 | 课程级事实各节自定义 | 事实必须**单点注入、只许引用** |
| 素材 7 份被引用 6 份；第01课参考课件 0 引用 | 检索靠相似度，有盲区 | 素材按课**显式绑定**后优先走绑定 |

---

## 一、素材库如何标注

### 1.1 借鉴
- **SKOS**（W3C 简单知识组织系统）：`prefLabel / altLabel / broader / narrower / related`——解决"同一概念多种写法"的标准做法，轻量、不需要推理机。
- **法律/新闻领域的段落级引用**：引用指向"段落哈希 + 文件版本"而不是"第 N 段"，文档重排不丢锚。
- **Palantir 的 Object/Property/Link**：素材不是一坨文本，是带属性的对象，段落是对象的子对象，概念命中是链接。
- **教育资源元数据 LRMI/Schema.org**：`teaches / assesses / educationalAlignment`——我们的边可以直接借这些关系名。
- **我们自己的教训**（DECISIONS）：2026-08-05 校验器字段名想当然全误报；2026-08-21 多选连写答案误报——**标注 schema 必须以真实产物为准，标注器先对真实素材跑一遍零假阳性再上线**。

### 1.2 标注分三层（颗粒度由粗到细）

**A. 文件级（Material）**——一次性、确定性为主
- `kind`：课标 / 专业教学进程表 / 课程建设报告 / 参考课件 / 案例库 / 行业报告 / 老师实测数据（现有 kind 字段扩成受控枚举）
- `authority`（权威等级，用于同一事实多来源冲突消解）：课标 5 > 进程表 4 > 建设报告 3 > 参考课件 2 > 案例库/行业报告 1
- `lessonScope[]`：显式绑定到节（参考课件按文件名"第03课"自动绑；案例库按案例→节 AI 建议→老师确认）
- `version/hash`：内容哈希，变更即重新切段

**B. 段落级（MaterialSegment）**——切段确定性、分类半自动
- `id = hash(fileId + 段文本前64字)`（稳定锚点）；`idx` 保留做旧〔第N段〕兼容
- `type`：definition（定义）/ rule（规范/底线）/ procedure（步骤方法）/ case（案例）/ data（数据表格行）/ narrative（叙述背景）/ table-row（进程表行）
- 切段规则：md/docx 按段落；xlsx 每行一段（结构明细表每行=一次课=天然结构化）；pptx 每页一段
- 分类：先确定性（含"步骤/第一步"→procedure；含数字+单位→data；含"案例/某品牌"→case；表格→table-row），余下 AI 一次性分类，结果落库不再重跑

**C. 锚点级（三类命中，落在段上）**
- `concepts[]`：命中的知识点 `{kpId, surface(原文写法)}`——来自术语表匹配（正式名+别名）+ AI 对未命中段的候选提名
- `numbers[]`：`{value, unit, context(前后15字)}`——确定性抽取（复用 unanchoredRiskNumbers 的正则族），这是**数字锚点反向索引**：质检查"这个数字哪来的"秒答
- `cases[]`：`{name(品牌/事件/人物), note}`——案例库与建设报告为主，AI 一次抽取

### 1.3 术语表（Glossary）怎么来、谁确认
- 候选来源：9 节设计的 keyPoints/objectives（原子化拆分）∪ 素材高频概念（TF 统计 + AI 提名）∪ 结构明细表"具体教学内容说明"列的名词短语
- 归一：字符串规范化（去标点/括号/"核心/主要/基本"类修饰词）→ 相似度聚类 → AI 判"同一概念？"一次 → 形成 `{kpId, prefLabel, altLabels[], firstLesson, type}`
- **老师只确认术语表（预计 30-60 条），不逐段标注**——这是老师成本的上限
- 术语表即知识点清单的正式名，后续所有产物的 knowledgePoint 字段写 prefLabel，别名出现=软提示归一

### 1.4 本项目的具体落法
- 结构明细表 → 解析成 `CourseFacts.lessons[]`（篇章/学时/授课方式/作业次数/微课/案例/三师同堂）+ `CourseFacts.assessment`（老师给定或从建设报告取）+ `platform`（学习通）+ `jobIdentity`
- 建设报告 → 课程画像（精品课程/MOOC/平台）段 type=narrative，概念命中多
- 案例资源库 → 108 段里的 case/数字批量入 `cases/numbers` 索引
- 4 份参考课件 → 每页一段，标题进术语候选，按文件名绑节（第01-04 课）
- 课程库 00-课程资料 增加 `glossary.json` + `segments.json`（磁盘镜像，可审计）

---

## 二、知识图谱建立的底层技术逻辑

### 2.1 模型选型（推理）
- 规模：1 门课 ≈ 9 节 × 8-12 KP ≈ 100 KP；素材 ~400 段；产物 ~113 页+36 题+36 任务+46 分镜 ≈ 250 → **千级节点、数千条边**。
- 结论：**属性图（property graph）的 JSON 实现**足够，不上图数据库；Web 版迁 Postgres 就是 `nodes(id,type,props)` + `edges(src,dst,type,props)` 两张表。不选 RDF/OWL 推理机（杀鸡用牛刀，且团队维护成本高）。
- 原则沿用 OAG："确定性归图，决策归 LLM"——图由代码构建与计算，LLM 只在两处介入：概念提名/判同（一次性）、KP→课件页打标（一次性）。

### 2.2 节点与边（schema-first）
- 节点：Course / CourseFacts / Lesson / KnowledgePoint / Material / MaterialSegment / Page / Question / Task / Shot / LectureBlock（讲稿页级段）
- 边（关系名借 LRMI）：
  - Lesson `hasKP` KP（introduces / deepens 作为属性）
  - KP `supportedBy` Segment（概念命中）
  - Page `teaches` KP；LectureBlock `explains` KP；Question `assesses` KP；Task `practices` KP；Shot `reviews` KP
  - KP `prerequisite` KP（跨节，来源：设计"前置知识/上节回顾"抽取 + 老师维护）
  - Lesson `next` Lesson；Segment `belongsTo` Material；Material `boundTo` Lesson

### 2.3 构图流水线（extraction-second）
1. 读取 CourseFacts（结构明细表解析）→ 建 Lesson 节点（权威来源）
2. 设计 keyPoints/objectives → 原子化 → 归一术语表 → KP 节点 + Lesson-hasKP
3. 素材段 concepts → KP-supportedBy-Segment
4. 课件页：title/keyContent 与术语表匹配（正式名+别名）→ Page-teaches-KP；未命中页 AI 一次打标（落库为 page.knowledgePoints，补齐缺失字段）
5. 讲稿：按"## 第N页"切 LectureBlock，继承对应 Page 的 KP + 自身引用段的 concepts
6. 测验/作业/微课：现有 knowledgePoint 字段 → 归一到 KP（别名表）→ 边
7. 跨节：KP 首次出现节=introduces，再现=deepens；prerequisite 来自设计文本抽取
- 实体对齐（entity resolution）：规范化 → 术语表精确/别名 → 相似度≥0.8 自动 → 0.5-0.8 AI 判一次 → <0.5 新 KP 候选（进老师确认队列）

### 2.4 图上能算什么（这才是建图的理由）
- **覆盖矩阵** KP × {课件, 讲稿, 测验, 作业, 微课}：哪个知识点"讲了没考""考了没讲""没复习"
- **越界检测**：测验/作业的 KP ∉ 本节∪前置 KP = 跨节污染（比主题字面相似可靠得多）
- **衔接链**：第 N 节的 deepens KP 自动生成"上节回顾"素材；第 N+1 节 introduces KP 自动生成"下节预告"——不再靠 prompt 提醒
- **引用语义一致**：引用段 concepts ∩ 前文 concepts 非空（CIT3 升级）
- **素材盲区**：有 KP 无 supportedBy 段 = 素材缺口；有段无任何 KP 命中 = 素材冗余/未利用（第01课参考课件）
- **报告 2.0**：框架图从产物矩阵升级为可点击图谱（KP 节点→素材段/产物）

### 2.5 存储、增量与版本
- `课程库/00-课程资料/knowledge-graph.json`：`{nodes, edges, glossaryVersion, sourceHashes, builtAt}`
- 增量：按 lessonNumber 重建子图（某节产物重生成只重算该节的边）；素材变更重算 supportedBy
- 与生成的关系：Context Pack 从图取"本节 KP + 每个 KP 的最佳支撑段（按 authority 排）"替代相似度检索——检索从"像不像"变成"是不是"

---

## 三、语义本体 v2 如何设定

### 3.1 设定方法：能力问题（Competency Questions）倒推
本体不是先画类图，而是先列"系统必须能回答的问题"，回答不了的就是本体缺口：
1. 这一节该讲哪些知识点？每个知识点依据哪段素材？（→ KP、supportedBy）
2. 测验/作业是否只考本节及前置知识点？（→ assesses/practices + prerequisite）
3. 考核权重/平台名/职业身份由谁定、各节是否一致？（→ CourseFacts）
4. 第 N 节末尾是否预告 N+1、开头是否回顾 N-1？（→ next + introduces/deepens）
5. 讲稿里这个数字来自哪段？（→ numbers 索引）
6. 这条引用的段落真的在讲这句话的概念吗？（→ concepts 交集）
7. 术语是否全课统一？（→ Glossary prefLabel）

### 3.2 对象 / 链接 / 动作（在 v1 上增量）
- 新对象：CourseFacts、KnowledgePoint、MaterialSegment、Glossary（Material 在 v1 已有，补属性）
- 新链接：Lesson-hasKP、KP-supportedBy-Segment、{Page,LectureBlock,Question,Task,Shot}-{teaches,explains,assesses,practices,reviews}-KP、KP-prerequisite-KP、Lesson-next-Lesson、Material-boundTo-Lesson
- 新动作（含前置/副作用）：`annotateMaterial`（前置：素材入库；副作用：segments+concepts+numbers+术语候选）、`confirmGlossary`（老师动作；副作用：术语表版本+1，触发 KP 归一）、`buildKnowledgeGraph`（前置：设计已确认+术语表已确认；副作用：graph.json+覆盖矩阵）、`assembleContextPack`（前置：图存在；副作用：无，纯读）、`resolveFact`（老师确认课程级事实）

### 3.3 不变量 v2（分级执法，沿用 P1 纪律：soft 起步→校准集零假阳性→升 hard）
| 条款 | 内容 | 起步级别 | 执法位置 |
|---|---|---|---|
| INV8 课程级事实唯一 | 产物中的考核权重/平台名/职业身份 = CourseFacts，不许自定义 | hard（写入闸+质检） | 生成前注入 + 复核 |
| INV9 知识点覆盖 | 每个本节 KP 至少在课件页 + 讲稿块各出现一次；测验/作业 KP ⊆ 本节∪前置 | 覆盖 soft / 越界 hard | 复核 + 体检 |
| INV10 衔接链 | 第 N 节末含 N+1 的 introduces KP 之一；开头含 N-1 的 KP 之一（N>1） | soft | 复核 |
| INV11 引用语义一致 | 引用段 concepts ∩ 引用处前文 concepts ≠ ∅（替代纯词汇重合） | soft | 复核 + 体检 |
| INV12 锚点稳定 | 所有〔来源〕必须解析到存在的 segment id（旧序号经映射） | hard | 写入闸 |
| INV13 术语唯一 | 产物 knowledgePoint 字段只用 prefLabel；别名出现=提示归一 | soft | 复核 |

### 3.4 借鉴与取舍
- 借 OWL 的"类/属性/公理"思想，但**不用 OWL/推理机**：我们的公理就是 JS 校验器（H3 精神：零 AI、确定性）；
- 借 SKOS 做术语；借 LRMI 做关系名；借 Palantir 做 Action 的前置/副作用声明；
- 不借：复杂推理（传递闭包之外的推理用不上）、本体编辑器（老师面对的是"术语表确认"页面，不是本体工具）。

### 3.5 与 v1 的兼容与迁移
- v1 结构条款（INV1-5、CIT1-3、现役定义）原样保留；
- 旧〔来源：文件·第N段〕全部可映射到 segment id（idx 字段），不改历史产物；
- 术语表确认前，INV9/11/13 只出 info 不出 warn（避免"立法即刷屏"）。

---

## 四、需要老师拍板的设定点
1. **知识点颗粒度**：采用"一个 KP = 一个可考的最小单位"（设计 keyPoints 复合句拆成 1-3 条）？
2. **术语表确认方式**：系统生成候选（预计 30-60 条），老师在界面逐条确认/合并/改名——老师接受这个一次性成本吗？
3. **权威等级**：课标 > 进程表 > 建设报告 > 参考课件 > 案例库/行业报告——认可这个冲突消解顺序吗？
4. **课程级事实来源**：考核框架由老师直接给定（一次填），还是从建设报告/课标抽取后确认？
5. **锚点迁移**：引用格式升级为段 id（对老师不可见，兼容旧格式）——同意？
6. **执法起步**：v2 全部 soft 起步，用这 9 节做校准集，零假阳性后逐条升 hard——同意？

## 五、风险与成本（如实）
- AI 一次性成本：7 份素材 ~400 段的概念/案例抽取 + 课件页打标 ~113 页 ≈ 数十次调用，一次落库；
- 老师成本：术语表确认 + 课程级事实确认（一次性，约 30-60 分钟）；
- 技术风险：实体对齐误判（同名不同义/异名同义）——用"AI 判一次 + 老师可合并拆分"兜；
- 组织风险：图建好后若生成链路不改（不读图），图就是摆设——所以第三期 Context Pack 必须跟上。


## 2026-08-22 状态：二期（1-5）已落地，见 DECISIONS.md 同日条目；三期（Context Pack + shift-left 自检 + 老师偏好）待二期校准后开。
