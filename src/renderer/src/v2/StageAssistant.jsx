import React from 'react';
import WorkflowRole from './assistant/WorkflowRole';

export const STAGE_ASSISTANT = {
  material: {
    teacher: '备课助手', role: '备课资料指导员',
    intro: '你说明教学打算，我帮助阅读资料、区分用途、配对同一课次的课件与讲稿，并把有原文依据的疑问交给你决定。采用后保留原文与选择，资料变化时再检查相关成果。',
  },
  schedule: {
    teacher: '课程蓝图助手', role: '课程开发指导员',
    intro: '这一步是「教学进度表」——8 阶段的起点。按你填的「总学时 ÷ 每次课学时」自动算出实际课次，生成含章节 / 授课方式 / 重难点 / 实训类目的整学期进度表。表格里每一格都能直接改，改完点「保存」。',
  },
  design: {
    teacher: '教学设计助手', role: '教学设计指导员',
    intro: '「教学设计」阶段，我会按本节内容与授课方式编排课中教学环节（广纺织课程沿用五段法），帮你生成整门课级的教学设计，含三维目标、考核权重、思政元素，还能一键生成国风教育信息图嵌入 Word。',
  },
  ppt: {
    teacher: '课件助手', role: '教学设计指导员',
    intro: '「教学课件」阶段。基于教学设计做页级 PPT 规划，每页含标题 / 要点 / 讲者备注，并能一键调 AI 批量配图（豆包 seedream），最终导出 .pptx。',
  },
  lecture: {
    teacher: '讲稿助手', role: '教学设计指导员',
    intro: '「课堂讲稿」阶段。以 PPT 骨架为主线，逐页生成「教师讲述 + 课堂动作」逐字稿。正式稿确认后，可以点「朗读」用标准语速试听节奏，方便你打磨课堂语言。',
  },
  quiz: {
    teacher: '测验助手', role: '教学实施顾问',
    intro: '「在线测验」阶段会基于 PPT 骨架 + 讲稿，整节课精选 3-5 道核心题（一次课 80 分钟题量精简，不逐页出题），题型在单选 / 多选 / 判断 / 填空 / 简答中灵活选用，导出可交互的 HTML 翻卡练习。',
  },
  homework: {
    teacher: '作业助手', role: '教学实施顾问',
    intro: '「课后作业」阶段。基于讲稿要点和 PPT 骨架，按学时算量生成分层作业，每道含交付物要求 + 评分要点 + 参考答案，导出 Word。',
  },
  video: {
    teacher: '教学视频助手', role: '教学实施顾问',
    intro: '「微课视频」阶段。生成 60-90 秒微课整套方案：旁白脚本（开场 / 主体 / 收尾）+ 分镜表 + 即梦提示词 + 拍摄指南 + 剪辑指南，可一键复制即梦提示词去出图，也能导出 Word。',
  },
  report: {
    teacher: '教学实施报告', role: '质量复盘官',
    intro: '「教学实施报告」是最后一步，需要前面 7 个阶段全部「确认」后才解锁。我会自动汇总上游 7 阶段产物，你再手填实施成效与教学反思，最后导出 Word / Markdown / HTML / PDF 四种格式。',
  },
};

export function stageAssistantTeacher(stage) {
  return STAGE_ASSISTANT[stage]?.teacher || '';
}

export function StageAssistant({ stage, onClose }) {
  const info = STAGE_ASSISTANT[stage];
  if (!info) return null;
  return (
    <div className="v2-assistant-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="v2-assistant-card" onClick={(e) => e.stopPropagation()}>
        <button className="v2-assistant-close" onClick={onClose} aria-label="关闭">✕</button>
        <div className="v2-assistant-head">
          <WorkflowRole role={stage} size={64} className="v2-assistant-avatar" />
          <div>
            <div className="v2-assistant-name">{info.teacher}</div>
            <div className="v2-assistant-role">{info.role}</div>
          </div>
        </div>
        <div className="v2-assistant-bubble">{info.intro}</div>
        <button className="v2-assistant-ok" onClick={onClose}>知道了</button>
      </div>
    </div>
  );
}

export default StageAssistant;
