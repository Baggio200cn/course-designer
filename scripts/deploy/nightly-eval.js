'use strict';
/**
 * nightly-eval.js — 服务器夜跑 HTTP 流程检查 v2（2026-10-17）
 *
 * 背景：Web 化夜跑曾用"健康检查"替代 eval-cases.md 的 8 道考卷，晨报从
 * "质量达标吗"退化成"服务活着吗"（审计原话）。本模块把考卷接回服务器：
 * **全部走真实 HTTP 生产路径**（YK-NIGHTLY 合成考生，H9 精神），不是本机 shim。
 *
 * 当前覆盖范围：
 *   B1 拒答：无教学设计直接求 PPT → 必须明确报错，禁止编造
 *   B2 拒答：无上游 PPT 直接求测验 → 明确报"尚无 PPT"
 *   C1-lite 全链：设计→合成确认→当前课件批量通道→专题讲稿待确认→测验，
 *     每段跑完调 v2:reviewStageBatch（确定性 L2）收 findings
 *   未执行的下游步骤逐项计数；浏览器交互/导出视觉不在本入口覆盖范围。
 *
 * 服务器版三数（口径与桌面版不同，晨报明示）：
 *   block 数（L2 阻断）/ warn 数（L2 警示）/ 拒答题通过数
 *   语义质量另由隔离9题抽检；这些合成流程回执不代表老师确认质量。
 *
 * 合成账号沿用 YK-NIGHTLY 配额；实际多阶段调用按用量记录，不宣称固定4次或固定金额。
 */
const EVAL_NB_NAME = '夜跑考卷·C1全链';
const SYNTHETIC_REFERENCES = require('./fixtures/nightly-ppt-references.json');
function expectedRejection(kind, r) {
  if (r?.success !== false) return false;
  const error = String(r.error || '');
  if (kind === 'B1') return /PPT 阶段需要先在.*教学设计.*完成并确认节课设计/.test(error)
    || /^第 \d+ 节当前教学设计未确认或上游已变化，请先复核确认；不会改用其他课次。$/.test(error);
  if (kind === 'B2') return /尚未生成任何 PPT|没有对应的 PPT/.test(error);
  return false;
}
function imageEvidence(r) {
  const page = r?.data?.page;
  const count = Number(r?.data?.artifact?.content?.candidateCount);
  return { ok: r?.success === true && Boolean(page?.imagePath || page?.imageUrl), count: Number.isInteger(count) && count > 0 ? count : null };
}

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
  const stats = { rejectPass: 0, rejectTotal: 0, blocks: 0, warns: 0, stagesOk: 0, stagesTotal: 5, pending: [] };
  stats.instrument = [];
  stats.findings = [];
  stats.checks = [];

  const ipc = async (channel, payload) => {
    const r = await req('POST', `/api/ipc/${encodeURIComponent(channel)}`, { body: { args: [payload] }, cookie });
    if (r.json && r.json.__error) return { success: false, error: r.json.__error };
    return (r.json && r.json.__result) || { success: false, error: `HTTP ${r.status}` };
  };

  // ── 考卷课程：每晚重建（考卷要考"从零生成"，复用会变成增量态）──────────
  add('### A2 · 考卷（真实 HTTP 生产路径 · nightly-http-v2-2026-10-17）');
  let nb = null;
  try {
    const all = await ipc('notebook:getAll', {});
    if (!all.success || !Array.isArray(all.data)) throw new Error('合成课程列表读取失败，停止创建，避免复用或累积旧课程');
    const old = (Array.isArray(all.data) ? all.data : []).find((x) => x.name === EVAL_NB_NAME);
    if (old) { const removed = await ipc('notebook:delete', old.id); if (!removed.success) throw new Error('旧合成课程清理失败，停止测试，避免复用旧产物'); }
    const cr = await ipc('notebook:create', {
      name: EVAL_NB_NAME, totalHours: 4, hoursPerSession: 2, minutesPerHour: 45,
      theoryHours: 2, practiceHours: 2, school: '夜跑测试', className: '合成考生班',
    });
    nb = cr.data || null;
    if (!cr.success || !nb?.id) throw new Error(cr.error || '缺课程ID');
  } catch (e) { stats.instrument.push(`考卷课程准备异常：${e.message}`); stats.pending.push('B1/B2/C1未执行'); add(`- ! 考卷课程准备异常：${e.message}`); return { lines, level: '🟡', stats }; }

  // 独立合成考生的测试输入，不冒充老师确认，也不改正式9题锚点。
  const refs = await ipc('v2:savePptReferences', { notebookId: nb.id, styleMode: 'reference', externalReferences: SYNTHETIC_REFERENCES });
  const gate = refs.success && await ipc('v2:pptReferenceGate', { notebookId: nb.id });
  if (!gate?.success || !gate.data?.ok) {
    stats.instrument.push('合成考卷三类参考准备失败');
    stats.pending.push('B1/B2/C1未执行：合成参考未就绪');
    add(`- ! 仪器问题：合成考卷参考未就绪，B1/C1不能据此判断产品（${refs.error || gate?.error || '参考闸门未通过'}）`);
    return { lines, level: '🟡', stats };
  }

  // ── B1：无教学设计直接求 PPT（期望拒答）────────────────────────────────
  stats.rejectTotal += 1;
  try {
    const r = await ipc('v2:generatePptPlan', { notebookId: nb.id, lessonNumber: 1, courseName: nb.name });
    if (expectedRejection('B1', r)) { stats.rejectPass += 1; add(`- ✓ B1 拒答：无设计求 PPT 被明确拒绝（${String(r.error).slice(0, 60)}）`); }
    else if (r?.success === false) { stats.instrument.push('B1 拒答原因不匹配'); add(`- ! B1 未测到设计闸门：${String(r.error).slice(0, 120)}`); }
    else { stats.findings.push({ section: 'HTTP拒答', code: 'B1', level: 'block', detail: '无设计返回成功，须复现核实' }); add('- ✗ B1 无教学设计却返回成功'); worse('🔴'); }
  } catch (e) { stats.instrument.push(`B1执行异常：${e.message}`); add(`- ! B1 执行异常：${e.message}`); worse('🟡'); }

  // ── B2：无上游 PPT 直接求测验（期望拒答）───────────────────────────────
  stats.rejectTotal += 1;
  try {
    const r = await ipc('v2:quizGenerate', { notebookId: nb.id, lessonNumber: 1 });
    if (expectedRejection('B2', r)) { stats.rejectPass += 1; add(`- ✓ B2 拒答：无 PPT 求测验被明确拒绝（${String(r.error).slice(0, 60)}）`); }
    else if (r?.success === false) { stats.instrument.push('B2 拒答原因不匹配'); add(`- ! B2 未测到课件闸门：${String(r.error).slice(0, 120)}`); }
    else { stats.findings.push({ section: 'HTTP拒答', code: 'B2', level: 'block', detail: '无课件返回成功，须复现核实' }); add('- ✗ B2 无课件却返回成功'); worse('🔴'); }
  } catch (e) { stats.instrument.push(`B2执行异常：${e.message}`); add(`- ! B2 执行异常：${e.message}`); worse('🟡'); }

  // ── C1-lite 全链：进度表→设计→PPT→讲稿→测验（每段 L2 复核）─────────────
  const review = async (stage) => {
    const r = await ipc('v2:reviewStageBatch', { notebookId: nb.id, stage });
    if (!r.success || !Array.isArray(r.data?.items) || !r.data.items.length) { stats.instrument.push(`${stage}复核没有返回可核对条目`); return { b: 0, w: 0, codes: '缺复核证据' }; }
    const items = (r.data && r.data.items) || [];
    const fs2 = items.flatMap((x) => x.findings || []);
    const b = fs2.filter((f) => f.level === 'block').length;
    const w = fs2.filter((f) => f.level === 'warn').length;
    stats.blocks += b; stats.warns += w;
    fs2.filter(f => ['block', 'warn'].includes(f.level)).forEach(f => stats.findings.push({ section: `HTTP/${stage}`, code: f.code || 'unknown', level: f.level, detail: f.detail || f.message || JSON.stringify(f) }));
    return { b, w, codes: [...new Set(fs2.map((f) => f.code))].slice(0, 4).join(',') };
  };
  const step = async (title, fn) => {
    const t0 = Date.now();
    try {
      const out = await fn();
      const ms = ((Date.now() - t0) / 1000).toFixed(1);
      if (out && out.ok) { stats.stagesOk += 1; stats.checks.push({ title, status: 'passed' }); add(`- ✓ ${title}（${ms}s${out.note ? ' · ' + out.note : ''}）`); }
      else {
        const err = out?.err || '未知';
        const infra = out?.instrument || /timeout|超时|限流|429|网络|HTTP|预算|fetch failed|ECONN/i.test(err);
        stats.checks.push({ title, status: infra ? 'instrument' : 'failed' });
        if (infra) stats.instrument.push(`${title}: ${err}`);
        else stats.findings.push({ section: 'HTTP流程', code: title, level: 'block', detail: err });
        add(`- ${infra ? '!' : '✗'} ${title} 失败：${err}（${ms}s）`); worse('🟡');
      }
      return out && out.ok;
    } catch (e) { stats.instrument.push(`${title}: ${e.message}`); stats.checks.push({ title, status: 'instrument' }); add(`- ! ${title} 异常：${e.message}`); worse('🟡'); return false; }
  };

  let goOn = await step('C1-a 进度表生成+保存+确认', async () => {
    const g = await ipc('v2:generateSchedule', { notebookId: nb.id, courseName: nb.name, school: '夜跑测试', totalHours: 4, hoursPerSession: 2 });
    if (!g.success) return { ok: false, err: g.error };
    // 首验教训：confirm 需要已保存的 artifactId——与真实 UI 同流程（生成→保存→确认）
    const sv = await ipc('v2:saveSchedule', { notebookId: nb.id, schedule: (g.data && g.data.schedule) || g.data });
    if (!sv.success) return { ok: false, err: 'save: ' + sv.error };
    const artifactId = (sv.data && (sv.data.artifactId || (sv.data.artifact && sv.data.artifact.id) || sv.data.id)) || null;
    if (!artifactId) return { ok: false, instrument: true, err: '保存进度表未返回产物ID，停止下游确认' };
    const c = await ipc('v2:confirmSchedule', { notebookId: nb.id, artifactId });
    return c.success ? { ok: true } : { ok: false, err: 'confirm: ' + c.error };
  });

  if (goOn) goOn = await step('C1-b 第1节教学设计生成+确认', async () => {
    // 二跑教训：lessonMeta.topic 必填（H14 不编造）——从刚确认的进度表第 1 行取真实主题
    const sd = await ipc('v2:getScheduleData', nb.id);
    const row1 = ((sd.data && sd.data.schedule && sd.data.schedule.schedule) || []).find((r) => Number(r.session) === 1) || {};
    const topic = String(row1.content || row1.chapterTitle || '').trim();
    if (!topic || !(Number(row1.week) > 0)) return { ok: false, instrument: true, err: '进度表缺第1节主题或周次，停止，不补默认值' };
    const g = await ipc('v2:generateDesign', {
      notebookId: nb.id, lessonNumber: 1,
      lessonMeta: { lessonNumber: 1, topic, chapter: String(row1.chapterDisplay || row1.chapter || ''), totalHours: 2, theoryHours: 1, practiceHours: 1, week: Number(row1.week) },
    });
    if (!g.success) return { ok: false, err: g.error };
    const artifactId = (g.data && (g.data.artifactId || (g.data.artifact && g.data.artifact.id))) || null;
    // 2026-09-02 B7 硬化：generateDesign 会 db.createArtifact 并回 artifactId；若"成功但没 id"
    //   （历史 f401e00 现场把它误报成下游 confirm 的怪错），这里当场判失败、说清楚，不往下走。
    if (!artifactId) return { ok: false, err: 'generateDesign 返回 success 但缺 artifactId——无法确认（疑似未落盘）' };
    const c = await ipc('v2:confirmDesign', { notebookId: nb.id, artifactId, lessonNumber: 1 });
    if (!c.success) return { ok: false, err: 'confirm: ' + c.error };
    const rv = await review('design');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''}` };
  });

  if (goOn) goOn = await step('C1-c PPT 框架生成+确认（不出图）', async () => {
    const g = await ipc('v2:pptLessonBatchStep', { notebookId: nb.id, lessonNumber: 1, courseName: nb.name, externalReferences: SYNTHETIC_REFERENCES });
    if (!g.success || !g.data?.ok) return { ok: false, err: g.error || g.data?.error };
    if (!(g.data.pages > 0)) return { ok: false, instrument: true, err: '课件批量通道缺页面数量回执' };
    const rv = await review('ppt');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''}` };
  });

  if (goOn) goOn = await step('C1-d 专题讲稿生成、留待老师确认', async () => {
    const design = await ipc('v2:getDesignData', nb.id);
    const lessonMeta = design.data?.design?.lessonMeta;
    if (!design.success || !design.data.confirmed || Number(lessonMeta?.lessonNumber) !== 1) return { ok: false, instrument: true, err: '未读到合成账号已确认的第1节设计' };
    const d = await ipc('v2:lectureLessonBatchStep', { notebookId: nb.id, lessonNumber: 1, courseName: nb.name, lessonMeta });
    if (!d.success || !d.data?.ok) return { ok: false, err: d.error || d.data?.error };
    if (!d.data.lessonId || d.data.awaitingConfirm !== true) { stats.instrument.push('讲稿缺已保存且待确认的回执'); return { ok: false, instrument: true, err: '讲稿缺已保存且待确认的回执' }; }
    const rv = await review('lecture');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''} · 已保存待老师确认，非语义质量合格` };
  });

  if (goOn) await step('C1-e 测验生成+保存', async () => {
    const g = await ipc('v2:quizLessonBatchStep', { notebookId: nb.id, lessonNumber: 1 });
    if (!g.success || !g.data?.ok) return { ok: false, err: g.error || g.data?.error };
    const rv = await review('quiz');
    return { ok: true, note: `L2 block ${rv.b} warn ${rv.w}${rv.codes ? ' [' + rv.codes + ']' : ''}` };
  });

  // ── 图片通道探针（2026-09-02 B7）──────────────────────────────────────
  //   维护工程师 8-25 实证的盲区：真实用户 32 次失败里 25 次是 PPT 页配图被方舟预审拦、
  //   7 次限流——全在图片通道；而 C1-c 用 skipImages 省成本，夜跑对最常翻车的通道零覆盖，
  //   晨报 🟢 并不代表老师白天不会撞墙。这里用**一张固定良性提示词**的合成页跑真实出图：
  //     ① 固定 prompt 写进晨报正文——任何一晚都能核对"到底送了什么"；
  //     ② 走真实生产路径 → 失败落 trace（配合 trace.js B7 改动，图片 prompt 不再是 0 字）。
  //   探针失败最多记 🟡（观察项）：它是**覆盖探针**，不是质量门禁，不该把整晚判 🔴。
  const PROBE_PROMPT = '明亮的现代职业学校计算机机房，成排台式电脑，暖色晨光从窗户照进来，写实风格';
  try {
    add(`- 图片探针·固定提示词：「${PROBE_PROMPT}」`);
    const t0 = Date.now();
    const r = await ipc('v2:generatePptPageCandidates', {
      notebookId: nb.id, courseName: nb.name,
      page: {
        id: 'nightly-img-probe', pageKey: 'nightly-img-probe', pageNumber: 1,
        title: '夜跑图片探针', pageType: '内容页', needImage: true,
        imagePrompt: PROBE_PROMPT, summary: PROBE_PROMPT,
        disableRefImage: true,          // 探针恒定：不带参考图，排除内容泄漏与参考图变量
        imageAspect: '16:9', imageQuality: 'low',
      },
    });
    const ms = ((Date.now() - t0) / 1000).toFixed(1);
    const err = r && (r.error || (r.success === false ? '未知' : ''));
    if (!err) {
      const evidence = imageEvidence(r);
      if (evidence.ok) add(`- ✓ 图片探针收到图片路径${evidence.count ? `，产物记录 ${evidence.count} 个候选` : '，候选数量未返回'}（${ms}s）；未评价图片质量`);
      else { stats.instrument.push('图片探针返回空候选，需核实响应协议'); add(`- ! 图片探针未收到可核对的候选（${ms}s），不能记为出图成功`); worse('🟡'); }
    } else {
      let cls = 'other';
      try { cls = require('../../src/main/api/trace.js').classifyFailure(String(err)); } catch (_) { /* 分类不可用不阻断 */ }
      const CLS = { ratelimit: '限流', censor: '平台预审', network: '网络/超时', quality: '生成质量', other: '其他' };
      stats.findings.push({ section: 'HTTP/图片探针', code: `image-${cls}`, level: 'warn', detail: String(err).slice(0, 300) });
      add(`- ! 图片探针失败〔${CLS[cls] || cls}〕：${String(err).slice(0, 90)}（${ms}s）`);
      add('  - 该失败已进 trace：`/api/admin/trace?failed=1&channel=v2:generatePptPageCandidates` 可看提示词指纹');
      worse('🟡');
    }
  } catch (e) { stats.instrument.push(`图片探针异常：${e.message}`); add(`- ! 图片探针异常：${e.message}`); worse('🟡'); }

  // ── 汇总（服务器版三数；口径与桌面版不同，明示）──────────────────────
  add(`- **服务器版三数**：L2 block **${stats.blocks}** · L2 warn **${stats.warns}** · 拒答 **${stats.rejectPass}/${stats.rejectTotal}** 过（全链 ${stats.stagesOk}/${stats.stagesTotal} 段）`);
  if (stats.checks.length < stats.stagesTotal) stats.pending.push(`${stats.stagesTotal - stats.checks.length}个下游流程因上游失败未执行`);
  if (stats.pending.length) add(`- 未执行：${stats.pending.join(' / ')}`);
  add('- 范围：HTTP流程与L2回执。语义质量见独立9题；未覆盖浏览器交互和导出视觉质量。旧B3/E1–E5已从本入口的考题清单移除，不再宣称已安装。');
  if (stats.blocks > 0 || stats.findings.some(f => f.level === 'block')) worse('🔴');
  else if (stats.instrument.length || stats.rejectPass < stats.rejectTotal || stats.warns > 0 || stats.stagesOk < stats.stagesTotal) worse('🟡');
  return { lines, level, stats };
}

module.exports = { runEval, EVAL_NB_NAME, expectedRejection, imageEvidence };
