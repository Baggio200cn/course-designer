# DECISIONS 归档 · 2026-09-08（只读）

> 2026-09-29 从 DECISIONS.md 入口移出（入口 <700 行规矩；课程会话 B2 记录追加前），原文一字未改。
## 2026-09-08 学校预设加「删除」按钮（4b 同类内核清理）
- **老师问**：「重新测试一门课，为什么还出现其他学校的痕迹？」查证：学校预设是**账号级**（school_presets 按 tenant 隔离，各租户 JSON 分别迁入），不是课程级也不是全局——看到的是本账号旧测试留下的记录，不是跨账号泄漏。设计如此（「选一次，后面所有课都按这套口径算」），不改归属。
- **缺口**：后端早有 `v2:deleteSchoolPreset` 与 `sp.remove`，界面只有「编辑」无「删除」，旧记录删不掉。补：`SchoolPresetPicker` 卡片加「✕ 删除」（`data-testid="school-preset-delete"`，先 `window.confirm`，走已有 `deleteSchoolPresetV2`），只删预设记录，不碰任何课程里已填的换算字段；删的是当前选中项则清选中与一致性提示。不新增后端、不改归属规则。
- **门禁**：verify-web-server 100/100（新增 4 条：建预设 / B 看不到 A 的预设 / 删后列表没了 / 再删报「不存在」）；verify-ui-shell-v49 28/28（新增静态断言：按钮在、走既有通道、先确认）。

## 2026-09-08 任务浮标：按节工作台里藏起，旧壳保留且不再"一错永停"
- **老师问**：任务台显示 02:12，右下角浮标显示 00:21，「0:21 是什么」。查证：两处都是「现在 − 单子开跑时刻」，同一张单同一字段；差别是任务台每秒重算、浮标只在自己每 3 秒一次的轮询回来时才重写文字，页面切到后台（浏览器把定时器降到每分钟一次）或某次拉取失败（当时代码是碰到服务器报错就永久停）时就落后于任务台。第二张截图 05:32 vs 05:07 证明它不是冻死而是滞后，但两个时间打架足以让老师起疑。
- **改法（4b 同类清理）**：V2App 把外壳种类写到 `<html data-yk-shell="wb|classic">`；`workbench.css` 里 `html[data-yk-shell="wb"] #yuke-job-pill{display:none!important}`——按节工作台里任务台已接管在跑/时长/完成三件事，浮标不再显示；`?shell=classic` 没有任务台，浮标保留。浮标轮询碰到服务器报错改为 10 秒后再试，只有 401（没登录）和「任务台未启用」才停。
- **门禁**：verify-ui-shell-v49 31/31（新增 3 条：工作台里浮标即使 inline display:block 算出来也是 none；旧壳里是 block；重试逻辑在）。
- **顺带答**：「课程语境档案」5 分钟属正常——一次 AI 调用，输入最多 4 万字素材、要求输出最多 1.6 万 token 的严格 JSON，走的是默认文本端点（doubao-seed-2.0-pro 推理模型，本就慢）。缩短只有两条路：给 course_context 配一个非推理端点（同 B6 正式稿的做法）或分文件并行抽取再合并；先记账不动。

## 2026-09-08 「拆开 → 并行 → 合并」策略拍板：A + B 开工，C 与端点换代未拍
- 盘查结论见 `.claude/candidates/2026-09-08-拆分并行合并策略.md`（45 通道逐个盘：慢的根源只有「单次输出太长」与「批量一节等一节」两种；上游全局闸门 MAX_INFLIGHT=4 是并行收益的硬上限）。
- **老师拍板「A+B」**：A = 批量与目标直达按节投单（前置：workflow_state 读改写加锁；配套：每租户同时在跑上限）、分镜提示并行、旧版场景并行；B = 语境档案 / 课程信息预填改分文件并行抽取 + 确定性合并（顺带消灭 4 万字截断）。不碰任何生成口径。
- **未拍**：C 类（讲稿草稿提纲→环节并行、正式稿按环节改、测验作业分组、进度表按章）与「抽取类用途换非推理端点」。两者都改口径/换模型，须走 prompt-experiment + H15，等老师另行拍板。
- **顺带修**：铺路弹窗脚注写着「生成中可以关掉这个窗口」但 running 时「关闭」按钮被藏起——改为始终可关（running 时文案「关闭（后台继续）」，重开自动接上），verify-ui-shell-v49 32/32。

## 2026-09-08 A+B 落地：批量与目标直达按节并行、语境档案分文件并行合并
- **A**：`batch-runner.runBatch(K)`（`runBatchSequential = K=1`，桌面逐字不变）；面板 Web 模式 K=`__YUKE_WEB__.lessonConcurrency`（服务器 `YUKE_LESSON_CONCURRENCY`，默认 4 = 上游闸门 MAX_INFLIGHT），进度显示「并行生成第 2、3、4 节」，停止按单号 `__yukeCancelLiveJobs` 取消（cancelGeneration 砍不到 Worker 进程）；目标直达设计/课件/讲稿三个按节阶段走 `runLessons`（每开一节前看取消）；分镜提示 `withConcurrency(4)`；旧版场景 4 路按序回填；领单 `ORDER BY 该租户在跑数 ASC, created_at`（一位老师不堵别人，独占仍吃满槽）。前置检查：workflow_state 局部 patch + FOR UPDATE、artifact 主键撞车重试、六个 generateOne 只读 ref/纯 API——并行落库不丢更新，无需新锁。
- **B**：`course-context.service.extract` 多文件 → `extractPerFile`：每文件一调用（同 system prompt，用户段只给这一份）4 路并行，`mergeContexts` 按 prompt 的权威度表裁决（标量取高权威并记 conflicts、列表并集去重、章节取高权威结构并由同名章补学时、unresolved 只留仍空的）；顺带消灭 4 万字截断；任一份失败整单失败并点名；单文件原路；安全阀 `YUKE_CTX_PER_FILE=0`。
- **门禁**：新增 `verify-parallel-fanout.js` 28/28 进 gate（19 步）；verify-jobs-v1 29/29（租户公平）；workflow 317/317；ui-shell 32、ui-seeded 35、web-server 100。C 类与端点换代仍未拍。
- 手法笔记：approaches/2026-09-08-fan-out-per-item-and-deterministic-merge.md。

## 2026-09-08 老师实测三条（Web 外壳）
- **单子跑完页面不更新**（「显示已生成进度表，进去板块还是没生成」）：铺路/批量的单跑在 Worker，页面状态是老的；批 2 靠浮标「点击刷新」兜底，今天藏浮标后没人刷新。改：useWorkbench 盯账本，这门课任何一张单从在跑变终态就 `loadNotebookContext`（只在曾见其在跑时触发）。
- **「让 AI 改」在无改稿通道的环节灰着占一行**：LessonWorkbench 没有 onChat 就不渲染该栏；CSS 三行 grid-row 写死，结果区始终占 1fr。ui-shell 断言改为备课资料页无对话框（讲稿页有，seeded 门禁保留）。
- **备课空间「打开」都打不开**：Web 端 openLibraryFile/openCourseFolder 是桌面 shell 调用，服务器上空操作。改：Web 端按钮变「下载」走 `/files?p=…&dl=1`（server 校验路径在本租户根内），📂 藏起。
- **门禁教训**：`npm run verify:gate | grep | tail` 的退出码是 tail 的——今天一次 canvas 1 挂被 EXIT=0 掩盖后才发现（verify-matrix.md 漂移，铁律 5 生成器已重跑）。以后 gate 输出重定向到文件再 `echo EXIT=$?`。
- **已查清**：老师贴的 artifacts 表：6 份 design_doc 全在、confirmed=true、节次 1–6、无删除；第 5、6 节 id 比 1–4 晚约 25 分钟 = 第二次铺路正确跳过 1–4 只补了 5–6。「0/6」是铺路弹窗的计数只数**本次跑出来的**步骤且不含跳过，开跑瞬间必是 0；设计环节空白是页面状态陈旧（上一条已修）。改：`okN = max(plan.have, 本次 ok 步数含跳过)`，ui-shell 35/35。数据一字未丢。

## 2026-09-08 课件「参考借鉴」搬到「课程 → 课件参考」（老师选①）
- **老师问**：课件选素材时是对整门课的提取，不只针对第 1 节；其他环节是不是也这样，是不是后台逻辑、前台显示问题。查证：课件外部参考存 `workflowState.pptExternalReferences`，课程级，生成每一节课件时注入（runtime.js:1167）；备课资料是课程级素材池，各环节按节检索；讲稿的 referenceMaterials 是节级（存在每节讲稿产物里）；设计/测验/作业/微课无自己的参考入口。结论：后台没错，前台把课程级面板放在了「第 N 节 · 课件」下面。
- **改法**：LessonWorkbench 课程栏加「课件参考（整门课共用；生成每一节课件时自动注入）」；useWorkbench 加 `wbCourseView='pptRefs'`（选它 → selectStage('ppt') 但留在课程标签；产物/课次/切标签即清）；PptStage 加 `refsMode`：旧壳 `all` 原样、课程项 `only`（只渲染参考借鉴区）、节级页签 `hide`（不渲染，批量提示改指路「课程 → 课件参考」）；课件未解锁时该项锁定并写明原因；状态点 = 有已确认参考。
- **门禁**：ui-shell 37/37（新课锁定 + PptStage 三模式静态）；ui-seeded 38/38（课程 → 课件参考只显示参考区无批量面板、底部说明整门课共用、课次 → 课件不再出现参考区）。
- **教训**：补丁脚本的替换串若包含锚串，重跑就重复插入（今天三次重跑 → 课程栏出现三个「课件参考」）。rep 的幂等守卫要用「b 已在文件里就跳过」而不是「a 不在才跳过」。

## 2026-09-08 配图风格「上传参考图」没反应
- **根因两条**：① 选图后到条目出现之间没有任何界面反馈（转码 + 上传 + 落盘 + 起解读单，几秒到几十秒全程静默）；② base64 转码用 `btoa(Uint8Array.reduce(字符串拼接))`，对几 MB 的照片是 O(n²)，主线程卡住，看起来就是"点了没反应"。页级「本页参考图」同一写法。
- **改**：`fileToBase64` 用 FileReader 一次转码；超 12 MB 直接提示压缩；选图即在按钮旁显示「正在上传「文件名」（x MB）…」（`pptState._refUploading`），完成或失败都清掉；页签与 file input 打 testid。
- **门禁**：ui-seeded 39/39（新增：配图风格页签真传一张 1×1 PNG，条目立刻出现）；canvas 断言随「注入提示指路课程 → 课件参考」更新，954/954。

## 2026-09-08 课件参考「历史记录为 0」：参考清单一变就单独落库
- **根因**：参考此前只在 `savePptStage` / `confirmPptStage` 随包写进 `workflowState.pptExternalReferences`。老师只确认参考、没保存过课件页 → 5 份参考只活在页面内存，我让老师 Ctrl+F5 后全没。这 5 份**无法恢复**（从未落库）。2026-08-08 那次修的是"保存后重启不丢"，没覆盖"只确认不保存"。
- **改**：新增 `v2:savePptReferences`（清洗与 normalizePptStagePayload 同一份：白名单、imageBase64 不入库、≤20 条；`normalizePptStagePayload` 补进 getDeps——此前只在 v2Runtime helpers 里，handler 拿不到）；PptStage 用 `refsDirtyRef` 标记用户改动（加 / 删 / 解读结果 / 确认），effect 在状态落定后落库；从库回读不标脏，不会把空列表写回。
- **门禁**：verify-web-server 102/102（存 2 条回读 2 条、confirmed 保留、imageBase64 不入库、非数组拒绝）；ui-seeded 40/40（传图 → 刷新 → 课件参考里还在）。

## 2026-09-08 推理档位按用途路由（老师拍板：抽取类用不到推理）
- **讨论稿**：`.claude/candidates/2026-09-08-模型路由与多模态策略.md`。查证：默认文本端点 = doubao-seed-2.0-pro（推理，ep-m 多模态）一个端点干所有活；45 通道只有 3 处传 purpose；B8 的 `ark_endpoint_purpose_<用途>` 机制在但没人接；Ark 客户端不发 `reasoning_effort` / `thinking`。
- **做法**：不逐个调用点打标（59 处必漏），**按 IPC 通道路由**——每次 handler 调用（API 内联 / Worker）都已 `ctx.setScope({channel})`，`ai-routing.js` 顺着读；`ai-routing.json` 给 45 个通道分五类（extract / create / review / schedule / media），显式 purpose 优先。现阶段 **只有 extract 发 `reasoning_effort=minimal`**（语境档案、课程信息预填、课程事实、参考解读、分镜提示、OCR、导入结构化…），其余不发 = 模型默认，行为与从前逐字一致。换档 = 换口径，须走 H15。端点不认该参数（400）→ 去掉重试一次；安全阀 `YUKE_AI_ROUTING=0`。
- **不用模型侧 auto**：seed-2.0 没有 auto 只有四档；auto 让同一用途结果时深时浅，判官无法校准。表是确定性的、可测。
- **门禁**：`verify-ai-routing.js` 16/16 进 gate（完整性 vs job-channels.json、只有 extract 关推理、scope 通道 → 请求体带参、创作通道不带、purpose 优先、400 回退、无 scope 不路由、安全阀）。
- **老师给的多模态模型**：doubao-embedding-vision-250615（`ep-m-20260907175121-ssclp`）= 多模态向量模型 → 走检索路线（素材按节向量取用 / 教材图文搜图 / 配图风格图搜图），下一步立项。
- **上线后要看的**：语境档案时长（预期从 ~5 min 明显下降）与 unresolved 数不增；`journalctl -u yuke-worker` 里 `reasoning_effort=minimal` 与「不认参数去掉重试」是否出现。

## 2026-09-08 参考图先缩再传 + 完成提示按视图指路
- **老师问「4.9MB 为什么传那么久」**：不是服务器慢——图先转 base64（+33% → 6.5MB）走 JSON 上传，校园网 / 家庭宽带上行常只有 1–2 Mbps，几十秒正常。风格参考只读色调 / 构图 / 质感，不需要原图：浏览器端 `shrinkImageForRef` 长边 ≤1600px、JPEG 0.85（小 PNG 保留 PNG，<500KB 原样传），通常 200–400KB，几秒传完；页级「本页参考图」同走。提示文案显示「4.9 MB → 320 KB」。
- **完成提示指错位置**：课程级视图里「去下方多节批量」下方已没有批量面板——按 refsMode 指路：课程级视图「点右下角『去课次 → 课件生成』」，旧壳仍「去下方多节批量」。
- **门禁**：ui-shell 39/39（两条静态）；seeded 40/40；canvas 954；workflow 317。
- **老师问「原来上传的参考还保留吗」**：取决于页面跑的是哪个构建——顶栏构建号 ≥ 97e7441 已随改动落库、保留；仍是 463e6ae 则只在内存里，刷新即丢，须先在旧版里保存一次课件页（单节生成 / 保存会带 externalReferences 落库）再刷新。

## 2026-09-08 向量检索开工：素材段落向量索引 + 「关键词 + 向量」混合检索
- **模型**：doubao-embedding-vision-250615（多模态向量，1024 维），端点全局默认（settings `ark_endpoint_embedding` → env `YUKE_ARK_EMBED_ENDPOINT` → 内置），**老师不用配**；「没配端点的账号」这一情形因此不存在，「退回关键词」只留作接口出错 / 安全阀 `YUKE_VECTOR_RETRIEVAL=0` / JSON 账本的兜底。
- **索引粒度 = 段落，键 = 文本 sha1**（`passage_vectors(tenant, hash, dims, vec jsonb)`）：同一段在任何课里向量一样，跨课去重；检索按候选段的哈希集合取回，不必知道 notebookId → 11 处调用只需把 `retrieveForLesson` 换成 `await retrieveForLessonAsync`（services 拿不到 notebookId 的难题绕开了）。
- **混合打分**：关键词照旧 + 余弦按名次加分（≥0.3 的前 12 名：+10 … +1），纯语义命中也能入围，hits 标「语义相近 0.xx」；receipt.mode = hybrid / keyword，receipt.vector = {indexed, inlineEmbedded, missing}。
- **建索引**：素材保存 / 网址采用后投 `v2:buildMaterialIndex` 单（幂等键 = 课 + 素材指纹，Worker 跑，进度写单）；检索时缺的段 ≤40 当场补，首次使用不必等。查询向量进程内缓存 300 条（课件按页检索同一串词反复问）。
- **门禁**：`verify-material-index.js` 18/18 进 gate（索引幂等、租户隔离、语义命中、当场补、三种兜底、10 处接线、单在 job-channels/ai-routing、index.js 注入）；db-pg-parity 217、db-migration 31、job-channels 46 无漂移。
- **线上验证**：`scripts/deploy/probe-embedding.js` 探一次接口（维度 / 耗时 / 同义 vs 无关余弦）——多模态向量接口的响应形状只在真调用时可证，客户端做了两种形状容错。
- **未做**：教材图文搜图、配图风格图搜图（客户端已有 embedImage，未接）；设置面板未加向量端点字段（全局默认即可）。

## 2026-09-08 讲稿草稿并行版（C 类实验 · 开关，默认关）
- 单元 = PPT 页（不是"五环节"：草稿本就按页出口播）。`lecture-draft-parallel.service`：每组 ≤6 页、拿完整骨架只写自己的页、开场/收尾各归首/末组、页号沿用 P 号、缺页重试一次。`v2:lessonGenerateDraft` 里 `YUKE_EXP_LECTURE_PARALLEL=1` 或 payload.experimental.parallelDraft 才走，失败退回单次，`data.experiment` 带统计。门禁 `verify-lecture-parallel.js` 13/13 进 gate。
- 判官协议见 `.claude/candidates/2026-09-08-讲稿草稿并行实验.md`：基线夜跑 → 开关夜跑 → 三数不劣化 + L3 6/6 + 衔接专项人工 → 采纳才默认开。**一次只动一个变量**：等路由上线稳定后再跑。

## 2026-09-08 向量接口线上探测通过 + 参考解读慢的可见性
- **探测**：维度 2048、首次 274 ms、同义余弦 0.51 / 无关 0.17（VEC_MIN_COS=0.3 落在中间，合适）。多模态向量接口响应形状与客户端一致。
- **老师「图片阶段时长很长」**：参考解读（v2:analyzeReference）是账本里的单，但 payload 没带 notebookId → 任务台按课过滤看不到它，老师只见「解读中…」无用时；解读走推理模型（路由上线后 extract 类关推理会快）。改：两处调用带 notebookId；lesson-matrix 给 analyzeReference / buildMaterialIndex 标签与产物归属；条目显示「解读中… Ns」（有条目在解读时每秒重绘）。ui-shell 41/41。

## 2026-09-08 按节批量「一节一张单」（老师问「批量还在跑，刷新会受影响吗」→ 会 → 拍板改）
- **根因**：批量每一节两步——生成是账本里的单，"确认落库"是浏览器收到结果后再发的调用（课件 confirmPptStage、讲稿 lessonSave/Confirm、测验/作业 *Save 都不是单）。刷新 → 在跑的节后台跑完没人认领（白烧），没开始的不启动。
- **改**：`batch-step.handlers.js` 四张单：`v2:pptLessonBatchStep`（规划 → 补图提示 → 确认 → 质检，block 判需重试）、`v2:lectureLessonBatchStep`（草稿 → 正式稿 → 保存 → 确认；断点 savedLessonId；未经审核留草稿 ok:false，不代老师知情）、`v2:quizLessonBatchStep` / `v2:homeworkLessonBatchStep`（生成 → 保存）。全用 invokeHandler 调同一批 handler（与目标直达同路，不复制逻辑）。前端四处 generateOne 在 Web 模式投单（课件那段抽到 `workbench/batch-step.js`，V2App 5648 行守住阈值），桌面仍走老路。结果形状对齐 { ok, error, warn }，批量面板零改动。
- **通道扫描器教训**：工厂函数生成的 handle 体里看不到标记 → gen-job-channels 显式 INCLUDE 两条；job-channels 50 个。
- **门禁**：`verify-batch-step.js` 16/16 进 gate（顺序、参考注入规则、节次身份、质检 block、无设计、断点续跑、REVIEW_SKIPPED、metadata、四处接线、任务台标签）；ai-routing 16/16；canvas 954；ui-shell 41；ui-seeded 40。
- **上线后老师体感**：批量面板照旧点，任务台一节一行「课件（批量·整节）」计时；刷新 / 关页 / 断网都不丢；跑完回来节次圆点已变。

## 2026-09-08 「批量课件为什么这么慢」的实地排查结论 + 开跑前校验
- **真相**：老师贴的账本 / Worker 日志 / API 日志三方对账：Worker 活着（心跳新鲜）；12:33 部署后 API 没投过任何单、也没跑过课件管线（只有两次 switchActiveLesson）。那次「处理中」的批量在浏览器里就被门槛拦回：「其他学校参考」模式要求风格 / 内容 / 配图风格各确认 1 份，配图风格当时 0 份；每节立即失败 → 面板按"非限流错误"退避重试 3 次 → 看起来像在跑。
- **顺带发现**：服务器 Worker 单元文件仍是并发 2（安装脚本模板早改 4，但部署只重启不重写）。老师重跑 `setup-worker-service.sh` 后「并发=4」。
- **改**：BatchLessonPanel 加 `preflight`（开跑前一次性校验，不过就在面板顶部红框直说原因，不进重试）；课件 preflight 在 `workbench/batch-step.js`（参考模式门槛 + 缺设计），V2App 只加一行（5648 行守阈值）；generateOne 的确定性失败带 `noRetry:true`，runner 见 noRetry 只试一次；服务器端整节单缺设计同样 noRetry。门禁：parallel-fanout 29、batch-step 16、ui-shell 42、canvas 954、workflow 317、seeded 40。
- **仍待做**：闸门 MAX_INFLIGHT 改 env（Worker 放 8）、课件规划把管线进度写进单（真进度条）、批量面板 ETA、跑完通知、课件并发 2（先出第一节）；页级降推理 & 页数按内容预算 → 实验立项。

## 2026-09-08 来源权重设计拍板（讨论稿：.claude/candidates/2026-09-08-来源权重设计.md）
- **推翻**「prompt 里写百分比 = 权重」。权重 = 来源分角色（骨架 / 事实 / 形式 / 约束）+ 契约 + 预算按需反推 + 证据贴着要支撑的项装配 + 生成后审计 + 定点返工 + 来源账单。
- **老师拍板**：① 事实冲突时「素材原文 > 教学设计」成立；② 默认档位「均衡」（引用率 ≥60%，不达标重写一次，仍无据的句子标黄不留白；另有「以教材为本」80% 留白、「自由发挥」只标黄，按课可选）；③ 无据陈述默认标黄，老师手动改，不自动删改。
- **广纺织模式**：锁模板保留（形式源固定）；按学时套页数配额推倒，页数由内容预算决定；事实/骨架契约两模式相同。
- 实施顺序：证据包装配（课件按知识点、讲稿按课件页）→ 审计器只出账单 → 定点返工 → 三档进设置 → 形式源正文剥离。安全阀 `YUKE_SOURCE_CONTRACT=0` 回到旧装配。

## 2026-09-08 来源契约落地（第 1、2 步：证据包装配 + 审计账单 + 标黄）
- `source-contract.service.js`：三档（textbook 80% 留白 / balanced 60% 默认 / free）；`buildLectureEvidencePacks`（讲稿按课件页一页一查、跨页去重、预算 = 分钟×25×60% 且 300–900 字）→ `injectEvidenceIntoSkeleton`（证据插在骨架对应页块下，并行版每组只带自己页）；`buildDesignEvidencePacks`（课件按知识点 / 重难点各配证据，总 ≤4000 字）+ `contentPageBudget`（K/D/P/证据数 → 目标页数区间，写进提纲 prompt，不按学时套）；`auditLectureScript`（页页对应 / 要点覆盖 / 引用率 / 无据数字 → 标 `〔⚠无据·请核对〕`，老师手改）；`auditPptPages`（知识点覆盖 / 内容页引用率 / 页数在预算内）。账单随讲稿产物 metadata.sourceReceipt 与课件 rawPlan.sourceReceipt 落库并随返回。
- **四层同改**：ppt-page-detail.md 的「课堂档 16–18 / 精讲档 10–12」推倒为「配图页 ≥65%、文本页 ≤35%、页数由内容预算决定」；quality.js 与交付门禁的档位文案同改；提纲 prompt 加内容预算行。
- **安全阀** `YUKE_SOURCE_CONTRACT=0` 回到整块素材装配。**未做**（下一步）：定点返工、三档进设置界面、形式源正文剥离、账单在 UI 显示。
- **门禁**：verify-source-contract 22/22 进 gate（23 步）；lecture-parallel 13；canvas 954；workflow 317。
- **判官**：这是口径改动，上线后需按 prompt-experiment 跑一轮对照（基线 = YUKE_SOURCE_CONTRACT=0）；老师已拍板先上线用真实课观察账单。

## 2026-09-08 来源契约第 3–5 步 + 批量体验四小件（老师「现在就全部开工」）
- **定点重写**（`reworkLectureScript`）：讲稿审计不过 → 只把「缺页 ∪ 有证据却没标出处的页（≤4）」发去重写一轮，prompt 只带这几页的证据，按页序拼回；重写失败保留原稿。**以教材为本档**：重写后仍无据的**内容页**留白「素材不足」（导入 / 封面 / 总结 / 作业这类结构页不留白）；均衡 / 自由档不留白只标黄。账单加 `reworked / blankedPages / reworkTargets`。课件页的定点重写**未做**（页级重写要动 storyboard，另立项）。
- **三档进课程设置**：`v2:setSourceMode` 写 `workflowState.sourceMode`（非法档拒绝）；语境抽屉加「素材依据档位」下拉（textbook / balanced / free），V2App 只加 1 行（5650 行，顶格）。课件管线新增 `sourceMode` 入参，从课程设置读进审计（此前只用默认档）。
- **形式源正文剥离**：风格 / 配图风格参考未解读时**不再回退原文 1500 字**，只给版式建议或占位；内容素材参考仍给正文。参考 PPT 里的案例数据从此进不了正文。
- **闸门可配置**：`YUKE_AI_MAX_INFLIGHT`（默认 4）、`YUKE_AI_MIN_GAP_MS`；Worker 单元放 8——**老师需重跑 setup-worker-service.sh** 才生效。
- **真进度条**：`ppt-progress.service` 把管线事件映射成 `{step,total,text}`（总步 = 页数 + 2）写进 `event.__job`；新 `invokeHandlerWithEvent` 让整节单把 `__job` 透传给规划子步骤 → 任务台一节一行按页走，不再固定 35%。
- **预计剩余 / 跑完通知 / 课件并发 2**：面板用本次已完成节耗时中位数 × 剩余 ÷ 并发，首节前不猜；跑完系统通知 + 提示音 + 标签页标题；课件批量并发 2（每节内部已 4 路，先出第一节）。
- 门禁：verify-batch-ux 18/18 新进 gate（24 步）；verify-source-contract 28/28。
- **2026-09-08 15:55 上线（Baggio 执行）**：`deploy.sh` 上线 `cf82066`（healthz commit 对上，handlers 245，db:pg）；重跑 `setup-worker-service.sh` 后单元 Environment 含 `YUKE_WORKER_CONCURRENCY=4` + `YUKE_AI_MAX_INFLIGHT=8`，Worker 日志出现「全局闸门 MAX_INFLIGHT=8（env）」。注意：`deploy.sh` 全部输出写 `/opt/yuke/data/deploy.log`，屏幕无回显是正常的；给老师的服务器命令必须先 `ssh root@…` 登录，本机 PowerShell 5.1 不认 `&&`。

## 2026-09-08 「刷新后延迟严重 / 空态长等」根因与修法（老师上线 cf82066 后反馈）
- **现象**：页面加载课程上下文的十几个请求齐刷刷 4.2 s 完成，workflow:getState 10 s；「我的课程」列表页先画「还没有课程」空态再出数据；老师以为是 bug。机器负载 0.37、无交换、服务端零报错。
- **根因**：课程本体（notebooks.doc）揣着备课空间素材全文，这门课 1.14 MB；`notebook:getById`、讲稿 / 课件 / 微课三个 stage data 各把课程本体原样吐回浏览器（本地复现每个 746 KB），列表页每门课都吐——一次刷新 4–5 MB 出站，ECS 出口带宽一卡，所有小请求在同一条连接上排队到 4 s。本地 pglite 复现 11 个请求并发总耗时仅 101 ms，证明不是 SQL / CPU，是**出站体积**。
- **修法**：`notebook-slim.service.js` 把 `courseMaterials[].text` 剥掉只留 `chars`，接进 getAll / getById / 三个 stage data；渲染层没有任何地方读 text（备课资料页走 `v2:getCourseContext` 单独拿全文，仍保留）。复现后 5 个接口 1–3 KB。verify-web-server 加体积断言（< 60KB）与全文通道断言。
- **未做**：课程本体仍存全文（写路径不动）；列表页 / 上下文加载期间缺「加载中」提示，空态与加载态没区分——另立项。
- **2026-09-08 17:12 部署被门禁拦下（673cd95）**：不是代码问题——老师在同一个 ssh 会话里跑过 `set -a; . /opt/yuke/pg.env; set +a`，`YUKE_PG_URL` 留在交互 shell 里被 deploy.sh 继承，门禁的测试服务器连上了生产 Postgres（workerMode=external 挂断言 + 往生产库写了 YK-VERIFY-A 测试租户）。修：deploy.sh 快门禁段钉死 `YUKE_PG_URL=pglite://memory`。给老师的 psql 命令以后用子 shell `( set -a; . pg.env; set +a; psql … )`，不污染会话。
- **2026-09-08 17:30 二次瘦身**：线上按字段量体积，课程本体 courseMaterials 2.65 MB 里 `segments`（预切段落）1.9 MB > `text` 0.75 MB，第一版只剥 text 不够（上线后四个接口仍 1 MB、各 60–70 s——由此反推 ECS 出口带宽仅约 0.5 Mbps，每 1 MB ≈ 15 s，出站体积是这台机器的第一约束）。现 `slimMaterial` 剥 text + segments + 任何 >4KB 字符串 / >64 项数组，只留 chars / segmentCount；`v2:getCourseContext`（编辑页）保留 text 但也不带 segments。门禁 fixture 带 3000 段 segments。
- **2026-09-08 17:44 瘦身生效但仍 15 s**：a4e14c3 上线后四个大接口降到 6–56 KB，可 11 个小请求仍齐刷刷 9.2 s 才回、stage data 16–18 s、老师实测 6 节 15 s 出现——出站体积已排除，卡在服务端。线上此前没有任何按请求 / 按 SQL 的计时，只能猜；现加常驻观测：`[ipc-slow]`（>1 s 的 IPC：通道 / 耗时 / 出站 KB / 连接池状态）、`[db-slow]`（>500 ms 的 SQL）、`[db-slow-tx]`（>1 s 事务或等连接 >500 ms），阈值 `YUKE_PG_SLOW_MS`，池上限 `YUKE_PG_POOL_MAX`（默认 10）。下一步凭日志定位，不再改盲。
- **2026-09-08 18:22 慢日志首批读数**：服务端只有 workflow_states `FOR UPDATE` 各 500–630 ms（页面十几个读接口各自 ensureWorkflowStateForNotebook → 每个都 upsert，行锁串成一串）和三个 stage data 2.2 s；**没有任何 9 s 级的服务端耗时**。浏览器侧「11 个小请求齐刷刷 9.2 s」因此不在服务端，在浏览器排队 / 连接层（待 Network 面板 Queueing / Stalled / TTFB 拆分证实）。修：ensureWorkflowStateForNotebook 读时不写——算出来与已落库一样就直接返回，只有真有差异才 upsert。
- **2026-09-08 18:30 真凶（Network 面板）**：`/api/jobs?limit=20` 一次 **4.1 MB / 48.7 s**，`/api/jobs?notebookId=…` 181 KB / 34 s——任务列表把每张单的完整 result / payload（语境档案全文、网页抽取全文、参考解读原文）整个带出，旧壳浮标虽在新壳下被 CSS 藏起来但仍每 15 s 拉一次，0.5 Mbps 出口被它长期占满，其余请求全部排队（这才是「11 个小请求齐刷刷 9 s」）。修：job-store.list 只投影摘要（payload / checkpoint 为 null，result 只留 success / error 300 字 + `_slim`），get(id) 仍完整；浮标在 `data-yk-shell="wb"` 下不轮询。教训：**带宽受限的机器上，任何轮询接口的出站体积都是一等公民**；Network 面板按「大小 × 时间」排序一眼就看到，比服务端慢日志先看。
- **2026-09-08 19:05 批量「点开始没反应」根因**：Network 面板过滤 Batch 零请求、服务端无内联执行、任务表零单 → 下单从未发出。批量开始前硬等 `/api/usage/summary` 记账基线，而该接口每次 `readFileSync` 整本 usage.jsonl 逐行 JSON.parse（同步、阻塞事件循环），账本大了整进程卡住（页面十几个请求齐刷刷慢的另一半、summary 挂起、批量死在起跑线）。修：账本按文件字节增量读 + 按 (notebookId, 环节) 内存聚合缓存 + 异步 I/O；批量开始 / 结束最多等 3 s / 5 s，等不到不记账单照跑。停止批量改为与在飞请求赛跑立刻收尾。门禁：增量追加 calls+1、半行不计、起跑线不硬等。**待办**：`v2:getCourseContext` 317 KB 在备课资料页藏着时也被拉两次——正文按需；旧阶段组件「只藏不删」导致刷新一次发 ~30 个 IPC，另立项。
- **2026-09-08 19:40 批量「点开始没反应」真凶（本地复现 + 真点抓栈）**：`BatchLessonPanel` 组件内有个点击入口叫 `runBatch`，并行版又 `import { runBatch } from './batch-runner'`，组件内同名把导入遮蔽 → `await runBatch(target, genWithFix, …)` 调的是自己 → 无限递归，每层先拉一次 `/api/usage/summary`（老师控制台 134 条、8.8 分钟 1034 请求、每秒 2 次的"高频轮询"就是它），永远走不到下单。改名 `runBatchLessons`；门禁断言导入名不与组件内同名。本地复现：点开始 → 2 张 `v2:pptLessonBatchStep` 单立刻登记、进度「规划提纲…」、面板显示并行状态。**教训**：静态正则门禁只看到「调用了 runBatch」，看不到它调的是谁——UI 行为改动必须有一条真点到网络请求的断言（seeded 门禁下一步加「点开始 → 出现下单请求」）。今天下午其余修法（带宽 / 账本 / 行锁）都是真的病，但都不是「点开始没反应」的病。
- **2026-09-08 20:10 批量真跑首批读数**：#40/#41 第 1、2 节课件各 6.5 min（20:02→20:08），#44/#45 提纲 13 / 12 页（内容预算生效），真进度条按页走。两个小修：整节单最后一步把进度写回 1/3 → 任务台完成态一律画满；批量「AI 先修」在没有知识点清单的课上每节报失败进「问题」清单（+2）→ 改为成功 + nothingToFix + 「先修跳过（没有知识点清单）」。

## 2026-09-08 配图取材改「本课视觉世界」优先（老师拍板；讨论稿 .claude/candidates/2026-09-08-配图取材按课程世界.md）
- **病根**：叙事板 prompt「距离适中 / 行业场景整节 ≤2 页」是给视觉贫瘠的课（软件 / 数学）设计的，对漫剧 / 影视 / 服装 / 机械这类视觉丰富的课反而把最好的素材推开（剧本拆解配糖葫芦、学习目标配地铁图）。
- **拍板**：① 默认档按课程视觉密度自动判（锚点够多 → 本课优先，否则均衡；老师可改）；② 抽象页（目标 / 考评 / 小结）**只允许本课世界内的类比或相关性联想**，不退到生活类比；③ 锚点库给老师编辑面板（放「课件参考」里）。
- **两层分离**：渲染层（风格 directive）不动；取材层新增 `workflowState.visualWorld`（15–30 个可拍摄锚点：实物 / 场景 / 动作 / 工具，来源 = 语境档案 + 素材高频实物词 + 参考图主体）。叙事板按页型三类定规则；防雷同改「同一锚点整节 ≤2 次」；确定性审计（visual 含锚点词）+ 定点重排 + 账单。

## 2026-09-08 配图取材「本课视觉世界」落地（老师三条拍板：自动判 / 抽象页只许本课世界内类比 / 锚点库老师可编辑）
- `visual-world.service.js`：锚点库 `workflowState.visualWorld`（term / kind 实物·场景·动作·工具 / from / enabled；≤60）；档位 auto（可用锚点 ≥12 → course，否则 balanced）/ course / balanced / analogy（旧规则）；零 AI 种子 = 课程信息 + 语境档案（章节实践项 / 场景）+ 已确认设计要点 + 参考图主体；AI 抽取（extract 类，一次调用）合并种子、老师手加的保留。页型三类（direct / abstract / structure）；`renderAnchorBlock` 注入叙事板（course 档不再给生活隐喻库、抽象页只许本课世界内类比、同一锚点 ≤2 次、要求 anchors 字段）；`auditStoryboard` 按锚点词命中判来源；`reworkStoryboard` 只重排不达标页并合并；账单「本课取材 N · 类比 M · 无锚点 K」随 rawPlan.visualReceipt。
- 接线：`generateStoryboardAudited`（规划管线 + 「AI 重排」共用）；规划 / 重排读锚点库，没有就零 AI 种子落库；参考图解读 prompt 多 `subjects`（主体进锚点库，directive 仍只写风格）；叙事板 system prompt「距离适中 / 行业场景 ≤2 页」让位给取材档。面板 `VisualWorldPanel` 挂在「课程 → 课件参考」（一行一锚点、档位下拉、AI 抽取）。通道 `v2:saveVisualWorld` / `v2:buildVisualWorld`（extract 路由）。安全阀 `YUKE_VISUAL_WORLD=0`。
- 门禁 verify-visual-world 21/21 进 gate（25 步）。DECISIONS 入口回到 <700 行（09-04 两条归档 .claude/archive/decisions-2026-09-04.md）。
- **未做 / 待判官**：老课件的存量提示词不自动重排（老师点「AI 重排」才动）；配图账单在 UI 显示；口径改动须按 prompt-experiment 跑对照（基线 = YUKE_VISUAL_WORLD=0）。
- **2026-09-08 锚点库第一版复盘（老师贴回 39 个锚点）**：两处抽取偏差——① 把备课素材里示例剧本的剧情（沈逸尘遗像 / 前世灵堂 / 萧清语落泪）当成课程世界的主体；② 种子把设计要点抽象名词（情绪参数规范 / 声画节奏的精准匹配与融合）与软件名（deepseek / 豆包）当实物。修：锚点分两界 realm=craft（制作世界，首选 ≥2/3）/ story（案例故事，只用于案例 / 情境页 ≤1/3，注入块分组、AI 抽取封顶）；加「人物」类型；词尾抽象词过滤 + 软件名过滤（`looksDrawable`）；种子不再收设计要点与软件名（交 AI 翻译成实体载体）。面板第三段写「案例」标界。
- **2026-09-08 「课程信息打不开」**：右栏抽屉 `ContextDrawer` 此前只挂在老壳分支，新壳（批 4 只藏不删）顶栏按钮切了 expertMode 却没有元素可显示。修：抽屉元素抽成 `contextDrawerEl` 两壳共用，新壳用零宽 fixed 宿主 `.wb-drawer-host` 贴右边展开；本地复现点开后课程信息 / 素材依据档位 / 素材池 / 课程库（下载 zip）都在。教训同批量遮蔽：静态门禁看不出「按钮切了状态但没人渲染」，真点门禁要断言点了之后元素可见。
- **2026-09-09 「zip 里 2–6 节课件没配图」**：课件成品在「确认」那一刻归档到 03-教学课件，批量整节单的确认发生在配图之前 → 课程库里是无图版（第 1 节有图是后来单独再确认过）。修：`v2:archivePptLessons` 按节取最新课件产物重新归档；批量配图跑完（`archiveTouchedLessons`）自动重归档涉及的节；抽屉加「只下载课件 zip」（只打 03-教学课件；整库 166 文件 120 MB 多为配图原图）。手动兜底：③批量复核「全部导出」。
- **2026-09-09 「素材池一串未命名素材」**：查库是配图批量（generic-seedream-*.png）与设计信息图生成时登记进 resources 的图片（tags 含 AI生成），抽屉素材池按 title/fileName 取名两者皆无 → 显示「未命名素材」。它们是成品不是素材：素材池不列 AI 生成图片，名字兜底到 name。「问题」页签 6 条是 AI 铺路自动确认的教学设计「草稿未复核」提醒，不是缺陷，老师逐节看一眼点确认即消。
