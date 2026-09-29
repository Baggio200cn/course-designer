# 项目上下文（2026-09-07 · v4.8.0 · Web 生产版 · 第二轮四批落地并发版 · 真点门禁两道）

> 本文件是**当前阶段快照**，每次会话开始必读。
> 历史阶段见 `.claude/phases/`、`.claude/archive/`（DECISIONS 归档 2026-07-10..08-28 共五段）。
> 上一次快照 2026-09-04（v4.7.0 末期）。

## 🎯 当前版本与阶段

| 项 | 状态 |
|---|---|
| 当前版本 | **v4.8.0**（2026-09-07 发版），生产形态已是 **Web 版**（2026-08-24 上线 https://115.190.155.2/yuke/），**Web 版是唯一形态**——桌面版 2026-09-29 老师拍板删除（分批：第 1 批文件级、第 2 批 index.js 精简 + 隐藏广播窗口 + Web 启动硬化门禁、第 3 批卸载 electron / electron-builder + 宿主适配层 `src/main/host/electron.js` 已落地） |
| 工作流 | 8 阶段：schedule → design → ppt → lecture → quiz → homework → video → report；每阶段四段式 |
| 运行时 | Web 单运行时：`src/server/{server,context,electron-shim,browser-shim}.js` 承载 `src/main` 的全部 IPC handler（业务代码经 electron-shim 复用；实测计数见生成的 `.claude/ipc-map.md`）；多租户数据根 `/opt/yuke/data` 在代码目录之外 |
| 质量体系 | `verify:gate` 11 步全绿（canvas 819+ 断言 / integration / export-content / contracts / web / render / docs）；地图（ipc-map / verify-matrix / key-files）**改为脚本生成**，`--check` 串进 `verify:docs` |
| 部署 | `ssh yuke "bash /opt/yuke/app/scripts/deploy/deploy.sh"`（SSH 密钥已配，免密）；门禁绿才重启，`--rollback` 可回滚 |
| 当前主线 | **v4.8 第二轮优化**（方案 `.claude/notes/2026-09-06-v4.8-第二轮优化方案.md`）：① 三栏归位 ✅ → ② 失效传播 + 目标直达 ✅ → ③ ✅（基线文本待拍板）→ 原③ 版本证据/prompt 覆盖率/审核 gate/教材零命中回执 → ④ 导入替代/重试取消；**全部修完再一起部署**（含 F100） |

## 📌 2026-08-29 ~ 09-04 关键进展（详见 DECISIONS.md）

| 日期 | 事件 |
|---|---|
| 08-29 | 首门新课交付核查：完整性 / 22 项确定性质检 / 引用可溯源全过；课程级考核权重 7 处冲突统一（F91）；打包 27 份到桌面 |
| 08-29 | 长请求心跳保活（F86，微课 99–131s 被 NAT 掐断）+ 22 份重复产物去重；报告预览跳飞/大页保存（F87）；实施数据失焦即存（F88）；报告缺节次 + Web 版图片协议泄漏（F89）；`/report-live` 补 no-store（F90） |
| 08-29 | 展示页 yuke2006 换成真实课程数据 + 23 张 PowerPoint COM / LibreOffice 渲染的真实产物图；Caddy 加 `Cache-Control: no-store` |
| 08-29 | **安全**：公开手册截图泄露管理员账号与服务器路径（F95）、报告 HTML 附录 23 处绝对路径（F97）——全部脱敏；服务器密码曾回显在终端，已改用 SSH 密钥 |
| 09-03 | 无 ssh 运维：夜跑暂停、磁盘归因、每节成本模型、讲解稿部署（见 notes/） |
| 09-04 | 蒸馏：`course-agent-web-dev` skill 定稿；清三处知识库腐化（两份 DECISIONS 并存 / 三张地图与领土差 2.7 倍 / 入口页 194 行）；handler 头注释硬编码计数剥除；pre-commit 根目录检查升级为允许清单 |
| 09-06 | 学校端试用反馈 5 条 + Codex 审计 → v4.8 四项拍板（三栏归位 / 目标直达→导入替代 / 批次①②③④ / 修完一起部署）；F100 建课重复+备课空间锁死（起点集合六份副本）；**F101 第①批三栏归位落地**（外壳抽到 `v2/shell/`，真点门禁 `verify-ui-shell-v48` 入 gate）。**F102 第②批落地**（依赖图失效传播 + 目标直达·AI 自动铺路，`autopath.handlers` + `GoalPicker`）。**F103 第③批落地**（healthz commit / 平台基线咽喉注入 / 审核跳过知情确认 / 教材回执）。**F104 第④批落地**（课件导入替代生成 + withQualityRetry）。四批全部完成，待部署 |

## ⚠ 已知挂账（如实列出）

| 项 | 说明 |
|---|---|
| 讲稿第 2 节 / 课件第 1 节 | 权重表述含糊或疑似顺序记错——老师拍板忽略 |
| 报告 Word 版无图 | HTML / PDF 有图，Word 导出器不嵌图；评审要带图打印版用 PDF |
| 手册 3 张过时截图 | 报告页 / 批量面板 / 进度表（8-26 拍），需老师用演示账号重拍 |
| `_生成图片/_removed` | 709 张（430MB）已移入回收目录未物理删除；用几天确认后 `rm -rf` 释放 |
| 微课时长 | 4 份均 113s，全部超出 60–90s 目标（质检未拦，见 skill 附录） |
| V2App.jsx | 5662 行未拆（工程债） |
| 三期余项 | Context Pack / 老师偏好记忆 / 历史页图瘦身 |
