/**
 * gen-biz-docs.js — 驭课商务化 3 份方案文档（HTML，再由 Chrome --print-to-pdf 转 PDF）
 *   ① Web 化技术方案  ② AI 成本细账  ③ 学校商务推广方案
 * 成本数字为行业量级参考，非报价；火山单价为假设，以官网实时价为准。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const OUT = 'C:/Users/Zhaol/Desktop/驭课_商务化方案_PDF';

const CSS = `<style>
@page { size: A4; margin: 18mm 15mm; }
*{box-sizing:border-box;}
body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#1f2937;font-size:11pt;line-height:1.65;margin:0;}
.cover{text-align:center;padding-top:52mm;page-break-after:always;}
.cover .logo{font-size:30pt;font-weight:800;color:#1e3a5f;letter-spacing:2px;}
.cover .band{width:60mm;height:4px;background:linear-gradient(90deg,#2b5876,#3a8891);margin:14px auto;border-radius:2px;}
.cover h1{font-size:24pt;color:#0f172a;margin:38mm 0 4mm;}
.cover .sub{font-size:12pt;color:#4e7ba6;}
.cover .meta{font-size:10.5pt;color:#64748b;line-height:2;margin-top:30mm;}
h1.sec{font-size:15.5pt;color:#1e3a5f;border-bottom:2px solid #2b5876;padding-bottom:5px;margin:18px 0 10px;page-break-after:avoid;}
h2{font-size:12.5pt;color:#0f172a;margin:14px 0 6px;page-break-after:avoid;border-left:5px solid #3a8891;padding-left:9px;}
h3{font-size:11.5pt;color:#334155;margin:10px 0 4px;page-break-after:avoid;}
p{margin:5px 0;} ul,ol{margin:5px 0 5px 2px;padding-left:20px;} li{margin:2px 0;}
table{width:100%;border-collapse:collapse;margin:9px 0;font-size:10pt;page-break-inside:avoid;}
th{background:#D5E8F0;border:1px solid #9bb8c9;padding:5px 7px;text-align:left;font-weight:700;}
td{border:1px solid #c7d2da;padding:5px 7px;vertical-align:top;}
code{background:#f1f5f9;border:1px solid #e2e8f0;border-radius:4px;padding:1px 4px;font-family:Consolas,monospace;font-size:9.5pt;color:#b91c1c;}
.note{background:#f0f9ff;border-left:4px solid #0ea5e9;padding:7px 11px;margin:9px 0;font-size:10pt;}
.warn{background:#fef3c7;border-left:4px solid #f59e0b;padding:7px 11px;margin:9px 0;font-size:10pt;}
.hl{background:#ecfdf5;border-left:4px solid #16a34a;padding:7px 11px;margin:9px 0;font-size:10pt;}
.pagebreak{page-break-before:always;}
.foot{margin-top:24px;padding-top:8px;border-top:1px solid #e2e8f0;font-size:8.5pt;color:#94a3b8;text-align:center;}
/* 架构图 */
.arch{margin:12px 0;}
.layer{display:flex;gap:8px;justify-content:center;margin:7px 0;flex-wrap:wrap;}
.box{border:1.5px solid #2b5876;border-radius:8px;padding:8px 12px;font-size:9.5pt;text-align:center;background:#f8fafc;min-width:120px;}
.box.b1{background:#eaf3fb;} .box.b2{background:#eef7ee;} .box.b3{background:#fdf3ea;} .box.b4{background:#f5eef9;} .box.b5{background:#0f172a;color:#e2e8f0;border-color:#0f172a;}
.box b{display:block;font-size:10pt;color:#1e3a5f;} .box.b5 b{color:#fff;}
.arrow{text-align:center;color:#64748b;font-size:11pt;line-height:1;margin:1px 0;}
.kpi{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0;}
.kpi .c{flex:1;min-width:130px;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;background:#f8fafc;text-align:center;}
.kpi .c .n{font-size:18pt;font-weight:800;color:#2b5876;} .kpi .c .l{font-size:9pt;color:#64748b;}
</style>`;
const cover = (t, s) => `<div class="cover"><div class="logo">驭课 Agent</div><div class="band"></div>
<div class="sub">职业教育 8 阶段课程开发 Workflow Agent</div><h1>${t}</h1><div class="sub" style="color:#64748b">${s}</div>
<div class="meta">版本：v4.3.3 → Web 商用版规划<br>编制：项目方<br>日期：2026 年 6 月<br>性质：内部规划 · 成本为量级参考非报价</div></div>`;
const page = (t, s, body) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${t}</title>${CSS}</head><body>${cover(t,s)}${body}<div class="foot">驭课 Agent · ${t} · 内部规划（成本为量级参考，最终以实际报价/火山实时计费为准）</div></body></html>`;

/* ═══════════ 文档1：Web 化技术方案 ═══════════ */
const doc1 = page('Web 化技术方案', '架构 · 模块拆分 · 迁移路径 · 里程碑', `
<h1 class="sec">一、背景与目标</h1>
<p>现状：Electron 桌面单机版（单用户、本地 JSON 库、每台机器各配 API Key、靠重装安装包升级）。目标：改造为 <b>浏览器 Web 端 + 服务器</b> 的多用户系统，支持一个系/校 <b>≥200 教师</b>在线（商用实例按 100 并发交付），并借此机会从架构上根治桌面版的 bug 复发。</p>
<div class="hl"><b>核心收益：</b>① web 端天然"自动升级"（刷新即新版，告别重装）；② 服务端统一管控 API Key 与配额；③ 多用户协同 + 权限 + 审计；④ 用类型安全 + 真实数据库 + 自动化测试根治 bug 复发。</div>

<h1 class="sec">二、总体架构</h1>
<div class="arch">
<div class="layer"><div class="box b1"><b>教师 / 系管理员</b>浏览器 React 前端（复用现有 UI）</div></div>
<div class="arrow">▼ HTTPS / WebSocket</div>
<div class="layer"><div class="box">Nginx 网关<br>（TLS · 负载均衡 · 静态资源）</div></div>
<div class="arrow">▼</div>
<div class="layer">
  <div class="box b2"><b>后端 API 服务</b>NestJS（认证 / 权限 / 8 阶段业务编排）</div>
  <div class="box b2"><b>业务服务（复用桌面版）</b>schedule / design / ppt / lecture / quiz / homework / video / report</div>
</div>
<div class="arrow">▼</div>
<div class="layer">
  <div class="box b3"><b>任务队列</b>Redis + BullMQ（出文/出图异步削峰）</div>
  <div class="box b3"><b>Worker 池</b>横向扩展的出文/出图工作进程</div>
  <div class="box b4"><b>AI 代理层</b>火山配额管理 · 限流 · 重试 · 缓存</div>
</div>
<div class="arrow">▼ &nbsp;&nbsp;&nbsp; ▼ &nbsp;&nbsp;&nbsp; ▼</div>
<div class="layer">
  <div class="box b1"><b>PostgreSQL</b>多用户/多课程数据（事务·约束·血缘）</div>
  <div class="box b1"><b>对象存储 MinIO</b>图片 / Word / PPT / 报告产物</div>
  <div class="box b5"><b>火山引擎豆包 API</b>文本 / 文生图 seedream / 视频</div>
</div>
<div class="arrow">▼</div>
<div class="layer"><div class="box">可观测性：Prometheus + Grafana（监控）· Loki（日志）· Sentry（错误自动上报）</div></div>
</div>
<p>WebSocket 用于把"出图进度 / 阶段完成"实时推回前端（AI 生成是长任务，几十秒一张图）。</p>

<h1 class="sec pagebreak">三、模块拆分</h1>
<table><tr><th>层</th><th>模块</th><th>职责</th><th>来源</th></tr>
<tr><td rowspan="3">前端</td><td>8 阶段 StageView</td><td>进度表/设计/课件/讲稿/测验/作业/微课/报告交互</td><td>复用桌面版 React（去 IPC 改 HTTP）</td></tr>
<tr><td>认证/工作台</td><td>登录、课程列表、教师日志、权限视图</td><td>新增</td></tr>
<tr><td>实时进度</td><td>WebSocket 订阅出图/生成进度</td><td>新增</td></tr>
<tr><td rowspan="4">后端</td><td>API 网关层</td><td>路由、鉴权、请求校验（服务端兜底校验）</td><td>新增</td></tr>
<tr><td>8 阶段业务服务</td><td>各阶段生成/保存/确认/解锁逻辑</td><td>复用桌面版 services（~70%）</td></tr>
<tr><td>导出服务</td><td>Word/PPTX/HTML/PDF 生成</td><td>复用桌面版 export（~80%）</td></tr>
<tr><td>AI 编排</td><td>队列、worker、火山代理、配额、缓存</td><td>新增（核心新增项）</td></tr>
<tr><td rowspan="2">数据</td><td>关系模型</td><td>用户/系/课程/节次/artifact/血缘</td><td>JSON → PostgreSQL 重建</td></tr>
<tr><td>对象存储</td><td>媒体与导出文件</td><td>本地目录 → MinIO</td></tr>
<tr><td>运维</td><td>CI/CD + 监控</td><td>构建、部署、健康检查、日志、告警</td><td>新增</td></tr></table>

<h1 class="sec">四、技术选型</h1>
<table><tr><th>方面</th><th>选型</th><th>理由</th></tr>
<tr><td>前端</td><td>React + <b>TypeScript</b> + Vite</td><td>复用现有 UI；上 TS 根治字段名/结构类 bug</td></tr>
<tr><td>后端</td><td>Node.js + NestJS + <b>TypeScript</b></td><td>复用现有 JS 业务逻辑，渐进迁 TS</td></tr>
<tr><td>数据库</td><td>PostgreSQL</td><td>并发、事务、外键约束（数据一致性硬保证）</td></tr>
<tr><td>队列/缓存</td><td>Redis + BullMQ</td><td>AI 长任务削峰、限流、重试</td></tr>
<tr><td>对象存储</td><td>MinIO（私有化）/ OSS（云）</td><td>大文件与媒体</td></tr>
<tr><td>部署</td><td>Docker + docker-compose（单机）/ K8s（多校）</td><td>一键部署、滚动升级</td></tr>
<tr><td>可观测</td><td>Prometheus/Grafana + Loki + Sentry</td><td>自检与故障自动发现</td></tr>
<tr><td>测试</td><td>沿用 4 套门禁 + 新增 <b>Playwright UI 自动化</b></td><td>补上桌面版最大盲区：真实 UI 路径</td></tr></table>

<h1 class="sec pagebreak">五、从桌面版的迁移路径</h1>
<table><tr><th>资产</th><th>处理</th><th>复用度</th></tr>
<tr><td>React UI 组件（8 个 StageView + 预览）</td><td>去掉 Electron/IPC，改 HTTP/WebSocket 调后端</td><td>高 ~60-70%</td></tr>
<tr><td>业务 services（schedule/design/...）</td><td>从主进程搬到后端服务，包成 API + 队列任务</td><td>高 ~70%</td></tr>
<tr><td>export（word/pptx/html/pdf）</td><td>搬到后端，产物写对象存储</td><td>高 ~80%</td></tr>
<tr><td>prompts/*.md（14 个）</td><td>原样迁移</td><td>100%</td></tr>
<tr><td>质量门禁（273 断言）</td><td>接入 CI；新增 Playwright UI 测试</td><td>沿用 + 扩展</td></tr>
<tr><td>JSON 单文件库</td><td>设计关系表 schema，写一次性迁移脚本（老数据导入 PG）</td><td>重建</td></tr>
<tr><td>migrations 机制</td><td>换成数据库迁移工具（Prisma Migrate / TypeORM）</td><td>理念沿用</td></tr></table>
<h2>顺手治本（直接回应"bug 反复"问题）</h2>
<ul>
<li><b>TypeScript 全栈</b>：字段名/结构错误编译期即报，杜绝"考核 4""未命名"类运行期才炸。</li>
<li><b>单一数据源</b>：节次/主题等只存一处（PG 表字段 + 约束），消灭"散落 4-5 处改一漏三"。</li>
<li><b>服务端统一校验</b>：去掉渲染层硬编码兜底（H14），空值显式报错而非伪装。</li>
<li><b>Playwright UI 自动化</b>：补上桌面版"mock 全绿但真实 UI 炸"的盲区。</li>
<li><b>Sentry 错误上报</b>：老师一报错后台即见堆栈，不再靠截图+口述定位。</li>
</ul>

<h1 class="sec">六、并发与 AI 编排（200 在线的真相）</h1>
<p>200 教师在线 ≠ 200 并发 AI 请求。Web 服务对 200 连接是小事，<b>真正瓶颈是 AI 出图（慢 + 火山限流）</b>。对策：</p>
<ul>
<li><b>队列削峰</b>：所有生成请求进 BullMQ，按火山配额节流出队，杜绝 request burst。</li>
<li><b>Worker 池横向扩展</b>：出文/出图分开排队，按负载加 worker。</li>
<li><b>火山配额对接</b>：商用前向火山申请相应 QPS/并发企业配额。</li>
<li><b>缓存复用</b>：相同输入直接复用，省钱省时。</li>
</ul>

<h1 class="sec pagebreak">七、自检与自动升级</h1>
<table><tr><th>能力</th><th>实现</th></tr>
<tr><td>健康自检</td><td><code>/health</code> 探活 + 依赖检查（DB/Redis/MinIO/火山连通）+ 监控面板</td></tr>
<tr><td>故障自发现</td><td>Prometheus 告警 + Sentry 错误自动上报 + 集中日志</td></tr>
<tr><td>前端升级</td><td>天然——发布新版静态资源，用户刷新即最新（无需重装）</td></tr>
<tr><td>后端升级</td><td>CI/CD → Docker 镜像 → 滚动/蓝绿部署，零停机</td></tr>
<tr><td>数据库升级</td><td>迁移脚本随部署自动执行，含回滚</td></tr>
<tr><td>灰度</td><td>可先放一个系试用新版，稳定后全校切换</td></tr></table>

<h1 class="sec">八、里程碑（2 个月）</h1>
<table><tr><th>周</th><th>里程碑</th></tr>
<tr><td>W1-2</td><td>需求确认 · 总体架构设计 · PG 数据模型 · 环境与 CI/CD 骨架</td></tr>
<tr><td>W3-5</td><td>后端 API + 业务服务迁移 + AI 队列/代理 + 认证权限</td></tr>
<tr><td>W4-6</td><td>前端 web 化（复用 UI 改 HTTP/WS）+ 联调</td></tr>
<tr><td>W6-7</td><td>老数据迁移 + Playwright UI 测试 + 100 并发压测</td></tr>
<tr><td>W7-8</td><td>部署交付 + 培训 + 试运行验收</td></tr></table>

<h1 class="sec">九、主要风险</h1>
<table><tr><th>风险</th><th>应对</th></tr>
<tr><td>火山 API 限流/配额不足</td><td>提前申请企业配额 + 队列削峰 + 缓存</td></tr>
<tr><td>AI 生成质量不稳定</td><td>沿用框架约束（schema/质量门禁/反模板化）+ 人工确认环节</td></tr>
<tr><td>教育数据合规（等保/本地化）</td><td>支持私有化部署，数据不出校（详见商务方案）</td></tr>
<tr><td>2 个月工期紧</td><td>复用 60-80% 现有代码；UI 自动化与高级监控可二期补</td></tr></table>
`);

/* ═══════════ 文档2：AI 成本细账 ═══════════ */
const doc2 = page('AI 成本细账', '以广州纺校"服装产品传播"专业为例', `
<h1 class="sec">一、计费模型与口径</h1>
<ul>
<li>火山引擎豆包：<b>文本按 token 计费</b>（输入+输出），<b>文生图（seedream）按张计费</b>。</li>
<li><b>图片是绝对大头</b>，文本占比极小（量级差 1-2 个数量级）。本账以图片为主、文本为辅。</li>
<li>部署形态不影响 AI 成本：<b>本地服务器也走火山云 API，按量计费</b>（自建 GPU 跑开源出图不划算，不建议）。</li>
</ul>
<div class="warn"><b>单价声明：</b>下文图片单价为<b>行业参考假设（约 ¥0.15–0.40/张）</b>，文本单价按豆包 pro 量级估算。<b>最终以火山引擎官网实时计费为准</b>，签约前建议向火山确认所需并发配额与企业折扣价。</div>

<h1 class="sec">二、用量模型（服装产品传播专业 · 1 学期）</h1>
<table><tr><th>参数</th><th>取值</th></tr>
<tr><td>1 学期总学时</td><td>72 学时</td></tr>
<tr><td>每门课学时</td><td>4 学时 → 共 <b>18 门课</b></td></tr>
<tr><td>课件规模</td><td>2 学时 ≈ 20 页 PPT</td></tr>
<tr><td>出图率（含修改/重生成）</td><td>2 学时 ≈ <b>40 张图</b> = <b>20 张/学时</b></td></tr></table>
<div class="kpi">
  <div class="c"><div class="n">18</div><div class="l">门课 / 学期</div></div>
  <div class="c"><div class="n">1,440</div><div class="l">课件图 / 学期（72×20）</div></div>
  <div class="c"><div class="n">~90</div><div class="l">设计信息图+微课图 / 学期</div></div>
  <div class="c"><div class="n">≈1,530</div><div class="l">总出图 / 学期 / 专业</div></div>
</div>
<p>折算 <b>≈ 85 张图 / 门课</b>（课件占 ~94%）。文本：每门课 8 阶段约 30 万 token 量级，18 门课约 540 万 token。</p>

<h1 class="sec">三、单价假设与敏感性</h1>
<table><tr><th>项</th><th>低</th><th>中</th><th>高</th></tr>
<tr><td>文生图（元/张）</td><td>¥0.15</td><td>¥0.25</td><td>¥0.40</td></tr>
<tr><td>文本（元/百万 token，混合）</td><td colspan="3">约 ¥1.2–2（豆包 pro 量级）→ 540 万 token ≈ ¥7–11 / 专业学期（可忽略级）</td></tr></table>

<h1 class="sec pagebreak">四、成本测算</h1>
<h2>① 单门课（85 张图 + 文本）</h2>
<table><tr><th>单价档</th><th>图片（85张）</th><th>文本</th><th>合计/门课</th></tr>
<tr><td>低 ¥0.15</td><td>¥12.8</td><td>~¥0.5</td><td><b>≈ ¥13</b></td></tr>
<tr><td>中 ¥0.25</td><td>¥21.3</td><td>~¥0.6</td><td><b>≈ ¥22</b></td></tr>
<tr><td>高 ¥0.40</td><td>¥34.0</td><td>~¥0.8</td><td><b>≈ ¥35</b></td></tr></table>
<h2>② 单专业 · 单学期（18 门课，1,530 张图）</h2>
<table><tr><th>单价档</th><th>图片</th><th>文本</th><th>合计/专业学期</th></tr>
<tr><td>低 ¥0.15</td><td>¥230</td><td>~¥9</td><td><b>≈ ¥240</b></td></tr>
<tr><td>中 ¥0.25</td><td>¥383</td><td>~¥9</td><td><b>≈ ¥390</b></td></tr>
<tr><td>高 ¥0.40</td><td>¥612</td><td>~¥9</td><td><b>≈ ¥620</b></td></tr></table>
<div class="note">即使按高价档，<b>开发完一整门课的 AI 成本也就几十元、一个专业一学期几百元</b>——AI 成本本身不高，但累积到全校规模需计入定价。</div>

<h1 class="sec">五、全校年度估算（100 教师场景）</h1>
<p>按"全校每年新开发的门课数"测算（已有课程复用不重复出图）：</p>
<table><tr><th>采用强度</th><th>全校年新开发门课</th><th>年出图量</th><th>年 AI 成本（中价 ¥0.25）</th><th>高价 ¥0.40</th></tr>
<tr><td>保守</td><td>~400 门课</td><td>~3.4 万张</td><td><b>≈ ¥0.9 万</b></td><td>≈ ¥1.4 万</td></tr>
<tr><td>活跃</td><td>~800 门课</td><td>~6.8 万张</td><td><b>≈ ¥1.7 万</b></td><td>≈ ¥2.7 万</td></tr>
<tr><td>高频</td><td>~1,200 门课</td><td>~10 万张</td><td><b>≈ ¥2.6 万</b></td><td>≈ ¥4 万</td></tr></table>
<div class="hl"><b>结论：</b>一所学校（100 教师活跃使用）年度 AI 调用成本约 <b>¥1–4 万</b>，可控。主要变量是<b>重生成/修改次数</b>（出图率）和<b>新课开发量</b>。</div>

<h1 class="sec">六、成本控制手段</h1>
<ul>
<li><b>缓存复用</b>：相同 imagePrompt 直接复用，重复课件不重复烧图。</li>
<li><b>重生成次数上限</b>：单页配图默认次数封顶，超出提示老师（避免无限刷图）。</li>
<li><b>图质分档</b>：草稿期用低质快出，定稿再出高质，省 token。</li>
<li><b>批量/错峰</b>：队列错峰调用，拿火山更优档位/企业价。</li>
<li><b>用量看板</b>：后台按系/教师统计调用量与费用，超预算预警。</li>
</ul>

<h1 class="sec">七、定价建议（覆盖 AI 成本）</h1>
<p>AI 是按量运营成本，定价须覆盖。建议：</p>
<ul>
<li><b>按系包年</b>：含一定额度 AI 调用（如每系每年 X 万张图），超出按量补。</li>
<li><b>或按课程计费</b>：每开发 1 门完整课收固定费（含 AI）。</li>
<li>年 AI 成本仅 1-4 万，相对开发与硬件投入占比很小，<b>不构成商业障碍</b>，但必须明确写进合同避免"用得越多亏越多"。</li>
</ul>
`);

/* ═══════════ 文档3：学校商务推广方案 ═══════════ */
const doc3 = page('学校商务推广方案', '本地服务器部署 · 100 点并发 · 2 个月交付', `
<h1 class="sec">一、方案概述</h1>
<table><tr><th>项</th><th>内容</th></tr>
<tr><td>部署形态</td><td><b>校内本地服务器私有化部署</b>（数据不出校，满足教育数据合规）</td></tr>
<tr><td>并发规模</td><td><b>100 个点同时在线</b>（架构预留 ≥200 扩展余量）</td></tr>
<tr><td>开发周期</td><td><b>2 个月</b>（定制开发 + 部署 + 培训验收）</td></tr>
<tr><td>技术开发费</td><td><b>¥40 万元（定制开发，一次性）</b></td></tr>
<tr><td>AI 调用</td><td>走火山引擎云 API，按量计费（详见《AI 成本细账》，全校年约 ¥1-4 万）</td></tr></table>

<h1 class="sec">二、本地化部署架构</h1>
<div class="arch">
<div class="layer"><div class="box b1">校内 100 教师 PC<br>浏览器访问（校园网内网）</div></div>
<div class="arrow">▼ 校园网（内网）</div>
<div class="layer"><div class="box b2"><b>校内应用服务器</b>（Docker：前端 + 后端 API + 队列 + Worker + PostgreSQL + MinIO + 监控）</div></div>
<div class="arrow">▼ 仅 AI 请求出校</div>
<div class="layer"><div class="box b5"><b>火山引擎豆包 API</b>（文本 / 文生图）—— 唯一外联</div></div>
</div>
<p><b>数据合规：</b>所有教学数据、课程产物、用户信息<b>全部存校内服务器</b>，仅 AI 生成请求经火山云返回——可满足"数据本地化"要求（如需完全离线，另议本地模型方案，成本与质量另评估）。</p>

<h1 class="sec">三、硬件清单与估价</h1>
<p>100 并发 Web + 队列 + 数据库单机即可承载；<b>AI 走云，无需本地 GPU</b>。</p>
<table><tr><th>设备</th><th>建议配置</th><th>估价（参考）</th></tr>
<tr><td>应用服务器 ×1（主）</td><td>2× 16 核 CPU / 128 GB 内存 / 2 TB NVMe SSD（RAID1）</td><td>¥4–5.5 万</td></tr>
<tr><td>备份/容灾服务器 ×1（可选）</td><td>同主机或稍低配，做热备</td><td>+¥4 万（可选）</td></tr>
<tr><td>千兆交换机 + UPS + 机柜（如校内无）</td><td>—</td><td>¥0.8–1.5 万</td></tr>
<tr><td>备份存储（NAS，可选）</td><td>容灾备份</td><td>+¥0.5–1 万</td></tr>
<tr><td colspan="2"><b>硬件合计</b></td><td><b>单机 ¥5–7 万 / 含容灾 ¥9–13 万</b></td></tr></table>
<div class="note">若学校已有可用服务器/虚拟化平台，硬件费可大幅降低甚至为 0（部署到现有资源）。</div>

<h1 class="sec pagebreak">四、100 并发容量设计</h1>
<table><tr><th>层</th><th>容量说明</th></tr>
<tr><td>Web/API</td><td>100 并发连接对 Node 单机轻松；预留至 200。</td></tr>
<tr><td>数据库</td><td>PostgreSQL 单机支撑百级并发读写无压力。</td></tr>
<tr><td>AI 生成</td><td><b>真正的节流点</b>：经队列按火山配额节流，100 人同时点"生成"会排队有序出图，不会打爆火山（杜绝桌面版的 request burst）。</td></tr>
<tr><td>存储</td><td>2 TB 起，按产物增长可扩。</td></tr></table>

<h1 class="sec">五、实施周期与里程碑（2 个月）</h1>
<table><tr><th>周</th><th>交付</th></tr>
<tr><td>W1-2</td><td>需求确认 · 架构与数据模型设计 · 校内环境对接</td></tr>
<tr><td>W3-5</td><td>后端 + 数据库 + AI 队列 + 认证权限开发</td></tr>
<tr><td>W4-6</td><td>前端 web 化 + 联调</td></tr>
<tr><td>W6-7</td><td>数据迁移 + UI 自动化测试 + 100 并发压测</td></tr>
<tr><td>W7-8</td><td>校内部署 + 教师培训 + 试运行验收</td></tr></table>

<h1 class="sec">六、费用构成与报价</h1>
<table><tr><th>项</th><th>性质</th><th>金额</th></tr>
<tr><td>技术定制开发</td><td>一次性</td><td><b>¥40 万</b></td></tr>
<tr><td>本地服务器硬件</td><td>一次性</td><td>¥5–7 万（已有资源可省）</td></tr>
<tr><td>实施部署 + 教师培训</td><td>一次性</td><td>¥2–4 万</td></tr>
<tr><td colspan="2"><b>一次性合计</b></td><td><b>≈ ¥47–51 万</b></td></tr>
<tr><td>AI 调用费</td><td>年度·按量</td><td>¥1–4 万 / 年</td></tr>
<tr><td>运维与技术支持</td><td>年度</td><td>¥3–6 万 / 年</td></tr>
<tr><td>软件升级维护（可选）</td><td>年度</td><td>约开发费 15% ≈ ¥6 万 / 年</td></tr>
<tr><td colspan="2"><b>年度合计</b></td><td><b>≈ ¥4–16 万 / 年</b></td></tr></table>

<h1 class="sec">七、付款与商务建议</h1>
<ul>
<li><b>开发费 40 万分 3 期：</b>合同签订 30%（¥12 万）→ 验收前 40%（¥16 万）→ 上线验收 30%（¥12 万）。</li>
<li><b>首年含质保</b>：交付后 12 个月免费 bug 修复；次年起按年收运维费。</li>
<li><b>AI 费由学校直连火山结算</b>（透明、按量），或由我方代充按月对账。</li>
<li><b>知识产权</b>：定制部分源码可约定交付/托管（如交付给校方 Gitee 私有仓库）。</li>
</ul>

<h1 class="sec">八、数据合规与售后</h1>
<ul>
<li><b>数据本地化</b>：教学数据/用户信息全存校内，仅 AI 请求出校；可配合学校等保测评。</li>
<li><b>权限与审计</b>：按系/教师分权，操作留痕，管理员可查用量与费用。</li>
<li><b>培训</b>：含 1-2 场教师培训 + 管理员运维培训 + 操作手册（即本套配套文档）。</li>
<li><b>SLA</b>：工作日响应 + 远程支持；可选驻场/季度巡检。</li>
</ul>
<div class="hl"><b>一句话总价（参考）：</b>首年一次性投入约 <b>¥47–51 万</b>（开发 40 万 + 硬件 5-7 万 + 部署培训 2-4 万），之后每年约 <b>¥4–16 万</b>（AI + 运维 + 可选升级维护）。学校已有服务器可进一步压低硬件投入。</div>
`);

fs.writeFileSync(path.join(OUT, '①_Web化技术方案.html'), doc1);
fs.writeFileSync(path.join(OUT, '②_AI成本细账.html'), doc2);
fs.writeFileSync(path.join(OUT, '③_学校商务推广方案.html'), doc3);
console.log('✓ 3 份商务化方案 HTML 已生成');
