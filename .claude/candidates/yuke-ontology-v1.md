# 驭课本体 v1（讨论稿 · 2026-08-17）

> 状态：candidate，待老师逐条确认。定稿后即为系统"宪法"：
> 每条不变量都将变成写入时的强制校验（违反=拒绝写入+报错指路），不再是散落在代码里的 if。
> 思想来源：Palantir Ontology（Object/Link/Action）× 本项目 30+ 起事故的归因沉淀。

## 一、对象类型（7 类）——"系统里存在什么"

| 对象 | 主键 | 关键属性 | 现状问题（本体要治的病） |
|---|---|---|---|
| Course 课程 | courseId | 名称/总学时/每次课学时/每学时分钟/学校/教师/班级/教材 | 基本健康（strict-write 已护住） |
| **Lesson 节** | **(courseId, lessonNumber)** | 主题/章节/理论/实践学时/周次 | **全系统唯一的节次权威**。现状：节次散落 4 处副本（metadata/lessonContext/_lessonNumber/viewLessonNumber），是 8+ 起事故的共同病根 |
| Material 素材 | materialId | 文件名/类型/用途标签/文本/解析器版本/来源路径 | 已有血缘（C12），缺与 Lesson 的显式直连边 |
| Reference 参考 | refId | purpose(style/content/imageStyle)/解读/确认状态/落盘路径 | 单份制已建，作用域（课级/页级）需显式建模 |
| Artifact 产物 | artifactId | 子类型(design/ppt_outline/lecture/quiz/homework/video/report)/状态(draft→confirmed→exported)/确认时间 | 状态机存在但未强制；与 Lesson 的挂接靠猜（"取最新"） |
| PptPage 课件页 | (artifactId, pageId) | pageType/title/keyContent/imagePrompt/imagePath/layoutType | 页与节的归属靠易丢的 _lessonNumber 标签 |
| Operation 操作 | opId | action/status/发起者/时间 | 已有记录，缺前置条件声明 |

## 二、链接类型——"对象之间的关系是显式的边，不是运行时的猜测"

| 边 | 基数 | 语义 | 替代的现状猜测 |
|---|---|---|---|
| Artifact →属于→ Lesson | N:1，**必填** | 每份产物必须且只能挂一个节 | "取最新 artifact"/session ref 猜 |
| Material ↔直连↔ Lesson | N:M | 按课素材直连（第06课.md↔第6节） | 相似度检索碰运气（已部分修） |
| design →派生→ ppt_outline →派生→ lecture →派生→ quiz/homework | 1:1 链 | 阶段血缘链，上游变→下游 dirty | markDownstreamDirty 已是雏形 |
| PptPage →属于→ Artifact(ppt_outline) | N:1 | 页永远知道自己属于哪份课件 | _lessonNumber 标签（normalize 会剥） |
| Reference →作用于→ Course 或 PptPage | N:1 | 课级参考 vs 页级参考显式区分 | purpose 字段+两套查找逻辑 |

## 三、动作类型——"每个动作声明前置条件与副作用"

| 动作 | 前置条件（违反=拒绝+指路） | 副作用（显式声明） |
|---|---|---|
| generate(lesson, stage) | 上游 stage 的产物已 confirmed | 创建 Artifact(draft) 并挂接 Lesson |
| confirm(artifact) | artifact 挂接的 Lesson = 用户意图的节；pages>0；质检通过 | status→confirmed；归档；解锁下游；下游标 dirty |
| export(artifact) | artifact 存在且 pages>0（确认非前提——已拍板） | 产出文件 + 导出记录（文件页数必须=artifact 页数） |
| clear(artifact) | 用户二次确认 | 仅清 pages，**Lesson 挂接与身份保留** |
| upload(material/reference) | 类型/大小合法 | 落盘 + 血缘记录 + AI 解读（参考类） |

## 四、不变量（INV）——定稿后逐条变成写入时强制校验

- **INV1**：任何 Artifact 必须挂接一个存在的 Lesson（notebookId+lessonNumber 有效）
- **INV2**：单节 ppt_outline 页数 ≤ 40（页数爆炸哨兵——65/130/260 事故的物理防线）
- **INV3**：PptPage 的节次标签必须等于所属 outline 的节次（标签断链哨兵）
- **INV4**：confirmed 状态的 Artifact 内容不得为空（空壳确认哨兵）
- **INV5**：同 (course, lesson, type) 最多一份现役 Artifact（副本漂移哨兵）
- **INV6**：导出文件页数 = 来源 Artifact 页数（产出对账——61 页合集事故的对账线）
- **INV7**：节次信息全系统只认 Lesson 对象；任何界面显示的"第N节"必须能溯源到同一个 Lesson

## 五、三阶段整改路径（不推倒重写）

- **P1 立法（约 1 天，交付后立即做）**：本体定稿 → 写成 `src/main/v2/ontology.js`（schema + 不变量校验器）→ 挂进 db 写路径（违反不变量=拒绝写入+报错说明违反哪条）→ verify 断言从不变量自动生成一族。现有业务代码结构不动。
- **P2 执法（随日常迭代）**：新 bug 修复一律落为本体不变量（不再打局部补丁）；节次四副本逐步收敛到 Lesson 单源（读侧兼容过渡）。
- **P3 土建（Web 版立项时）**：Postgres 建表 = 本体直译（表=对象类型、外键=链接、约束/触发器=不变量、服务端事务=动作）。Web 迁移与本体落地一步完成。

## 六、预期收益（诚实量化）与边界

**能治的**：状态一致性类 bug（节次错位/静默写入/副本漂移/空壳确认/合集导出）——回看事故台账约占反复 bug 的 60-70%。变化本质：从"运行时发作→老师发现→事后归因"变为"**写入瞬间被拒绝，报错自带违反的不变量编号**"。
**测试效率**：老师的测试从"排查状态错乱"解放出来，聚焦"内容质量好不好"；另配一条全库体检命令（对存量数据跑全部 INV），交付前一键体检。
**治不了的（边界诚实）**：内容质量（雷同/空心/编造）归评测体系管；界面交互（按钮/反馈）归就地反馈铁律管。本体+评测+就地反馈，三足鼎立。
