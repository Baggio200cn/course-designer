# 驭课发版与升级原则（Web 版）

> 2026-08-24 经 Baggio 拍板生效（原话「升级原则草案六条,同意」）。
> 执行体：`scripts/deploy/deploy.sh`（一键部署）+ `POST /yuke/api/admin/deploy`（Claude 可触发）。
> 本文件管 **Web 生产站** 的升级（桌面版已于 2026-09-29 删除，Web 是唯一形态）；逐项打勾的发版顺序见 `.claude/skills/release-checklist/SKILL.md`，模型/端点变更另受 H15 约束。

## 一、六条原则

| # | 原则 | 执行落点 |
|---|---|---|
| 1 | **升级分三级**：补丁（修 bug，随时发）/ 功能（新能力，攒批发）/ 重大（动 prompt、模型、端点、架构 → 必须走 H15 全卷重考） | 提交信息写清级别；重大级发版前跑 eval 考卷三数不劣化 |
| 2 | **门禁绿是底线**：verify 不过，部署自动终止，**旧版继续服务**，绝不带病上线 | deploy.sh 第 5 步：verify-web-server / verify-render-shim / verify-db-async / verify-db-pg-parity 任一红 → 不重启 |
| 3 | **避开教学时段**：自动/例行部署放夜间窗口；白天只允许老师知情的紧急热修（重启约 10 秒，会打断正在生成中的请求） | 例行更新随夜跑窗口；紧急热修由 Claude 经管理端点触发并告知老师 |
| 4 | **数据永远向前兼容**：迁移脚本幂等；每次部署前自动打包备份数据目录（保留最近 3 份） | deploy.sh 第 1 步自动 tar；migrations runner 已有幂等纪律 |
| 5 | **凡升级必可回滚**：记录上一版提交号；回滚 = 一条命令 | deploy-state.json 记 prev/new；`bash deploy.sh --rollback` |
| 6 | **老师能读懂的更新说明**：每次发版一句人话进 CONTEXT「版本快讯」 | 发版时同步更新 CONTEXT.md |

## 二、夜跑自动检测的理论基础（四根柱子）

> 2026-08-24 与 Baggio 讨论后重新定义。前三根是既有体系的正名，第四根是 Web 化新增。

1. **回归棘轮**——每个人工发现的 bug 必转为永久断言，只进不退（verify:gate 的每条断言都是棘轮齿）。
2. **统计过程控制（SPC）**——AI 生成是随机过程，夜跑是每日抽检。晨报分诊对应质量管理术语：
   **稳定缺陷 = 特因变异**（连续 ≥2 晚同一 🔴 才立项修），**观察项 = 共因变异**（过程固有波动，记录不追）。
   单晚波动不立项——这是防止"追噪声"浪费开发力的纪律。
3. **仪器校准**——评分卡是 AI 当裁判，裁判会漂：校准集冻结（scripts/e2e/fixtures/）、换裁判/换端点必重校（H15）。
4. **双轨监控**（Web 化新增）——借鉴网站运维成熟实践：
   - **合成监控**：夜跑机器人考生（YK-NIGHTLY）每天 03:30 走**真实 HTTP 生产路径**做生成——不是本机 shim，客户走哪条路它走哪条路（H9 精神的终极形态）；
   - **真实用户监控**：白天老师们的每次真实使用（usage.jsonl 用量、服务错误日志）都是免费测试数据。
   两轨在晨报合流：夜跑主动找病，白天数据被动报病。

## 三、部署流水线（现状）

```
Claude 修完代码 → verify:gate 全绿 → git push
  → POST /yuke/api/admin/deploy（Claude 自己触发，或老师在服务器跑 deploy.sh）
    → 备份数据 → git pull → npm install --ignore-scripts → 服务器端构建前端
    → 快速门禁（verify-web-server / verify-render-shim / verify-db-async / verify-db-pg-parity，进程内 pglite）
    → 绿：重启 + healthz 复查 + 记录版本对 → 红：旧版继续跑，日志留痕
  → Claude 经 GET /api/admin/deploy/log 确认结果，经外网 curl 复验
```

服务器 npm 的铁则：**永远 `--ignore-scripts`**——onnxruntime / electron 的装后脚本要访问
GitHub 下二进制，国内必挂且失败会让 npm 回滚删光 node_modules（2026-08-24 三次"凭空消失"的血案）。
代价：抠图功能 Web 端暂不可用（依赖 onnxruntime GPU 附加包，本就非必需）。

## 四、待办升级（按原则排期）

- 自动轮询部署（cron 每 5 分钟对比远程 main → 夜间窗口自动 deploy.sh）——等本轮实测稳定后再开，
  实测期间保持"Claude 触发式"部署，人盯着更稳。
- 桌面版 autoUpdater 不做——桌面版已于 2026-09-29 按老师拍板删除，Web 是唯一形态。
