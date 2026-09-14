# 2026-09-13 · 平台管理员「账号控制台」设计（IP / tokens / bug 按账号看）

> 状态：**一期已落地（2026-09-14，verify-admin-console 35/0）**；第六节四问老师已拍板：90 天 / 遮最后一段 / 学校不可见 / 一期显示城市（ip2region 离线库，数据可放服务器 DATA/geo/）。二期、三期未开工。
> 需求原话：管理员身份可以查看服务器端各个测试账号的使用情况，譬如 IP 地址、tokens 消耗、日志反馈的 bug 情况。

## 一、现状摸底（读代码确认）

| 想看的 | 现状 | 证据位置 | 要做的 |
|---|---|---|---|
| IP | **完全没记**。Node 在 Caddy 反代后（来源恒为 127.0.0.1），代码未读任何转发头；登录 = 签名 cookie，`/api/login` 不落库，无登录/活跃事件 | server.js `/api/login`；grep remoteAddress / x-forwarded-for 为空 | 新采 |
| tokens / 花费 | 已有两本账：每账号 `users/<id>/usage.jsonl`（at/cny/tokensIn/tokensOut/kind/channel/notebookId/lessonNumber）；学校 Credit 在 PG `credit_ledger`；`/api/admin/invites` 已有 usedCNY | context.js recordUsage；schema.sql credit_ledger | 汇总 |
| 生成失败 | PG `jobs` 表按 tenant 记 status=failed / error / attempt / scope；trace.jsonl 有 ok=false + failClass | schema.sql jobs；trace.js classifyFailure | 汇总 |
| 服务日志里的 bug | journal 行**不带账号标识**（仅 [school]/[credit]/[admin/nightly] 4 处手写） | grep console.*userId | 打标 |
| 浏览器报错 | **不上报**（bridgeScript / renderer 无 onerror / unhandledrejection 上报） | grep 为空 | 新采 |

可复用的地基：
- Worker 跑单已在 `jobAls.run({id, tenant, channel})` + `ctx.runAs` 里 → 日志可自动带账号与单号。
- 学校管理员页 `/school`：server.js 里 `SCHOOL_HTML` 常量直出 + `/api/school/*` JSON + 角色闸 → 平台控制台照这个模式，但**放新文件**（server.js 已 999 行，是热点）。
- 保留期清理：`jobStore.pruneEvents` 每小时 DELETE 的写法 → 新表同样清。
- 账号模型：一个账号（tenant）可挂多个邀请码（`accountIdOf`）；学校管理员 role=school_admin；平台管理员 = `ADMIN_CODES`。

## 二、采集层（三件新东西，都要薄）

### 2.1 访问记录 `access_events`（PG）

```sql
CREATE TABLE IF NOT EXISTS access_events (
  tenant   text NOT NULL DEFAULT '',   -- 登录失败时为空串
  code     text NOT NULL DEFAULT '',   -- 用的哪个邀请码（一个账号多码时区分）
  kind     text NOT NULL,              -- login | login_failed | active
  ip       text NOT NULL,
  ua       text,                       -- User-Agent 前 200 字
  day      date NOT NULL DEFAULT current_date,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at  timestamptz NOT NULL DEFAULT now(),
  hits     int NOT NULL DEFAULT 1,
  PRIMARY KEY (kind, tenant, code, ip, day)
);
CREATE INDEX IF NOT EXISTS access_events_tenant ON access_events (tenant, last_at DESC);
CREATE INDEX IF NOT EXISTS access_events_ip ON access_events (ip, last_at DESC);
```

- **一天一行**：UPSERT 更新 last_at / hits，表规模有界。
- **节流**：内存 Map `tenant|ip` 10 分钟内只写一次；fire-and-forget，不阻塞请求，写失败只 warn。
- 挂点：`/api/login`（成功 login、失败 login_failed）、`/api/ipc/*`、`/api/events`（SSE 打开）。
- **取 IP 规则**：只有来源是 127.0.0.1 / ::1（本机 Caddy）才信 `X-Forwarded-For`，取**最后一跳**；否则用 remoteAddress。**上线前必须在服务器实测**：外网带伪造 `X-Forwarded-For: 1.2.3.4` 请求一次，确认记下的是真实出口 IP。
- 保留 **90 天**（待拍板），每小时清理。

### 2.2 日志打标

- 网页进程与 Worker 启动时给 `console.log/warn/error` 包一层：ALS 里有账号就加前缀 `[t:<8位指纹> j:<单号>]`。
- **指纹 = sha1(tenant) 前 8 位，不写邀请码原文**——邀请码就是登录凭证，写进 journal 等于扩大凭证暴露面（F95 手册截图泄露管理员账号的教训）。控制台负责指纹 ↔ 账号反查。
- 控制台按指纹从 journalctl 过滤（复用 `/api/admin/logs` 的白名单读法，不开放任意命令）。

### 2.3 前端报错上报 `client_errors`（PG）

```sql
CREATE TABLE IF NOT EXISTS client_errors (
  id bigserial PRIMARY KEY, tenant text NOT NULL, code text, ip text, ua text,
  page text, stage text, message text, stack text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_errors_tenant ON client_errors (tenant, created_at DESC);
```

- bridgeScript 挂 `window.onerror` + `unhandledrejection`：同一 message 60 秒去重，每账号每分钟 ≤20 条，body ≤8KB。
- `POST /api/client-error`：已登录用户可调；stage 取当前阶段路由。保留 30 天。

## 三、汇总与接口（新文件 `src/server/admin-console.js`，server.js 只加挂钩）

| 接口 | 内容 |
|---|---|
| `GET /admin` | 控制台 HTML（ADMIN_CODES 闸，非管理员给 403 页） |
| `GET /api/admin/accounts?days=7` | 总览行（见第四节） |
| `GET /api/admin/account/:tenant/access` | 访问记录：日期 / IP / UA / 次数 / 登录失败 |
| `GET /api/admin/account/:tenant/usage?days=30` | 按天 × 环节：调用 / tokens 入出 / ¥ / Credit |
| `GET /api/admin/account/:tenant/failures` | jobs failed + trace failed，按 failClass × channel 聚类 |
| `GET /api/admin/account/:tenant/client-errors` | 前端报错，按 message 聚类 |
| `GET /api/admin/account/:tenant/logs?since=` | 带该账号指纹的 journal 行 |
| `GET /api/admin/repro/:jobId` | 复现包：job payload + scope + error + 同租户 trace 指纹 + 前后 2 分钟日志 |

- 每次调 `/api/admin/account/*` 与 `/api/admin/repro/*` 写一行 `admin_audit`（谁、看了哪个账号、看了什么、何时），保留 180 天。
- 学校管理员 `/api/school/*` **不加 IP**，维持现有 Credit 用量视图（学校侧不下发 ¥ 的既有决定不变）。

## 四、页面

**总览**（每账号一行）：账号（码默认遮中段 YK-AE••D4）· 学校 · 码数 · 最后活跃 · 最近 IP（遮最后一段）· 近 7 日调用 · tokens 入/出 · ¥ · 失败单 · 前端报错 · 状态 · 异常标记

**确定性异常标记（零 AI）**：
- 🟠 疑似转发：同一码 7 日内 ≥5 个不同 /24 网段
- 🔴 疑似撞码：同一 IP 1 小时内 login_failed ≥10
- 🟡 体验差：24 小时失败率 ≥30% 且 ≥5 次 → 优先回访

**详情**五栏：访问 · 用量 · 失败聚类（每条带「复现包」按钮）· 前端报错 · 日志

## 五、与夜跑接线（三期）

- 夜跑 B 段读前一日真实账号的 failures + client_errors 簇，按 `真人|channel|failClass` 进 nightly-ledger，同一套规则：连续 2 晚 = 稳定 → 进 fix-batch。
- 晨报 B 段加一行「真实账号失败簇 N 个、前端报错簇 M 个」。

## 六、待拍板（老师）

1. IP 保留期：建议 90 天
2. 列表 IP 默认遮最后一段：建议遮，详情页可见全
3. 学校管理员能否看本校老师 IP：建议不能
4. 第一版是否做城市定位（需离线 IP 库 = 新依赖，H8 须批准）：建议不做

## 七、合规与边界

- IP 属于个人信息：登录页加一行告知（记录什么 / 用途：账号安全与排障 / 保留期）；最小必要；管理员查看留痕。给学校签约前建议对方数据合规负责人过目。
- IP ≠ 人：校园网共享出口、移动网络变化 → 只用于发现异常，不用于认定个人。
- UA 不引解析库（H8），存原文 + 简单正则识别浏览器 / 系统。

## 八、分期与门禁

| 期 | 内容 | 估计 | 门禁 |
|---|---|---|---|
| 一 | access_events + 登录失败计数 + `/admin` 总览（用量 / 失败用现成数据）+ 告知文案 | ~1 工作日 | 新增 `scripts/verify-admin-console.js` 入 gate：A 段纯函数（节流 / XFF 只信本机 / 掩码 / 指纹 / 保留期）；B 段真起服务（两码多 IP 登录、总览行正确、非管理员 403、学校管理员看不到 IP）；服务器实测一次伪造 XFF |
| 二 | 日志打标 + 前端报错上报 + 详情页 + 复现包 + admin_audit | ~1 工作日 | 同脚本扩 B 段；bridgeScript 改动加跑 verify:ui-shell |
| 三 | 真实失败簇进夜跑台账 | ~半天 | nightly-ledger 合成输入推演 |

硬约束对照：H2 不涉及（HTTP 路由非 IPC）；H4 只加 verify；H8 不引新依赖；H9 B 段真起服务 + 服务器实测；server.js 热点只加挂钩不加逻辑。
