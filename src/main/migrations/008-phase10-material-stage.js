/**
 * 008-phase10-material-stage.js
 *
 * Phase-10（2026-08-05）：STAGE_ORDER 由 8 阶段扩为 9（新增起点 material「课程资料」）。
 *
 * 存量课程的处理原则（立项文档明确要求，勿改）：
 *   **不锁死下游**。老师此前建的课没有 course_context 产物，但绝不能因此卡住——
 *   material 是"可跳过"的软起点（contracts.computeUnlockedStages 里 material 与 schedule
 *   同为永远解锁的双起点），所以本迁移**不需要**给存量课补造任何 artifact。
 *
 * 那这条迁移做什么？只做两件安全的事：
 *   ① 给存量 notebook 打一个 `phase10Migrated` 标记 + `materialSkipped: true`，
 *      让界面能显示「未使用课程资料（可补传）」而不是显示成"未完成的第 0 阶段"；
 *   ② 修正 workflowStates：把 unlockedStages 里补上 'material'（老数据里没有这一项），
 *      否则前端按 unlockedStages 渲染时第 0 阶段会显示成锁着的。
 *
 * ⚠ 绝不做的事：不补造 course_context 假产物（那等于替老师"确认"了一份空档案，
 *   违反 H14 与立项风险②「错误被授予权威」）。
 */

'use strict';

const MIGRATION_ID = '008-phase10-material-stage';
const MIGRATION_VERSION = 1;

function run(db, log = console) {
  try {
    if (!db || typeof db._readData !== 'function' || typeof db._writeData !== 'function') {
      log.warn(`[migration:${MIGRATION_ID}] db 不可用，跳过`);
      return { success: false, skipped: true };
    }

    const data = db._readData();
    // 幂等登记（与 003-007 同款）：跑过就跳过，避免二次运行被计为 executed
    const migrations = Array.isArray(data.migrations) ? data.migrations : [];
    if (migrations.some((m) => m.id === MIGRATION_ID && m.version >= MIGRATION_VERSION)) {
      const skipSay = (typeof log.log === 'function') ? log.log.bind(log) : console.log;
      skipSay(`[migration:${MIGRATION_ID}] 已执行过 v${MIGRATION_VERSION}，跳过`);
      return { success: true, skipped: true };
    }

    let notebooksTouched = 0;
    let workflowsTouched = 0;

    // ① 存量 notebook 标记「未使用课程资料」
    const notebooks = Array.isArray(data.notebooks) ? data.notebooks : [];
    for (const nb of notebooks) {
      if (nb.phase10Migrated) continue;                       // 幂等
      const hasMaterials = Array.isArray(nb.courseMaterials) && nb.courseMaterials.length > 0;
      nb.phase10Migrated = true;
      nb.materialSkipped = !hasMaterials;                     // 无素材 = 跳过态（不是"未完成"）
      if (!Array.isArray(nb.courseMaterials)) nb.courseMaterials = [];
      notebooksTouched++;
    }

    // ② workflowStates 补 material 解锁项（老数据 unlockedStages 里没有它）
    const wfs = Array.isArray(data.workflowStates) ? data.workflowStates : [];
    for (const wf of wfs) {
      if (!Array.isArray(wf.unlockedStages)) continue;
      if (!wf.unlockedStages.includes('material')) {
        wf.unlockedStages = ['material', ...wf.unlockedStages];
        workflowsTouched++;
      }
    }

    migrations.push({ id: MIGRATION_ID, version: MIGRATION_VERSION, at: new Date().toISOString() });
    data.migrations = migrations;
    db._writeData(data);

    // ⚠ 调用方传入的 log 形态不统一（门禁传 {log,warn,error}，运行时传 console）——
    //   用 info→log→console.log 逐级兜底，避免 TypeError 让整条 migration 被误判为失败。
    const say = (typeof log.info === 'function') ? log.info.bind(log)
      : (typeof log.log === 'function') ? log.log.bind(log) : console.log;
    say(
      `[migration:${MIGRATION_ID}] 完成：notebook 标记 ${notebooksTouched} 个，` +
      `workflowState 补 material 解锁 ${workflowsTouched} 个（未补造任何 course_context 假产物）`
    );
    return { success: true, notebooksTouched, workflowsTouched };
  } catch (error) {
    log.error(`[migration:${MIGRATION_ID}] 失败：${error.message}`);
    return { success: false, error: error.message };
  }
}

module.exports = { MIGRATION_ID, MIGRATION_VERSION, run };
