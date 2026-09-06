# gap-ledger-auto.md — 差距引擎夜跑·自动台账

> **机器生成，请勿手改**（每晚由 `scripts/autopilot/gap-engine.js` 重写）。
> 人工分析与修复决策记在 [`gap-ledger.md`](gap-ledger.md)。
> 最近运行：2026-09-06T03:30:34.428Z · 历史 14 次 · 稳定性规则：同 stage+code 连续 2 次运行出现 = stable

## 本次 8 场景状态

| 场景 | schedule | design | ppt | lecture | quiz | homework | video | report | B1 | B2 | B3 | C2 | E1 | E2 | E3 | E4 | E5 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 状态 | ⏭ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 💥 | 💥 | 💥 | ✅ | ✅ | ✅ |

## 本次差距（block/warn，info 不列）

| 稳定性 | 场景 | code | 级别 | 详情 |
|---|---|---|---|---|
| 🔴 stable | ppt | `console:[trace] 记录失败（不影响生成）： Cannot read properties of u` | warn | [trace] 记录失败（不影响生成）： Cannot read properties of undefined (reading 'getPath') |
| 🔴 stable | E5 | `console:[quiz.service] ⚠ # 道题的 sourcePageNumber 不在 PPT 页` | warn | [quiz.service] ⚠ 2 道题的 sourcePageNumber 不在 PPT 页范围内（valid: 1,2,3,4,5） |
| 🔴 stable | video | `l2:validator` | block | video_prompt · storyboard 总时长 85 秒与 durationSec 120 偏离超 24 秒 |
| 👁 observing | ppt | `console:[ppt-pipeline-v#] 第 # 页「·」空心（实质要点<#），升级指令重试 # 次` | warn | [ppt-pipeline-v2] 第 2 页「课程情境导入」空心（实质要点<2），升级指令重试 1 次 |
| 👁 observing | ppt | `l3:J-P8` | warn | P13 总结收束页预告“下节绘制个人能力图谱 1.0”，而元信息下一讲标题为“个人学习档案建立与能力图谱1.0绘制”，缺少“个人学习档案建立”，预告与给定标题不符，判挂｜修复方向:下节预告需完整包含下一讲标题“个人学习档案建立与能力图谱1.0绘制” |
| 👁 observing | C2 | `stage-error` | block | Expected ',' or ']' after array element in JSON at position 193 (line 9 column 6) |
| 👁 observing | E1 | `l2:overview-too-few` | block | E1 概览 · 概览页仅 3 个教学环节（<4），结构过薄 |
| 👁 observing | E2 | `stage-error` | block | 第 1 节还没有已确认的 PPT 课件骨架——讲稿必须按课件页序逐页展开，否则老师无法照着课件讲。请先到「课件内容」阶段生成并确认第 1 节课件；若课件其实已存在，请检查本节的「节次」数字是否填对（节次错位会导致配不上对应课件）。 |

## 近期运行

- 2026-09-06T03:30:34.428Z · 差距 8 条 · 场景 13/8 ok
- 2026-09-04T22:21:48.016Z · 差距 4 条 · 场景 10/8 ok
- 2026-09-03T19:30:01.714Z · 差距 2 条 · 场景 11/8 ok
- 2026-09-02T20:28:52.283Z · 差距 3 条 · 场景 10/8 ok
- 2026-09-02T01:43:25.363Z · 差距 7 条 · 场景 9/8 ok
- 2026-09-01T00:53:39.982Z · 差距 17 条 · 场景 4/8 ok
- 2026-08-29T19:30:02.283Z · 差距 9 条 · 场景 11/8 ok
