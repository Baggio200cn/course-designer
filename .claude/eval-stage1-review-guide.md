# 第1阶段人工复核使用说明

规则依据：[评测边界](eval-stage1-boundary.md)。老师2026-10-09批准。当前为人工监督试运行，不是自动发布系统。

## 工作流

1. 在独立运行目录保留生成产物和输入，按当前 `judge.js` 评判。正式生成/评判端点配置保持原样；实验端点必须显式记录。历史评分不能直接套用新规则，应重新判定并保存原记录。
2. `node scripts/evals/human-review.js --run <目录>` 导出 `human-evidence.json`。训练题每份都导出，模型通过的也核验；留出只给数量。卡片包含完整产物、课程输入、冻结抽取、模型判断、可重建请求与人工模板。实际已保存的原始模型请求/回复在 `judge.traces`；重建请求不能冒充历史原始请求。
3. 核对全部语义项、事实抽取/排除和原文依据。先合并同一平台的重复问题，再请老师裁定；已经明确的老师裁定应引用原记录，不能重复要求拍板。依据不足保留待复核，不默认通过。若老师未给结论，模板中 `pass: null` 保持为空。
4. 得到逐项结论后，将卡片的 `decisionTemplate` 另存JSON；填写确认人、总理由、每项 `pass` 布尔和 `basis`，确认检查了抽取与排除后才填 `extractionReviewed: true`。用 `node scripts/evals/human-review.js --run <目录> --import <确认JSON>` 追加台账。
5. `node scripts/evals/report.js --run <目录>` 重出报告。默认第1阶段口径，首批全部语义项需人工确认。原模型意见不被覆盖；程序硬伤不会被人工语义通过掩盖。来源/产物/评判/规则变化后旧确认失效。证据或判据漏项必须先补齐，不能靠人工通过压掉仪器错误。

## 上游设计的依据资格

2026-10-12补充：核对卡中的`proposedVerdict`是模型原判，`evidenceAudit`是证据复核意见。若复核不支持原判，该条转“无法核对”并保留引用；老师需看完整来源决定，不把它当作产品失败或自动通过。空承诺回执标记`deterministic-empty-targets`，不是新增模型回复，也不能免除漏抽检查。

历史运行必须用对应规则与输入快照出报告，不使用后来修改的工作区脚本替旧裁定重盖印章。本机原5份人工台账回放入口为`reports/evals/audit-2026-10-06/snapshot-original-ledgers-2026-10-12/scripts/evals/`；修订稿使用各次`meta.json`记录的`snapshotRoot`。不混合不同版本声称质量提升。

“冻结为测试输入”与“老师确认课程安排”不同。当前无确认记录的历史锚不能作为J-commit权威来源，但仍可用于J-consistent比较上下游有没有改动安排。

经过真实确认的设计锚可附 `confirmation: { confirmedBy, confirmedAt, contentHash }`，其中 `contentHash` 是对该锚 `content` 的 `JSON.stringify` 结果取SHA-256。运行器将其原样传入 `inputs.designConfirmation`。禁止模型自行签署或用 `status: confirmed` 代替这份记录。教学设计作为本次待检产物时永远不能自证。

## 验证命令与范围

```powershell
node scripts/verify-eval-graders.js
node scripts/evals/calibrate-stage1.js --endpoint <独立ep> --out <新目录>
```

边界校准是14条合成片段、共享冻结抽取的两次核对，只验证抽取与J-commit。不能据此宣称J-facts、覆盖、一致性已校准或比较全卷准确率。真实成品仍须核验。校准不改默认端点，不写夜跑缺陷台账。

已知范围：J-facts自动抽取仍有限额（最多8条），平台/承诺最多64条；首批人工须看完整产物补查漏抽。费用报告仍是已有生成记录估算，不含全部新评判与人工成本。JSON人工台账是本地审计记录，不是身份认证或电子签名系统。

## 与后续阶段的关系

首批小卷要准备并确认缺失上游锚、运行剩余产物、完成老师裁定，才可报告这批实际交付质量。模型不稳定不会阻塞人工监督流程；缺少依据或确认不能被隐藏。正式207份全卷、hillclimb、JEV和服务器部署仍有各自验收条件，不能用此试运行替代。
