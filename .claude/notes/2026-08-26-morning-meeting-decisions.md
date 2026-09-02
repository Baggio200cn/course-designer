# 2026-08-26 晨会拍板事项（maintenance-engineer 会话落盘）

## 1. PPT 配图 sensitive 拦截 —— 已授权复现即立项
- 现象：8-25 `v2:generatePptPageCandidates` 被方舟预审拦 25 次（"input text may contain sensitive information"），
  且该通道 trace `promptChars=0`，没记图片提示词，无法定位触发文本。
- **用户已拍板**：若 8-26 夜跑/实测再复现 → 直接开专门修复会话查 prompt 源头（无需再请示）。
- 顺带候选：图片通道 trace 应记录 prompt（进 `.claude/candidates/` 视复现情况）。

## 2. 乱码废账号删除 —— 被接口能力挡住，待拍板方案
- 对象：YK-6CE0A9 / YK-D80105 / YK-46716A / YK-57DF9E（体验1-4号，GBK 编码事故产物，已 disabled）。
- 阻塞：`POST /api/admin/invite`（src/server/server.js:307）只支持 disable/新建，**无 delete 动作**。
- 用户已同意删除；待选路径：开小修复会话给 admin 接口加 delete（走 verify 门禁 + 部署），或接受"停用即够"。

## 3. 其他晨会结论（8-26）
- 服务 🟢：HEAD cca2cd5，当日 12:16 部署成功；夜跑晨报 8-25 总评 🟢。
- 限流 429 ×7（generatePptPlan）、信息图 SyntaxError ×2、抠图失败 ×1：均单日，观察不立项。

## 4. B2 考卷引擎首跑结果（2026-08-27 03:03，维护工程师复核）
- ✓ H9 成立：B1/B2 拒答 2/2 过，返回真实产品拦截文案；失败调用带真实方舟 request id。
- ✗ C1-a 与 A 段进度表均被方舟 burst 保护拦（部署 03:02 后 1 分钟内连发 + 各重试 2 次，疑似自撞）。
- 晨报总评 🔴，但单晚 + 原因明确（节奏），按 SPC 不立项；建议引擎 case 间加 60-90s 间隔后重跑复验。
- 盲区：考卷引擎的 AI 调用未进 admin trace——与"图片通道 trace 不记 prompt"同类，建议一并补。

## 5. 夜跑人为暂停中（2026-08-27 03:29 起，等用户通知恢复）
- 用户拍板：8-27 起 03:30 定时夜跑暂停。ssh 密码被拒无法停 systemd 定时器，
  改用 HTTP 杠杆：**停用 YK-NIGHTLY 邀请码**（用户亲手执行，返回 disabled:true）。
- 效果：定时器照常触发，但合成考生登录失败 → 跳过全部 AI 调用，晨报只留"✗ 登录失败"占位（🔴）。
- ⚠️ 暂停期间的晨报 🔴 是人为的，**不计入 SPC"连续 2 晚"计数**。
- 恢复命令（用户通知后执行，PowerShell）：
  `curl.exe --% -sk -b yk.txt -X POST https://115.190.155.2/yuke/api/admin/invite -H "Content-Type: application/json" -d "{\"code\":\"YK-NIGHTLY\",\"name\":\"夜跑合成考生\",\"quotaCNY\":100}"`
  （同码覆盖即重新启用；恢复后核对 GET /api/admin/invites 里 disabled=false 且用量未被清零）
- 待办：给 nightly 加正经的暂停开关（flag 文件 + admin 端点），摆脱"停账号"这种旁路。

## 5-勘误（2026-08-27 03:35）：停账号拦夜跑——失败，已证伪
- 第 5 节的暂停手段无效：nightly-report.js:55 自愈逻辑把 disabled 码当"不存在"，03:30 当场重建启用态新码照常跑完。
- **当前真实状态：夜跑没有暂停**，YK-NIGHTLY 已被重建为启用态（用量连续，累计 ¥0.08/100）。
- 8-27 晨报（morning-2026-08-26，03:31 版）：burst 未复现（单晚，关闭观察）；🔴 来自新考题 C1-b
  `Notebook not found` 0.0s——疑似引擎侧 notebook 未从 C1-a 传递，确定性味道，待考卷线程修。
- ⚠️ 该定时跑同名覆盖了手动首验晨报，首验 burst 证据仅存本笔记第 4 节。
- 明晚前的暂停正解：(A) 火山引擎控制台网页终端 `systemctl disable --now yuke-nightly.timer`；
  (B) 推荐——考卷线程给 nightly 加暂停 flag + admin pause/resume 端点，与 C1-b 修复同一次发版。

## 6. B7 落地（2026-09-02）：四项一起修，PR 上 GitHub
- **C1-b 定性更正**：第 5-勘误 猜的"notebook 未从 C1-a 传递"**不成立**。查证：
  `generateDesign` 会 `db.createArtifact` 并回 artifactId，`getScheduleData` 回 `data.schedule.schedule[]`，
  `notebook:create` 回 `data.id`——链路本身没问题。真因是**线上跑的是旧代码**：failing 那晚服务器 HEAD
  停在 f401e00，其 C1-b 不带 `lessonMeta`；修复早已在 5d92827（"考卷C1-b补真实主题"）进 origin/main，
  只是服务器落后 83 个 commit 没部署。→ **C1-b 要的是部署，不是改代码**；本次只加一条硬化：
  generateDesign 回 success 却无 artifactId 时当场判失败说清楚，不再让下游报怪错。
- **夜跑暂停开关**（方案 B 落地）：`nightly-paused.flag` 为单一事实源；
  `POST /api/admin/nightly/{pause,resume}` + `GET /nightly/state`，`/api/admin/status` 加 `nightlyPaused`；
  定时器照常触发但整趟跳过（零花费零覆盖）；手动补跑带 `YUKE_NIGHTLY_FORCE=1` 显式绕过。
- **晨报防覆盖**：落盘前把同日旧报按其生成时间归档成 `morning-YYYY-MM-DD.T<HHMMSS>.{md,html}`；
  该名**不匹配** `/morning` 列表正则，列表不脏，按日期直取仍拿最新——SPC 证据不再被覆盖。
- **图片探针**：考卷加固定良性提示词的真实出图（补上"真实用户 32 次失败里 25 次在图片通道、
  而夜跑 skipImages 零覆盖"的盲区）；探针失败最多 🟡（是覆盖探针不是质量门禁）。
  配套修 `trace.js extractPrompt`：T2I 的 body 是 `{model,prompt}` 不是 `messages`，
  旧逻辑只认 messages → 图片失败恒 `promptChars:0`，查不到哪段词触发预审；现已能记录。
- 验证：`npm run verify:web` 67 过 0 败（含 14 条 B7 新断言，pause/resume 走真实 HTTP 往返）；
  `npm run verify:gate` 全绿 exit 0；夜跑暂停/FORCE 绕过用真实脚本本机实跑过。
- ⚠️ 未在本机验证的：晨报归档改名、图片探针真实出图——两者都要服务器真实跑一趟才算数（H9）。
