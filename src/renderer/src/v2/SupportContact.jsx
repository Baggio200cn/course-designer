import React, { useState } from 'react';

const phone = '19129910199';
const email = 'zhaoliang690816@gmail.com';

export default function SupportContact({ issue, jobId }) {
  const [description, setDescription] = useState('');
  const task = Number.isSafeInteger(Number(jobId)) && Number(jobId) > 0 ? Number(jobId) : null;
  const subject = `驭课支持 · ${issue}${task ? ' · 任务 #' + task : ''}`;
  const body = [
    `故障环节：${issue}`,
    task ? `任务编号：#${task}` : '任务编号：尚未取得',
    '',
    description.trim() || '请补充刚才执行的操作和看到的现象。',
  ].join('\n');

  return <details className="v2-support-contact">
    <summary>联系管理员</summary>
    <p><a href={`tel:${phone}`}>拨打 {phone}</a> · {email}</p>
    <label>补充故障经过
      <textarea rows={3} value={description} maxLength={600}
        onChange={event => setDescription(event.target.value)}
        placeholder="例如：上传资料后，备课审核停在第 2 组。" />
    </label>
    <p>邮件会带上故障环节和可用的任务编号。请勿填写密钥或上传课程原文。</p>
    <a href={`mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>打开邮件草稿</a>
  </details>;
}
