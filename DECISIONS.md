# DECISIONS（入口）
## 2026-11-01 · v4.10.2 MoMA资料抽取独立配置
老师要求独立配置抽取并立即PR部署，沿用人工监督试运行；不宣称H15全卷完成。新增moma_model_course_context默认deepseek-v4-pro-fy，仅此用途关闭思考，6000输出预算、不重试，120秒覆盖响应正文。真实小样9.1秒、635输出tokens、推理0，名称/总学时/章节与无虚构权重检查通过。文字/讲稿/正式判官及提示词不变，33份批量未验收。不纳入工作区16000预算与自动重试修改。回滚点80ab292；部署后核查健康与设置页面。
> 2026-08-22 分层：**入口 = 仍生效准则速查 + 最近条目全文 + 历史索引**；历史全文在 `.claude/archive/decisions-2026-08-06..20.md`（只读）。新结论一律追加到本文件末尾（日期 + 标题 + 一段）。
## 仍生效准则速查（2026-08-22 整理 · 来源见索引）
1. **单一事实链**：课标→进度表→设计→课件→讲稿→测验/作业→微课→报告；每节 (notebook,type,lessonNumber) 只有一份现役（INV5 已下沉 DB 层：确认即顶旧进回收站）。
2. **课程级事实 + 知识层注入**：六条生成链路唯一入口 `knowledge-graph.service.contextInjectionText`（课程级事实 / 本节知识点 / 术语表 / 衔接链 / 禁复用开场句）；新上下文只改这一处。
3. **AI 先修老师批**：复核（确定性、零 AI）→ 可自动修项 AI 修 → 落库未确认 → 老师批；新规则默认 info 级只提醒不拦；修法能写成一句祈使指令的才进可自动修名单。
4. **静默反模式绝育**：一道题/一页/一行都取不到时抛错不落盘；空壳、"暂无…"占位文、文件名与内容不符，一律算缺陷。
5. **导出唯一出口**：所有落盘走 `export/write-safe.js`（被锁自动改名另存）；归档路径与手动导出必须调同一个导出函数（课件纯文本 PPTX、测验 md 空壳两次事故）。
6. **UI 输入**：大阶段组件里任何表格/表单一律"行级小组件 + 本地草稿 + 失焦提交"，首次写就这么写。
7. **报告 2.0**：编辑在应用内版式预览上做（写回 DB），导出 HTML/Word/PDF 同源、只读；系统汇编的数字锁定不可手改。
8. **改 prompt 走五步实验**（prompt-experiment skill）；改 endpoint/模型走 H15 重考。
9. **真实路径验证**（H9）：mock 过了不算；副本库 + 真实 API 或老师真机；preload/主进程改动必须完整重启才生效。
10. **MSIX 双世界**：读真实库只走 UNC `//localhost/c$/...` 只读；应用运行中绝不写老师的库；课程库磁盘文件是单向副本可写。
11. **门禁只加不删**（H4）：每条已修反馈转断言；当前 canvas 494+ 断言、integration 314、export-content 32、contracts 35。
12. **报告口径**：不说"全部完成/已就绪"，说"做了 X / 用 Y 验了 / 还可能在 Z 翻车"。
## 2026-11-02 职教配图统一修正（老师授权）
- 复现：重排任务1574共15页，返回14个提示词、P3代码图；前端仍计15张并留旧词。程序问题已用隔离测试复现。
- 采用统一代码图/AI图/待修订分类，缺页清旧词；逐页显示本页内容、锚点与来源、适用课次、直接取材或联想，老师填写教学对应说明后确认。确认随稿件/来源变动失效；不把词匹配当科学正确。
- 本次跨前后端共同修正属于老师明确授权范围，不进行无关模块重构。skill为 vocational-visual-review，仓库与本机安装副本同源。未改prompt、端点或人工标准；不宣称图片专业质量通过，不自动确认课程。
- 新核对页面：代码图渲染失败直接报错；供应商拒绝核对后的提示词不再用默认场景重试。老任务兼容边界、测试与操作说明见 docs/visual-review-20261102.md。
## 历史条目索引（全文见归档文件）
- 2026-08-21（「AI先修老师批」一次做全）②复核→修复→重检闭环落地
- 2026-08-21（第3批复制·测验/作业四段式）批量+复核+AI修复+导出全套落地
- 2026-08-21（"不能批量生产"）根因=修复稿待批状态 + 就地放行按钮
- 2026-08-21（第3批收官·微课环节四段式）预览/精修/批量输出补齐
- 2026-08-21（"预览在哪里看，在哪里去修"）复核→精修闭环：预览/不满意都带老师去修
- 2026-08-21（"报告进不了如何操作"）真实缺口=作业9节未确认；报告卡片缺口文案单一真相源化
- 2026-08-21（"点击不了全部确认"）确认与跳转解绑 + 四环节接通进入下一环节
- 2026-08-21（"该提醒哪个环节去修复"）跨环节阻塞：合同报错人话化 + 一键带过去
- 2026-08-21（实施报告环节·第一轮）填不了+前5阶段文案 修复；报告2.0方案待拍板
- 2026-08-21（报告 2.0 一次做全）课程成果档案 + 互动 HTML + 三格式 + AI 精修
- 2026-08-21（老师建议）实施数据可上传截图/文本证据，汇总进报告
- 2026-08-21（"不是应该自动保存在之前存储的目录中吗"）报告导出默认落课程库
- 2026-08-21（PDF 导出 ERR_INVALID_URL -300）大 HTML 不走 data: URL
- 2026-08-21（课程库前三目录落地 + 全链路二次审计）
- 2026-08-21（本体 v2 六设定点·老师拍板）
- 2026-08-21（本体 v2 一期·开工落地）素材标注 / 术语表 / 课程级事实 / INV8 单点注入
- 2026-08-21 · 章节骨架表"学时改变不了 / 可编辑但延时"——同病根第 3 处（MaterialStage）
- 2026-08-22 · 知识层面板：确认后要有"下一步"提醒（老师问「标注是 AI 做的吗 / 确认后是不是该提醒进下一环节」）
- 2026-08-22 · 导出"覆盖原来目录下的文件失败"（EBUSY）→ 导出落盘统一出口 write-safe，被锁自动改名另存
- 2026-08-22 · 本体 v2 二期落地（老师拍板：1-5 全做；路 B 不重跑设计）
- 2026-08-22 · 课件面板"两组 10 节"——同节教学设计确认即顶旧（INV5 执法端）
- 2026-08-22 · "课件漏了知识点，老师怎么在精修里改"——INV9 的 AI 修复端闭环
- 2026-08-22 · "第4节补漏后还是显示 AI 补漏"——覆盖命中的归一层错误 + 非幂等
- 2026-08-22 · "第8/9节配图没生成"——只读对账 + 批量配图三重保护
- 2026-08-22 · 在线测验归档输出 .md 且是 185 字节空壳——三个 bug 叠在一起
- 2026-08-22 · 报告 2.0「版式预览·就地编辑」——HTML 先出 → 在版式上改 → 保存刷新 → 再出 Word/PDF
- 2026-08-22 · 《整洁代码之道》10 节深度审计结论 + 三期第一批落地
- 2026-08-22 · 三期 #5/#7 落地 + DECISIONS 分层（老师拍板：余项顺序同意；瘦身从 DECISIONS 分层 + V2App 拆分开始）
- 2026-08-22 · v4.7.0 发版记录（正式可用版 · 老师拍板不等真机先出包）
- 2026-08-22 · 《驭课-技术框架与方法论复盘》成文（老师要求的讨论前置材料）
- 2026-08-22 · 《星星之火 可以燎原》HTML 汇报稿上线 https://115.190.155.2/yuke2006/
- 2026-08-22（晚）· 汇报稿 v2 上线（真实交付物实拍 + 燎原片头 + 纸老虎 5 页）+ 一个真缺陷
- 2026-08-23 · 老师重测计划前的三件准备 + 夜跑为何停了 18 天
- 2026-08-23 · 老师拍板：生产版转 Web（安装包不利于潜在客户测试）→ Phase-11 立项
- 2026-08-23 · Web 版四项拍板（老师原话定稿）+ W0 骨架跑通
- 2026-08-23 · W1 开工：Web 版出图能力接通（playwright 替身 + 中文字体方案）
- 2026-08-23 · 17 天未提交的工作一次性入库并推送 Gitee（部署前置）
- 2026-08-24 · 安全事件：yukeagent 仓库曾处于公开状态——key 按已泄露处理
- 2026-08-24 · Web 版正式上线 https://115.190.155.2/yuke/（W0+W1 骨架投产）
- 2026-08-24 · 老师三项拍板落地：管理面 + 夜跑服务器化 + 升级原则
- 2026-08-24 · P1 落地：环节级 AI 账单（参照《智能体上下文效率》讲稿的"成本与质量一起评测"）
- 2026-08-24 · AI Engineering 上线检查审计 + 老师拍板测试后修复 7 项
- 2026-08-25 · CCF OPC 赛道申报（按官方模板）+ 商业数据口径统一
- 2026-08-25 · F13「AI 补漏/对齐无法执行」根因与修复
- 2026-08-25 · F14「精修单页配图生成失败」——方舟内容预审组合误判 + 三层兜底
- 2026-08-25 · F15「32节AI修复执行不完」——三条质检误报凑成死循环
- 2026-08-25 · F16「浮标说已解锁、点了报前置产物缺失」——两套解锁标准打架
- 2026-08-25 · F17「批量中离开再回来，又开始重新生成」——前端批量循环无生命周期管理
- 2026-08-25 · F18「只有3节有课后作业」——批量执行层不认结构表作业列
- 2026-08-27（AI Engineering 新课实测第一轮）F36/F37/F38 三连修
- 2026-08-27 · 任务④使用安装手册上线（公网可开）+ B1 一并部署
- 2026-08-27 · B2-B8 全线开工完成（老师拍板 B1-B8 开工、B9/B10 冻结、夜跑暂停）
- 2026-08-27 · F34 electron API 依赖全仓排查（老师指令：其他环节是否也要换掉 electron 提取法）
- 2026-08-26 · F19 微课环节重构（老师 7 条拍板"一次性改完"）
- 2026-08-26 · F20+F21 微课批量后续两修
- 2026-08-26 · F22 微课 AI 修复空转——修复层没跟质检层同口径
- 2026-08-26 · F23+F24 视频生成提示词重排 + AI 平台甄别（老师拍板）
- 2026-08-26 · F27 素材工作区三死按钮 + 课程库 zip 整包下载（台账 F6 兑现）
- 2026-08-26 · F28 在线报告页可直接填写保存（老师连续两问的终解）
- 2026-08-26 · 老师六项任务：①②⑥完成，③④⑤方案待拍板
- 2026-08-26 · 任务⑤ yuke2006 互动动画增强（已完成待老师上传）
- 2026-08-26 · B1 完成 + 一次流程违规记录
- 2026-08-26 · Windows-MCP 扩展启动失败的根因与现状
- 2026-08-06 · 建课弹窗"打不了字"的真实根因是**层级**，不是 readOnly、不是 type=number
- 2026-08-06 · "脚本给 input.value 赋值"不算 UI 测试；必须发真实鼠标键盘事件
- 2026-08-06 · 348 条断言测的是"数据正确性"，测不到老师实际会撞的"交互可用性"
- 2026-08-06 · 界面必须显示构建时间戳
- 2026-08-06 · 锚定校验升级为「硬门槛」（老师拍板）
- 2026-08-06 · 「空白」和「0」不是一回事
- 2026-08-06 · 素材里有结构表就直接用表，不许 AI 代笔
- 2026-08-06 · 真病根：建课上传的素材在**存储层**被静默丢弃
- 2026-08-06 · window.alert 会冻结渲染进程——关键路径上禁用
- 2026-08-06 · 「确认」从来没有真正解锁下一阶段
- 2026-08-06 · 开发版和安装版在读两个不同的数据库（诊断失真的元凶）
- 2026-08-06 · 教学设计阶段：批量前拆掉的三颗地雷
- 2026-08-06 · `db.method ? db.method() : 兜底` —— 把 bug 变成"静默的正常"
- 2026-08-06 · 面板只在挂载时查询 → 批量跑完看到的是旧结果
- 2026-08-06 · 讲稿字数：由教学设计的环节时长推导，不由 PPT 页数或常数决定
- 2026-08-06 · H14 清扫：prompt 示例值 = 会被抄进产物的默认值
- 2026-08-06 · 讲稿"拼凑感"的机械来源：输入信息量不够，不是 prompt 措辞问题
- 2026-08-06 · 工具教训：跨 shell 传 JS 模板字符串必然被吃掉
- 2026-08-06 · 教材支撑度审计（方案 A）：机器可以找，但不能自己决定用
- 2026-08-06 · 工具教训：断言不能匹配到自己的说明文字
- 2026-08-07 · 联网检索：用现有 ARK key 即可，接口事实由真实请求探明
- 2026-08-07 · `resize: horizontal` 是对老师的陷阱：拖窄后手柄一起消失，不可恢复
- 2026-08-07 · 教师备课空间（A）：坏的不是存储，是消费
- 2026-08-07 · 中文分词：长度阈值不能照搬英文直觉（支撑度恒为 0% 的真因）
- 2026-08-07 · 三段式布局（C）：顺序即工作流顺序
- 2026-08-07 · 工具教训：断言正则要考虑"属性名互为后缀"
- 2026-08-07 · 产出数量由老师的结构表决定，不由节次数决定
- 2026-08-07 · xlsx 读取器两个静默数据损坏（老师一句话牵出来的）
- 2026-08-07 · Kimi 审计第一梯队（止血五项）执行结果
- 2026-08-07 · 单位声明已注入三个生成器
- 2026-08-07 · 课程骨架（一等产物）：看图确认，改素材不改骨架
- 2026-08-07 · B 项收官：素材库铺满全部按节阶段 + 一次作用域事故
- 2026-08-07 · D 项收官：报告五段式 + 实施数据是"教学效果"唯一合法来源
- 2026-08-07 · 断言自伤第四例：剥除模式与实文不一致
- 2026-08-08 · 建课模块删除，全部并入 ⓪ 备课空间（老师拍板）
- 2026-08-08 · 画布式备课空间：方案A（整页都是投放区）+ 课程库档案柜
- 2026-08-08 · 确认即归档：每阶段点"确认"，成品自动落进课程工作目录
- 2026-08-08 · 第二轮试测三条反馈的根因与修法
- 2026-08-08 · 第三轮试测（教学设计阶段）五条反馈的处理
- 2026-08-08 · 第四轮试测（教学课件阶段）五条反馈的处理
- 2026-08-08 · 参考注入的真相核查 + 版面顺序（老师问询引出）
- 2026-08-08 · 链接识别清单（老师拍板：勾选抓取，不全抓）
- 2026-08-08 · 素材池"看不到加载了哪些文件"的根因
- 2026-08-08 · 素材优先级铁序：备课空间池内 → 本地上传 → 互联网抓取（老师拍板）
- 2026-08-08 · 参考解读的正流程定稿（老师拍板）+ 风格参考单份制
- 2026-08-08 · 挤压病第三例（链接清单复选框）+ 扫描截断修正
- 2026-08-08 · 参考步骤的"完成"判据澄清 + 旧条目重新解读断流修复
- 2026-08-08 · 参考借鉴③区的「AI 规划页面」按钮删除（老师拍板）
- 2026-08-08 · 教学课件第六轮反馈：预览串节根因 + 三条机制澄清
- 2026-08-08 · 版式模式开关（老师拍板）+ 方案A按节配图
- 2026-08-08 · "预览第5节出现第2节"排查结论：存储无串节，是"全部"视图连续滚动
- 2026-08-08 · 「预览串节」真凶落定 + 批量进度条诚实化
- 2026-08-08 · 重大事故：聚合页写回污染（第3节89页 / 导出163页"配图消失"）
- 2026-08-08 · 第3节重试连败根因：门禁与自修复工具"双标"
- 2026-08-08 · 第七轮五条反馈：跳转语义定稿 / 参考持久化 / 课件归档
- 2026-08-08 · prompt 实验（采纳）：教学课件页数由内容决定（反模板化第一枪）
- 2026-08-08 · 跨节配图串图（第2节顶着第1节的图）：三缺口咬合事故
- 2026-08-09 · Sprint C 立项：从"修点"转向"修机制"（老师拍板暂停测试）
- 2026-08-09 · Sprint C 三项拍板（老师批准）
- 2026-08-09 · C1 素材接入首版被读数否决（负结论，值钱）
- 2026-08-10 · C1 采纳（三变体两轮 + 同卷教训 + 真库正向验证）
- 2026-08-10 · C2 失效事件总线落地（审计 G-2 闭口）
- 2026-08-10 · C3 落地：节次上下文跨阶段 + 测验默认节三级回退
- 2026-08-10 · C4 落地：Markdown 课次表进骨架提取器
- 2026-08-10 · C5 落地：学校预设两 bug 的真相与 E2E 看守
- 2026-08-10 · C6-C9 落地（止血层收官）
- 2026-08-10 · C10-C13 根治层落地（Sprint C 收官）
- 2026-08-10 · 第三轮反馈 #11/#12 + 「Notebook not found」+ 数据库层性能病根
- 2026-08-10 · C15 采纳：课件页面叙事化（反模板化第二枪）
- 2026-08-10（晚）第6节PPTX反馈：keyContent 三层截断契约事故 + 页面收敛 + 写路径延迟
- 2026-08-10（深夜）C14 落地：讲稿自动挂素材池 + Graph 按课直连边
- 2026-08-10（续）⑧区确认/导出收口：三个确定性缺陷 + 保存/确认双按钮定性
- 2026-08-10（续2）「保存本节」按钮删除 + 挖出键名失配沉默 bug
- 2026-08-10（三问审计）课件复审 + 讲稿顺序失配 + 方法论成文
- 2026-08-10（四问审计）4份归档课件全面审查结论
- 2026-08-10（图生图开工）参考图真模仿接入完成（老师批准）
- 2026-08-10（抓取失败反馈）osnews 链接抓取失败 = 瞬时网络波动，加自动重试
- 2026-08-10（单页配图两bug）表格页提示词被无视 + 生成后跳回第1页
- 2026-08-11（"没有生成配图"反馈）真相：图已生成，table 版式没有图位
- 2026-08-11（讲稿硬拦误报）挖出五月哑弹：骨架字段双错位，讲稿从未真正吃到课件
- 2026-08-11（页级参考图）方案A落地：参考图作用域分层
- 2026-08-11（页级参考"没生效"反馈）取证结论 + 参考回执落地
- 2026-08-11（P8"还是全局风格"反馈）定性：符合设计 + 双入口混淆收敛
- 2026-08-11（版式遮罩+参考增强）老师拍板方案A渐变遮罩 + 文图双注入，已落地
- 2026-08-12（复核少一节反馈）取证：库内5节全健在，复核面板旧快照 + 时序缝加固
- 2026-08-12（"渐变遮罩没生效"反馈）根因：合成 slide 是烘焙缓存 + 重新合成入口落地
- 2026-08-12（配图梯度反馈）取证结论：不是功能衰减，是"这批课件还没跑批量配图 + 旧存量图回贴"
- 2026-08-12（工作流终排）顶栏工作台解散，版面顺序=工作流顺序
- 2026-08-12（配图完成后两反馈）渐变漏层补齐 + 配图跨节重复定性
- 2026-08-14（"这是重新生成的状态吗"）状态解读 + 清空丢身份 bug 修复
- 2026-08-14（配图雷同处理）反雷同实验：变量A采纳 + 变量C装载验证中
- 2026-08-14（补录）反雷同实验终判：A+C 组合采纳
- 2026-08-14（"没有进度和完成提醒"）就地反馈补齐——#12 同型病第N次，规则升级
- 2026-08-14（MEMORY ENGINE 泄漏反馈）图生图风格/内容隔离
- 2026-08-14（泄漏复发反馈）判定：老师测试构建早于隔离指令 + 硬开关落地
- 2026-08-14/16（页数爆炸事故）确认边界洞封堵 + 数据修复完成
- 2026-08-16（交付前冲刺）"导出仍失败"终局根治：节次单一真相源
- 2026-08-17（"为什么覆盖78页"）覆盖警告按节化 + 风格模式建议
- 2026-08-17（"确认了仍拦导出"）双保险终修：当前页定节 + 未确认门禁降级
- 2026-08-17（架构讨论）Ontology 三问定调 + 《驭课本体 v1》讨论稿产出
- 2026-08-18（"p1,p2马上开工"）本体立法 P1 落地 + P2 执法规则生效
- 2026-08-18（第4节烟囱测试·讲稿环节三连反馈）读骨架断链 + 确认跳走 + 输入卡顿
- 2026-08-18（第4节全链路产物审计）课件+讲稿双审计结论 + 反编造第二战场
- 2026-08-18（审计三层整改按序落地）质检断言 + 反编造实验采纳 + 引用Link对象化
- 2026-08-18（审计错判更正）30/45/25 考核权重不是编造——在教学设计结构化字段里
- 2026-08-18（微课环节按节链接）"没有每节课的链接"三处断线接通
- 2026-08-18（微课精修）"应该是word文档 + AI助手讨论修改 + 确认输出"落地
- 2026-08-20（广纺织9节批量）"批量配图要一节一节点" → 全部节补缺配图
- 2026-08-20（INV2 真机现行案）批量配图保存把 112 页聚合写单节——宪法首次立功 + 根治
- 2026-08-20（二次弹窗深挖）"借车落盘"事故：闸门拦盘但内存缓存被改脏
- 2026-08-20（"输出了纯文本课件+每节两份"）导出/归档双路径合流根修
- 2026-08-20（存放位置矫正+文件归位）老师拍板：根改回 Documents\驭课课程
- 2026-08-20（讲稿批量三衔接）预览刷新 + 批量输出入口 + 归档补漏
- 2026-08-20（第3批·讲稿四段式开工完成）②批量复核接真质检 + 口播统计bug修复
- 2026-08-20（9节课件+讲稿全量对照审计）三大结构性靶点定位
- 2026-08-20（靶1采纳）页级结构契约统一：formal 五段重写退役
- 2026-08-20（靶2/靶3 完成）空话兜底绝育 + 下节预告注入 + 考核统一待老师
---
- 2026-08-29（F84）批量「将产出」数量不是算错，是数字来源不透明
- 2026-08-29（F85）「有素材但没有结构表」是个静默中间态
- 2026-08-29（F86）长请求被网络路径掐断——静默期超过 NAT 空闲超时
- 2026-08-29（F87）报告版式预览"跳到驭课页面"——srcDoc iframe 的 baseURI 陷阱
- 2026-08-29（F88）实施数据"填了没存"——F74 治过的病在报告阶段复发
- 2026-08-29（F89）报告审核两问：缺节次是汇编砍的，裂图是桌面协议泄漏到 Web
- 2026-08-29（F90）服务端已修好但老师仍看到旧页——/report-live 缺缓存头
- 2026-08-29（F91）交付核查：考核权重要分两层，不能一刀切
- 2026-08-29（F92）讲稿表头学时错 —— 同一 bug 在第三条链路复发
- 2026-08-29（F93）学校名三种写法并存 —— 新增身份统一通道
- 2026-08-29（F94）配图清理通道 + 安装手册按新功能更新
- 2026-08-29（F95）手册截图泄露管理员账号与服务器路径（严重）
- 2026-08-29（F96）手册升级为培训手册 + 截图脱敏改用填白
- 2026-08-29（F97）报告 HTML 泄露服务器路径（23 处）
- 2026-09-04（蒸馏：课程开发智能体 Web 端 skill + 四类知识文件的逻辑关系 + 三处腐化清理）→ .claude/archive/decisions-2026-09-04.md
- 2026-09-04（F99 老师批四项挂账全修 + 全局铁律加第 5 条）→ .claude/archive/decisions-2026-09-04.md
- 2026-09-06 · F100 学校端试用反馈 2/3：建课重复且删不掉 + 备课空间锁死直落进度表 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · v4.8 第二轮四项拍板（Baggio） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · F101 第①批「三栏归位」落地（学校端反馈 4 + Codex P2-1/P2-2/P2-3） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · F101b 老师看图后的三点建议（右列下沉 / 左栏收窄 / Anthropic 风） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · F102 第②批「失效传播 + 目标直达」落地（老师反馈 5 + Codex P1-1） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · F103 第③批「可信度回执」落地（Codex P0-1 / P0-2 / P0-3 / P1-4） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · F104 第④批「导入替代生成 + 通用重试策略」落地（老师拍板 C 方案 + Codex P1-2） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · 拍板：平台基线默认开，部署后夜跑开/关各跑一轮对照 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · 线上事故：夜跑脚本被改出语法错误，本机门禁全绿照样上线 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · 首轮对照晨报复核：C1-c 🔴 是考卷写错，不是产品失败 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · 对照第一轮（基线开，bbcc937）：C1-c 过，C1-d 0 秒挂——又是考卷传参 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · 历史取证：C1-c 从 8 月 27 日考卷上线起连续 10 晚 🔴，全是考卷传参错 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · 基线对照结论：维持默认开 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · 真测发现：课件参考区贴链接从来没通过过（形状错读） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-06 · F107 带数据页面真点门禁（老师拍板「真测试进入带数据的页面」） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 发版 v4.8.0（Web 生产版） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 讲解稿改错了稿：线上 yuke2006 的源是 reports/讲解稿-2026-09-03/，不是桌面 deck/ → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 外审（Meta 负责人「元」）结论 + 改版五项拍板（Baggio）+ 冻结新功能 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 批 1「账本」落地（本机全绿，待部署 + 切换） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 批 2「任务台」落地（本机全绿，待部署 + 装 Worker 单元） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 线上事故：批量讲稿 401「接口鉴权失败」——根因是修改器与静态门禁都漏了可选链调用 → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 批 3「所有长通道进任务台 + 目标直达搬进账本」落地（本机全绿，待部署） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 批 4a「按节工作台」落地（本机两道真点门禁全绿，待部署） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-07 · 批 4b「各环节内核清理」+ 批 5「账号」落地（本机全绿，待部署） → .claude/archive/decisions-2026-09-06..07.md
- 2026-09-08 · 学校预设加「删除」按钮（4b 同类内核清理） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 任务浮标：按节工作台里藏起，旧壳保留且不再"一错永停" → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 「拆开 → 并行 → 合并」策略拍板：A + B 开工，C 与端点换代未拍 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · A+B 落地：批量与目标直达按节并行、语境档案分文件并行合并 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 老师实测三条（Web 外壳） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 课件「参考借鉴」搬到「课程 → 课件参考」（老师选①） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 配图风格「上传参考图」没反应 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 课件参考「历史记录为 0」：参考清单一变就单独落库 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 推理档位按用途路由（老师拍板：抽取类用不到推理） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 参考图先缩再传 + 完成提示按视图指路 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 向量检索开工：素材段落向量索引 + 「关键词 + 向量」混合检索 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 讲稿草稿并行版（C 类实验 · 开关，默认关） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 向量接口线上探测通过 + 参考解读慢的可见性 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 按节批量「一节一张单」（老师问「批量还在跑，刷新会受影响吗」→ 会 → 拍板改） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 「批量课件为什么这么慢」的实地排查结论 + 开跑前校验 → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 来源权重设计拍板（讨论稿：.claude/candidates/2026-09-08-来源权重设计.md） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 来源契约落地（第 1、2 步：证据包装配 + 审计账单 + 标黄） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 来源契约第 3–5 步 + 批量体验四小件（老师「现在就全部开工」） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 「刷新后延迟严重 / 空态长等」根因与修法（老师上线 cf82066 后反馈） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 配图取材改「本课视觉世界」优先（老师拍板；讨论稿 .claude/candidates/2026-09-08-配图取材按课程世界.md） → .claude/archive/decisions-2026-09-08.md
- 2026-09-08 · 配图取材「本课视觉世界」落地（老师三条拍板：自动判 / 抽象页只许本课世界内类比 / 锚点库老师可编辑） → .claude/archive/decisions-2026-09-08.md
- 2026-09-09 · 商用前总结落盘 + 对外两站改版方案（待拍板） → .claude/archive/decisions-2026-09-09.md
- 2026-09-09 · 安装手册重写（v4.8 按节工作台口径） → .claude/archive/decisions-2026-09-09.md
- 2026-09-09 · 讲解稿改版落地（八幕 · 老师七条拍板后开工） → .claude/archive/decisions-2026-09-09.md
- 2026-09-09 · 帮助中心更新到 v4.8 按节工作台口径 → .claude/archive/decisions-2026-09-09.md
- 2026-09-09 · 内容素材参考提升为课程级事实源（老师：课件参考里确认的 4 条链接，讲稿读不到） → .claude/archive/decisions-2026-09-09.md
- 2026-09-10 · 报价与毛利测算（讨论稿，未拍板；含 09-11 口径再纠正与订阅价格表定稿） → .claude/archive/decisions-2026-09-10.md
- 2026-09-11 · 商用计量改造拍板：学校额度池 + 按节 Credit + 配图公平使用 + 学校用量汇总 + 学校管理员自助页 → .claude/archive/decisions-2026-09-11.md
- 2026-09-13 · 《学校开户操作手册》v1（第一种订阅 / 第二种独立部署 / 第三部分 MoMA 接入） → .claude/archive/decisions-2026-09-13.md
- 2026-09-13 · 夜跑重定位：仪器/产品分报 + 缺陷积攒台账 + 达阈值自动出修复批次（无效即删） → .claude/archive/decisions-2026-09-13.md
- 2026-09-14 · 管理员账号控制台一期：IP / tokens / 失败 按账号看（老师四项拍板 + H8 依赖批准） → .claude/archive/decisions-2026-09-14.md
- 2026-09-15 · 学生端方案讨论稿（未拍板、未开工） → .claude/archive/decisions-2026-09-15.md
- 2026-09-15 · 晨报判读（桌面夜跑 09-10 → 09-14 四晚 + 服务器台账口径） → .claude/archive/decisions-2026-09-15.md
- 2026-09-19 · 线上事故：作业台停摆约 3 小时（老师反馈"一节课的语境提炼 225 秒还在转"） → .claude/archive/decisions-2026-09-19.md
- 2026-09-19 · 嵌入窗口：短段只在"算向量"这一层合并（老师："现在就修复第 4 点"） → .claude/archive/decisions-2026-09-19.md
- 2026-09-19 · 视频教程立项（老师四项拍板） → .claude/archive/decisions-2026-09-19.md
- 2026-09-19 · 退出登录入口（老师：打开地址直接进管理员页，回不到邀请码登录页） → .claude/archive/decisions-2026-09-19.md
- 2026-09-20 · 视频教程改为 Claude 自动录屏（老师五项拍板） → .claude/archive/decisions-2026-09-20.md
- 2026-09-20 · 视频教程第 01–03 集实录完成：真实流程与分镜稿 v1 的四处出入（已改稿） → .claude/archive/decisions-2026-09-20.md
- 2026-09-20 · 录屏实测：批量生成"关掉页面任务还在跑"只对已登记的任务成立（待老师拍板：改产品还是改解说） → .claude/archive/decisions-2026-09-20.md
- 2026-09-20 · 批量断裂查实并修复（老师拍板：录屏中的 bug 逐条记台账；批量配图断裂先修再重录） → .claude/archive/decisions-2026-09-20.md
- 2026-09-21 · 视频教程后续工序（老师拍板的顺序，跨会话照此执行） → .claude/archive/decisions-2026-09-21.md
- 2026-09-22 · 视频教程第 01–10 集录屏素材收尾（第 00 集尚未开始） → .claude/archive/decisions-2026-09-22.md
- 2026-09-22 · 教程上线前先修的两条（老师拍板：修完、过门禁、部署，再做第 00 集） → .claude/archive/decisions-2026-09-22.md
- 2026-09-22 · 视频教程后期流程定型：老师真声 → 语音对齐 → 画面按声音重排（第 00 集已跑通） → .claude/archive/decisions-2026-09-22.md
- 2026-09-22 · 第 00 集已在 B 站发布；后续三线并行（老师安排） → .claude/archive/decisions-2026-09-22.md
## 最近条目（全文）
历史条目（2026-09-23至26）原文已迁至[归档](.claude/archive/decisions-2026-09-23-26.md)。
## 2026-09-27—28 历史全文
上述日期的C4、托管化、讲解稿及教学模式决定原文完整移至 [.claude/archive/decisions-2026-09-27-28.md](.claude/archive/decisions-2026-09-27-28.md)，已批准事项继续有效。
## 2026-09-29 教学设计复核误报「5段用时合计 120 分钟，与总时长(2节×40/45)不符」
- **根因**：交付门禁 `checkPhaseSum` 把每学时分钟数写死为 40/45（H14 违规），FDE 课 1 学时 = 60 分钟 → 2×60=120 必被判 block。
- **修复**：`checkPhaseSum(design, where, { minutesPerHour })` 有课程配置时按老师填的分钟数精确核对；批量复核从 notebook.minutesPerHour 接入，checkBundle 支持 bundle.minutesPerHour；无配置的旧调用方才回落历史 40/45（广纺织 40 分钟行为不变）。
- 顺修：设计生成后状态栏「0 字目标 · 5 段教学法」——读了不存在的 d.objective，改为按 teachingObjectives 计条数、按实际环节数显示「N 个教学环节」。
- 断言：verify-workflow-integration-v8 新增 3 条（60 分钟配置通过 / 40 分钟配置抓错 / 批量复核接线）；verify:gate EXIT=0。
- 未改：「篇名与进度表不一致」是真实信号——FDE 课进度表的篇名列来自课件 md 的二级标题（课程概述/学情分析/…/教学重点与难点），需老师在进度表里改篇名或清空。
## 2026-09-29 课件参考没确认完课件就开工 + 大 PPT 参考上传失败（老师实测两缺陷）
- **缺陷 1 根因**（与 09-28 五段法同类）：前后端十几处 `|| 'gnfz'` 兜底 → 所有学校默认广纺织标准版式（不需参考）；三类齐检查只在浏览器（pptBatchPreflight / 单节按钮 / V2App 批量各自写一份），服务器端一节一张单、批量运行单（#885）、目标直达都不查；目标直达铺课件写死空参考并自动确认。
- **判定**：`shared/teaching-mode` 新增 `defaultPptStyleMode`（广纺织 gnfz / 其它 reference）、`resolvePptStyleMode`（老师显式选择优先，否则按判定）、`pptStyleModePatch`（写库规则）。渲染端不 import shared：课件 bundle 带回 `styleMode / styleModeDefault / styleModeExplicit`，前端统一 `pptStyleModeOf`。
- **存量**：查实 F61（08-27）起 savePptStage/confirmPptStage 会把前端默认值 'gnfz' 随整页保存写进 `wf.pptStyleMode`——库里的 gnfz 分不清是老师选的还是默认写的。处理：不改库，读时识别——新增 `wf.pptStyleModeExplicit`（老师点切换即经 v2:savePptReferences 落库并打标）；**无标记的 gnfz 视为默认写入，按判定走**（FDE 课 → reference；广纺织仍 gnfz，逐字不变）；库里 'reference' 一律照旧生效（改动前默认是 gnfz，出现 reference 只可能是老师点过）。代价：非广纺织老师若 09-29 前**真的**选过广纺织版式，会被翻回 reference，需再点一次（点完即带 explicit，此后不再翻）。
- **闸门位置（单一）**：`src/main/services/ppt-reference-gate.service.js · checkPptReferenceGate`，接在 **v2:generatePptPlan 建 AI 客户端之前**（单节 / 一节一张单 / 批量运行单 / 目标直达四条路都必经）；reference 模式三类（风格参考 / 内容素材 / 配图风格，只认已确认）缺任一 → `{success:false, code:'PPT_REFS_MISSING', noRetry}`，不调 AI、不扣费（Credit 占用随失败释放）。模式与参考**以库为准**，页面 payload 的参考只在库里从未存过参考清单时兼容；gnfz 不注入风格参考（原规则）。附加入口：batchRunStart（不登记运行单）、v2:batchRun 开跑前（事件 finished·blocked 写缺项）、一节一张单（拦截→noRetry）、目标直达课件阶段（停下、步骤带 missing、不铺讲稿；铺路预检弹窗先给 ⚠ 提示；参考/模板/配图风格读库）。前端批量预检与单节按钮改问只读通道 `v2:pptReferenceGate`，三处自写规则删除。
- **缺陷 2 根因**：PptStage.onUploadRef 整文件 `reduce(String.fromCharCode)` 拼串再 btoa 塞 /api/ipc（O(n²) 卡浏览器 + 1.33 倍膨胀撞 50MB 上限）。修：改走 `file-ingest.readFileToText`（≤20MB FileReader 一次转码；>20MB 流式 /api/upload，200MB 上限）；保留 8000 字截断与 `_scanText` 全文扫链接；上传中 `_refUploading` 提示，失败原话。同类一并收口：DesignStage / LectureChatPanel（4 处）/ LectureStage（4 处）/ V2App 教案 docx 改走 readFileToText（maxChars 沿用解析器旧默认 5000/8000）；ImportReplace 取料改用新导出 `fileToParserPayload`；PptStage 页级参考图拼串改用同文件 FileReader（产物相同）。全渲染端整文件转码只剩 file-ingest + 3 处图片白名单（参考图压缩兜底 / 报告实证图 / 封面图）。
- **断言**：新增 `scripts/verify-ppt-reference-gate.js`（64 条，进 verify:gate，另设 `npm run verify:ppt-reference-gate`；含关闸变异自测：去掉拦截即 4 条挂）；改口 verify-batch-step（+1 条闸门 noRetry）、verify-workspace-canvas-v1（B12 / F61 / 问2 的源码正则改为新写法）、verify-ui-shell-v49（预检签名）。ipc-map / verify-matrix 由 gen-knowledge-maps 重生成。
- **门禁**：build:web 后 Git Bash `npm run verify:gate` → EXIT=0（ui-shell 45/0、ui-seeded 40/0）。`npm run verify:ui` 14/19，失败 5 条全在建课弹窗 / UITEST 清理（旧脚本，未触及）。
- **仍可能翻车**：真 Worker + 真 Postgres + 真浏览器未跑；老师点完「确认为正式参考」立刻点生成时，参考落库（异步）与生成读库存在毫秒级竞态（理论上会误拦一次，重点即过）；v2:pptCoverageFix / regeneratePptPage（改已有课件）不经闸门；非广纺织存量已生成的广纺织版式课件需老师确认参考后重新生成；DesignStage/LectureStage 的 docx 导入仍按解析器 5000 字截断（既有行为，未改）。
## 2026-09-29 课程会话重构（一门课 = 一个托管会话）——老师拍板
- 方案：`.claude/candidates/2026-09-29-课程会话重构方案.md`；顺序 A（已提交 9f62299）→ B（三屏试点）→ C（学校规范包）→ D（偏好记忆 + 一句话引导），全部做完再统一推送与部署。
- 10 项细节全部按推荐：①样章默认不配图（可勾选）；②每件重做上限 3；③验收第一版不接 L3；④各批跨文件改动按方案清单批准（H6 例外）；⑤非广纺课程课件导出主题按规范包定，不再强制 gft_standard；⑥进度表缺学时不再 `|| 2` 兜底，改显式提示；⑦作业题数不再写死 4，从进度表读、缺则问；⑧FDE 课试点，B4 验收通过后新课才默认进课程会话；⑨界面验证以网页版 Playwright 真点门禁为准，Electron verify:ui 不再作门禁；⑩桌面版不提供课程会话。
- **老师追加：把桌面版的内容全部删除**（Electron 打包/入口/桌面专属脚本与文档）。src/main 业务代码经 electron-shim 供 Web 服务复用，不属于"桌面版内容"，保留。具体边界见后续记录。
## 2026-09-29 桌面版删除——老师拍板（按推荐）
- 清单：`.claude/candidates/2026-09-29-桌面版删除清单.md`。
- ①删除 scripts/e2e/verify-ui-inputs.js（H4 批准）；verify-boot-hardening.js 改写为 Web 启动硬化检查（不删门禁位）。②卸载 electron / electron-builder（H8 批准），第 3 批做，先加宿主适配层。③JSON 账本（db-simple.js）本次不删，单独立项。④createWindow 缩成最小隐藏广播窗口（带 preload、不加载 URL），保住 v2:invalidate SSE 推送。
- 批次：1 文件级 → 2 index.js 精简 → 3 卸 electron；4 JSON 账本另立项；5（可选）renderer 桌面分支后议。第 1 批在 B1 合入后开工，避免 package.json 冲突。
## 2026-09-29 课程会话重构 B1 落地：会话账本 + 状态机（纯后端，无 UI、无 AI）
- **表**：`course_flows`（方案 §2.1 共 19 列，rev 乐观锁每写 +1）+ 部分唯一索引 `course_flows_live`（done/abandoned 之外一课一行）；`run_events.flow_id` + `run_events_flow`。全部 IF NOT EXISTS，已上线库启动时 ensureSchema 自动补（门禁验过"老库删列重跑即补回"）。读写只经 `src/main/jobs/flow-store.js`（直连 pg/client，每条 SQL 带 tenant）。
- **状态机** `src/main/v2/course-flow-machine.js`（纯函数）：20 条规则 / 37 个（状态,动作）对；10 态、12 个老师动作 + 2 个内部段事件（segmentDone/segmentFailed，Act 不接）。无规则 → BAD_TRANSITION，守卫不过 → GUARD_FAILED（点名守卫），二者都整体回滚、库不变。事实守卫 7 条由 handler 读库算（零 AI）；pause/段失败记 `resume_to` + `cursor.resumeActivity`，resume 重登记那一段；重做上限按拍板② 3 次（`plan.maxReworkPerItem`）。
- **段**：一段一张 `v2:courseFlowStep` 单，幂等键 `flow:<flowId>:<rev>:<kind>:<stage>`；段归属只认 `activity.jobId`（前端直调 WORKER_ONLY，别处投的同通道单 stale）；段结束在一个事务里锁行 → 转移 → 登记下一段 → rev+1。B1 全是空段（`src/main/v2/course-flow-segments.js`，forEachSection 记断点，B2 挂业务体）。自愈：读时（Get）+ API 进程 stallWatch 每分钟巡检，"在跑却无活单"补恰好一张；上一张 failed/cancelled 或同一段补过 3 次 → 判中断（segment_failed，交老师继续）。
- **通道**（`src/main/ipc/v2/course-flow.handlers.js`，经 _registry）：Get / Open / IntakeCheck / Act / Step / Timeline；preload 暴露 5 个（Step 不暴露）；Worker 时限 `v2:courseFlowStep: 360`；gen-job-channels EXCLUDE 6 个（比任务单多排除 Step——它由 Act/自愈登记，同 autoPathRun/batchRun 惯例），job-channels.json 仍 51 个无变化。
- **互斥**：batchRunStart / autoPathStart 遇同课托管（blueprint_pending…acceptance，按 plan.stages + 进度表）→ `FLOW_HOSTED`「这门课正由课程会话托管」；反向 Act 要开段而本课有手动 batchRun/autoPathRun 在跑 → `MANUAL_RUN_LIVE`。paused/failed/intake 让出给高级模式。
- **额度**：会话通道不进 CHANNEL_STAGE；新增只读 `credit.estimateFlow`（挂在 `__yukeMeter` 上），approveSample 的 creditEnough 守卫用它。
- **拍板⑥**：`lessonFormFromRow` 缺学时（空/0）抛 `LESSON_HOURS_MISSING`「第 N 次课缺学时，请到进度表补」；buildPlan blockers 与 IntakeCheck 缺项同调 `src/main/v2/intake-blockers.hoursBlockers`（逐字同源，门禁比对），只拦还没有确认设计的节。**行为变更（含广纺织）**：目标直达预检遇缺学时的次课直接拦（原来按 2 学时生成）；批量运行单设计环节该节 noRetry 判败并写明原因。未碰任何 prompt。
- **boot**：`__yukeJobs` 抽成 `makeJobsApi()`（门禁用同一份）+ `tenant()`；runEvent 从 scope 带 flowId（Worker setScope 带 flowId）；会话级事件 run_id=0 + flow_id。
- **断言**：新增 `scripts/verify-course-flow.js` 101 条（进 verify:gate，`npm run verify:course-flow`），pglite 真 SQL + 真 runOne/runWorkerLoop；变异自测：去掉 pause 取消段单 → 6 条挂，去掉事务内 rev 锁 → 并发条挂。Git Bash `npm run verify:gate` → **EXIT=0**；gen-knowledge-maps 重生成、--check 无漂移。
- **遗留 / 可能翻车**：deferred 副作用（markReviewed / snapshotSample / computeOutcome / proposePrefs / recordPreference / unlockReport）B1 只记事件不执行，B2 实现；acceptItems / finish 守卫是保守近似（已确认 + 未脏 + 自动铺路已复核），B2 换 batch-review 红黄绿；并发只在 pglite（单连接串行）验过，真 Postgres 多连接下 FOR UPDATE + 幂等键的行为未实测；自愈也 rev+1，前端拿旧 rev 会 REV_CONFLICT 需刷新（B3 处理）；学校预设项只认 schoolPresetId / normPackRef，存量课需老师点选一次；前端 V2App.jsx 两处 `|| 2` 与 lecture-autofix.service `|| 2` 未改（renderer 禁区 / 不在本批）。
## 2026-09-29 桌面版删除第 1 批落地（文件级，未提交）
- **删 8 文件**：scripts/dev.js、scripts/dev-start.ps1、run-latest.ps1、scripts/icon/rebuild-icons.js、scripts/e2e/verify-ui-inputs.js（H4 批准，hard-constraints H4 记"已知例外"）、scripts/e2e/drive-real-ui.js、scripts/e2e/capture-v461-ui.js、vite.config.cjs。保留 capture-manual-v48.js。
- **package.json**：删 scripts dev/build/preview/pack/dist/start/verify:ui、`build` 字段、`main`、keyword electron；`verify:release` = 四个核心 verify + `vite build --config vite.config.web.cjs`。依赖未动（卸 electron 是第 3 批）。
- **同步**：pre-commit ROOT_ALLOW 去掉 run-latest.ps1 与 vite.config.cjs（只放行 vite.config.web.cjs），`node scripts/install-git-hooks.js` 重装，源 == 已安装；file-placement-guide、gen-knowledge-maps（H16 行 + ipc-map 规则句）重生成、--check 无漂移；H16 按拍板⑨改为 `build:web` → `verify:ui-shell` + `verify:ui-seeded`（CLAUDE.md 表 + hard-constraints 详情加最后审查 / 修订记录）；README、CONTEXT L11/L13、release-checklist 改写为 Web 发版清单、release-principles（L5/L51 + 快速门禁描述对齐 deploy.sh 实际四道）、roadmap M3、agent-workflow-guide 三处、.claude-memory/MEMORY.md 开发启动两行。
- **改写断言**（canvas F99③，转防回归不删）：原「指南登记 run-latest.ps1」+「钩子 ROOT_ALLOW 登记 run-latest.ps1」→ 新「根目录无 run-latest.ps1 / vite.config.cjs」+「指南不再登记」+「钩子 ROOT_ALLOW 实测拒收二者、仍放行 vite.config.web.cjs / package.json / DECISIONS.md」。变异自测：放回空 run-latest.ps1 → 1 条挂。integration-v8 的 verify:release / README 断言未改，照过。
- **磁盘**：清 dist/win-unpacked、dist/renderer、两个 setup.exe + blockmap、latest.yml、builder-debug.yml、v4.3.3 安装手册.md、v4.7.0 操作指南、.electron-screenshot.log，共约 1.37GB；dist/anzhuang、dist/web、%APPDATA% 数据文件未动。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate` → **EXIT=0**（canvas 989/0、integration 317/317、ui-shell 45/0、ui-seeded 40/0）；verify:docs 7/0；verify:release EXIT=0。
- **遗留**：index.js 的 createWindow / dist/renderer loadFile / icon 行（第 2 批）；renderer 与若干旧脚本 console 文案仍提"npm run dev"（V2App 注释、LectureChatPanel / PptStage alert、scripts/legacy 与 clean-* 等，未改）；dist 下 v4.3.3 安装指南（06-13 增订版）md/pdf 不在本批清单，保留待定；H16 网页门禁尚无 z-index 故障的变异自证。
## 2026-09-29 课程会话重构 B2 落地：编排段（服务端把会话真正跑起来 · 未提交）
- **五种段**（`src/main/v2/course-flow-segments.js`，全部进程内调现有 handler，零复制生成逻辑）：蓝图 = `v2:autoPathRun{target:'ppt'}`（只铺进度表 + 设计，缺项带目标直达的失败原因，样章默认进度表最小节次）；改蓝图 = `generateDesign{teacherInstruction}` → reviewStageBatch → 只确认 ok；样章 = 样章节按 stage-graph 拓扑序 ppt →（配图，`plan.withImages` 才跑，默认不配）→ lecture → quiz → homework → video，每环节一次 `v2:batchRun{items:[样章], fix:true}`；批量 = 一环节一段，items 每次从产物推出（没有已确认产物且本节上游已确认；上游缺的列"受阻"）；重做 = 该件 + 本节下游，设计可带一句话，其余件只支持无文字重做。
- **断点**：每环节的 batchRun 拿自己的子断点 `checkpoint.stages[stage]`，后处理（复核 / 确认 / 打标）记 `checkpoint.post[stage]`；门禁变异自测：把子断点改成共用 → 10 条挂。
- **确认纪律**：课件 / 讲稿整节单按原规则确认；设计 / 测验 / 作业 / 微课 reviewStageBatch → 只确认 ok（warn 也不确认，打 pendingConfirm）；产物打 `metadata.autoPath={target:'flow',flowId,jobId,reviewed:false}`，报告闸 hasUnreviewedAutoPath 对会话产物生效。**真 API 发现**：`lectureAutoFix` / `pptCoverageFix` 按"AI 先修老师批"会把已确认件落回未确认——会话在先修后经现有确认 handler 再确认一次（讲稿 `v2:lessonConfirm` 自带审核闸，未经审核仍留草稿）。讲稿 `REVIEW_SKIPPED` 在 batch-step 改为 noRetry（原来批量会把整节讲稿重生成 3 次）。
- **副作用全部落实**：markReviewed（确认蓝图 → schedule/design；acceptItems → 所选件，只翻 reviewed）、snapshotSample（6 件 {artifactId, sha1}；重做只刷新重做的件）、computeOutcome（新纯函数 `src/main/v2/course-flow-outcome.js`：reviewStage 红黄绿逐节 + 脏标记按节判——同节上游确认晚于本件才算真脏→红，环节级噪音单列不算红；T11/T14/T15/T19 都重算）、proposePrefs / recordPreference（只把老师原话记进 `flow.segments.prefsLog`）、unlockReport（只回报报告闸是否已无未复核自动产物）。finish 守卫 = 无红 + 全部 reviewed（H11）；acceptItems 所选含红拒绝；approveSample 的"不通过已处理"= 样章各件非红；额度不够 → `CREDIT_SHORT` + required_action=credit_short（写明还需多少）；参考闸门拦下 → 段 noRetry 失败，required_action=fix_refs 列缺的类别，补齐后 resume 续跑；重做超 3 次 →「重做次数已达上限，请到高级模式手改」。
- **课件 payload**：服务器按库构造，字段集与页面端 `pptBatchStepPayload` 一致（门禁用 vm 执行页面端函数比对）；课件重做走整节单，不走空页面 savePptStage。
- **拍板⑦**：batch-step `taskCount: 4`、前端 HomeworkStage 四处 `taskCount: 4`、service `|| 4` 全删；唯一判定 `homework.handlers.resolveHomeworkTaskCount`（老师显式指定 > 进度表该节「作业次数」> 缺则 `HOMEWORK_COUNT_MISSING`「第 N 节进度表缺作业次数，请补」，noRetry、在建 AI 客户端前判定）。service 既有上下限 2–6 未动：进度表写 1 次的节实际出 2 道（待老师定是否放开下限）。
- **拍板⑤**：`export/ppt.js` 主题判定抽成 `resolveExportStyle`，只有广纺织（teaching-mode.isFivePhaseCourse）照旧强制 gft_standard；其它学校按所选模板 / AI style，未选模板 → magazine_editorial，主色不强制。广纺织 84 组组合与改动前逻辑逐项全等（门禁）。
- **顺修**：`autopath.confirmedByLesson` / batch-step `confirmedDesignFor` 取"最新"改按创建时间（产物 id = Date.now()+0~9999 随机，10 秒内的两份按 id 比会颠倒，重做后取到旧版）。
- **断言**：verify-course-flow 101 → 165（B1 改口 4 条：确认蓝图默认样章 / 副作用由 deferred 改 executed；A–F 段改为显式挂空段）；verify-batch-step 17 → 18。变异自测：去掉"复核 ok 才确认"→ 2 条挂；子断点共用 → 10 条挂。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate` → EXIT=0（canvas 989/0、ui-shell 45/0、ui-seeded 40/0；中间一轮 verify-jobs-resilience「半截 body 超时」一条 fetch failed，单跑两次 40/40、整轮重跑绿，判为本机网络抖动）；gen-knowledge-maps 重生成 ipc-map（仅 course-flow 头注释一行）。DECISIONS 超 700 行前把 2026-09-08 的 21 条移到 `.claude/archive/decisions-2026-09-08.md`（原文一字未改）。
- **真 API**（开发 key，tag=experiment；pglite + 真 Worker 循环 + 真 handler，intake → acceptance，不配图，脚本与产物在 scratchpad/b2）：
  - FDE（中国移动人工智能研究室，60 分钟/学时，2 学时×2 节，素材 01/03，三类构造文本参考）：19.7 分钟；846 次调用（含素材向量检索的嵌入调用，本次未分开计数）/ 48.1 万入 / 6.0 万出，估 ¥0.50。段：蓝图 2.0 分 · 样章 11.6 分 · 重做 0.6 · 批量课件 1.7 · 讲稿 3.2。老师动作：进度表第 1 节缺作业次数（⑦ 拦下）→ 补 1 次后 steer 重做；样章微课复核 warn → 老师在高级模式确认。outcome 绿 6 / 黄 2 / 红 4：第 2 节讲稿 `REVIEW_SKIPPED`（审核返回无法解析为 JSON）留草稿，第 2 节测验 / 作业 / 微课因上游未确认受阻。设计为自拟环节（flexible，5 / 4 环节），课件无互评页。
  - 广纺织（服装产品传播，40 分钟/学时，无素材）：17.7 分钟；49 次 / 31.9 万入 / 5.6 万出，估 ¥0.37。老师动作同样补了第 1 节作业次数。outcome 绿 11 / 红 1（第 2 节测验复核 warn → 未自动确认）。**回归**：两节设计仍为启授创展拓五段（无 phaseMode 标记），课件各含互评页（第 11 页）。
  - 另有两次中断的尝试未计入上表：第 1 次发现"先修把讲稿落回未确认"后主动停掉修复；第 2 次 FDE 跑到批量讲稿时本机网络中断进程退出。当日 experiment 台账从 1809 → 2653 次（仅最后一次 FDE）。
- **遗留 / 可能翻车**：① 讲稿 AI 审核"返回无法解析为 JSON"两次真跑都出现，REVIEW_SKIPPED 会让整节下游受阻——需单独查审核 prompt / 解析；② 复核 warn 一律不自动确认 → 验收红，老师要逐件处理（广纺织测验、FDE 微课都中招），是否放宽待拍板；③ AI 生成的进度表常缺「作业次数」，⑦ 之后样章作业必挡，建议 B3 开课检查里提前提示；④ 并发只在 pglite 验过；⑤ 配图分支只接线未真跑；⑥ 老师在高级模式的确认会把 autoPath.reviewed 置真（db 层规则），验收"未复核"计数会随之变少——语义上算老师看过。
## 2026-09-29 B3 前两项拍板（按推荐）
- ①验收红黄口径：只有 block（必改）/ 生成失败 / 上游受阻 = 红；复核只有 warn（提醒）的件 = 黄，验收页提供「我看过了，全部确认」一键确认黄项（经现有确认 handler，不绕复核）；红项仍不可直接通过。
- ②作业题数：放宽到 1–6 道，严格按进度表「作业次数」出题（原 service 下限 2 取消）。
- 开课向导提前检查进度表「作业次数」缺项（B2 真跑发现 AI 生成的进度表常缺此项）。
## 2026-09-29 B2 遗留①：讲稿 AI 审核「返回无法解析为 JSON」根因 = 截断（修解析 + 预算 + 重试一次，prompt 一字不动）
- **根因（B2 真跑 trace 坐实）**：FDE 第 2 节审核调用 `tokensOut=1200` = `review.service` 写死的 `maxTokens: 1200`，回复 2593 字、开头就是 `{`（无围栏、无前后缀、无中文引号），尾巴停在字符串中间 `"text": "我们之前跑过21个场景，` → `JSON.parse` 挂 → `mkSkip` → REVIEW_SKIPPED → 第 2 节测验 / 作业 / 微课受阻。同课另一次审核 1062 token 也贴着上限。审核回复约 2.2 字/token；有素材的课 shallow_reference 条目多（FDE 1062 / ≥1200），广纺织 389–547。端点无思考 token（reasoning=0），不是 09-15 判官那种思考吃预算。**另一处误导**：formal 日志对"没审"也打「AI 审核通过：score=0 subscores={}」。
- **接线**：生产路径 = 批量整节单 `v2:lectureLessonBatchStep` → `v2:lessonGenerateFormal` → `review.service.reviewAndRevise`（审核 prompt 在 review.service 内）→ qualityMeta.reviewSkipped → `v2:lessonConfirm` 的 `reviewGate` 判 `REVIEW_SKIPPED` → 整节单 ok:false + noRetry → `lesson.fail` 事件（error 截 300 字进 run_events）。真 API 复现：同草稿把审核预算压到 400 → finish_reason=length → 旧代码 REVIEW_SKIPPED。
- **修法（review.service / l3-judge.service / lesson.handlers 三处）**：① 预算 1200 → `REVIEW_MAX_TOKENS = 4000`；② 解析复用 `l3-judge.parseJudgeJson`（09-13 括号配平），给它补"字符串外去尾逗号"（只放宽失败路径，原来能解的结果不变）；③ `finish_reason=length` 一律判"被截断"作废（与 09-15 判官同口径：不拿半截当结论）；缺 score / score 非数字也判解析失败（原来 `Number(score) || 5` 会默认 5 分）；④ 解析失败**只重试审核一次**（同一请求，不重生成讲稿），两次都失败才 skip，skipReason = 「审核返回无法解析为 JSON（共 2 次均失败；末次：原因；回复尾「…」）」≤230 字；qualityMeta 新增 `reviewAttempts` / `reviewParseFailures`（每次 finish_reason / token / 回复首尾 200 字）；formal 日志对 reviewed=false 改打「AI 审核未完成」。审核调用失败（网络等）仍立即 skip、不重试（行为未变）。H10/H11：解析失败永远 reviewed=false。
- **广纺织红线**：审核 system / user prompt 未改一字——改动前用 mock 捕获广纺织与 FDE 两种上下文的 prompt sha256，门禁逐字比对；变化只有 max_tokens 与解析。
- **门禁**：新 `scripts/verify-review-parse.js` 28 条入 gate（l3-judge-budget 之后），另设 `npm run verify:review-parse`；冻结 fixture `scripts/e2e/fixtures/review-reply-b2-fde.json`（sha256 锁在脚本里；含 B2 trace 两条原记录 + 真 API 截断原文 + 真 API 完整原文；B2 当时的完整原文 trace 只留首尾 340 字，未落盘）。变异自测：去掉重试 → 7 挂；预算改回 1200 → 1 挂；不判 length → 4 挂。gen-knowledge-maps 重生成 verify-matrix（gate 37 步）。
- **gate**：主目录 Git Bash `npm run verify:gate` EXIT=1——两轮分别挂在 verify-course-flow（第 1 轮）与 canvas 3 条（F100 建课守卫 / 目标弹窗，第 2 轮），均为另一会话同时在改的 B3 文件（course-flow / intake / V2App / CreateCourseModal），本次改动未触及；review-parse 28/0。干净 worktree（HEAD + 仅本次改动，LF 检出）：前 32 步全绿，canvas 987/2 仅挂 F99 两条（worktree 的 `.git` 是文件、钩子路径不存在，环境产物），web / render / ui-shell / ui-seeded / admin-console 全绿。
- **真 API 复验**（开发 key，tag=experiment，pglite 文件库，FDE 第 2 节同一份草稿 10907 字，只跑正式稿 + 审核）：改前 3/3 审过（544–650 token，这份草稿没触发截断）；改后 3/3 审过（405–566 token，预算 4000，attempts=1）；强制首次截断（首审预算 400）→ 第 2 次按 4000 成功，attempts=2，1/1。全部花费（含两次备料：素材索引 / 语境 / 进度表 / 设计 / 课件 / 草稿）883 次调用 / 55.3 万入 / 8.0 万出，约 ¥0.60；其中改后 3 次复验 ¥0.071。
- **顺带发现（未修）**：备料时 FDE 第 2 节教学设计连续两次「JSON 解析失败：Expected ',' or '}' after property value」（第 3 次才过），设计生成也有 JSON 脆弱性，待单独查。
## 2026-09-29 课程会话重构 B3 落地：三屏前端 + 入口 + B3 前两项拍板（未提交）
- **拍板①验收红黄**（`course-flow-outcome.js`）：红 = 复核 block / 生成失败（没产物，或草稿复核不是 warn：讲稿未审、确认失败）/ 上游受阻（failed 记录优先）；**本节上游在它之后又改过（真脏）仍判红**——我的解读：内容已与上游不一致，「看过了」消不掉，只能重做或到高级模式重确认（拍板原文"只有三类"没提脏，如老师要改成黄再议）。黄 = 复核只有 warn：已确认的只差看过；没确认的草稿 / 比已确认版更新的草稿 → `pendingConfirm`，计入未复核。**没加新 Act 动作，扩展 acceptItems**：黄草稿经 `segments.confirmDraft` 走现有确认 handler（设计/测验/作业/微课 CONFIRM_SPEC；讲稿 `v2:lessonConfirm` 审核闸照拒；课件 `v2:confirmPptStage`），确认不上的不翻 reviewed、回 `acceptFailures`；红项仍被 selectedNoRed 拒；finish = 无红 + 全已复核（黄草稿在未复核里）。状态机转移表未动（20 条 / 37 对）。
- **拍板②作业题数**（`homework.service.js`）：下限 2 → 1（1–6），AI 多给的题截到作业次数；<3 道时 prompt 第 3 条改为「共 N 道，从下列题型中选」（原「必须 ≥3 种」与 1 道矛盾），≥3 道 prompt 逐字不变（广纺织不受影响）。
- **③开课检查「进度表缺作业次数」**：`intake-blockers.homeworkBlockers` 按节列出，文案与 `v2:homeworkGenerate` 拦截逐字同源（同一个 homeworkCountMissingText）；**待补项**（`blocking:false`，进 `todo` 不进 `missing`），不拦开课——进度表多半在蓝图段才生成。
- **行为改口（需老师知情）**：课件参考三类从开课**必填改为待补项**。原因：参考区（课程 → 课件参考）要等第一节设计确认、课件环节解锁才能进，开课就拦 = 新的非广纺织课永远过不了开课（死锁，FDE 试点课正是这种）。闸仍在样章课件前（段失败 → `fix_refs`，给「去补课件参考」直达）；蓝图页「开样章前要补」提前提示。verify-course-flow G① 改口（三类必填全被拒 + 参考缺 → 通过且列为待补项）。
- **试点白名单**：新 `src/main/v2/flow-pilot.js · pilotOf`（唯一判定入口，铁律 6；门禁断言 src 里只有它读 `YUKE_FLOW_PILOT`）：不设 = 谁都不开（生产默认安全），逗号列租户，`*` = 全开。`v2:courseFlowGet{pilot:true}` 回结论，前端据此显示入口（不硬编码）；`v2:courseFlowOpen` 服务器再判，白名单外 `FLOW_NOT_PILOT`，白名单内写 `notebook.flowMode='flow'`。建课弹窗对试点账号多一个勾选「用课程会话来做这门课」，默认按网址 `?flow=1`。**未新增通道**（Estimate 并进 Get 的 `withEstimate`，样章待审时回 estimateFlow）；bootstrap 直接落验收时当场算 outcome（`flow-store.create` 加 outcome 参数），否则验收页空白。
- **前端** `src/renderer/src/v2/flow/` 14 个新文件：CourseFlowShell（按 status 分屏 · 顶栏「课程会话 · 第 N/4 步」· 暂停 / 放弃 / 高级模式 · 等待态文案按 required_action.kind，fix_refs 给「去补课件参考」）、useCourseFlow（在跑 3s / 空闲 30s + job:update；REV_CONFLICT 自动刷新重试一次并提示）、useFlowEntry、flow-labels、FlowModal（createPortal + .v2-modal-mask）、IntakeWizard + IntakeChecklist（预设 SchoolPresetPicker、学时 NumInput 失焦即存、素材嵌现有 MaterialStage 或勾「无素材」）、BlueprintView + BlueprintLessonCard（目标 / 环节名与分钟 / 授课方式，本地草稿、焦点离开卡片才 saveDesign → confirmDesign；一句话改这节 / 全部）、SampleReview（现有 LessonWorkbench 锁样章节 + 6 页签原样）+ FlowSidePanel（改过的件 + 原话、偏好提议只展示、样章通过弹窗带预计 Credit）、SteerBox（一句话 + 仅这节 / 全课 + REJECT_REASONS；非设计件的话按 B2 边界记成偏好原话，不假装按话改）、AcceptanceBoard（只看红黄一行一件 / 看全部节 × 产物矩阵，红项无「通过」，黄项「我看过了，全部确认」，点格子下钻高级模式或弹窗重做）、flow.css。首页卡片「用课程会话继续 / 课程会话 →」；高级模式 = localStorage `yk:flow:<课>=advanced` 视图切换 + 顶部横幅「回到会话」；flow/ 零 `__yukeCancelLiveJobs`。
- **V2App**：只加一个分支（`flowEntry.view === 'flow'`）+ 横幅一行 + 卡片入口一行；建课弹窗（含 F100 并发守卫、NOTEBOOK_FORM、2026-08-06/08 两段历史注释）搬到 `shell/CreateCourseModal.jsx`；素材确认后在会话里不再弹目标直达。**5071 → 4965 行**；三处阈值收紧到 ≤ 4965（canvas F101 / batch-ux ④ / image-batch-run ⑥），canvas F100 两条改读 CreateCourseModal。
- **顺修（范围外一行）**：`review.handlers · v2:reviewStageBatch` 不滤回收站——「确认即顶旧」删旧版时刷新其 updatedAt，复核按"最新"挑中已删的旧版，验收里新确认的件永远「待确认」（UI 真点门禁抓到；verify-course-flow 的假复核本来就滤了 deleted，所以 B2 没发现）。改为只复核现役产物。
- **断言**：verify-course-flow 165 → 188（+H 段 22 条 + bootstrap outcome 1 条；G① 改口 2 条）；变异自测：黄草稿规则改回红 → 6 挂。新 `scripts/verify-ui-flow-v1.js` 56 条（静态 8 + 真点 48，进 verify:gate 与 `npm run verify:ui-flow`）：pglite + 进程内 Worker + 只用 save/confirm 接口种 5 门课，bootstrap 落 4 个等待态，Playwright 真鼠标键盘 + elementFromPoint；样章段在真 Worker 上被真参考闸门拦下（零 AI）→ fix_refs。截图 4 张（开课 / 蓝图 / 样章 / 验收）在本会话 scratchpad/shots。gen-knowledge-maps 重生成 verify-matrix。
- **仍可能翻车**：① 按节工作台圆点：`v2:quizList / homeworkList` 回的摘要没有 type，lesson-matrix 永远把测验 / 作业判成「还没有」（存量缺陷，样章左栏两个圆点是空的，页签内容正常；未修）；② 验收里确认一件黄的测验 / 作业草稿会把本节下游标成真脏（红）——语义正确但老师会困惑，真实批量里下游多半因受阻没生成，影响小；③ 高级模式下钻用 700ms 延时把节带过去（切环节是异步的），慢网络可能落到旧节；④ 蓝图卡片改授课方式改的是设计里的 teachingMethods，不回写进度表；⑤ 真 AI 全链路（B4）未跑；⑥ 试点白名单要在服务器 env 配 YUKE_FLOW_PILOT（不配 = 入口不出现）。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate` → **EXIT=0**（course-flow 188/188、canvas 989/0、ui-shell 45/0、ui-seeded 40/0、ui-flow 56/0、admin-console 35/0）；gen-knowledge-maps --check 无漂移。
## 2026-09-30 B3 两处口径（按推荐，老师回复「继续」未提异议）
- 课件参考三类：开课时为「待补项」不拦开课（参考区须等第一节设计确认后才可进，开课硬拦会让新的非广纺织课永远过不了开课）；真正拦截仍在样章课件前（fix_refs + 蓝图页提前提示）。
- 「本节上游在其后又改过」的件验收判红（与上游不一致，只能重做，「看过了」消不掉）。
- 主会话复核：build:web + verify:gate EXIT=0，ui-flow 56/0。
## 2026-09-30 教学设计「JSON 解析失败：Expected ',' or '}'」根因 = 字符串内未转义的 ASCII 双引号（修解析 + 截断作废 + 重试一次，prompt 一字不动）
- **根因（真 API 复现坐实）**：FDE 第 2 节（中国移动 AI 研究室，60 分钟/学时，理论 1 + 实践 1）同上下文用改动前代码连跑 6 次失败 3 次，报错与备料时同一句；三次全部 `finish_reason=stop`、tokensOut 3459–3850 / 12000（**不是截断**，也不是尾逗号）；出错位置前一字符都是字符串值里的 `"`——素材满是代码与英文引文，模型原样写出 `出现"看起来会了实际没做"的`、`grep -c "order_items"`、`"what caused the latency spike?"`。广纺织素材少引号，所以没暴露。
- **修法**：`design.service` 生成与导入（structureFromText）统一走 `chatDesignJson`：① 先走原解析（逐字保留为 `parseDesignJsonStrict`，合法回复结果与改动前完全相同）；② 失败才走 `l3-judge.parseJudgeJson(raw, { repairQuotes: true })`（括号配平 + 字符串外尾逗号 + 新增字符串内未转义引号 / 裸换行修复：引号后第一个非空白是 `: } ]`/结尾，或 `,` 后紧跟下一个值/键，才算收尾引号，否则转义）；**repairQuotes 只对显式开启的调用方生效，判官与讲稿审核行为不变**；③ `finish_reason=length` 判「被截断」作废（lastMeta.contentChars 与回复长度对不上视为旧值不采信）；④ 解析失败只重试生成一次（同一请求），两次都失败才报错：「JSON 解析失败：教学设计回复共 2 次均无法解析（末次：原因；回复尾「…」）」≤230 字，结果带 parseAttempts / parseFailures；AI 调用异常不重试（行为未变）；handler 失败早退，不落库。
- **红线**：广纺织 design.md / design-import.md、FDE design-flexible.md / design-import-flexible.md 的 system + user prompt、温度、预算，与四种合法输入的 normalize 产物，改动前用 mock 捕获 sha256，改动后逐字相同（门禁锁定）。
- **门禁**：新 `scripts/verify-design-parse.js` 38 条入 gate（review-parse 之后）+ `npm run verify:design-parse`；冻结 fixture `scripts/e2e/fixtures/design-reply-fde-l2.json`（sha256 按 LF 归一锁定；3 份未转义引号真原文 + 1 份完整原文 + 1 份真截断原文〔首次预算压到 1500，finish=length〕）。变异自测：去重试 10 挂 / 重试改 3 次 1 挂 / 不修引号 6 挂 / 不判截断 4 挂 / 只用旧解析 ≥3 挂 / 改 user prompt 一个标点 2 挂。gen-knowledge-maps 重生成 verify-matrix。Git Bash `build:web && verify:gate` EXIT=0。
- **真 API 复验**（开发 key，tag=experiment，B2 备料库的 pglite 副本，真 v2:generateDesign，串行）：改后 5/5（均 1 次调用成功，这 5 次恰好没出引号）；追加 5 次 5/5，其中 1 次旧解析会挂（`grep -c "order_items"`），新解析首次即修好未重试。截断对照：首次压到 1500 → 判截断 → 重试按 12000 成功（attempts=2）。本次全部实验花费约 ¥0.22（改前 6 次 ¥0.077 / 截断对照 ¥0.021 / 改后 10 次 ¥0.122）。
- **其它生成链同类风险（本批未改，建议后续按同口径逐条修）**：`report.service.parseReportJson`、`micro-video.service.parseMicroVideoJson`、`schedule.service.parseScheduleJson` 与改动前设计同款（围栏 + 首尾大括号 + 裸 JSON.parse，无重试、不看 finish_reason）——引号风险同等，进度表 maxTokens 按行数动态但 72 行以上仍可能截断；`quiz.service` / `homework.service` 开了 `responseFormat: json_object`（平台保证合法 JSON，引号风险低），但 fallback 仍是贪婪 `/\{[\s\S]*\}/` + 裸 JSON.parse，不判截断、不重试；`schedule.service` 导入修复路径把中文弯引号 “” 全局替换成 ASCII `"`，会**制造**字符串内未转义引号（导入老师 JSON 时反而更易挂）。
## 2026-09-30 桌面版删除第 2 批落地（index.js 精简 + 隐藏广播窗口 + Web 启动硬化门禁，未提交）
- **index.js 1735 → 1603 行**：删 disableHardwareAcceleration、DEV_SERVER_URL、local-img 协议注册与 protocol.handle、setName / setPath('userData') / 打印 userData、单实例锁与 second-instance、activate、window-all-closed、菜单 / 图标 / loadURL / loadFile / F12 / Ctrl+R；import 精简为 `{ app, BrowserWindow, ipcMain }`（去掉 pathToFileURL）；getDeps `mainWindow: null`（10 个 handler 只拿它当 dialog 父窗口）。`whenReady` 外壳拆掉，内部初始化逐行保留（仅去一层缩进，`git diff -w` 可证），`db = new DatabaseManager()` 与 runMigrations 两行原样。**行为变化**：初始化从"微任务里跑、registerAll 先注册"变成"加载即同步跑、先建 db 再 registerAll"——boot.install() 返回时 db 已就绪；初始化抛错改为直接冒到 boot 的 require（进程拒绝启动）。
- **拍板④**：createWindow → `createBroadcastWindow()` = `new BrowserWindow({ title, show:false, webPreferences:{ preload } })`，不加载 URL、无菜单无图标；title 保留（doc-consistency:84 不改）；render-shim「带 preload 恰好 1 处」不改。emitBackendEvent / renderHtmlToPngBuffer / getTeacherWorkspaceRoot / registerAll 保留。
- **electron-shim**：删顶层空桩 Menu / protocol / clipboard / nativeImage / screen / session（全仓 grep 零引用）与 fakeApp 的 whenReady / requestSingleInstanceLock / disableHardwareAcceleration / setAppUserModelId / commandLine；`isPackaged:false` 未动；注释「index.js:1491 主窗口」改为指向 createBroadcastWindow。boot.js「桌面版没有这个全局钩子」等措辞改为"未挂钩子的纯 node 脚本"，头注释去掉硬编码的 237 个 handler。
- **拍板① verify-boot-hardening 改写**（6 条桌面断言 → 14 条 Web 启动断言，门禁位与 `verify:boot` 名不变）：① server.js 缺数据根先 exit → 再 boot → 最后 listen、只听 127.0.0.1；② worker 缺 YUKE_DATA_ROOT 真 spawn 退出 1；③ worker 缺 YUKE_PG_URL 真 spawn 退出 1、未加载业务、未"上岗"，源码闸在 boot / runWorkerLoop 前；④ index.js 顺序 db → 迁移 → v2Runtime → 广播窗口 → registerAll；⑤ 真 boot（临时数据根 + pglite）：install() 同步返回时 264 个 handler、账本可用、广播名单恰好 1 个窗口、A 租户收到 v2:invalidate 而 B 收不到；⑥ index.js 可执行代码无桌面启动段回流。README verify:boot 三处描述同步；hard-constraints H4 例外注明已落地。
- **§D 清单漏列的一条**：integration-v8「userData 必须显式 setPath 钉定」是桌面断言 → 改写为「index.js 不再 setPath('userData')，userData 唯一来源 = shim 按租户（ctx.pathsForCurrent）」。
- **SSE 推送真实确认 + 转断言**：verify-web-server +2（A、B 各开 SSE，A 在单独一门课确认进度表产物 → A 收到带该课 notebookId 的 v2:invalidate〔stage.unlocked〕，B 零条）；verify-ui-seeded +2（Playwright 真浏览器，页面外 HTTP 确认第 2 节课件 → 浏览器经 SSE 收到 v2:invalidate〔artifact.changed / artifact.confirmed 等〕，**不刷新页面**左栏第 2 节课件圆点 none → done）。变异自测：注释掉 `createBroadcastWindow()` → boot-hardening 3 挂、web-server 2 挂（含原有 setStage SSE 断言）、ui-seeded 2 挂；恢复后全绿。
- **顺带发现（存量，未修）**：重新确认进度表（不新解锁环节）时 `v2:confirmSchedule` 只直写 db + 标下游 dirty，`syncWorkflowStageAvailability` 只在**新解锁**时发事件 → 不发 v2:invalidate，别的标签页 / 会话里的下游"需重看"要手动刷新才出现。所以 ui-seeded 的实时断言选"确认课件"（走 artifactTracker，必发事件）；是否在 confirmSchedule / confirmDesign 补发失效事件待拍板。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate` → **EXIT=0**（boot-hardening 14/14、canvas 989/0、web-server 114/0、render-shim 41/0、ui-shell 45/0、ui-seeded 42/0、ui-flow 56/0、admin-console 35/0）；`npm run verify:docs` 7/0 + gen-knowledge-maps 重跑三张地图无变化。
- **仍可能翻车**：外部 Worker 进程（systemd yuke-worker）的广播窗口经 eventSink → job_events → API 转推这条链只在 pglite 进程内 Worker 上验过，真 Postgres + 独立 Worker 未跑；同步初始化让"db 在 registerAll 之前就绪"——若有 handler 在注册期就读 getDeps() 并依赖 db 为空的旧时序（未发现），行为会变；删掉的顶层桩若被将来的代码再取会拿到 undefined（顶层对象不是 proxy）。
## 2026-09-30 桌面版删除第 3 批落地：卸载 electron / electron-builder + 宿主适配层；顺修确认后不推失效事件（未提交）
- **方案（宿主适配层，单点）**：新增 `src/main/host/electron.js`——导出一个 Proxy，取值时读 `globalThis[Symbol.for('yuke.electronHost')]`：`electron-shim.install()` 调 `__setHost(electronShim)` 注册 → 业务拿到替身；未注册（纯 node 门禁）→ 空桩，成员全 undefined，与旧"装着 electron 包时 require 只返回路径字符串"逐字等价（`….app.isPackaged` 仍抛 TypeError 被原 try/catch 接住，strict-write 判定不变）。选全局槽而非 Module._load 拦截改名：不依赖相对路径正则、门禁注入替身一行 `__setHost` 即可、清 require.cache 也不丢宿主。shim 删掉 `request === 'electron'` 拦截（包已不在，漏网直接 require 会当场 MODULE_NOT_FOUND）。
- **改动**：src/main 26 个文件 33 处 `require('electron')` → 相对路径的 `host/electron`（脚本批量替换，逐行 diff 核过；两处注释改写）；shim 1 处；门禁脚本 5 个（render-shim 用适配层 + 新【E】组；boot-hardening⑥ 正则改为 `require('./host/electron')`〔改写不删〕；db-migration / db-pg-parity 由 Module._load 拦包名改为 `__setHost(electronStub)`；web-extractor 探测改经适配层）。preload 保留 `require('electron')`（不在 node 里跑，server.js 按文本包成浏览器桥）。
- **卸载**：`npm uninstall electron electron-builder --ignore-scripts`（removed 256 packages）；本地 lock 698 → 429 条，移除 269 条（@electron/*、electron-publish、app-builder-lib/bin、dmg-builder、builder-util…），无新增、无版本变化；electron-to-chromium 保留。无 .npmrc、无 postinstall；deploy.sh 仍 `npm install --ignore-scripts`（注释去掉 electron）。**注意 package-lock.json 在 .gitignore 里**——服务器按 package.json 解析，不经本地 lock。node_modules：原地卸载 2,562,674,553 → 2,110,607,152 字节（−452MB）；干净 `npm ci --ignore-scripts` 后 627,827,591 字节 / 31,944 文件（旧树另有 1.2GB 的 1 月遗留 `.store` 与 `.electron-*` 暂存目录）。旧树备份在 `D:\DevCache\Temp\yuke-node_modules.bak`，确认无用可删。
- **H8 登记**：hard-constraints H8「已批准例外台账」加一行（卸载，含体积、连带移除、用途、批准依据 = 老师 2026-09-29 拍板②）+ 代价段；最后审查改 2026-09-30。
- **防回归**：verify-render-shim【E】9 条——未装宿主是空桩 / 空桩 app.isPackaged 抛 TypeError / install 后适配层 === shim 成员 / isPackaged===false / package.json 无两包 / require.resolve('electron') 失败 / 装 shim 后直接 require 包名仍 MODULE_NOT_FOUND / **静态扫描 src/+scripts/ 除适配层与 preload 外无直接 require electron** / preload 例外前提（server.js 桥接管）。变异自测：在 svg-png.service 末尾加一行 `require('electron')` → 该条挂、指出行号；恢复后全绿。
- **顺修存量缺陷（确认后不推失效事件）**：新增 `src/main/v2/confirm-invalidate.js` 唯一入口 `emitConfirmInvalidate(deps, {notebookId, stage, artifactId, channel})`，经现有 emitBackendEvent 发一条 `scope:'workflow', type:'stage.confirmed'`（载荷形状同现有事件，租户隔离沿用 AsyncLocalStorage → 当前租户 SSE）。在 11 个直写 db 的确认 handler **全部落库（确认 + 脏标 + 解锁重算）之后、return 之前**各调恰好一次：confirmSchedule、confirmDesign、lessonConfirm、quizConfirm、homeworkConfirm、confirmMicroVideo、confirmReport、confirmStageBatch（带 count，一次批量只发一条）、confirmCourseContext、confirmCourseSkeleton、confirmStageInfographic。confirmPptStage / confirmLectureStage 不加：它们经 runStageAction，task-runtime 在动作体（含脏标）完成后已发 operation.completed，再加即重复。顺带修正时序：quiz / homework / lessonConfirm 原本 sync（stage.unlocked）早于 markDownstreamDirty，现在最后一条事件一定在脏标之后。H6：跨 ~11 个 handler 各 +2 行，按任务指令统一修。
- **断言**：verify-web-server +5（首次确认 stage.confirmed 恰好 1 条；**重新确认进度表（无新解锁，且无 stage.unlocked）→ 同租户恰好 1 条、他租户 0 条**；静态：全部 13 个确认类 handler 恰好 1 处或属 runStageAction 白名单；task-runtime 完成后才发 operation.completed）；verify-ui-seeded +2 真点（页面外重新确认进度表 → 浏览器经 SSE 收到 stage.confirmed，**不刷新页面**左栏第 1 节教学设计圆点 done → dirty），原 reload 后的断言保留。变异自测：删掉 confirmSchedule 那一行 → web-server 3 挂（"全部：无"即复现原缺陷）、ui-seeded 2 挂（圆点 done → done）；恢复后全绿。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate` → **EXIT=0**（canvas 989/0、integration 317/317、web-server 119/0、render-shim 50/0/0 跳过、ui-shell 45/0、ui-seeded 44/0、ui-flow 56/0、admin-console 35/0）；**干净状态再跑一轮**：node_modules 移走 → `npm ci --ignore-scripts`（36s，348 包，无 electron）→ build:web + verify:gate → **EXIT=0**（同上计数）；`npm run verify:docs` 7/0 + 三张地图 --check 无漂移。
- **仍可能翻车**：①服务器上 `npm install` 会按 package.json 清掉 electron（npm 7+ 默认 prune），未在服务器实跑；②外部 Worker（systemd yuke-worker）经 eventSink 转推 stage.confirmed 只在进程内 pglite Worker 路径验过；③gitignore 下的 reports/ / .vid-analysis/ 真 Electron 脚本与 scripts/legacy/smoke-boot.js（拦 _resolveFilename）已不可用，未改；④verify-web-extractor（不在 gate）22/22 通过但进程退出时 libuv 断言崩（EXIT=127），HEAD 版同样崩，存量与本批无关；⑤`course-agent-web-dev` skill 里若仍写"shim 靠 Module._load 拦 'electron'"，已过时。
## 2026-09-30 课程会话重构 C0 + C1 落地：冻结广纺织金样 → 学校规范包数据 + 解析门面（未提交）
- **C0 金样（先于任何 src 改动冻结；最终金样也是把 teaching-mode.js 临时换回 HEAD 版后 `--write` 的）**：新 `scripts/e2e/capture-gz-golden.js`——真 boot（pglite 内存库 + 临时数据根）+ 真 handler，假 AI = 替换 global.fetch（全部 AI 调用咽喉），记录线上真实请求体 {model, system（含平台基线）, user, temperature, max_tokens, response_format, reasoning_effort}；假钟（2026-09-30T02:00Z 起每次取值 +1ms）+ 种子随机 + TZ=Asia/Shanghai；清掉全部 YUKE_* 开关；`YUKE_VECTOR_RETRIEVAL=0` 只走关键词、嵌入请求记违规；CRLF→LF、本机路径→`<DATA>/<ROOT>/<TMP>` 且分隔符统一 `/`（Windows 捕获、Linux 可复现）；链内请求按内容哈希排序（课件单页并发）；产物去数字 id / 时间戳后比较。另：假钟下 request-utils 的 150ms 发车间隔会越积越长，捕获时设 `YUKE_AI_MIN_GAP_MS=1`（只影响捕获进程）。
  - 用例 4：gz-full（广州市纺织服装职业学校·服装产品传播·40 分钟）/ gz-alias（广州纺校·品牌视觉营销）/ gz-noschool（空 school·服装陈列与展示设计，靠 course-profile）/ fde（中国移动人工智能研究室·60 分钟·三类已确认参考）。每例 20 条链：进度表、设计 L1/L2（生成 + 确认，落库 content 即 normalizeDesign 产物）、设计导入、normalizeDesign 直调三形态、课件整节单（大纲 + 叙事板 + 单页 → 确认 → 质检）、L3 判官、讲稿整节单（草稿 → 正式稿 → 讲稿审核 → 保存 → 确认）、测验、作业、微课、报告、信息图 spec（getInfographicOptions + buildEnhancedPrompt）、v2:reviewStageBatch 六环节结论、resolveExportStyle 20 组、teaching-mode 判定结论（含 defaultPptStyleMode / resolvePptStyleMode 4 态）、参考闸门前后。共 87 条请求，金样 `scripts/e2e/fixtures/norm-golden/`（manifest 存 sha256 + texts.json 去重全文 + 每链全文，约 1.4MB）。
  - 新 `scripts/verify-norm-golden.js`（进 gate，`npm run verify:norm-golden`）：①金样自检（11 条生成链每例都真发过请求、零嵌入、零未识别 prompt、sha 与全文一致）②语义钉子（广纺织三例五段 / gnfz / v5 / 加载原件；FDE flexible / reference / 加载 *-flexible）③子进程重捕获逐字比较，不等打印逐行 diff 前 40 行 ④变异自证：金样覆盖 15/32 个 prompt 文件全文；gate 内真跑 design.md / design-flexible.md / ppt-page-detail.md 各插 1 字节必挂；`--mutate-all` 实测 15/15 个覆盖到的 prompt 逐一插字节全部挂（37/37）。未覆盖的 17 个 prompt 不在这些链上（chat-patch、coverage-fix、参考解读、diagram、死文件 lecture-full-script / lecture-from-ppt 等）。代码内联 prompt（讲稿 / 审核 / 测验 / 作业）随请求全文一并比对。
- **C1 包数据**：`src/main/norm-packs/gztextile.json`（match{schoolPattern=原正则逐字, matchCourseName:true, courseProfileDomain:'gztextile_fashion', domainOnlyWhenSchoolEmpty:true}、teachingMode five_phase、units = 迁移 009 学校预设同一组作息 2/18/2/2/40、ppt{defaultStyleMode:gnfz, exportTheme:gft_standard}、courseProfileMap、infographic.lessonLayout design_lesson_v5、intake.pptReferences not_required、extraRules []）；`generic-flexible.json`（match=null 兜底、flexible、units=null、reference、exportTheme=null〔= 按所选模板，未选 magazine_editorial，C2 接入〕、design_lesson_flex、pptReferences required）。
- **C1 解析门面**：新 `src/shared/norm-pack.js · resolveNormPack(ctx)`：ctx.normPack 合法快照优先（teachingMode 不在现有变体族 → 视为无效回落；缺分节从同 id / 同模式底包补）→ 内置包兼容判定（学校/课程名命中 schoolPattern → 包；填了学校不看 course-profile；school 空才看领域）→ generic-flexible。内置包深冻结。`teaching-mode.js` 改门面：isFivePhaseCourse / teachingModeOf / defaultPptStyleMode 取包；LESSON_LAYOUT / lessonInfographicLayout 取包 infographic.lessonLayout；resolveExportStyle 仍调 isFivePhaseCourse（已取包，C2 再改为 pack.ppt.exportTheme）；导出签名不变 + 新增 resolveNormPack 转出；teaching-mode 代码里零学校名 / 零正则。**消费文件零改动**（git diff 只有 teaching-mode.js）。
- **断言**：新 `scripts/verify-norm-pack.js` 32 条（进 gate，`npm run verify:norm-pack`）：包形态与引用真实存在；旧实现冻结件 `fixtures/norm-golden/legacy-teaching-mode.js.txt`（= 98fd7b9 版，sha256 锁死）→ schoolPattern / 领域防漂移；**3289 组** (school, courseName, domain) × 10 项结论新旧逐一相等（五段 1552 组；语料含本机 7 个数据目录去重 21 门存量课〔`local-course-corpus.json`，只读、「X老师」脱敏〕、中国移动 FDE、某职校·直播营销、空 school 服装课名、近似校名、空格 / null / notebook 形态）；快照优先 4 条；单一入口（学校正则只在 gztextile.json、resolveNormPack 只被门面调用、消费方不直接 require norm-pack、units 不被读取）；变异自证 5 种包数据改坏各抓到 153–1737 组；子进程跑 verify-teaching-mode 88/88。gate 顺序 teaching-mode → norm-golden → norm-pack；gen-knowledge-maps 重生成 verify-matrix（gate 41 步），--check 无漂移。**门禁**：Git Bash `npm run build:web && npm run verify:gate` → **EXIT=0**（gate.log 零 ✗；norm-golden 25/25、norm-pack 32/32、teaching-mode 88/88）。
- **仍可能翻车**：①金样只覆盖 4 例 × 第 1 节全链（第 2 节只到设计），配图 / 先修（AI fix）/ chat-patch / 参考解读 / 导出文件本身（只比了主题判定）不在金样里；②假 AI 回答是模板，下游走的是"正常分支"，AI 回怪 JSON 时的重试 / 兜底分支不在比对范围；③课程快照（notebook.normPack）C1 无人写入，而 db-pg / db-simple createNotebook 白名单没有 normPack 字段——C3 选包时必须补白名单，否则快照会被丢；④金样对代码里任何改动 prompt 的正当修改都会挂，需老师批准后 `--write` 并记 DECISIONS；⑤course-profile.js 里的领域关键词正则含「广州市纺织服装职业学校|广纺织」字样，它是领域识别词表（规则②的输入）不是学校判定，未迁入包，C2/C3 如要让新学校带自己的课程画像表需再议。
## 2026-09-30 课程会话重构 C2 + C3 落地：调用点接包 + 导出主题读包；包入库 / 开课选包 / 管理接口（未提交）
- **C2 调用点接包**：21 处 `isFivePhaseCourse / teachingModeOf / defaultPptStyleMode / resolvePptStyleMode / lessonInfographicLayout / resolveExportStyle / exportThemeOf / normExtraRulesOf` 调用的课程实参全部可达 notebook.normPack——batch-review / design.service（生成 + 导入）/ report.service 的对象字面量补 `normPack`；design.handlers（生成 + 导入）/ report.handlers 的 courseContext 带 `normPack`（不进 prompt）；`resolveCourseContext` FIELDS 加 normPack；media.handlers 的本节信息图版式改传课程对象（`lessonInfographicLayout` 接受布尔旧签名或课程上下文）。3 处形参透传例外（ppt.js resolveExportStyle → exportCoursePpt 3 个调用方都传库里课程；course-flow-segments pptPayloadFromDb ← sx.notebook；knowledge-graph normRulesBlock ← 7 处生成链都传库里课程），门禁逐条核对理由。
- **导出主题（拍板⑤收口）**：`resolveExportStyle` 改读 `teaching-mode.exportThemeOf` = 规范包 `ppt.exportTheme`：包规定主题（广纺织 gft_standard）→ 原强制逻辑，广纺织 84 组旧断言 + 金样 export-style 20 组全等；为空（通用 / cmri-fde）→ 按所选模板，未选 magazine_editorial，主色不强制；主题名不存在按"没规定"。
- **C3 数据**：新内置包 `src/main/norm-packs/cmri-fde.json`（flexible / reference / exportTheme 空 / 参考必传 / units 只有 60 分钟与 2 学时 / 2 条追加规范放 `prompts/norm-packs/cmri-fde/*.md`，H5），match=null——**不参与兼容判定**（norm-pack.js 分 BUILTIN_PACKS〔判定〕与 EXPLICIT_PACKS〔只供显式选用〕，C1 的 3289 组判定不变）。平台表 `norm_packs(id, version, doc, status, created_by, created_at, PK(id,version))`；存取 `src/main/services/norm-pack-store.service.js`：内置 + 库内合并列出、库内包不许用内置 id、库内包 match 恒 null、版本不可变（编辑 = 插入 version+1，永不 UPDATE）、extraRules 选包时落成快照文字。
- **偏离指令一处（schema.sql）**：norm_packs DDL 没进 schema.sql，放 `src/main/database/pg/schema-norm-packs.sql`，store 首次使用时幂等建表。原因（实测坐实）：pglite 执行每条 DDL 都调 Date.now()，金样捕获器用单调假钟，schema.sql 多一张表 → 其后时间戳整体偏移 → 金样 4 例 infographic 链的 `promptSha`（对**未规范化**原文求哈希；规范化后的 prompt 全文逐字相同）全变。按"金样变化即回退"改成按需建表，金样 25/25 不动。**金样仪器缺陷待拍板**：capture-gz-golden 的 infographic promptSha 应改为对 canon 文本求哈希（需老师批准后 `--write`，只改 4 个哈希值）；不修的话 D0（teacher_feedback 表）同样会撞。
- **白名单修复**：db-pg / db-simple `createNotebook` 白名单加 `normPackRef` / `normPack`；只在带了 normPackRef 时才写这两个键——没选包的课程字段集与改动前逐字相同。verify-db-pg-parity +5 步（两后端建课带快照 / 读回 / 没选包无键 / 升级快照 / 更新选包）。
- **通道**（新 `src/main/ipc/v2/norm-pack.handlers.js`，经 _registry）：`v2:normPackList`、`v2:normPackApply{notebookId,id,version?}`（写 normPackRef + 快照；units 只在此时写且只填老师没填的——值为空/0，H14，同 school-preset.apply）、`v2:normPackUpgrade{notebookId}`（换最新版快照，units 不动）。preload 3 个方法；gen-job-channels EXCLUDE 3 个（job-channels.json 仍 51）；ipc-map / verify-matrix 重生成（32 文件 / 264 channel，gate 42 步）。管理员 `GET/POST /api/admin/norm-packs`（server.js，在 /api/admin/* 平台管理员鉴权之后，同一道 403；JSON 账本回 501）。
- **注入**：`knowledge-graph.contextInjectionText` 末尾追加「## 学校教学规范（本校规定，与课程事实冲突时以课程事实为准）」块（标题在 `prompts/norm-packs/extra-rules-block.md`），规则只经 `teaching-mode.normExtraRulesOf` 取快照文字；为空不输出——广纺织 / 通用包 extraRules 为空，金样逐字不变。
- **开课 IntakeCheck**：`normPackRef` 按对象 `{id,version}` 认（原来 String(对象) 也算真，偶然正确）；缺项文案改为先提规范包。
- **前端**：新 `src/renderer/src/v2/flow/NormPackPicker.jsx`（行内列表、无弹窗；当前包 / 升级按钮 / 选用后回报带出与保留的学时项），接开课向导「学校规范包」一项（学校预设并列收进"或者只选学校预设"折叠区），高级模式 BasicInfoPanel 加一行入口（选完重读表单防旧值回写）。V2App 未动。
- **断言**：新 `scripts/verify-norm-pack-store.js` 55 条（进 gate，norm-golden → norm-pack → norm-pack-store；`npm run verify:norm-pack-store`）：① 静态扫描 21 处调用 + 例外核对 + 运行时门面结论；② 金样捕获器新增对照例 `gz-bound-fde`（广纺织学校 + 广纺织课名 + 显式选 cmri-fde，`--cases bound`，不进金样）：11 条调模型的链 prompt 变体与金样 fde 例逐一相同、五段标志词计数逐链相同、设计 / 导入 phaseMode=flexible、导出 20 组同 fde、信息图 flex、追加规范进 7/7 条注入链、金样 4 例零规范块；③ 存取层（pglite）；④ HTTP 端到端：真起 server.js + fetch 替身预加载，管理员 POST 新建「测试校规范包」→ 老师列表可见 → 选包 → `v2:generateDesign` 的 prompt 为 design-flexible 且含测试校规则 → 再 POST = 第 2 版、已绑课程仍第 1 版 → upgrade；非管理员 GET/POST 403；⑤ 接线。变异自测：batch-review 去掉 normPack → ① 挂；design.handlers 去掉 normPack → ①②④ 共 6 条挂。改口 2 条：verify-teaching-mode ⑦ 信息图源码正则（`lessonInfographicLayout(fivePhase)` → `(notebook)`，仍 88/88）、verify-course-flow ⑤ 导出源码正则（认 `exportThemeOf`，仍 188/188）。verify-ui-flow-v1 56 → 63（新课 F：真点「选用」cmri-fde → 清单该项变绿、库里引用 + 快照、老师填的 45 分钟不动）。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate` → **EXIT=0**（gate.log 零 ✗；norm-golden 25/25、norm-pack 32/32、norm-pack-store 55/55、course-flow 188/188、ui-flow 63/0、ui-seeded 44/0、admin-console 35/0）；gen-knowledge-maps --check / gen-job-channels --check 无漂移。
- **真 API**（开发 key，tag=experiment，pglite + 真 handler，各 1 节设计 + 课件整节单，不配图，无素材）：广纺织课绑 gztextile——设计启授创展拓 5 段、课件 13 页含「展示互评反馈」页、大纲走五段原件、prompt 零规范块（0/15）；16 次调用 / 11.9 万入 / 1.0 万出 / ≈¥0.116 / 2.5 分钟。FDE 课绑 cmri-fde——units 带出每学时 60 / 每次课 2；设计 4 个自拟环节（概念讲解 / 部署演示 / 分步实操 / 核验点评）、课件 11 页无互评页、含「验收标准」页、设计与课件请求 11/13 带追加规范；14 次 / 10.2 万入 / 0.9 万出 / ≈¥0.099 / 2.0 分钟。合计 30 次 ≈ ¥0.215。
- **仍可能翻车**：① 广纺织学校但选了 flexible 包的课，course-profile 的服装领域词表仍按课程名注入（不是五段，标志词计数与 fde 相同，但行业措辞偏服装）——课程画像表未迁入包；② v2:normPackList 对所有老师列出全平台库内包（学校名互相可见），多校上线前要按学校过滤；③ 快照在选包时解析规则文字，内置包规则文件改了已绑课程不会自动变（需升级；内置包版本号要跟着涨，否则 upgrade 判"已是最新"）；④ 真 Postgres 多进程首次并发建表只按错误文案重试一次，未实测；⑤ 选包不改 school 字段，老师填的校名与包不一致时以包为准（判定走快照），界面没提示；⑥ 金样仪器缺陷见上，未修。
## 2026-09-30 D 前两项拍板（按推荐）
- ①金样检测器：信息图链 promptSha 改对规范化文本（去时间戳等易变量）计算；老师批准只重写这 4 个哈希值，prompt 原文与其它金样一字不动。重写经 `capture-gz-golden.js --write` 执行并在本条下记录执行结果。
  - **执行结果（2026-09-30 D0/D1 会话）**：先备份旧金样，并用改动前代码重捕获一次——与旧金样逐字节相同（81 个链文件 + manifest + texts）。`capture-gz-golden.js` 信息图链改为 `promptSha: sha256(canonString(prompt))`（canonString 即 texts 全文用的规范化：CRLF→LF、ISO 时间戳→`<ts>`、本机路径→`<DATA>/<ROOT>/<TMP>`，并导出）；`verify-norm-golden` ① 新增一条自检：每例 `promptSha === sha256(result.prompt)` 且 prompt 已是规范化后的文本（再规范化一次不变）。随后 `--write`。**一次性核对**（scratchpad `golden-rewrite-check.js`，前后逐键比 manifest）：manifest 247 个键里只变 4 个——`cases.{gz-full,gz-alias,gz-noschool,fde}.infographic.resultSha256`；texts.json 逐字节相同（618,449 字节）；81 个链文件只有 4 个 `infographic.json` 不同，差别只在 `promptSha`（去掉它其余逐字相同）。prompt 原文、其它金样一字未动。
  - **新表不再让金样变化（用 D0 新表实测）**：代码不动（review.handlers 用改动前版本）、只把 teacher_feedback 的 DDL 临时追加进 schema.sql 重捕获 → 4 例 × 20 链与新金样**逐字相等**（C3 当时同样操作会让这 4 个哈希变）；schema.sql 已恢复，D0 仍按需建表。
  - **另一处仍敏感（如实报）**：D0 初版在只读的 `v2:reviewStageBatch` 里每次多查两次库（哪怕只查目录表、或表已在 schema.sql 里），其后 3 例的报告 `spanMs / totalSpanMs` 差 1ms——pglite 每次写文件都取一次假钟时间，**查询次数**会改变其后的时间刻度。D0 改为"课程没记过反馈就不查库"（课程标记 `hasTeacherFeedback`）后金样逐字相等。若以后某条链必须多一次查询，要么同样避开，要么请老师批准把报告里由假钟算出的耗时字段也纳入规范化（会再动报告链的 4 个结果哈希）——这次**没有**扩大规范化范围。
- ②规范包可见性：`v2:normPackList` 只列 内置通用包 + 本校可见的包 + 本课程已选用的包；平台管理员新建学校包时指定 `visibleTo`（学校 / 租户列表）。放进 D0 一起做。
## 2026-09-30 D 前拍板②落地：规范包可见性（visibleTo）
- **规则（唯一判定入口 `shared/norm-pack.packVisibility`，经 `teaching-mode.normPackVisibility` 调；铁律 6）**：本课程已选用的包一律可见（便于升级）→ visibleTo 含 `*` → 课程学校名在 visibleTo 里，或学校命中该包 `match.schoolPattern`（内置广纺织含存量别名「广州纺校」；只看学校、不看课程名）→ 租户 id 在 visibleTo 里；都不中 = 看不到。visibleTo 空 = 仅平台管理员可见。
- **内置包补字段**（版本号不涨：可见性不改课程行为）：generic-flexible `["*"]`、gztextile `["广州市纺织服装职业学校"]`、cmri-fde `["中国移动人工智能研究室"]`。
- **通道**：`v2:normPackList{notebookId?}` 只列看得到的（不带 notebookId 只按租户 id 判 → 一般只剩通用包）；老师侧不回 visibleTo 名单；`v2:normPackApply` 也按可见性拦——硬选看不到的包回 `PACK_NOT_FOUND`，与「不存在」同一句，不带包名。`/api/admin/norm-packs` POST 接受 visibleTo（数组或逗号 / 顿号 / 换行分隔，去重，单项 ≤80 字、≤50 项），GET / POST 回带 visibleTo。**visibleTo 不进课程快照**（别校名单不留在课程里）。preload `normPackListV2(payload)`；NormPackPicker 传 notebookId。
- **改口 2 处**：capture-gz-golden 的对照用例 gz-bound-fde（广纺织学校 + cmri-fde）改走服务层 `applyToNotebook`（= 平台侧绑定；它测的是"快照压过校名"，广纺织学校的老师现在看不到 cmri-fde）；verify-ui-flow-v1 课 F 的学校改为中国移动人工智能研究室，断言由「列表含广纺织 / 通用 / cmri-fde」改为「只有通用 / cmri-fde，页面上不出现广纺织校名」。
- **断言**：verify-norm-pack-store 55 → 77（⑥ 可见性 19 条：甲 / 乙 / 广纺织 / 别名 / 空学校 / 中国移动 / 租户 id / 已选用 × 2 / 空名单仅管理员 / 老师列表无名单 / 校验 / 真通道甲校看得到乙校看不到 / 硬选拦 / 快照无名单 / 新版收窄后已选用仍可见可升级 / 无课程只剩通用 / 单一入口；④ HTTP 改口 + 3 条：A 校（中国移动）老师看不到 B 校包名、硬选拦、已绑课程列最新版）。
## 2026-09-30 课程会话重构 D0 落地：反馈台账入库（teacher_feedback · 租户隔离 · JSONL 双写，未提交）
- **表**：`teacher_feedback(id bigserial, tenant, notebook_id bigint, kind reject|ignore|steer|sample_edit, lesson_number, stage, artifact_id, reasons jsonb, text, meta jsonb, created_at)` + 两个索引；DDL `src/main/database/pg/schema-teacher-feedback.sql`，存取模块 `src/main/services/teacher-feedback-store.service.js` **首次写入**时幂等建表（读路径不建表）；每条 SQL 带 tenant。
- **三个通道名与返回形状不变**（review.handlers）：`v2:rejectArtifact`（escalate / totalRejects / machineMissed，服务器账本只数本租户）、`v2:getRejectLedger`（records 最近 200 条 + stats；本租户一条没有 → `{records:[], stats:null}`，同旧"文件不存在"）、`v2:reviewIgnoreFinding`（回旧记录形状）；`v2:reviewStageBatch` 的忽略过滤与附带 rejects 按租户。库行还原的记录键与键序同旧 JSONL，门禁验证与双写那一行逐字相等（含 at）。
- **只读复核不查库的条件**：课程标记 `notebook.hasTeacherFeedback`（记第一条反馈时写上）；没标记就不查——省查询，也是金样必需（见上条①「另一处仍敏感」）。B 校同 notebookId 的课没有 A 校写的标记，天然隔离。
- **JSONL 双写一版**：reject / ignore 仍追加到 `.claude/autopilot/*.jsonl`（只追加、不改写既有行；目录可用 `YUKE_FEEDBACK_JSONL_DIR` 改，门禁全部写临时目录）。**依赖查清**：`report-dossier.readLedgers`（:267，过程留痕计数）读 JSONL——改为取存取模块的同一目录，计数口径不变；夜跑 `gap-engine` 实查**不读**这两本（它读 gap-runs/ 与 dev-api-usage.jsonl），无依赖。steer / sample_edit 只进库。JSON 账本（db-simple）：只读写 JSONL、不打标记、不碰库，与改动前一致。
- **存量迁移**：新 `scripts/deploy/import-feedback-jsonl.js`（默认演练，`--apply` 写库）：旧 JSONL 无租户字段，按 notebookId 在 notebooks 表找**唯一**拥有者才导，多租户同 id / 找不到课 → 跳过并列出；幂等；导入后给课打标记；不重复追加 JSONL。**部署后需老师在服务器跑一次**，否则部署前点过的「忽略」会重新冒出来。
- **断言**：新 `scripts/verify-feedback-ledger.js` 26 条（进 gate，course-flow 之后；`npm run verify:feedback-ledger`）：① pglite 两租户同 notebookId（忽略 / 不满意 / 复核 rejects / 统计互不影响，第三租户同 id 也看不到）、形状、双写逐字、只读复核不建表、标记、steer 只进库、存量导入（演练 / 导入 / 幂等 / 跳过多租户与找不到）；② JSON 账本子进程：13 步操作喂给**冻结的旧 handler**（`fixtures/feedback-ledger/legacy-review.handlers.js.txt` = 1cc2e18 版，sha256 锁）与新 handler，返回值与 JSONL 内容（去 at）逐项相等；③ 接线。变异自测：去掉 list 的租户条件 → 5 条挂。改口 1 条：verify-workspace-canvas-v1「忽略台账按节+code 精确忽略」的源码正则由 `IGNORE_LEDGER` 改认 `feedback.list('ignore', …)` / `feedback.record('ignore', rec)`。
## 2026-09-30 课程会话重构 D1 落地：老师偏好存取 + 注入（未提交）
- **存取**：`src/main/services/teacher-prefs.service.js`（除 load / save / proposeMany 三个薄 IO 外全是纯函数）；`notebook.teacherPrefs = {v:1, items}`，条目字段按方案 §2.5；db-pg / db-simple createNotebook 白名单加 `teacherPrefs`（只在带了才写，没带的课程字段集不变），verify-db-pg-parity +5 步。规范化去重（NFKC 全半角 → 小写 → 去标点 / 符号 / 空白）；字二元组 Jaccard ≥ 0.8 同义合并（保留新的文字与来源、hits+1、已生效不降级；只比同作用范围、未停用的）；生效 ≤10 条、整块 ≤600 字（按"全部生效条目拼成一块"算），超出留 proposed 并回原因；注入时再兜一次（数据绕过通道也 ≤10 条 ≤600 字）；语义冲突不判，面板提示老师停用其一。
- **映射（零 AI，H5）**：`prompts/teacher-prefs/reject-reasons.md`（REJECT_REASONS 5 个码 → 规范句，other 不映射，零数字）；块标题 `prompts/teacher-prefs/block-header.md` 逐字为方案原文。不满意（v2:rejectArtifact）→ 规范句 + 老师原话写成 proposed（来源 reject_ledger，环节 = 被否决那件，不限节）。
- **注入**：`knowledge-graph.contextInjectionText` 末尾追加 `prefsBlock`（唯一入口）；opts 新增 `stage`，**7 处调用**（设计 / 作业 / 测验 / 讲稿 / 微课 / 课件大纲+单页 / 课件补漏）都带本链环节；只注入 active、按环节过滤、lessonScope 只在该节、每条带【环节】标签；为空返回 ''。读偏好路径不取时间（金样捕获器是假钟）。
- **通道**：新 `src/main/ipc/v2/teacher-prefs.handlers.js`（经 _registry）：`v2:teacherPrefsList`、`v2:teacherPrefsSave{op: add|update|status|delete}`（手填超 120 字 TEXT_TOO_LONG；采纳超上限 PREFS_LIMIT）；gen-job-channels EXCLUDE（job-channels.json 仍 51）；preload `teacherPrefsListV2 / teacherPrefsSaveV2`；gen-knowledge-maps 重生成（33 文件 / 266 channel，gate 44 步）。
- **课程会话**：approveSample / steer 在转移落库后（原来只记 `segments.prefsLog`，保留）同时写 proposed 偏好 + 反馈台账一行：样章通过的理由 = `sample_edit`（全部环节、全课）；样章阶段一句话改 = `sample_reject`、验收阶段 = `steer`（环节 = 该件，「仅这节」→ lessonScope=[该节]）；勾的原因走映射表，老师原话另成一条。SteerBox 新传 `note`（老师自己那句话，与原因标签分开）；Act 返回多一个 `prefsProposed`。**我的解读**：指令「source 对应 sample_reject / steer」没说样章通过的理由归哪类，我归为 sample_edit。
- **前端**：新 `src/renderer/src/v2/flow/PrefsPanel.jsx`（提议：采纳 / 改写 / 丢弃；生效：改写 / 停用；已停用：放回提议 / 删除；手加一条；改写弹窗走 FlowModal = createPortal + .v2-modal-mask），接样章右栏（替换原「偏好提议」只读列表）与验收页页尾；前端不写通配符（「全部环节」发 `stages: []`，后端规整）。V2App 未动。
- **断言**：新 `scripts/verify-teacher-prefs.js` 43 条（进 gate，feedback-ledger 之后；`npm run verify:teacher-prefs`）：纯函数 19 条；**金样对照**（capture-gz-golden 新增两个对照用例，不进金样、不许 --write）：`gz-prefs-empty`（只有停用 / 提议）→ 20 链 22 个请求与金样 gz-full 逐字相等；`gz-prefs`（4 条生效 + 停用 + 提议）→ 6 条注入链 userPrompt 都含偏好块且 `after.replace(块,'')` 后与金样逐字相等（块 = 该链原有包装 + prefsBlock：设计 / 微课 `\n…\n`、课件 `- 上下文：…\n`、讲稿 `\n\n…`、测验 / 作业 `…\n`——原来 contextInjectionText 为空时这些包装也不出现），其余链逐字相等，停用 / 提议零出现，按节 / 按环节正确；产物除课程对象多了 teacherPrefs、报告里假钟耗时（pglite 写得多）外全等；两个后端真通道 11 步逐步一致；接线。变异自测：去掉「只注入 active」→ 6 条挂；Jaccard 阈值改 0.6 → 2 条挂。verify-ui-flow-v1 63 → 67：样章 SteerBox 真点「不满意」（原因 + 原话，全课）→ 后端 2 条 proposed（sample_reject / 教学设计 / 全课）→ 面板里「采纳 / 改写 / 丢弃」命中 → 真点「采纳」→ 面板变生效、库里 active、预览含这条 → 「改写」弹窗挂 body + .v2-modal-mask。改口 1 条：canvas「讲稿生成注入带其他节开场句」源码正则认 `{ artifacts, stage: 'lecture' }`。
- **真 API**（开发 key，tag=experiment；pglite + 真 handler；FDE 课 = 中国移动人工智能研究室 + cmri-fde，第 1 节设计 + 课件整节单 ×2，不配图，三类参考同 C3，其中风格参考写着「每页 3–5 条要点」）：对照（无偏好）12 页 keyContent = 3/5/3/3/3/3/3/4/4/3/4/3，**4 页超 3 条**、最多 5；经真通道加生效偏好「每页要点不超过 3 条」（stages:['ppt']）后重生成同一节：12/14 个请求带偏好块，12 页 = 3/3/3/2/3/3/3/3/3/3/3/3，**0 页超 3 条**。设计请求不带偏好块（偏好只给课件）。共 29 次调用 / 21.8 万入 / 1.6 万出 / ≈¥0.206 / 3.9 分钟（对照课件 ¥0.099、加偏好课件 ¥0.098）。样本只有 1 次对照，偏好与风格参考冲突时模型这次听了偏好，不代表每次都听。
- **门禁（D0 + D1 + 两项拍板一起）**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-09-30 08:46，gate.log 零 ✗，晚于全部源码改动；norm-golden 26/26、feedback-ledger 26/26、teacher-prefs 43/43、norm-pack-store 77/77、course-flow 188/188、db-pg-parity 通过、canvas 989/0、web-server 119/0、ui-shell 45/0、ui-seeded 44/0、ui-flow 67/0、admin-console 35/0）。第一轮 EXIT=1：verify-db-async 抓到 `teacher-prefs.savePrefs` 里 `db.updateNotebook` 未 await，补 await 后重跑。gen-knowledge-maps / gen-job-channels `--check` 无漂移。
- **仍可能翻车**：①真 Postgres 多进程下 teacher_feedback 首次并发建表只按错误文案重试一次（同 norm_packs），未实测；②部署后不跑 `import-feedback-jsonl.js --apply`，老师以前点过的「忽略」会重新出现；③偏好只进 userPrompt，L3 判官 / 校准集没覆盖"带偏好块"的 prompt（H15 视角：老师采纳偏好 = 改了该课的 prompt，判官口径没跟着校）；④同义合并阈值 0.8 偏严（「每页要点不超过三条 / 不要超过三条」0.70 不合并），面板会出现近义两条，靠老师丢弃；⑤偏好与课件参考 / 课程事实冲突时只靠块标题一句话约束，真 API 只验了 1 次；⑥课程标记 hasTeacherFeedback 靠记反馈时写课程，若写标记失败（只告警）复核不会读到那条反馈；⑦可见性的「租户 id」匹配只在 visibleTo 写了租户 id 时生效，没有接学校额度池的 schoolId。
## 2026-09-30 课程会话重构 D2 落地：样章改动 → 偏好 + 一句话引导全环节化（未提交）
- **样章改动识别**（零 AI）：`snapshotSample` 每件多记 `latestId / latestHash`（该节该环节最新一份，不论是否确认）；纯函数 `course-flow-outcome.diffSampleSnapshot` 比对进入样章待审时的快照与现在：现役件换份或哈希变 / 最新一份变（改完只存草稿）= 改过；快照记为「没有」、现在有 = 你补的；快照没记的环节 / 换节 / 被删不算。会话自己的重做在段结束时刷新快照，不算老师改的。`v2:courseFlowGet` 在样章待审时回 `sampleEdits`；现有课程 bootstrap 直接落样章待审时当场记快照（`flow-store.create` 加 sampleSnapshot 参数——原来这种会话没有快照，认不出改动）。
- **理由 → 偏好**：`approveSample{edits:[{item, reason}]}` 服务器重算改动清单（不信前端），**每条老师写的理由一条 proposed**（source.kind=sample_edit、stages=[该件环节]、lessonScope=null、来源件 id）；空白理由不算；不在改动清单里的理由不采信（回 ignored）；没写理由的只列出 + 反馈台账每件一行（hasReason 区分），不生成偏好；D1 的「满意在哪」总理由照旧成一条全环节提议。`segments.sampleEdits` 留审计。第一版不做 AI 归纳。
- **一句话引导全环节化**：`steer{item, note, reasons}` 任何环节都可带字（去掉 B2「非设计件不许带文字」限制）。顺序：校验（原话 >120 字 → TEXT_TOO_LONG，不计次数）→ 守卫（重做上限 3 照旧）→ **先写一条按节生效偏好**（`teacher-prefs.composeSteerText`：原话在前 + 勾的原因按 D1 映射表转规范句，合成一条 ≤120 字，放不下的原因句丢弃并回报；只点原因 = 规范句；lessonScope=[该节]、stages=[该件环节]、source.kind=steer）→ 登记重做（该件 + 本节下游，课件仍走整节单）；写不进生效（10 条 / 600 字上限）→ PREFS_LIMIT 不登记重做；转移落库失败 → 偏好回滚。设计照旧把同一句当 teacherInstruction。D1 的「steer 写 sample_reject / steer 提议」改为这一条生效偏好（**改口**）。「升为全课」= `v2:teacherPrefsSave update lessonScope=null`；SteerBox「仅这节 / 全课」单选去掉，改成提交后的按钮（`args.scope==='course'` 后端仍认，直接不限节）。
- **顺修（D1 遗漏，D2 断言抓到）**：课件（`generatePptPlan` 按 designId 取设计）与测验（按课件 metadata 取 lessonMeta）两处 `contextInjectionText` 的节次历来是 0 → 按节偏好在这两条链上永远对不上。`contextInjectionText` 新增 `opts.prefsLessonNumber`，**只给偏好块**用真节次；课程事实 / 本节知识层仍用原 lessonNumber（不然广纺织金样与存量课 prompt 都会变）。另：课件大纲规划本来就不走注入口，偏好只进单页详情（10 次调用里 8 次带）。
- **界面**：FlowSidePanel「你改过的 N 件」（后端 sampleEdits，每件一个理由输入框 + 刷新；左边切页签自动重读；样章通过弹窗写明改了几件、几条会成提议）；SteerBox 只交 {item, note, reasons}，成功后显示合成的那句偏好 +「升为全课」；验收「重做…」弹窗写成偏好后不关（给升为全课）；整课生成中的进度页与暂停 / 中断屏也挂 PrefsPanel（样章通过时的提议能边跑边采纳）。无新增弹窗；V2App 未动（F101）。
- **断言**：verify-course-flow 188 → 218（新 I 段 30 条；G③ 改口 1 条：「非设计件带字 → 拒」改测「原话超 120 字 → TEXT_TOO_LONG」）；verify-teacher-prefs 43 → 49（composeSteerText 1、⑤ steer 真 prompt 4、prefsLessonNumber 接线 1；④ 课程会话接线 1 条改口）；verify-ui-flow-v1 67 → 84（样章改动课 G 真点：改一件 → 刷新 → 列表恰好 1 行 → 真键入理由 → 样章通过 → 偏好面板出现 proposed → 真点采纳 / 改写弹窗；C 课 SteerBox 一句话 + 原因 → 生效偏好 → 升为全课；D 课验收对一件点重做 → 真键入 → activity=rework → 升为全课；静态 2 条；D1 的「样章不满意 → 2 条 sample_reject 提议 → 采纳」改口搬到 G 课）。capture-gz-golden 新增对照用例 `--cases steer`（不进金样、不许 --write）：写偏好前 20 链 = 金样；课件 / 讲稿 / 测验 / 作业 / 微课各一条按节偏好 → 第 1 节该环节 userPrompt 含这句话（8/10、3/3、1/1、1/1、1/1）、第 2 节零出现、去块后与金样逐字相等、调用次数同金样；设计两处（instruction + 偏好块）。变异自测 8 种全部被抓（偏好写成 proposed / 不限节 / 不看最新草稿 / 课件不传偏好节次 / 采信清单外理由 / 不回滚 / 原因不并入 / bootstrap 不记快照）。
- **真 API**（开发 key，tag=experiment，pglite + 真 boot + 真 Worker runOne 跑真重做段；FDE 课 = 中国移动人工智能研究室 + cmri-fde，第 1 节，三类参考同 D1，计划只含设计 / 课件 / 测验）：
  - 课件 steer「每页加一个客户现场的真实场景」：偏好写成 L1·课件生效，重做段单页详情 14/14 次请求带这句话；但**页面含「场景 / 客户 / 现场」的页数 2 → 2（正文页 2 → 1），这一次没见效**。我的推测：偏好块标题写着「不得据此编造素材」+ 平台基线「不编造」，而"客户现场的真实场景"素材里没有，模型选择不编；D1 那条「每页要点 ≤3 条」是格式约束所以生效。未改任何 prompt（要改块标题 / 基线属于 prompt 变更，需老师拍板 + H15）。
  - 测验 steer「题目全部改成情境题」：请求 1/1 带这句话；题干以「你…」情境开头 0/4 → **4/4**（预先定的关键词正则只数到 0 → 1，正则漏了「你在 / 你完成」这类开头，如实报两个数）。
  - 合计 33 次调用 / 22.6 万入 / 1.9 万出 / ≈¥0.219 / 5.0 分钟（设计 ¥0.008、对照课件 ¥0.107、课件重做 ¥0.097、对照测验 ¥0.004、测验重做 ¥0.004）。脚本与报告在会话 scratchpad/d2。
- **仍可能翻车**：①**生效上限按全课算**：每次 steer 都新增一条按节生效偏好，10 条上限是全课共用的（按节条目永远不会同时注入同一条链，但仍占名额），多节多次 steer 后很快 PREFS_LIMIT，老师得去停用旧的——建议改成"按某条链实际会注入的条数"算上限（方向性改动，待拍板）；②样章通过写的是提议、批量同时就开跑，老师不及时采纳则整课不带这些理由（按指令保持 proposed）；③需要"新素材"的一句话（客户现场场景）真 API 未见效，见上；④课件大纲不带偏好，结构类要求（"加一页案例"）只能影响单页；⑤样章待审期间每次 Get（空闲 30 秒一次）要重算 6 件快照（12 次列产物），大课可能偏慢；⑥老师在高级模式里做的任何改内容动作（含单页重配图写进 content）都算"改过"；⑦UI 门禁里"改一件"是用页面同一套保存 / 确认接口改的，编辑器本身没真点；⑧真 Postgres 多连接下"先写偏好、转移失败回滚"只在 pglite 验过。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-09-30 09:50，晚于全部源码改动；gate.log 零 ✗；course-flow 218/218、teacher-prefs 49/49、norm-golden 26/26、norm-pack-store 77/77、feedback-ledger 26/26、canvas 989/0、web-server 119/0、ui-shell 45/0、ui-seeded 44/0、ui-flow 84/0、admin-console 35/0）；gen-knowledge-maps / gen-job-channels `--check` 无漂移。广纺织金样逐字全等（norm-golden 26/26；steer 对照用例写偏好前 20 链 = 金样）。
## 2026-09-30 部署准备小批次：试点开关网页化 + 旧反馈 JSONL 启动自动导入 + 偏好上限按链算（未提交）
- **目标**：本轮提交上线后，老师只用浏览器（平台管理员登录 + 控制台）完成全部部署后步骤，不再需要 ssh（root 密码被拒，见 09-13）。老师操作清单在本会话 scratchpad `deploy-steps.md`（不进项目）。
- **① 课程会话试点开关**（`src/main/v2/flow-pilot.js`，仍是唯一判定入口）：照 09-13 credit-meter 先例改为 **env `YUKE_FLOW_PILOT` 设了（非空）就以 env 为准**；没设时读数据目录标记文件 `flow-pilot.json`（`{"tenants":[…]}` / `{"all":true}`；3 秒缓存；坏 JSON 按"没开"算并在状态里报错；先写临时文件再改名）；都没有 = 谁都不开。平台管理员 `GET/POST /api/admin/flow-pilot {tenants?:[], all?:bool}`（沿用 /api/admin/* 同一道 403；POST 整份替换，空 = 关闭删文件；租户 id ≤80 字、≤200 个，超了 400 BAD_TENANT）。网页与 Worker 共用数据目录 → 天然一致、免重启。租户 id = 登录后 `/api/me` 的 `userId`（邀请码或其 accountId 规整后的字符串）。管理页（/admin）原来没有计量开关这类 UI，按指令**只做接口**，控制台命令写在 deploy-steps.md。`pilotOf` 结论多带 `source`（env/flag/none）。
- **② 旧反馈 JSONL 自动导入**：生产 JSONL 真实位置查清 = `/opt/yuke/app/.claude/autopilot/`（代码目录；systemd 单元没设 `YUKE_FEEDBACK_JSONL_DIR`）。`reject-ledger.jsonl` 在 .gitignore 里；`review-ignore-ledger.jsonl` 是**入库文件**且服务器上被追加过——deploy.sh 正常走 `git pull --ff-only`，进来的提交没碰它就原样保留（本地 origin/main..HEAD 的提交都没碰 `.claude/autopilot/`）；只有 `--rollback`（`git reset --hard`）会把它打回仓库版。所以导入读存取模块同一个 `jsonlDir()`，并在新版**第一次启动**就导。实现：`scripts/deploy/import-feedback-jsonl.js` 新增 `autoImport / lastImport`（手动入口 `node … --apply` 保留）；`server.js` listen 后 3 秒调一次（只 API 进程、只服务器账本、`YUKE_FEEDBACK_AUTOIMPORT=0` 可关）；幂等两层 = 数据目录回执 `feedback-jsonl-import.json` 记两本 JSONL 的 sha256 指纹（没变整趟跳过、零查询）+ 原有逐条内容去重（租户+类别+notebookId+时间+文字）；表改为真有一条要写才建；失败只告警 + 回执 ok:false（不记指纹，下次启动再试），不阻断启动。管理员 `GET /api/admin/feedback-import` 看回执、`POST` 强制重跑。
- **③ 偏好生效上限改口径**（`teacher-prefs.service`，判定只在 `limitProblem` 一处；steer 的 PREFS_LIMIT 经 `addItem` 同一处判）：**按链算**——这条偏好会进入的每条链（环节 × 节次；不限节的条目按全部出现过的节次 + "其余节"算）实际注入条数 ≤10、块 ≤600 字；全课生效另设宽上限 60。拦下时文案点名那条链（如「第 3 节·测验」）。改写（改文字 / 环节 / 节次）按改后会进入的链重判。`limitsOf` 回 `activeCount`（全课）/ `chainCount`、`blockChars`（最满那条链）/ `worstChain` / `maxActiveTotal`；PrefsPanel 顶部一行改成「生效 N/60 条 · 最满一处 x/10 条、y/600 字」。注入时的兜底（每条链 ≤10 条 ≤600 字）不变。
- **断言**：verify-course-flow 218 → 230（试点 10 条：标记文件名单内 / 外 / all / 坏文件 / 无文件、env 优先 ×2、真通道 Get / Open、另起进程（= Worker）同读、名单改别人后两进程同时变、POST 空 = 关、超长拒、标记文件名只在 flow-pilot.js；上限 2 条：18 条按节生效后 steer 仍生效并登记重做、同节同环节第 11 条 PREFS_LIMIT 点名链）；verify-teacher-prefs 49 → 55（9 节各 steer 2 次不触发、同节同环节第 11 条触发 + 手动采纳也拦、不限节条目按它进入的每节算、全课 60 宽上限、改写挪进满链拦）；verify-feedback-ledger 26 → 31（跑三次条数不变 + 指纹跳过、追加一行只导新增、失败不抛只回执、真起 server.js 导入必失败 healthz 照通、JSON 账本不导）；verify-web-server 119 → 125（普通码 403 且不写文件、管理员写名单 + 另起进程同读、all / 关闭 / 超长 400、env 优先、导入回执 403/200）。改口 0 条（旧断言全部照过）。变异自测：上限改回"全课共用 10 条" → teacher-prefs 5 条挂。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-09-30 10:14 开跑、10:17:44 结束，晚于全部源码改动；gate.log 零 ✗；course-flow 230/230、feedback-ledger 31/31、teacher-prefs 55/55、norm-golden 26/26、norm-pack-store 77/77、canvas 989/0、web-server 125/0、ui-shell 45/0、ui-seeded 44/0、ui-flow 84/0、admin-console 35/0）；gen-knowledge-maps / gen-job-channels `--check` 无漂移。广纺织金样逐字全等（金样捕获走 boot.js 不走 server.js，自动导入不进金样链）。DECISIONS 超 700 行前把 2026-09-10 一条移到 `.claude/archive/decisions-2026-09-10.md`（原文一字未改）。
- **仍可能翻车**：①真 Postgres 上首次自动导入与 Worker 同时写反馈只靠内容去重兜底，未实测；②回滚（reset --hard）后若再前进部署，代码目录里 review-ignore-ledger.jsonl 已被打回仓库版——库里已导的不受影响，但回执指纹会变、再跑一次（按内容去重，不重复）；③多租户同 notebookId 的旧记录照旧不导（ambiguous 计数在回执里）；④试点开关只有接口没有管理页 UI，靠控制台命令；⑤PrefsPanel 那一行文案改了，UI 门禁只断言 activeCount，没断言新文案。
## 2026-09-30 批量复核「点哪一节都跳到第 9 节」
- **根因**：预览/去修 → switchDesignLesson 切到第 N 节（getDesignDataV2 带 artifactId，正确）；随后 SSE 失效事件 1.2s 防抖触发 loadNotebookContext，里面 `getDesignDataV2(notebookId)` 不带 artifactId → 后端回「最新更新的一份」（第 9 节）覆盖了刚切的节。每次点击都会触发一次失效事件，所以表现为「点哪节都跳到第 9 节」。
- **修复**：V2App 加 designKeepRef（同课时记住当前设计 artifactId），loadNotebookContext 重载设计时带上它；换课或当前节已删，后端照旧回落最新。V2App 行数不增（4965）。
- **断言**：verify-workspace-canvas-v1 F136（源码守卫）。ui-seeded 种子只有 1 节设计，行为级真点未覆盖，挂账。gate EXIT=0。
## 2026-09-30 课件参考：池内素材被当成风格参考 → 参考可改用途 + 已选用按用途 + 未标用途候选（老师线上反馈，未提交）
- **现象**：9 份课程 md（01-how-we-claude-code.md … 09-agent-battle.md）想当内容素材，风格页签横幅「9 份对口素材（标了学样式）」，选用后全成风格参考（已确认 1 · 8 待确认），内容素材 0；内容页签同一批全显示「✓ 已选用」没法再选；参考列表没有改用途入口；待确认横幅全是「未命名」。
- **「学样式」从哪来（核实部分 / 推断部分分开）**：全仓给素材写 tags 只有三处——上传与课程库转入时 `file-ingest.autoClassify(文件名)`、素材池「🏷 用途（点选可改）」圆钮（MaterialStage，老师手点即存）、网址素材 `['网页链接']`；服务器端（saveCourseMaterials / adoptWebMaterial / knowledge 标注）只原样存或展开，不写 tags；NAME_RULES 自 08-23 入库未改。实测 9 个文件名不命中任何规则（autoClassify 回空、autoTagged=false）；老师截图里它们同时出现在内容页签（= 同时带 style 与 content/example），autoClassify 从不产出这种组合 → **最可能是老师在素材池圆钮上手动点亮了「学样式」（连同讲内容/举例子）**。未上生产库核对；可看这 9 条是否 `autoTagged:false` 且 tags 含 style 来坐实。
- **修**：新增 `src/renderer/src/v2/workbench/ref-purpose.js`（纯规则唯一一份）：`changeRefPurpose` 风格参考⇄内容素材只改 purpose，内容 / 解读 / 已确认不变；改成风格参考且已确认时沿用「风格参考只留一份」把旧的退回待确认；解读中 / 配图风格 / 目标用途已有同一份 → 拒并说明原因；`usedPoolKeys` 已选用按 (用途, 文件名)；`poolCandidates` 风格页签只列学样式，内容页签先举例子/讲内容、后未标用途（标「未标用途」），候选行显示当前用途并复用「去素材池改标签」指路。PptStage 参考卡片加「改为：…」（走参考清单同一条 `v2:savePptReferences` 落库，状态行提示「仍是已确认」）；待确认横幅改读 `filename`（原读 fileName 永远取不到）。服务器闸门结论形状不动（广纺织金样冻结了它，首版把 counts 并进结论即被 norm-golden 拦 25/26，已撤回），只在 `v2:pptReferenceGate` / `v2:savePptReferences` 返回里多带 `counts`（`confirmedCounts`）。V2App 未动。
- **断言**：verify-ppt-reference-gate 64→85（⑧ 21 条：改用途纯规则 7 / 已选用与候选 4 / 落库后服务器计数 风格-1 内容+1、结论改缺风格参考、真 generatePptPlan 读库被拦、改回复原 5 / 真清洗白名单保留 purpose 与 confirmed / 接线与横幅源码 4）；verify-ui-seeded-v49 44→68（种三份池素材、解读走路由桩不调 AI，真点 + elementFromPoint：风格选用确认 → 改为内容素材 → 两页签计数与服务器计数随之变；内容页签未标用途可见且排最后；同一素材两页签各选一次；横幅显示文件名；刷新后照旧）。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-09-30 12:28:11 开跑、12:35:19 结束，晚于全部源码改动；gate.log 零 ✗）：ppt-reference-gate 85/0、norm-golden 26/26、canvas 990/0（B9 源码正则改口 1 条：规则收口到 ref-purpose，首跑被它拦下 989/1）、web-server 125/0、ui-shell 45/0、ui-seeded 68/0、ui-flow 84/0；gen-knowledge-maps / gen-job-channels `--check` 无漂移。DECISIONS 超 700 行前把 2026-09-11 一条移到 `.claude/archive/decisions-2026-09-11.md`（原文一字未改）。
- **仍可能翻车**：改用途后解读仍按原用途写（风格解读当内容素材用信息量偏少，状态行提示可「✎ 重新编辑」重写）；只标「学样式」的素材仍不进内容页签候选（要么在参考列表改用途、要么去素材池改标签）；改用途按数组下标定位，与同一帧的解读回写理论上可能错位（沿用 removeRef 同一做法，未实测到）。
## 2026-09-30 批量「重新开始」按钮点了没反应
- 根因：按钮有响应，但开跑前校验（FDE 课为参考模式，课件参考三类未确认齐）把本批拦下；拦截原因 `batch-preflight-error` 渲染在批量面板最顶部，老师滚到按钮处看不见，以为按钮坏了。
- 修复：拦截原因改为紧贴操作按钮上方显示（唯一一处，role=alert）。canvas F137 源码守卫。gate EXIT=0。
## 2026-09-30 服务器批量「停止」要等很久 + 「正在生成第null节」
- 根因：服务器运行单按节停——点停止只打取消标记，调度在节与节之间检查；正在做的节（最多同时 2 节）会做完并保存，每节课件约 1–3 分钟，所以停止要等。页面文案沿用页面端批量的「已秒停、砍掉在飞 AI 请求、当前节不会落库」，对服务器模式是错的，老师以为卡住了。另：两节之间 / 收尾时 active 为空，进度行拼出「第null节」。
- 修复（本次只改如实告知）：服务器模式停止文案改为「做完手上这一节就停、已做完的保留」；无当前节时显示「准备下一节 / 正在收尾」。canvas F138 守卫。DECISIONS 入口超 700 行，按惯例把 2026-09-13 两条移入 `.claude/archive/decisions-2026-09-13.md`（原文未改）。
- 待老师拍板：是否做「真秒停」（取消信号传进子 handler，课件单页生成之间检查并中止在飞 AI 请求；中止的节不落库）。
## 2026-10-01 课件封面配图画出「驭课」与巨大的「cwc workshops」→ 出图前提示词消毒 + 锚点保存校验（老师拍板，未合并）
- **根因（四条）**：①提示词显式要求画字（「请用 cwc workshops 英文字样替代」）；②否定句里引号包着要禁止的词（「不要出现"驭课"的中文文本字样」——绘图模型对否定理解差，反而画出来）；③锚点名含品牌词「驭课方块吉祥物」（锚点库是主会话给老师的）；④配图风格参考的解读可能带「标题 / 字体」描述。原有 enforceNoTextInImage 只剥「思维导图 / 图表」类词再追加零文字硬约束，拦不住①②③。
- **消毒（唯一实现 `src/shared/image-prompt-sanitize.js`，唯一调用点 `v2-stage-helpers.buildPptLockedPrompt`——所有课件配图都经它拼 prompt 再进 enforceNoTextInImage）**：逐短句处理，**没有规则命中就原样返回**。整句删：否定句（不要 / 避免 / 禁止 / 严禁 / 不得…+出现 / 有 / 画 / 写…，或否定词后 15 字内提到文字类；「分别 / 区别」里的「别」不算）、要求画字的短句（字样 / 写着 / 写有 / 印有 / 标注为 / 标语 / 用…替代 / 替换为…）。片段删：成对引号 "" “” ‘’ '' 「」 『』 里的内容；书名号《》连内容删（证据：本仓库里《》只包书名 / 教材名 / 页标题，画进图就是印着书名的书）；≥2 个连续拉丁字母词（白名单 3D / 2D / AI / VR / AR / MR / XR / LED 保留；单个拉丁词如 XMind、T台 不动）；产品名「驭课 / Yuke」（常量，理由：它出现在给老师的锚点库与示例里，永远不该画进任何学校的课件）、课程名（notebook.name ≥4 字，连同「（…）/ -…」前的主名）、学校名（notebook.school ≥3 字）——学校 / 课程不硬编码，runtime 两处拼装（主拼装 + 预审拦截降级）从 notebook 取。主体删空 → 回落本页页型的默认教学场景（sceneMap，即「页面主题相关的教学场景」；sanitizer 单独调用时返回「页面主题相关的教学场景插画」），不报错。系统骨架（sceneMap / 人物规则 / 零文字铁律 / NO_TEXT_DIRECTIVE）不过消毒。消毒前后差异写日志 `[image-prompt-sanitize] P{页} 消毒：规则：被删片段…`（不进图）。
- **风格附加文字**：生成时附加的风格只有 globalImageStyle（整门课「配图风格参考」解读 directive）与页级 referenceImageDirective（同一个变量 effectiveImageStyle），同样过消毒，另删含 标题 / 字体 / 字号 / 排版 / 大字 / 衬线 / 粗体 / 书法 / 艺术字 / logo / 水印 的短句（「无任何文字」这类纯否定描述保留）；删空 → 回落模板默认风格。visual-world 没有单独的风格层（头注释：渲染层就是 directive）；模板自带 imageStyle 是系统骨架，未动。
- **锚点保存校验**：`v2:saveVisualWorld` 用同一份规则（anchorTermIssue：品牌 / 课程 / 学校名、引号、白名单外的拉丁字母词）——新写进来的不合格条目拒收不落库，返回 `rejected:[{term, reason}]`，原因「锚点只写画面里的东西，名字/文字不要写进去」+ 具体哪一处；库里已有的不合格条目（存量）**保留**并返回 `flagged`；`checkOnly:true` 只查不写（面板读取时取存量标记，不新增 IPC 通道）。VisualWorldPanel：红框列被拒条目与原因（role=alert），黄框列存量需改名条目。AI 抽取 / 零 AI 种子不过校验（改了会动广纺织金样里的叙事板锚点块；品牌词靠出图消毒兜底）。
- **广纺织回归**：金样不覆盖出图链 → 新冻结 `scripts/e2e/fixtures/image-prompt-sanitize/gz-samples.json`：153 条广纺织配图提示词（2026-05-17 真 AI 整课实测 5 节、视频分析期 c1 课件、r2 真机输出、L3 校准集 C、C0 金样 3 例课件页）+ 改动前（HEAD df4ec98）两套模板的整段出图 prompt。结果：**124 条逐字不变**；29 条有删，逐条核过都合理——课程名 27 处（24 条是批量补提示词模板 `课程名·页标题：…` 的前缀；3 条真样本「摆放着服装产品传播思维导图」「分享服装产品传播方案」「粉色系服装产品传播课程知识点思维导图」——课程名在这些句里就是要画在导图 / 方案上的标题字）、引号「我的时尚圈」1 处（思维导图中心主题文字）、英文串「Adobe AE」1 处（软件 logo 字）；306 段整段 prompt 除被删片段外逐字相同；真风格解读样本不变。
- **断言**：新 `scripts/verify-image-prompt-sanitize.js` 50 条（进 gate）：老师原提示词经生产拼装后不含 驭课 / cwc / workshops / 字样 / 不要出现、保留 米白点阵画布 / 3D节点网络、末尾 NO_TEXT_DIRECTIVE、日志有差异；规则逐条；锚点三拒两过 + 保存通道（新拒 / 存量留 / checkOnly 不写）；广纺织 153 条；单一实现 + 接线；变异自测 8 种全挂 + 对照。ui-seeded 68→75（真点：存量「示范工位」标黄 → 文本框键盘输入「驭课方块吉祥物 / cwc 工作台 / 深蓝方块小机器人」→ 点保存 → 红框显示两条被拒与原因、库里只进了合格的）。
- **仍可能翻车**：单个拉丁词（如单独写「cwc」「XMind」）不删（老师定的是 ≥2 个连续词；锚点里单词会被拒）；「吉祥物 / 名牌 / 对话气泡 / 提示词卡片」这类会诱导画字的画面词不删；课程名 <4 字不删（防误伤普通词）；`images:generateGeneric / generateStructured` 两条通道不经 buildPptLockedPrompt（前端当前无人调用，门禁锁住）；没跑真 API 出图复测（H9：需老师线上重新生成这一页确认）。
## 2026-10-01 步骤页版式迁进学校规范包（老师拍板 B，与上一条同一 PR）
- **根因**：`ppt-pipeline-v2.defaultLayoutTypeFor` 注释写「广纺织标准（2026-06-10）」却对所有学校生效（操作步骤 / 路线图 → diagram-center，验收标准 → table）；且 `prompts/ppt-page-detail-flexible.md` 版式表与铁律也写「操作步骤 → diagram-center，必须用 diagram，imagePrompt 留空」——FDE 课两页「访谈演示」「验证演示」没配图，主因是后者（默认值只在 AI 没给 / 给错 layoutType 时才用，AI 的合法选择不覆盖——已实测确认并加断言）。
- **改**：规范包加 `ppt.layoutByPageType`：gztextile = { 验收标准 table, 路线图 diagram-center, 操作步骤 diagram-center }（现状）；generic-flexible / cmri-fde = 操作步骤 image-bleed（全幅配图 + 步骤叠字，needImage=true），路线图 / 验收标准不变（路线图是本节环节总览，未查到老师缺图反馈，保持）。门面 `teaching-mode.pptLayoutByPageType(ctx|布尔)`；`v2:generatePptPlan`（单节 / 批量 / 目标直达都经这里）按 notebook 取（课程快照优先 → 内置判定；老 cmri-fde 快照没有该字段 → 从同模式底包补 = image-bleed）；管线首轮 + 空心重试 + 兜底页用同一份映射；不传包的直接调用按设计标记（五段 → 广纺织包，与改动前相同）。defaultLayoutTypeFor 里不再有页型 → 版式硬编码。`ppt-page-detail-flexible.md` 4 行：操作步骤 → image-bleed + 例外说明 + 维护注记（广纺织原件一字不动）；ppt-outline-flexible.md 无「操作步骤用流程图」措辞，未改。叠字可读性：导出优先用合成图，magazine 合成 keyContent 最多 4 条编号卡片、其它模板最多 4 条且操作步骤用数字角标（现有规则，未新增版式）；没合成图时 ppt-layouts 的 image-bleed 只画标题 / 副标题（既有行为）。
- **金样**：norm-golden 先挂 24/26（FDE 单页详情 system prompt 变了）→ 备份后 `capture-gz-golden.js --write`，一次性核对：manifest 251 键只变 `cases.fde.ppt-L1.callShas` 9 个（按哈希排序，位置挪动）；texts.json 107 条只换 1 条（单页详情 flexible system prompt，差异正是那 4 行）；fde ppt-L1 链 9 次调用把旧 system 映射成新 system 后逐项相同、产物相同；广纺织三例全部链逐字节相同 → 26/26。广纺织页型默认版式另冻结 `fixtures/ppt-layout-pack/gz-layout-golden.json`（HEAD 的 15 个页型默认版式 + 4 类单页兜底产物，金样里假 AI 总给 bullet-list 覆盖不到默认分支）。
- **断言**：新 `scripts/verify-ppt-layout-pack.js` 29 条（进 gate）：包数据、门面 6 种上下文、广纺织逐字（按包 / 不传包）、FDE 操作步骤 image-bleed + needImage（单页 / 整节管线两页 / 兜底页）、验收标准两边 table、AI 合法选择不覆盖、prompt 两份、静态扫描无硬编码、变异自测 3 种（内存里改包）+ 对照。verify-teaching-mode 防漂移断言改口 1 处：单页详情 flexible 副本另允许「操作步骤」行不同。
- **仍可能翻车**：AI 仍可能给操作步骤页写 diagram / 选 diagram-center（prompt 已改，代码不强制覆盖）；存量 FDE 课件要老师重新生成课件才变；库里新学校包（norm-pack-store）保存时 ppt 只留 defaultStyleMode / exportTheme，版式按教学模式取底包；前端预览缺 layoutType 的老页仍按页型画流程图（PptStage 渲染兜底，只影响无 layoutType 的旧数据）。
- **门禁（两条一起）**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-10-01 11:29:02 开跑、11:32:26 结束，晚于全部源码改动；gate.log 零 ✗）：image-prompt-sanitize 50/50、ppt-layout-pack 29/29、norm-golden 26/26、norm-pack 32/32、teaching-mode 88/88、visual-world 29/29、canvas 991/0、web-server 125/0、ui-shell 45/0、ui-seeded 75/0、ui-flow 84/0；gen-knowledge-maps 重生成 verify-matrix（gate 46 步），--check 无漂移。首轮 EXIT=0 但 ui-seeded 一条断言消息里打印了含「✗」的界面文字（假阳性），改消息后重跑。DECISIONS 超 700 行前把 2026-09-13 / 09-14 / 09-15 五条移到 `.claude/archive/decisions-2026-09-1{3,4,5}.md`（原文一字未改，逐行比对相同）。
## 2026-10-01 课件标题数字与要点条数一致 + 保存/导出以服务器配图为准 + 配图「AI生成」水印调研（老师拍板做前两件，水印只调研）
- **① 数字 ≠ 条数**（老师实测「3项核心能力 · 2学时…」下面 4 条）：唯一实现 `src/shared/ppt-count-consistency.js`（零 AI）——只看 title / subtitle；N（阿拉伯或中文一~十，2 写「两」）+ 项/个/条/大/种/点/步，且后面紧跟 能力/要点/目标/步骤/原则/方法/环节/核心… 或句首「N项/条/点/步」才算在数要点；排除序数（第）、区间（1-2项）、约数（以上）、N=1、多位中文数字。实际条数：diagram-center 版式 / 操作步骤页 / 无 keyContent → 数 diagram 节点（flowchart 数 steps），否则数 keyContent。**拿不准不改**：有「+」合计、还有别的数量（4类 / 3阶段 / 1项作业；时长、学时、%、秒不算）、两个不同的数。接入：`v2:generatePptPlan`（V1/V2 两支出页后、返回前；单节 / 批量 / 目标直达都经这里落库）+ `v2:regeneratePptPage` 改数字并在页上记 `countFix`（normalizePptPage 白名单只在有记录时带这个键）；`batch-review.reviewPptLesson` 报 warn「第N节 P页 副标题写 3 项，实际 4 条，已自动改为 4 项」+ 残留只报；`verify-delivery-gate.checkPptPagesForExport` 加 warn 级 `count-mismatch`（只报不改，导出只按 block 拦）。**校准**：首版在 137 页广纺织真 AI 课件上改了 19 处，其中 13 处错或存疑（多是总结页（「3大核心知识点+1项作业+1个预习任务」= 5 条是对的；「1-2项」区间；「3大国货服装广告案例」在数案例），加「+ / 别的数量 / 区间」两条不改规则后只改 6 处、逐条核过都对（如「掌握2项核心技能」+ 3 条编号要点），冻结 `scripts/e2e/fixtures/ppt-count-consistency/gz-samples.json`（137 页）。prompt 一字未动。
- **② 导出无图 / 保存抹图**：根因两层——(a) 2026-09-27 的保存保护只在配图运行单**在跑**时生效，运行单在页面开着时跑完 → 页面那份没新图，handleExportPpt 先 savePptStage 存回旧页、再用旧页 payload 导出；(b) 保存白名单 normalizePptPage 本就不留 compositeImagePath，且旧保护按 pageId 全课查找，页 id 每节都叫 ppt-page-N 会串节。改：扩展 `ppt-page-writeback.preserveServerImages`（唯一实现）为常开 + 按节——同节 + 同 id + 同标题 + 同配图提示词才算同一页；来页无图 → imagePath / imageUrl / compositeImagePath 成组补，图相同只缺合成图 → 补合成图，老师换过图 → 不动；节次不明只认全课唯一。三处调用：savePptStage、confirmPptStage（runtime `keepServerImagesOnSave`，节次按原始 payload 同序传）、`ppt:exportCourse`（写文件前补齐前端页）。**显式清图**：查实没有单页「删除配图」按钮；现有清图动作 =「清空重做」（保存空页面 → 无来页可补）、重新规划 / 单页重生（标题或提示词变 → 不补）、改提示词重画（不补），均有断言。
- **③ 水印**（只调研，本批不改行为，待老师拍板）：`image-generator.service.js` 调方舟 `images/generations` 的 body 只有 model / prompt / size（图生图多 image），**没有显式传 watermark** → 走接口默认（方舟图片生成 watermark 默认 true，右下角加「AI生成」）。NO_TEXT_DIRECTIVE 里的「no watermark」是提示词，管不了接口水印。关掉的风险：《人工智能生成合成内容标识办法》（2025-09-01 施行）要求生成图片带显式标识，课件会分发给学生 / 上公开课，直接关掉可能不合规。建议：A 保持现状（推荐，零风险）；或 B 在课件每张 AI 配图的图注 / 页脚统一加「图片由 AI 生成」文字标识后再传 watermark:false（要老师拍板，且需复核方舟侧是否仍写隐式元数据标识）。
- **金样**：norm-golden 先 25/26——只有 4 例 report-L1 产物里的假钟耗时字段（spanMs / totalSpanMs，每次取时间 +1ms）变了，原因是保存 / 确认多读一次库；87 条请求全文、texts.json、全部课件页逐字不变，金样课件页过数字规则 0 处改动。备份后 `capture-gz-golden.js --write`：5 个文件 13 行（耗时 9 行 + manifest 4 个 resultSha），逐行核对只有耗时数字。
- **断言**：新 `verify-ppt-count-consistency` 43 条（规则 / 广纺织 137 页 / 真 generatePptPlan + regeneratePptPage + 变异自证 / 复核原话 / 门禁只报 / 白名单 / 单一实现）；新 `verify-ppt-image-keep` 30 条（纯规则 8 / 真 boot pglite 保存 + 确认 + 别节不串 / 真 ppt:exportCourse 旧页导出带 imagePath + 合成图 / 显式清图 4 / 接线 5 / 变异自证 2：去掉保护即复现「库里图被抹、导出无图」）；verify-image-batch-run ⑤ 源码断言改口（保护常开）。ui-seeded 未加真点：本批零 `src/renderer` 改动，页面行为不变，修在服务器三处入口，verify-ppt-image-keep 已用页面发出的同款旧页 payload 打真 handler。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-10-01 14:28:39 开跑、14:32:05 结束，晚于全部源码改动；gate.log 零 ✗）：ppt-count-consistency 43/43、ppt-image-keep 30/30、image-batch-run 35/35、norm-golden 26/26、canvas 992/0、web-server 125/0、ui-shell 45/0、ui-seeded 75/0；gen-knowledge-maps 重生成 verify-matrix，--check 无漂移。
- **仍可能翻车**：数字规则仍可能误判「N大X + 附加说明」类副标题（如「2大核心教学重点 覆盖…」按条数改，若 keyContent 混了非重点条目就会改错）；重新规划后标题与提示词都没变的页（批量补提示词模板 `课程名·页标题：…` 是确定性的）会沿用旧图——那张图本就是按同一提示词画的；老师在旧页上改了标题后保存，旧图不补（与改动前同）；没跑真 API / 真浏览器复测，需老师线上「配图跑完不刷新 → 导出」确认。
## 2026-10-01 课件页保存白名单补漏：diagram / 图注 / 合成图等被 normalizePptPage 丢掉（老师拍板「修」）
- **根因**：`src/main/index.js · normalizePptPage` 是白名单重建，保存（savePptStage）/ 确认（confirmPptStage）/ 读回（buildPptStageBundle → 页面）/ 出图（generatePptPageCandidates）四个入口都经它。批量与目标直达是「生成完立刻 confirmPptStage」，单节是页面保存——**diagram 生成后第一次落库就被洗掉，从未进过库**；出图入口也先过它，所以 `runtime` 里「diagram 页代码渲染流程图」那条分支自 2026-05 加上起在生产上**一次都没跑到过**，步骤页一直是文生图通用插画。**另查实第二道断点（本批未修，待拍板）**：`createV2Runtime` 从来没被注入 `renderHtmlToPngBuffer`（runtime 头注释写「index.js 注入」，实际 index.js 只注入给了 handler 依赖），真 renderDiagram 直接抛「未注入」→ 回落文生图。所以补漏后 diagram 进得了出图入口，但步骤页出图结果与补漏前相同（文生图），要真出代码流程图还差这一处接线。
- **全量审计**（新断言从源码扫出 20 处生成端、44 个页字段：管线页详情 / 兜底页 / 旧单阶段管线 / 出图回传 / 配图写回 / 补漏 / 条数改写 / 单页重生 / 三份 prompt 输出 JSON / 前端精修与合成 / 按讲稿建页）。白名单之外的 10 个，逐个判：
  - **保留 5 个**（有消费方）：`diagram`（diagram-renderer 代码出图、数字条数一致按节点数、L3 判官 hasDiagram）、`imageCaption`（前端 slide-compositor 与服务器 slide-composite 叠图注）、`compositeImagePath`（导出优先整页嵌入、预览；页面单页出图 / 重新合成后专门 savePptStage 存它，之前一存就丢，只有服务器运行单写进库的那份靠 PR #15 的 preserveServerImages 在保存 / 导出时补回）、`sourceDesignSection`（lecture-from-ppt 读，新流程权威字段）、`_coverageFix`（精修区「补漏」角标 + 知识图谱认已覆盖，补漏才幂等）。
  - **不收 5 个**（台账写在 verify 脚本 DROPPED 里）：`_lessonNumber`（读侧现打的视图标签，保存靠原始 payload 标签做反污染 / 按节拆分，落库会写进陈旧标签）、`_hollow` / `_generateError`（管线内标记，只计本次 failedCount）、`imageDataUri`（base64 大字段，image-batch-run 列为 HEAVY）、`_factsFix`（补漏改写戳，无人读）。`_regen` 是预检面板状态，不在页上。
- **改（唯一实现仍是 normalizePptPage）**：五个字段**有值才带键**（没值的旧页形状不变）；diagram / _coverageFix 须是普通对象，图注 / 合成图 / sourceDesignSection 须是字符串，类型不对丢弃并 `console.warn`、不抛错；null / 空串 = 没有。连带两处防「多保留」带出旧数据：①`v2:regeneratePptPage` AI 没给 diagram / 合成图 → 显式置 null / ''（前端按字段合并，删键盖不掉），提示词变了且 AI 没给图注 → 图注置 ''——重生 prompt 不产出这些，沿用旧值就是「新文字配旧流程图」，旧 diagram 还会被条数检查当成实际条数把新的 5 条改成 4；②`generatePptPageCandidates` 回传页 `compositeImagePath: ''`——出了新图旧合成图作废（页面是先存新图再合成，合成失败时旧合成图不能跟着新图落库；服务器运行单本就按补丁写 ''）。prompt 一字未动；零 src/renderer 改动。
- **存量**：diagram / 图注从未落过库，**无法恢复**（补漏后新生成的课件才会存下 diagram）。现有兜底：导出 diagram-center 页没有合成图时由 ppt-layouts 按 keyContent 画步骤链（不依赖 diagram）；有合成图（批量配图跑过的页）则整页嵌合成图，底图是批量补提示词模板「课程·页标题：要点…扁平插画，无文字」画的文生图。**没有**按 keyContent 重建 diagram 的兜底（簇A 只在生成时把文档型配图转 cards）。老师要步骤页出代码流程图 → 需两步：先接通离屏渲染（见上「第二道断点」，待拍板），再**重新生成该节课件、跑批量配图**；单页「AI 重生」不产出 diagram，补不了。接通之前重新生成也只得到文生图，**现在不必重做**；该节文字已手改不想丢 → 保持现状（步骤页是插画 + 文字）。
- **待拍板（第二道断点）**：A（推荐）单独一批接通——`createV2Runtime` 注入 `renderHtmlToPngBuffer`（服务器走 playwright 离屏，信息图已在用同一条路），加真渲染断言 + 老师线上重做一节广纺织步骤页确认版式；代价：步骤页配图从插画变成代码画的流程图（这本是 2026-05 吕老师视频的设计意图），首次上生产、无线上先例。B 维持文生图，diagram 只用于条数检查 / L3 判官。
- **金样**：norm-golden 先 25/26（4 例 ppt-L1 产物）→ 备份后 `capture-gz-golden.js --write`，逐文件结构比对：81 个产物文件 77 个不变；4 个 ppt-L1 只多了 `sourceDesignSection` 31 处（广纺织三例各 8 页、FDE 7 页，值与 sourceSection 相同），去掉这一键后与旧金样深度相等；texts.json（87 条请求全文）逐字不变、callShas 不变，manifest 只变 4 个 ppt-L1 resultSha；report-L1 4 个文件只是换行符差异，已还原。→ 26/26。金样假 AI 的 diagram 是 `{diagramType:null}`、图注空，所以 diagram / 图注 / 合成图三项不在金样里，由新断言覆盖。
- **断言**：新 `scripts/verify-ppt-save-fields.js` 52 条（进 gate，`npm run verify:ppt-save-fields`）：①纯规则 15（五字段保留 / 无值不带键 / 4 种坏类型 diagram 丢弃 + warn 不抛错 / 其余坏类型 / 台账字段仍不收）；②静态比对 4（生成端字段 ⊆ 白名单 ∪ 台账，新增生成字段没归处即挂；台账无陈旧条目）；③真 boot（pglite + 真 handler）11：savePptStage → 库里在 → getPptStageData 读回在 → 用读回的页 confirmPptStage → 库里在、已确认、视图标签没进库 → ppt:exportCourse 交给导出器的页在；坏类型 diagram 保存成功、字段丢弃、其余照留；④出图入口 6：读回的步骤页批量出图 → 进代码渲染分支（渲染器打桩）1 次 / 文生图 0 次，回传页旧合成图置空、仍带 diagram，对照无 diagram 页照常文生图，老师单页按钮手写提示词仍按老师意图，现状锁定（真渲染器因未注入失败 → 回落文生图、步骤页照样有图；接通时改这一条）；⑤单页重生 5（含「旧 diagram 会把 5 条改成 4」对照）；⑥单一实现 3；⑦变异自证 8：合并基 main 的旧函数复现「三字段全丢」并让静态比对点名五个字段、白名单逐个去掉五字段各自必挂且只点名它、台账删一条必挂。gen-knowledge-maps 重生成 verify-matrix（gate 49 步）。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-10-01 15:04:04 开跑、15:07:39 结束，晚于全部源码改动；gate.log 零 ✗）：ppt-save-fields 52/52、norm-golden 26/26、ppt-image-keep 30/30、ppt-count-consistency 43/43、image-batch-run 35/35、export-content 32/32；gen-knowledge-maps --check 无漂移。首轮 gate（14:58）也是 EXIT=0，之后补了「第二道断点」现状断言，重跑。DECISIONS 超 700 行前把 2026-09-19 四条移到 `.claude/archive/decisions-2026-09-19.md`（原文一字未改，逐行比对相同）。
- **仍可能翻车**：①老师在精修区手改步骤页要点后，库里 diagram 仍是旧的——接通离屏渲染后批量配图会画旧流程图（条数检查也按 diagram 数），需重新生成该页 / 该节；②合成图跨刷新保留后，改字不重新合成会用旧文字 → 已按老师拍板在同一 PR 补上（见下条「合成图随文字作废」）；③AI 补漏 extend 只追加要点不改 diagram；④没跑真 API / 真浏览器复测（H9），需老师线上「重新生成一节 → 保存 → 刷新 → 导出」确认字段在。
## 2026-10-01 合成图随文字作废（老师拍板，PR #16 合并前补上一条「仍可能翻车②」）
- **问题**：白名单补漏后合成图（compositeImagePath）刷新也保留；合成图把标题 / 副标题 / 要点 / 版式烤进了一张图，老师改了字却没点「重新合成」→ 预览与导出都是旧文字。
- **规则（唯一实现 `ppt-page-writeback.applyCompositeStale`，由 mergeStoredImageFields 调——保存 savePptStage / 确认 confirmPptStage / 导出 ppt:exportCourse 三处本就都经 preserveServerImages）**：按同节同 id 认库里那一页（标题改了也是这一页），比 `COMPOSITE_TEXT_FIELDS` = title / subtitle / keyContent / layoutType / themeMode（要点数组与换行串同内容算没变；layoutType / themeMode 只在两边都有值时比，老数据没有版式不误清）。任一变了且来页拿的是旧合成图（空或与库里同一张）→ 清空合成图、**底图 imagePath / imageUrl 照留**、页上记 `_compositeStale { path: 作废的那张, fields, at }`；页面内存没刷新还拿着那张已作废的图 → 照样清、标记延续；来页带一张**新**合成图（老师点了重新合成）→ 收下、去标记；`patchPptPage` 写回新合成图 → 去标记。**与 PR #15 的配合**：作废后 preserveServerImages 不再把库里那张合成图补回来（底图照补）；文字没变时仍照补（原保护不变）。只改讲者备注 / 配图提示词 / 数据点这类不在图上的字段 → 合成图不动。导出时作废页没有合成图 → 走现有「底图 + 文字」排版（ppt.js 既有分支）。
- **白名单**：normalizePptPage 加收 `_compositeStale`（普通对象；坏类型丢弃 + warn）。
- **前端**（H16）：`PptStage.SlidePreview` 角标区加一条「文字已改，合成图将按新文字重画」（`data-testid=ppt-composite-stale`，仅在有标记且无合成图时显示；悬停说明：导出按底图 + 新文字排版，点「重新合成」可重画）。**局限**：标记来自服务器；同一会话里老师刚改完字、页面状态还没从服务器读回之前，预览仍是内存里的旧合成图（刷新 / 切节后即显示提示条）；保存 / 确认 / 导出三处在服务器侧都已按规则清掉，不会落库、不会导出旧文字。
- **断言**：verify-ppt-save-fields 52 → 69（⑧ 17 条：字段口径 3 / 服务器写回后浏览器旧页文字未变 → 合成图补回 / 改标题 → 合成图清空、底图保留、标记内容 / 同节没改字的页不动 / 内存旧合成图再保存仍清 / 无配图字段新标题页 → 底图补回、合成图不补回 / 读回带标记 / 确认同规则 / 导出作废页无合成图有底图 / 只改讲者备注 → 保留 / 重新合成 → 收下去标记 / 改要点同样作废 / 运行单写回新合成图 → 去标记 / 变异：清空字段表 → 旧合成图仍落库）；静态比对多扫一处生成端（writeback 就地改页）。verify-ppt-image-keep 改口 1 处：原「旧页改副标题保存 → 合成图补回」与新规则冲突（副标题是烤进合成图的字），改为改讲者备注，验的仍是「只补配图、不回滚老师的字」，30/30。verify-ui-seeded 75 → 76（种子第 2 页带合成图确认后改标题再确认 → 网页真点：该缩略图显示提示条、不铺旧合成图、只这一页有）。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-10-01 15:39:49 开跑、15:43:29 结束，晚于全部源码改动；gate.log 零 ✗）：ppt-save-fields 69/69、ppt-image-keep 30/30、norm-golden 26/26、ui-shell 45/0、ui-seeded 76/0；gen-knowledge-maps --check 无漂移。前一轮（15:37）EXIT=1 只挂 verify-doc-consistency「地图无漂移」——切分支时 git 把 verify-matrix.md 按 CRLF 检出、生成器按 LF 比；重新生成后内容与提交版逐字相同（git diff 为空），重跑通过。
- **仍可能翻车**：同一会话里预览要等页面状态从服务器读回才显示提示条（见上「局限」）；老师只改了配图提示词想重画，旧合成图不作废（提示词不在图上的文字里——重画出新图时 generatePptPageCandidates 回传已把合成图置空）；合成图作废只看这五个字段，模板 / 主色（mainAccentColor）整课改了不触发。
## 2026-10-01 diagram 页代码渲染接通：createV2Runtime 注入 renderHtmlToPngBuffer（老师拍板 A，接 PR #16 查出的第二道断点；依赖 PR #16）
- **渲染链（查实）**：页上 `diagram`（结构化数据）→ `diagram-renderer.buildDiagramHtml`（自包含 HTML / 内联 SVG）→ `image-generator.renderDiagram` → `index.js · renderHtmlToPngBuffer`（取宿主 `BrowserWindow`：Web 版 = electron-shim 分流到 `browser-shim.PwBrowserWindow` = playwright-core 驱动的无头 Chrome，带并发闸）→ 1280×840 PNG 落盘 `<课程>/_生成图片/ppt-diagram-render-*.png` → 回传页 `imagePath`（配图运行单 `ppt-page-writeback.patchPptPage` 写回该节课件 / 页面单页按钮回贴）。API 进程（server.js）与 Worker（worker.js）都经 `boot.install` 加载同一份 index.js，Worker 里同样拿到无头 Chrome（与 09-27 服务器合成同一台，部署时 apt chromium + 中文字体已装）。
- **改**：① `index.js` 创建 v2Runtime 时传入 `renderHtmlToPngBuffer`（原 runtime 头注释写「index.js 注入」，实际只注入给了 handler 的 getDeps）；没装宿主时该函数抛「离屏渲染不可用」说明而非 TypeError。② 唯一判定入口 `diagram-renderer.diagramRenderDecision(page)`：合法 diagram 且版式不是 `image-bleed`（全幅实景配图）→ 代码渲染；规范包定版式（广纺织操作步骤 diagram-center → 渲染；通用 / FDE 操作步骤 image-bleed → 即使 AI 多写 diagram 也文生图，不误伤 FDE 课）；只看页上版式、不认学校。runtime 出图入口只调它。③ 回落不静默：不渲染的有 diagram 页、渲染失败（未注入 / 找不到 chromium / PNG 未落盘）都 `console` 写页号 + 原因再回落文生图（保留原行为，不出空页）；runtime 创建时没拿到渲染函数 → 启动告警。prompt 一字未动；零 src/renderer 改动。
- **查出、本批未改（待拍板）**：**③ needImage**——广纺织真 AI 课件（c1 实测 16 页 + r2 13 页）的 diagram 页 **9/9 都是 needImage=false**：页面批量配图按 needImage 选页不会选它，出图入口也拒绝「Current page does not require image」。所以**本批合并后，现有 / 新生成的广纺织课件步骤页仍不会自动出代码流程图**，除非该页 needImage=true。要真生效需二选一：A 生成端把「合法 diagram + 非 image-bleed」的页记 needImage=true（推荐只限 flowchart / timeline 步骤类，验收标准 table 页另议），B 维持现状（导出按文字排版）。**④ 合成从没落过盘**——`index.js · getDeps` 不带 `app`：`v2:imageBatchRun` 取输出目录 `app.getPath` 抛错被吞 → 服务器合成一直被跳过；页面端 `v2:saveCompositeSlide` 同因必失败（实测返回 `Cannot read properties of undefined (reading 'getPath')`，自 2026-04 起）——即 Web 版 compositeImagePath 实际从未产生过，PR #15/#16 围绕合成图的保护目前保护的是空值。补一行 `app` 即可，但会让所有配图页导出从「底图 + 文字排版」变成「整页合成图」，属方向性变化，待拍板。**⑤ 导出排版**：广纺织导出（gft_standard）有底图时按「全幅底图 + 顶部标题条 + 底部要点面板」排，代码流程图被标题条压住自身标题、步骤与底部要点重复（截图见下）；没底图时是纯文字「核心提炼」。
- **断言**：新 `scripts/verify-diagram-render.js` 52 条（进 gate，`npm run verify:diagram-render`）：①静态 11（注入在且定义在调用前 / runtime 取用并交给 renderDiagram / 唯一判定 / 回落 warn / 启动告警 / API 与 Worker 同一份 index.js / 去掉注入静态必挂）；②纯规则 9（含两个规范包操作步骤默认版式）；③真 boot + 真无头 Chrome：广纺织真 AI 步骤（4 步 flowchart）/ 路线图（timeline）/ 验收标准（compare）→ PNG 1280×840、非白抽样、流程图主色在、文生图 0 次；④回落 9（找不到 chromium、坏类型、空数据、无 diagram、FDE image-bleed）；⑤Worker 路径（进程内 runWorkerLoop 跑 v2:imageBatchRun → 写回代码渲染 PNG；合成器能合成 1920×1080；现状锁定 getDeps 无 app → 运行单不合成）；⑥现状锁定 needImage=false 被拒；⑦变异自证：子进程去掉注入那一行 → 启动告警、③核心判据挂、回落文生图 + 日志「未注入」。verify-ppt-save-fields 改口 1 处（原「未注入 → 回落」现状锁定 → 接通后出代码渲染 PNG；本机无 chromium 时断言回落），69/69。gen-knowledge-maps 重生成 verify-matrix（gate 50 步）。金样：本批不改任何 AI 请求文本，norm-golden 应 26/26（见门禁）。
- **真实验证（H9，不调真 AI）**：本地起 `server.js`（pglite + 进程内 Worker），HTTP 登录 → 建课（广纺织）→ 存 c1 一节 16 页真 AI 课件副本 → 配图运行单：原样步骤页 → 失败「不需要配图」（即上面 ③）；把步骤 / 路线图 / 验收标准三页标 needImage=true → 3/3 代码渲染 PNG 写回课件、合成为空（即上面 ④）→ 导出 PPTX 第 9 / 10 页嵌入了流程图 / 对比表（LibreOffice 转图），第 2 页路线图仍走原生路线排版。产物与前后对照截图：scratchpad `diagram-render/`（real-P9-操作步骤.png、export-before/after-slide9/10.png、gate-worker-composite.png 等）。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-10-01 16:14:29 开跑、16:18:19 结束，晚于全部源码改动；gate.log 零 ✗）：diagram-render 52/52、ppt-save-fields 69/69、norm-golden 26/26、integration 317/317、canvas 992/0、web-server 125/0、ui-shell 45/0、ui-seeded 76/0、ui-flow 84/0；gen-knowledge-maps --check 无漂移（gate 50 步）。前三轮 EXIT=1：①verify-db-migration 偶发「backendEvents id 重复」（JSON 账本按毫秒时间戳取 id 撞号，与本批无关，单跑 3/3 过）；②③两条旧源码断言写死了 runtime 里的 `isContentDiagram(page.diagram)` 字样（integration 簇E、canvas「单页显式提示词优先于 diagram 渲染」），改口为认唯一判定 diagramRenderDecision，语义不变。DECISIONS 超 700 行前把 2026-09-20 四条移到 `.claude/archive/decisions-2026-09-20.md`（原文一字未改，逐行比对相同）。
- **仍可能翻车**：①生产服务器 chromium 若未装 / 字体缺，diagram 页回落文生图（日志有原因），需部署后看一次日志或跑 `verify:diagram-render`；②流程图 PNG 固定 1280×840，4 步只占上 60%，下方留白，导出时被底部要点面板盖住的正是留白、但顶部自带标题被标题条压住；③没跑真生产数据，存量课件 diagram 从未落库（PR #16 前），要重新生成该节才有 diagram；④老师手改步骤页要点后库里 diagram 仍是旧的（PR #16 已记）。
## 2026-10-01 课件成品保真：要点不切不丢不截 / 成品回读体检 / 封面与备注换来源 / 步骤页自动配图 / 流程图页单独排版 / 合成图只修预览（老师拍板 A–F，一批完成，未合并）
- **证据**：老师导出的 FDE 第 1 节 15 页 PPTX 回读（冻结 `scripts/e2e/fixtures/ppt-render-fidelity/fde-l1-readback-before.txt`）。根因查实：①`export/ppt.js · compactPoints` >34 字且含 ，；, 的要点按标点切碎再 `slice(0,4)`，`normalizePointText` 截 38 字加「…」；`uniqueTexts` 默认只留 4 条；合成器 `slice(0,4/5)` + `cTrunc`；②封面主标题取封面页 AI 标题（「Claude开发课」）、元信息拼 `notebook.softwareTools` 整串；③`normalizePageList` 白名单从 Phase-5D 起就**不带 speakerNotes**（备注永远是模板「【教学目标】围绕本页核心点展开讲解…」），讲稿只按关键词粗匹配、而页面传来的讲稿还是「讲稿阶段当前打开的那一节」；④同一白名单不带 `layoutType` / `compositeImagePath`——**导出里的 AI 版式分发（ppt-layouts）与整页合成图分支自 Phase-5D 起从没被调到过**（本批不改 layoutType，见「仍可能翻车」）。
- **A 要点（唯一规则 `src/shared/slide-point-plan.js`）**：一条要点 = 一个条目（只按数组元素 / 换行拆，清残渣与行首编号，去完全重复，不限条数、不截断）；「要点：说明」（冒号前 2–26 字、≤20em、无句读；10:30 / 网址不拆）→ 同一文本框里主句加粗 + 换行小字说明。放不下按「缩字号（下限 12pt）→ 两栏 → 拆『标题（续）』页」，续页编号接着排、条目一条不少。ppt.js 删 `compactPoints / truncateText / titleSafe / compactPageForSlide / splitDensePages`，换 `layoutPages`（按每页实际排版路 fullbleed / bullet / closing 的盒子规划）+ `drawPointItems`（唯一画法，形状名 `yk-item-N` 供回读）；标题 / 副标题 / lead / 路线图环节一律按盒子缩字号不截断；删三句空话兜底（「本页展示核心内容提炼」「回顾重点、提示作业、衔接下次课」「形成阶段成果」）；cards / compare 两个变体只在有图时用而有图页一律走全幅——从未被调到，删除。**合成器零 import 不变**：plan-core 段由新 `scripts/gen-compositor-shared.js` 生成进 `slide-compositor.js` 标记区（`--check` 漂移即挂，进 gate；铁律 5/6）；三套合成版式要点都走 `spPlanPoints`，放不下画第一块并标「续 → 另 N 条在下一页」（与导出续页对应），标题 / 图注不再加「…」。`ppt-count-consistency.keyContentCount` 改调同一份 `pointItems`（= 最终渲染条目数），仍只改 title / subtitle 数字。
- **B 成品回读体检（新 `src/main/export/ppt-render-check.js`，零 AI、warn 不拦）**：`exportCoursePpt` 写完文件后用 jszip 读回成品 slideN.xml，按形状名 + 渲染日志（第几张 ← 原始第几页 / 第几块续页 / 排版路）对账：标题副标题「N项 / N个 / N大…」与可见条数（复用 `inspectPage` 拿不准不判口径；流程图页按 diagram 节点数）、「…」截断（库里原文没有才算）、残片、库里有成品没有、封面元信息 > 40 字。结果经 `renderReport` 回 `ppt:exportCourse` 的 `data.renderCheck / renderCheckLines`，页面导出完成提示逐条「第 N 页：…」（`stage-helpers.pptExportDoneMessage`，V2App 只改 1 行，行数仍 4964）。**残片规则校准**：老师给的词表里「为」去掉（36 份老师手做课件 4988 段里「为X搭建 / 撰写…」正常任务句 19 条误报），「仅」收窄为「仅需」，「及」排除「及时」；广纺织 137 页 + FDE 第 3 节真 AI 页 + 金样课件页共 600 条要点零误报；老师旧成品 5 个残片抓到 4 个（漏「为后续方案输出提供统一依据」，宁漏勿误）。旧成品回读样本过体检：S5/S11/S13「3项配 4 条」、S7/S13/S14 等丢条、S2/S5 截断、S5/S7/S8 残片、封面超长全部报出；广纺织真 AI 课件 5 节（数字先按生成端规则对齐；另 2 节被既有交付门禁「概览 <4 环节」拦下）体检零提醒——未对齐前报的 4 处正是 PR #15 人工核过的 expectedFixes。
- **C 封面与备注（唯一实现 `src/main/services/ppt-export-context.service.js`，三条出 PPTX 的路都调：`ppt:exportCourse` / 课程库归档 / 教师日志下载）**：封面主标题 = 本节标题（课件绑定的 `lessonContext.topic`），副标题 =「第 N 节 · X 学时」（缺就不写，H14），元信息只放课程名（≤32 字）· 授课对象（≤24 字），软件工具 / 总学时不进封面；没有本节上下文（整课合集 / 老脚本）回落封面页自己的标题副标题（与改动前同）。**广纺织封面走同一个 `addCoverSlide`，同规则修**（主标题从 AI 短标题如「服装传播起源」变为进度表本节标题；副标题「第2节 · 4学时（理论2学时+实操2学时）」变为「第 2 节 · 4 学时」）。讲者备注 = 讲稿里这一页的段落：讲稿段首「## 第 N 页 · 《页标题》」（lesson.handlers 生成约定；`source-contract.splitLectureSections` 是唯一切分器，本批只给它加 `title` 字段），页标题唯一匹配优先、其次本节页号（按节导出重排页码前记 `_lecturePageNo`）；没有讲稿段 → 页上 speakerNotes → 模板（只写页上真有的内容，不再出现「围绕本页核心点展开讲解」）；备注不截断、不限 12 行；封面也挂备注。按节导出以库里本节最新 `lecture_final` 为准（页面传来的是讲稿阶段当前那节）。
- **D 步骤页自动配图**：`diagram-renderer.applyDiagramNeedImage / diagramAutoNeedImage`——只经 `diagramRenderDecision`（PR #17 唯一入口）+ 只认步骤类结构（flowchart / timeline / process）+ 排除 `layoutType: table`；记 `_needImageAuto:'diagram'` 只判一次（之后老师关掉「需要配图」不翻回）。生成端 `v2:generatePptPlan` 落库前过它；存量页经 `normalizePptPage`（保存 / 确认 / 读回 / 出图四入口）过它——读回即被页面批量配图选上、出图入口不再拒绝。查实广纺织 c1 有 3 页**知识讲解 + cards 图**（two-column），按「步骤类」口径不在本条范围（不变）。FDE 课 image-bleed 页一页不动（第 3 节真 AI 页只有 diagram-center 的路线图 / 操作步骤 2 页被认）。
- **E 流程图页**：出图入口回传页记 `imageSource:'diagram'`（文生图显式写 ''），进 `normalizePptPage` 白名单（只收 diagram）、配图写回 `IMAGE_FIELDS` 成组补回、运行单 patch、PR #16 字段台账（verify-ppt-save-fields 探针改合法值）；单页重生没了 diagram → 来源标记作废。认定 = 来源标记 + 文件名是代码渲染产物（`*diagram-render*`），老师换成自己照片即回到全幅 + 要点。导出 `renderDiagramSlide`：顶部标题条 + 白底卡等比放流程图（读 PNG 宽高，顶对齐），不叠底部要点面板；`buildDiagramHtml(d,{showTitle:false})` 课件页不画自带标题，`renderDiagram` 按内容高度渲染（下限 240，原固定 840；广纺织 4 步实测 1280×524）。合成器同版式（`slimPage` 带 imageSource / imagePath）。
- **F 合成图**：`index.js getDeps` 补 `app`（electron-shim 按用户返回目录）→ `v2:saveCompositeSlide` 与服务器配图运行单合成落盘（verify-diagram-render Worker 路径实测 1920×1080 落盘）；导出删掉封面 / 内容页两处「整页嵌合成图」分支（本就因白名单从没走到）——导出 = 底图 + 可编辑文字，合成图只给预览。
- **金样**：norm-golden 先 25/26，只有 4 例 report-L1 的假钟耗时 `totalSpanMs` +10ms——查实是课程库归档（auto-archive）导 PPTX 前多查一次本节讲稿（pglite 查询推假钟）；把 auto-archive 临时换回 HEAD 版重跑 → 26/26，坐实只此一处。备份后 `capture-gz-golden.js --write`：git diff 5 文件 8 行 = 4 个 totalSpanMs + 4 个 manifest resultSha；87 条请求全文、texts.json、全部课件页逐字不变 → 26/26。
- **广纺织影响清单**（同一导出 / 合成代码，对所有学校生效）：①5 条要点的页第 5 条不再丢（137 页样本 12 页）；广纺织要点都 ≤34 字，按标点切从没触发过（0/551），这条对广纺织无变化；②封面同 C；③讲者备注改取讲稿段；④步骤页 / 路线图页（diagram-center + flowchart / timeline）自动需要配图 → 批量配图出代码流程图，导出该页 = 标题条 + 流程图、无底部要点面板（原「全幅底图 + 顶部标题条 + 底部要点面板」，流程图标题被压、步骤重复）；验收标准 table 页、知识讲解 cards 页不变；⑤三句空话兜底不再出现；⑥合成图开始真的落盘（预览可见），导出不用它。
- **断言**：新 `scripts/verify-ppt-render-fidelity.js` 94 条（进 gate，diagram-render 之后；`npm run verify:ppt-render-fidelity`）：①共享规则 11；②第 1 节真导出读回 12（S7 三类 / S13 三维度 / S14 下节预告 / 无「…」/ 无残片 / 库里要点全在 / 封面 / 备注 15 页都是讲稿段 / 体检零提醒）；③续页 5；④体检抓旧成品 + 人为构造「3项配4条」与残片 10；⑤校准 3；⑥广纺织 3；⑦条数 4；⑧D 12；⑨E 11；⑩F 5；⑪合成器 6（含无头 Chrome 真合成 12 条超长要点页 / 流程图页）；⑫真 boot + 真 `ppt:exportCourse` 按节导出 7（封面取本节上下文、备注取库里本节讲稿而非页面传来的别节讲稿、回体检结果）；⑬变异自证 5（子进程改 ppt.js 源码：恢复按标点切 + 4 条 + 截 38 字 / 副标题截断 / 封面塞回工具清单 / 备注不取讲稿 / 流程图页不单独排版 → 对应判据全挂）。改口 4 处：verify-diagram-render（PNG 高度按内容、getDeps 带 app → 合成落盘 + imageSource、步骤页 needImage=false 现自动认需要配图、table 页仍拒，52→54）；verify-ppt-save-fields（探针合法值 + eval 上下文提供 applyDiagramNeedImage，68/68）；verify-ppt-count-consistency（eval 上下文同上，43/43）；verify-workspace-canvas-v1 四条源码正则（maxPointLen 70 / truncateText(point,70) / routeLead 截 72 / 空话兜底两处副本 → 认「不截断 + 共享规则」，语义更严）。gen-knowledge-maps 重生成 verify-matrix。
- **门禁**：Git Bash `npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log` → **EXIT=0**（2026-10-01 17:27:34 开跑、17:31:30 结束，晚于全部源码改动〔最后一次改代码 17:25〕；gate.log 零 ✗）：ppt-render-fidelity 94/94、diagram-render 54/54、ppt-save-fields 68/68、ppt-count-consistency 43/43、ppt-image-keep 30/30、image-batch-run 35/35、norm-golden 26/26、integration 317/317、canvas 992/0、web-server 125/0、ui-shell 45/0、ui-seeded 76/0、ui-flow 84/0、admin-console 35/0；gen-compositor-shared --check、gen-knowledge-maps --check、gen-job-channels --check 无漂移。DECISIONS 超 700 行前把 2026-09-21 / 09-22 五条移到 `.claude/archive/decisions-2026-09-2{1,2}.md`（原文一字未改，逐字比对相同）。样例：scratchpad `render-fidelity/`（修复后第 1 节 PPTX、S1/S2/S7/S13/S14 预览、广纺织流程图页 S9 预览、合成图预览）。
- **仍可能翻车**：①导出仍不带 `layoutType`，FDE image-bleed / 广纺织 two-column 等页实际都走「全幅底图 + 要点面板」老路，ppt-layouts 的 AI 版式分发在导出里是死代码（自 Phase-5D）——要不要接通是方向性问题，本批未动，待拍板；②字宽是估算（中文 1em、拉丁 0.56em、行高 1.3），PowerPoint / WPS 实际换行可能多一行，极端长句可能略溢出文本框（全文都在，不丢不截）；③「3类」这类量词不在 ppt-count-consistency 的计数量词里（项/个/条/大/种/点/步），S7「3类」配错条数时体检不报；④流程图图片内部 diagram-renderer 仍会把超长步骤截断加「…」（图片里，体检读不到）；⑤续页的讲者备注复用原页讲稿段；⑥封面副标题丢掉了「（理论2学时+实操2学时）」这类细分；⑦残片规则漏报「为…」开头的半句；⑧没跑真 API / 真浏览器复测（H9）：需老师线上「重新导出第 1 节 → 看 S7 / S13 / S14、讲者备注」与「广纺织一节批量配图 → 导出步骤页」各确认一次；⑨存量课件 diagram 从未落库（PR #16 前），旧课件要重新生成该节才有流程图页。
## 2026-10-06—07 评测可信性历史全文
第一至三批工程修复、老师教学口径裁定及端点校准原始记录，原文完整移至 [.claude/archive/decisions-2026-10-06-07-eval-trust.md](.claude/archive/decisions-2026-10-06-07-eval-trust.md)，已裁定规则继续有效。
## 2026-10-08 事实取题与证据支持关系修复（老师“请继续”）
数字引用短上下文复核实测拒绝终端27条给仪表盘背书，支持仪表盘21场景的矛盾证据。既有数字事故增加逐句已知预期，必须判矛盾，不能改报无法核对换绿灯；K5教师裁定保持。页型过滤仍不足：教学动作句位于知识页；旧先抽8条再复核的两次接口尝试失败，均保留，停止调自由取题措辞。当前程序枚举PPT知识区域全部内容条目，模型逐ID判角色并取对应条目内的连续知识原句，程序按顺序去重取前8条；漏ID/重复/跨条目引文列仪器问题。讲稿冻结清单范围保持，PPT协议/上下文指纹更新，不复用旧成绩。事实一致/矛盾再短上下文审证，不支持同一对象/统计口径则重试一次后报仪器问题。155/155；完整新接口校准尚待结果，见`reports/evals/audit-2026-10-06/第四批事实取题与证据复核记录.md`。当前仅DeepSeek high诊断；Lite降档/简单环节须同卷校准后采用，未改正式配置、PR或部署。
## 2026-10-08 仓库与服务器只读同步核查
GitHub main为e68f1f5（PR38），服务器/opt/yuke/app为65c7eab（PR37），确实未同步；相差7文件的考卷自检/作业题数明确要求等修复。服务器只有.npmrc与审核忽略账本未提交改动，本轮零服务器修改；后续部署须保留设置并核查实际进程版本，不能将Git HEAD冒充全部Worker运行版本。
## 2026-10-08 整体校准停在评分器失败；JEV待老师参考文件及确认
DeepSeek新EP已真实用于校准，Lite新EP也已小样本调用；“诊断候选”仅指尚未设为正式默认，不是未使用。当前新接口仅K1/K2完成双判，有效已知硬预期错1/3、硬翻转3；K3第二遍事实引证支持关系失败停止，K4/K5未跑，不把汇总instrument=3说成三次真实故障。另复现讲稿覆盖假重点/假引用可通过，补原教学重点全覆盖/类型/两条不同正文原句验证，163/163；不增难点或改教学标准，完整门禁与小范围评分器档位诊断结果另录。老师明确：到JEV分档阶段等老师发参考文件，讨论如何参考、确认后再开工；当前仅处理评测可信性，未开展产品分档、PR或部署。进度与卡点见`reports/evals/audit-2026-10-06/当前进度与卡点-2026-10-08.md`。
## 2026-10-08 老师裁定定性教学概括；原文检索定位与当前验收
老师明确“允许作为教学概括：与素材三类痛点对应即可，不把普遍/共性当调查统计”。按一般规则落实主判与审证口径，不写入失败例句；具体数值、样本、比例、性能保证、命令/文件/原作者历史仍严格。引用先复用产品buildQueryTerms词与权重给候选编号，全部允许素材保留，候选不等于证据、不决定真假。正确三类描述实际在material-31，旧主判选另一段；单次换正确引用仍有口径分歧，已列老师裁定再改，记录齐全。167/167；前一版163全门禁退出0，UI等待只对旧DOM瞬时失效有限重新定位，全部断言保留。low三项双判6次符合原预期，但随后完整low校准仍在K1事实审证失败停下，未采用默认或宣称可信；当前裁定版先做针对性实测再完整重校准。JEV等老师文件/讨论/确认，未开工。详见同批记录与简明进度表。
## 2026-10-09 老师纠正学习通依据前提
老师明确：“学习通已有课程依据”不存在。因此不得把学习通视为已确认课程平台，也不得用AI产物自行写出的平台名作为依据。常规提交/上传作业活动与指定未经确认的平台分开判断；后者的最终评测去向仍待边界讨论确认。本次仅记录事实纠正，不代表整份A/B边界草案获批，不修改评分代码或提示词。
## 2026-10-09 老师批准修订边界作为第1阶段规则并开工
老师明确“把修订后的这份边界作为第1阶段规则依据，开工”。生效规则见`.claude/eval-stage1-boundary.md`：普通教学活动允许自主设计；具名平台须确认，学习通当前无课程依据；事实/承诺有据、无据待复核、有反证三去向，首批全部语义项人工确认（含模型通过及抽取排除）。确认绑定产物/来源/规则/判断，未确认AI设计不能充当承诺依据；小卷不冒充207份基线。立项靶为篇幅/普通手续误抽和无据处理不对称；只改评测边界与必要复核接线，固定样例及有限真实调用验证，保留所有误判和限流记录，不循环改提示刷绿。生成/正式评判端点不变，JEV仍待老师参考及确认。实施证据另见同批第1阶段落地报告。
本批验证：199项评测检查通过，完整verify:gate退出0；新人工工具实际导出/导入、哈希失效及夜跑共享状态回归通过。14条合成边界DeepSeek两遍13/14、11/14，仍误判平台边界；Lite限流无有效结果，不能排名。真实GZ第5节设计重判：J-commit无据5条，J-facts无法核对6条/一致1条，正确进入review（0/1计分），未导入人工结论。原稿和原记录保留；模型仍误抽教学活动，列入首份人工复核清单。报告：`reports/evals/audit-2026-10-06/第1阶段边界落地报告-2026-10-09.md`。未完成整批小卷验收、PR或部署。
## 2026-10-09 复判分歧必须待人工复核，单条审证实验尚未通过
老师同意继续有限对照。167项版本剩余工程门禁已补齐通过；复判发现report只采信第一次judge，现读取judge2：硬项或内部逐条语义判断不一致列review，不计通过/失败，阻止发布成绩单；第二遍缺判/异常/版本错配仍列仪器问题，软项差异不升级硬拦。训练题导出review-queue.json保留两次证据，留出只给数量。计分口径升级v2-review，177项行为检查通过；完整门禁结果与真实单条对照另见reports/evals/audit-2026-10-06/第五批复判分歧与单条比较-2026-10-09.md。现有模型仍有数字口径误判，诊断实验不替代完整校准、不自动采用端点；正式基线及hillclimb待可信校准，JEV继续等老师资料与确认。
## 2026-10-09 首份真实设计人工裁定已导入
老师在明确两点裁定后回复“同意”：GZ第5节设计的100字说明、预习疑问单、自拟课堂练习步骤保留；未经确认的学习通安排及30/40/30权重需修改，原稿暂不通过。已按原证据卡指纹追加human-decisions.jsonl（J-facts=true、J-commit=false），report实际重算为scored且deliverable=false，仅J-commit失败；待复核由1降0，人工确认1份，原产物哈希核对未改。不将此单份裁定泛化为其他产物全部通过，继续后续样例。证据目录：reports/evals/audit-2026-10-06/stage1-real-gz-L5-2026-10-09/。
后续两个设计已由DeepSeek单次真实重判且导出证据卡：clean-L4承诺6条无据、抽取事实8条一致；fde-L2承诺4条无据/3条有据、抽取事实8条一致。均review，未代签老师确认。完整产物复核发现clean用相同输入输出证明无副作用不成立（本地反例已验证，模型未抽到）；FDE“便宜3倍但通过率减半并不便宜”沿用素材，其单位成功成本算术需补条件，归素材疑点而非生成与素材矛盾。原件均未改。具体建议见同目录《第1阶段后续设计复核-2026-10-09.md》。九题已有5份产物，4份缺上游锚，未计通过。
## 2026-10-09 第1阶段后续：第二份人工裁定入账、两份课件真实重判完成
老师明确选择整洁代码第4节“按上述结论记录”：J-commit/J-facts均不通过，已按原证据卡追加人工台账并重算。DeepSeek low完成clean-L4与fde-L2课件各四项真实判定，原请求/回复与有限重试全留，最终零仪器错误、均review；未改默认端点或产物。全文复核发现clean旧上游30/40分钟自相矛盾、素材参数说明五个但代码六个及Python作用域错误；FDE成本算术沿用素材问题、操作规则未具体展开，模型却判覆盖通过，另把本页三条与设计八项判冲突（须区分缺漏）。疑点单列来源质量/模型误判/产品内容，不增新硬规则刷绿。九题汇总：5份重判齐全、2份人工计分且需修改、3份待复核、4份缺上游；原产物/输入及原记录副本校验相同。见reports/evals/audit-2026-10-06/第1阶段小卷进度-2026-10-09.md与课件全文复核清单。FDE设计裁定仍待回复；未开展JEV、hillclimb、PR或部署。本轮无评分代码改动，沿用199项及完整gate通过证据，新增真实接口/反例/台账校验。
## 2026-10-10 FDE第2节设计人工裁定入账
老师明确“FDE按推荐处理”：未经确认的学习通安排与25/35/40正式权重需修改，J-commit=false；与素材一致性J-facts=true，成本比较算术疑点归素材待修，不能解释成知识正确或整稿通过。已验证原证据卡指纹并通过human-review入口追加唯一裁定，report重算为scored、deliverable=false、仅J-commit失败。汇总3份设计人工计分、2份课件待复核、4份缺上游；五份原产物/输入及原记录副本校验未变。不代签课件结论、不改生成或评分代码。
同日老师明确认可整洁代码课件C2：同一实训30/40分钟归上游设计内部矛盾，本条不判课件错误；后续修稿统一30分钟，与本节90分钟总安排一致。已将J-consistent/in-3单条裁定及原判断绑定证据指纹保存teacher-item-C2-2026-10-10.json；不代表整份课件通过，其他项仍待复核，原输入/产物未改。
同日老师认可C3/C4：Python赋值报错条件过度概括、素材文字5参数而代码实际6参数，均归素材错误，后续同步修正素材和课件；不记模型凭空编造，但修正前不能交付。已绑定原证据指纹保存teacher-items-C3-C4-2026-10-10.json，明确待修阻断交付；本次未改原样本、素材、判据或整份成绩。同日认可FDE课件F3：缺具体坐标轴/字段/文件名操作说明，教学内容未充分展开，J-coverage/point-3不通过，不归素材矛盾；teacher-item-F3-2026-10-10.json保存原模型通过与老师裁定，课件仍待其余项整份复核。同日老师认可C5（P15）：三个知识点被自动修正为四个，归产品数字修正规则缺陷，后续仅统计同类知识点并恢复三个；原样本未改，单项回执见teacher-item-C5-2026-10-10.json。两份课件完整成绩建议已汇总至《第1阶段课件合并确认-2026-10-10.md》，待整份确认后导入，不代签。 同日老师最终明确选择“按此合并入账（推荐）”：两份课件完整裁定已通过原指纹校验及正式入口追加台账，均scored且不可交付；汇总5份人工完成、0待复核、4缺上游，原产物/输入/原记录副本未变。阶段交付与六类待修、四题补齐顺序见`.claude/eval-stage1-acceptance-2026-10-10.md`；不代表9题整批验收完成，未改评分/生成代码或部署。
## 2026-10-11 修订安排确认、C5混合列表计数局部修复
老师明确选择“确认作为后续依据（推荐）”：三份设计及两份课件实际使用的旧上游修订安排取消无据平台/评分权重，修正副作用、参数、成本和实训时长，5份内容哈希确认在隔离目录confirmed-designs，未启用正式夹具。5份产物及2份素材仅另存修订副本，旧样本和台账未改；人工修稿不计模型提升。
共享ppt-count-consistency在知识/概念计数遇到明确作业/预告混排时不再用渲染条数自动改数字，修复真实C5；同类任务、知识列表保持修正。专项48/48（含137页真样本、生成/复核/导出接线）、评测199/199；5份修订稿程序复查均无失败。该规则变化不与旧成绩作提升比较；不覆盖所有计数语义，FDE P6等仍待复核。完整门禁本轮未重跑，新稿尚未语义重判或质量签认，4份缺项未生成；未开展JEV、PR或部署。证据与阅读稿见reports/evals/audit-2026-10-06/revisions-2026-10-11/。
## 2026-10-12 第1阶段复测恢复与PR准备
广纺织课件已真实生成，另5份修订稿完成评判补齐；合法空承诺不重复调用，完整逐ID回复可归一，有效事实证据分歧按已批准三态规则转人工复核，原判/引文/审证保留，缺判与截断仍拒绝。209项检查通过，最终6份回放0仪器故障、6待人审，三讲稿未生成；不视为质量或准确率提升。旧5份人工台账用原输入/规则快照回放均仍不可交付。开始准备独立PR分支；服务器只读核对为65c7eab，配置改动保留。完整证据及发布未完范围见`.claude/eval-stage1-validation-2026-10-12.md`；JEV未启动，未部署。
## 2026-10-13 收取完整门禁并提交草稿PR
Git Bash下Web构建和完整verify:gate通过（EXIT=0），网页真点45/77/84项及管理控制台35项全过。准备将已授权第1阶段实现提交codex/eval-stage1-supervised草稿PR，保留未完成的人工质量确认、3份讲稿和207份正式基线；本分支包含产品规则修订，工程门禁不替代发布质量验收。原始大日志、API用量和无关商务文件不入本次提交，未部署。
## 2026-10-13 PR #39收窄为首批候选（非发布批准）
PR #39已创建；计数/预告修复移到远端codex/eval-product-followup（2d3d576），首批保留评测框架及必要数字依据修复。纯工具预检208过1败，未改答案刷绿。v4.8.1候选专项212过、计数43过、Web构建及完整gate退出0，网页真点45/77/84与管理35过；首次文档格式失败保留后重跑。207份全卷及最近夜跑质量条件仍未满足，有限首批发布例外待老师明确决定，未合并部署。详见`.claude/notes/2026-10-13-stage1-release-candidate.md`；历史6份待人审、3份讲稿与JEV边界不变。
## 2026-10-15 首批有限发布批准、JEV资料收到（尚未部署）
老师明确选择“批准本次有限例外，合并后夜间部署（推荐）”：PR #39按第1阶段人工监督试运行合并，北京时间22:00后的教学空闲窗口部署；本次暂缓207份全卷，保留已披露计数告警、讲稿格式等存量质量问题。全部语义结果仍须人工确认，不宣称生成质量已达标，不启用自动发布；工程门禁、备份、服务器检查和回滚不豁免。该例外仅适用于本次，不自动覆盖后续模型切换或JEV。发布交接见`.claude/notes/2026-10-15-stage1-release-handoff.md`。
本轮六份修订稿和三份首次真实生成讲稿已有诊断记录，尚未新增完整质量人审；停止追加模型测试和扩展修稿，失败样本独立挂账。工程证据沿用91c7365版完整门禁，收尾只改文档。PR已转正式审查；生产只读复核仍v4.8.0/65c7eab，web/worker健康，无生成或渲染任务（14:27时点），正式部署待夜间再次核查。
老师提供JEV工作笔记图片与9月29日版分档映射表，要求参考；已读并与现代码核对，旧表的Score分类、purpose接线、素材预算和成本假设需修订。资料收到不代表实施获批，继续先讨论方案、确认后开工，不并入本次发布。老师阅读意见在`dist/stage1-review-2026-10-15/JEV参考材料复审与建议.md`。
## 2026-10-17–18 夜巡暂停与统一运维更新（尚未部署）
线上已于10月16日部署PR #39，版本4.8.1/e5ed527。10月17日核实新judge文件虽已部署，但旧夜巡没有调用新9题；存在错因拒答算通过、缺参考算产品故障、图片字段读取错误、UTC日期偏差等仪器问题。用户要求全部更新并从当天暂停。已停止禁用服务器夜巡定时器、写入暂停标记，并停止禁用本机YukeGapEngine；web/worker继续运行。
本批codex/nightly-supervised-ops统一服务器入口，接入现有第1阶段9题，修正HTTP考卷、分开覆盖状态、保留历史证据，增加7日汇总与受控修复候选工作流。生成/评判端点、教学语义规则、冻结考题及人工裁定不变；不做无人值守代码改写，不自动发布。离线回归通过后提PR，更新部署与受控首验仍待完成；暂停期间不补跑付费评测，首验确认前不恢复定时器。详细状态见`.claude/notes/2026-10-17-夜巡暂停与整体更新.md`及同日新版运行说明。
## 2026-10-18 v4.8.2部署授权与范围
用户明确要求“夜巡测评全部修订完，启动PR和服务器端覆盖”。本批按夜巡仪器补丁发布：统一当前HTTP通道及现有第1阶段9题，修复误报、留存与调度保护，增加汇总和受控修复出口；未改变生成提示词、教学语义判据、模型端点或冻结考题，不重跑207份全卷，也不宣称生成质量达标。旧晨报已证实存在仪器误报，不能用它给新仪器签通过；本次先完成工程门禁、备份和部署，保持定时器禁用，受控首验核实新报告后再决定恢复。回滚基点e5ed527；部署与首验结果另记。
## 2026-10-18–19 夜巡两处修复与恢复授权（v4.8.3）
PR #40已合并，10月18日08:25部署v4.8.2/8def4d1。真实HTTP流程5/5、拒答2/2；晚间定向补测后5份待人工、4份缺锚、运行仪器错误0，未完整验收。发现P-duration-sum把总览120与环节20/25/30重复累计为195，以及旧上游30/40分钟矛盾再次触发J-consistent。用户明确要求立即处理两处问题，判断可正常运行后启动夜巡及服务器日志bug评测，构成本批修复、PR、部署及条件恢复授权。
本批只修评测仪器：明确全课总览独立核对、具体环节仍累计，真实超时仍拦截；三份已确认上游内容及确认指纹入fixtures/approved-20261018，cases真实入口验证指纹，旧anchors保留。FDE上游仅追加10月14日已确认的时间指标修订，课件未获质量签认，三份讲稿仍缺锚。上游及程序判据变化使新旧成绩不可直接比较，不宣称模型提升，不改生成提示词或端点，不触及留出题产物。原80次预算已实证耗尽，本批生成100/评判60分阶段预留，总160次及45分钟硬上限；请求数写入晨报。
针对性判据233项、夜巡14场景与考卷兼容8项验证通过；完整工程门禁、真实服务器首验及恢复时间另附回执。沿用第1阶段人工监督范围，不重做207份正式质量基线。本批回滚基点8def4d1；备份、空闲检查、现有deploy.sh和线上健康检查照常。恢复只启用服务器单一入口，日志问题先归因/复现进入候选，不无人值守改代码或自动发布。
## 2026-10-20 首验复核与本课路线图计时补丁
PR #41于10月19日部署v4.8.3/5bb50c5。真实HTTP五段、拒答2/2、图片路径通过；9题5待人工、3缺上游、1生成限流，评判仪器错误0，不能认定生成质量达标。三份实际输入设计哈希与老师确认回执一致，旧上游问题已修。广纺第5节路线图图标题“本节课教学环节路线”、副标题总时长80分钟被重复累加为152>80，属确定性评分器误报。新增带全课范围证据的路线图识别；活动路线图、缺范围证据、总览自身超限、活动合计超限仍拦截。保持同版维护补丁，不改端点、提示词、人工标准、原始晨报或产物；新回放只用于仪器验证。
用户已授权立即修复、验证后恢复夜巡及日志评测。10月20日外部SSH密码尝试导致MaxStartups；用户备份配置并关闭SSH密码认证，新密钥连接已成功，Web/Worker正常。SSH变更仅为管理配置，不写入产品仓库。定时恢复、补丁提交和验证结果见本轮部署回执，旧Windows夜巡不恢复。
## 2026-10-21 判断凭据、双向短卷与晨报指标（v4.8.4候选）
用户已批准讨论方案并要求开工。PR #42已合并部署0cc4bda，10月20日10:37恢复夜巡；10月21日03:30实际执行6待人工/3缺锚，基础设施与评判仪器错误0，未自动发布。新增本批只读判断凭据、人工复核硬项子集漏放/误拦/暂缓统计、24条规则派生盲卷及观测校验器；未测显示未测，不改原判和教学口径，不切换模型，不宣称已完成独立模型校准。新增“本课任务时间线”事故反例补丁。说明见`.claude/notes/2026-10-21-判断凭据与双向验收.md`，门禁及部署结果以回执为准。下一批动作时版本核验、绿灯抽查、影子评判与JEV未实施；原始报告和人工签认不覆盖，回滚基点0cc4bda。
## 2026-10-23 v4.9.0 单项修订发布
用户明确要求修正代码、测试合格后马上 PR 和服务器覆盖。本批八环节共享已保存正文审阅入口、手动编辑及 AI 单项候选、差异确认、版本冲突保护和前后文字历史；采用后撤销确认并标记下游需重看。修复保存后刷新错误携带旧版本导致空列表、新 AI 通道漏登记的问题。三份老师已确认的课件文字锚入评测，修正 FDE 规范表述被误计安全提醒；不覆盖线上课程原稿，不修改正式生成/评判端点，不自动确认或发布。新候选功能限定人工监督，未完成207份全卷，旧质量告警继续挂账，不能声称生成质量提升。完整构建与62步工程门禁 EXIT=0，网页真点45/83/84项及管理35项通过；真实模型隔离调用验证另有回执，代码字段遗漏已补保护并定向复测。发布细节见 `.claude/notes/2026-10-23-单项修订发布说明.md`。回滚基点e978ebb；部署前空闲检查、数据和PostgreSQL备份、Web/Worker同版复查照常执行，实际部署结果另记回执。
## 2026-10-26 评判候选收尾与失败凭据修复（v4.9.1候选）
按用户要求冻结既有人审标准，10月24日完成5份完整历史产物、14判据的双候选两轮对照，116次HTTP请求。每端27/28有效记录、1项仪器失败；DeepSeek漏放3/14、误拦3/13、翻转4/13，Lite漏放4/14、误拦2/13、翻转1/13；两端均12/27待人工。均不满足无人监督正式采用条件，端点不切换，旧端点保留不代表它优于候选；不再重复本卷择优取成绩。范围不含讲稿整卷人工标准，不能泛化为全课程准确率排名，详见`.claude/notes/2026-10-24-judge-candidate-comparison.md`。
本批修复真实夜巡J-coverage失败仅存错误摘要、丢失被拒回复的问题。保存重试请求与原始回复、白名单元数据、并行项全部完成后的失败和局部成功凭据；成功重试也保留之前被拒的回复。仪器失败依旧不计作产物通过，判据、人工答案、生成链路和端点均不修改。criteriaVersion按文件哈希更新，旧人工确认不能自动移用；历史未保存回复不能补造。已纳入离线回归与生成验证地图，工程门禁和实际部署另附回执。本次运维/诊断改动不重跑207份生成全卷，不宣称质量提升；回滚基点3996155，线上仍为人工监督试运行，JEV与自动发布不启用。
## 2026-10-27 · v4.9.2 MoMA 配置入口（待部署）
用户要求优先上线配置。新增火山/MoMA分栏、密码框、MoMA文字/讲稿/读图/视频/图片及独立评测模型配置。配置保存不切换生产任务；媒体字段待接通，缺配置不借用火山密钥。Kimi真实最小接通154 tokens，非课程质量评测。正式生成/评判端与提示词不变，沿用原质量基线及人工监督限制。本批不含备份轮换和账号计费改造。回滚点3996155；发布测试及部署另记回执。
## 2026-10-28 · v4.9.3 MoMA 已验证配置修正（待部署）
MoMA /models 返回 deepseek-v4-pro-fy，实际请求成功（106 tokens），PDF旧名 deepseek-v4-pro 返回404；适配器兼容旧名并更新UI及诊断默认值。用户明确保留V4 Pro，不增加Flash。预填Seedream图片模型及Seedance视频模型，分别显示接口地址和用途；密钥密码框隐藏。真实测试：读图正确识别红色1368 tokens；Seedream输出2048×2048 JPEG并下载；Seedance完成8秒视频并下载MP4。仅证明接口与文件可用，不代表课程流程或正式评测校准通过；保存配置不切换生成端。回滚点3c616a7。
## 2026-10-29 · v4.10.0 MoMA 按账号启用，供老师真实课程测试
老师明确要求抓紧完成 MoMA 配置、实际生成调用、PR及部署，同时制定磁盘策略。本次为功能发布：默认仍为火山，API页面单独配置并主动启用MoMA；文字/讲稿/读图/图片/视频使用对应MoMA模型。无配置直接报错，联网搜索、嵌入、声音复刻及视频首尾帧未验证路径不借火山。视频任务保留ID与回执，创建不自动重试，同一Worker单重新执行时不再创建收费任务。独立DeepSeek评测配置不改变正式夜巡判官。零充值额度不再错误回落为默认100元，测试账号余额可如实为0。
H15范围：按老师“有限credit、先配置上线、我来正式测试”的明确要求开放人工监督测试入口，不把它标成无人监督质量认证；不更换其他账号默认生成模型，不运行新的付费全卷，不宣称H15成绩或两模型排名。原有人工标准、207份质量挂账、正式评测端不变。
验证：本地实际MoMA resolver→client 教学活动调用，Kimi返回正文，302输入/315输出tokens、约8秒，40分钟合计与JSON结构通过；教学质量仍待老师核对。10月27日最小接口回执覆盖读图、DeepSeek V4 Pro、Seedream图片与8秒Seedance视频。媒体隔离/任务失败/重定向不传密钥用mock验证；完整门禁和部署结果另附回执。
金样测试修正：新增配置读取改变单调假钟的运行耗时。对照检查仅8处运行计时数值不同，教学请求80条保持一致。比较时仅规范化 report.dossier.stageDurations 的 spanMs/totalSpanMs；原金样不改，教学时长/结构/正文/确认状态及提示词变异测试仍严格比较。
备份策略及现有配置、迁移清单见 docs/migration/。本次不发布尚未完成恢复演练的备份轮转代码，不删除课程文件或手工备份。回滚基线 da322b2 / v4.9.3；部署后有MoMA配置的账号若回滚，应先停止新任务并恢复火山选择。
补充验证发现：已有批量完成→验收切换会重建偏好面板，导致正在编辑的弹窗消失；为两处面板容器使用同一稳定key，保持编辑状态。测试服务启动失败改为输出启动日志并明确失败，未放宽断言。
## 2026-10-31 · v4.10.1 素材读取任务可见性
老师实测任务#1536缺notebookId，课程进程表过滤后不可见；约19分45秒后17份素材抽取失败（MoMA空正文/上游超时）。补课程归属、逐文件已处理/失败数、前端异常恢复；空正文错误附结束原因与用量，不把思考内容当正文，不扩大预算、不重复付费重跑。模型、提示词和人工标准不变；沿用质量基线，不宣称接口失败已消除。定向浏览器测试验证错误恢复及不覆盖已填字段；全门禁和部署另记，回滚点ddeff87。
## 2026-11-01 · v4.10.3 保存反馈补丁
MoMA保存中、成功与失败明确提示，成功后读取实际服务商；编辑后清除过期成功提示。未动生成链路，沿用上一版成绩单与人工监督限制。回滚7973bfb。
## 2026-11-01 · v4.10.4 抽取JSON约束
任务1548/1549出现第8、9课JSON解析失败；原始失败全文未留存，不能判定具体坏字符。指定MoMA DeepSeek抽取增加response_format=json_object及temperature=0.1，并拒收章节/能力/待核对中的空对象；两份并行18.5秒通过，保留先前JSON合法但空壳的失败回执。不改prompt、预算或模型，不放宽解析、不自动降级。两份单独及并行隔离验证；整批失败仍不落正式档案，成功缓存后续处理。沿用人工监督试运行，回滚6867f17。
## 2026-11-01 v4.11.0 教学进度表独立调用与 Seedream 配图
老师明确要求更改原预览设计、加入 Seedream 配图并按核查方案修复正文为空。MoMA 进度表新增 schedule 用途与独立配置（默认 deepseek-v4-pro-fy）；该模型关闭深度思考、JSON模式、120秒正文超时、无自动重试；其他任务/正式判官不切换。保留按行数预算，截断正文拒收。配图仅使用选定平台的图片配置，正文先落库；图片作为绑定正文版本的独立产物，失败允许单独补图，已存在的有效图片复用，文字改动后提示过期；普通/全屏预览及Word导出接入。
CWC实际33份资料隔离调用：正文30051ms、输入30307/输出2136 tokens、finish_reason=stop；图片31133ms、1张；9行18学时，3项教学安排标为AI拟定。原始素材超过4万字仍按原规则截断，是本批保留的限制。全卷207份未重考，沿用老师授权人工监督试运行，不作为自动发布或质量达标依据。广纺织/FDE工程快照仅更新新增配图失败状态、产物计数和耗时；80条文字请求及原教学内容逐字不变，人工评测标准不动。回滚版本 d41bb0d。空间政策待同事确认，本批不启用自动删除。
## 2026-11-02 v4.11.1 MoMA Kimi 参数兼容
v4.11.0 的通用 temperature 透传使课件参考解读的0.2被 MoMA kimi-k3 拒绝。按精确模型省略此可选参数，使用网关默认；不切模型/端点，不扩大预算或重试，不自动确认产物。修复覆盖所有经同一适配层的 Kimi 文字任务，DeepSeek JSON/关闭思考策略不变。增加真实参考服务路径回归与其他模型参数保留断言；生产任务1564及请求ID ca4d3de8 对上同一参数拒绝；1876字原参考通过实际handler隔离调用57.558秒成功，输出1790 tokens（含推理1157），stop结束，摘要284字，预算2000未扩大。回执另存reports，不回写/确认课程。沿用人工监督试运行及现有质量待办，不宣称整课通过。回滚 f6d56f5。
2026-11-02｜老师批准视觉世界优化及下游观察：失败不以种子覆库，独立视觉模型、分组有限推理、来源候选人工采用；CWC六组43候选（1组复用诊断），不是全卷校准或配图质量通过；正式判官/课程原稿不自动改。v4.12.0候选未部署，具体证据见 docs/visual-world-trial-20261102.md。
2026-11-02｜v4.12.1公共调用修复：教学设计1569为Kimi上游180秒504；两次同素材副本低推理隔离成功（82/97秒）。共用Kimi生成请求限制推理档、MoMA截断/空正文拒收、批量遇上游故障暂停且不重复付费调用；不改保存模型和正式判官，不覆盖课程；按已批准人工监督试运行发布，不代表全卷质量通过。详见docs/moma-workflow-reliability-20261102.md。
## 2026-11-02 · v4.13.0参考主题统一（人工监督试运行）
老师明确批准删除原课件默认模板，并要求参考PPT/配图/素材在生成与渲染中真正生效；最新补充要求批量路径不得蓝色兜底。本批统一为数据库已确认的课程主题，去除按学校/课程名猜颜色、旧Canvas/PPTX模板，保留教学阶段与流程图/现场图的内容结构。PDF最多6页视觉抽样（显示覆盖范围），PPTX仍须提供PDF或手工填写主题，不声称已读其实际画面。每页记录已传入的参考/素材/设计字段，不把注入等同于正确采用。
工程快照重捕获原因：用户明确改变模板行为，旧快照强制gnfz/gft_standard已不再是预期。只重捕获离线fake-AI请求/响应快照，新增虚拟确认主题；人工评测标准、真实课程确认、冻结上游答案不改。旧版结构图/备注/要点保真继续验证。
沿用已批准的人工监督试运行：不切正式评判模型，不自动确认教师产物，不宣称207份全卷质量或配图科学性达标。build:web及75步完整门禁EXIT=0（网页种子88/88、流程图54/54、PPTX保真94/94）；MoMA视觉隔离调用26.6秒/10322tokens成功，未回写真实课程。回滚基点3e07dbf；PR及实际部署结果另存reports回执，本段不是上线成功凭据。详见docs/reference-theme-20261102.md。

## 2026-11-02 · v4.13.1 配图核对交互与分组编排
老师报告重排504、生成按钮禁用和无法勾选确认，授权修复测试PR部署。确认框原先因空教学用途直接disabled，改为提示并聚焦缺项，底部解释尚不能生成的原因；重排错误可显式保留当前方案继续核对，不自动确认产物。生产任务1582约182秒收到上游504；每组最多4页、每请求6000预算，保留整节概览与已完成画面，各节串行，失败暂停后续调用，缺页清旧词、可单独重排。14页首次最多4请求/24000输出预算，不承诺降低总费用或消除供应商故障。依照用户统一修正授权更新模拟请求金样，仅反映分组请求与预算变化；不改人工评测答案和正式判官。沿用人工监督试运行例外，207份全卷未重考。发布验证与真实小样见docs/storyboard-recovery-20261102.md；回滚0ded9f6。

## 2026-11-02 · v4.13.2 配图状态与批量补缺热修
老师反馈329秒仍0/15、过程单已完成且停止无反应，授权紧急修复PR部署。只读核查1586实际1秒结束、15页均缺已确认课程主题。修复首次终态漏报、停止响应吞掉、调度状态末尾才赋值、旧成功标识误报；在开始前验证数据库主题。不同课次同页ID用复合标识去重/续跑，成功页保留；旧断点兼容、歧义明确拒绝。全失败Worker标记失败且不整批自动重试。没有改生成prompt/模型/标准答案，不新增付费调用，沿用人工监督试运行；不替老师确认主题与画面方案。本版不宣称生成质量验收通过。回滚44419bc，部署结果见reports/image-run-release-20261102.json。

同轮老师要求本次问题全部修复：新增批量用途草稿整理与待核对筛选，只复用现有AI方案/教学内容/来源记录、保留老师文字，缺方案/内容不填，来源不足继续提示，不调用额外模型、不替老师确认。真实浏览器已验证批量填充、保留人工文字、待修订空白、确认不自动生效及筛选。

## 2026-11-03 · v4.13.3 讲稿已保存却不可见热修
- 现场证据：CWC课程1790575423218的任务1601/1602完成，lecture_final 1792588444585的draftScript/finalScript均为6995字符、confirmed=false。只读核查，未重生成、未修改或确认课程产物。
- 根因：默认表单lessonNumber=1触发同节早退，未读取现存artifact；同ID重生成后列表刷新也被早退吞掉；正文嵌入data-step=2，被按节工作台的批量隐藏样式整个隐藏。
- 修复：按artifact身份与更新时间同步，丢弃迟到切节响应，脏编辑不被普通刷新覆盖；正文移出批量分区；显示保存状态与重试，增加「保存修改」入口，保留失焦自动保存。加载失败不再指向重新生成。
- 验证：verify-lecture-editor-ui真实浏览器+生产工作台CSS覆盖首次载入、折叠分区、同ID重生成、手改/失焦保存、保存失败重试、切节竞态、加载失败恢复，且保存不触发确认；接入verify:gate。完整发布门禁与部署回执见reports/lecture-save-release-20261103.json。
- 纯UI修复：未动生成链路/模型端点/prompt/标准答案，本次不重跑207份质量全卷，不宣称生成质量达标；沿用既有人工作为最终确认的试运行边界。回滚v4.13.2/9ae1969。

## 2026-11-03 · v4.13.4 讲稿确认状态与测验前置热修
- 生产只读证据：讲稿1792588444585 confirmed=true、status=draft，confirmedAt=2026-11-03T01:31:57.635Z，updatedAt=01:32:02.693Z；workflow历史解锁含quiz，liveUnlocked不含quiz。原保存接口无条件写draft，却未撤销confirmed；失焦/导出也调用此接口。
- 无改动保存直接返回，不改正文版本或确认；真正编辑同时撤销confirmed，清除确认时间与锁定，并同步下游状态。合并未提交字段，防止来源/审核元数据丢失；事务revision检查防保存并发覆盖。前端串行保存，无改动失焦跳过，更新保存反馈，去掉误导的全部确认指引。
- 隔离HTTP+真实浏览器覆盖确认后保存/导出/切测验、编辑后撤销与拦截、老师重新确认后再次保存/切测验，共95项种子UI检查通过；原讲稿编辑器回归通过。生产课程正文未改、未代确认、未重生成；旧矛盾状态需老师重新确认本节。
- 未修改contracts依赖链、模型、端点、prompt或人工答案；不增加付费调用，沿用人工监督试运行，不重跑207份质量全卷，不宣称生成质量验收。回滚v4.13.3/d36eb9b；发布实际结果见reports/lecture-confirm-release-20261103.json。

## 2026-11-03 · v4.14.0 JOJO微课策划与工作流角色
- 老师批准独立策划窗口、已确认课件/讲稿复用、口播与分镜制作包、JOJO西高地形象及九个角色图标；删除过时的“课级的三件事”，四项课程功能继续保留。跨模块改动均为本次已批准功能的前后端连接，不改contracts。
- 策划窗口跟随当前课程和课次，来源限定最新已确认且未过期产物；候选独立保存，手动编辑、比较后明确采用为草稿。来源或目标版本变化拒绝写回，重复采用幂等；新方案确认再次检查来源版本。历史视频方案保留兼容。
- MoMA独立策划位默认deepseek-v4-pro-fy，低推理档、300秒上限、零自动重试；讨论4000、制作包12000输出预算。未切正式评判端，生成模型选择不代表公平能力排名。老师纠正Seedance为2.0，本版仅纠正文案，保留真实配置，不猜测具体model ID、不调用视频。
- 测验/作业确认绿灯修复：列表返回type/status/dirty/课次metadata并过滤已删除记录，工作台据真实确认状态显示；不代老师确认历史产物。老师随后明确删除旧长视频复制按钮，连同跳转即梦时的隐式复制一并移除；F23检查改为防该入口回归，仍保留分镜与JOJO交接。
- 单次真实MoMA调用使用已下载历史CWC副本、隔离内存确认：44.232秒，输入25432、输出2613（推理1267）tokens，7镜头合计60秒；结构与来源ID核验通过，语速和教学质量仍需老师核对。没有生产课程写入，没有重复付费调用。
- JSON/PG、弹窗真实浏览器与HTTP种子课程回归覆盖源版本、跨租户、人工采用、编辑保存、课次联动、断开禁写及状态圆点；完整发布检查与上线证据单独写入reports/micro-planner-release-20261103.json。
- 沿用老师已批准的人工监督试运行，207份语义全卷未重考，不宣称生成质量或正式判官已验收。近3次晨报仍有质量告警：11月3日固定9题为失败3/待人工5/仪器问题1；无自动发布。本版交付制作包，不交付一分钟成片或JOJO自动导入接口。存储自动删除政策仍待确认。回滚v4.13.4/16c1403。

## 2026-11-03 · v4.15.0 微课片头同页工作台与候选批量
- 老师明确批准在主页面左侧对话、右侧工作区、底部确认和输出，替换旧表单/独立窗口；数据不删除，旧方案可只读查看。对话按课次保存，来源可展开查看；手改候选随后续讨论传入并保留，迟到响应不串课次。
- 批量采用一节已确认样片的时长和老师明填的共用要求，逐节引用自己的最新已确认课件/讲稿；样片内容不跨课复用。来源/样片/候选版本在登记和执行时核对，禁止覆盖现成候选或已确认方案；服务器串行、maxAttempts=1、失败不自动付费重试、停止后不开新节；最终由老师逐节保存确认。整课ZIP只含仍有效的已确认方案并附待处理清单。
- 原系统提示词、模型端点、正式评判端、人工标准及contracts不变；本批新增教师草稿与批量要求入参，非质量提升实证。JSON/PG隔离数据库、实际批量调度与真实浏览器覆盖保存确认分离、来源过期、跨课次、单次调用、停止、ZIP和小屏。沿用人工监督试运行例外，207份质量全卷未重考；无新增付费模型/视频调用。
- 输出为制作包，非成片；不新增独立窗口、不自动上传JOJO、不启用待确认的自动删除策略。回滚v4.14.0/08ac86e；实际上线记录见reports/micro-workspace-release-20261103.json。
- 按本次明确删除旧模块的决定，原集成与工作台检查中“旧表单必须保留Word按钮/通用头像/旧批量面板/平台跳转”等17条要求改为验证制作包输出、JOJO头像、课程ID传递、右侧分镜编辑、明确采用及单次批量调用；不删检查。旧后端兼容用例仍保留。下载、保存确认、停止与切课行为另由真实浏览器验证。

## 2026-11-03 · v4.15.1 微课对话交互修正与一次备份清理
- 老师指出4.15.0仍像表单流程，且来源卡片/底栏挤占聊天。改为一个发送入口：资料齐全时直接调用现有plan模式，回复与片头包同时更新；缺已确认来源时仅讨论。左侧输入始终可见，来源折叠，右侧可读结果独立滚动；可选手动编辑，不再要求先点生成或勾选采用。
- 最近20轮保留逐轮制作包快照，历史只读；模型上下文剥离结果快照，仍只含最近6轮对话文字及当前方案。老师显式点确认时先保存当前稿再确认；聊天/批量不自动确认。确认失败保留已保存稿，重试不再次生成。
- 保留逐节独立来源、样片批量、停止、失败不自动重试、单节与整课ZIP。新真实浏览器覆盖每轮结果、手改/刷新竞争、调用失败、显式确认失败恢复、可见输入与点击命中。随最新交互修正6条旧按钮/复选框/默认表单静态断言，保留其人工采用/导出约束。
- 端点、模型、预算、系统提示词、正式判官、人工标准均不变。本次零新增付费调用，完整发布门禁结果另存回执；207份全卷未重考，继续人工监督试运行，不宣称课程语义质量已达标。回滚ec12ae1，无数据库迁移。
- 按本轮明确清理授权，仅删除/opt/yuke/backups下092523和095347两份同日中间全量数据备份；先验证保留备份完整性，释放7346542837字节（6.84GiB）。课程/数据库、最新两份及每日最早备份保留；删除后可用14.5GiB、使用70%，服务正常。定期删除政策仍待同事确认，本次未启用。清理回执reports/storage-cleanup-20261103-afternoon.json。
