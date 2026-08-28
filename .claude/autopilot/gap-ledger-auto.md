# gap-ledger-auto.md — 差距引擎夜跑·自动台账

> **机器生成，请勿手改**（每晚由 `scripts/autopilot/gap-engine.js` 重写）。
> 人工分析与修复决策记在 [`gap-ledger.md`](gap-ledger.md)。
> 最近运行：2026-08-28T19:30:01.873Z · 历史 14 次 · 稳定性规则：同 stage+code 连续 2 次运行出现 = stable

## 本次 8 场景状态

| 场景 | schedule | design | ppt | lecture | quiz | homework | video | report | B1 | B2 | B3 | C2 | E1 | E2 | E3 | E4 | E5 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 状态 | ⏭ | ✅ | 💥 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — | — | — | ✅ |

## 本次差距（block/warn，info 不列）

| 稳定性 | 场景 | code | 级别 | 详情 |
|---|---|---|---|---|
| 🔴 stable | ppt | `console:[trace] 记录失败（不影响生成）： Cannot read properties of u` | warn | [trace] 记录失败（不影响生成）： Cannot read properties of undefined (reading 'getPath') |
| 🔴 stable | ppt | `stage-error` | block | judge 回复中未找到 JSON |
| 👁 observing | E5 | `console:[quiz.service] ⚠ # 道题的 sourcePageNumber 不在 PPT 页` | warn | [quiz.service] ⚠ 2 道题的 sourcePageNumber 不在 PPT 页范围内（valid: 1,2,3,4,5） |

## 近期运行

- 2026-08-28T19:30:01.873Z · 差距 3 条 · 场景 10/8 ok
- 2026-08-27T19:30:01.879Z · 差距 4 条 · 场景 10/8 ok
- 2026-08-26T19:30:01.681Z · 差距 2 条 · 场景 11/8 ok
- 2026-08-25T19:30:02.244Z · 差距 4 条 · 场景 9/8 ok
- 2026-08-24T19:30:02.455Z · 差距 2 条 · 场景 10/8 ok
- 2026-08-23T19:30:02.059Z · 差距 1 条 · 场景 10/8 ok
- 2026-08-04T04:30:01.493Z · 差距 1 条 · 场景 10/8 ok
