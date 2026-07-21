---
name: audit-morning-report
description: 审核驭课夜跑晨报。当用户说"审核晨报"、"递交晨报"、"今天的晨报"或要求查看夜跑/自考结果时使用。按固化纪律读取晨报+台账+run明细，区分稳定缺陷/机制信号/观察项，给出立项建议。
---

# audit-morning-report — 晨报审核固化流程

> 依据：.claude/autopilot/ 评测体系 + DECISIONS.md 已落盘纪律。本 skill 只固化流程，不新增规则。

## 第一步：取数（全部读最新，禁止凭记忆）

1. 读 `.claude/autopilot/晨报-最新.md`（正文递交给用户）；
2. 读 `.claude/autopilot/gap-ledger-auto.md` 的「近期运行」段（趋势）；
3. 读 `gap-runs/` 最新 run JSON，提取：
   - 三数：空心重试（findings 中含"重试"）/ L3 挂项（code 以 `l3:` 开头）/ block（level==='block'）；
   - `judge.endpointId` 与 `judge.kinWithGenerator`（评审端点标记）。

## 第二步：心跳检查

- 对比当前日期与晨报日期：**今天的运行缺失**（机器 12:30 未开机且 StartWhenAvailable 没补上）→ 主动补跑 `npm run autopilot:nightly`（后台，约 8 分钟），跑完再递交真·今日晨报。
- 台账出现同日两次运行 = 计划任务补跑与手动补跑相撞，无害，说明即可。

## 第三步：分级判读（纪律不可变通）

| 类别 | 判据 | 动作 |
|---|---|---|
| 🔴 稳定缺陷 | 同 stage+code 连续 2 次运行复现 | **建议立项**——修复走 prompt-experiment skill 流程 |
| 🔁 机制信号 | 防线触发且重试救活（console 重试类）| 非交付缺陷；作为 prompt 优化轮对照素材记录 |
| 👁 观察中 | 首现 | **不立项**，明晚同卷自动复核；单次罚单不足为凭（L3 judge 有随机性）|
| 拒答题 B1-B3 | 期望=拒绝 | 拒了才是对；"通过"指正确拒答 |

## 第四步：仪器状态核查（2026-07-21 起新增）

- run JSON 的 `judge.kinWithGenerator` 应为 `false`（DeepSeek-V4-pro 独立判官）。若为 `true` → `.claude/autopilot/judge-endpoint.txt` 丢失或失效，**当日 L3 读数标记为同源判定**，并提醒修复。
- **新基线期**（约 2026-07-28 前）：L3 挂项数与 07-21 之前不可直接比——新判官更严，读数上升 ≠ 生成质量回退。判读时必须区分"仪器更准"与"真变差"（看挂项内容是否为旧判官盲区类型，如锚定/样例渗漏）。

## 第五步：输出格式

1. **晨报原文要点**（表格：场景通过/差距总数/评审端点）；
2. **判读**：健康面一句话 + 每条差距的分级归属 + 与昨日趋势；
3. **行动建议**：立项清单（仅 stable）/ 待复核清单（observing）/ 无需行动；
4. 禁用总结性大词（"全部正常/完美/已就绪"）——说"哪些考了、哪些没考到、还可能在哪翻车"。

## 关联

- 立项修复 → 调用 `prompt-experiment` skill；
- 更换模型/端点相关判读 → 对照 H15（.claude/hard-constraints.md）。
