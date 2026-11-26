/**
 * StageHeader.jsx — v4.8 三栏归位 · 中栏环节头（2026-09-06 学校端反馈 4）
 *
 * 取代原「课程标题块 + 服务器路径 + 九宫格」：中栏从第一像素起就是当前环节。
 *   · 一句话"这一步做什么"写死在头部（新手第一眼知道自己在哪）
 *   · 四段式横条（生成 → 复核 → 修改 → 确认）用现有 counts / state 推导卡在哪一段
 *   · 助手头像、强制解锁下游、数据未加载提示（F83）、阻塞卡：原功能原样搬，只换位置
 * 纯展示；不新增 IPC。
 */
import React from 'react';
import WorkflowRole from '../assistant/WorkflowRole';

// "这一步做什么"——每个环节一句人话（老师视角，不出现内部术语）
export const STAGE_ONE_LINER = {
  material: '把课标、教材、往期教案整个文件夹拖进来，AI 分类打标并回填课程信息；没有资料也可以直接跳到进度表。',
  schedule: 'AI 按总学时和每次课学时排出课次、章节、实训；你改表头和节次，确认后它就是后面所有环节的节次真相。',
  design: '按节生成教学设计（教学环节）与考核权重；复核没过的地方 AI 先修，你只看红黄项，然后确认。',
  ppt: 'AI 先按每节教学设计出课件骨架 → 系统零 AI 复核 → 你只看复核没过的地方 → 确认后配图、导出。',
  lecture: '按课件逐页生成教师口播稿；可对话精修、标最终版；确认后解锁测验 / 作业 / 微课。',
  quiz: '基于每页课件与讲稿出题（每页 1-2 题 + 综合题）；复核后确认、导出。',
  homework: '基于讲稿要点出 3-5 道作业（每学时 30-60 分钟练习量）；复核后确认、导出。',
  video: '按节生成微课脚本、分镜与即梦提示词；全部节确认后解锁实施报告。',
  report: '系统汇编前八个环节的产物与数字，你只填实施成效；在版式预览上直接改，导出 HTML / PDF / Word。',
};

/**
 * 四段式推导（只用现有信号，不臆造）：
 *   生成 done  = 有主产物
 *   复核 done  = 有主产物 且 状态不是 blocked / review_needed
 *   修改       = 复核没过时才有事做；这里跟随复核（没有独立信号，不假装知道）
 *   确认 done  = 已确认数 == 总数（>0）
 */
export function deriveFourSteps({ counts, state }) {
  const total = Number(counts?.total) || 0;
  const confirmed = Number(counts?.confirmed) || 0;
  const key = state?.key || '';
  const genDone = total > 0;
  const reviewDone = genDone && key !== 'blocked' && key !== 'review_needed';
  const confirmDone = genDone && confirmed >= total;
  const steps = [
    { k: 'gen', label: '生成', done: genDone, sub: genDone ? `${total} 份` : '' },
    { k: 'review', label: '复核', done: reviewDone, sub: genDone && !reviewDone ? (state?.label || '有问题要看') : '' },
    { k: 'fix', label: '修改', done: reviewDone, sub: genDone && !reviewDone ? 'AI 先修 · 你批' : '' },
    { k: 'confirm', label: '确认', done: confirmDone, sub: genDone ? `${confirmed}/${total}` : '' },
  ];
  const curIdx = steps.findIndex((s) => !s.done);
  return { steps, curIdx: curIdx === -1 ? steps.length - 1 : curIdx, allDone: curIdx === -1 };
}

const REASON_TEXT = {
  'course-context-confirmed': '备课空间的课程语境档案重新确认了',
  'schedule-confirmed': '教学进度表重新确认了',
  'design-confirmed': '教学设计重新确认了',
  'design-batch-confirmed': '教学设计批量确认了',
  'ppt-confirmed': '课件重新确认了',
  'ppt-batch-confirmed': '课件批量确认了',
  'lecture-confirmed': '讲稿重新确认了',
  'lecture-batch-confirmed': '讲稿批量确认了',
  'quiz-confirmed': '测验重新确认了', 'quiz-edited': '测验改过了',
  'homework-confirmed': '作业重新确认了', 'homework-edited': '作业改过了',
  'video-confirmed': '微课重新确认了',
};
export function humanReason(reason) { return REASON_TEXT[String(reason || '')] || (reason ? `上游改过（${reason}）` : ''); }

export default function StageHeader({
  index = 0,
  card,
  counts,
  generating = false,
  avatarRole,
  avatarName,
  onAssistant,
  showForceUnlock = false,
  onForceUnlock,
  loadFails = [],
  onReloadCtx,
  dirtyCount = 0,
  dirtyReason = '',
  autoPathCount = 0,
  onImportReplace,
}) {
  if (!card) return null;
  const state = card.state || {};
  const showSteps = card.key !== 'material';   // 备课空间是"上传 + 校对"，不是四段式
  const { steps, curIdx } = deriveFourSteps({ counts, state });
  if (dirtyCount > 0) { const r = steps.find((x) => x.k === 'review'); if (r) { r.done = false; r.sub = `上游改了 · ${dirtyCount} 份需重看`; } }
  const reasonText = humanReason(dirtyReason);
  return (
    <section className="v48-shead" data-testid="v48-stage-header" data-stage={card.key}>
      <div className="v48-shead-row">
        <div className="v48-shead-main">
          <div className="v48-shead-title">
            <span className="v48-shead-idx">{String(index + 1).padStart(2, '0')}</span>
            <h2>{card.title}</h2>
            <span className="v48-shead-hint">{card.hint}</span>
            {generating
              ? <span className="v2-step-badge v2-badge-generating">AI 生成中…</span>
              : <span className={`v2-step-badge v2-badge-tone-${state.tone || 'neutral'}`}>{state.label || ''}</span>}
          </div>
          <p className="v48-shead-line">这一步：{STAGE_ONE_LINER[card.key] || card.hint}</p>
        </div>
        {onImportReplace && ['design', 'ppt', 'lecture'].includes(card.key) ? (
          <button type="button" className="v2-btn v2-btn-secondary v48-shead-import" data-testid="v48-import-btn" onClick={onImportReplace}
            title="手上已有课件 / 教案 / 讲稿？导入替代 AI 生成（第④批 · 导入替代生成）">📎 已有文件？导入替代生成</button>
        ) : null}
        {avatarRole ? (
          <button type="button" className="v48-shead-avatar"
            aria-label={`查看${avatarName || '助手'}的功能介绍`}
            title={`${avatarName || '助手'} · 查看本环节功能介绍`}
            style={{ padding: 0, display: 'grid', placeItems: 'center', background: 'white' }}
            onClick={onAssistant}>
            <WorkflowRole role={avatarRole} size={36} />
          </button>
        ) : null}
      </div>

      {showSteps ? (
        <div className="v48-steps" data-testid="v48-steps">
          {steps.map((s, i) => (
            <div key={s.k} className={`v48-step${s.done ? ' ok' : ''}${i === curIdx && !s.done ? ' cur' : ''}`}>
              <i>{s.done ? '✓' : i + 1}</i>
              <span>{s.label}{s.sub ? ` · ${s.sub}` : ''}</span>
            </div>
          ))}
        </div>
      ) : null}

      {/* F83：加载失败可见化——人话，不是内部字段名 */}
      {loadFails.length ? (
        <div className="v48-banner warn" role="status">
          <span>有 {loadFails.length} 项数据没有加载出来，页面可能显示不全。</span>
          <button type="button" className="v2-btn v2-btn-xs" onClick={onReloadCtx} title={loadFails.join('\n')}>🔄 重新加载</button>
        </div>
      ) : null}

      {/* v4.8 第②批：上游改了 → 本环节产物需重看（依赖图失效传播；确认即视为重看过） */}
      {dirtyCount > 0 ? (
        <div className="v48-banner warn" role="status" data-testid="v48-dirty-banner">
          <span>⚠ 上游环节改过，这里有 {dirtyCount} 份产物需要重看{reasonText ? `（${reasonText}）` : ''}。</span>
          <span className="v48-banner-sub">到批量复核看一眼；点确认就算重看过。</span>
        </div>
      ) : null}
      {/* v4.8 第②批：自动铺路的产物未经老师复核 */}
      {autoPathCount > 0 ? (
        <div className="v48-banner auto" role="status" data-testid="v48-autopath-banner">
          <span>🤖 这一环节的 {autoPathCount} 份产物由 AI 自动铺路生成，还没经你复核。</span>
          <span className="v48-banner-sub">看一眼没问题，点右下角「我看过了」（已自动确认的）或「确认」（复核有提醒的）。实施报告要求全部看过。</span>
        </div>
      ) : null}
      {/* 阻塞卡：原「阻塞行动卡」，去掉已下线的 Agent 一键生成按钮 */}
      {state.key === 'blocked' ? (
        <div className="v48-banner danger" role="alert">
          <span>这一步卡住了：{state.detail}</span>
          <span className="v48-banner-sub">先看下方红色提示把问题处理掉，再点确认。</span>
        </div>
      ) : null}

      {/* D9.3：质检卡住时的手动放行（原九宫格卡片右下角的小按钮，原功能原样搬） */}
      {showForceUnlock ? (
        <div className="v48-force">
          <button type="button" className="v48-force-btn" onClick={onForceUnlock}
            title="跳过质量门槛，强制让下一环节可点（适合质检误报或老师已确认通过的情况）">⚙ 强制解锁下一环节</button>
        </div>
      ) : null}
    </section>
  );
}
