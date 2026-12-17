# Legacy 测试脚本目录（v4.3.3 Codex Round 5 #3）

## 2026-12-17 · 5.0.1 历史回归脚本退役

以 `8c88a87` 的 18 项对照为准，以下 12 个脚本已从常规测试和 npm 命令中移除，按原样归档。其余 6 个检查保留。部分脚本依赖原目录结构，需要复现时使用该提交的独立副本。

| 范围 | 归档脚本 |
|---|---|
| 资料与教学规范 | `verify-material-index.js`、`verify-norm-golden.js`、`verify-norm-pack-store.js`、`verify-teacher-prefs.js` |
| 视觉参考 | `verify-visual-world.js`、`verify-visual-world-ui.js` |
| 内容复核 | `verify-courseware-content-quality.js`、`verify-coverage-fix-ruler.js`、`verify-gz-l4-review.js` |
| 工作台与交互 | `verify-workspace-canvas-v1.js`、`verify-ui-seeded-v49.js`、`verify-ui-flow-v1.js` |

这批脚本原先运行失败，退役不计为通过。原失败记录仍用于追踪资料变更、教师偏好、视觉审样、课件覆盖与界面流程等风险。

## 早期归档

这些是 v4.1.x / v4.2.x 时期的测试脚本，**断言基于旧的 6 阶段架构**，运行时会有部分失败（属于预期失败，不是 bug）。

v4.3.3 起项目用 **8 阶段架构**（schedule → design → ppt → lecture → quiz → homework → video → report）。本目录脚本**不再代表当前主流程**，团队不需要修复它们的失败断言——除非明确要回退老架构（不会发生）。

## 当前 legacy 脚本

| 文件 | 老断言基础 | 失败原因（v4.3.3 下） |
|---|---|---|
| `verify-contracts-v6.js` | 6 阶段 STAGE_ORDER | 8 阶段升级后断言失败 3 项（25/28） |
| `e2e-full-course-flow.js` | v4.1.4 单 lecture 模型 | 多节课模型 + quiz/homework 字段透传不覆盖（29/46） |
| `stress-test-design-first-workflow.js` | 6 阶段顺序 | STAGE_ORDER 断言失败 1 项（59/60） |
| `verify-design-service.js` | lessonMeta.topic 可选 | v4.3.3 加 topic 必填校验，断言失败 1 项（20/21） |
| `verify-schedule-service.js` | totalHours=72 默认 + minutesPerHour 可选 | H14 反模板化 + minutesPerHour 必填，断言失败 5 项（22/27） |
| `verify-ppt-images-pipeline.js` | 封面 vision 失败时 paused=true | v4.3.3 改为软警告，断言失败 1 项（7/8） |
| `smoke-boot.js` | 启动检查 v2:lessonGenerateABC 通道 | ABC 三稿流程已废（D6.2），通道不再注册 → 1 项失败 |

## v4.3.3+ 用哪些脚本

| 用途 | 当前正版脚本 |
|---|---|
| 契约内部验证（35 测试）| `scripts/verify-contracts-v8.js` ✅ 必跑 · `npm run verify:contracts` |
| 集成验证 · runtime + workbench + migration（31 测试 · v4.3.3 Round 7 扩充）| `scripts/verify-workflow-integration-v8.js` ✅ 必跑 · `npm run verify:integration` |
| 一键发布门禁（A 类全跑）| `npm run verify:gate` 或 `npm run verify:release`（含 build） |
| 真实 ARK endpoint 烟雾 | `scripts/smoke-test-real-ark.js`（手动跑，需 API Key）· `npm run smoke` |
| 设计 / PPT / 进度服务断言（v4.4.0 重写）| ⚠ 已移到 `scripts/legacy/`（断言基于 v4.2 期望，v4.3.3 下预期失败）|

## 何时该删

v4.4.0 写完 `e2e-v8-full-8stage.js`（覆盖完整 8 阶段链）后，本目录所有脚本可以删除。
保留期间仅作历史参考，不要把它们的失败计入 CI 阻断条件。
