/**
 * v2 批量复核 handlers（Phase-10 配套 · 2026-08-05 老师需求）
 *
 * channel：
 *   v2:reviewStageBatch    某阶段全部节课的确定性质检（零 AI 调用，秒出）
 *   v2:rejectArtifact      老师标「不满意」+ 原因 → 进否决台账
 *   v2:getRejectLedger     读否决台账（供晨报算「机器通过率 vs 老师通过率」失准度）
 *   v2:reviewIgnoreFinding 老师判定"这不是问题"（误报台账）
 *
 * 台账存取（2026-09-30 课程会话重构 D0）：只经 services/teacher-feedback-store——服务器账本（Postgres）按租户隔离为准、
 *   JSONL 双写一版；JSON 账本行为与改动前逐字一致（门禁 verify-feedback-ledger 用冻结的旧实现对拍）。三个通道名与返回形状不变。
 *
 * 为什么否决台账重要（老师原话引出的设计）：
 *   老师问「机器认为合格但老师不满意，如何补救」。补救分两层——
 *   当下这份可手改/带意见重生成；**但真正的补救是让这次不满意防住后面 22 份**。
 *   所以每次否决都要留下"哪方面不满意"，同类累计 2 次进 rubric 候选、3 次进 eval 永久考题。
 *   这是把老师意见沉淀成标准的账本，不是智能纠错。
 */
const reviewSvc = require('../../services/batch-review.service');
// 2026-09-30 D0：两本台账（不满意 reject / 忽略 ignore〔2026-08-21「AI先修老师批」误报记录，与 reject 互补〕）改经存取模块
const feedback = require('../../services/teacher-feedback-store.service');

// 预设否决原因（UI 点选，老师不用写作文；"其他"可留空）
const REJECT_REASONS = [
  'case-too-generic',      // 案例太泛，没有具体品牌/人物
  'practice-unclear',      // 实操环节说不清做什么、交什么
  'not-match-standard',    // 内容和我的课标对不上
  'hours-unreasonable',    // 学时/时间分配不合理
  'ideological-stiff',     // 思政部分生硬
  'other',
];

function register(ipcMain, getDeps) {
  // ── 批量质检 ────────────────────────────────────────────────
  ipcMain.handle('v2:reviewStageBatch', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const stage = String(payload.stage || 'design');
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };

      // 2026-09-29 B3 真点门禁抓到：回收站里的产物（status=deleted）没滤掉——「确认即顶旧」把旧版删掉时会刷新它的 updatedAt，
      //   复核就按"最新"挑中这份已删的旧版，验收里新确认的那份永远显示「新草稿待确认」。只复核现役产物。
      const artifacts = ((await db.getArtifactsByNotebook(notebookId)) || []).filter((a) => a && a.status !== 'deleted');

      // 进度表作为跨产物一致性的锚
      let scheduleRows = [];
      const sch = artifacts
        .filter((a) => a.type === 'schedule_table')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (sch?.content?.schedule) scheduleRows = sch.content.schedule;

      const nbForReview = await db.getNotebookById(notebookId);
      const result = reviewSvc.reviewStage({ stage, artifacts, scheduleRows, notebook: nbForReview, includeCourseContrast: payload.includeCourseContrast === true });
      // 2026-09-30 D0：服务器账本下这门课没记过反馈就不查库（标记见 teacher-feedback-store.mayHaveFeedback）
      const hasFeedback = feedback.mayHaveFeedback(nbForReview);

      // 2026-08-21「AI先修老师批」：老师点过「忽略」的问题（按 节+code 精确匹配）从结果中
      //   剔除并重算节状态——老师判定"这不是问题"的，不再反复打扰（误报台账，与 reject 台账互补）
      try {
        {
          // 本租户、本课、本环节（JSON 账本：与改动前同一份 JSONL 同一过滤）
          const ignored = new Set((hasFeedback ? await feedback.list('ignore', { notebookId, stage }) : []).map((r) => `${r.lessonNumber}:${r.code}`));
          if (ignored.size) {
            result.items = result.items.map((it) => {
              const kept = (it.findings || []).filter((f) => !ignored.has(`${it.lessonNumber}:${f.code}`));
              // 2026-10-04：「AI 补漏/对齐」可修项也扣掉老师忽略的（按钮只在仍有可修项时亮）
              if (it.coverageFix) {
                const c = it.coverageFix; const ign = (code) => ignored.has(`${it.lessonNumber}:${code}`);
                const missing = ign('INV9-coverage') ? [] : (c.missing || []);
                const keep = (c.codes || []).map((code, i) => [code, (c.issues || [])[i]]).filter(([code]) => !ign(code));
                it = { ...it, coverageFix: { missing, issues: keep.map((x) => x[1]), codes: keep.map((x) => x[0]), total: missing.length + keep.length } };
              }
              if (kept.length === (it.findings || []).length) return it;
              const blocks = kept.filter((f) => f.level === 'block').length;
              const warns = kept.filter((f) => f.level === 'warn').length;
              return { ...it, findings: kept, blockCount: blocks, warnCount: warns, status: blocks ? 'bad' : (warns ? 'warn' : 'ok'), ignoredCount: (it.findings || []).length - kept.length };
            });
            result.summary = result.items.reduce((s, i) => { s[i.status] += 1; s.total += 1; return s; }, { ok: 0, warn: 0, bad: 0, total: 0 });
          }
        }
      } catch (_) { /* 忽略台账读失败不影响质检 */ }

      // 附上该 notebook 已有的否决记录，前端可标出"老师曾否决过"
      let rejects = [];
      try {
        rejects = hasFeedback ? await feedback.list('reject', { notebookId, stage }) : [];
      } catch (_) { /* 台账读失败不影响质检 */ }

      return { success: true, data: { ...result, rejects } };
    } catch (error) {
      console.error('[v2:reviewStageBatch]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 批量确认（2026-08-08 老师反馈：「批量模式审核完，没有进入下一个环节的按钮」）──
  //   语义：把**通过质检（✅）**的节课一键全部确认；⚠/❌ 的一律跳过并回报——
  //   质量门槛不许被批量按钮无声绕过（H10/H11），有问题的单独看、单独强确。
  ipcMain.handle('v2:confirmStageBatch', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const stage = String(payload.stage || 'design');
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };

      // 用与「批量复核」完全相同的质检结果决定谁能确认（同一把尺子）
      const artifacts = await db.getArtifactsByNotebook(notebookId);
      let scheduleRows = [];
      const sch = artifacts
        .filter((a) => a.type === 'schedule_table')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (sch?.content?.schedule) scheduleRows = sch.content.schedule;
      const result = reviewSvc.reviewStage({ stage, artifacts, scheduleRows, notebook: await db.getNotebookById(notebookId) });

      const requested = payload.artifactIds;
      if (requested !== undefined && (!Array.isArray(requested) || !requested.length ||
          requested.some(id => !Number.isSafeInteger(id) || id <= 0))) {
        return { success: false, error: '请选择有效的待确认成果' };
      }
      const eligible = (result.items || []).filter(i => i.status === 'ok' && i.artifactId);
      const selected = requested === undefined ? null : new Set(requested);
      const okItems = selected
        ? eligible.filter(i => !i.confirmed && selected.has(Number(i.artifactId)))
        : eligible;
      if (selected && okItems.length !== selected.size) {
        return { success: false, error: '待确认课次状态已变化，请刷新后重新确认。' };
      }
      const skipped = (result.items || []).filter((i) => i.status !== 'ok')
        .map((i) => ({ lessonNumber: i.lessonNumber, status: i.status }));
      if (!okItems.length) {
        return { success: false, error: '没有通过质检的产物可确认（⚠/❌ 的请逐份查看后单独处理）' };
      }

      const execution=require('../../services/teacher-execution.service');
      const graph=require('../../services/lesson-evidence-graph.service');
      const revision=require('../../services/artifact-revision.service');
      const targets=okItems.map(i=>artifacts.find(a=>Number(a.id)===Number(i.artifactId)));
      if(targets.some(a=>!a||a.status==='deleted'||Number(a.notebookId)!==notebookId||a.stage!==stage))
        throw Error('待确认成果与当前课程不符，请重新核对。');
      await execution.serialize(db,notebookId,async()=>{
        const changed=targets.filter(a=>!a.confirmed);
        for(const a of changed){
          const now=await db.getArtifactById(a.id);
          if(!now||revision.version(now)!==revision.version(a))throw Error('成果已更新，请核对最新版本。');
        }
        if(changed.length && typeof db.markDownstreamDirty === 'function'){
          const scopes=changed.map(graph.scopeFor);
          await db.markDownstreamDirty(notebookId,stage,stage+'-batch-confirmed',scopes.some(s=>!s)?null:[...new Set(scopes.flat())]);
        }
        for(const a of changed){
          await db.updateArtifact(a.id,{confirmed:true,status:'confirmed',confirmedAt:new Date().toISOString()},{expectedRevision:revision.version(a)});
          const saved=await db.getArtifactById(a.id);
          if(!saved?.confirmed || execution.hash(saved.content)!==execution.hash(a.content))throw Error('确认状态待核，请刷新课程。');
        }
      });

      // 下一阶段按 contracts 的阶段序推（不各处硬编码 design→ppt）
      let nextStage = null;
      try {
        const { STAGE_ORDER } = require('../../v2/contracts');
        nextStage = STAGE_ORDER[STAGE_ORDER.indexOf(stage) + 1] || null;
      } catch (_) { /* ignore */ }
      let workflowState = null;
      if (typeof syncWorkflowStageAvailability === 'function') {
        try {
          workflowState = await syncWorkflowStageAvailability(notebookId, nextStage && !selected ? { preferredStage: nextStage } : {});
        } catch (e) { console.warn('[v2:confirmStageBatch] 解锁重算失败：' + e.message); }
      }

      // 确认即归档（每节一份，失败不阻断）
      try {
        const { archiveConfirmedArtifact } = require('../../services/auto-archive.service');
        okItems.forEach((i) => archiveConfirmedArtifact({ db, notebookId, stage, artifactId: Number(i.artifactId) })
          .catch((e) => console.warn('[auto-archive] 批量归档失败：' + e.message)));
      } catch (e) { console.warn('[auto-archive] 批量归档触发失败：' + e.message); }

      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage, channel: 'v2:confirmStageBatch', count: okItems.length });
      return {
        success: true,
        data: { confirmed: okItems.length, skipped, nextStage, workflowState },
      };
    } catch (error) {
      console.error('[v2:confirmStageBatch]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 老师否决（标不满意 + 原因）──────────────────────────────
  ipcMain.handle('v2:rejectArtifact', async (event, payload = {}) => {
    try {
      const rec = {
        at: new Date().toISOString(),
        notebookId: Number(payload.notebookId) || 0,
        stage: String(payload.stage || ''),
        lessonNumber: Number(payload.lessonNumber) || 0,
        artifactId: Number(payload.artifactId) || 0,
        // 机器当时怎么判的 —— 用于算「机器通过率 vs 老师通过率」失准度
        machineStatus: String(payload.machineStatus || ''),
        reasons: Array.isArray(payload.reasons)
          ? payload.reasons.filter((r) => REJECT_REASONS.includes(r))
          : [],
        note: String(payload.note || '').slice(0, 300),
      };
      if (!rec.notebookId || !rec.stage) return { success: false, error: '缺 notebookId / stage' };

      await feedback.record('reject', rec);
      try { await feedback.markNotebook(getDeps().db, rec.notebookId); } catch (e) { console.warn('[reject-ledger] 课程反馈标记写入失败：' + e.message); }
      // 2026-09-30 D1：勾的原因按确定性映射表（prompts/teacher-prefs/reject-reasons.md，零 AI）+ 老师写的那句话 → 本课程的偏好提议（proposed，不注入，
      //   老师在偏好面板里「采纳」才生效）。失败只告警，不影响台账与返回（通道返回形状不变）。
      try {
        const inputs = require('../../services/teacher-prefs.service').rejectReasonPrefs({ reasons: rec.reasons, note: rec.note, stage: rec.stage, lessonNumber: rec.lessonNumber, artifactId: rec.artifactId, kind: 'reject_ledger', at: rec.at });
        if (inputs.length) await require('../../services/teacher-prefs.service').proposeMany(getDeps().db, rec.notebookId, inputs, { now: rec.at });
      } catch (e) { console.warn('[reject-ledger] 偏好提议写入失败（台账已记）：' + e.message); }

      // 同类否决计数 —— 达阈值时提示（2 次进 rubric 候选 / 3 次进 eval 考题）
      //   服务器账本只数本租户；JSON 账本数整本 JSONL（与改动前一致）
      const all = await feedback.list('reject');
      const counts = {};
      all.forEach((r) => (r.reasons || []).forEach((k) => { counts[k] = (counts[k] || 0) + 1; }));
      const escalate = Object.entries(counts)
        .filter(([, n]) => n >= 2)
        .map(([k, n]) => ({ reason: k, count: n, action: n >= 3 ? 'eval-case' : 'rubric-candidate' }));

      // 机器判 ok 却被老师否决 = rubric 漏判，单独标记（这是最有价值的信号）
      const missed = all.filter((r) => r.machineStatus === 'ok').length;
      console.log(`[reject-ledger] 记录：第${rec.lessonNumber}节 ${rec.reasons.join(',') || '(未选原因)'}`
        + ` · 累计漏判 ${missed} 条`);

      return { success: true, data: { escalate, totalRejects: all.length, machineMissed: missed } };
    } catch (error) {
      console.error('[v2:rejectArtifact]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 忽略一条质检问题（2026-08-21「AI先修老师批」：老师判定"这不是问题"）────
  //   按 (notebookId, stage, lessonNumber, code) 精确忽略——不做全局蒙蔽，
  //   同类问题在别的节仍会报。误报台账与 reject 台账互补：一个记机器误报，一个记机器漏判。
  ipcMain.handle('v2:reviewIgnoreFinding', async (event, payload = {}) => {
    try {
      const rec = {
        at: new Date().toISOString(),
        notebookId: Number(payload.notebookId) || 0,
        stage: String(payload.stage || ''),
        lessonNumber: Number(payload.lessonNumber) || 0,
        code: String(payload.code || ''),
        detail: String(payload.detail || '').slice(0, 200),
      };
      if (!rec.notebookId || !rec.stage || !rec.code) return { success: false, error: '缺 notebookId / stage / code' };
      await feedback.record('ignore', rec);
      try { await feedback.markNotebook(getDeps().db, rec.notebookId); } catch (e) { console.warn('[ignore-ledger] 课程反馈标记写入失败：' + e.message); }
      console.log(`[ignore-ledger] 第${rec.lessonNumber}节 ${rec.code} 已忽略（${rec.detail.slice(0, 40)}）`);
      return { success: true, data: rec };
    } catch (error) {
      console.error('[v2:reviewIgnoreFinding]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 读台账 ──────────────────────────────────────────────────
  ipcMain.handle('v2:getRejectLedger', async () => {
    try {
      // 与改动前一致：台账还没有（JSON 账本：文件不存在；服务器账本：本租户一条都没记过）→ stats 为 null
      if (!feedback.pgOn() && !require('fs').existsSync(feedback.jsonlPath('reject'))) return { success: true, data: { records: [], stats: null } };
      const records = await feedback.list('reject');
      if (feedback.pgOn() && !records.length) return { success: true, data: { records: [], stats: null } };
      const byReason = {};
      records.forEach((r) => (r.reasons || []).forEach((k) => { byReason[k] = (byReason[k] || 0) + 1; }));
      const machineOkButRejected = records.filter((r) => r.machineStatus === 'ok').length;
      return {
        success: true,
        data: {
          records: records.slice(-200),
          stats: {
            total: records.length,
            byReason,
            machineOkButRejected,
            // 失准度：机器判合格却被老师否决的占比 —— 越高说明 rubric 越松
            missRate: records.length ? Math.round((machineOkButRejected / records.length) * 100) : 0,
          },
        },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  // ── F86b（2026-08-29 老师批量微课后堆出 22 份重复产物）────────────────────────
  //   成因见 server.js 的 F86：前端因连接被 NAT 掐断而报 Failed to fetch，老师每重试
  //   一次后端就真跑一遍、真扣一次费、真存一份。ontology 的 INV5 一直在日志里喊
  //   "第N节已存在 X 份同类型产物"，但只喊不处理，重复就这样一直堆着。
  //   这里补上处理：按 (type, lessonNumber) 分组，每组只留最新一份，其余软删。
  //   ① 软删（status='deleted'）不是物理删除，误删可由数据恢复找回；
  //   ② confirmed 的产物一律不动——老师确认过的东西不允许被自动清理（H10）；
  //   ③ 默认 dryRun:true 只报不删，调用方必须显式传 false 才真的动数据。
  ipcMain.handle('v2:dedupeArtifacts', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const dryRun = payload.dryRun !== false;   // 不显式传 false 就只预览
      const wantType = payload.type ? String(payload.type) : '';

      const all = await db.listArtifacts({ notebookId }) || [];
      const live = all.filter((a) => a && a.status !== 'deleted' && (!wantType || a.type === wantType));

      const groups = new Map();
      live.forEach((a) => {
        const ln = (a.metadata && a.metadata.lessonNumber) != null ? a.metadata.lessonNumber : '';
        const key = String(a.type) + '#' + String(ln);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(a);
      });

      const ts = (a) => new Date(a.updatedAt || a.createdAt || 0).getTime();
      const kept = [];
      const removed = [];
      const skippedConfirmed = [];
      for (const [key, list] of groups) {
        if (list.length < 2) continue;
        const sorted = list.slice().sort((x, y) => ts(y) - ts(x));
        kept.push({ key, id: sorted[0].id, at: sorted[0].updatedAt || sorted[0].createdAt });
        for (const a of sorted.slice(1)) {
          // 老师确认过的绝不自动删——哪怕它不是最新的那份
          if (a.confirmed) { skippedConfirmed.push({ key, id: a.id }); continue; }
          removed.push({ key, id: a.id, at: a.updatedAt || a.createdAt });
          if (!dryRun) await db.updateArtifact(Number(a.id), { status: 'deleted' });
        }
      }

      return {
        success: true,
        data: {
          dryRun,
          scanned: live.length,
          groups: groups.size,
          kept,
          removed,
          skippedConfirmed,
          summary: (dryRun ? '预览：' : '已软删：')
            + removed.length + ' 份重复产物'
            + (skippedConfirmed.length ? ('；另有 ' + skippedConfirmed.length + ' 份因已确认而保留') : ''),
        },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  // ── F91（2026-08-29 交付核查发现考核权重全仓不一致）────────────────────────
  //   老师整门课做完后核查，发现"考核权重"在 7 处产物里各说各话。细看后要分清两层：
  //     · 节级评分维度（本节课怎么打分）——各节不同是合理的，讲稿第4节就是正确范例：
  //       "本节三维度30/50/20〔来源：PPT数据点〕" + "全课框架50/30/20〔来源：课程级事实〕"
  //     · 课程级考核框架（全课统一）——必须唯一，否则拿去评审就是硬伤
  //   真正的病灶是课程级权威源：course_context.assessment 当时是 AI 编的
  //   （_evidence.quote 为空、confidence=low），与讲稿里的全课框架直接冲突。
  //   本通道只统一**课程级**那一处，绝不碰各节的节级维度——一刀切会把对的改坏。
  //   ① 默认 dryRun 只报不改；② 改完把 _evidence 标成老师拍板，不再冒充素材推断。
  ipcMain.handle('v2:normalizeAssessment', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const weights = payload.weights && typeof payload.weights === 'object' ? payload.weights : null;
      if (!weights || !Object.keys(weights).length) return { success: false, error: '缺 weights（老师拍板的权重）' };
      const sum = Object.values(weights).reduce((a, b) => a + (Number(b) || 0), 0);
      if (sum !== 100) return { success: false, error: `权重合计 ${sum}%，必须等于 100%` };
      const dryRun = payload.dryRun !== false;
      const changes = [];

      const all = (await db.listArtifacts({ notebookId }) || []).filter((a) => a && a.status !== 'deleted');
      const wText = Object.entries(weights).map(([k, v]) => `${k}${v}%`).join('、');

      // ① 课程级事实：结构化权重 + 证据来源标注
      const cc = all.filter((a) => a.type === 'course_context')
        .sort((x, y) => new Date(y.updatedAt || 0) - new Date(x.updatedAt || 0))[0];
      if (cc && cc.content && cc.content.assessment) {
        const before = JSON.stringify(cc.content.assessment.weights || {});
        if (before !== JSON.stringify(weights)) {
          changes.push({ where: '课程级事实 assessment.weights', id: cc.id, before, after: JSON.stringify(weights) });
          if (!dryRun) {
            const next = JSON.parse(JSON.stringify(cc.content));
            next.assessment.weights = weights;
            next.assessment._evidence = { sourceKind: '老师拍板', quote: wText, confidence: 'high' };
            await db.updateArtifact(Number(cc.id), { content: next });
          }
        }
      }

      // ② 进度表 evaluation：三处必须同改——approach 是给人看的整句，
      //    components/weights 是给下游程序读的结构化数据。只改一处会造成新的自相矛盾。
      const sch = all.filter((a) => a.type === 'schedule_table')
        .sort((x, y) => new Date(y.updatedAt || 0) - new Date(x.updatedAt || 0))[0];
      const ev = sch && sch.content && sch.content.evaluation;
      if (ev && typeof ev === 'object') {
        const beforeW = JSON.stringify(ev.weights || {});
        if (beforeW !== JSON.stringify(weights)) {
          const oldApproach = String(ev.approach || '');
          const nextApproach = oldApproach.replace(/考核权重为[^，。]*/, `考核权重为${wText}`);
          changes.push({ where: '进度表 evaluation.weights', id: sch.id, before: beforeW, after: JSON.stringify(weights) });
          changes.push({ where: '进度表 evaluation.components', id: sch.id, before: JSON.stringify(ev.components || []), after: JSON.stringify(Object.keys(weights)) });
          if (nextApproach !== oldApproach) {
            changes.push({ where: '进度表 evaluation.approach', id: sch.id, before: oldApproach.slice(0, 80), after: nextApproach.slice(0, 80) });
          }
          if (!dryRun) {
            const c = JSON.parse(JSON.stringify(sch.content));
            c.evaluation.weights = weights;
            c.evaluation.components = Object.keys(weights);
            c.evaluation.approach = nextApproach;
            await db.updateArtifact(Number(sch.id), { content: c });
          }
        }
      }

      return {
        success: true,
        data: {
          dryRun,
          weights,
          changes,
          summary: (dryRun ? '预览：' : '已统一：') + changes.length + ' 处课程级考核权重'
            + '（节级评分维度未触碰——各节不同属正常）',
        },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  // ── F93（2026-08-29 老师交付核查发现学校名三种写法并存）────────────────────────
  //   库里同时存在「省工程技术师范」（被截断）、「吉林省工程技术师范」、
  //   「吉林省工程技术师范学院」三种写法，而老师拍板的正式全称是「吉林工程技术师范学院」。
  //   学校名会印在每一份交付物的表头上，评审看到三个名字就是硬伤。
  //   本通道统一课程身份信息（学校/教师/班级/学期），只改这几个明确字段，
  //   不碰正文内容——正文里的表述由老师自己把关（H10）。
  //   ① 默认 dryRun 只报不改；② 逐个产物记录改动前后，结果可对账。
  ipcMain.handle('v2:normalizeCourseIdentity', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const idn = payload.identity && typeof payload.identity === 'object' ? payload.identity : null;
      if (!idn || !Object.keys(idn).length) return { success: false, error: '缺 identity（老师拍板的身份信息）' };
      const dryRun = payload.dryRun !== false;
      const FIELDS = ['school', 'teacher', 'className', 'semester', 'department'];
      const changes = [];

      const all = (await db.listArtifacts({ notebookId }) || []).filter((a) => a && a.status !== 'deleted');

      // 就地改：对象里存在该字段且值不同才改，绝不新增没有的字段
      const patchObj = (obj, where, id) => {
        if (!obj || typeof obj !== 'object') return false;
        let touched = false;
        for (const k of FIELDS) {
          if (idn[k] === undefined) continue;
          if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
          const before = String(obj[k] == null ? '' : obj[k]);
          const after = String(idn[k]);
          if (before === after) continue;
          changes.push({ where: where + '.' + k, id, before, after });
          if (!dryRun) obj[k] = idn[k];
          touched = true;
        }
        return touched;
      };

      for (const a of all) {
        const c = a.content;
        if (!c || typeof c !== 'object') continue;
        const next = JSON.parse(JSON.stringify(c));
        let hit = false;
        hit = patchObj(next, a.type, a.id) || hit;
        if (next.header) hit = patchObj(next.header, a.type + '.header', a.id) || hit;
        if (next.course) hit = patchObj(next.course, a.type + '.course', a.id) || hit;
        if (next.dossier && next.dossier.course) hit = patchObj(next.dossier.course, a.type + '.dossier.course', a.id) || hit;
        if (hit && !dryRun) await db.updateArtifact(Number(a.id), { content: next });
      }

      // 笔记本本身（课程名/学校等展示信息的源头）
      const nb = typeof db.getNotebookById === 'function' ? await db.getNotebookById(notebookId) : null;
      if (nb) {
        const nbNext = {};
        for (const k of FIELDS) {
          if (idn[k] === undefined) continue;
          if (!Object.prototype.hasOwnProperty.call(nb, k)) continue;
          const before = String(nb[k] == null ? '' : nb[k]);
          if (before === String(idn[k])) continue;
          changes.push({ where: 'notebook.' + k, id: notebookId, before, after: String(idn[k]) });
          nbNext[k] = idn[k];
        }
        if (!dryRun && Object.keys(nbNext).length && typeof db.updateNotebook === 'function') {
          await db.updateNotebook(notebookId, nbNext);
        }
      }

      return {
        success: true,
        data: {
          dryRun,
          identity: idn,
          changes,
          summary: (dryRun ? '预览：' : '已统一：') + changes.length + ' 处课程身份信息（只改字段，不动正文）',
        },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
  // ── F94（2026-08-29 老师：清理你觉得没有用的图片）────────────────────────────
  //   课程库 _生成图片 目录累积了 750 个文件 476MB，其中只有约 40 张是课件在用的——
  //   其余是早期「3 候选配图」和多次重试留下的废弃产物（配图占了 AI 成本的 99.5%，
  //   候选数 3→1 之后不再新增，但历史包袱还在）。
  //   ⚠ 这些图被课件与报告**按绝对路径引用**：报告在线预览的 <img src> 就指向这里，
  //     整目录删掉会让报告图全裂。所以必须精确算出「在用集合」再动手。
  //   在用来源有三处，缺一不可：
  //     ① ppt_page_image 产物的 imagePath / filePath（页级配图的权威登记）
  //     ② ppt_outline.pptPages[].imagePath（页面对象上直接挂的）
  //     ③ 任何产物 content 里出现的该目录下文件名（证据附件、封面图等兜底扫描）
  //   删除方式是**移到 _removed 子目录**而非物理删除——老师随时可以捞回来。
  ipcMain.handle('v2:cleanupUnusedImages', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const dryRun = payload.dryRun !== false;

      const fsx = require('fs');
      const pathx = require('path');
      const ws = require('../../services/workspace-dir.service');
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      let courseDir = '';
      try {
        // 注意签名是 { db, courseName }，不是 notebookId
        courseDir = ws.courseDir ? await ws.courseDir({ db, courseName: nb.name || '' }) : '';
      } catch (e) { courseDir = ''; }
      if (!courseDir) {
        // 兜底：从任一产物的 imagePath 反推课程目录
        const any = (await db.listArtifacts({ notebookId }) || [])
          .map((a) => String((a.content && (a.content.imagePath || a.content.filePath)) || ''))
          .find((p) => p.includes('_生成图片'));
        if (any) courseDir = any.split('_生成图片')[0];
      }
      if (!courseDir) return { success: false, error: '定位不到课程目录（没有任何配图产物可反推）' };
      const imgDir = pathx.join(courseDir, '_生成图片');
      if (!fsx.existsSync(imgDir)) return { success: false, error: '_生成图片 目录不存在：' + imgDir };

      // ── 算「在用集合」
      const all = (await db.listArtifacts({ notebookId }) || []).filter((a) => a && a.status !== 'deleted');
      const used = new Set();
      const addPath = (p) => {
        const str = String(p || '').trim();
        if (!str) return;
        const base = str.split(/[\\/]/).pop();
        if (base) used.add(base);
      };
      for (const a of all) {
        const c = a.content;
        if (!c) continue;
        if (a.type === 'ppt_page_image') { addPath(c.imagePath); addPath(c.filePath); }
        if (a.type === 'ppt_outline' && Array.isArray(c.pptPages)) {
          c.pptPages.forEach((pg) => addPath(pg && pg.imagePath));
        }
        // 兜底：整个 content 里凡是提到该目录下的文件名都算在用
        const blob = typeof c === 'string' ? c : JSON.stringify(c);
        const re = /[\w.-]+\.(?:png|jpg|jpeg|webp)/gi;
        let m;
        while ((m = re.exec(blob))) used.add(m[0]);
      }

      // ── 扫盘比对
      const files = fsx.readdirSync(imgDir).filter((f) => {
        const fp = pathx.join(imgDir, f);
        try { return fsx.statSync(fp).isFile(); } catch (e) { return false; }
      });
      const keep = [];
      const drop = [];
      let keepBytes = 0;
      let dropBytes = 0;
      for (const f of files) {
        const size = (() => { try { return fsx.statSync(pathx.join(imgDir, f)).size; } catch (e) { return 0; } })();
        if (used.has(f)) { keep.push(f); keepBytes += size; } else { drop.push({ f, size }); dropBytes += size; }
      }

      // ── 执行：移到 _removed（可恢复）
      let moved = 0;
      if (!dryRun && drop.length) {
        const trash = pathx.join(imgDir, '_removed');
        fsx.mkdirSync(trash, { recursive: true });
        for (const d of drop) {
          try { fsx.renameSync(pathx.join(imgDir, d.f), pathx.join(trash, d.f)); moved += 1; } catch (e) { /* 跳过占用中的 */ }
        }
      }

      const mb = (n) => Math.round((n / 1048576) * 10) / 10;
      return {
        success: true,
        data: {
          dryRun,
          imgDir,
          total: files.length,
          keep: keep.length,
          keepMB: mb(keepBytes),
          drop: drop.length,
          dropMB: mb(dropBytes),
          moved,
          sampleKeep: keep.slice(0, 5),
          sampleDrop: drop.slice(0, 5).map((d) => d.f),
          summary: (dryRun ? '预览：' : '已移入 _removed：') + drop.length + ' 个未被任何产物引用的图片（' + mb(dropBytes)
            + ' MB）；保留在用 ' + keep.length + ' 个（' + mb(keepBytes) + ' MB）。移动不是删除，可从 _生成图片/_removed 取回。',
        },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { register, REJECT_REASONS };
