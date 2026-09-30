<!--
  老师点「不满意」时勾的原因 → 偏好规范句（2026-09-30 课程会话重构 D1 · 确定性映射，零 AI）。
  代码只按「- 原因码：规范句」逐行读（services/teacher-prefs.service.js · rejectReasonPrefs）；原因码与 review.handlers REJECT_REASONS 同一组。
  规范句要求：祈使句、≤ 120 字、不含任何教学参数数字（H14）、不编素材。改这里 = 改注入 prompt 的文字，按 prompt 变更走（H5 / H15）。
  「other」不映射：老师自己写的那句话本身就是偏好原话。
-->
- case-too-generic：案例要具体到真实的品牌、人物或场景，不要用泛泛而谈的例子
- practice-unclear：实操环节要写清楚学生具体做什么、最后交什么成果
- not-match-standard：内容要对齐本课程的课程标准和本节教学目标
- hours-unreasonable：各环节的时间分配要合理，并与本节学时相符
- ideological-stiff：思政元素要自然融入专业内容，不要生硬说教
