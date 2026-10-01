# DECISIONS 归档 · 2026-09-14（只读）

> 2026-10-01 从 DECISIONS.md 入口移出（入口 <700 行规矩；出图前提示词消毒 + 步骤页版式迁进规范包记录追加前），原文一字未改。
## 2026-09-14 管理员账号控制台一期：IP / tokens / 失败 按账号看（老师四项拍板 + H8 依赖批准）
- **需求**：管理员查看各测试账号的使用情况——IP、tokens 消耗、日志里的 bug。摸底：tokens 已有两本账；失败在 jobs 表与 trace；**IP 完全没记**（Caddy 后面、登录不落库）；journal 不带账号；浏览器报错不上报。设计稿 `.claude/notes/2026-09-13-admin-account-console-design.md`。
- **老师拍板（09-14）**：① IP 保留 90 天；② 列表遮最后一段、详情可见全；③ 学校管理员不能看 IP；④ 一期显示城市 → **批准新依赖 `ip2region@2.3.0`（H8）**，MIT，离线，数据文件可放服务器 `DATA/geo/`（`YUKE_GEO_DB4/DB6` 覆盖），老师 IP 不外传。
- **落地**：`src/server/access-log.js`（取 IP 只信回环来源的 XFF 最后一跳；active 10 分钟节流；PG `access_events` UPSERT 一天一行 / 无 PG 退化 jsonl；90 天清理；掩码 / 指纹 / UA 摘要 / 城市；聚合 + 确定性标记：转发 ≥5 网段、撞码同 IP 1h 失败 ≥10、体验差失败率 ≥30%）；`src/server/admin-console.js`（`/admin` 页 + `/api/admin/accounts`、`/api/admin/account/<t>/access|usage|failures`；每次看账号写 `admin_audit`）；server.js 只加挂钩（登录成功/失败、IPC、SSE、路由名单）；登录页加告知文案；schema 加两表。
- **门禁**：`scripts/verify-admin-console.js` 入 gate（A 段 15 条纯函数含伪造 XFF 忽略、B 段 20 条真起服务含学校接口无 IP 字段）35/0。发现并修：`/admin` 不在登录区名单被静态兜底截走。
- **上线后必做（H9）**：外网带伪造 `X-Forwarded-For: 1.2.3.4` 登录一次，控制台里记下的必须是真实出口 IP。
- 二期（日志打标 + 前端报错上报 + 复现包）、三期（真实失败簇进夜跑台账）未开工。
- **上线实况（2026-09-14 08:52，2b70556）**：服务器 `added 1 package`（ip2region 装上）；门禁全绿。H9：带伪造 `X-Forwarded-For: 1.2.3.4` 登录 → 明细记的是真实出口 59.33.60.179（广东省·中山市 电信），伪造值未出现，Caddy 追加最后一跳的假设成立。`/admin` 200；总览 19 个账号，管理员行 7 日 4315 次调用 ¥39.24、失败 8。**首条观察**：部署重启后 1 秒有一条 YK-BAGGIO 的 active 来自 207.174.5.75（科罗拉多）——很可能是老师浏览器走了海外代理（SSE 重连），待老师确认；这正是控制台要抓的"同账号多地"信号。
