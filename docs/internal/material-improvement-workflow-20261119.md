# 备课教学改进工作流

## 教师看到的流程

放入资料 → 说明读者与教学目标 → 先做一节样稿 → 回答真正需要拍板的问题 → 阅读最终正文并采用 → 继续其余课次。

资料理解负责“什么资料、如何配对、能作什么用途”；教学改进负责“学生哪里听不懂、怎样修改、修改后正文是什么”。两项共享资料原文与版本，不能把归类完成当作改稿完成。

## 保存与权限

- `material_improvement_plan`：目标、显式受众、指定讲稿、课次及原文指纹。
- `material_improvement_candidate`：每节独立的候选正文、教学问题说明、原文引用、待决事项、教师补充与修订版本。
- `material_improvement_result`：教师采用后的独立教学参考改进稿。原课件、上传原件、已确认讲稿均不覆盖，也不自动确认课程环节。下载正文可继续审阅；送往课次制作须另行明确操作。

原讲稿、课件只标为待改对象或教学参考。只有经用途安排的非成品原始资料才可作为事实依据；转载背景文章和样式参考不自动升级为教材。旧讲稿的文末来源记录保留，保留不表示已重新核验。

## 服务与接口

服务：`src/main/services/material-improvement.service.js`。

| API | 输入要点 | 行为 |
|---|---|---|
| `v2:planMaterialImprovement` | notebookId、goal、audience、targetMaterialIds、expectedFingerprint | 保存范围明确的新安排 |
| `v2:runMaterialImprovementLesson` | notebookId、planId、lessonNumber、retry、feedback | 每节一张Worker任务；教师补充随下一稿一并传入 |
| `v2:getMaterialImprovement` | notebookId，可指定planId | 刷新回读安排、最新候选、采用和任务状态 |
| `v2:adoptMaterialImprovement` | notebookId、planId、candidateId、candidateVersion | 显式采用读过的当前候选，保存独立参考稿；正文版本变化拒绝旧确认 |

Worker不可用不改为浏览器内联付费。请求入队前核对课程归属、改稿范围和资料指纹；生成完成与采用前再次检查。相同成功任务复用，单节失败可单独重试。数据库事务串行保护采用，避免旧候选覆盖新候选。新来源、原文或用途变化后旧安排停止继续生成或采用，原结果仍可回看。

## 验证范围

`scripts/verify-material-improvement.js` 使用真实PGlite验证保存、来源与版本、并发保护边界、租户和正文污染拦截。

`scripts/verify-material-improvement-web.js` 在已构建网页上，以普通教师身份走真实HTTP、Worker和浏览器操作：目标/受众、样节、回答待决问题、采用、刷新、单节失败重试、资料更新拒绝。

这些程序回归使用本地模型响应。真实18份材料、真实模型的理解与改稿质量另行审阅；不把程序通过写成“初学者已听懂”。
