/**
 * HelpPanel.jsx — v4.5.1 · 2026-07-10
 *
 * app 内中文帮助中心（替代原生英文 Help 菜单）。
 * 由顶栏「❓ 帮助」按钮打开，左侧分栏导航 + 右侧文档。
 * 二级页面统一返回：左上角「← 返回」。
 *
 * 内容为静态使用文档，不涉及任何教学参数（H14 不适用）。
 * 应用版本单一来源：package.json version（vite define 注入 __APP_VERSION__，发版零手改）。
 */
'use strict';
import React, { useState } from 'react';

export const APP_VER = 'v' + __APP_VERSION__;

const TABS = [
  { key: 'start', icon: '🚀', label: '快速上手' },
  { key: 'flow', icon: '🧭', label: '8 阶段流程' },
  { key: 'api', icon: '🔑', label: 'API 配置指南' },
  { key: 'faq', icon: '❓', label: '常见问题' },
  { key: 'about', icon: 'ℹ️', label: '关于驭课' },
];

const STAGE_DOC = [
  ['① 教学进度表', '上传学校的进度表 Word 或从空白开始。AI 按【总学时 ÷ 每次课学时】算出实际次数（含章节 / 方法 / 重难点 / 实训），是后续 7 个阶段的起点。'],
  ['② 教学设计', '整门课级别的五段教学法（导入 / 讲授 / 实训 / 评价 / 拓展）+ 考核权重。也可「导入已有设计」（上传 docx 或粘贴），AI 忠实结构化，不乱改。'],
  ['③ 教学课件', '基于教学设计生成页级 PPT 框架 + 配图，可逐页浏览 / 编辑，一键导出 pptx（带图、带中文图注）。'],
  ['④ 课堂讲稿', '基于 PPT 逐页生成教师口播稿。支持正式稿朗读（卡通老师 + 语速，可选真声复刻）。'],
  ['⑤ 在线测验', 'AI 基于每页 PPT + 讲稿出题（每页 1–2 题 + 综合题），可导出互动 HTML 测验。'],
  ['⑥ 课后作业', 'AI 基于讲稿出 3–5 道作业（每学时约 30–60 分钟练习量）。'],
  ['⑦ 微课视频', '脚本 + 分镜 + 即梦提示词 + 拍摄 + 剪辑方案，可导出微课 Word。'],
  ['⑧ 教学实施报告', 'AI 自动汇总前 7 阶段产物，老师手填实施成效（红字待填处），生成完整报告。'],
];

const API_DOC = [
  ['1. API Key', '平台（火山引擎 / 豆包 Ark）分配的密钥。文本、图片、视频三类能力统一用它鉴权。填这一个就够开始用。'],
  ['2. 文本类 Endpoint', '教学框架 / 讲稿 / PPT 文案 / 信息图文案 / Vision 审核都走它。填 ep- 形式的多模态文本端点（如 doubao-seed 系列）。'],
  ['2.1 正式稿专用 Endpoint（可选）', '只给「正式讲演稿」用。建议填更快更便宜的非 reasoning 模型（如 doubao-1.5-pro-32k），避免推理过慢 / burst 限流。留空则与上面共用。'],
  ['3. 图片生成 Endpoint', '信息图、PPT 配图候选图走它。填支持图像生成的 ep- 端点。'],
  ['4. 视频类 Endpoint', '视频生成 / 桥接能力走它。填支持视频任务的 ep- 端点。'],
  ['5. 声音复刻 API Key（可选）', '火山「语音技术 → 声音复刻」控制台 →「API 调用」里的 x-api-key（UUID）。不填则讲稿朗读只用系统音色。'],
  ['6. 声音复刻音色 ID（可选）', '声音复刻控制台训练后得到的音色 ID（S_ 开头）。'],
];

const FAQ_DOC = [
  ['打不开 / 白屏怎么办？', '先确认右上「API 配置」已填好 Key 和文本 Endpoint。仍白屏时按 F12 打开开发者控制台（Console），把红色报错截图发我们排查。'],
  ['PPT 配图出现乱码 / 花屏？', '多为配图端点未配置或生图失败。到「API 配置」检查图片生成 Endpoint；单页可在课件阶段「重新配图」。系统对乱码有门槛检测，会拦截明显异常的图。'],
  ['导出时被拦住、提示"交付门禁"？', '这是质量保护：检测到空心页 / 占位话术 / 页数异常等会拦截导出，并列出问题页清单。按提示回到对应阶段补齐或重生成后再导。'],
  ['怎么看开发者控制台（自查报错）？', '按 F12（或 Ctrl+Shift+I）打开 / 关闭开发者工具，切到 Console 标签即可看到运行日志与报错。'],
  ['数据存在哪？换电脑怎么办？', '课程数据存本机 JSON 文件，产出物导出到你选的工作区目录。换机时把工作区目录一起拷走即可。'],
];

function DocList({ items }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {items.map(([title, body]) => (
        <div key={title} className="yk-help-item">
          <div className="yk-help-item-title">{title}</div>
          <div className="yk-help-item-body">{body}</div>
        </div>
      ))}
    </div>
  );
}

export default function HelpPanel({ onClose }) {
  const [tab, setTab] = useState('start');

  return (
    <div className="v2-modal-mask" onClick={onClose}>
      <div className="yk-help" onClick={(e) => e.stopPropagation()}>
        <div className="yk-help-head">
          <div className="yk-head-left">
            <button className="yk-back" onClick={onClose}>← 返回</button>
            <h3>❓ 帮助中心</h3>
          </div>
          <span className="yk-help-ver">驭课 Agent {APP_VER}</span>
        </div>
        <div className="yk-help-body">
          <nav className="yk-help-nav">
            {TABS.map((t) => (
              <button
                key={t.key}
                className={`yk-help-tab${tab === t.key ? ' is-active' : ''}`}
                onClick={() => setTab(t.key)}
              >
                <span className="ic">{t.icon}</span>{t.label}
              </button>
            ))}
          </nav>
          <div className="yk-help-content">
            {tab === 'start' && (
              <div>
                <h4 className="yk-help-h">3 步开始用驭课</h4>
                <ol className="yk-help-steps">
                  <li><strong>装好 + 打开</strong>：双击桌面「驭课 Agent」图标启动。</li>
                  <li><strong>配 API</strong>：点右上「API 配置」，至少填 <em>API Key</em> 和 <em>文本类 Endpoint</em>，保存。（详见左侧「API 配置指南」）</li>
                  <li><strong>新建课程走 8 阶段</strong>：点「新建教学进度表」，上传学校进度表 Word 或从空白开始，然后按 ①→⑧ 逐阶段生成、确认、导出。</li>
                </ol>
                <div className="yk-help-tip">💡 每个阶段确认后才解锁下一步；随时可点左上「← 返回」回到课程首页。</div>
              </div>
            )}
            {tab === 'flow' && (
              <div>
                <h4 className="yk-help-h">一门课，8 个阶段产出物</h4>
                <DocList items={STAGE_DOC} />
              </div>
            )}
            {tab === 'api' && (
              <div>
                <h4 className="yk-help-h">API 配置逐项说明</h4>
                <div className="yk-help-tip" style={{ marginBottom: 14 }}>
                  最少只需填 <strong>1. API Key</strong> + <strong>2. 文本类 Endpoint</strong> 即可跑通文本类全流程；图片 / 视频 / 声音复刻按需再填。
                </div>
                <DocList items={API_DOC} />
              </div>
            )}
            {tab === 'faq' && (
              <div>
                <h4 className="yk-help-h">常见问题</h4>
                <DocList items={FAQ_DOC} />
              </div>
            )}
            {tab === 'about' && (
              <div>
                <h4 className="yk-help-h">关于驭课 Agent</h4>
                <p className="yk-help-p">
                  驭课 Agent 是面向职业院校教师的 AI 辅助课程开发工具：从教学进度表出发，一条链路走完教学设计、课件、讲稿、测验、作业、微课、实施报告 8 个阶段，每步产物可预览、编辑、导出。
                </p>
                <DocList items={[
                  ['当前版本', APP_VER],
                  ['数据存储', '课程数据存本机 JSON 文件；导出物落在你选择的工作区目录。'],
                  ['开发者控制台', '按 F12 或 Ctrl+Shift+I 打开 / 关闭，用于自查运行报错。'],
                  ['质量保护', '导出前有「交付门禁」，拦截空心页 / 占位话术 / 页数异常等低质量产物。'],
                ]} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
