/**
 * v2 批量复核 handlers（Phase-10 配套 · 2026-08-05 老师需求）
 *
 * channel：
 *   v2:reviewStageBatch    某阶段全部节课的确定性质检（零 AI 调用，秒出）
 *   v2:rejectArtifact      老师标「不满意」+ 原因 → 进否决台账
 *   v2:getRejectLedger     读否决台账（供晨报算「机器通过率 vs 老师通过率」失准度）
 *
 * 为什么否决台账重要（老师原话引出的设计）：
 *   老师问「机器认为合格但老师不满意，如何补救」。补救分两层——
 *   当下这份可手改/带意见重生成；**但真正的补救是让这次不满意防住后面 22 份**。
 *   所以每次否决都要留下"哪方面不满意"，同类累计 2 次进 rubric 候选、3 次进 eval 永久考题。
 *   这是把老师意见沉淀成标准的账本，不是智能纠错。
 */
const path = require('path');
const fs = require('fs');
const reviewSvc = require('../../services/batch-review.service');

const LEDGER = path.join(__dirname, '../../../../.claude/autopilot/reject-ledger.jsonl');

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

      const artifacts = (db.getArtifactsByNotebook ? db.getArtifactsByNotebook(notebookId) : []) || [];

      // 进度表作为跨产物一致性的锚
      let scheduleRows = [];
      const sch = artifacts
        .filter((a) => a.type === 'schedule_table')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (sch?.content?.schedule) scheduleRows = sch.content.schedule;

      const result = reviewSvc.reviewStage({ stage, artifacts, scheduleRows });

      // 附上该 notebook 已有的否决记录，前端可标出"老师曾否决过"
      let rejects = [];
      try {
        if (fs.existsSync(LEDGER)) {
          rejects = fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean)
            .map((l) => { try { return JSON.parse(l); } catch { return null; } })
            .filter((r) => r && r.notebookId === notebookId && r.stage === stage);
        }
      } catch (_) { /* 台账读失败不影响质检 */ }

      return { success: true, data: { ...result, rejects } };
    } catch (error) {
      console.error('[v2:reviewStageBatch]', error);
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

      fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
      fs.appendFileSync(LEDGER, JSON.stringify(rec) + '\n', 'utf8');

      // 同类否决计数 —— 达阈值时提示（2 次进 rubric 候选 / 3 次进 eval 考题）
      const all = fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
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

  // ── 读台账 ──────────────────────────────────────────────────
  ipcMain.handle('v2:getRejectLedger', async () => {
    try {
      if (!fs.existsSync(LEDGER)) return { success: true, data: { records: [], stats: null } };
      const records = fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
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
}

module.exports = { register, REJECT_REASONS };
