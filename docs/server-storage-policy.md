# 驭课服务器空间与备份管理政策

2026-11-06。分为本批实施的安全备份清理，以及尚未启用的教师文件到期治理。

## 本批实施范围

每10分钟检查一次可用空间。可用空间低于 **10 GiB** 写入空间告警，并尝试清理安全冗余全量备份；低于 **5 GiB** 提高为严重告警。清理达到 **12 GiB** 立即停止。若安全候选不足则报告需要人工处理或扩容，不扩大删除范围。

本批只允许删除 `/opt/yuke/backups/` 直属、名称严格符合 `data-YYYYMMDD-HHMMSS.tgz` 且日期有效的旧全量归档。保留最近3份，以及任何部署状态或显式保护清单引用的归档。**PostgreSQL备份、所有增量包及成员清单、部署回滚包、课程素材、课件、讲稿、视频、报告和教师账号数据均不在本批删除范围内。**

安全条件：

- 清理默认 dry-run，只有 `--apply` 执行删除。
- 显式清单 `/opt/yuke/data/storage-guard-protected.json` 必须存在，列出所有仍在使用的增量恢复基础。无法确认完整清单时不启用自动删除。
- `/opt/yuke/data/deploy-state.json` 及 data/backups 直属的 `deploy-state*.json` 全部可读；解析错误或被引用归档缺失时停止。
- 所有保留全量及恢复基础通过 tar 读取和 gzip CRC 完整性校验；存在48小时内、非空且通过 gzip 检查的 PG 归档。压缩完整性不等于数据库恢复演练，恢复演练仍须单独进行。
- 和部署使用同一把 `/run/lock/yuke-release-v419.lock`。拿不到锁便退出告警，不与发布同时操作。其他新备份/恢复脚本也必须使用此锁。
- 不跟随符号链接、目录联接，不删除硬链接、多重链接、非普通文件或路径越界对象；删除前再次检查文件及状态未被替换。
- 输出结构化 JSON 到 systemd journal，并保存最新回执 `/opt/yuke/data/reports/storage/guard-latest.json`。不发送邮件，不发外部消息。

保护清单是恢复关系登记表。每建立一条新增量链，先登记它的全量基础；只要还保留依赖该基础的增量链，就不得移除基础登记。不能仅因全量文件变旧而删除它。

## 本次已知恢复基础

本次查明现有增量链以 `data-20261104-094124.tgz` 为基础，必须保护。生产安装者应再核对当时全部链与 deploy-state，不能直接把示例当长期完整清单。

2026-11-06本轮实测：清理前可用6.33GiB，删除两份冗余全量后释放6.83GiB，可用13.15GiB；保留最新三份全量及全部增量恢复基础。实际证据见运维回执。若安全候选耗尽、增长持续或恢复副本逼近容量，应扩容或迁移备份存储。

## 教师文件三个月政策：制定，尚未启用

正式方向是教师上传资料、生成教学文件及其所有历史版本/备份保存不超过 **3个自然月**，到期删除前必须先完成通知、依赖检查与可验证执行机制。本批脚本没有实现或启用这类删除。

建议到期日从原始文件首次进入该课程存储的时间计算，加3个自然月（目标月份无同日时取月末，时区北京时间）。重新备份、复制为历史版本、改名、恢复旧副本不重置原始到期日；因重新修改生成的新文件应记录与原件的关系，不能借版本复制无限续期。上线此政策前，历史文件需要补齐可靠的原始日期；未知日期不得猜测后自动删除。

到期前14天、7天、1天在老师页面提醒，列出课程、文件、版本范围、到期日与下载入口，并记录通知结果。老师可打包下载；提醒未成功送达不能假定老师已知晓，应进入人工处理队列。

删除前必须检查正在执行/排队任务、在用课程及已确认下游产物是否仍引用该文件。仍有依赖时，先告警并保留待处理，阻止新增过期文件依赖，管理员与老师安排替代资料或课程归档。此保留是可追踪的异常，不是悄悄续期；每次复查应呈现原到期日、责任人与处理状态。

到期删除覆盖原件、衍生副本、历史版本、回收站和备份，不能只删页面入口。共享文件按引用图处理，不能删掉其他未到期课程仍合法使用的对象。生产数据库保留必要的最小审计记录，不能继续保存已到期的文件正文。

整库/整目录备份含过期资料时，应在安全独立位置重新打包排除这些内容，校验文件清单、完整性、恢复关系及恢复演练；**新归档验证成功后**再销毁含过期资料的旧归档。增量链需要重建干净全量基础与后续增量，不能直接删除基础中的单个文件或让恢复时把过期资料带回来。重打包需要额外空间；不足时先迁移到受控存储或扩容，不能牺牲有效恢复副本。

该政策的落地门槛包括：老师通知界面、原始到期时间字段、版本与依赖图、下载回执、删除审计、整库备份净化与恢复演练。在全部完成并验收前，教师文件到期清理保持关闭。

### 隔离盘点与全量归档验证

`python scripts/deploy/teacher-retention-audit.py plan manifest.json --date 2026-11-13` 读取结构化盘点并输出只读清单。清单使用 `schema: 1` 和 `objects`，逐对象提供唯一 `id`、带时区的 `firstStoredAt`、`copies`、`dependencies` 及 `deliveredReminderDays`。只有经权威记录核实了完整副本范围，才填 `inventoryComplete: true`；依赖尚未核实则省略 `dependencies`。到期对象即使显示 `eligible-for-review`，也只是进入人工审查。

生产盘点入口为 `node scripts/deploy/teacher-retention-db-audit.js <账号标识> <课程ID>`。在服务器上使用服务现有的 `YUKE_PG_URL` 和 `YUKE_DATA_ROOT` 环境。数据库查询使用只读事务，输出只含盘点计数。共享计数以数据库中完全相同的路径为准，链接及未登记的副本需要另查。该入口没有执行清理，也没有核实通知送达、原始入库日期和备份副本。

`python scripts/deploy/teacher-retention-audit.py verify-full old.tgz replacement.tgz exclusions.json` 对照两份隔离的全量 tar.gz 与明确的文件排除清单。它检查 gzip 完整性、归档成员名、保留文件内容和基本属性，并拒绝链接或重复成员。归档验证是恢复演练的前置检查；PostgreSQL、增量链和实际恢复仍需独立验证。

## 安装与验收（运维人员）

1. 将本版代码部署到 `/opt/yuke/app`，确认所有发布入口使用共用锁，旧部署脚本不再按文件数量盲删备份。
2. 核实全部增量恢复基础，将 `scripts/deploy/storage-guard-protected.example.json` 的内容审阅后写到 `/opt/yuke/data/storage-guard-protected.json`；已有清单应合并，不能覆盖删除原保护项。权限建议 root 0600。
3. 在 Linux 隔离目录执行 `python3 scripts/verify-storage-guard.py`。然后执行 `python3 scripts/deploy/storage-guard.py`，检查 dry-run 候选和恢复校验结果。
4. 验收干跑后，执行 `python3 scripts/deploy/storage-guard.py --apply`，核实实际释放空间与保留文件。安装本仓库的 `yuke-storage-guard.service` 和 `.timer` 至 `/etc/systemd/system/`，执行 `systemctl daemon-reload` 与 `systemctl enable --now yuke-storage-guard.timer`。
5. 检查 `systemctl list-timers yuke-storage-guard.timer`、`journalctl -u yuke-storage-guard.service` 及最新 JSON 回执。报 blocked/insufficient 必须保留告警原因，不显示为清理成功。

本清理任务不恢复夜巡评测、不调用模型、不产生 tokens 费用。压缩归档检查会消耗磁盘读吞吐，unit 以低 CPU/I/O 优先级运行，单次最多15分钟；健康空间下不会遍历校验大归档。
