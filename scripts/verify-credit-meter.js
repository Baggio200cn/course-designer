#!/usr/bin/env node
'use strict';
/**
 * verify-credit-meter.js — 商用计量门禁（学校额度池 + 按节 Credit · 2026-09-11 老师拍板四条）
 *
 * A 段（进程内 · pglite 内存库 · 测试 handler，不调 AI、不花钱）：
 *   ① 首次生成成功按权重扣；重新生成不扣；失败 / 抛错不扣且释放占用
 *   ② 多账号共用一个池；批量单里嵌套的子通道只扣一次；靠 designId 反查节次
 *   ③ 清空重做后再生成扣 30，再重新生成不扣
 *   ④ 配图：60 张内不扣，第 61 张扣 25，第 111 张再扣 25；认不出节次不计
 *   ⑤ 额度不足直接拦（QUOTA_EXCEEDED、不可重试）；配图超额闸；并发占用不超扣
 *   ⑥ 老码 / 管理员 / 开关关闭：不计量
 *   ⑦ 加油包、续期结转（≤ 年度额度 20%，加油包剩余带过去）、登记前预检、报表 CSV
 * B 段（真起 src/server/server.js，HTTP 打）：
 *   平台管理员建校 → 开学校管理员 → 学校管理员登录、看概览、开老师账号 → 老师 /api/me 显示 Credit、看不到 ¥、
 *   进不了学校页 → 学校管理员停用 → 老师立即 401 → 报表可下载 → 非管理员碰不到平台接口
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-credit-verify-'));
process.env.YUKE_DATA_ROOT = DATA;
process.env.YUKE_PG_URL = 'pglite://memory';   // 强制内存库：门禁绝不连生产库（2026-09-08 教训）
process.env.YUKE_CREDIT_METER = '1';

const ctx = require(path.join(ROOT, 'src/server/context.js'));
const credit = require(path.join(ROOT, 'src/server/credit.js'));
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
const inv = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 测试 handler：经 wrapIpcMain 注册（与生产同一个注册口 → 同一层计量）
const ipc = inv.wrapIpcMain({ handle() {}, removeHandler() {} });
const mode = { value: 'ok', delay: 0 };
const answer = async (p) => {
  if (mode.delay) await sleep(mode.delay);
  if (mode.value === 'throw') throw new Error('故意抛错');
  if (mode.value === 'fail') return { success: false, error: '故意失败' };
  if (mode.value === 'soft') return { success: true, data: { ok: false, error: '质检未过' } };
  return { success: true, data: { ok: true, lessonNumber: p && p.lessonNumber } };
};
for (const ch of ['v2:quizGenerate', 'v2:homeworkGenerate', 'v2:generateDesign', 'v2:generateMicroVideo', 'v2:lessonGenerateDraft']) ipc.handle(ch, async (e, p) => answer(p));
ipc.handle('v2:generatePptPlan', async (e, p) => { const r = await answer(p); if (r.success) r.data.pages = [{ title: 'x' }]; return r; });
ipc.handle('v2:pptLessonBatchStep', async (e, p) => {
  const plan = await inv.invokeHandler('v2:generatePptPlan', { notebookId: p.notebookId, designId: p.designId });
  if (!plan || !plan.success) return { success: true, data: { ok: false, error: '大纲失败' } };
  return { success: true, data: { ok: true } };
});
ipc.handle('v2:savePptStage', async () => ({ success: true }));
ipc.handle('v2:notMetered', async () => ({ success: true }));

const call = (tenant, channel, payload) => ctx.runAs({ userId: tenant }, () => { ctx.setScope({ channel, notebookId: payload.notebookId || null, lessonNumber: payload.lessonNumber || null }); return inv.invokeHandler(channel, payload); });
const used = async (sid) => (await credit.balance(sid)).used;
const heldCount = async () => Number((await client.query("SELECT COUNT(*)::int AS n FROM credit_ledger WHERE status='held'")).rows[0].n);
async function expectQuota(fn) { try { await fn(); return null; } catch (e) { return e; } }

async function partA() {
  console.log('\n═══ A 段 · 计量规则（进程内）═══\n');
  await client.ensureSchema();
  global.__yukeMeter = credit.meter;
  credit.setAdminCodes(new Set(['YK-ADMIN-T']));

  const A = await credit.createSchool({ name: '测试职业技术学院', tier: '教研室版' });
  ok(A.total === 6000 && A.remaining === 6000 && A.maxAccounts === 10, `建校：教研室版 6000 Credit、账号上限 10（实际 ${A.total} / ${A.maxAccounts}）`);
  const t1 = ctx.createInvite({ name: '王老师', schoolId: A.schoolId }).userId;
  const t2 = ctx.createInvite({ name: '李老师', schoolId: A.schoolId }).userId;
  const legacy = ctx.createInvite({ name: '试用老师', quotaCNY: 100 }).userId;
  ctx.createInvite({ name: '管理员', code: 'YK-ADMIN-T', schoolId: A.schoolId });
  ok(credit.schoolOfTenant(t1) && credit.schoolOfTenant(t1).schoolId === A.schoolId && !credit.schoolOfTenant(legacy) && !credit.schoolOfTenant('YK-ADMIN-T'), '租户 → 学校：老师挂学校、老码不挂、管理员不挂');

  // ① 首次扣 / 重新生成不扣 / 失败不扣
  await call(t1, 'v2:quizGenerate', { notebookId: 1, lessonNumber: 1 });
  ok(await used(A.schoolId) === 10, '① 第 1 节测验首次生成成功 → 扣 10');
  await call(t1, 'v2:quizGenerate', { notebookId: 1, lessonNumber: 1 });
  ok(await used(A.schoolId) === 10, '① 同一节测验重新生成 → 不扣');
  mode.value = 'fail'; await call(t1, 'v2:homeworkGenerate', { notebookId: 1, lessonNumber: 1 });
  mode.value = 'soft'; await call(t1, 'v2:homeworkGenerate', { notebookId: 1, lessonNumber: 1 });
  mode.value = 'throw'; const thrown = await expectQuota(() => call(t1, 'v2:homeworkGenerate', { notebookId: 1, lessonNumber: 1 }));
  mode.value = 'ok';
  ok(await used(A.schoolId) === 10 && await heldCount() === 0 && thrown && /故意抛错/.test(thrown.message), '① 失败 / 质检未过 / 抛错 → 都不扣，占用全部释放，原错误照常抛出');
  await call(t1, 'v2:homeworkGenerate', { notebookId: 1, lessonNumber: 1 });
  ok(await used(A.schoolId) === 15, '① 作业成功 → 扣 5（累计 15）');

  // ② 共用池 / 嵌套只扣一次 / designId 反查节次
  await call(t2, 'v2:generateDesign', { notebookId: 2, lessonMeta: { lessonNumber: 1, topic: 't' } });
  ok(await used(A.schoolId) === 25, '② 另一位老师的设计扣进同一个池（累计 25）');
  await client.query("INSERT INTO artifacts (tenant, id, notebook_id, type, stage, lesson_number, doc) VALUES ($1, 501, 1, 'design_doc', 'design', 3, '{}'::jsonb)", [t1]);
  await call(t1, 'v2:pptLessonBatchStep', { notebookId: 1, lessonNumber: 3, designId: 501 });
  const pptRows = Number((await client.query("SELECT COUNT(*)::int AS n FROM credit_ledger WHERE stage='ppt' AND kind='stage' AND tenant=$1", [t1])).rows[0].n);
  ok(await used(A.schoolId) === 75 && pptRows === 1, `② 批量课件单（内部再调课件规划）→ 只扣一次 50（累计 ${await used(A.schoolId)}，流水 ${pptRows} 条）`);
  await call(t1, 'v2:generatePptPlan', { notebookId: 1, designId: 501 });
  ok(await used(A.schoolId) === 75, '② 单独重新规划第 3 节课件（只带 designId，反查出节次）→ 不扣');

  // ③ 清空重做
  await call(t1, 'v2:savePptStage', { notebookId: 1, pptOutline: { pages: [] }, lessonContext: { lessonNumber: 3 } });
  await call(t1, 'v2:generatePptPlan', { notebookId: 1, designId: 501 });
  ok(await used(A.schoolId) === 105, `③ 清空重做后再生成课件 → 扣 30（累计 ${await used(A.schoolId)}）`);
  await call(t1, 'v2:generatePptPlan', { notebookId: 1, designId: 501 });
  ok(await used(A.schoolId) === 105, '③ 之后再重新生成 → 不扣');
  await call(t1, 'v2:savePptStage', { notebookId: 1, pptOutline: { pages: [{ title: 'a' }] }, lessonContext: { lessonNumber: 3 } });
  await call(t1, 'v2:generatePptPlan', { notebookId: 1, designId: 501 });
  ok(await used(A.schoolId) === 105, '③ 普通保存（有页面）不算清空 → 不扣');

  // ④ 配图公平使用
  const sc = { notebookId: 1, lessonNumber: 3 };
  for (let i = 0; i < 60; i++) await credit.imageAfter(t1, sc);
  const u60 = await used(A.schoolId);
  const r61 = await credit.imageAfter(t1, sc);
  const u61 = await used(A.schoolId);
  for (let i = 62; i <= 110; i++) await credit.imageAfter(t1, sc);
  const u110 = await used(A.schoolId);
  await credit.imageAfter(t1, sc);
  const u111 = await used(A.schoolId);
  ok(u60 === 105 && r61.charged === 25 && u61 === 130 && u110 === 130 && u111 === 155, `④ 配图 60 张不扣 → 第 61 张扣 25 → 到 110 张不扣 → 第 111 张再扣 25（${u60}/${u61}/${u110}/${u111}）`);
  const noLesson = await credit.imageAfter(t1, { notebookId: 1 });
  ok(noLesson === null && await used(A.schoolId) === 155, '④ 认不出节次的配图不计数、不扣');
  const par = await Promise.all(Array.from({ length: 8 }, () => credit.imageAfter(t2, { notebookId: 2, lessonNumber: 9 })));
  ok(par.filter((x) => x.charged).length === 0 && Math.max(...par.map((x) => x.images)) === 8, '④ 并发 8 张配图计数不丢（原子 +1）');

  // ⑤ 额度不足直接拦
  const B = await credit.createSchool({ name: '额度紧张学院', tier: '体验版' });
  await credit.adjust(B.schoolId, -1965, '门禁：压到只剩 35');
  const t3 = ctx.createInvite({ name: '赵老师', schoolId: B.schoolId }).userId;
  const e1 = await expectQuota(() => call(t3, 'v2:generatePptPlan', { notebookId: 7, lessonNumber: 1 }));
  ok(e1 && e1.code === 'QUOTA_EXCEEDED' && e1.retryable === false && /50 Credit/.test(e1.message) && /35/.test(e1.message), `⑤ 剩 35 做课件（50）→ 生成前拦下，QUOTA_EXCEEDED 不可重试：「${e1 && e1.message}」`);
  const pre = await credit.precheck('v2:generatePptPlan', { notebookId: 7, lessonNumber: 1 }, t3);
  ok(typeof pre === 'string' && /额度不足/.test(pre), '⑤ 登记任务前的预检同样给出「额度不足」');
  await call(t3, 'v2:generateDesign', { notebookId: 7, lessonMeta: { lessonNumber: 1 } });
  await call(t3, 'v2:quizGenerate', { notebookId: 7, lessonNumber: 1 });
  ok((await credit.balance(B.schoolId)).remaining === 15, '⑤ 余额够的环节照常扣（35 → 设计 10 → 测验 10 → 剩 15）');
  ok(await credit.precheck('v2:quizGenerate', { notebookId: 7, lessonNumber: 1 }, t3) === null, '⑤ 已扣过的环节预检放行（重新生成不扣）');
  await call(t3, 'v2:quizGenerate', { notebookId: 7, lessonNumber: 1 });
  ok((await credit.balance(B.schoolId)).remaining === 15, '⑤ 余额不足时，已扣过的环节仍可免费重新生成');
  for (let i = 0; i < 60; i++) await credit.imageAfter(t3, { notebookId: 7, lessonNumber: 1 });
  const eImg = await expectQuota(() => credit.imageGate(t3, { notebookId: 7, lessonNumber: 1 }));
  const okImg = await expectQuota(() => credit.imageGate(t3, { notebookId: 7, lessonNumber: 2 }));
  ok(eImg && eImg.code === 'QUOTA_EXCEEDED' && !okImg, '⑤ 配图超额闸：第 61 张要扣 25 而只剩 15 → 拦；另一节 60 张以内 → 放行');
  const D = await credit.createSchool({ name: '并发学院', tier: '体验版' });
  await credit.adjust(D.schoolId, -1880, '门禁：压到 120');
  const t4 = ctx.createInvite({ name: '钱老师', schoolId: D.schoolId }).userId;
  mode.delay = 40;
  const res = await Promise.allSettled([1, 2, 3, 4, 5].map((ln) => call(t4, 'v2:generatePptPlan', { notebookId: 8, lessonNumber: ln })));
  mode.delay = 0;
  const okN = res.filter((r) => r.status === 'fulfilled').length;
  const bD = await credit.balance(D.schoolId);
  ok(okN === 2 && bD.remaining === 20 && bD.held === 0, `⑤ 剩 120 时 5 节课件并发 → 只放行 2 节、剩 20、不透支（放行 ${okN}，剩 ${bD.remaining}）`);

  // ⑥ 不计量的情形
  const before = Number((await client.query('SELECT COUNT(*)::int AS n FROM credit_ledger')).rows[0].n);
  await call(legacy, 'v2:quizGenerate', { notebookId: 3, lessonNumber: 1 });
  await call('YK-ADMIN-T', 'v2:quizGenerate', { notebookId: 3, lessonNumber: 1 });
  await call(t1, 'v2:notMetered', { notebookId: 1, lessonNumber: 1 });
  process.env.YUKE_CREDIT_METER = '0';
  await call(t1, 'v2:lessonGenerateDraft', { notebookId: 1, lessonMeta: { lessonNumber: 5 } });
  process.env.YUKE_CREDIT_METER = '1';
  const after = Number((await client.query('SELECT COUNT(*)::int AS n FROM credit_ledger')).rows[0].n);
  ok(after === before, '⑥ 老码 / 管理员 / 非生成通道 / 开关关闭 → 一笔流水都不产生');
  const delete1 = global.__yukeMeter; delete global.__yukeMeter;
  const r0 = await call(t1, 'v2:quizGenerate', { notebookId: 99, lessonNumber: 1 });
  global.__yukeMeter = delete1;
  ok(r0 && r0.success && Number((await client.query('SELECT COUNT(*)::int AS n FROM credit_ledger')).rows[0].n) === after, '⑥ 桌面版（没有 __yukeMeter）→ handler 原样调用');

  // ⑥b 网页开关（数据目录标记文件；env 设了以 env 为准）
  delete process.env.YUKE_CREDIT_METER;
  credit.setMeterFlag(false);
  const offByDefault = !credit.enabled();
  credit.setMeterFlag(true, 'verify');
  const onByFlag = credit.enabled() && credit.meterState().source === 'flag';
  process.env.YUKE_CREDIT_METER = '0';
  const envWins = !credit.enabled();
  credit.setMeterFlag(false);
  process.env.YUKE_CREDIT_METER = '1';
  ok(offByDefault && onByFlag && envWins, '⑥b 开关：没设 env 默认关 → 写标记文件即开（不重启）→ env=0 强制关优先');

  // ⑦ 加油包 / 续期 / 报表
  const bp = await credit.addPack(A.schoolId, { lessons: 20 });
  ok(bp.pack === 2000 && bp.total === 8000, '⑦ 加 20 节加油包 → 总额度 6000 + 2000');
  const E = await credit.createSchool({ name: '续期学院', tier: '教研室版' });
  await credit.addPack(E.schoolId, { lessons: 20 });
  await credit.adjust(E.schoolId, -1000, '门禁：模拟用掉 1000');
  const rn = await credit.renew(E.schoolId, {});
  ok(rn.carry === 1200 && rn.packRemaining === 2000 && rn.balance.total === 9200 && rn.balance.used === 0,
    `⑦ 续期：年度剩 5000 只结转 20% = 1200，加油包 2000 原样带过去，新一期 6000 + 1200 + 2000 = ${rn.balance.total}、已用清零`);
  const csv = await credit.reportCsv(A.schoolId);
  ok(csv.charCodeAt(0) === 0xFEFF && /按老师汇总/.test(csv) && /王老师/.test(csv) && /教学课件/.test(csv) && /清空重做/.test(csv) && /配图超额/.test(csv), '⑦ 报表 CSV：带 BOM（Excel 直接打开）、按老师汇总 + 扣费明细（课件 / 清空重做 / 配图超额）');
  const sum = await credit.accountSummary(A.schoolId);
  const w = sum.find((a) => a.name === '王老师');
  // 王老师：测验 10 + 作业 5 + 课件 50 + 清空重做 30 + 配图超额 25×2 = 145；做过第 1、3 节
  ok(w && w.used === 145 && w.lessons === 2, `⑦ 按老师汇总：王老师本期 145 Credit、做过 2 节（实际 ${w && w.used} / ${w && w.lessons}）`);
  let capErr = null;
  const F = await credit.createSchool({ name: '上限学院', tier: '体验版' });
  for (let i = 0; i < 4; i++) { try { await credit.createSchoolInvite(F.schoolId, { name: '老师' + i }); } catch (e) { capErr = e; } }
  ok(capErr && /上限/.test(capErr.message) && credit.accountsOf(F.schoolId).length === 3, '⑦ 体验版账号上限 3：第 4 个开号被拒');
}

// ── B 段：真起服务 ─────────────────────────────────────────────────────────
function req(base, method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const r = http.request(`${base}${p}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const buf = Buffer.concat(chunks); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) { /* raw */ } resolve({ status: res.statusCode, headers: res.headers, json, text: buf.toString('utf8') }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cookieOf = (res) => (res.headers['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');

async function partB() {
  console.log('\n═══ B 段 · 真起服务：建校 → 学校管理员 → 老师 ═══\n');
  const DATA2 = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-credit-web-'));
  fs.writeFileSync(path.join(DATA2, 'invites.json'), JSON.stringify({ 'YK-VERIFY-ADMIN': { name: '平台管理员', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false } }));
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], {
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'YUKE_CREDIT_METER')), YUKE_DATA_ROOT: DATA2, YUKE_PORT: '0', YUKE_ADMIN_CODES: 'YK-VERIFY-ADMIN', YUKE_PG_URL: 'pglite://memory' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  try {
    const deadline = Date.now() + 90000;
    let base;
    let up = false;
    while (Date.now() < deadline && child.exitCode === null) {
      base = logs.match(/\[yuke-web\] listening (http:\/\/127\.0\.0\.1:\d+\/yuke)\s/)?.[1];
      if (base) {
        try { if ((await req(base, 'GET', '/healthz')).status === 200) { up = true; break; } } catch (_) { /* 未起 */ }
      }
      await sleep(500);
    }
    ok(up, '服务起来了（pglite 内存库，不设 env 开关）');
    if (!up) { console.log(logs.slice(-3000)); return; }
    ok(/学校额度池计量待开启/.test(logs), '启动日志：计量层已挂上、开关关闭（和线上现状一致）');

    const loginAs = async (code) => cookieOf(await req(base, 'POST', '/api/login', { body: { code } }));
    const admin = await loginAs('YK-VERIFY-ADMIN');
    const st0 = await req(base, 'GET', '/api/admin/credit-meter', { cookie: admin });
    const st1 = await req(base, 'POST', '/api/admin/credit-meter', { cookie: admin, body: { on: true } });
    ok(st0.json && st0.json.on === false && st1.json && st1.json.on === true && st1.json.source === 'flag' && fs.existsSync(path.join(DATA2, 'credit-meter.on')),
      '平台管理员网页开关：关 → POST on:true → 开（写数据目录标记文件，免 ssh、免重启）');
    const cs = await req(base, 'POST', '/api/admin/school', { cookie: admin, body: { name: '验证职业技术学院', tier: '专业群版' } });
    const sid = cs.json && cs.json.school && cs.json.school.schoolId;
    ok(sid && cs.json.school.total === 20000 && cs.json.school.maxAccounts === 30, `平台管理员建校：专业群版 20000 Credit、30 个账号（${sid}）`);
    const sa = await req(base, 'POST', '/api/admin/school/invite', { cookie: admin, body: { schoolId: sid, name: '张主任', role: 'school_admin' } });
    ok(sa.json && /^YK-/.test(sa.json.code) && sa.json.role === 'school_admin', '开学校管理员账号');
    const saCookie = await loginAs(sa.json.code);
    const page = await req(base, 'GET', '/school', { cookie: saCookie });
    ok(page.status === 200 && /学校管理/.test(page.text) && /下载用量报表/.test(page.text), '学校管理员打开 /school → 自助页');
    const ov = await req(base, 'GET', '/api/school/overview', { cookie: saCookie });
    ok(ov.json && ov.json.school && ov.json.school.remaining === 20000 && ov.json.meterOn === true, '学校概览：剩余 20000、计量已开');
    const add = await req(base, 'POST', '/api/school/teacher', { cookie: saCookie, body: { names: ['王老师', '李老师'] } });
    ok(add.json && add.json.created && add.json.created.length === 2, '学校管理员一次开 2 个老师账号');
    const tCode = add.json.created[0].code;
    const tCookie = await loginAs(tCode);
    const me = await req(base, 'GET', '/api/me', { cookie: tCookie });
    ok(me.json && me.json.quota && me.json.quota.mode === 'credit' && me.json.quota.remaining === 20000 && me.json.quota.lessonsLeft === 200 && me.json.school && me.json.school.role === 'teacher',
      `老师 /api/me：按 Credit 显示学校剩余 20000（约 200 节）`);
    const us = await req(base, 'GET', '/api/usage/summary?notebookId=1', { cookie: tCookie });
    ok(us.json && us.json.total && us.json.total.cny === undefined && us.json.credit && us.json.credit.courseUsed === 0, '老师看用量：不下发成本价 ¥，改给本课程已用 Credit');
    const tOv = await req(base, 'GET', '/api/school/overview', { cookie: tCookie });
    const tPage = await req(base, 'GET', '/school', { cookie: tCookie });
    ok(tOv.status === 403 && tPage.status === 403, '老师账号进不了学校管理接口与页面（403）');
    const noLogin = await req(base, 'GET', '/school');
    ok(noLogin.status === 302 && /login\.html/.test(String(noLogin.headers.location || '')), '没登录打开 /school → 跳登录页');
    const tAdmin = await req(base, 'GET', '/api/admin/schools', { cookie: saCookie });
    const tMeter = await req(base, 'POST', '/api/admin/credit-meter', { cookie: saCookie, body: { on: false } });
    ok(tAdmin.status === 403 && tMeter.status === 403, '学校管理员碰不到平台管理接口与计量开关（403）');
    const dis = await req(base, 'POST', '/api/school/teacher/toggle', { cookie: saCookie, body: { code: tCode, disabled: true } });
    const me2 = await req(base, 'GET', '/api/me', { cookie: tCookie });
    ok(dis.json && dis.json.disabled === true && me2.status === 401, '学校管理员停用 → 老师原有登录立即失效（401）');
    const relog = await req(base, 'POST', '/api/login', { body: { code: tCode } });
    ok(relog.json && relog.json.ok === false, '停用后用邀请码重新登录 → 被拒');
    const csv = await req(base, 'GET', '/api/school/report.csv', { cookie: saCookie });
    ok(csv.status === 200 && /text\/csv/.test(String(csv.headers['content-type'])) && /王老师/.test(csv.text) && /已停用/.test(csv.text), '用量报表 CSV 可下载（含老师与停用状态）');
    const list = await req(base, 'GET', '/api/admin/schools', { cookie: admin });
    ok(list.json && list.json.schools && list.json.schools.some((s) => s.schoolId === sid && s.accounts === 1), '平台管理员学校列表：在用老师账号 1 个（停用的不算）');
    const bridge = await req(base, 'GET', '/api-bridge.js');
    ok(bridge.status === 200 && /学校管理/.test(bridge.text), '浏览器桥带「🏫 学校管理」入口（仅学校管理员显示）');
  } finally {
    child.kill();
    await sleep(300);
    try { fs.rmSync(DATA2, { recursive: true, force: true }); } catch (_) { /* Windows 占用时留给系统清 */ }
  }
}

(async () => {
  try {
    await partA();
    await client.closeAll();
    await partB();
  } catch (e) {
    fail++; console.log('  ✗ 异常：' + (e && e.stack || e));
  } finally {
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    console.log(`\n结果：${pass} 通过，${fail} 失败`);
    process.exit(fail ? 1 : 0);
  }
})();
