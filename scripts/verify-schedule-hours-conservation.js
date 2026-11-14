/**
 * verify-schedule-hours-conservation.js
 *
 * 验证：schedule 学时守恒（修复 2026-05-15 老师反馈"36 学时 → 18 行"语义混淆）
 *
 * 测试用例（6 项）：
 *   ① AI 输出每行带 hours 字段 → normalize 保留
 *   ② AI 输出 hours 合计 = totalHours → 不缩放
 *   ③ AI 输出 hours 合计 ≠ totalHours → 自动按比例缩放
 *   ④ 缩放后小数误差 → 最后一行兜底校正
 *   ⑤ AI 输出无 hours 字段 → 默认 4 学时/行
 *   ⑥ 36 学时课程：合理输出 9-18 行（每行 2-4 学时）
 */
const path = require('path');
const scheduleSvc = require(path.resolve(__dirname, '..', 'src/main/services/schedule.service.js'));
const { normalizeSchedule } = scheduleSvc._internal;

function runCases() {
  const cases = [];
  const pass = (n) => { cases.push({ n, ok: true }); console.log(`  ✓ ${n}`); };
  const fail = (n, msg) => { cases.push({ n, ok: false, msg }); console.log(`  ✗ ${n} — ${msg}`); };

  // ① hours 字段保留（header.totalHours = 合计 → 不触发缩放）
  {
    const r = normalizeSchedule({
      header: { totalHours: 6 },
      schedule: [
        { week: 1, session: 1, content: '安全', hours: 2, method: '讲授' },
        { week: 2, session: 2, content: '内容', hours: 4, method: '讲授' },
      ],
    }, {});
    if (r.schedule.length === 2 && r.schedule[0].hours === 2 && r.schedule[1].hours === 4) {
      pass('① hours 字段被 normalize 保留');
    } else fail('①', JSON.stringify(r.schedule));
  }

  // ② 合计正好 = totalHours → 不缩放
  {
    const r = normalizeSchedule({
      header: { totalHours: 6 },
      schedule: [
        { week: 1, content: 'A', hours: 2, method: '讲授' },
        { week: 2, content: 'B', hours: 4, method: '讲授' },
      ],
    }, {});
    const sum = r.schedule.reduce((s, x) => s + x.hours, 0);
    if (sum === 6) pass('② 学时合计 = 目标 → 不缩放');
    else fail('②', `sum=${sum}`);
  }

  // ③ AI 给的合计偏少 → 缩放
  {
    const r = normalizeSchedule({
      header: { totalHours: 72 },
      // AI 给 18 行 × 2 学时 = 36，但 target=72 → 应缩放到 72
      schedule: Array.from({ length: 18 }, (_, i) => ({
        week: Math.floor(i / 1) + 1, session: i + 1,
        content: `教学内容 ${i + 1}`, hours: 2, method: '讲授',
      })),
    }, { totalHours: 72 });
    const sum = r.schedule.reduce((s, x) => s + x.hours, 0);
    if (Math.abs(sum - 72) < 0.5) pass(`③ 合计 36 → 自动缩放到 72（实际 ${sum}）`);
    else fail('③', `sum=${sum}`);
  }

  // ④ 小数误差兜底
  {
    // 7 行 × 5 = 35，target=36，比例 36/35=1.0286，缩放后每行≈5.143→四舍 5
    // 最后一行兜底补差
    const r = normalizeSchedule({
      header: { totalHours: 36 },
      schedule: Array.from({ length: 7 }, (_, i) => ({
        week: i + 1, content: `内容 ${i + 1}`, hours: 5, method: '讲授',
      })),
    }, { totalHours: 36 });
    const sum = r.schedule.reduce((s, x) => s + x.hours, 0);
    if (Math.abs(sum - 36) < 0.01) pass(`④ 小数误差兜底（合计精准 36，实际 ${sum}）`);
    else fail('④', `sum=${sum}`);
  }

  // ⑤ AI 无 hours 字段 → 默认 4
  {
    const r = normalizeSchedule({
      header: { totalHours: 8 },
      schedule: [
        { week: 1, content: 'A', method: '讲授' },
        { week: 2, content: 'B', method: '讲授' },
      ],
    }, { totalHours: 8 });
    // 断言修正（2026-07-13 D1 顺手发现）：原断言"默认 4 学时/行"对应的 `|| 4` 兜底
    //   已被 T7/H14 反硬编码删除，本条早已失效但脚本不在 gate 里没被发现。
    //   现行为：无 hours 的行保持 0，由学时守恒兜底把差额吸收到末行——断言只锁"合计守恒"。
    const sum5 = r.schedule.reduce((s, x) => s + (Number(x.hours) || 0), 0);
    if (Math.abs(sum5 - 8) < 0.01) {
      pass(`⑤ AI 无 hours 字段 → 不默认兜底（H14），守恒吸收后合计 ${sum5}`);
    } else fail('⑤', JSON.stringify(r.schedule.map((x) => x.hours)));
  }

  // ⑥ 36 学时课程：合理行数
  {
    // 模拟 AI 输出 18 行 2 学时
    const r = normalizeSchedule({
      header: { totalHours: 36 },
      schedule: Array.from({ length: 18 }, (_, i) => ({
        week: Math.ceil((i + 1) / 1), session: i + 1,
        content: `课次 ${i + 1}`, hours: 2, method: '讲授',
      })),
    }, { totalHours: 36 });
    const sum = r.schedule.reduce((s, x) => s + x.hours, 0);
    if (r.schedule.length === 18 && sum === 36) {
      pass('⑥ 36 学时 → 18 行 × 2 学时 = 36（精准守恒）');
    } else fail('⑥', `rows=${r.schedule.length} sum=${sum}`);
  }

  // ⑦⑧⑨ D1 防回归（2026-07-13 v4.5.0 版本测试）：老师手输路径 strictHours 学时冲突必须拒存
  {
    // ⑦ strict 模式：合计 11 ≠ 表头 10 → 必须 throw HOURS_CONFLICT（不许静默缩放）
    let threw = null;
    try {
      normalizeSchedule({
        header: { totalHours: 10 },
        schedule: [
          { week: 1, session: 1, content: 'A', hours: 2, method: '讲授' },
          { week: 2, session: 2, content: 'B', hours: 2, method: '讲授' },
          { week: 3, session: 3, content: 'C', hours: 3, method: '讲授' },
          { week: 4, session: 4, content: 'D', hours: 2, method: '讲授' },
          { week: 5, session: 5, content: 'E', hours: 2, method: '讲授' },
        ],
      }, { totalHours: 10, strictHours: true });
    } catch (e) { threw = e; }
    if (threw && threw.code === 'HOURS_CONFLICT' && /11/.test(threw.message) && /10/.test(threw.message)
      && Array.isArray(threw.detail?.rowHours) && threw.detail.rowHours[2] === 3) {
      pass('⑦ D1·strict 模式学时冲突 → 拒存（HOURS_CONFLICT，含行明细）');
    } else fail('⑦', threw ? `${threw.code}/${threw.message}` : '未抛错（静默改数回归！）');
  }
  {
    // ⑧ strict 模式：合计 = 表头 → 正常通过，学时原样保留
    const r = normalizeSchedule({
      header: { totalHours: 10 },
      schedule: Array.from({ length: 5 }, (_, i) => ({
        week: i + 1, session: i + 1, content: `L${i + 1}`, hours: 2, method: '讲授',
      })),
    }, { totalHours: 10, strictHours: true });
    const hoursOk = r.schedule.every((x) => x.hours === 2);
    if (r.schedule.length === 5 && hoursOk) pass('⑧ D1·strict 模式守恒达标 → 正常保存，学时原样');
    else fail('⑧', JSON.stringify(r.schedule.map((x) => x.hours)));
  }
  {
    // ⑨ 非 strict（AI 清洗路径）：冲突仍走缩放（老行为保留，不误伤生成链）
    const r = normalizeSchedule({
      header: { totalHours: 10 },
      schedule: [
        { week: 1, content: 'A', hours: 2, method: '讲授' },
        { week: 2, content: 'B', hours: 2, method: '讲授' },
        { week: 3, content: 'C', hours: 3, method: '讲授' },
        { week: 4, content: 'D', hours: 2, method: '讲授' },
        { week: 5, content: 'E', hours: 2, method: '讲授' },
      ],
    }, { totalHours: 10 });
    const sum = r.schedule.reduce((s, x) => s + x.hours, 0);
    if (Math.abs(sum - 10) < 0.01) pass('⑨ D1·AI 清洗路径（非 strict）→ 缩放行为保留');
    else fail('⑨', `sum=${sum}`);
  }
  {
    // ⑩ normalizeFromUserEdit 必须走 strict（防有人把 strictHours 从用户路径摘掉）
    let threw = null;
    try {
      scheduleSvc.normalizeFromUserEdit({
        header: { totalHours: 10 },
        schedule: [
          { week: 1, session: 1, content: 'A', hours: 5, method: '讲授' },
          { week: 2, session: 2, content: 'B', hours: 6, method: '讲授' },
        ],
      }, { totalHours: 10 });
    } catch (e) { threw = e; }
    if (threw && threw.code === 'HOURS_CONFLICT') pass('⑩ D1·normalizeFromUserEdit 强制 strict（接线防拆）');
    else fail('⑩', threw ? String(threw.message) : '未抛错');
  }

  {
    // ⑪ D3 防回归：AI 路径编造拆分"理论4+实训4+考核2"（恰好=总学时10）→ 必须按真实行派生覆盖
    //    行全为"理论讲授"→ 派生应为 理论10/实训0/考核0，且覆盖记入编造审计
    const r = normalizeSchedule({
      header: { totalHours: 10, theoryHours: 4, practiceHours: 4, examHours: 2 },
      schedule: Array.from({ length: 5 }, (_, i) => ({
        week: i + 1, session: i + 1, content: `理论内容 ${i + 1}`, hours: 2, method: '理论讲授',
      })),
    }, { totalHours: 10 });
    const h = r.header;
    const audited = (r._fabricationAudit?.corrections || []).some((c) => c.field === 'examHours');
    if (h.theoryHours === 10 && h.practiceHours === 0 && h.examHours === 0 && audited) {
      pass('⑪ D3·AI 编造拆分(4+4+2=10) → 按真实行派生(10/0/0) + 记入编造审计');
    } else fail('⑪', `理论${h.theoryHours}/实训${h.practiceHours}/考核${h.examHours} audited=${audited}`);
  }
  {
    // ⑫ D3 边界：strict（老师手输）路径拆分和=总学时 → 尊重老师拆分不派生
    const r = normalizeSchedule({
      header: { totalHours: 10, theoryHours: 5, practiceHours: 5, examHours: 0 },
      schedule: Array.from({ length: 5 }, (_, i) => ({
        week: i + 1, session: i + 1, content: `内容 ${i + 1}`, hours: 2, method: '理论讲授',
      })),
    }, { totalHours: 10, strictHours: true });
    const h = r.header;
    if (h.theoryHours === 5 && h.practiceHours === 5 && h.examHours === 0) {
      pass('⑫ D3·老师手输拆分(5+5+0=10) → 原样尊重不派生');
    } else fail('⑫', `理论${h.theoryHours}/实训${h.practiceHours}/考核${h.examHours}`);
  }

  const passed = cases.filter((c) => c.ok).length;
  console.log(`\n[verify-schedule-hours-conservation] ${passed}/${cases.length} 通过`);
  if (passed < cases.length) {
    console.log('失败：', cases.filter((c) => !c.ok).map((c) => c.n).join(' / '));
    process.exit(1);
  }
}

runCases();

async function verifyHomeworkScope() {
  const assert = require('node:assert/strict');
  const handlers = {};
  const baseline = { schedule: [{ session: 1, homework: 1 }, { session: 2, homework: 0 }] };
  const schedule = { id: 1, notebookId: 9, type: 'schedule_table', status: 'draft',
    metadata: { scheduleBeforeEdit: baseline },
    content: { schedule: [{ session: 1, homework: 1 }, { session: 2, homework: 2 }] } };
  const items = ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video', 'report', 'homework']
    .map((stage, index) => ({ id: index + 2, stage, metadata: { lessonNumber: index === 7 ? 1 : 2 } }));
  const writes = [];
  let conflict = true;
  const db = {
    getArtifactById: async () => schedule,
    getNotebookById: async () => null,
    listArtifacts: async () => items,
    markDownstreamDirty: async () => assert.fail('Unexpected course-wide invalidation'),
    updateArtifact: async (id, patch, options) => {
      assert.ok(options?.expectedRevision);
      if (conflict && id === 8) throw new Error('revision conflict');
      writes.push([id, patch]);
      return { ...schedule, ...patch };
    },
  };
  require('../src/main/ipc/v2/schedule.handlers').register({ handle: (channel, fn) => { handlers[channel] = fn; } }, () => ({ db }));
  const confirm = () => handlers['v2:confirmSchedule']({}, { notebookId: 9, artifactId: 1 });
  assert.equal((await confirm()).success, false);
  assert.deepEqual(writes.map(([id]) => id), [6]);
  assert.equal(schedule.metadata.scheduleBeforeEdit, baseline);
  conflict = false;
  writes.length = 0;
  assert.equal((await confirm()).success, true);
  assert.deepEqual(writes.map(([id]) => id), [6, 8, 1]);
  console.log('PASS homework count scope and confirmation retry after a revision conflict');
}

verifyHomeworkScope().catch(error => { console.error(error); process.exitCode = 1; });
