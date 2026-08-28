# DECISIONS 归档 · 2026-08-26（只读）

从 DECISIONS.md 入口移出，索引仍在入口「历史条目索引」区。

## 2026-08-26 · F19 微课环节重构（老师 7 条拍板"一次性改完"）
- **定位拍板**：微课环节＝每节课的**片头导入视频**——提取本节 2-3 个核心知识点、课前点题不展开，时长 **90-150 秒**；分镜每镜 **≤15 秒**（AI 视频单段生成上限）、6-10 镜、一镜一即梦提示词，可逐段生成后拼接；画幅默认 16:9（教室大屏）。
- **风格接线（第 5 条摸底结论）**：此前"视频风格"下拉**根本没传给生成接口**——AI 自己随机选、服务端兜底写实教学风，纯摆设。现已接线：批量面板 settingsSlot 前置风格选择（整批统一）→ payload.style → handler → service → prompt；三风格各写视觉语言规范进 prompts/micro-video.md（写实=实拍质感/自然光；扁平卡通=矢量插画/图形动画；国风简约=水墨留白/淡雅低饱和）；normalize 兜底风格跟随所选。
- **contracts H1 例外（老师批准）**：STAGE_REQUIREMENTS.report 的 video_prompt 加 `scope:'all-lessons'`——该阶段现存**每个节次的最新产物都已确认**才解锁实施报告（＝复核面板「全部确认」后），不再单节确认即解锁。新增 requirementSatisfied()，computeUnlockedStages/validateStageTransition 共用；verify-contracts-v8 重验 35/35。
- **UI 收敛**：精修区删「生成完整方案」（生成只走批量面板，可只勾一节）、删单节「导出 Word」（批量「全部导出」保留归档）、「确认（解锁实施报告）」→「确认本节」；加「打开微课创作平台」（https://115.190.155.2/ ，YUKE_STUDIO_URL，跳转前复制提示词，与打开即梦并列）。
- **复核规则同步**：video 总时长 90-150、新增 shot-over-15s 检查；service _stats 加 shotsOver15；selfCheck 用例改新口径 10/10。
- **两条旧断言按拍板改判**（意图升级非删除）：Round 18 B"加导出 Word 按钮"→"单节已撤+批量保留"；导出取源断言前端半句 →"不应再有单节导出调用"（后端按节取源逻辑保留守护）。
- 端到端干跑（mock AI）：风格「国风简约」贯穿 userPrompt/产物全镜头；90-150 与 ≤15s 进 prompt；canvas 533 → **544**（+11 条 F19 断言，含 contracts 行为用例），主门禁全绿 exit 0。

## 2026-08-26 · F20+F21 微课批量后续两修
- **F20「重新生成中侧栏显已完成」**：根因＝微课批量"生成一节即自动 confirmMicroVideoV2"（历史遗留：旧解锁语义需一份 confirmed）。双重危害：①批量刚跑 1 节，侧栏 completed=confirmedCount>0 即显"已完成"；②批量跑完 5 节全自动确认 → F19"全部节确认才解锁 report"被整个架空（老师没过目就全确认了）。修：撤自动确认，产物落库未确认，确认统一走复核面板「全部确认」/精修区「确认本节」（与讲稿/测验/作业一致）；全阶段排查确认只有微课有此遗留。注意：修复上线前老师已跑的那批仍是自动确认状态（不动老师数据），复核面板可逐节看、不满意可改。
- **F21「将产出缺进度表/报告」**：后端 manifest 一直返回 courseItems（教学进度表/教学实施报告，整门课各 1 份），前端 BatchLessonPanel 只渲染按节 items 把课程级丢了。修：清单补渲染两行，标注"课程级，不随勾选节次变化"。
- canvas 544 → **548**（F20+2、F21+2 含行为用例），主门禁全绿。

## 2026-08-26 · F22 微课 AI 修复空转——修复层没跟质检层同口径
- 老师实测：①"3 个问题 AI 修复没有结果"②"shot-over-15s 为什么没有 AI 修复按钮"。
- 根因：F19 升级了质检层（90-150s/≤15s）但**修复层指令没同步**——buildVideoCombinedInstruction 还写"总时长 60-90 秒"：复核报"75 秒不在 90-150"，AI 按旧目标修，75 已达旧标 → 什么都不改 → 空转。②我加 shot-over-15s 检查时没登记 VIDEO_FIXABLE 也没设 fixable → 不出按钮。
- **元教训（F15 镜像，同型第 2 次）：质检层与修复层必须同一口径——一处升级另一处必须同步改，否则修复要么空转（目标过期）要么误修（规则误报）。今后动质检阈值时必须 grep 修复指令同名口径。**
- 修：①修复指令全面对齐 90-150/≤15s/横屏，清除 60-90 与竖屏残留；②shot-over-15s 设 fixable + 进 VIDEO_FIXABLE + 拆镜指令（画面按动作切分、口播同步切分、编号重排、两数组对应）；③autofix 路径 normalize 兜底风格跟随本方案原风格（F19 遗漏）。
- 数据说明：老师这批 5 节产物（75/72 秒）是批量开始时旧生成逻辑的产物；现在可"全部节AI修复"拉长到新口径，或整批重新生成一步到位。
- canvas 548 → **552**（+4 含 2 条行为用例），主门禁全绿。

## 2026-08-26 · F23+F24 视频生成提示词重排 + AI 平台甄别（老师拍板）
- **F23 投喂形态重排**（老师：即梦已支持 3 分钟长视频/50 个参考素材/@引用，逐镜复制 15 秒提示词过时）：「即梦提示词」板块更名「**视频生成提示词**」，三种形态——①**整段长视频提示词**（全局风格头+时间轴逐镜，粘即梦「超长视频」16:9 一次生成整条，主按钮改「复制长视频提示词」）②分镜逐段（单镜重做用）③**微课创作平台投喂稿**（一句话主需求打头迁就 JOJO 现有输入框+2D/3D 建议）。实现为**确定性拼装**（零 AI、旧产物立即受益）：单一实现意图受挫——Rollup 不认 shared CJS 具名导出 → renderer ESM 版（stage-helpers.js）与 shared CJS 版（micro-video-prompts.js）双份，**门禁断言锁关键文案同步**。Word 导出同结构。
- **F24 AI 平台甄别**（老师拍板三点：①AI 判定为主+规则兜底 ②按节推荐单平台、混合内容只作附注 ③JOJO 脚本迁就现有输入框）：生成时 AI 按「平台甄别标准」输出 platformAdvice{target,reason,mixNote}——设备结构/剖面/**不可见现象**（光路电流磁场分子）/危险昂贵实验/参数交互演示→**jojo**（且分镜按仿真口径写）；案例导入/行业实景/人物情景→**jimeng**。旧产物由确定性关键词兜底（双份 inferPlatformAdvice）。UI：文档视图「AI 平台建议」横幅（推荐+理由+一键复制跳转）+ 两条产线「AI 推荐/备选」徽章 + 「改用另一平台」手动切换（老师改选→标 override→保存落库，最终决定权在老师）。
- 验证：mock 干跑 AI 判定透传/prompt 含甄别标准/兜底判定（叙事→jimeng、电路→jojo）全对；`npm run build` 过（renderer import 验证）；canvas 552 → **562**（+10 断言含 4 条行为用例），一条旧断言随板块更名同步锚点；主门禁全绿。
- 2026-08-26 F25：老师「复制提示词打开即梦应直接跳转」——Web 端 `shell.openExternal` 在服务器上是空操作（F9 死按钮同源），点了只复制不跳转。修：`openExternal` 双端分道——Web 端 `window.open(_blank)` 由浏览器开新标签（保持在点击手势激活窗口内：先快速写剪贴板再开窗，避免弹窗拦截与剪贴板失焦），桌面端仍走系统浏览器；打开即梦/微课创作平台/PEXO/错误链接四处统一换用。canvas 562 → **564**。
- 2026-08-26 F26：老师「HTML互动版为何要下载打开？反思与改进能否手动编辑保存？」——①`/files` 路由本就支持 inline 在线预览，Web 端 HTML 导出成功后 confirm 询问并 window.open 在线打开（confirm 的点击重新授予 user activation，绕开导出耗时后的弹窗拦截）；下载仍保留作留档。②编辑保存能力**已存在**：「版式预览·可改」里反思四格/实施成效格是 contenteditable 就地编辑、保存回课程库、导出即带上——缺的只是指路，导出区补一行显式指引。canvas 564 → **566**。

## 2026-08-26 · F27 素材工作区三死按钮 + 课程库 zip 整包下载（台账 F6 兑现）
- 老师实测：侧栏「导入」「打开」「打开工作区」Web 端全是死按钮（dialog 替身返回取消→静默导入0个；shell.openPath 服务器空操作）；且"全部生成完成后批量文件无处下载"。
- 修四点：①`resource:import` 支持显式 filePaths——Web 端浏览器多选（word/md/excel/pdf/ppt/xls/图片/音视频）→ `/api/upload` 流式上传 → 登记落库；②素材「打开」Web 分道 `/files` inline 预览；③Web 端「打开工作区」替换为「📦 下载课程库」（老师"拖服务器文件夹"设想的正确替代：zip 整包下载到本机）；④服务端 `GET /api/export/zip?rel=`——inside 校验多租户隔离，archiver（既有依赖，H8 合规）流式直出不落临时文件。
- **H9 真实链路测试（管理员账号，测试素材已删）**：上传→登记→`/files` 在线打开 200→删除成功——四步全通；zip 下载 HTTP 200 且 PK 魔数合法（课程库 >21MB，测试 curl 180s 上限截断，浏览器下载不受限）；越权 `rel=../../` 403 拦截正确。
- canvas 566 → **571**，主门禁全绿。

## 2026-08-26 · F28 在线报告页可直接填写保存（老师连续两问的终解）
- 老师：「在线的 html 页面，还是不能手动填写」——可编辑版靠 postMessage 交**父窗口**保存（应用内 iframe 场景），独立标签页没有父窗口 → 在线打开的页面填不了；且导出型通道自动推下载让老师以为"还是要下载才能看"。
- 修四点：①新 IPC `v2:reportApplyEdits`（report.handlers.js，H2 合规）——按 data-field 路径写回报告 artifact，路径白名单 + `__proto__/constructor/prototype` 拦截防原型链注入（mock 干跑验证：合法字段写入、恶意路径拒收、无污染）；②server 新路由 `GET /report-live?notebookId=`——动态渲染 editable 版 + 注入独立页脚本（独立页 parent===window，postMessage 发回自身被收集 → 左下角浮动「💾 保存填写到课程库」→ POST applyEdits；未保存离开有 beforeunload 提醒）；③`v2:reportExportHtml` 从自动下载排除（在线打开型交付，Word/PDF/MD 不变）；④「HTML 互动版」Web 在线打开 /report-live。
- 交互终态：点「HTML 互动版」→ 在线打开可编辑报告页 → 反思/成效格**直接点击填写** → 左下角保存落库 → 之后导 Word/PDF 都带上填写；静态归档文件仍写课程库（zip 包含）。
- canvas 571 → **575**，主门禁全绿。

## 2026-08-26 · 老师六项任务：①②⑥完成，③④⑤方案待拍板
- **①质检+打包 ✓**：六阶段复检——修三处口径后全 ok（F30 video 覆盖对齐片头定位、F31 quiz 题量按学时挂钩、quiz34 AI 修复 1→0）；六阶段全部重新导出（5/5/5/5/3/5）+ 报告 Word/HTML + 进度表 Word；课程库 141.6MB zip（EOCD 完整校验）+ 进度表 docx 已下载至老师桌面。遗留：video 5 节、quiz 3 节、ppt 1 节**未确认**（确认是老师动作，H10 不代确认）；quiz 34/36 各剩 1-2 个提示级知识点缺口。
- **②对齐核查 ✓**：清单落盘 `.claude/notes/2026-08-26-对齐核查清单.md`——挂账 10 项按优先级标注，P1=B1 环节耗时标注 + B2 夜跑接回 8 道考卷。
- **⑥测试账号 ✓**：YK-810C60/610968/AE91D4/B146A1（测试1-4号，各 ¥100），逐个真实登录+配额验证通过；4 个中文乱码废码已停用（根因：Windows curl 命令行 GBK 编码——教训：向服务器发中文一律用 node 客户端）。F32b：邀请码列表走 quotaView，**管理员 YK-BAGGIO 显示"不限额"**（配额闸豁免早已生效，此前是列表显示误导）。
- **③维护工程师 agent 方案（待拍板）**：推荐 Claude Code 桌面版 + 项目 skill「maintenance-engineer」——连服务器 admin API（晨报/trace/status），对话分析每日测试结果、对照 release-principles 给发版建议；底座即 Claude Code，零新增 API 计费。替代方案（独立 Agent SDK 桌面应用）需要单独 API key 计费+新工程，不推荐。
- **④安装手册（待做）**：公开路由定为 https://115.190.155.2/yuke/anzhuang（挂 yuke-web 免登录静态路由，不动 Caddy）；.md + HTML 互动版；配图用服务器端 playwright 真实登录逐步截屏生成。
- **⑤yuke2006 加互动动画（待做）**：改本地 deck/，老师 scp 上传（沙箱禁 ssh）。
- **F17 教训再犯记录**：部署重启打断了自己发起的 zip 下载（第一次下载 119.7MB 截断）——**部署前必须检查：老师的浏览器下载 + 我自己的后台传输**。

## 2026-08-26 · 任务⑤ yuke2006 互动动画增强（已完成待老师上传）
- 对 `deck/index.html`（83KB→89KB）追加式注入五组互动动画（独立 style+script 块 `yk-anim-2026`，可整段删除回退，原结构零改动）：①顶部渐变阅读进度条 ②右侧 14 章节圆点导航（动态抓 h2 命名、hover 浮出章节名、滚动高亮、点击平滑跳转，<900px 自动隐藏）③四层楼 hover 聚光/点击锁定 ④39 张卡片鼠标跟随微倾斜（±3°）⑤统计数字点击重放滚动+工序节点脉冲。全部尊重页面原有「动画·开/关」与 prefers-reduced-motion。
- 两个实战坑：①该页省略 `</body></html>` 闭合标签（合法 HTML）→ replace 无声失手，"已注入"打印了文件却没变——**无锚点校验的 replace 是盲写**（再犯）；②页面滚动挂在 body 而非 documentElement → 进度条读 scrollTop 恒 0，改用 window.scrollY 通吃。
- H16 真实验证：本地起服务浏览器实测——进度条 26.89% 随滚动、14 导航点命名正确、楼层锁定、8 数字可重放全通过。备份留 scratchpad/deck-backup-index.html。

## 2026-08-26 · B1 完成 + 一次流程违规记录
- B1 环节耗时标注上线：`stage-duration.service`（确定性零 AI，产物时间戳唯一真相源）——阶段卡"本环节跨度 X"、实施报告「各环节开发耗时」表+全程总跨度，口径如实标注"日历跨度（含中途休息，非纯操作工时）"。canvas +4。
- **流程违规自记**：B1 首次提交时 `verify:gate` exit=1（humanSpan 断言挂）我却照常 commit+push——违反 H7"验证不过不交付"。原因：把 grep 过滤后的输出误当"全绿"，没有先看 exit code 再动 git。**修正纪律：commit 命令永远不与 verify 链在同一条 && 里，必须先看到 gate exit=0 的输出再单独提交。**挂项本身 5 分钟修复（floor/round 语义）。

## 2026-08-26 · Windows-MCP 扩展启动失败的根因与现状

- 桌面上的 `mcp-server-Windows-MCP.log` 是 Claude Desktop 扩展 "Windows-MCP"（CursorTouch，v0.7.2，装在 `%APPDATA%\Claude\Claude Extensions\ant.dir.cursortouch.windows-mcp`）的日志副本。
- 2026-08-19 ~ 08-22 期间该扩展每次启动即崩溃，根因是 uv（0.9.8）初始化缓存目录 `%LOCALAPPDATA%\uv\cache\sdists-v9` 时报 os error 183（"文件已存在"）——多个会话（Desktop 主进程 + Cowork/Code shared-pool 各自副本）同时冷启动 uv 触发的已知 Windows 竞态。uv 进程退出 → MCP transport 关闭 → 后续所有 shared-pool 重试全部 "Connection closed"。
- 2026-08-26 验证：`uv sync` 通过（Audited 93 packages），手动启动 `uv --directory <ext> run windows-mcp` 存活 8 秒以上，服务器当前可正常启动。依赖环境已就绪，故障条件已消失，重启 Claude Desktop 即恢复。
- 2026-08-26 晚：uv 已升级 0.9.8 → 0.12.6（升级时 uv.exe 被运行中的 Windows-MCP 服务器锁住报 WinError 5，杀掉 uv 进程后完成；site-packages 里中断卸载留下的 `~v` 残骸已清理）。Windows-MCP 服务器在 Claude Desktop 重启后已正常运行并会自动重连。uv 缓存实际位于 `D:\DevCache\uv`（UV_CACHE_DIR 已重定向，C 盘 `%LOCALAPPDATA%\uv\cache` 为空壳属正常）。
- 遗留建议（未执行）：系统 PATH 里有一条损坏条目（`C:\Pro` + `ram Files\nodejs\`，疑似 "C:\Program Files\nodejs\" 中间混入了分号），Node 在其他条目已正确收录，暂无实际影响但建议清理。
