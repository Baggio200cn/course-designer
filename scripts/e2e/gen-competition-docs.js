/**
 * gen-competition-docs.js — 生成省赛配套资源 4 份文档的 HTML（再由 Chrome --print-to-pdf 转 PDF）。
 *   内容全部基于真实仓库（README / 安装手册 / git log / 代码统计），不编造。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const OUT = 'C:/Users/Zhaol/Desktop/驭课_省赛配套资源_PDF';

const CSS = `
<style>
@page { size: A4; margin: 18mm 16mm; }
* { box-sizing: border-box; }
body { font-family: "Microsoft YaHei","PingFang SC",sans-serif; color:#1f2937; font-size:11.5pt; line-height:1.7; margin:0; }
.cover { text-align:center; padding-top:60mm; page-break-after:always; }
.cover .logo { font-size:30pt; font-weight:800; color:#1e3a5f; letter-spacing:2px; }
.cover .sub { font-size:13pt; color:#4e7ba6; margin-top:8px; }
.cover h1 { font-size:26pt; color:#0f172a; margin:40mm 0 6mm; }
.cover .meta { font-size:11pt; color:#64748b; line-height:2; margin-top:30mm; }
.cover .band { width:60mm; height:4px; background:linear-gradient(90deg,#2b5876,#3a8891); margin:14px auto; border-radius:2px; }
h1.sec { font-size:18pt; color:#1e3a5f; border-bottom:3px solid #2b5876; padding-bottom:6px; margin:22px 0 12px; page-break-after:avoid; }
h2 { font-size:14pt; color:#0f172a; margin:18px 0 8px; page-break-after:avoid; border-left:5px solid #3a8891; padding-left:10px; }
h3 { font-size:12pt; color:#334155; margin:14px 0 6px; page-break-after:avoid; }
p { margin:6px 0; }
ul,ol { margin:6px 0 6px 4px; padding-left:22px; }
li { margin:3px 0; }
table { width:100%; border-collapse:collapse; margin:10px 0; font-size:10.5pt; page-break-inside:avoid; }
th { background:#D5E8F0; border:1px solid #9bb8c9; padding:6px 8px; text-align:left; font-weight:700; }
td { border:1px solid #c7d2da; padding:6px 8px; vertical-align:top; }
code { background:#f1f5f9; border:1px solid #e2e8f0; border-radius:4px; padding:1px 5px; font-family:Consolas,monospace; font-size:10pt; color:#b91c1c; }
pre { background:#0f172a; color:#e2e8f0; border-radius:8px; padding:12px 14px; font-family:Consolas,monospace; font-size:9.5pt; line-height:1.5; overflow-x:auto; page-break-inside:avoid; }
pre code { background:none; border:none; color:inherit; padding:0; }
.note { background:#f0f9ff; border-left:4px solid #0ea5e9; padding:8px 12px; margin:10px 0; font-size:10.5pt; }
.warn { background:#fef3c7; border-left:4px solid #f59e0b; padding:8px 12px; margin:10px 0; font-size:10.5pt; }
.ok { color:#16a34a; font-weight:700; } .bad { color:#dc2626; font-weight:700; }
.toc { font-size:11pt; line-height:2.1; }
.toc a { color:#1e3a5f; text-decoration:none; }
.pagebreak { page-break-before:always; }
.foot { margin-top:30px; padding-top:10px; border-top:1px solid #e2e8f0; font-size:9pt; color:#94a3b8; text-align:center; }
</style>`;

const cover = (title, subtitle) => `
<div class="cover">
  <div class="logo">驭课 Agent</div>
  <div class="band"></div>
  <div class="sub">职业教育 8 阶段课程开发 Workflow Agent</div>
  <h1>${title}</h1>
  <div class="sub" style="color:#64748b">${subtitle}</div>
  <div class="meta">
    版本：v4.3.3<br>
    适用系统：Windows 10 / Windows 11<br>
    代码仓库：https://gitee.com/yukeagent/course-designer<br>
    文档日期：2026 年 6 月
  </div>
</div>`;

const page = (title, subtitle, bodyHtml) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>${CSS}</head>
<body>${cover(title, subtitle)}${bodyHtml}<div class="foot">驭课 Agent v4.3.3 · ${title} · 省赛配套资源</div></body></html>`;

// ══════════════════ ① 安装手册 ══════════════════
const installDoc = page('安装手册', '从下载到第一节课跑通 · 约 30 分钟', `
<h1 class="sec" id="t1">一、软件简介与运行环境</h1>
<p>驭课 Agent 是面向中职 / 职业院校教师的 AI 驱动课程开发桌面工具，把一门课的开发拆成 <b>8 个阶段</b>顺序完成。基于 Electron 桌面框架，本地运行，数据存本机。</p>
<table><tr><th>项目</th><th>要求</th></tr>
<tr><td>操作系统</td><td>Windows 10 / Windows 11（64 位）。暂不支持 macOS / Linux。</td></tr>
<tr><td>磁盘空间</td><td>安装约 600 MB；课程产物另占工作区空间。</td></tr>
<tr><td>网络</td><td>需联网调用火山引擎（豆包）API。</td></tr>
<tr><td>账号</td><td>需自备火山引擎 API Key + 4 类 endpoint（文本 / 正式稿 / 图片 / 视频）。</td></tr>
<tr><td>安装包</td><td><code>驭课Agent-v4.3.3-setup.exe</code>（约 240 MB / 251 MB 字节数，NSIS 一键安装）。</td></tr></table>

<h1 class="sec" id="t2">二、安装步骤（5 分钟）</h1>
<h2>第 1 步 · 双击 setup.exe</h2>
<p>若 Windows Defender 弹「未知发布者」蓝屏，点「<b>更多信息</b>」→「<b>仍要运行</b>」。（开发版未做代码签名，内部使用安全。）</p>
<h2>第 2 步 · 选择安装路径</h2>
<ul><li>默认装到 <code>C:\\Program Files\\驭课 Agent v4.3.3\\</code>；系统盘紧张可改到 <code>D:\\驭课 Agent\\</code>。</li>
<li>勾选「创建桌面快捷方式」+「开始菜单快捷方式」。</li></ul>
<h2>第 3 步 · 等进度条走完</h2>
<p>约 30 秒。完成后桌面出现「驭课 Agent v4.3.3」图标，双击启动。</p>
<div class="warn"><b>从旧版升级：</b>直接安装不会覆盖 AppData 数据，老笔记本继续可用。首启会自动跑数据迁移，并在「教师日志」顶部弹「🔍 找回 N 个历史数据」，点开可一键恢复历史产物。</div>

<h1 class="sec pagebreak" id="t3">三、首次启动 · 必做 3 件事</h1>
<h2>1. 配置 API（必填）</h2>
<p>点右上角「<b>API 配置</b>」，填写以下字段。仅需在火山引擎平台申请一份 Key + 4 个 endpoint ID。</p>
<table><tr><th>字段</th><th>用途</th><th>推荐模型</th></tr>
<tr><td>API Key</td><td>鉴权（全部共用）</td><td>火山平台分配的密钥</td></tr>
<tr><td>文本类 Endpoint</td><td>教学设计 / PPT 文案 / 信息图 / OCR / 测验 / 作业出题</td><td>doubao 多模态文本（pro）</td></tr>
<tr><td>正式稿 Endpoint（可选）</td><td>仅讲稿生成（更快更省）</td><td>doubao-1.5-pro-32k</td></tr>
<tr><td>图片生成 Endpoint</td><td>教学设计信息图 / PPT 配图</td><td>doubao-seedream（文生图）</td></tr>
<tr><td>视频类 Endpoint</td><td>微课视频脚本桥接</td><td>doubao-seedance</td></tr></table>
<div class="note">OCR / 测验 / 作业出题自动复用「文本类 Endpoint」，无需单独申请。填完点「保存设置」。</div>
<h2>2. 新建笔记本（= 一门课）</h2>
<p>点右上角「<b>新建教学进度表</b>」→ 填课程基本信息。<b>严守反模板化</b>：学时 / 周次 / 学校 / 教师 / 教材等参数老师必须填，AI 不会替你猜测。</p>
<h2>3. 顺序跑通 8 阶段</h2>
<pre><code>01 教学进度表 → 02 教学设计 → 03 教学课件 → 04 课堂讲稿
→ 05 在线测验 → 06 课后作业 → 07 微课视频 → 08 教学实施报告</code></pre>

<h1 class="sec" id="t4">四、数据存储与备份</h1>
<table><tr><th>数据</th><th>位置</th></tr>
<tr><td>笔记本 / 产物（JSON 数据库）</td><td><code>C:\\Users\\&lt;你&gt;\\AppData\\Roaming\\驭课 Agent\\course-designer-data.json</code></td></tr>
<tr><td>工作区（图片 / Word / 媒体）</td><td><code>C:\\Users\\&lt;你&gt;\\Documents\\驭课Agent工作区\\&lt;课程名&gt;\\</code></td></tr>
<tr><td>迁移日志</td><td>数据库文件内 <code>migrations</code> 字段</td></tr></table>
<p><b>备份：</b>定期复制上面两个目录到 U 盘 / 网盘即可。</p>

<h1 class="sec pagebreak" id="t5">五、常见问题排查</h1>
<table><tr><th>问题</th><th>解决</th></tr>
<tr><td>启动白屏 / 报错</td><td>关闭应用重启；确认 AppData 目录存在。删数据库文件会重新初始化（会丢历史，慎用）。</td></tr>
<tr><td>「API Key 未配置」</td><td>右上角「API 配置」确认 5 字段都填并保存。</td></tr>
<tr><td>「讲稿口播量偏少」警告</td><td>仅参考提示，不阻塞；可在右侧 AI 对话框输入「整体扩充 60% 字数」改稿。</td></tr>
<tr><td>老 design / lecture 找不到</td><td>「教师日志」顶部黄色 banner「找回历史数据」→ 点「恢复」。</td></tr>
<tr><td>URL 抓取失败</td><td>改用浏览器复制正文 → 粘贴到「粘贴参考文本」框；或截图走 OCR。</td></tr>
<tr><td>PDF 上传不成功</td><td>仅支持数字版 PDF（有文字层）；扫描版请截图走 OCR。</td></tr>
<tr><td>在线测验生成失败</td><td>该节课 PPT 阶段需先生成 + 确认；检查 API Key / 文本 Endpoint。</td></tr>
<tr><td>文本服务繁忙 / request burst</td><td>火山端点瞬时限流；稍等重试，或在火山控制台查看该端点配额 / QPS。</td></tr>
<tr><td>卡死 / 不响应</td><td>关闭等 10 秒重启；必要时任务管理器结束「驭课 Agent v4.3.3.exe」。</td></tr></table>

<h1 class="sec" id="t6">六、卸载</h1>
<p>控制面板 → 程序和功能 → 选「驭课 Agent v4.3.3」→ 卸载。卸载不会自动删除 AppData 数据，如需彻底清除可手动删除上述两个数据目录。</p>
`);

// ══════════════════ ② 使用手册 ══════════════════
const stageRows = [
  ['① 教学进度表','schedule_table','老师上传的课程进度表 Word + 课程基本信息','上传 Word → AI 解析成结构化进度表 → 可逐行编辑 → 确认','JSON + Word'],
  ['② 教学设计','design_doc','进度表 + 教学要求','按节生成 5 段教学法 + 重难点 + 考核权重 + 思政元素 + 信息图','Word（含信息图）'],
  ['③ 教学课件','ppt_outline + 配图','教学设计 + 老师选定目标','生成页级框架 → AI 文生图逐页配图 → 组装','.pptx（真实配图）'],
  ['④ 课堂讲稿','lecture_final','PPT 骨架 + 参考素材','以每页 PPT 为口播段落，生成逐页教师讲稿；可右侧 AI 改稿','Word'],
  ['⑤ 在线测验','quiz_set','该节 PPT 每页 + 讲稿','整节精选 3-5 题，5 种题型（单/多/判/填/简），扣讲稿核心','课堂互动 HTML（讲台/自测双模式）'],
  ['⑥ 课后作业','homework_set','讲稿 + PPT','按学时出 4-6 道作业 + 交付物要求 + 评分要点','Word（学生版 + 教师版）'],
  ['⑦ 微课视频','video_prompt','讲稿 + PPT','生成旁白脚本 + 分镜 + 即梦提示词','Word'],
  ['⑧ 教学实施报告','implementation_report','上游 7 阶段产物','AI 汇总 + 老师手填实施成效 / 反思','Word / Markdown / HTML / PDF'],
];
const userDoc = page('使用手册', '8 阶段课程开发操作指南', `
<h1 class="sec">一、软件定位与核心理念</h1>
<p>驭课 Agent 把"一门课的完整开发"拆成 8 个顺序阶段，每个阶段由 AI 基于上游产物生成初稿、老师审阅修改后确认、再解锁下游阶段。核心工程理念是 <b>Harness Engineering（框架工程）</b>：</p>
<div class="note">模型是不稳定组件，框架约束它——不依赖模型自律，用工程化手段（schema 校验、质量门禁、反模板化硬约束）保证每一阶段的输出质量。</div>

<h1 class="sec">二、主界面导览</h1>
<table><tr><th>区域</th><th>作用</th></tr>
<tr><td>左侧笔记本列表</td><td>每个笔记本 = 一门课，显示课程名 / 总学时。</td></tr>
<tr><td>课程开发进度卡片</td><td>8 个阶段卡片，按真实确认状态显示"已完成 / 处理中 / 可进入 / 未解锁"。</td></tr>
<tr><td>右上角工具栏</td><td>「教师日志」「API 配置」「新建教学进度表」。</td></tr>
<tr><td>阶段导航</td><td>左下角列出已完成阶段，可快速跳转。</td></tr>
<tr><td>右侧 AI 对话框</td><td>对当前阶段产物做局部改稿（如"扩充字数""换案例"）。</td></tr></table>

<h1 class="sec">三、8 阶段逐阶段操作</h1>
<table><tr><th>阶段</th><th>产物类型</th><th>AI 输入依据</th><th>操作要点</th><th>导出格式</th></tr>
${stageRows.map(r => `<tr><td><b>${r[0]}</b></td><td><code>${r[1]}</code></td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td></tr>`).join('')}
</table>

<h1 class="sec pagebreak">四、贯穿全程的实用功能</h1>
<h2>预览最大化</h2>
<p>教学设计 / PPT 大纲 / 讲稿 / 实施报告均支持全屏阅读，Esc 退出。进度表支持完整文档式预览（课程信息 / 教学目的 / 重点难点 / 教学方法 / 进度安排 / 考核评价）。</p>
<h2>逐行编辑（进度表）</h2>
<p>进度表预览表可直接逐行编辑周次 / 课次 / 章节 / 内容 / 学时；授课方式支持从方法池选择 / 增 / 删。</p>
<h2>AI 对话改稿</h2>
<p>每个阶段右侧对话框可对当前产物做局部修改，例如"整体扩充 60% 字数""把案例换成本地品牌"。</p>
<h2>强制解锁下游</h2>
<p>若某阶段质量提示仅供参考、不想被阻塞，可点该阶段卡片的「⚙ 强制解锁下游」虚线按钮继续推进。</p>
<h2>数据找回（教师日志）</h2>
<p>跨课程跨阶段统计 + 历史产物一键打开；升级后若历史数据未显示，可在顶部「找回历史数据」恢复。</p>

<h1 class="sec">五、导出物清单</h1>
<table><tr><th>阶段</th><th>可导出</th></tr>
<tr><td>教学进度表</td><td>Word（教学进度表）+ JSON</td></tr>
<tr><td>教学设计</td><td>Word（含教学设计信息图）</td></tr>
<tr><td>教学课件</td><td>.pptx（每页真实配图）</td></tr>
<tr><td>课堂讲稿</td><td>Word（逐页教师口播稿）</td></tr>
<tr><td>在线测验</td><td>课堂互动 HTML（讲台展示 / 学生自测双模式，判断题自动判分）</td></tr>
<tr><td>课后作业</td><td>Word 学生版 + Word 教师版（含评分要点）</td></tr>
<tr><td>微课视频</td><td>Word（旁白 + 分镜 + 即梦提示词）</td></tr>
<tr><td>教学实施报告</td><td>Word / Markdown / HTML / PDF</td></tr></table>
<div class="warn">合规说明：在线试听仅用于教师试听语速 / 节奏；按竞赛要求，最终配音不使用软件合成的逐字稿配音。</div>
`);

// ══════════════════ ③ 开发记录 ══════════════════
const devDoc = page('开发记录', '架构 · 技术栈 · 质量工程 · 迭代历程', `
<h1 class="sec">一、项目背景与目标</h1>
<p>面向中职 / 职业院校教师的 AI 课程开发减负工具。痛点：一门课要产出进度表、教学设计、课件、讲稿、测验、作业、微课、实施报告等大量材料，重复劳动多、格式要求高。目标：用 AI 把这 8 类材料串成一条可控的生成流水线，老师审阅修改即可，<b>让 AI 真正减负而不是添乱</b>。</p>

<h1 class="sec">二、技术栈</h1>
<table><tr><th>层</th><th>技术</th></tr>
<tr><td>桌面框架</td><td>Electron 28.3.3（主进程 + 渲染进程 + IPC）</td></tr>
<tr><td>前端</td><td>React 18 + React Router + Vite 5 构建</td></tr>
<tr><td>数据存储</td><td>本地 JSON 数据库（单文件，跨版本 migration 机制）</td></tr>
<tr><td>AI 模型</td><td>火山引擎（豆包）系列：多模态文本 / 文生图 seedream / 视频 seedance</td></tr>
<tr><td>文档导出</td><td>docx（Word）/ pptxgenjs（PPT）/ HTML / Markdown / PDF</td></tr>
<tr><td>素材解析</td><td>mammoth（docx）/ pdf-parse（PDF）/ OCR（多模态端点）</td></tr>
<tr><td>打包</td><td>electron-builder（NSIS 一键安装包）</td></tr></table>

<h1 class="sec">三、系统架构</h1>
<pre><code>src/
├── main/                    Electron 主进程
│   ├── v2/contracts.js      8 阶段 STAGE_ORDER + 解锁链合约（核心契约）
│   ├── v2/runtime.js        阶段运行时（生成 / 保存 / 确认 / 解锁）
│   ├── ipc/v2/*.handlers.js 8 个阶段各自的 IPC handler
│   ├── services/            schedule / design / quiz / homework /
│   │                        micro-video / report / image-generator …
│   ├── export/              schedule-word / design-word / ppt /
│   │                        homework-word / micro-video-word / report …
│   ├── migrations/          跨版本数据迁移（runner + 5 个迁移脚本）
│   └── database/db-simple.js  JSON 数据库
├── preload/index.js         安全暴露 IPC API 给渲染层
└── renderer/src/v2/         React UI：8 个 StageView + 教师日志 + 预览组件</code></pre>
<p><b>数据模型：</b>每个阶段产物为一条 artifact（含 type / stage / content / metadata / confirmed / status），按 lessonNumber 关联节次，sourceArtifactIds 记录血缘。</p>

<h1 class="sec pagebreak">四、核心工程理念：框架约束模型</h1>
<p>不依赖模型自律，而用工程手段保证质量，落地为 <b>CLAUDE.md H1–H14 硬约束</b>（节选）：</p>
<table><tr><th>约束</th><th>内容</th></tr>
<tr><td>H1</td><td>核心契约 contracts.js 改动需明确批准</td></tr>
<tr><td>H2</td><td>禁止在 index.js 加 IPC handler，必须写到 ipc/v2/</td></tr>
<tr><td>H3</td><td>验证层独立，禁止依赖生成模型</td></tr>
<tr><td>H5</td><td>AI Prompt 必须放 prompts/*.md，不可硬编码</td></tr>
<tr><td>H9</td><td>mock 通过 ≠ 功能就绪，必须真实路径覆盖</td></tr>
<tr><td>H12</td><td>业务关键路径必须走统一 prompt 装配器</td></tr>
<tr><td>H14</td><td><b>反模板化铁律</b>：任何教学参数（学时 / 周次 / 学校 / 教师 / 课程名）禁止硬编码默认值，必须从老师素材读取，缺失则显式报错</td></tr></table>

<h1 class="sec">五、质量门禁体系</h1>
<p>4 套自动验证，共 <b>273 条断言</b>，全绿才允许发版：</p>
<table><tr><th>套件</th><th>断言数</th><th>防什么</th></tr>
<tr><td>verify:contracts</td><td>35</td><td>8 阶段链 / 解锁合约不被破坏</td></tr>
<tr><td>verify:integration</td><td>209</td><td>IPC / runtime / handler 集成 + 历轮治理防回归</td></tr>
<tr><td>verify:migrations</td><td>19</td><td>跨版本升级数据不丢</td></tr>
<tr><td>verify:export-content</td><td>10</td><td>导出 Word 正文真实含关键字段（导出物级语义验证）</td></tr></table>
<p>另有 mock 8 阶段端到端闭环（schedule→…→report）+ artifact validator 严格后置校验。发版门禁 <code>verify:release</code> = 门禁 + vite build + electron-builder，任一失败即中止。</p>

<h1 class="sec pagebreak">六、迭代历程</h1>
<table><tr><th>版本</th><th>日期</th><th>关键改动</th></tr>
<tr><td>v4.0.0</td><td>2026-05-10</td><td>6 阶段工作流首版</td></tr>
<tr><td>v4.1.4</td><td>2026-05-16</td><td>多节课模式 + 9 维度质量审核</td></tr>
<tr><td>v4.2.0</td><td>2026-05-17</td><td>架构升级（PPT 前置）+ 会话上下文</td></tr>
<tr><td>v4.3.0</td><td>2026-05-18</td><td>讲稿一步出稿 + 右侧 AI 对话 + 三路径自动保存 + 反模板化 H14</td></tr>
<tr><td>v4.3.3</td><td>2026-05-20</td><td>升级到 8 阶段（+ 在线测验 + 课后作业）+ 跨版本数据找回 + 导出物级质量门禁；经 19 轮 Codex 代码审计收口</td></tr></table>
<h2>真实老师反馈驱动的根因修复（2026-06 摘录）</h2>
<p>软件交付试用老师后，依据真机反馈持续修复，每次都做根因分析 + 防回归断言：</p>
<table><tr><th>反馈现象</th><th>根因</th><th>修复</th></tr>
<tr><td>进度表"理论2+实训2+考核4=8≠总4"</td><td>渲染层硬编码兜底 <code>考核 ||4</code> 把真实 0 显示成 4</td><td>删硬编码兜底，只显示&gt;0 拆分项，恒等总学时</td></tr>
<tr><td>章节列"五、结业篇"文字穿出</td><td>顿号「、」未被拆分 + 单元格无防溢出</td><td>分隔符补「、」拆分 + wordBreak/overflow:hidden</td></tr>
<tr><td>测验/讲稿"第N节·未命名"</td><td>仅从讲稿正文反解析主题，生成稿无标题头</td><td>从进度表对应节次的教学内容兜底取主题</td></tr>
<tr><td>教学设计第一节"未命名"</td><td>设计默认 topic 空，最源头一节无名</td><td>设计列表同一套兜底，第一节也自动命名</td></tr></table>

<h1 class="sec">七、工程规模与协作模式</h1>
<table><tr><th>指标</th><th>数值</th></tr>
<tr><td>源码文件</td><td>约 140 个（.js / .jsx）</td></tr>
<tr><td>源码行数</td><td>约 55,900 行</td></tr>
<tr><td>AI Prompt 文件</td><td>14 个（prompts/*.md）</td></tr>
<tr><td>自动验证断言</td><td>273 条（4 套门禁）</td></tr>
<tr><td>数据迁移脚本</td><td>5 个 + 统一 runner</td></tr></table>
<p><b>协作模式：</b>产品 / 老师反馈（项目方 + 试用老师群）→ Claude Code 实现 → Codex AI 代理结构性诊断 + 多轮代码审计 → 火山引擎模型提供生成能力。每次改动均经"对手审计 + 质量门禁 + 真机验证"三道关。</p>
`);

// ══════════════════ ④ 代码与复现说明 ══════════════════
const reproDoc = page('代码与复现说明', '仓库地址 · 结构 · 构建 · 复现路径', `
<h1 class="sec">一、代码仓库（完整开源）</h1>
<p>完整源代码已托管于码云（Gitee），评审可在线浏览 / 克隆 / 下载：</p>
<table><tr><th>平台</th><th>地址</th></tr>
<tr><td>Gitee（码云）</td><td>https://gitee.com/yukeagent/course-designer</td></tr></table>
<p>分支 <code>main</code>。下载方式：网页「克隆/下载 → 下载 ZIP」，或命令行 <code>git clone</code>。</p>

<h1 class="sec">二、环境要求</h1>
<table><tr><th>依赖</th><th>版本</th></tr>
<tr><td>Node.js</td><td>≥ 18（建议 20/22）</td></tr>
<tr><td>npm</td><td>随 Node 自带</td></tr>
<tr><td>操作系统</td><td>Windows 10 / 11（打包目标为 Windows NSIS）</td></tr>
<tr><td>Electron</td><td>28.3.3（npm install 自动安装）</td></tr></table>

<h1 class="sec">三、克隆 · 安装 · 运行 · 构建</h1>
<pre><code># 1. 克隆
git clone https://gitee.com/yukeagent/course-designer.git
cd course-designer

# 2. 安装依赖
npm install

# 3. 开发模式（Vite + Electron 一键启动）
npm run dev

# 4. 生产构建（vite build → electron-builder → dist/驭课Agent-v4.3.3-setup.exe）
npm run build

# 5. 完整发版门禁（4 套验证全过 + 构建）
npm run verify:release</code></pre>

<h1 class="sec pagebreak">四、质量门禁命令（可复现验证）</h1>
<pre><code>npm run verify:gate              # 4 套门禁一次跑全（273 条断言）
npm run verify:contracts         # 35  · 8 阶段链合约
npm run verify:integration       # 209 · IPC/runtime/handler 集成防回归
npm run verify:migrations        # 19  · 跨版本数据迁移
npm run verify:export-content    # 10  · 导出 Word 正文语义断言
npm run verify:e2e:mock          # mock 8 阶段端到端闭环</code></pre>
<div class="note">这些命令<b>不需要 API Key</b> 即可运行（走 mock / 纯逻辑），评审可一键复现"质量全绿"。</div>

<h1 class="sec">五、复现完整 8 阶段（需 API）</h1>
<ol>
<li>在火山引擎平台申请 API Key + 4 类 endpoint（文本 / 正式稿 / 文生图 / 视频）。</li>
<li>启动应用 → 右上角「API 配置」填入 → 保存。</li>
<li>「新建教学进度表」→ 上传一份课程进度表 Word + 填课程信息。</li>
<li>依次点 8 个阶段卡片，每个阶段「生成 → 审阅 → 确认」，逐级解锁。</li>
<li>各阶段可导出 Word / PPTX / HTML / PDF 产物。</li>
</ol>

<h1 class="sec">六、提示词资源（prompts/）</h1>
<p>所有 AI 提示词集中在 <code>prompts/*.md</code>（共 14 个，按阶段命名，如 <code>schedule.md</code> / <code>design.md</code> / <code>quiz.md</code> …），遵守硬约束 H5「Prompt 不可硬编码」。评审可直接阅读每个阶段的提示词工程，理解 AI 生成的约束与依据，从而复现生成逻辑。</p>

<h1 class="sec">七、项目结构（顶层）</h1>
<pre><code>course-designer/
├── README.md            项目说明 + 8 阶段 + 门禁 + 结构
├── CLAUDE.md            工程硬约束 H1–H14
├── package.json         脚本 + electron-builder 配置
├── prompts/             14 个 AI 提示词（H5）
├── scripts/             4 套 verify + e2e mock + 工具脚本
├── src/main/            Electron 主进程（contracts/runtime/ipc/services/export/migrations）
├── src/preload/         IPC 安全桥
├── src/renderer/src/v2/ React UI（8 个 StageView + 教师日志）
└── dist/                驭课Agent-v4.3.3-setup.exe（一键安装包）</code></pre>
<div class="warn">说明：仓库内 API 配置默认值仅为开发便利，正式部署 / 公开前应替换为占位符并由使用者自行填写火山 Key。</div>
`);

fs.writeFileSync(path.join(OUT, '01_安装手册.html'), installDoc);
fs.writeFileSync(path.join(OUT, '02_使用手册.html'), userDoc);
fs.writeFileSync(path.join(OUT, '03_开发记录.html'), devDoc);
fs.writeFileSync(path.join(OUT, '04_代码与复现说明.html'), reproDoc);
console.log('✓ 4 份 HTML 已生成到', OUT);
