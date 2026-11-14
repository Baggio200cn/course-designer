# 验证矩阵（自动生成，勿手改）

> 生成：2026-11-13 · 由 `scripts/gen-knowledge-maps.js` 扫描 `package.json` 与 `scripts/` 产出。
> 原则：**修了什么 → 必须跑什么**。不确定就把改动范围告诉用户，让用户决定。门禁只加不删（H4）。

## 改了什么 → 跑什么

| 修改范围 | 必须运行 | 为什么 |
|---|---|---|
| src/server/*（server / context / shim） | `npm run verify:web` | 真实 spawn 服务：登录 / 隔离 / 401 / SSE / bridge |
| src/server/browser-shim.js / 任何出图相关 | `npm run verify:render` | 真开 chromium：SVG→PNG / 页图 / PDF / 并发闸 / 字体 |
| src/renderer/**（任何 UI） | `npm run build:web → npm run verify:ui-shell + npm run verify:ui-seeded` | H16：Playwright 网页真点 + elementFromPoint 命中测试，不是给 input.value 赋值（2026-09-29 拍板⑨，Electron verify:ui 已删） |
| src/main/v2/contracts.js（H1 只读） | `npm run verify:contracts` | 阶段链 / 解锁 / 主产物类型 |
| src/main/v2/quality.js / ontology.js | `npm run verify:gate` | 质检与不变量是全链路的，跑全门禁 |
| src/main/export/* | `npm run verify:export-content` | 导出内容非空壳 / 文件名与内容一致 |
| src/main/services/*.service.js | `npm run verify:integration` | 工作流集成 |
| prompts/*.md | `走 prompt-experiment skill（全卷重考 ≥2 轮）` | 改 prompt 不是改代码，读数不动的改动叫扰动 |
| AI endpoint / 模型 | `H15 重考：全卷 + L3 校准集` | 换仪器必须重新校准 |
| scripts/deploy/* | `ssh 到服务器跑 deploy.sh 看 healthz` | 部署脚本本身没有单测，只能真跑 |
| CLAUDE.md / .claude/*.md | `npm run verify:docs` | 入口页 ≤200 行 / DECISIONS 入口 <700 行 / 地图无漂移 |

## `npm run verify:gate` 的组成（97 步，全绿才允许部署重启）

1. `npm run verify:school-harness`
2. `npm run verify:stage-batch`
3. `npm run verify:course-batch`
4. `node scripts/verify-micro-planner.js`
5. `node scripts/verify-micro-planner-ui.js`
6. `node scripts/verify-extraction-explicit.js`
7. `node scripts/verify-extraction-timeout.js`
8. `node scripts/verify-moma-extraction-ui.js`
9. `node scripts/verify-basic-info-read.js`
10. `node scripts/verify-moma-provider.js`
11. `node scripts/verify-moma-workflow-failures.js`
12. `node scripts/verify-moma-media.js`
13. `node scripts/verify-decision-evidence.js`
14. `node scripts/verify-nightly-ops.js`
15. `node scripts/verify-nightly-real-guards.js`
16. `node scripts/verify-contracts-v8.js`
17. `node scripts/verify-db-async.js`
18. `node scripts/verify-db-pg-parity.js`
19. `node scripts/verify-db-migration.js`
20. `node scripts/verify-jobs-v1.js`
21. `node scripts/verify-jobs-resilience.js`
22. `node scripts/verify-run-events.js`
23. `node scripts/verify-batch-run.js`
24. `node scripts/verify-image-batch-run.js`
25. `node scripts/verify-image-run-status.js`
26. `node scripts/verify-parallel-fanout.js`
27. `node scripts/verify-ai-routing.js`
28. `node scripts/verify-artifact-revision.js`
29. `node scripts/verify-material-index.js`
30. `node scripts/verify-batch-step.js`
31. `node scripts/verify-source-contract.js`
32. `node scripts/verify-teaching-mode.js`
33. `node scripts/verify-norm-golden.js`
34. `node scripts/verify-norm-pack.js`
35. `node scripts/verify-norm-pack-store.js`
36. `node scripts/verify-reference-theme.js`
37. `node scripts/verify-ppt-layouts.js`
38. `node scripts/verify-ppt-reference-gate.js`
39. `node scripts/verify-course-flow.js`
40. `node scripts/verify-feedback-ledger.js`
41. `node scripts/verify-teacher-prefs.js`
42. `node scripts/verify-credit-meter.js`
43. `node scripts/verify-l3-judge-budget.js`
44. `node scripts/verify-review-parse.js`
45. `node scripts/verify-design-parse.js`
46. `node scripts/verify-batch-ux.js`
47. `node scripts/verify-visual-world.js`
48. `node scripts/verify-visual-world-candidates.js`
49. `node scripts/verify-visual-world-ui.js`
50. `node scripts/verify-ppt-visual-review.js`
51. `node scripts/verify-ppt-visual-review-ui.js`
52. `node scripts/verify-image-prompt-sanitize.js`
53. `node scripts/verify-ppt-layout-pack.js`
54. `node scripts/verify-ppt-count-consistency.js`
55. `node scripts/verify-ppt-image-keep.js`
56. `node scripts/verify-ppt-save-fields.js`
57. `node scripts/verify-diagram-render.js`
58. `node scripts/verify-ppt-render-fidelity.js`
59. `node scripts/verify-courseware-content-quality.js`
60. `node scripts/verify-image-text-check.js`
61. `node scripts/verify-library-cleanup.js`
62. `node scripts/verify-coverage-fix-ruler.js`
63. `node scripts/verify-lecture-public-source.js`
64. `node scripts/verify-lecture-context.js`
65. `node scripts/verify-lecture-material-roles.js`
66. `node scripts/verify-lecture-page-order.js`
67. `node scripts/verify-lecture-preparation.js`
68. `node scripts/verify-lecture-speech-budget.js`
69. `node scripts/verify-lecture-preparation-ui.js`
70. `node scripts/verify-ppt-source-lineage.js`
71. `node scripts/verify-slide-gif.js`
72. `node scripts/verify-slide-gif-handlers.js`
73. `node scripts/verify-slide-gif-ui.js`
74. `node scripts/verify-lecture-topic.js`
75. `node scripts/verify-lecture-editor-ui.js`
76. `node scripts/verify-gz-l4-review.js`
77. `node scripts/verify-eval-instruments.js`
78. `node scripts/verify-eval-graders.js`
79. `node scripts/gen-job-channels.js --check`
80. `node scripts/verify-workflow-integration-v8.js`
81. `node scripts/verify-migrations-runner-v8.js`
82. `node scripts/verify-export-content-v8.js`
83. `node scripts/verify-lecture-word.js`
84. `node scripts/verify-schedule-hours-conservation.js`
85. `node scripts/verify-schedule-illustration.js`
86. `node scripts/verify-schedule-illustration-ui.js`
87. `node scripts/verify-boot-hardening.js`
88. `node scripts/verify-home-progress.js`
89. `node scripts/verify-doc-consistency.js`
90. `node scripts/verify-workspace-canvas-v1.js`
91. `node scripts/verify-web-server.js`
92. `node scripts/verify-render-shim.js`
93. `node scripts/verify-ui-shell-v49.js`
94. `node scripts/verify-ui-seeded-v49.js`
95. `node scripts/verify-ui-flow-v1.js`
96. `node scripts/verify-storage-status.js`
97. `npm run verify:admin-console`

## package.json 里全部 verify 命令（50 个）

| 命令 | 内容 |
|---|---|
| `npm run verify:visual-review` | `node scripts/verify-ppt-visual-review.js && node scripts/verify-ppt-visual-review-ui.js` |
| `npm run verify:contracts` | `node scripts/verify-contracts-v8.js` |
| `npm run verify:integration` | `node scripts/verify-workflow-integration-v8.js` |
| `npm run verify:migrations` | `node scripts/verify-migrations-runner-v8.js` |
| `npm run verify:export-content` | `node scripts/verify-export-content-v8.js` |
| `npm run verify:lecture-word` | `node scripts/verify-lecture-word.js` |
| `npm run verify:e2e:mock` | `node scripts/e2e/run-e2e-v8.js --dry-run --out-dir=./scripts/e2e/.test-out --lessons=1` |
| `npm run verify:delivery` | `node scripts/verify-delivery-gate.js` |
| `npm run verify:docs` | `node scripts/verify-doc-consistency.js && node scripts/gen-knowledge-maps.js --check` |
| `npm run verify:hours` | `node scripts/verify-schedule-hours-conservation.js` |
| `npm run verify:boot` | `node scripts/verify-boot-hardening.js` |
| `npm run verify:home-progress` | `node scripts/verify-home-progress.js && node scripts/verify-doc-consistency.js` |
| `npm run verify:stage-batch` | `node scripts/verify-stage-unit-review.js && node scripts/verify-selected-stage-delivery.js && node scripts/ver…` |
| `npm run verify:course-batch` | `node scripts/verify-course-teaching-plan.js && node scripts/verify-lesson-visual-plan.js && node scripts/verif…` |
| `npm run verify:gate` | `npm run verify:school-harness && npm run verify:stage-batch && npm run verify:course-batch && node scripts/ver…` |
| `npm run verify:all` | `npm run verify:school-harness && node scripts/verify-contracts-v8.js && node scripts/verify-workflow-integrati…` |
| `npm run verify:release` | `npm run verify:school-harness && npm run verify:workbench-release && node scripts/verify-contracts-v8.js && no…` |
| `npm run verify:workbench-development` | `node scripts/evals/workbench-suite.js train` |
| `npm run verify:workbench-release` | `node scripts/evals/workbench-suite.js heldout` |
| `npm run verify:nightly` | `node scripts/verify-nightly-ops.js && node scripts/verify-nightly-real-guards.js && node scripts/verify-nightl…` |
| `npm run verify:web` | `node scripts/verify-web-server.js` |
| `npm run verify:ui-shell` | `node scripts/verify-ui-shell-v49.js` |
| `npm run verify:ui-seeded` | `node scripts/verify-ui-seeded-v49.js` |
| `npm run verify:ui-flow` | `node scripts/verify-ui-flow-v1.js` |
| `npm run verify:db-async` | `node scripts/verify-db-async.js` |
| `npm run verify:db-migration` | `node scripts/verify-db-migration.js` |
| `npm run verify:run-events` | `node scripts/verify-run-events.js` |
| `npm run verify:jobs` | `node scripts/verify-jobs-v1.js` |
| `npm run verify:render` | `node scripts/verify-render-shim.js` |
| `npm run verify:db-parity` | `node scripts/verify-db-pg-parity.js` |
| `npm run verify:admin-console` | `node scripts/verify-admin-console.js` |
| `npm run verify:teaching-mode` | `node scripts/verify-teaching-mode.js` |
| `npm run verify:image-prompt-sanitize` | `node scripts/verify-image-prompt-sanitize.js` |
| `npm run verify:ppt-layout-pack` | `node scripts/verify-ppt-layout-pack.js` |
| `npm run verify:ppt-count-consistency` | `node scripts/verify-ppt-count-consistency.js` |
| `npm run verify:ppt-image-keep` | `node scripts/verify-ppt-image-keep.js` |
| `npm run verify:ppt-save-fields` | `node scripts/verify-ppt-save-fields.js` |
| `npm run verify:diagram-render` | `node scripts/verify-diagram-render.js` |
| `npm run verify:ppt-render-fidelity` | `node scripts/verify-ppt-render-fidelity.js` |
| `npm run verify:norm-golden` | `node scripts/verify-norm-golden.js` |
| `npm run verify:norm-pack` | `node scripts/verify-norm-pack.js` |
| `npm run verify:norm-pack-store` | `node scripts/verify-norm-pack-store.js` |
| `npm run verify:ppt-reference-gate` | `node scripts/verify-ppt-reference-gate.js` |
| `npm run verify:course-flow` | `node scripts/verify-course-flow.js` |
| `npm run verify:review-parse` | `node scripts/verify-review-parse.js` |
| `npm run verify:design-parse` | `node scripts/verify-design-parse.js` |
| `npm run verify:feedback-ledger` | `node scripts/verify-feedback-ledger.js` |
| `npm run verify:teacher-prefs` | `node scripts/verify-teacher-prefs.js` |
| `npm run verify:decision-evidence` | `node scripts/verify-decision-evidence.js` |
| `npm run verify:school-harness` | `node scripts/verify-course-basis.js && node scripts/verify-lecture-lineage.js && node scripts/verify-course-re…` |

## scripts/ 下全部 verify 脚本（155 个）

- `scripts/verify-admin-console.js`
- `scripts/verify-agent-memory.js`
- `scripts/verify-ai-routing.js`
- `scripts/verify-artifact-revision.js`
- `scripts/verify-artifact-tracker.js`
- `scripts/verify-backend-contracts.js`
- `scripts/verify-basic-info-read.js`
- `scripts/verify-batch-run.js`
- `scripts/verify-batch-step.js`
- `scripts/verify-batch-ux.js`
- `scripts/verify-boot-hardening.js`
- `scripts/verify-compression.js`
- `scripts/verify-conflict-priority.js`
- `scripts/verify-contracts-v8.js`
- `scripts/verify-course-basis-ui.js`
- `scripts/verify-course-basis.js`
- `scripts/verify-course-contrast.js`
- `scripts/verify-course-delivery-ui.js`
- `scripts/verify-course-flow.js`
- `scripts/verify-course-gallery-ui.js`
- `scripts/verify-course-material-form-guard.js`
- `scripts/verify-course-review-overview.js`
- `scripts/verify-course-scenes.js`
- `scripts/verify-course-teaching-plan.js`
- `scripts/verify-courseware-content-quality.js`
- `scripts/verify-coverage-fix-ruler.js`
- `scripts/verify-credit-meter.js`
- `scripts/verify-db-async.js`
- `scripts/verify-db-migration.js`
- `scripts/verify-db-pg-parity.js`
- `scripts/verify-decision-evidence.js`
- `scripts/verify-delivery-gate.js`
- `scripts/verify-design-parse.js`
- `scripts/verify-design-rich-content.js`
- `scripts/verify-diagram-hours-grounding.js`
- `scripts/verify-diagram-render.js`
- `scripts/verify-doc-consistency.js`
- `scripts/verify-eval-graders.js`
- `scripts/verify-eval-incident-replay.js`
- `scripts/verify-eval-instruments.js`
- `scripts/verify-event-order.js`
- `scripts/verify-export-content-v8.js`
- `scripts/verify-export-runtime.js`
- `scripts/verify-extraction-explicit.js`
- `scripts/verify-extraction-timeout.js`
- `scripts/verify-feedback-ledger.js`
- `scripts/verify-gallery-dispatch.js`
- `scripts/verify-golden-samples.js`
- `scripts/verify-gz-l4-review.js`
- `scripts/verify-home-progress.js`
- `scripts/verify-image-batch-run.js`
- `scripts/verify-image-prompt-sanitize.js`
- `scripts/verify-image-run-status.js`
- `scripts/verify-image-size-normalization.js`
- `scripts/verify-image-text-check.js`
- `scripts/verify-import-lecture.js`
- `scripts/verify-jobs-resilience.js`
- `scripts/verify-jobs-v1.js`
- `scripts/verify-judge-failure-evidence.js`
- `scripts/verify-l3-judge-budget.js`
- `scripts/verify-lecture-context.js`
- `scripts/verify-lecture-editor-ui.js`
- `scripts/verify-lecture-generation.js`
- `scripts/verify-lecture-lineage.js`
- `scripts/verify-lecture-material-roles.js`
- `scripts/verify-lecture-page-order.js`
- `scripts/verify-lecture-preparation-ui.js`
- `scripts/verify-lecture-preparation.js`
- `scripts/verify-lecture-public-source.js`
- `scripts/verify-lecture-speech-budget.js`
- `scripts/verify-lecture-topic.js`
- `scripts/verify-lecture-word.js`
- `scripts/verify-lesson-plan-save.js`
- `scripts/verify-lesson-visual-plan.js`
- `scripts/verify-library-cleanup.js`
- `scripts/verify-material-draft-merge.js`
- `scripts/verify-material-index.js`
- `scripts/verify-micro-planner-ui.js`
- `scripts/verify-micro-planner.js`
- `scripts/verify-micro-video-service.js`
- `scripts/verify-migrations-runner-v8.js`
- `scripts/verify-moma-extraction-ui.js`
- `scripts/verify-moma-media.js`
- `scripts/verify-moma-policy.js`
- `scripts/verify-moma-provider.js`
- `scripts/verify-moma-workflow-failures.js`
- `scripts/verify-nightly-ops.js`
- `scripts/verify-nightly-real-guards.js`
- `scripts/verify-nightly-takeover.js`
- `scripts/verify-norm-golden.js`
- `scripts/verify-norm-pack-access.js`
- `scripts/verify-norm-pack-review.js`
- `scripts/verify-norm-pack-store.js`
- `scripts/verify-norm-pack.js`
- `scripts/verify-operation-compression.js`
- `scripts/verify-parallel-fanout.js`
- `scripts/verify-ppt-count-consistency.js`
- `scripts/verify-ppt-dynamic-exercise.js`
- `scripts/verify-ppt-image-keep.js`
- `scripts/verify-ppt-layout-pack.js`
- `scripts/verify-ppt-layouts.js`
- `scripts/verify-ppt-pipeline-v2.js`
- `scripts/verify-ppt-progress.js`
- `scripts/verify-ppt-reference-gate.js`
- `scripts/verify-ppt-render-fidelity.js`
- `scripts/verify-ppt-save-fields.js`
- `scripts/verify-ppt-source-lineage.js`
- `scripts/verify-ppt-visual-review-ui.js`
- `scripts/verify-ppt-visual-review.js`
- `scripts/verify-product-lineage.js`
- `scripts/verify-prompt-assembly.js`
- `scripts/verify-publication-contracts.js`
- `scripts/verify-quality-vision.js`
- `scripts/verify-reference-filter.js`
- `scripts/verify-reference-theme.js`
- `scripts/verify-render-shim.js`
- `scripts/verify-report-service.js`
- `scripts/verify-review-parse.js`
- `scripts/verify-run-events.js`
- `scripts/verify-schedule-alias-import.js`
- `scripts/verify-schedule-hours-conservation.js`
- `scripts/verify-schedule-hours-per-session.js`
- `scripts/verify-schedule-illustration-ui.js`
- `scripts/verify-schedule-illustration.js`
- `scripts/verify-schedule-no-fabrication.js`
- `scripts/verify-schedule-tolerant-parse.js`
- `scripts/verify-school-assets-ui.js`
- `scripts/verify-school-assets.js`
- `scripts/verify-school-rule-release.js`
- `scripts/verify-selected-stage-delivery.js`
- `scripts/verify-slide-gif-handlers.js`
- `scripts/verify-slide-gif-ui.js`
- `scripts/verify-slide-gif.js`
- `scripts/verify-slide-image-proportions.js`
- `scripts/verify-source-contract.js`
- `scripts/verify-stage-unit-review.js`
- `scripts/verify-stage-unit-studio-ui.js`
- `scripts/verify-storage-status.js`
- `scripts/verify-task-runtime-events.js`
- `scripts/verify-teacher-prefs.js`
- `scripts/verify-teacher-retention-inventory.js`
- `scripts/verify-teaching-mode.js`
- `scripts/verify-ui-flow-v1.js`
- `scripts/verify-ui-seeded-v49.js`
- `scripts/verify-ui-shell-v49.js`
- `scripts/verify-user-lock-migration.js`
- `scripts/verify-visual-world-candidates.js`
- `scripts/verify-visual-world-ui.js`
- `scripts/verify-visual-world.js`
- `scripts/verify-web-extractor.js`
- `scripts/verify-web-server.js`
- `scripts/verify-word-export.js`
- `scripts/verify-word-real-fashion.js`
- `scripts/verify-workflow-integration-v8.js`
- `scripts/verify-workspace-canvas-v1.js`

## scripts/e2e/（53 个）

- `scripts/e2e/capture-gz-golden.js`
- `scripts/e2e/capture-manual-v48.js`
- `scripts/e2e/e2e-4lessons-parallel-real.js`
- `scripts/e2e/e2e-claude-test.js`
- `scripts/e2e/e2e-continue-stage3to8-real.js`
- `scripts/e2e/export-deliver-0613.js`
- `scripts/e2e/export-pptx-2026-06-10.js`
- `scripts/e2e/export-stress-23-word.js`
- `scripts/e2e/export-test-artifacts.js`
- `scripts/e2e/fill-images-0613.js`
- `scripts/e2e/finish-docx.js`
- `scripts/e2e/gen-biz-docs.js`
- `scripts/e2e/gen-combined-doc.js`
- `scripts/e2e/gen-competition-docs.js`
- `scripts/e2e/gen-test-report.js`
- `scripts/e2e/lyu-2lessons-full-0613.js`
- `scripts/e2e/lyu-4lessons-deliverables.js`
- `scripts/e2e/lyu-8stage-full-test.js`
- `scripts/e2e/lyu-fix-3stages.js`
- `scripts/e2e/lyu-quiz-homework-real.js`
- `scripts/e2e/lyu-r2-4tests-0613.js`
- `scripts/e2e/lyu-schedule-quality-real.js`
- `scripts/e2e/magazine-ppt-reoutput-0622.js`
- `scripts/e2e/montage-2026-06-10.js`
- `scripts/e2e/montage-slides-2026-06-10.js`
- `scripts/e2e/promo-deck-v433.js`
- `scripts/e2e/realtest-quality-2026-06-10.js`
- `scripts/e2e/realtest-resolution-2026-06-10.js`
- `scripts/e2e/run-e2e-v8.js`
- `scripts/e2e/stress-23-design.js`
- `scripts/e2e/v2-design-with-infographic.js`
- `scripts/e2e/v2-final-report.js`
- `scripts/e2e/v2-fix-schedule.js`
- `scripts/e2e/v2-lecture-l2-with-urls.js`
- `scripts/e2e/v2-ppt-images-l2.js`
- `scripts/e2e/v2-quiz-html-l2.js`
- `scripts/e2e/v2-report-l2.js`
- `scripts/e2e/v3-final-report-and-cleanup.js`
- `scripts/e2e/v3-fix-3-files.js`
- `scripts/e2e/v450-ch2-batch-2to8.js`
- `scripts/e2e/v450-ch2-finish-quiz-hw.js`
- `scripts/e2e/v450-ch2-patch-L3-pages.js`
- `scripts/e2e/v450-ch2-repair-L3.js`
- `scripts/e2e/verify-4bugs.js`
- `scripts/e2e/verify-course-context-real.js`
- `scripts/e2e/verify-hours-fix.js`
- `scripts/e2e/verify-l3-judge.js`
- `scripts/e2e/verify-mooc-ref-regression.js`
- `scripts/e2e/verify-r2-ppt-real.js`
- `scripts/e2e/web-intro-video-v450.js`
- `scripts/e2e/web-proposal-v433.js`
- `scripts/e2e/web-proposal-v450.js`
- `scripts/e2e/web-proposal-v451.js`
