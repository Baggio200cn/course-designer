import React from 'react';
import WorkflowRole from './assistant/WorkflowRole';
import { stageAssistantTeacher } from './StageAssistant';

// 从状态文案推断助手"表情/状态"
export function deriveAssistantState(status) {
  const s = String(status || '');
  if (!s.trim()) return 'idle';
  if (/❌|失败|出错|错误|无法|未能|⚠/.test(s)) return 'error';
  if (/✅|已完成|完成|已生成|已保存|成功|就绪/.test(s)) return 'done';
  if (/\.{2,}|…|正在|生成中|审核中|处理中|请稍候|请耐心等待|⏳|🤖/.test(s)) return 'busy';
  return 'done'; // 有内容但无明显标志 → 视作"已就绪"
}

// 去掉文案开头的状态 emoji（头像已表达状态，避免重复）
export function stripLeadingStatusEmoji(status) {
  return String(status || '').replace(/^[\s🤖⏳✅❌⚠️📝✨🎙]+/u, '').trim();
}

const STATE_LABEL = { idle: '待命中', busy: '处理中', done: '已完成', error: '出错了' };

export default function AssistantStatusAvatar({ stage, status }) {
  const teacher = stageAssistantTeacher(stage) || '助手';
  const state = deriveAssistantState(status);
  const text = stripLeadingStatusEmoji(status) || `${teacher} ${STATE_LABEL[state]}`;
  return (
    <span className={`v2-assist-status v2-assist-${state}`}>
      <span className="v2-assist-ava-wrap" title={`${teacher} · ${STATE_LABEL[state]}`}>
        <WorkflowRole role={stage} size={30} className="v2-assist-ava" />
        <span className="v2-assist-badge" aria-hidden="true" />
      </span>
      <strong className="v2-assist-text">{text}</strong>
    </span>
  );
}
