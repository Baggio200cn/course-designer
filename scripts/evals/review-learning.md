# 教师复审测评与素材入库

在仓库根目录运行以下命令。所有命令均离线，不连接教师课程，不调用收费模型。

    node scripts/evals/review-learning.js --catalog
    npm run eval:review-learning
    npm run verify:review-learning
    node scripts/evals/nightly.js --preflight-only

第一条列出故障索引、候选对照、审核通过的参考和可复算样本。第二条在相同输入下依次注入正确订正、错误引文和空泛回复，按题记录摘要，分别统计正确解释保留、错引拦截、区分空答、表达约束。第三条另检验冒用来源、错误结论、越权承诺、计量单位、撤销、同源隔离和多环节共用审核函数。第四条只运行夜间评测预检。工作台发布检查也会运行第三条。已公开回归题不能充当独立盲测。

## 故障模板

在 fixtures/review-learning-v1.json 的 incidents 登记不重复的 id、环节 stage、来源 origin、最小现象 observed、可检验预期 expected、关联脚本 check。使用 node scripts/verify-<check>.js 复跑相关检查。索引是追查入口，每个脚本的实际覆盖要单独确认。原始日志、姓名、课号、凭据和学生作品不入库。真实记录需先获准使用、人工去标识，再运行字段检查。

## 正反模板

在 pairs 复制一条，填入同一份正文 text、教师可读位置 label、上轮判断 previous、核对点 focus、纠正理由 reason 和只改一处的错误引文 falseQuote。相同来源和变体共享 lineage 和 split。开发、回归、未见测试按来源隔离。此处只执行 regression，冻结盲测保存在独立评审环境。手测摘录可以配人工构造的回答，不能把候选写成已通过。computed 仅对确定性计算负责。可复算的独立数值对照见 review-reference.js。

## 专业审核

先按原文独立标注成立条件、可接受的等价说法和不可接受的错误，检查引用是否支撑结论。建议教师与另一位教研人员分别判断，意见冲突暂不入库。获得可核查的审核回执后，维护者通过受审代码变更向 fixtures/review-approvals-v1.json 的 receipts 追加记录。id 为样本号，digest 取目录中当前摘要，date 为审核日，scope 为通过范围，reviewer 填审核者代号，ref 为唯一的受控回执编号，status 为 accepted 或 revoked。最后一条记录生效，题面或材料改变后需重新审核。程序验证登记与摘要绑定，回执真实性由审核人核实。测试中的模拟回执只在内存使用。任何入库操作均不更改教学内容或线上规则。

通过范围限于样本所标的判断。教师采纳整稿不能自动证明每一项判断。两组复算数据来自相同公式时，不按两个不同学科计推广效果。
