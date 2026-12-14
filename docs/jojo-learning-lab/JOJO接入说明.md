# 驭课 → JOJO 交互教学实验 v1 联调草案

本版只开放单位成功成本实验。独立导入入口，不能走视频接单。用 demo-cost.zip 联调，不需要生产账号。

1. ZIP 只接收唯一根文件 manifest.json，UTF-8，解压上限 256 KiB。拒绝重复文件、路径、链接、加密、外部引用和未知协议。流式限长读取，不执行输入文本或脚本。按同包 ID 和修订版本去重，同版本内容变化报冲突。
2. 校验附带的 JSON Schema，并对 initial 及 checks 中的输入补做业务校验。仅接受安全整数，尝试次数大于零，成功次数不超过尝试次数。教师说明按纯文本显示。
3. 本地实现 cost-per-success/v1。展示总费用（分）、尝试次数、成功次数三个控件。并列显示单次调用成本和单位成功成本。后者为 costFen / successes，成功为零显示“暂无成功结果，无法计算”并返回 null。先比较未舍入结果再格式化。不得用 expectedFen 代替实际计算，误差上限 0.001 分。必须独立跑通 80、100、0 三组基准，另测 50 次应为 40 分，101 次拒绝。
4. 展示目标、学生任务、典型误区和简化条件。离线运行，不联网、不收学生数据、不自动下单、不打分。
5. 建议回传 result.zip，根文件 index.html（自包含）、receipt.json。回执含 protocol=yuke-learning-lab-result/v1、packageId、revision、sourceRevision、engine、rendererVersion、htmlSha256、checks（逐项 input、actualFen、passed）、offlineTest、warnings。失败仅回传错误回执，标明 code、field、message。驭课需独立核对版本、文件和结果，候选交教师审核。
6. 当前为接口设计和联调样例，尚未完成两端互通。请 JOJO 端反馈支持的引擎、返回格式和离线限制。