---
name: release-checklist
description: 驭课 Web 版发版前检查清单。当用户说"发版"、"上线"、"部署新版本"、"release"或要求把新版本推到生产站时使用。按固化纪律逐项核对：门禁全绿→H15 重考判定→夜跑证据→文档口径→推送与部署（deploy.sh）→线上复查→回滚预案。任何一项不过，停下来报告，不许带病上线。
---

# release-checklist — Web 版发版前检查清单

> 2026-08-03 建立（原为桌面安装包清单）；**2026-09-29 桌面版删除（老师拍板）后改写为 Web 版**——不再打安装包、不再真机装机 smoke。
> 升级原则与部署流水线的唯一出处：`.claude/release-principles.md`（六条原则 + 流水线）；执行体：`scripts/deploy/deploy.sh`。本 skill 只把它们排成可逐项打勾的顺序，不新增规则。
> **铁律：清单任何一项不过 → 停下来报告用户，不许带病上线。**

## 第一步：本机门禁（全绿才继续）

在 **Git Bash** 里跑（PowerShell 的 `bash` 是 WSL 启动器，会让部分断言误报）：

```bash
npm run build:web && npm run verify:gate > gate.log 2>&1; echo EXIT=$? >> gate.log
```
- 只认 `gate.log` 末尾的 `EXIT=0`；`verify:ui-shell` / `verify:ui-seeded`（H16 网页真点）若打印 skipped 不算过；
- doc-consistency 黄线（CONTEXT.md >45 天）发版前必须清掉；
- `npm run verify:release`（四套核心 verify + Web 前端构建）可作快速自检，但它不含全量 gate，不能替代上面这一条。

## 第二步：H15 判定（模型/端点是否变过）

- 对比上一版发版记录（DECISIONS.md）与当前 `provider-config` / `.claude/autopilot/judge-endpoint.txt`：
  - **没变** → 跳过；
  - **变了** → 必须先完成 H15 三件套：全卷重考三数不劣化 + `node scripts/e2e/verify-l3-judge.js` 6/6 + prompt 复审。没做完不许发版。
- 升级级别按 release-principles 原则 1 定（补丁 / 功能 / 重大），写进提交信息。

## 第三步：生成质量近况（夜跑证据）

- 读晨报（`/yuke/morning` 或 `.claude/autopilot/gap-ledger-auto.md`）近 3 次运行：
  - 无 stable 交付级缺陷；质量类 block=0（judge JSON 解析失败类 infra 噪音单列，不算）；
  - 若本版包含 prompt/管线改动 → 确认对应实验已按 prompt-experiment 纪律裁决"采纳"并落盘。

## 第三步·补：评测成绩单（2026-10-05 起，`yuke-evals` skill 第四节）

- [ ] 本版动过 prompt / 生成规则 / 模型端点 → 跑评测全卷（训练题 + 留出题，每题 3 次），`report.js --save <版本号> --compare <上一版成绩单>`；
- [ ] 留出题交付合格率不低于上一版减去「重复波动」；低了就停下来报告，不发；
- [ ] 成绩单已入库 `scripts/evals/scorecards/<版本号>.{json,md}`（下一版的参考系）。
- 只改界面 / 导出 / 运维、没动生成链路的版本可以不跑全卷，但要在发版记录里写明「未动生成链路，沿用上一版成绩单」。

## 第四步：文档与版本口径

- [ ] `package.json` version 已 bump（版本唯一来源，界面经 `__APP_VERSION__` 跟随）；
- [ ] README.md「当前版本」行、CLAUDE.md 头部 + 版本快讯同步；
- [ ] CONTEXT.md 快照重写为发版日状态（原则 6：一句人话的更新说明）；
- [ ] `npm run verify:docs` 全绿（四处版本一致 + 生成地图 `--check` 无漂移）；
- [ ] DECISIONS.md 落一条发版记录（版本号 / 日期 / 主要变更 / 已知挂账 / 回滚提交号）。

## 第五步：推送与部署（按 release-principles 第三节）

- [ ] 老师明确同意推送与部署（commit / push / 部署都要老师点头）；
- [ ] 避开教学时段（原则 3）：例行更新放夜间；白天只做老师知情的紧急热修；
- [ ] 触发 `scripts/deploy/deploy.sh`（服务器上 `bash /opt/yuke/app/scripts/deploy/deploy.sh`，或管理端点 `POST /yuke/api/admin/deploy`）。它依次：备份数据（+ Postgres dump）→ `git pull --ff-only` → `npm install --ignore-scripts` → `npm run build:web` → 快速门禁（web / render / db-async / db-parity，钉死进程内 pglite）→ 绿才重启 yuke-web（与 yuke-worker）→ healthz 复查 → 写 `deploy-state.json`。
- ⚠ 服务器 npm 永远 `--ignore-scripts`（见 release-principles 第三节末）。

## 第六步：线上复查（H9：门禁绿 ≠ 线上好）

- [ ] 读部署日志（`/opt/yuke/data/deploy.log` 或 `GET /yuke/api/admin/deploy/log`）确认"✓ 上线成功"；
- [ ] 外网 `curl https://<站点>/yuke/healthz`：`ok:true` 且 `commit` 是本次提交；
- [ ] 浏览器用演示邀请码登录，走一遍本版改动涉及的页面（界面改动以 H16 网页真点门禁为准，人眼只做补充）；
- [ ] 老师侧真实测试由老师自己做，问题走反馈表。

## 第七步：回滚预案（原则 5）

- healthz 不通或线上出现阻断级问题 → `bash /opt/yuke/app/scripts/deploy/deploy.sh --rollback`（回到 `deploy-state.json` 记录的上一版提交）；
- 回滚后同样 healthz 复查，并在 DECISIONS.md 记录原因。

## 收尾

- git tag 版本号；
- DECISIONS.md 发版条目补齐部署时间与 healthz commit；
- 把本次发版暴露的新问题写进 `.claude/notes/`（一次性）或 `.claude/candidates/`（重复出现）。
