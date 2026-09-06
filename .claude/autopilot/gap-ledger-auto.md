# gap-ledger-auto.md — 差距引擎夜跑·自动台账

> **机器生成，请勿手改**（每晚由 `scripts/autopilot/gap-engine.js` 重写）。
> 人工分析与修复决策记在 [`gap-ledger.md`](gap-ledger.md)。
> 最近运行：2026-09-04T22:21:48.016Z · 历史 14 次 · 稳定性规则：同 stage+code 连续 2 次运行出现 = stable

## 本次 8 场景状态

| 场景 | schedule | design | ppt | lecture | quiz | homework | video | report | B1 | B2 | B3 | C2 | E1 | E2 | E3 | E4 | E5 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 状态 | ⏭ | ✅ | 💥 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — | — | — | ✅ |

## 本次差距（block/warn，info 不列）

| 稳定性 | 场景 | code | 级别 | 详情 |
|---|---|---|---|---|
| 🔴 stable | ppt | `console:[trace] 记录失败（不影响生成）： Cannot read properties of u` | warn | [trace] 记录失败（不影响生成）： Cannot read properties of undefined (reading 'getPath') |
| 🔴 stable | video | `l2:validator` | block | video_prompt · storyboard 总时长 85 秒与 durationSec 120 偏离超 24 秒 |
| 👁 observing | ppt | `stage-error` | block | judge 回复中未找到 JSON |
| 👁 observing | E5 | `console:[quiz.service] ⚠ # 道题的 sourcePageNumber 不在 PPT 页` | warn | [quiz.service] ⚠ 2 道题的 sourcePageNumber 不在 PPT 页范围内（valid: 1,2,3,4,5） |

## 近期运行

- 2026-09-04T22:21:48.016Z · 差距 4 条 · 场景 10/8 ok
- 2026-09-03T19:30:01.714Z · 差距 2 条 · 场景 11/8 ok
- 2026-09-02T20:28:52.283Z · 差距 3 条 · 场景 10/8 ok
- 2026-09-02T01:43:25.363Z · 差距 7 条 · 场景 9/8 ok
- 2026-09-01T00:53:39.982Z · 差距 17 条 · 场景 4/8 ok
- 2026-08-29T19:30:02.283Z · 差距 9 条 · 场景 11/8 ok
- 2026-08-28T19:30:01.873Z · 差距 3 条 · 场景 10/8 ok
