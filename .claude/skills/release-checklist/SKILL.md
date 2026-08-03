---
name: release-checklist
description: 驭课发版前检查清单。当用户说"打包"、"出安装包"、"发版"、"release"或要求给老师出新版本时使用。按固化纪律逐项核对：门禁全绿→H15 重考判定→文档口径→版本号→打包→真机 smoke→交付物清单。任何一项不过，停下来报告，不许带病打包。
---

# release-checklist — 发版前检查清单（2026-08-03 建立，兑现 7-21 挂账）

> 依据：DECISIONS.md 已落盘纪律（H7/H9/H15/MSIX 双世界/白屏防御）。本 skill 只固化流程，不新增规则。
> **铁律：清单任何一项不过 → 停下来报告用户，不许带病打包。**

## 第一步：代码质量门禁（全绿才继续）

```bash
npm run verify:gate
```
- 含 contracts / workflow-integration / migrations / export-content / hours / boot-hardening / home-progress / **doc-consistency**；
- doc-consistency 黄线（CONTEXT.md >45 天）发版前必须清掉——发版时快照必须是新的。

## 第二步：H15 判定（模型/端点是否变过）

- 对比上一版发版记录（DECISIONS.md）与当前 `provider-config` / `judge-endpoint.txt`：
  - **没变** → 跳过；
  - **变了** → 必须先完成 H15 三件套：全卷重考三数不劣化 + `node scripts/e2e/verify-l3-judge.js` 6/6 + prompt 复审。没做完不许发版。

## 第三步：生成质量近况（夜跑证据）

- 读 `.claude/autopilot/gap-ledger-auto.md` 近 3 次运行：
  - 无 stable 交付级缺陷；质量类 block=0（judge JSON 解析失败类 infra 噪音单列，不算）；
  - 若发版包含 prompt/管线改动 → 确认对应实验已按 prompt-experiment 纪律裁决"采纳"并落盘。

## 第四步：文档与版本口径（发版最容易漂的地方）

- [ ] `package.json` version 已 bump；
- [ ] README.md「当前版本/当前安装包」行更新（版本号 + 打包日期 + 体积待打包后回填）；
- [ ] CLAUDE.md 头部 + 版本快讯同步；
- [ ] CONTEXT.md 快照重写为发版日状态；
- [ ] `node scripts/verify-doc-consistency.js` 重跑全绿（四处版本一致是它的断言①）；
- [ ] DECISIONS.md 落一条发版记录（版本号/日期/主要变更/已知挂账）。

## 第五步：打包

```bash
npm run dist
```
- 产物：`dist/驭课Agent-v<版本>-setup.exe`；
- 打包机必须是当前开发机（node_modules 原生依赖 sharp/sqlite 平台绑定）；
- ⚠ `verify:release` 脚本 = 四个 verify + build，可作替代入口，但它不含 doc-consistency——第一步已覆盖。

## 第六步：真机 smoke（H9：mock 过 ≠ 就绪）

安装包在**干净路径**实测（教训：v4.5.1 白屏 = 旧 userData 缓存损坏才暴露）：

- [ ] 双击安装 → 首启不白屏（disableHardwareAcceleration 防御在位）；
- [ ] 二次启动正常（单实例锁：二启秒退聚焦已开窗口）；
- [ ] 新建笔记本 → 8 阶段卡可见、解锁链正确；
- [ ] 配 API key 后任选一阶段真实生成一次（真实 API 路径通）；
- [ ] 已有旧版数据的机器：升级安装后旧课程可见（migrations 生效）。
- ⚠ **MSIX 双世界**：在 Claude 内启动的实例读的是影子 AppData——真机验证必须**用户亲手双击**或 schtasks 无包身份启动，Claude 自己启动的实例不算数。

## 第七步：交付物清单（给老师的包裹）

- [ ] 安装包 exe（回填 README 体积）；
- [ ] 《安装说明》docx 版本号同步（桌面"驭课复盘-专利申请基础材料搜集/驭课Agent-v<版本>-安装说明.docx"为上版模板）;
- [ ] 升级注意事项一句话（是否需卸载旧版/数据是否自动迁移）；
- [ ] 新反馈表（若本版有行为变化，反馈表题目对准变化点——如双档化后加"10 页精讲档是否够用"）。

## 收尾

- git tag 版本号 + commit 发版记录；
- DECISIONS.md 发版条目补齐安装包体积/打包时间；
- 把本次发版暴露的新问题写进 `.claude/notes/`（一次性）或 candidates/（重复出现）。
