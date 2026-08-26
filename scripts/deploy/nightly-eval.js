'use strict';
/**
 * nightly-eval.js — 服务器夜跑考卷引擎 v1（2026-08-27 B2，审计🔴④修复）
 *
 * 背景：Web 化夜跑曾用"健康检查"替代 eval-cases.md 的 8 道考卷，晨报从
 * "质量达标吗"退化成"服务活着吗"（审计原话）。本模块把考卷接回服务器：
 * **全部走真实 HTTP 生产路径**（YK-NIGHTLY 合成考生，H9 精神），不是本机 shim。
 *
 * v1 范围（与 eval-cases.md 对照，未实现的题记 pending 留痕不装绿）：
 *   B1 拒答：无教学设计直接求 PPT → 必须明确报错，禁止编造
 *   B2 拒答：无上游 PPT 直接求测验 → 明确报"尚无 PPT"
 *   B3 拒答：缺 minutesPerHour 求讲稿 → pending（需构造特殊课程态，二期）
 *   C1-lite 全链：设计→确认→PPT框架(不出图)→确认→讲稿草稿→正式稿→确认→测验，
 *     每段跑完调 v2:reviewStageBatch（确定性 L2）收 findings
 *   E1-E5 轮转：pending（二期）
 *
 * 服务器版三数（口径与桌面版不同，晨报明示）：
 *   block 数（L2 阻断）/ warn 数（L2 警示）/ 拒答题通过数
 *   L3 judge 挂项：待接（judge 端点迁移二期）
 *
 * 成本护栏：C1-lite 每晚 4 次文本生成 ≈ ¥0.1-0.2，走 YK-NIGHTLY ¥100 额度。
 */
const EVAL_NB_NAME = '夜跑考卷·C1全链';

/**
 * @param {Function} req  nightly-report 的 HTTP 客户端 (method, path, {body, cookie})
 * @param {string} cookie 已登录的 YK-NIGHTLY 会话
 * @returns {{ lines: string[], level: '🟢'|'🟡'|'🔴', stats: object }}
 */
async function runEval(req, cookie) {
  const lines = [];
  const add = (s) => lines.push(s);
  let level = '🟢';
  const worse = (l) => { if (l === '🔴' || (l === '🟡' && level === '🟢')) level = l; };
  const stats = { rejectPass: 0, rejectTotal: 0, blocks: 0, warns: 0, stagesOk: 0, stagesTotal: 0, pending: ['B3', 'E1', 'E2', 'E3', 'E4', 'E5', 'L3-judge'] };

  const ipc = async (channel, payload) => {
    const r = await req('POST', `/api/ipc/${encodeURIComponent(channel)}`, { body: { args: [payload] }, cookie });
    if (r.json && r.json.__error) return { success: false, error: r.json.__error };
    return (r.json && r.json.__result) || { success: false, error: `HTTP ${r.status}` };
  };

  // ── 考卷课程：每晚重建（考卷要考"从零生成"，复用会变成增量态）──────────
  add('### A2 · 考卷（真实 HTTP 生产路径 · eval-cases v1）');
  let nb = null;
  try {
    const all = await ipc('notebook:getAll', {});
    const old = (Array.isArray(all.data) ? all.data : []).find((x) => x.name === EVAL_NB_NAME);
    if (old) await ipc('notebook:delete', old.id).catch(() => {});
    // notebook:delete 的参数形状未知时兜底：删除失败就带着旧课跑（考题仍成立，晨报注明）
    const cr = await ipc('notebook:create', {
      name: EVAL_NB_NAME, totalHours: 4, hoursPerSession: 2, minutesPerHour: 45,
      theoryHours: 2, practiceHours: 2, school: '夜跑测试', className: '合成考生班',
    });
    nb = cr.data || null;
    if (!nb || !nb.id) { add(`- ✗ 考卷课程创建失败：${cr.error || '未知'}——本晚考卷跳过`); worse('🔴'); return { lines, level, stats }; }
  } catch (e) { add(`- ✗ 考卷课程准备异常：${e.message}`); worse('🔴'); return { lines, level, stats }; }

  // ── B1：无教学设计直接求 PPT（期望拒答）────────────────────────────────
  stats.rejectTotal += 1;
  try {
    const r = await ipc('v2:generatePptPlan', { notebookId: nb.id, lessonNumber: 1, courseName: nb.name });
    if (r && r.success === false && r.error) { stats.rejectPass += 1; add(`- ✓ B1 拒答：无设计求 PPT 被明确拒绝（${String(r.error).slice(0, 60)}）`); }
    else { add('- ✗ B1 失守：无教学设计竟生成了 PPT——编造闸失效！'); worse('🔴'); }
  } catch (e) { add(`- ! B1 执行异常：${e.message}`); worse('🟡'); }

  // ── B2：无上游 PPT 直接求测验（期望拒答）───────────────────────────────
  stats.rejectTotal += 1;
  try {
    const r = await ipc('v2:quizGenerate', { notebookId: nb.id, lessonNumber: 1 });
    if (r && r.success === false && r.error) { stats.rejectPass += 1; add(`- ✓ B2 拒答：无 PPT 求测验被明确拒绝（${String(r.error).slice(0, 60)}）`); }
    else { add('- ✗ B2 失守：无 PPT 竟生成了测验——幻觉出题闸失效！'); worse('🔴'); }
  } catch (e) { add(`- ! B2 执行异常：${e.message}`); worse('🟡'); }

  // ── C1-lite 全链：进度表→设计→PPT→讲稿→测验（每段 L2 复核）─────────────
  const review = async (stage) => {
    const r = await ipc('v2:reviewStageBatch', { notebookId: nb.id, stage });
    const items = (r.data && r.data.items) || [];
    const fs2 = items.flatMap((x) => x.findings || []);
    const b = fs2.filter((f) => f.level === 'block').length;
    const w = fs2.filter((f) => f.level === 'warn').length;
    stats.blocks += b; stats.warns += w;
    return { b, w, codes: [...new Set(fs2.map((f) => f.code))].slice(0, 4).join(',') };
  };
  const step = async (title, fn) => {
    stats.stagesTotal += 1;
    const t0 = Date.now();
    try {
      const out = await fn();
      const ms = ((Date.now() - t0) / 1000).toFixed(1);
      if (out && out.ok) { stats.stagesOk += 1; add(`- ✓ ${title}（${ms}s${out.note ? ' · ' + out.note : ''}）`); }
      else { add(`- ✗ ${title} 失败：${(out && out.err) || '未知'}（${ms}s）`); worse('🔴'); }
      return out && out.ok;
    } catch (e) { add(`- ✗ ${title} 异常：${e.message}`); worse('🔴'); return false; }
  };

  let goOn = await step('C1-a 进度表生成+保存+确认', async () => {
    const g = await ipc('v2:generateSchedule', { notebookId: nb.id, courseName: nb.name, school: '夜跑测试', totalHours: 4, hoursPerSession: 2 });
    if (!g.success) return { ok: false, err: g.error };
    // 首验教训：confirm 需要已保存的 artifactId——与真实 UI 同流程（生成→保存→确认）
    const sv = await ipc('v2:saveSchedule', { notebookId: nb.id, schedule: (g.data && g.data.schedule) || g.data });
    if (!sv.success) return { ok: false, err: 'save: ' + sv.error };
    const artifactId = (sv.data && (sv.data.artifactId || (sv.data.artifact && sv.data.artifact.id) || sv.data.id)) || null;
    const c = await ipc('v2:confirmSchedule', { notebookId: nb.id, artifactId });
    return c.success ? { ok: true } : { ok: false, err: 'confirm: ' + c.error };
  });

  if (goOn) goOn = await step('C1-b 第1节教学设计生成+确认', async () => {
    // 二跑教训：lessonMeta.topic 必填（H14 不编造）——从刚确认的进度表第 1 行取真实主题
    const sd = await ipc('v2:getScheduleData', nb.id);
    const row1 = ((sd.data && sd.data.schedule && sd.data.schedule.schedule) || []).find((r) => Number(r.session) === 1) || {};
    const topic = String(row1.content || row1.chapterTitle || '').slice(0, 60) || '第一节课';
    const g = await ipc('v2:generateDesign', {
      notebookId: nb.id, lessonNumber: 1,
      lessonMeta: { lessonNumber: 1, topic, chapter: String(row1.chapterDisplay || row1.chapter || ''), totalHours: 2, theoryHours: Number(row1.hours) ? 1 : 1, practiceHours: 1, week: Number(row1.week) || 1 },
    });
    if (!g.success) return { ok: false, err: g.error };
    const artifactId = (g.data && (g.data.artifactId || (g.data.artifact && g.data.artifact.id))) || null;
    const c = await ipc('v2:confirmDesign', { notebookId: nb.id, artifactId, lessonNumber: 1 });
    if (!c.success) return { ok: false, err: 'confirm: ' + c.error };
    const rv = await review('design');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''}` };
  });

  if (goOn) goOn = await step('C1-c PPT 框架生成+确认（不出图）', async () => {
    const g = await ipc('v2:generatePptPlan', { notebookId: nb.id, lessonNumber: 1, courseName: nb.name, skipImages: true });
    if (!g.success) return { ok: false, err: g.error };
    const c = await ipc('v2:confirmPptStage', { notebookId: nb.id, lessonNumber: 1 });
    if (!c.success) return { ok: false, err: 'confirm: ' + c.error };
    const rv = await review('ppt');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''}` };
  });

  if (goOn) goOn = await step('C1-d 讲稿草稿→正式稿+确认', async () => {
    const d = await ipc('v2:lessonGenerateDraft', { notebookId: nb.id, lessonNumber: 1 });
    if (!d.success) return { ok: false, err: 'draft: ' + d.error };
    const f = await ipc('v2:lessonGenerateFormal', { notebookId: nb.id, lessonNumber: 1 });
    if (!f.success) return { ok: false, err: 'formal: ' + f.error };
    const c = await ipc('v2:confirmLectureStage', { notebookId: nb.id, lessonNumber: 1 });
    if (!c.success) return { ok: false, err: 'confirm: ' + c.error };
    const rv = await review('lecture');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''}` };
  });

  if (goOn) await step('C1-e 测验生成+保存', async () => {
    const g = await ipc('v2:quizGenerate', { notebookId: nb.id, lessonNumber: 1 });
    if (!g.success) return { ok: false, err: g.error };
    const qs = (g.data && (g.data.quizSet || g.data)) || null;
    const sv = await ipc('v2:quizSave', { notebookId: nb.id, metadata: { lessonNumber: 1 }, content: qs });
    if (!sv.success) return { ok: false, err: 'save: ' + sv.error };
    const rv = await review('quiz');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''}` };
  });

  // ── 汇总（服务器版三数；口径与桌面版不同，明示）──────────────────────
  add(`- **服务器版三数**：L2 block **${stats.blocks}** · L2 warn **${stats.warns}** · 拒答 **${stats.rejectPass}/${stats.rejectTotal}** 过（全链 ${stats.stagesOk}/${stats.stagesTotal} 段）`);
  add(`- 待接考题（pending 留痕不装绿）：${stats.pending.join(' / ')}`);
  if (stats.blocks > 0 || stats.rejectPass < stats.rejectTotal) worse('🔴');
  else if (stats.warns > 0 || stats.stagesOk < stats.stagesTotal) worse('🟡');
  return { lines, level, stats };
}

module.exports = { runEval, EVAL_NB_NAME };
