# gap-ledger-auto.md — 差距引擎夜跑·自动台账

> **机器生成，请勿手改**（每晚由 `scripts/autopilot/gap-engine.js` 重写）。
> 人工分析与修复决策记在 [`gap-ledger.md`](gap-ledger.md)。
> 最近运行：2026-08-25T19:30:02.244Z · 历史 14 次 · 稳定性规则：同 stage+code 连续 2 次运行出现 = stable

## 本次 8 场景状态

| 场景 | schedule | design | ppt | lecture | quiz | homework | video | report | B1 | B2 | B3 | C2 | E1 | E2 | E3 | E4 | E5 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 状态 | ⏭ | ✅ | 💥 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | 💥 | — | — | — |

## 本次差距（block/warn，info 不列）

| 稳定性 | 场景 | code | 级别 | 详情 |
|---|---|---|---|---|
| 🔴 stable | ppt | `console:[trace] 记录失败（不影响生成）： Cannot read properties of u` | warn | [trace] 记录失败（不影响生成）： Cannot read properties of undefined (reading 'getPath') |
| 🔴 stable | ppt | `stage-error` | block | Expected ',' or ']' after array element in JSON at position 824 (line 30 column 6) |
| 👁 observing | E2 | `stage-error` | block | 第 1 节还没有已确认的 PPT 课件骨架——讲稿必须按课件页序逐页展开，否则老师无法照着课件讲。请先到「课件内容」阶段生成并确认第 1 节课件；若课件其实已存在，请检查本节的「节次」数字是否填对（节次错位会导致配不上对应课件）。 |
| 👁 observing | lecture | `l2:validator` | block | lecture_final · finalScript 缺"教师讲述"标记 |

## 近期运行

- 2026-08-25T19:30:02.244Z · 差距 4 条 · 场景 9/8 ok
- 2026-08-24T19:30:02.455Z · 差距 2 条 · 场景 10/8 ok
- 2026-08-23T19:30:02.059Z · 差距 1 条 · 场景 10/8 ok
- 2026-08-04T04:30:01.493Z · 差距 1 条 · 场景 10/8 ok
- 2026-08-03T23:15:02.929Z · 差距 2 条 · 场景 11/8 ok
- 2026-08-03T22:59:57.935Z · 差距 3 条 · 场景 10/8 ok
- 2026-08-03T22:52:19.024Z · 差距 0 条 · 场景 11/8 ok
