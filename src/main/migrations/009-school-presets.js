/**
 * 009-school-presets.js
 *
 * 2026-08-07：建立「学校预设」集合，并落入第一条记录。
 *
 * 背景（刘老师原话）：
 *   「建议在源头设定单位换算规则，不然 AI 后面自己都乱了。
 *     一个学年有两个学期，一个学期有18周，一周有两次课，一次课有两个学时」
 *
 * ── 为什么把广纺织写在**迁移**里而不是代码里 ────────────────────────────
 *   H14 禁止的是"代码里的默认值悄悄填进产物"。这里性质不同：
 *     · 它是**一条可增删改的数据记录**，不是代码分支，也不是兜底常量；
 *     · 老师**必须显式点选**才会应用到课程——不选就一个字段都不填；
 *     · 界面上它和老师自建的预设完全平级，可改名、改数值、删除。
 *   哪天学校改了作息，老师自己在界面上改即可，不用改代码、不用发版。
 *
 * ⚠ 绝不做的事：**不给任何存量课程自动套用这套换算规则**。
 *   存量课程的 hoursPerSession / minutesPerHour 是老师当初填的，
 *   拿预设覆盖等于替老师改教学参数——那是最严重的越界。
 */

'use strict';

const MIGRATION_ID = '009-school-presets';
const MIGRATION_VERSION = 1;
const COLLECTION = 'schoolPresets';

function run(db, log = console) {
  try {
    if (!db || typeof db._readData !== 'function' || typeof db._writeData !== 'function') {
      log.warn(`[migration:${MIGRATION_ID}] db 不可用，跳过`);
      return { success: false, skipped: true };
    }

    const data = db._readData();
    const migrations = Array.isArray(data.migrations) ? data.migrations : [];
    if (migrations.some((m) => m.id === MIGRATION_ID && m.version >= MIGRATION_VERSION)) {
      const skipSay = (typeof log.log === 'function') ? log.log.bind(log) : console.log;
      skipSay(`[migration:${MIGRATION_ID}] 已执行过 v${MIGRATION_VERSION}，跳过`);
      return { success: true, skipped: true };
    }

    if (!Array.isArray(data[COLLECTION])) data[COLLECTION] = [];

    const NAME = '广州市纺织服装职业学校';
    let added = 0;
    if (!data[COLLECTION].some((x) => x && x.name === NAME)) {
      data[COLLECTION].push({
        id: 'sp_gfz_default',
        name: NAME,
        shortName: '广纺校',
        // 刘老师给的作息：1 学年 2 学期 · 1 学期 18 周 · 1 周 2 次课 · 1 次课 2 学时 · 1 学时 40 分钟
        // 自洽性验证：18 × 2 × 2 = 72 学时 = 36 次课，与《服装产品传播》完全对上
        termsPerYear: 2,
        weeksPerTerm: 18,
        sessionsPerWeek: 2,
        hoursPerSession: 2,
        minutesPerHour: 40,
        usedCount: 0,
        seeded: true,        // 界面据此提示"系统内置，可改可删"
        createdAt: new Date().toISOString(),
      });
      added = 1;
    }

    migrations.push({ id: MIGRATION_ID, version: MIGRATION_VERSION, at: new Date().toISOString() });
    data.migrations = migrations;
    db._writeData(data);

    const say = (typeof log.log === 'function') ? log.log.bind(log) : console.log;
    say(`[migration:${MIGRATION_ID}] 完成：学校预设 +${added}（未改动任何存量课程的教学参数）`);
    return { success: true, presetsAdded: added };
  } catch (error) {
    log.error(`[migration:${MIGRATION_ID}] 失败：${error.message}`);
    return { success: false, error: error.message };
  }
}

module.exports = { MIGRATION_ID, MIGRATION_VERSION, run };
