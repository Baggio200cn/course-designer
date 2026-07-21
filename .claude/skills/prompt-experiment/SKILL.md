---
name: prompt-experiment
description: 驭课 prompt 优化五步实验纪律。当要修改 prompts/*.md 任何生成侧 prompt（优化/瘦身/加约束/改样例）、用户说"第二枪"、或晨报稳定缺陷立项修 prompt 时使用。禁止不走本流程直接改 prompt 交付。
---

# prompt-experiment — prompt 改动五步实验（定靶→单变量→全卷重考→比三数→钉死/回滚）

> 依据：2026-07-21 P2 对照实验（DECISIONS.md）实证形成。核心信条：**读数不动的改动不叫优化，叫扰动；读数变差的改动必须回滚。**

## 第 0 步：立项资格检查（不合格就停）

- 靶子必须是：**stable 差距**（夜跑连续 2 晚复现）或 **老师反馈且本地复现成功** 的缺陷。
- 首现 observing **不允许**立项——追首现 = 对噪声过拟合。
- 一次实验只允许**一个变量**（一个 prompt 文件的一处语义改动，H5/H6）。

## 第 1 步：定靶

写下三行（进最终 DECISIONS 记录）：
1. 缺陷现象（引用台账 code + 罚单原文）；
2. 根因假设（为什么 prompt 的哪一段导致它）；
3. 期望改善的指标（三数中哪一个动、动多少方向）。

## 第 2 步：取基线

从 `.claude/autopilot/gap-runs/` 最近 ≥3 个 run JSON 提取三数：
- 空心重试 = findings 中含"重试"的条数；
- L3 挂项 = code 以 `l3:` 开头的条数；
- block = level==='block' 的条数。

## 第 3 步：隔离 + 改动

1. **备份台账**到会话 scratchpad：`gap-runs/` 整目录 + `gap-ledger-auto.md` + `晨报-最新.md`（实验 run 不许进稳定性追踪）；
2. 改 prompt（git 已托管原版，天然可回滚）。**改动红线**：
   - H14 禁令 / 输出 JSON 契约 / 严禁词表 / layoutType 决策表 → 不许动；
   - **工作样例是承重墙**（P2 实证：✅ 正例 3→1 条即空心暴增 4-5 倍）——不许砍样例数量；
   - 样例要配**锚定护栏**防渗漏（明确"平台名/分数/品牌必须从素材取，素材没有就不写"），防止模型照抄样例内容（2026-07-21 夜跑实证：样例句被原样抄进产物）。

## 第 4 步：全卷重考 ≥2 轮

- `node scripts/autopilot/gap-engine.js`（每轮约 8 分钟真 API，建议后台）；
- **单轮结果不作数**（引擎有随机性），至少 2 轮；
- 每轮提取三数，与基线对比。

## 第 5 步：裁决（二选一，无中间态）

| 结果 | 动作 |
|---|---|
| 任一数劣化 | `git checkout -- prompts/<文件>` 回滚 + DECISIONS 落盘"此路不通及原因"（负结论也值钱）|
| 三数不劣化且目标指标改善 | 采纳；考虑把该缺陷**钉死成永久考题**（eval-cases.md 只增不删）|

## 收尾（每次必做）

1. 恢复台账备份（实验 run JSON 拷到 scratchpad 留档后，从 gap-runs 移除）；
2. DECISIONS.md 落盘：靶、改法、两轮数据、裁决；
3. `npm run verify:gate` 全绿后按项目惯例 commit；
4. **例外**：若改的是 judge prompt（l3-judge-ppt.md）或评审端点 → 走 H15：`node scripts/e2e/verify-l3-judge.js` 校准 6/6 才算上岗，且换判官后 L3 基线断点要在 DECISIONS 声明。

## 技法优先级（doubao 实证有效排序）

专属正例（含数字/分组/交付物）＞ 具体反例（❌ 原文）＞ 素材字段锚定（"细节藏在 phases[].studentActivity"）＞ 抽象禁令。
