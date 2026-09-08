# DECISIONS 归档 · 2026-09-04（只读；从 DECISIONS.md 移出以保持入口 <700 行）

## 2026-09-04 · 蒸馏：课程开发智能体 Web 端 skill + 四类知识文件的逻辑关系 + 三处腐化清理

**背景**：老师宣布修改工作告一段落，要求把驭课 v4.7 的技术框架蒸馏成给其他学校用的 skill
（只要 Web 端），并讨论 CLAUDE/CONTEXT/DECISIONS/MEMORY 四类文件如何给新项目做参考。

**四类文件的逻辑关系（拍板口径）**：
- CLAUDE.md = 宪法（怎么工作；稳定；可搬）
- CONTEXT.md = 日报（现在在哪；每换阶段重写；不搬）
- DECISIONS.md = 会议纪要（为什么这么定；追加式；条目不搬、准则搬）
- MEMORY.md = Claude 的私人笔记本（仓库外 ~/.claude/projects/…/memory/；机器/人绑定；不搬）
- 另有 ~/.claude/approaches/ = 推理笔记（仓库外；跨项目）
它们不是并列，是一条升级流水线：事件 → DECISIONS 一段 → notes(1次)→candidates(2次)→hard-constraints(3次)
→ CLAUDE.md 一行标题；已修反馈 → verify 断言；非平凡推理 → approaches。
**新学校真正可搬的是这条流水线本身**，不是任何一个文件的内容。

**skill 落点（拍板）**：权威副本 ~/.claude/skills/course-agent-web-dev/SKILL.md，仓库 .claude/skills/ 留同步副本，
断言 F98 保证两边字节一致。正文不出现驭课具体路径，只在附录 A 对照表里出现。
8 阶段单一事实链**写死为默认、允许学校删减、不可改序**（顺序即依赖）。

**勘察发现的三处腐化（全部已清）**：
① 两份 DECISIONS.md 并存——.claude/ 下那份停在 8-05 共 34 条，已归档为 archive/decisions-2026-07-10..08-05.md；
② 三张地图过时——ipc-map 写 87 handler 实际 232、key-files 指向已迁走的 .claude-memory/、verify-matrix 列 Phase-5/6 脚本名。
   改为 scripts/gen-knowledge-maps.js 从代码生成，--check 接进 verify:docs，漂移即挂门禁；
③ 入口页 194/200 行被 Phase-9 七条会话级经验塞满——外迁到 approaches/2026-09-04-phase9-lessons-from-claude-md.md，
   入口页回到 165 行。

**顺手发现的第四层漂移（挂账，本轮不修）**：handler 文件自己的头注释也过时——ppt.handlers.js 注释写"5 个 IPC handlers"
实际 20 个，system.handlers.js 写 7 实际 15。生成器把真实计数摆在注释旁，谎言自证；下次体检时统一清。
另：CONTEXT.md 头部仍是 08-22 快照、主线写"Phase-11 W1 待批 H8"，已过时约两周，同样挂账（老师只批了三处）。

**留下的通用教训**：
① 地图这种"描述代码现状"的文档只能生成不能手写——手写的地图与领土差 2.7 倍时，比没有地图更害人。
② 蒸馏前必须先清腐化：把过时的 ipc-map 搬进新项目，新项目第一天就带着错误地图开工。
③ 入口页的"经验"是最容易堆积的东西——它们看起来重要，但属于 approaches 的层级，不属于宪法。

## 2026-09-04 · F99 老师批四项挂账全修 + 全局铁律加第 5 条

老师看完 F98 报告里"顺手查出但没动的四件事"后拍板：四项全修，并把"描述代码现状的文档只许脚本生成"
加进全局 CLAUDE.md 铁律区（第 5 条）。

**① handler 头注释撒谎**：11 个 handler 文件头注释写着"— N 个 IPC handlers"，N 全是旧数
（ppt 写 5 实际 20，system 写 7 实际 15）。修法不是改数字，是**把计数从注释里剥掉**——
计数只在生成的 ipc-map.md 里出现（实测值）。注释里的数字是结构性会撒谎的东西，不该存在。

**② CONTEXT.md 过时两周**：重写为 09-04 快照（Web 生产版 / 首门新课交付 / F84–F99 / skill 蒸馏 / 七项挂账）。

**③ run-latest.ps1 归属**：老师桌面快捷方式指向它，搬了会断。拍板**留根**，在 file-placement-guide
与钩子 ROOT_ALLOW 两处登记——两处任缺一处它就会再被当成杂物。

**④ pre-commit 不拦二进制**：根目录检查从「只匹配 \.md$」升级为「允许清单」，根目录任何非清单文件
（含二进制）一律阻断。用假 PNG 真撞 exit 1、用 CONTEXT.md 反撞 exit 0，两向都验了。
**修的时候发现更深的病**：版本化源 scripts/git-hooks/pre-commit 与已安装 .git/hooks/pre-commit
**双向漂移**——08-23 加 DECISIONS 白名单时直接改在 .git/hooks/ 没回写源；之后源又加了 H4-legacy 检查没重装。
谁都不是超集。本次改源 + 重装合并；断言 F99 锁"源 == 已安装"，以后再漂就挂门禁。

**留下的通用教训**：
① 注释里的数字、地图里的数字，凡是"描述代码现状的数"都不该手写——要么删掉，要么生成。
② 有版本化源 + 安装副本的东西（git hook、字体配置、systemd unit），必须有一条断言锁"源 == 装"；
   否则"直接改装好的那份"这种图省事的动作，一定会发生，且发生了没人知道。
③ 修一个缺口时先问"这个缺口是怎么漏过来的"——钩子只查 .md 是缺口，源/装漂移是缺口之所以没被发现的原因。
