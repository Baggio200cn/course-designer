# 项目上下文（2026-08-05 · v4.6.1 · 8 阶段架构 · 老师反馈修复 + 素材通道打通）

> 本文件是**当前阶段快照**，每次会话开始必读。
> 历史阶段（Phase 5-9 / v4.0-v4.3 里程碑）见 `.claude/phases/` 与 `.claude/archive/`，git 历史可溯，此处不再复述。
> 上次快照（2026-05-18 · v4.3.3）过期 2.5 个月才重写——此教训已固化为 `scripts/verify-doc-consistency.js` 门禁（快照超 45 天变黄）。

## 🎯 当前版本与阶段

| 项 | 状态 |
|---|---|
| 当前版本 | **v4.6.1**（2026-08-05 发版 · 老师反馈 F1-F9 + 建课素材上传 + 篇名溯源校验）|
| 工作流 | 8 阶段：schedule → design → ppt → lecture → quiz → homework → video → report |
| 质量体系 | 348 断言 gate · L3 判官去亲缘（DeepSeek 独立评审端点，2026-07-21 上岗）· 评测驱动（`.claude/autopilot/`）|
| 当前主线 | ① v4.6.1 交老师实测（重点：上传课标→篇名是否逐字提取）；② **Phase-10 课程语境层（第 0 阶段）已立项待开工**；③ J-P8 / P2 排队 |

## 📌 2026-07 以来关键进展（详见 DECISIONS.md 对应日期条目）

| 日期 | 事件 |
|---|---|
| 07-19 | v4.5.2 发版（v4.5.1 全修复 + 老师首用四缺陷收口）|
| 07-21 | L3 判官去亲缘（DeepSeek-V4-pro 独立端点）+ **H15 新增**（模型变更必须重考）+ 项目技能包上线（audit-morning-report / prompt-experiment）|
| 07-23 | 广纺织视频会：Web 版一期 4 万方案拍板（实施报告已交），ICP 备案为最长外部依赖 |
| 07-24~28 | 《服装产品传播》官方 MOOC 上线 → **36 份老师定稿 PPT + 5 视频采集入 fixtures 冻结** → rubric-ppt v0.2→**v0.3**（36 份全量校准，页数双档）|
| 07-28 | G11（十页骨架 prompt 实验）冻结，等反馈表回收 |
| 08-03 | 上下文工程指南对照分析 + **A1 审计**：发现生成侧 16-18 页锁死 vs rubric 双档漂移、page-detail 单文件热点、治理层文档漂移（本次已修）。**G11 解冻**，与双档化合并立项 |

## ⚠ 当前活跃风险 / 挂账

| 项 | 状态 |
|---|---|
| ~~生成器产不出老师主导格式~~ | ✅ v4.6.0 已解决：P1 实验 6 轮重考采纳，10 页精讲档稳定产出 |
| 总结页作业条偶发不可执行（J-P8，1/3 频率 warn 级）| 根因=design 素材缺具体作业，跨阶段修复立项中，勿在 ppt prompt 加码 |
| 校准集自指风险 | fixtures 已按来源打标：01-07 纯手工（内容质量锚）/ 08-36 工具辅助（结构接受度证据），禁止混池 |
| 24 号样本缺件 | 与 22 号同哈希（重复文件），有效样本 **35 份**；待老师补导出「单品全案传播策划」课件 |
| rubric-quiz / rubric-homework 无正文样本 | 题目正文仍需 MOOC token 或老师导出（examId 清单在 fixtures/_meta）|
| D12 sessionContext 占位 | Web 版一期"单 JSON→关系库"时按状态文件规范一并设计 |
| 方舟端点 prompt 缓存 | ✅ 已实测：cached_tokens=0 无自动前缀缓存 → page-detail 条件注入（P2）收益真实，待排期 |

## 🔧 高频操作入口

- 改动后跑什么：`.claude/verify-matrix.md`；统一门禁 `npm run verify:gate`（含 doc-consistency）
- 晨报审核：说「审核晨报」触发 audit-morning-report skill（含四失效模式判读）
- 改生成 prompt：必须走 prompt-experiment skill 五步纪律，禁止直改交付
- 评测资产：考卷/评分卡/台账在 `.claude/autopilot/`；冻结样本在 `scripts/e2e/fixtures/mooc-ref/`

## 审查 + 维护

- **维护人**：Baggio（项目方）· **代码协作**：Claude Code
- **下次审查**：反馈表回收后（合并立项时）；快照超 45 天 gate 变黄
