# gap-ledger-auto.md — 差距引擎夜跑·自动台账

> **机器生成，请勿手改**（每晚由 `scripts/autopilot/gap-engine.js` 重写）。
> 人工分析与修复决策记在 [`gap-ledger.md`](gap-ledger.md)。
> 最近运行：2026-09-12T19:30:01.717Z · 历史 14 次 · 稳定性规则：同 stage+code 连续 2 次运行出现 = stable

## 本次 8 场景状态

| 场景 | schedule | design | ppt | lecture | quiz | homework | video | report | B1 | B2 | B3 | C2 | E1 | E2 | E3 | E4 | E5 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 状态 | ⏭ | ✅ | 💥 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 💥 | ✅ | ✅ | ✅ |

## 本次差距（block/warn，info 不列）

| 稳定性 | 场景 | code | 级别 | 详情 |
|---|---|---|---|---|
| 🔴 stable | ppt | `console:[trace] 记录失败（不影响生成）： Cannot read properties of u` | warn | [trace] 记录失败（不影响生成）： Cannot read properties of undefined (reading 'getPath') |
| 🔴 stable | ppt | `stage-error` | block | judge 回复中未找到 JSON |
| 🔴 stable | report | `console:[v#:generateReport] dossier 构建失败(不阻断)：The "path"` | warn | [v2:generateReport] dossier 构建失败(不阻断)：The "path" argument must be of type string. Received an instance of Promise |
| 🔴 stable | E5 | `console:[quiz.service] ⚠ # 道题的 sourcePageNumber 不在 PPT 页` | warn | [quiz.service] ⚠ 1 道题的 sourcePageNumber 不在 PPT 页范围内（valid: 1,2,3,4,5） |
| 🔴 stable | video | `l2:validator` | block | video_prompt · storyboard 总时长 90 秒与 durationSec 120 偏离超 24 秒 |
| 👁 observing | C2 | `l3:J-P8` | warn | P11 课后作业仅写‘完成课后学习档案完善作业’，未说明提交方式与要求，作业可执行性不足｜补全作业的提交途径与形式（如：上传至学习通，命名规则等） |
| 👁 observing | E2 | `stage-error` | block | 第 1 节还没有已确认的 PPT 课件骨架——讲稿必须按课件页序逐页展开，否则老师无法照着课件讲。请先到「课件内容」阶段生成并确认第 1 节课件；若课件其实已存在，请检查本节的「节次」数字是否填对（节次错位会导致配不上对应课件）。 |

## 近期运行

- 2026-09-12T19:30:01.717Z · 差距 7 条 · 场景 14/8 ok
- 2026-09-11T19:30:01.671Z · 差距 5 条 · 场景 10/8 ok
- 2026-09-10T19:30:01.669Z · 差距 4 条 · 场景 10/8 ok
- 2026-09-08T19:30:01.738Z · 差距 5 条 · 场景 9/8 ok
- 2026-09-07T19:30:01.732Z · 差距 4 条 · 场景 10/8 ok
- 2026-09-06T19:30:01.678Z · 差距 4 条 · 场景 9/8 ok
- 2026-09-06T03:30:34.428Z · 差距 8 条 · 场景 13/8 ok
