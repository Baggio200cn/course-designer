# DECISIONS 归档 · 2026-09-06 ~ 2026-09-07（只读）

> 2026-09-11 从 DECISIONS.md 入口移出（入口 <700 行规矩），原文一字未改。

## 2026-09-06 · F100 学校端试用反馈 2/3：建课重复且删不掉 + 备课空间锁死直落进度表

学校端网络慢，老师建《能源化学》时点了没反应就连点，首页留下 5 张同名卡片、没有删除入口；
点进去直接落在 ② 教学进度表，① 备课空间显示"未解锁 · 等待上一步确认后开放"，点了静默无反应。

**根因（一处真源写对了，五处副本各写各的）**：
`contracts.computeUnlockedStages` 早就把 `['material','schedule']` 当作永远解锁的起点；但
`index.js normalizeUnlockedStages` 基集、`db-simple` 三处 workflow 默认值、前端 `STAGE_KEYS_V4` fallback 与
`unlockedStages` fallback，全部硬写 `['schedule']`。建课后靠前端补一次 `setStage('material')` 把 material 写进去——
慢网络下这一次超时，material 就永远不在解锁集里；前端 `selectStage` 守卫 `unlockedStages.includes(stage)` 直接 return，
所以"点了没反应"。这不是网络问题，是**默认值有五份副本**。

**修法（F100）**：
① 新增 `v2/stage-starts.js`：`START_STAGES = computeUnlockedStages([])`——**从契约行为推导**而不是再抄一份，contracts.js 一字不动（H1 无需例外；第一版改了 contracts，被钩子拦下才改成推导——钩子这次是对的）；index.js / db-simple 三处 / 前端两处全部引用它；
   `createNotebook` 默认 `currentStage='material'`，不再依赖前端补 setStage。老库存量记录在下一次 getState 归一化时自动补齐。
② 前端 `unlockedStages` 永远并入起点集合——后端存量怎么写都不许把备课空间判成未解锁。
③ 建课 ref 级并发守卫 + 按钮"创建中…"禁用（state 更新异步，拦不住同一 tick 的第二次点击，必须 ref）。
④ 首页卡片加「🗑 删除」（走既有 `notebook:delete` IPC，此前一直存在只是没入口）；二次确认；只删记录不删课程库文件；
   handler 对 id 强转 Number（Web 端 JSON 桥传字符串时 `!==` 会静默删不掉）。
⑤ 首页文案"从教学进度表开始"改"从备课空间开始（资料可跳过）"——文案还停在 Phase-10 之前。
断言 F100 共 17 条进 canvas 门禁。

**通用教训**：默认值不是常量，是**契约**——凡"永远为真"的集合（起点阶段、允许清单、基础字段），只能有一份、
只能被 require，不能被抄。抄一份就多一处会在慢网络/异常路径上分叉的地方。

## 2026-09-06 · v4.8 第二轮四项拍板（Baggio）

1. **UI 三栏归位**：按效果图 `reports/ui-mockup-v4.8-三栏归位/` 开工；先出真页面，再调宽度与渲染细节。
2. **工作流**：目标直达（A：老师选目标，上游 AI 自动铺路、标"AI 草稿·未复核"）→ 导入替代生成（C）；松绑依赖（B）否掉，契约不动。
3. **批次顺序**：① 三栏归位（含 V2App 外壳抽离、错误人话、Playwright 真点）→ ② 失效传播 + 目标直达 → ③ 版本证据 / prompt 覆盖率断言 / 审核 gate / 教材零命中回执 → ④ 导入替代 / 重试取消语义。
4. **部署节奏**：F100 不单独上线，全部批次修完后一起部署。

## 2026-09-06 · F101 第①批「三栏归位」落地（学校端反馈 4 + Codex P2-1/P2-2/P2-3）

**做了什么**：外壳五件从 V2App 抽到 `v2/shell/`——`WorkspaceTopbar`（返回/课名/帮助/设置/课程信息开关）、
`StageRail`（左栏 9 环节一条轨 + 专家模式开关）、`StageHeader`（环节头：一句人话"这一步做什么" + 四段式横条 +
助手头像 + 强制解锁 + F83 人话横幅 + 阻塞卡）、`StageFooterBar`（底部常驻"进入下一环节"，取代右下角浮标）、
`ContextDrawer`（右栏覆盖式抽屉：课程信息/素材池/课程库下载/耗时/教师日志，新手默认收起、选择记住）。
退役：中栏九宫格、旧左栏三段（笔记本列表/阶段导航/素材与工作区）、右下角浮标、课程头里的服务器路径。
**只搬不改逻辑**：selectStage / guardLeaveBatch / goNextStage / 各环节面板 / IPC 一字未动；V2App 5700 → 5554 行。

**真点门禁**（P2-3）：`scripts/verify-ui-shell-v48.js` 真 spawn 服务器 + playwright-core 驱动本机 Chrome：
登录 → 建课 → 落备课空间 → 左栏 9 项 → 点 ② → 环节头切换 → 抽屉开关记住 → 页面无服务器路径 → 首页有删课入口。
25 条全过，已串进 `verify:gate` 末尾。缺 dist/浏览器时明确 skipped（不算过）。

**真点门禁抓到的东西（静态断言抓不到）**：
① 旧 CSS 1383 行 `grid-template-columns: 260px minmax(0,1fr) !important` 把三列压成两列，抽屉掉到第二行——页面只剩 580px 高。
② 抽屉作为第三列会被中栏面板的最小宽度（720+420px）挤出屏幕 → 改覆盖式（老师 1366 宽笔记本更需要）。
③ 抽屉内层 320px + padding 溢出裁切 → `width:100%; box-sizing:border-box`。
④ 存量缺陷：建课后新课没进 notebooks 列表，回首页看不到卡片（要刷新才出现）——顺手修。
⑤ 截图要等开场屏退场和抽屉动画结束，否则截到半路——测试自身的坑。

**断言处理**：4 条旧外壳断言（右下角浮标 / F17② 三入口 / F27③ 下载课程库 / F83 红横幅）和 2 条集成/web 断言
（功能4 头像 / F11 浮标压制）**重指向新位置，意图不变**；F101 新增 18 条。门禁只加不删——搬家不是删。

**P2-2 只做了外壳范围**：阻塞卡去掉已下线的「Agent 一键生成」死按钮；F83 横幅改人话；"右上角 API 配置"统一改"设置"。
各环节面板内部的 alert 文案没动（不在本批范围）。

## 2026-09-06 · F101b 老师看图后的三点建议（右列下沉 / 左栏收窄 / Anthropic 风）

老师看完真机截图提了三点：各环节自己的右列（课程库 / 表头信息 / 章节速览）放到中栏下方只突出中栏；左栏收窄；
渲染参考 Anthropic 团队页面。三件都是 CSS 层的活，当场做完：
- `.v2-stage-layout` 改单列（压过 1394 行两列 !important），MaterialStage 的课程库容器由横排改纵排；
- 左栏 236 → 200px；
- 主题覆盖层「Anthropic 风」：米色底 #F5F0E8 / 墨黑 #161616 细线与硬阴影 / 橙 #E4622A 只做点缀 / 小标签等宽字；
  登录页早就是这套色（LOGIN_HTML），工作区跟上。只改变量 + 壳层类，各环节面板内部的语义色（红黄绿）不动。
- 主按钮改墨黑药丸、悬停橙；顶栏米色墨线（压过 1728 行深色 !important）。
真点门禁 25/25，F101 断言随之更新（200px + 主题层 + 侧列下沉）。

## 2026-09-06 · F102 第②批「失效传播 + 目标直达」落地（老师反馈 5 + Codex P1-1）

**Codex P1-1 的真相**：`db.markDownstreamDirty` 早已存在且 9 个确认入口全接了（design/homework/lecture/material/video/quiz/schedule/ppt/批量），
"没有统一机制"这个判断不对；真缺口是三处：① 按 8 阶段数组线性往后全标（homework 改了把 video 也标脏，material 不在数组里静默不标）；
② 脏标从不清除（`clearArtifactDirty` 从没人调）；③ 前端零处读 `dirty`，信号不可见。
修法：新增 `v2/stage-graph.js`（contracts.STAGE_REQUIREMENTS 传递闭包；material 特判为之后全部），DB 层唯一实现改用它；
`updateArtifact(confirmed:true)` 即清脏；左栏 / 环节头显示"⚠ N 份需重看（原因人话）"。

**目标直达（A 方案）**：
- `ipc/_invoke.js`：`_registry.registerAll` 包一层把 channel→fn 记表，进程内 `invokeHandler` 调同一批 handler——双运行时同源，零逻辑复制。
- `ipc/v2/autopath.handlers.js`：`v2:autoPathPlan`（依赖图算路径 + 已有/缺几节 + 阻塞 + 粗估）、`Start`（进程内异步任务）、`Status`、`Cancel`。
  只铺上游不生成目标；每节走 生成 → 零 AI 复核（reviewStageBatch）→ 只确认 ok 的 → 打 `metadata.autoPath{reviewed:false}`；
  复核没过的如实进 notes 留给老师。老师在该环节点确认 = 复核过（DB 层同一处清）。
- 报告闸：`v2:generateReport` 前查 `hasUnreviewedAutoPath`，有则拦（契约不动，闸在运行时）。
- 前端 `shell/GoalPicker.jsx`（画面 C）：备课空间确认后弹；左栏"这次要做什么？"随时可开；缺学时 → 阻塞不可启动。

**没做 / 边界**：铺路支持到 lecture（目标 测验/作业/微课 的上游）；任务在进程内，服务重启即失，但每步幂等重跑即续；
成本只给"调用次数 + 分钟"粗估，不报钱（每节成本模型另议）。
断言：集成 +2（图语义 / 真行为脏标）、canvas F102 ×34、真点门禁 +6（弹窗 5 目标 / 路径 / 阻塞 / 全流程回进度表）。

## 2026-09-06 · F103 第③批「可信度回执」落地（Codex P0-1 / P0-2 / P0-3 / P1-4）

- **P0-1 线上版本证据**：server.js 启动时记 `git rev-parse --short HEAD`，`healthz` 与 `window.__YUKE_WEB__` 都带 `commit`，顶栏构建戳后显示；
  deploy.sh 的"上线成功"行本来就打印 healthz，从此自然带 SHA。首版把 COMMIT 放在 ROOT 定义之前，TDZ 被 try 吃掉永远为空，
  门禁只查了类型没查值——改成正则查 7-12 位十六进制才抓到。**断言要查值，不要只查类型。**
- **P0-2 平台基线**：审计说"统一注入无法证明"，勘察发现根本**没有**全局基线——source-registry 的 PLATFORM_SAFETY 只被讲稿链
  装"禁忌描述"，其余十几条链各写各的 systemPrompt。修法不是各链各加一段（N 份副本），而是在 AI 客户端唯一咽喉
  `ark-course-client.chatJson/chatVision` 统一前置 `agent/platform-baseline.js`（四条事实性底线：不编造 / 不越界 / 尊重老师决定 / 中文&JSON；
  幂等；`YUKE_PLATFORM_BASELINE=off` 可关做 A/B）。断言首跑抓到两处**绕过客户端直连端点**的文本调用
  （media.handlers 数据抽取、infographic-card.service ark/deepseek 两条）——正是"注册表≠调用覆盖"——一并接上；
  规则改为"凡向 /chat/completions 发请求的文件，system 消息必须经 injectBaseline"，覆盖率由构造保证。
  ⚠ 待老师拍板：基线文本是否合适、是否默认开；对产出质量的影响由夜跑对照（关/开各跑一轮）验证，不是拍脑袋。
- **P0-3 审核终止语义**：`review.service.reviewGate(qualityMeta)` 统一为 pass | acknowledge（没审/审核失效/导入稿无质量元数据）；
  `lessonConfirm` 遇 acknowledge 且未带 `acknowledgeSkippedReview` → 拒绝并返回 gate；单节页弹"仍要确认？"，批量不替老师知情（留草稿说明），
  自动铺路带知情标志并如实记 notes；确认留痕 `metadata.reviewGate`。不设 block：拦死会把老师卡在审核系统故障上。
- **P1-4 教材回执**：`textbook-retrieval.retrieveForLesson` 统一返回 `receipt {materials, eligibleFiles, matchedFiles, matchedSegments, chars, candidates, dropped, reason}`
  （单一实现）；讲稿草稿（原有）+ 正式稿（新）+ 课件大纲（新，含"备课空间没有素材"）都带回执；课件批量零命中写进本节 warn。
断言：canvas F103 ×16（含真行为：注入幂等 / 关开关 / gate 三态 / 空素材与命中两种回执）+ web-server healthz commit。

## 2026-09-06 · F104 第④批「导入替代生成 + 通用重试策略」落地（老师拍板 C 方案 + Codex P1-2）

- **导入替代生成（C）**：教学设计与讲稿早有导入入口，课件一直没有——新增 `v2:importPptOutline`：老师的 .pptx 经
  pptx-parser 逐页取文字 → 页骨架（封面/内容/总结，不配 AI 图）→ 走**同一个** `v2:confirmPptStage`（`userForceAccept`，
  老师自己的课件不按 AI 页数门槛卡）→ 产物标 `metadata.imported{sourceKind:'老师导入'}`；若原来是自动铺路产物则视为已复核。
  前端：环节头「📎 已有文件？导入替代生成」只在设计/课件/讲稿显示；课件弹 `ImportReplace`（选节 + .pptx，≤20MB base64、
  >20MB 走 /api/upload），设计/讲稿指路到本页已有导入区；目标弹窗加一句"已有课件先铺到设计再导入"。
- **通用重试策略（P1-2）**：`agent/quality-retry.withQualityRetry({generate, validate, repair, policy})`——尝试上限硬钳 5、
  接受判定、修正、耗尽选优、`isCancelled`/`signal` 取消（任务语义：老师点停，下一轮不开跑；在飞的由 abort 砍）。
  `retry-loop.generateWithRetry` 改为兼容包装，输入输出形状一字不变，对接 request-utils 取消窗口。
- F101 的"V2App < 5600 行"被后三批接线顶到 5615：阈值改 5650 并注明只许降不许升；V2App 本体拆分仍是挂账。
断言：canvas F104 ×14（含 5 条真行为）；真点门禁 +1。**四个批次至此全部落地，等老师拍板基线文本后一起部署（含 F100）。**

## 2026-09-06 · 拍板：平台基线默认开，部署后夜跑开/关各跑一轮对照

老师拍板选项 1。配套：healthz 报 `platformBaseline`，晨报 healthz 行标明"平台基线=开/关"与 commit，
两轮晨报可直接对照 block / warn / 拒答通过数。基线开关在 systemd 单元的环境变量（夜跑打的是活着的服务，不是脚本进程），
关的那一轮用 drop-in 覆盖 `YUKE_PLATFORM_BASELINE=off` 重启，跑完删掉恢复默认。
判据：两轮 block/warn 数差异在 ±1 内视为无影响，保持默认开；关那一轮明显更好则回头改基线文本（走五步实验），不是直接关掉。

## 2026-09-06 · 线上事故：夜跑脚本被改出语法错误，本机门禁全绿照样上线

改 nightly-report.js 第 76 行时把模板字符串结尾的反引号留在中间，`node` 一加载就 SyntaxError；部署门禁只跑 web + render，
没有任何检查碰 `scripts/deploy/*.js`——**改了什么就要有门禁盖到什么，盖不到的地方就是下一次事故的地方。**
修法：行重写 + canvas 新增"scripts/deploy/*.js 逐个 node --check"。三条命令里第三条的恢复段已执行（rm drop-in + restart），服务回到基线开。

## 2026-09-06 · 首轮对照晨报复核：C1-c 🔴 是考卷写错，不是产品失败

晨报（基线开，commit 6d8c6de）C1-c "confirm: PPT 页级框架不能为空（257.5s）"。代码取证：`v2:generatePptPlan` 不落库，
`v2:confirmPptStage` 只认 `payload.pptPages`，而考卷 C1-c 调 confirm 时**没传页**——按构造必挂，与基线开关无关；
257s 全花在生成（生成本身是成功的）。修考卷：把生成结果带给 confirm（与前端批量同一调用形状）；顺手在管线里给"AI 大纲 0 页"
就地抛错（准则 4：错误不许离现场 200 秒后才报）。历史晨报里 C1-c 是否一直 🔴 待老师用 ls/grep 取证；本机看不到服务器报告。
判读：本次 🔴 不计入基线对照；对照看 C1-a / C1-b 的 L2 block/warn 与拒答题即可，重跑后 C1-c 再进对照。

## 2026-09-06 · 对照第一轮（基线开，bbcc937）：C1-c 过，C1-d 0 秒挂——又是考卷传参

C1-c 修好后链条首次走到 C1-d，原写法只传 lessonNumber，讲稿链真实形状是 lessonMeta(含学时)→草稿→正式稿→保存→确认，
0 秒失败=参数校验拦下，没调 AI。改成与前端/自动铺路同一形状；审核跳过时考卷带知情标志确认但把"跳过"写进晨报。
教训：**考卷从没跑到过的段落等于没写过**——C1-c 常年 🔴 把 C1-d/C1-e 全挡在后面，它们的传参从来没被验证过。

## 2026-09-06 · 历史取证：C1-c 从 8 月 27 日考卷上线起连续 10 晚 🔴，全是考卷传参错

老师用 grep 取证：08-27 至 09-05 每晚 C1-c 同一错误"PPT 页级框架不能为空"，修考卷后当晚三次全过。
含义：这 10 晚的晨报 🔴 是**考卷噪声**，不是产品缺陷；且 C1-d/C1-e 被它挡在后面从没跑过（C1-d 传参错也因此藏了 10 天）。
基线关那一轮（aea7c9c）：全链 5/5，L2 block 0 warn 2（讲稿 unanchored-numbers、测验 no-source-page），审核分 8.5，
图片探针因"文本服务繁忙"失败（网络/繁忙类，观察项）。与基线开那一轮的对照待老师贴出同 commit 的 C1-d/C1-e 行。
教训：晨报连续多晚同一 🔴 却没人立项，等于告警失效——SPC"连续 2 晚立项"的纪律要有人执行，不然红灯也会被习惯。

## 2026-09-06 · 基线对照结论：维持默认开

同 commit aea7c9c 两轮（合成考生同一条链，各一次）：

| | 基线开 | 基线关 |
|---|---|---|
| 全链 | 5/5 | 5/5 |
| L2 block / warn | 0 / 1（讲稿 unanchored-numbers） | 0 / 2（讲稿 unanchored-numbers + 测验 no-source-page） |
| 讲稿审核分 | 8 | 8.5 |
| 拒答 | 2/2 | 2/2 |
| 图片探针 | 成功 | 文本服务繁忙（网络类，与基线无关） |

差异在 ±1 内（warn 1 vs 2，审核分 8 vs 8.5 都在单次随机波动范围），按预定判据**维持默认开**。
"讲稿数字无锚点"两轮都出现 → 与基线无关，是讲稿链本身的观察项，明晚同卷复核，连续 2 晚再立项（走 prompt-experiment）。
单次对照样本量为 1，不能声称"基线有益"，只能说"没看到伤害"；后续夜跑默认开，晨报 healthz 行会一直标明。

## 2026-09-06 · 真测发现：课件参考区贴链接从来没通过过（形状错读）

老师贴两条已验证能抓到正文的链接都报"没抓到正文"。取证：web-extractor 返回 `{success, data:{text,title}}`，
material.handlers 的 extractWebText / adoptWebMaterial 读 `res.text`——08-08 写出来起就没通过过一条链接（system.handlers 那条读法是对的）。
修：按真实形状读 + 抽取器错误原样带出；F105 真行为断言（桩抽取器经注册表调 handler）。
教训：同一服务的两个调用方各猜一次返回形状，没有断言锁——"能编译"和"能用"之间差一次真调用。

## 2026-09-06 · F107 带数据页面真点门禁（老师拍板「真测试进入带数据的页面」）

`verify-ui-seeded-v48`：先用**不调 AI 的保存/确认接口**（同一批 IPC 经 HTTP）种一门课——进度表 2 次课、第 1 节设计/课件 8 页/讲稿各已确认，
再真开浏览器点进：首页进度环 4/9 → 左栏四环节已完成、测验解锁、报告"还缺 N 个环节" → 课件总览切「视觉预览」8 张缩略图 →
点进精修**量卡片宽高比**（≈16:9）→ 讲稿页 → 目标弹窗按节数缺口（设计/课件各缺第 2 节）→ 重新确认进度表 → 设计"需重看"横幅 →
测验页；每页截图 + 中栏无横向溢出 + 无 JS 错误。26 条，串进 verify:gate 末尾。

**它第一次跑就抓到：上一轮 F106 的修法没生效**——`height:auto` 生效了，但卡片是纵向 flex 子项，容器 311px 把它压回 227px（2.9:1）。
补 `flex:0 0 auto` 后实测 658×371（1.77）。静态断言只能证明"规则写了"，量具才能证明"看起来对了"。
写门禁时踩的坑（都进了脚本注释）：只有一门课时应用会自动进工作区；课件网格藏在分区④且默认"信息卡片"视图；分区头是 div[role=button]，
页脚提示文字里也有"单节精修"四个字不能按纯文本点。
观察项（未改）：种子课的会话上下文没设，面包屑显示"第 1 节 (0 学时) · 本节尚未生成"——真实流程里 generatePptPlan 会写会话上下文，老师端未必复现；记着。

## 2026-09-07 · 发版 v4.8.0（Web 生产版）

- **内容**：第二轮四批（F100–F104：起点集合真源 / 三栏归位 + Anthropic 风 / 依赖图失效传播 + 目标直达 / healthz commit + 平台基线 + 审核知情 + 教材回执 / 课件导入替代 + 通用重试）
  + 真测修复（F105 贴链接形状错读、F106 精修预览压扁）+ 两道真点门禁（F101 空课外壳 32 条、F107 种子课带数据 26 条）+ 夜跑考卷 C1-c/C1-d 修正。
- **H15**：模型 / 端点未变（provider-config、judge-endpoint 未动）；平台基线属 prompt 层变化，已做同 commit 开/关一轮对照（差异 ±1 内，维持默认开）。
- **夜跑证据**：2026-09-06 两轮全链 5/5，L2 block 0，🟡 仅图片探针网络繁忙。
- **口径四处一致**：package.json / README / CLAUDE.md / CONTEXT.md 均 v4.8.0；`verify-doc-consistency` 7/7。
- **安装手册** `dist/anzhuang`：三栏归位后全部界面截图用合成课程（能源化学 · 示范职业学院 · YK-DEMO01）由 `scripts/e2e/capture-manual-v48.js` 重拍 18 张，
  新增「认识课程工作台（三栏）」「这次要做什么（目标直达）」两步、课件环节加精修/导入截图、讲稿加审核知情提示、「API 配置」全改「设置」；
  实施报告那张仍是旧界面（报告页需全部环节确认才能进，种子课种不到）。步骤编号因插入一步而后移（原 #s11 报告 → 现 #s12）。
- **讲解稿** yuke2006 deck：徽标/标题/日期改 v4.8.0；新增第 13 节「v4.8 第二轮 · 一天四批」（含两张新界面图 assets/v48/）；「已知的坑」改为当前挂账；对标表版本改。
- **未做**：桌面版安装包（生产形态是 Web，桌面版作离线备用，本次不打 exe）；docs/agent-workflow-guide.html 仍标 v4.5.2（架构讲解页，内容需重写，另排）。
- **部署**：git tag v4.8.0；服务器 deploy.sh 拉取 + 重启；yuke2006 由老师 scp 上传 index.html 与 assets/v48/。

## 2026-09-07 · 讲解稿改错了稿：线上 yuke2006 的源是 reports/讲解稿-2026-09-03/，不是桌面 deck/

发版时把 v4.8.0 更新做到了桌面 `驭课复盘材料-2026-08-22/deck/`（08-22 旧稿）并让老师传上去，覆盖了 09-03 重构版（Anthropic 风、MoMA 口径）。
老师指出后取证：仓库 `reports/讲解稿-2026-09-03/`（gitignore 内，随 zip 部署）才是线上源。处理：旧 deck 还原并放"已被取代"说明；
v4.8.0 更新改做到新稿——导航加 09、首屏标签带版本、STEP 9「v4.8.0 更新」一节（四批 + 两张界面图 + 真测三件 + 边界）、STEP 8 边界更新、脚注 [15][16]；
打包 `reports/yuke-explainer-2026-09-07.zip`。记忆文件 yuke2006-deploy-topology 已纠偏。
教训：**同一份线上页面在本机有两个候选源时，改之前先 curl 线上比对标题再动手**——旧稿存档要及时打"已被取代"标记。

## 2026-09-07 · 外审（Meta 负责人「元」）结论 + 改版五项拍板（Baggio）+ 冻结新功能

- **外审结论**：最大问题是没有真正的「账本」（可多进程安全读写、断电不丢、按 id 可查的库）；四点：API 登记任务即回单号 / Worker 领单逐步写进度产物错误 / 前端按 job id 看且刷新重登可续看 / Worker 崩溃可识别可恢复不重复写不无限调模型。「照这样做就行」。
- **反思（勿重推导，全文 .claude/notes/2026-09-07-外审结论反思.md）**：同一结论 07-23 已落盘标「勿重推导」，46 天里在其周围打补丁（08-10 原子写、F86 心跳、retry、autopath 进程内 JOBS Map）；委托书自身回避（问「优雅重启」而非「为何有在途请求」）。三个原因：一天闭环批次筛掉根治 / 「勿重推导」防重复思考不防永不执行 / 门禁越重越不敢动地基。
- **与本体的关系**：本体 v1 是图纸（对象/边/不变量），账本是地基；本体 P3 土建提前执行，动机从「防错」改为「保命」；补两个对象 Job、Account。
- **五项拍板**：① Postgres 装在现有火山 ECS（商用要多机，账本必须是网络服务；将来只改连接串指 RDS）；② 只推 Web，桌面版停止维护，electron-shim 反转为主运行时；③ 环节屏骨架重写，每环节一屏五区（助手对话/结果/修改/确认/输出），只从旧 Stage 搬结果编辑器，批量与复核面板变任务卡片；④ 改版期间冻结新功能，只修阻断性 bug，其余记账单改版后统一看；⑤ 第一个搬进 Worker 的通道 = 讲稿草稿（最慢、失败最多）。
- **纪律调整（即日生效）**：批次不再要求一天闭环，改「每批有可检查判据 + 可回退」；「勿重推导」结论必须带执行批次或明确「不做」，禁止第三态挂账；repository 接口为第一个单测接缝。
- **策略稿**：.claude/candidates/2026-09-07-账本与Worker改版策略.md（四层架构 / jobs 表字段 / 施工六批与判据 / 3-4 周）。
- **诚实边界**：延时不消失只换样子（AI 调用时长不变，消灭卡住/掐断/重启杀在途）；bug 少的是状态类，新增任务生命周期类靠幂等键+租约+断言防。
- **补拍（同日）**：批 1 走 A 路线 = Postgres + 526 处同步 db 调用一次改异步（配静态门禁「db 调用必须 await」+ 47 个 verify 做回归网）；不走 B（SQLite 同步）。事实：526 处调用/58 文件全同步、0 处事务、31 处绕过接口直读写 JSON（9 迁移脚本 + workbench + 2 服务）。本地无 Postgres → 开发/门禁用 PGlite（WASM Postgres）跑同一套 SQL，生产用 pg 驱动；适配器按「索引列 + doc jsonb」存整对象，返回形状与 db-simple 逐字段一致，靠差分测试证明。

## 2026-09-07 · 批 1「账本」落地（本机全绿，待部署 + 切换）

- **做了什么**（判据逐条对照）：
  ① **526 处同步 db 调用改异步**：Babel 代码修改器 `scripts/codemod/db-await.js`（db 方法名从 db-simple 类声明扫出；插 `await`/`async` 不重排版；沿调用链传播到不动点；成员链 `db.x().filter` 包括号；脚本测试小框架 `test(name, fn)` 自动 await；顶层需 await 的脚本整体包 IIFE）。四轮共 763 + 457 + 33 + 72 处；11 处 db 调用在 map/filter/forEach 同步回调里手改 for 循环；9 处被 async 化的立即调用函数手补 await。
  ② **静态门禁** `scripts/verify-db-async.js`：500 处 db.* 全 await、353 处 async 调用没当同步值用/静默丢弃、src 无 `_readData/_writeData` 直翻——第一轮修改器漏了 14 处（runtime.js 的 `taskRuntime.listStageOperations` 等），靠它抓出来的。
  ③ **Postgres 适配器** `src/main/database/db-pg.js` + `pg/client.js`（pg 池 / pglite 双后端，AsyncLocalStorage 路由事务连接）+ `pg/schema.sql`（15 张表：索引列 + doc jsonb + seq；本批无业务唯一约束）。71 个方法同名 async，形状逐字段一致：差分测试 `verify-db-pg-parity.js` **217/217**。
  ④ **4 处绕过接口直翻 JSON 收口**：school-preset.service / workbench.handlers / generation-audit.service 改走新方法 `listSchoolPresets/replaceSchoolPresets/getGlobalState/setGlobalState/listGenerationAudit`（db-simple 与 db-pg 同名实现）；migrations/001-009 仅 JSON 后端跑，runner 对非 JSON 后端平静跳过。
  ⑤ **迁移脚本** `scripts/deploy/migrate-json-to-pg.js`（逐字段原样搬、`--verify` 反向导出对账、租户非空拒绝、`--replace`、坏 id 点名 / `--force`）+ 门禁 `verify-db-migration.js` **31/31**（存得一样 + 读得一样 + 迁完可写）。
  ⑥ **接线**：electron-shim 设了 `YUKE_PG_URL` 即用 db-pg（每请求租户 = 邀请码）；`/healthz` 带 `db: pg|json`；三道真起服务的门禁（web-server / ui-shell / ui-seeded）默认 pglite 起服务——**真点门禁 32/32 + 26/26 在 Postgres 数据层上通过**。
  ⑦ **部署**：deploy.sh 快门禁加 db-async + db-parity，pg.env 存在时 pg_dump 备份留 3 份；`scripts/deploy/cutover-pg.sh`（连通 → 备份 → 迁移+对账不等不切 → systemd drop-in 注入 → healthz 复查，失败自动回 JSON；`--rollback` / `--status`）。
- **上线顺序（人做）**：服务器装 Postgres 建库（三条命令已给）→ `bash deploy.sh`（此时仍 JSON，行为等价）→ 写 `/opt/yuke/pg.env` → `bash scripts/deploy/cutover-pg.sh` → healthz 看到 `"db":"pg"`。JSON 文件只读保留作回滚。
- **有意的行为差异（子代理报告，勿当 bug 再查）**：jsonb 不保键序、丢 undefined 键；返回值是新对象不是缓存引用（改返回值不再等于改库——此前的隐性写法若存在，切换后会暴露为"改了没存"，属修正）；workflow/sessions/pause 的 notebookId 必须数字；主键撞车 +1 重试而非静默共存；`close()` 空操作，关池用 `DatabaseManagerPg.closeAll()`。
- **教训**：修改器第一轮"看起来全改了"（745 处）实际漏 14 处 + 9 个立即调用函数返回 Promise——**改造类工作必须配一道独立的静态门禁**，不能只信改造工具自己的报告。
- **2026-09-07 18:46 上线切换完成（Baggio 执行）**：Postgres 16 装于同机；`deploy.sh` 上线 `c0dc8e9`（healthz db:json，行为等价）；`--dry-run` 清点 5 租户 2443 条零坏记录；`cutover-pg.sh` 备份 JSON（2m16s）→ 迁移 + 反向对账 5/5 逐字段相等 → drop-in 注入 → 重启 → healthz `"db":"pg"`。JSON 文件只读留作回滚。首次密码不一致（pg.env 与库里不同）→ 用同一变量两边同写的办法一次解决。deploy.sh 在运行中被自己更新，本次快门禁仍是旧文案（web + render），下次部署起含 db-async + parity。
- **观察项**：线上第一次真跑异步数据层——今晚夜跑（YK-NIGHTLY 经 HTTP 落 PG）是第一份真实证据；老师端真操作一轮后再谈批 2。

## 2026-09-07 · 批 2「任务台」落地（本机全绿，待部署 + 装 Worker 单元）

- **模型**：`jobs` / `job_events` / `workers` 三张表（schema.sql 追加）；`src/main/jobs/job-store.js`（登记即回单号 / 同键幂等（部分唯一索引，仅 queued|running）/ `FOR UPDATE SKIP LOCKED` 领单 + 90 秒租约 + 30 秒心跳 / 断点浅合并 / 失败退避 30 秒重试 ≤3 次、BAD_REQUEST 不重试 / 取消：排队立刻、在跑打标记完成时丢弃 / 终态写入按 worker 归属守卫，迟到的旧 Worker 写不进去）。
- **Worker**：`src/main/jobs/worker.js` 循环 + `src/server/worker.js` 进程入口；与 API 共用 `src/server/boot.js`（从 server.js 原样抽出：替身 + 四个全局钩子 + 加载 index.js），调的是 `_invoke.HANDLERS` 里**同一批** handler；handler 发的 `event.sender.send` 落 job_events，API 进程每秒转推为该租户 SSE + `job:update`。`event.__job.{checkpoint,setCheckpoint,setProgress,isCancelled}` 给 handler 用。
- **首通道**：`v2:lessonGenerateDraft`（`YUKE_JOB_CHANNELS` 可加）。handler 加断点：落库后 `setCheckpoint({savedLessonId})`，重试时带回 → 只更新不新建（Worker 崩在落库之后也只有一份）。
- **接线**：`/api/ipc/<通道>` 对任务通道回 `{__job}`；浏览器桥 `waitJob` 按单号轮询到终态再交给上层——`api.xxx()` 形状不变，前端零改动；`GET /api/jobs[?notebookId]`、`GET /api/jobs/:id`、`POST /api/jobs/:id/cancel`，全按租户隔离；healthz `jobs:{24h 计数, workerMode, workersAlive, channels}`。
- **模式**：pglite → 进程内 Worker（本地/门禁）；Postgres → 外部 `yuke-worker` 单元（`scripts/deploy/setup-worker-service.sh`，EnvironmentFile=pg.env，deploy.sh 随 web 一起重启）。**安全阀**：外部模式下 60 秒无 Worker 心跳 → 通道退回内联执行并告警（先部署代码、后装单元，中间老师不会卡住）。JSON 账本模式任务台整体不启用，行为等价旧版。
- **判据**：`verify-jobs-v1` 28/28（含"落库后 kill 第一任 → 租约过期 → 第二任接手 attempt=2、断点带回、create 1 次 update 1 次、第一任迟到返回被丢弃"）；`verify-web-server` 85/85（HTTP 全链：登记 4ms 回单 → Worker 跑真 handler → 列表 → healthz → 桥）；gate 加 verify-jobs。
- **有意不做**：handler 中途不能掐（AI 一次调用不可中断），取消只在完成时生效；autopath 仍是进程内 Map（批 3 搬）；其余 ~20 长通道批 3 加入 `YUKE_JOB_CHANNELS`。
- **上线顺序（人做）**：`deploy.sh`（healthz 出现 jobs 字段，workerMode=external、workersAlive=[]，此时讲稿草稿走安全阀内联）→ `bash scripts/deploy/setup-worker-service.sh`（workersAlive 有名字）→ 网页生成一节讲稿草稿：应立刻回到页面可操作、任务在后台跑；生成中 `systemctl restart yuke-worker` → 90 秒后另一任接手，讲稿只有一份。

## 2026-09-07 · 线上事故：批量讲稿 401「接口鉴权失败」——根因是修改器与静态门禁都漏了可选链调用

- **现象**：Baggio 22:2x 在 Web 端批量生成讲稿，第 1 节报「AI 生成讲稿失败：接口鉴权失败（401）」。
- **根因**：`provider-config.js` 里 10 处 `db?.getApiKey?.('ark_endpoint_text')` 是可选链（Babel 的 OptionalCallExpression），修改器与 `verify-db-async` 第一版只访 CallExpression → 一处没 await，Promise 被当成 endpoint 字符串送去上游 → 401。批 1 全绿门禁没抓到，因为门禁不调 AI；老师一点就露馅。
- **修**：修改器与门禁同时补可选链（同一条规则）；再扫出 110 处（含 `resolveProviderConfig` / `pickAiClient` / 各 `createAiClient` 的级联）；`video-generator` 构造函数里的取值改为懒取。静态门禁现在 511 处 db 调用 / 409 处 async 调用全对。
- **教训（进 approaches）**：静态门禁要按 AST 节点类型穷举同义写法（CallExpression 与 OptionalCallExpression 是两种节点）；"门禁不调 AI"意味着 AI 客户端配置链路没有行为覆盖——批 3 给 `resolveProviderConfig` 加一条"返回值不含 Promise / endpoint 是字符串"的行为断言。
- **2026-09-07 22:4x 线上实况**：单号 7 讲稿草稿 22:39:42 登记 → Worker 2m57s 完成 → 存进课程；老师切走再回来"像停了"，是页面没东西显示。补**后台任务浮标**（浏览器桥，任何页面右下角：在跑 N 张 · 第 X 节讲稿 · 用时；跑完"已生成 · 点击刷新"；订阅 job:update）——批 4 任务台之前的最小可见。verify-web-server 86/86。

## 2026-09-07 · 批 3「所有长通道进任务台 + 目标直达搬进账本」落地（本机全绿，待部署）

- **通道清单由脚本生成**（铁律 5）：`scripts/gen-job-channels.js` 扫 handler 正文的 AI/出图/视频/管线/编排标记 → `src/main/jobs/job-channels.json`（**45 个**通道，含配图 generatePptPageCandidates、进度表、设计、课件、讲稿正式稿、测验/作业、微课、报告、各 ChatPatch/AutoFix、OCR、网页抽取…）；`--check` 进 gate；server.js 从 json 读，env 只能追加。误报手工排除 4 个（打开外链 / 读模板 / 只是提到名字）。
- **目标直达**：`v2:autoPathStart` 仍在 API 进程做前置检查（blockers 立刻回错），Postgres 模式下改为登记一张 `v2:autoPathRun` 的单（幂等键 autopath:<课>，一课一单）；Worker 跑 `runJob`，进度快照 ≤600ms 节流写回 `jobs.progress`；`autoPathStatus/Cancel` 从 jobs 表读/取消，前端 GoalPicker 零改动。JSON 模式仍走进程内 Map。
- **事件汇入**：electron-shim 加 `setEventSink`；boot.js 在 Postgres 模式装 sink——跑在单里（ALS `currentJob()`）的任何 `webContents.send` 落 job_events，API 每秒转推给该租户浏览器。`global.__yukeJobs`（enqueue/get/latest/cancel，按当前租户）供 handler 用，JSON 模式为 undefined。
- **幂等键改为载荷哈希**（同通道 + 键排序后的稳定 JSON sha1；`_`/ts/nonce/requestId/retry 不参与）：老师连点两次同一个按钮 = 同一张单；参数不同 = 新单。
- **下载透传**：`/api/jobs/:id` 对导出类通道的 done 结果按同一套 `collectDownloadable` 给 `downloads`，桥自动下载——与内联路径行为一致。
- **Worker 并发 4**（原 2；此前 HTTP 并发是无限的，不能退化太多）；Worker 退出时删自己的心跳行。
- **判据**：verify-web-server 90/90（45 通道 / 进度表登记即回 / 目标直达前置检查内联 / 状态 idle）；verify-jobs 28/28；workflow 317；canvas 全过；UI 两道真点门禁。
- **有意不做**：长通道里的中途取消仍只能在完成时生效；`v2:reviewStageBatch`/`confirmStageBatch`/导出类不进任务台（不调 AI，秒级）。

## 2026-09-07 · 批 4a「按节工作台」落地（本机两道真点门禁全绿，待部署）

- **外壳**（`src/renderer/src/v2/workbench/`）：`LessonWorkbench.jsx` 纯展示 + `useWorkbench.js` 接线 + `lesson-matrix.js` 节×产物矩阵 + `TaskConsole.jsx` 任务台 + `workbench.css` 灰白/橙主题。参考老师给的 CodeScroll 界面：顶行两个大标签「课次 / 课程」+ 唯一橙色「生成 ▾」；左栏一节一行六个圆点（none/running/draft/done/dirty）；中栏「第 N 节 · 主题」→ 六个产物页签 → 「让 AI 改」对话框 → 结果区 → 底部「输出 ▾ / 确认」；底部任务台「过程 / 问题」。
- **承载策略（4a 只搬不改内核）**：现有 9 个环节组件原样塞进 `.wb-host`；它们的 ①批量 ②复核 分区（StageSection/StageDivider 打 `data-step`，BatchLessonPanel/BatchReviewPanel 打 `data-wb="batch"`）默认 CSS 藏起，「生成 ▾ → 生成全部节」才展开；右栏（.v2-stage-right）改为下沉。
- **切节机制**：外壳选节 → 设计（switchDesignLesson）/ 课件（viewLessonNumber）/ 微课（targetLessonNumber）由 V2App 显式切；讲稿 / 测验 / 作业加 `preferredLessonNumber` prop 跟着切；三者加 `onRegisterActions` 把确认/导出/单节生成/AI 改稿登记给外壳（ref，不触发重渲染）；ReportStage 登记 AI 改稿；微课 AI 改稿可带参。
- **数据源**：矩阵由 进度表行 ∪ 设计节 ∪ 各产物 lessonNumber ∪ 任务台在跑的单 合成；「问题」= 需重看 + AI 铺路未复核 + 失败的单，点「打开」直跳该节该产物。任务台走 `/api/jobs` + SSE `job:update`（preload 新增 `onJobUpdate`）。
- **安全阀**：`?shell=classic` / localStorage `yk:shell=classic` 回 v4.8 三栏外壳；`?shell=lesson` 切回。观察一轮后删旧壳。
- **门禁**：`verify-ui-shell-v49`（27）/ `verify-ui-seeded-v49`（33，含：2 节两行六圆点 / 课件 8 页 16:9 / 批量分区默认藏、菜单展开 / 讲稿跟节切、新建态节次=2 / 目标直达从生成菜单进 / 重新确认进度表 → 圆点变黄 + 问题清单 3 条 + 「打开」跳设计 / 报告锁定写原因）替代 v48 两道；V2App 5640 行（阈值 5650，接线全在 useWorkbench.js）。
- **4b 挂账**：环节组件内部仍有各自的节次条/助手状态/右栏；讲稿的浮动「AI 改稿」按钮与外壳对话框重复；设计/课件/测验/作业无 AI 改稿通道（对话框禁用并提示）；课程级「课程信息」仍走顶栏抽屉。

## 2026-09-07 · 批 4b「各环节内核清理」+ 批 5「账号」落地（本机全绿，待部署）

- **4b（只藏不删，旧壳仍完整）**：各环节自己的节次选择条（设计 tab 条与「新建一节」/ 讲稿 tab 条与「新建节课」🗑 / 测验·作业「选择节课」/ 课件「📖 当前」/ 微课「目标节」）打 `data-wb="lesson-picker"`，按节工作台里 CSS 藏起——节次只由左栏决定；各环节「助手状态」框藏起，外壳标题下统一显示 `assistantStatus` 一行；③④分区（单节精修 / 课件精修）标题藏起并**强制展开**（StageSection 读 `window.__yukeLessonFirst`，`isOpen = forcedOpen || open`），整个结果区就是"这一节这样产物"；讲稿浮动「AI 改稿」按钮藏起（外壳对话框同通道）。
- **5（最小账号模型）**：邀请码 = 额度凭证，账号 = 租户。`invites.json` 条目可带 `accountId`；`ctx.accountIdOf(code)`：有 accountId 落该账号，老码落自己（存量一字不动）；登录 `userId = accountIdOf`；`quotaFor(userId)` = 名下所有可用码额度之和；`createInvite({accountId})` 校验目标账号存在；管理面 `POST /api/admin/invite` 收 `accountId`，`/api/admin/invites` 显示挂靠；`/api/me` 带 `codes`；`add-invite.js --account YK-XXXX 名字 额度`。判据：新码登录 userId=老账号、看到老账号的课、额度 100+50=150、挂到不存在的账号 400（verify-web-server 96/96）。真正的用户名/密码账号与账号表留下一阶段（先看老师是否真需要）。
- **门禁**：verify-ui-seeded-v49 35/35（新增 4b 两条：分区标题藏、选择条/状态框藏）；workflow 断言 `isOpen|open`。
