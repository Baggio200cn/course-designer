# DECISIONS 归档 · 2026-09-11（只读）

> 2026-09-30 从 DECISIONS.md 入口移出（入口 <700 行规矩；课件参考改用途记录追加前），原文一字未改。
## 2026-09-11 商用计量改造拍板：学校额度池 + 按节 Credit + 配图公平使用 + 学校用量汇总 + 学校管理员自助页
- 老师拍板四条：①**按环节权重扣**：设计 10 / 课件 50 / 讲稿 15 / 测验 10 / 作业 5 / 微课 10 = 100/节；课程级（备课、进度表、实施报告）不扣；②**首次生成成功时扣**（同一节同一环节只扣一次，重新生成、失败不扣；清空重做扣 30）；③**额度用完直接拦**（生成前拦，不透支）；④**学校管理员自助页面本期一起做**。
- 设计：Credit 账本进 Postgres（学校表 + 加油包 + 流水，余额 = 流水合计，幂等键防重复扣）；元用量账本保留作成本凭证；没挂学校的老码 / 试用码照旧按元扣；管理员不限额；功能开关默认关，关掉即回到旧行为。
- **实现落地（2026-09-11）**：`src/server/credit.js`（唯一实现）+ schema 三张表（credit_schools / credit_ledger / credit_lesson_meter）。计量挂在 `_invoke.wrapIpcMain`（全部 handler 唯一注册口）：前端直调、Worker 领单、批量单与目标直达里的 invokeHandler 子步骤都经过——同一节同一环节幂等键只扣一次（批量单嵌套子通道不重扣）。节次：payload.lessonNumber / lessonMeta / lessonContext → 否则按 designId / pptArtifactId 查 artifacts.lesson_number → 否则成功后从结果认。生成前在事务里锁学校行、算余额、写 held 占用（并发不透支），成功转 charged、失败删占用。清空重做 = 以空页面 `v2:savePptStage` → 标记，下次课件成功扣 30 并清零配图计数。配图计数在用量钩子里原子 +1，第 61/111/… 张扣 25；配图超额闸在 AI 调用闸（`__yukeQuotaGate` 改 async，request-utils 已 await）。任务登记前 `precheck` 当场报「额度不足」。学校账号 `/api/me`、`/api/usage/summary` 改 Credit 视图且**不下发 ¥ 成本价**。停用的码：原登录立即 401。学校管理员自助页 `/school`（服务端直出）+ `/api/school/*`；平台管理 `/api/admin/school*`；命令行 `scripts/deploy/school.js`（list/create/admin/teachers/pack/renew/adjust/report）。续期结转 = min(年度额度+结转的剩余, 年度额度×20%)，消耗顺序先年度后加油包，加油包剩余按原有效期带过去。
- **门禁**：`scripts/verify-credit-meter.js`（A 段 29 条规则 + B 段 17 条真起服务全流程）并入 verify:gate。
- **上线**：代码走 deploy.sh；开关 `YUKE_CREDIT_METER=1` 写进 /opt/yuke/pg.env（网页与 Worker 两个单元都读它，必须一致）后重启两个单元；不开开关 = 旧行为。
- **门禁实况（2026-09-11，如实记录）**：第三轮 verify:gate（Git Bash）前 24 步全绿（canvas 954/0、web-server 109/0、credit-meter 46/0），第 25 步 verify-render-shim 本机无头 Chrome 启动即退（环境偶发，与计量无关）→ 门禁中断；我误把后台任务外层 exit 0 当作通过，先提交推送了 987ae75。随后单独重跑剩余三步：render-shim 41/0、ui-shell-v49 44/0、ui-seeded-v49 40/0，全部 EXIT=0。**教训**：后台跑门禁只认日志里打印的 `EXIT=`，不认外层任务状态；门禁一律在 Git Bash 下跑（PowerShell 的 bash 解析到 WSL 启动器，F99 钩子测试会误报）。
- **2026-09-13 线上部署 + 计量网页开关**：老师经浏览器控制台调 /api/admin/deploy 上线 98c509c（门禁全绿、Worker 在线）；ssh root 密码被拒（F63 老问题），改 pg.env 做不到 → 计量开关改为「env 优先（1 强开 / 0 强关），未设时看数据目录标记文件 credit-meter.on」，平台管理员 `GET/POST /api/admin/credit-meter {on}` 在线开关，网页与 Worker 共用数据目录天然一致、免重启；boot 有 PG 就挂计量层，每次调用时判开关。门禁：credit-meter 48/0；全量 gate 前 26 步全绿，ui-shell-v49 首跑 1 条点击超时（38/1），单独重跑 44/0，ui-seeded 40/0。

