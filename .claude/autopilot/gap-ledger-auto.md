# gap-ledger-auto.md — 差距引擎夜跑·自动台账

> **机器生成，请勿手改**（每晚由 `scripts/autopilot/gap-engine.js` 重写）。
> 人工分析与修复决策记在 [`gap-ledger.md`](gap-ledger.md)。
> 最近运行：2026-07-06T17:06:53.904Z · 历史 8 次 · 稳定性规则：同 stage+code 连续 2 次运行出现 = stable

## 本次 8 场景状态

| 场景 | schedule | design | ppt | lecture | quiz | homework | video | report | B1 | B2 | B3 | C2 | E1 | E2 | E3 | E4 | E5 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 状态 | ⏭ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

## 本次差距（block/warn，info 不列）

| 稳定性 | 场景 | code | 级别 | 详情 |
|---|---|---|---|---|
| 🔴 stable | ppt | `console:[ppt-pipeline-v#] 第 # 页「·」空心（实质要点<#），升级指令重试 # 次` | warn | [ppt-pipeline-v2] 第 5 页「课程导入开启」空心（实质要点<2），升级指令重试 1 次 |
| 🔴 stable | E1 | `console:[ppt-pipeline-v#] ⚠ 教学设计缺五段法环节，已按现有素材生成（内容以目标/重难` | warn | [ppt-pipeline-v2] ⚠ 教学设计缺五段法环节，已按现有素材生成（内容以目标/重难点为锚） |
| 👁 observing | C2 | `console:[ppt-pipeline-v#] 第 # 页「·」空心（实质要点<#），升级指令重试 # 次` | warn | [ppt-pipeline-v2] 第 9 页「巩固实操成果」空心（实质要点<2），升级指令重试 1 次 |
| 👁 observing | C2 | `l2:page-count-out-of-range` | warn | C2 · 总页数 15 越界（2 学时应 12-14 页）：偏多=注水拆页，建议重生成大纲 |
| 👁 observing | E4 | `console:[ppt-pipeline-v#] 第 # 页「·」空心（实质要点<#），升级指令重试 # 次` | warn | [ppt-pipeline-v2] 第 10 页「进行互查反馈」空心（实质要点<2），升级指令重试 1 次 |
| 👁 observing | lecture | `l2:validator` | block | lecture_final · finalScript 缺"教师讲述"标记 |

## 近期运行

- 2026-07-06T17:06:53.904Z · 差距 12 条 · 场景 16/8 ok
- 2026-07-06T16:13:32.006Z · 差距 4 条 · 场景 11/8 ok
- 2026-07-06T15:06:41.625Z · 差距 8 条 · 场景 11/8 ok
- 2026-07-06T14:28:26.083Z · 差距 2 条 · 场景 10/8 ok
- 2026-07-05T22:52:41.852Z · 差距 3 条 · 场景 10/8 ok
- 2026-07-05T21:31:14.603Z · 差距 3 条 · 场景 7/8 ok
- 2026-07-05T17:13:58.045Z · 差距 2 条 · 场景 7/8 ok
