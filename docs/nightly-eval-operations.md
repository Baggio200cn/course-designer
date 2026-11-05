# 夜巡诊断、事故回放与独立模型对照

运营人员执行以下命令，可以先判断本次能测什么。第一条只核查固定考题和独立拒答对照。第二条在禁用网络的子进程回放已知事故。第三条读取已有台账，仅输出受控用例编号、匹配次数和待调查数。

```sh
node scripts/evals/nightly.js --preflight-only
node scripts/evals/incident-replay.js
node scripts/evals/incident-replay.js --from-queue /opt/yuke/data/reports/ops/repair-queue.json
```

常规夜巡在付费生成前对整卷逐题预检。资料齐全的题继续执行，阻塞题使用零模型调用记录阻塞原因。晨报分列正向考题、合成负例、生成失败、评判仪器异常及待人工事项。规则证据与原判决沿用各自指纹，改了包装程序后须核实当前人工确认的绑定状态。已有确认不能自动移植到新产物或新规则版本。

## 补齐课件参考

先取得该课程老师对三类参考和视觉主题的单独确认。仅选择获准用于评测、可保存于此仓库的源摘录。在 `scripts/evals/fixtures/approved-references/<course>.json` 保存 `{course,references}`。每条参考采用驭课原来的字段，保留真实 `confirmed` 状态，另附 `sourceEvidence.locator` 和 `sourceEvidence.excerpt`，便于复核。

在 `scripts/evals/fixtures/ppt-reference-approvals.json` 的 `entries[course]` 登记 `reviewer`、`confirmedOn`（年-月-日）、`confirmationRecord`、`sha256`（对快照解析后 `JSON.stringify` 的 UTF-8 文本做 SHA-256，与缩进及操作系统换行无关）。换了来源或参考值后重新核实确认记录，并计算新指纹。未登记的旧文本样例仅用来解释哪项前置资料缺失。新课程、留出组和人工标准均需单独确认。

## 将生产事件转为回归用例

晨报从诊断文本中匹配已知现象，将编号和次数写到当日 ops 快照的 `incidentCandidates`。匹配结果交给工程人员复现；未匹配事件留在原始台账。候选库不输出原诊断正文、教师名、账号、密钥、请求或原始课件。

人工将事件重现后，给出来源、最小合成输入、预期行为、已有验证脚本和同源分组，加入 `scripts/evals/fixtures/incident-regressions-v1.json`。用例变化时记录版本。已被讨论或修复的 CWC 事件进入回归或调参组。另选未查看的课程来源建立留出组，禁止相同来源跨组。事故回放验证软件行为，语义质量由教师确认的完整产物样本评价。

## 对比 MoMA 候选判官

准备本地私有 JSON 清单，下例的占位文字须由真实记录替换。来源运行目录可相对于清单。每个样本须有与当前内容、规则和检查范围绑定的人工记录。生成模型须附可核实的具体模型名与来源，当前两位候选均需独立于该样本生成模型。清单只使用训练题。

```json
{
  "version": 1,
  "sourceRun": "已冻结运行目录",
  "rounds": 2,
  "maxCalls": 40,
  "samples": [
    {
      "id": "fde-L2-design",
      "repeat": 1,
      "contextHash": "该记录的完整评审上下文指纹",
      "generationModel": "实际生成模型",
      "generationModelRecord": "可核实生成模型的记录位置"
    }
  ]
}
```

```sh
node scripts/evals/compare-moma-shadow.js --manifest 私有清单.json
```

默认命令只做预检。明确授权预算并在私密环境设置 `MOMA_JUDGE_API_KEY` 后，添加 `--execute --out 新建结果目录` 才会发请求。请求总额由两位判官、重试和所有轮次共享，限时 45 分钟。结果目录已有记录时不重复执行。对照输出完整配对数、缺测、调用失败、仪器失败、待人工、漏放与误拦分子/分母。只有双方均取得完整判定的同卷才用于准确率比较。模型返回的 token 与供应商实付账单分别记录，缺账单金额为 null。达到预算仍缺回执时保留缺测。工具不自动晋升候选、修改教师标准、发版或微调权重。
