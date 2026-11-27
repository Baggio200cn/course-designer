/**
 * flow-labels.js — 课程会话三屏的文案与分屏规则（纯数据 / 纯函数 · 2026-09-29 课程会话重构 B3）
 *
 * 分屏只看 flow.status（后端状态机是唯一权威，见 src/main/v2/course-flow-machine.js）：
 *   第 1 步 开课信息 intake · 第 2 步 课程蓝图 blueprint_pending · 第 3 步 样章 sample_running / sample_review ·
 *   第 4 步 整课与验收 batch_running / acceptance / done；paused / failed 按 resume_to 归到原来那一步。
 * 等待态文案按 required_action.kind 一一对齐（intake_missing / submit_intake / confirm_blueprint / review_sample / accept /
 *   fix_refs / credit_short / segment_failed / resume）——门禁 verify-ui-flow-v1 静态比对后端会写出的每一种 kind 都有文案。
 */
export const STEPS = [
  { n: 1, key: 'intake', title: '备课资料' },
  { n: 2, key: 'blueprint', title: '课程蓝图' },
  { n: 3, key: 'design', title: '教学设计' },
  { n: 4, key: 'sample', title: '课次材料制作' },
  { n: 5, key: 'acceptance', title: '整课汇总与交付' },
];

const STEP_OF_STATUS = {
  intake: 1, blueprint_pending: 2, sample_running: 4, sample_review: 4, batch_running: 5, acceptance: 5, done: 5,
};

/** 当前在第几步（paused / failed 看 resume_to） */
export function stepOf(flow) {
  if (!flow) return 1;
  const st = (flow.status === 'paused' || flow.status === 'failed') ? flow.resumeTo : flow.status;
  if (st === 'blueprint_pending' && flow.plan?.blueprintApproval) return 3;
  return STEP_OF_STATUS[st] || 1;
}

/** 分屏：intake / blueprint / sample / acceptance / stopped（paused、failed 单独一屏，给「继续」和待办） */
export function screenOf(flow) {
  if (!flow) return 'none';
  if (flow.status === 'paused' || flow.status === 'failed') return 'stopped';
  return ({ 1: 'intake', 2: 'blueprint', 3: 'design', 4: 'sample', 5: 'acceptance' })[stepOf(flow)] || 'intake';
}

export const REQUIRED_ACTION_TEXT = {
  intake_missing: '开课信息还缺几项——就地补齐后点「开始排课」',
  submit_intake: '开课信息已齐——点「开始排课」，先安排整门课的课次',
  confirm_blueprint: '请核对各节安排，再确认整门课蓝图。',
  design_lessons: '选择要起草的课次，核对教学设计后逐节确认。',
  review_materials: '选择课次与材料，核对并导出本节成果。',
  review_sample: '所选课次的教学材料已生成，逐份查看，不满意一句话改；满意就点「确认这节课，制作其余课次」',
  accept: '整课已生成——默认只看红黄：红项要重做或去高级模式改，黄项看过后一键确认',
  fix_refs: '课件参考还缺——点「去补课件参考」补齐并确认为正式参考，再回来点「继续」',
  credit_short: '学校 Credit 不够跑完整课——请联系学校管理员购买加油包',
  segment_failed: '这一段没跑完——看下面的原因，处理后点「继续」',
  resume: '课程会话已暂停——点「继续」从停下的地方接着跑',
};

const STAGE_NAME = { schedule: '教学进度表', design: '教学设计', ppt: '课件', lecture: '讲稿', quiz: '测验', homework: '作业', video: '微课' };
export const stageName = (s) => STAGE_NAME[s] || s || '';

/** 在跑的段 → 一句人话 */
export function activityText(activity) {
  if (!activity) return '';
  switch (activity.kind) {
    case 'blueprint_gen': return '正在准备教学进度表…';
    case 'blueprint_revise': return activity.args?.generateMissing ? '正在生成所选课次的教学设计…' : '正在修改教学设计…';
    case 'sample': return 'AI 正在生成所选课次的教学材料（课件 → 讲稿 → 测验 → 作业 → 微课）…';
    case 'batch': return `AI 正在整课生成：${stageName(activity.stage)}…`;
    case 'rework': return `AI 正在重做${activity.args && activity.args.item ? `（${itemLabel(activity.args.item)}）` : ''}…`;
    default: return 'AI 正在处理…';
  }
}

/** 'L3:ppt' → 第 3 节 课件 */
export function itemLabel(key) {
  const m = /^L(\d+):([a-z]+)$/.exec(String(key || ''));
  return m ? `第 ${m[1]} 节 ${stageName(m[2])}` : String(key || '');
}

/** required_action.items 可能是字符串或 {lessonNumber, stage, reason} → 一行字 */
export function actionItemText(it) {
  if (it == null) return '';
  if (typeof it === 'string') return it;
  const head = it.lessonNumber ? `第 ${it.lessonNumber} 节${it.stage ? ' ' + stageName(it.stage) : ''}` : '';
  return [head, it.reason || it.error || it.status || ''].filter(Boolean).join('：');
}

/** 与后端 review.handlers REJECT_REASONS 同一组 code（BatchReviewPanel 同一套中文） */
export const REJECT_REASONS = [
  ['case-too-generic', '案例太泛，没有具体品牌/人物'],
  ['practice-unclear', '实操环节说不清做什么、交什么'],
  ['not-match-standard', '内容和我的课标对不上'],
  ['hours-unreasonable', '学时/时间分配不合理'],
  ['ideological-stiff', '思政部分生硬'],
];

/** 高级模式视图开关（localStorage yk:flow:<课程 id>=advanced；隐私窗口 / 存储被禁时安静失效） */
export function readAdvanced(notebookId) {
  try { return window.localStorage.getItem(`yk:flow:${notebookId}`) === 'advanced'; } catch (_) { return false; }
}
export function writeAdvanced(notebookId, on) {
  try {
    if (on) window.localStorage.setItem(`yk:flow:${notebookId}`, 'advanced');
    else window.localStorage.removeItem(`yk:flow:${notebookId}`);
  } catch (_) { /* 存储不可用：本次会话内仍按内存状态切换 */ }
}
