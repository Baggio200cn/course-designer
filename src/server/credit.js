'use strict';
/**
 * credit.js — 学校额度池 + 按节 Credit 计量（2026-09-11 商用计量改造，老师拍板四条）
 *
 *   ① 按环节权重扣：设计 10 / 课件 50 / 讲稿 15 / 测验 10 / 作业 5 / 微课 10 = 100/节；
 *      课程级（备课、进度表、实施报告）不扣
 *   ② 首次生成成功时扣：同一节同一环节只扣一次；重新生成、失败都不扣；清空重做后再生成扣 30
 *   ③ 额度不够直接拦：生成前先「占用」这一环节的额度（held），成功转为已扣（charged），失败释放
 *   ④ 配图公平使用：每节累计配图（含重新生成）超过 60 张后，每满 50 张扣 25
 *
 * 为什么放 Postgres：80 个老师共用一个池，网页进程和 Worker 进程同时扣——JSON 文件读改写会丢账。
 *   扣账在事务里锁学校那一行（FOR UPDATE）再算余额，幂等键（idem_key 唯一）保证同一环节只扣一次。
 * 元用量账本（usage.jsonl）照旧记，它是成本凭证；Credit 账本是对学校的计量，两本账各管各的。
 *
 * 作用范围：只对「挂了学校的邀请码」生效；老码 / 试用码照旧按元扣；管理员不限额。
 * 开关：YUKE_CREDIT_METER=1 且有 YUKE_PG_URL 才计量（网页与 Worker 两个单元要一致）；关掉即回到旧行为。
 */
const fs = require('fs');
const crypto = require('crypto');
const ctx = require('./context');

const STAGE_WEIGHTS = { design: 10, ppt: 50, lecture: 15, quiz: 10, homework: 5, video: 10 };
const STAGE_LABEL = { design: '教学设计', ppt: '教学课件', lecture: '课堂讲稿', quiz: '在线测验', homework: '课后作业', video: '微课', rebuild: '清空重做', image: '配图超额' };
const CREDITS_PER_LESSON = 100;
const REBUILD_CREDITS = 30;
const IMAGE_FREE = 60;
const IMAGE_BLOCK = 50;
const IMAGE_BLOCK_CREDITS = 25;
const CARRY_RATE = 0.2;
const HOLD_TTL_MIN = 180;   // 占用超过 3 小时仍未落定（进程被杀等）→ 不再计入余额
const TIERS = {
  体验版: { credits: 2000, maxAccounts: 3 },
  教研室版: { credits: 6000, maxAccounts: 10 },
  专业群版: { credits: 20000, maxAccounts: 30 },
  学院版: { credits: 50000, maxAccounts: 80 },
  校级版: { credits: 120000, maxAccounts: null },
};
const PACKS = { 20: 2000, 50: 5000, 100: 10000 };   // 加油包：节数 → Credit

// 生成通道 → 环节。批量单（*LessonBatchStep）与它内部调的子通道同属一个环节，幂等键相同，只扣一次。
const CHANNEL_STAGE = {
  'v2:generateDesign': 'design',
  'v2:generatePptPlan': 'ppt',
  'v2:pptLessonBatchStep': 'ppt',
  'v2:lessonGenerateDraft': 'lecture',
  'v2:lessonGenerateFormal': 'lecture',
  'v2:generateLectureFromPpt': 'lecture',
  'v2:lectureLessonBatchStep': 'lecture',
  'v2:quizGenerate': 'quiz',
  'v2:quizLessonBatchStep': 'quiz',
  'v2:homeworkGenerate': 'homework',
  'v2:homeworkLessonBatchStep': 'homework',
  'v2:generateMicroVideo': 'video',
};
const CLEAR_CHANNEL = 'v2:savePptStage';   // 课件「清空重做」= 以空页面保存

let ADMIN = new Set();
function setAdminCodes(set) { ADMIN = new Set(set || []); }
// 开关（2026-09-13）：env YUKE_CREDIT_METER=1 强制开、=0 强制关；没设时看数据目录里的标记文件 credit-meter.on
//   （管理面 POST /api/admin/credit-meter 写 / 删它；网页与 Worker 共用同一个数据目录 → 两个进程天然一致，不用重启）。
//   为什么要文件开关：服务器 ssh 常年不可用（F63），改 pg.env 必须登录服务器。
const METER_FLAG = () => require('path').join(ctx.DATA_ROOT, 'credit-meter.on');
let flagCache = { at: 0, on: false };
function flagOn() {
  if (Date.now() - flagCache.at < 3000) return flagCache.on;
  let on = false; try { on = fs.existsSync(METER_FLAG()); } catch (_) { on = false; }
  flagCache = { at: Date.now(), on };
  return on;
}
function enabled() {
  if (!process.env.YUKE_PG_URL) return false;
  const env = process.env.YUKE_CREDIT_METER;
  if (env === '1') return true;
  if (env === '0') return false;
  return flagOn();
}
function meterState() {
  const env = process.env.YUKE_CREDIT_METER;
  return { on: enabled(), source: env === '1' || env === '0' ? 'env' : 'flag', pg: Boolean(process.env.YUKE_PG_URL), flag: flagOn() };
}
function setMeterFlag(on, who = '') {
  if (on) fs.writeFileSync(METER_FLAG(), `${new Date().toISOString()} on by ${who}\n`);
  else { try { fs.unlinkSync(METER_FLAG()); } catch (_) { /* 本来就没有 */ } }
  flagCache = { at: 0, on: false };
  return meterState();
}
function pgReady() { return Boolean(process.env.YUKE_PG_URL); }
function pg() { return require('../main/database/pg/client'); }
const toInt = (v) => Number(v) || 0;

function quotaError(msg) { const e = new Error(msg); e.code = 'QUOTA_EXCEEDED'; e.retryable = false; return e; }

// ── 租户 → 学校（按 invites.json 的 mtime 缓存，改了码即时生效）────────────────
let invCache = { stamp: '', tenants: new Map(), codes: new Map() };
function inviteIndex() {
  let stamp = '';
  try { const st = fs.statSync(ctx.INVITES_FILE); stamp = st.mtimeMs + ':' + st.size; } catch (_) { stamp = 'none'; }
  if (stamp !== invCache.stamp) {
    const all = ctx.loadInvites();
    const tenants = new Map(); const codes = new Map();
    for (const code of Object.keys(all)) {
      const v = all[code];
      if (!v || !v.schoolId) continue;
      const tenant = ctx.accountIdOf(code, v);
      codes.set(code, { code, schoolId: v.schoolId, role: v.role || 'teacher', disabled: Boolean(v.disabled), tenant, name: v.name || '', createdAt: v.createdAt || '' });
      if (v.disabled) continue;
      const cur = tenants.get(tenant) || { schoolId: v.schoolId, roles: new Set() };
      cur.roles.add(v.role || 'teacher');
      tenants.set(tenant, cur);
    }
    invCache = { stamp, tenants, codes };
  }
  return invCache;
}
/** 该租户挂在哪所学校（没挂 / 已停用 → null） */
function schoolOfTenant(tenant) {
  if (!tenant || ADMIN.has(tenant)) return null;
  const t = inviteIndex().tenants.get(String(tenant));
  return t ? { schoolId: t.schoolId, roles: [...t.roles] } : null;
}
/** 邀请码的学校身份（{schoolId, role, disabled} 或 null） */
function codeInfo(code) { return inviteIndex().codes.get(String(code || '').trim()) || null; }

// ── 余额 ───────────────────────────────────────────────────────────────────
async function getSchool(schoolId, q) {
  const r = await (q || pg().query)('SELECT * FROM credit_schools WHERE id=$1', [schoolId]);
  return r.rows[0] || null;
}
async function balance(schoolId, q) {
  const run = q || pg().query;
  const s = await getSchool(schoolId, run);
  if (!s) return null;
  const r = (await run(`SELECT
      COALESCE(SUM(CASE WHEN credits > 0 AND kind = 'grant' AND (expires_at IS NULL OR expires_at > now()) THEN credits ELSE 0 END), 0)::int AS grant_c,
      COALESCE(SUM(CASE WHEN credits > 0 AND kind IN ('pack', 'pack_carry') AND (expires_at IS NULL OR expires_at > now()) THEN credits ELSE 0 END), 0)::int AS pack_c,
      COALESCE(SUM(CASE WHEN credits > 0 AND kind IN ('carry', 'adjust') AND (expires_at IS NULL OR expires_at > now()) THEN credits ELSE 0 END), 0)::int AS carry_c,
      COALESCE(SUM(CASE WHEN credits < 0 AND status = 'charged' AND created_at >= $2 THEN -credits ELSE 0 END), 0)::int AS used_c,
      COALESCE(SUM(CASE WHEN credits < 0 AND status = 'held' AND created_at >= $2 AND updated_at > now() - interval '${HOLD_TTL_MIN} minutes' THEN -credits ELSE 0 END), 0)::int AS held_c
    FROM credit_ledger WHERE school_id = $1`, [schoolId, s.period_start])).rows[0];
  const total = toInt(r.grant_c) + toInt(r.pack_c) + toInt(r.carry_c);
  const used = toInt(r.used_c); const held = toInt(r.held_c);
  const expired = new Date(s.valid_to).getTime() < Date.now();
  const remaining = (s.status !== 'active' || expired) ? 0 : total - used - held;
  return {
    schoolId: s.id, name: s.name, tier: s.tier, status: s.status, maxAccounts: s.max_accounts == null ? null : toInt(s.max_accounts),
    validFrom: s.valid_from, validTo: s.valid_to, expired,
    grant: toInt(r.grant_c), pack: toInt(r.pack_c), carry: toInt(r.carry_c), total, used, held, remaining,
    lessonsLeft: Math.max(0, Math.floor(remaining / CREDITS_PER_LESSON)),
  };
}

// ── 环节计量：占用 → 落定 / 释放 ────────────────────────────────────────────
const stageKey = (tenant, nb, ln, stage) => `stage:${tenant}:${nb}:${ln}:${stage}`;
async function meterRow(q, tenant, nb, ln) {
  return (await q('SELECT * FROM credit_lesson_meter WHERE tenant=$1 AND notebook_id=$2 AND lesson=$3', [tenant, nb, ln])).rows[0] || null;
}
/** 生成前：这一节这一环节还没扣过 → 占用额度（不够就拦）；已扣过 → 免费（清空重做后的课件需要 30 余量） */
async function holdStage({ schoolId, tenant, nb, ln, stage }) {
  const key = stageKey(tenant, nb, ln, stage);
  const need = STAGE_WEIGHTS[stage];
  return pg().transaction(async (q) => {
    await q('SELECT id FROM credit_schools WHERE id=$1 FOR UPDATE', [schoolId]);
    const ex = (await q(`SELECT status, (updated_at < now() - interval '${HOLD_TTL_MIN} minutes') AS stale FROM credit_ledger WHERE idem_key=$1`, [key])).rows[0];
    const b = await balance(schoolId, q);
    if (!b) throw quotaError('学校账户不存在，请联系管理员');
    if (ex && ex.status === 'charged') {
      if (stage === 'ppt') {
        const m = await meterRow(q, tenant, nb, ln);
        if (m && m.rebuild_pending && b.remaining < REBUILD_CREDITS) throw quotaError(`学校额度不足：第 ${ln} 节课件清空重做需要 ${REBUILD_CREDITS} Credit，学校当前剩余 ${Math.max(0, b.remaining)} Credit。请联系学校管理员购买加油包。`);
      }
      return { key, created: false, need: 0 };
    }
    if (ex && ex.status === 'held' && !ex.stale) return { key, created: false, need: 0 };   // 另一张单正在生成同一环节
    if (b.remaining < need) {
      throw quotaError(b.expired
        ? `学校订阅已于 ${new Date(b.validTo).toLocaleDateString('zh-CN')} 到期，请联系学校管理员续费。`
        : `学校额度不足：第 ${ln} 节「${STAGE_LABEL[stage]}」需要 ${need} Credit，学校当前剩余 ${Math.max(0, b.remaining)} Credit。请联系学校管理员购买加油包。`);
    }
    if (ex) await q('UPDATE credit_ledger SET updated_at=now(), created_at=now() WHERE idem_key=$1', [key]);
    else {
      await q(`INSERT INTO credit_ledger (school_id, tenant, notebook_id, lesson, stage, kind, credits, status, idem_key)
               VALUES ($1,$2,$3,$4,$5,'stage',$6,'held',$7)`, [schoolId, tenant, nb, ln, stage, -need, key]);
    }
    return { key, created: true, need };
  });
}
/** 生成成功：占用转已扣（没占用过 → 直接记一笔已扣）；课件若处于清空重做状态 → 再扣 30 */
async function commitStage({ schoolId, tenant, nb, ln, stage }) {
  const key = stageKey(tenant, nb, ln, stage);
  await pg().query(`INSERT INTO credit_ledger (school_id, tenant, notebook_id, lesson, stage, kind, credits, status, idem_key)
                    VALUES ($1,$2,$3,$4,$5,'stage',$6,'charged',$7)
                    ON CONFLICT (idem_key) DO UPDATE SET status='charged', updated_at=now()`, [schoolId, tenant, nb, ln, stage, -STAGE_WEIGHTS[stage], key]);
  if (stage === 'ppt') {
    const r = await pg().query(`UPDATE credit_lesson_meter SET rebuild_pending=false, rebuilds=rebuilds+1, images=0, updated_at=now()
                                WHERE tenant=$1 AND notebook_id=$2 AND lesson=$3 AND rebuild_pending RETURNING rebuilds`, [tenant, nb, ln]);
    const row = r.rows[0];
    if (row) {
      await pg().query(`INSERT INTO credit_ledger (school_id, tenant, notebook_id, lesson, stage, kind, credits, status, idem_key)
                        VALUES ($1,$2,$3,$4,'ppt','rebuild',$5,'charged',$6) ON CONFLICT (idem_key) DO NOTHING`,
      [schoolId, tenant, nb, ln, -REBUILD_CREDITS, `rebuild:${tenant}:${nb}:${ln}:${toInt(row.rebuilds)}`]);
    }
  }
}
async function releaseStage(hold) {
  if (!hold || !hold.created) return;
  await pg().query("DELETE FROM credit_ledger WHERE idem_key=$1 AND status='held'", [hold.key]);
}
/** 清空课件页面 → 标记「清空重做」（课件已扣过才标；下次课件生成成功时扣 30） */
async function markRebuild({ schoolId, tenant, nb, ln }) {
  const charged = (await pg().query("SELECT 1 FROM credit_ledger WHERE idem_key=$1 AND status='charged'", [stageKey(tenant, nb, ln, 'ppt')])).rows.length > 0;
  if (!charged) return false;
  await pg().query(`INSERT INTO credit_lesson_meter (tenant, notebook_id, lesson, school_id, rebuild_pending) VALUES ($1,$2,$3,$4,true)
                    ON CONFLICT (tenant, notebook_id, lesson) DO UPDATE SET rebuild_pending=true, updated_at=now()`, [tenant, nb, ln, schoolId]);
  return true;
}

// ── 配图公平使用 ────────────────────────────────────────────────────────────
function lessonScope(scope) {
  const nb = toInt(scope && scope.notebookId); const ln = toInt(scope && scope.lessonNumber);
  return nb > 0 && ln > 0 ? { nb, ln } : null;
}
/** 生图前：下一张要开新的一档（第 61、111、161… 张）而额度不够 25 → 拦 */
async function imageGate(tenant, scope) {
  const sch = schoolOfTenant(tenant); const ls = lessonScope(scope);
  if (!sch || !ls) return;
  const m = await meterRow(pg().query, tenant, ls.nb, ls.ln);
  const n = m ? toInt(m.images) : 0;
  if (n >= IMAGE_FREE && (n - IMAGE_FREE) % IMAGE_BLOCK === 0) {
    const b = await balance(sch.schoolId);
    if (!b || b.remaining < IMAGE_BLOCK_CREDITS) {
      throw quotaError(`第 ${ls.ln} 节配图已达 ${n} 张（含重新生成），超出 ${IMAGE_FREE} 张后每 ${IMAGE_BLOCK} 张需 ${IMAGE_BLOCK_CREDITS} Credit，学校当前剩余 ${Math.max(0, b ? b.remaining : 0)} Credit。请联系学校管理员购买加油包。`);
    }
  }
}
/** 生图成功：计数 +1；第 61、111、161… 张时扣 25（原子 +1 RETURNING，并发下也只有一张图触发扣账） */
async function imageAfter(tenant, scope) {
  const sch = schoolOfTenant(tenant); const ls = lessonScope(scope);
  if (!sch || !ls) return null;
  const r = await pg().query(`INSERT INTO credit_lesson_meter (tenant, notebook_id, lesson, school_id, images) VALUES ($1,$2,$3,$4,1)
                              ON CONFLICT (tenant, notebook_id, lesson) DO UPDATE SET images = credit_lesson_meter.images + 1, updated_at=now()
                              RETURNING images, rebuilds`, [tenant, ls.nb, ls.ln, sch.schoolId]);
  const n = toInt(r.rows[0].images); const rebuilds = toInt(r.rows[0].rebuilds);
  if (n > IMAGE_FREE && (n - IMAGE_FREE - 1) % IMAGE_BLOCK === 0) {
    const block = (n - IMAGE_FREE - 1) / IMAGE_BLOCK + 1;
    await pg().query(`INSERT INTO credit_ledger (school_id, tenant, notebook_id, lesson, stage, kind, credits, status, idem_key, note)
                      VALUES ($1,$2,$3,$4,'ppt','image',$5,'charged',$6,$7) ON CONFLICT (idem_key) DO NOTHING`,
    [sch.schoolId, tenant, ls.nb, ls.ln, -IMAGE_BLOCK_CREDITS, `img:${tenant}:${ls.nb}:${ls.ln}:r${rebuilds}:b${block}`, `第 ${n} 张配图`]);
    return { images: n, charged: IMAGE_BLOCK_CREDITS };
  }
  return { images: n, charged: 0 };
}

// ── 包在 handler 外面的计量（_invoke.wrapIpcMain 调用）────────────────────────
function isOk(r) { return Boolean(r) && r.success !== false && !(r.data && r.data.ok === false); }
function lessonFromPayload(p) {
  return toInt(p.lessonNumber) || toInt(p.lessonMeta && p.lessonMeta.lessonNumber) || toInt(p.lessonContext && p.lessonContext.lessonNumber) || 0;
}
function lessonFromResult(r) {
  const d = (r && r.data) || {};
  return toInt(d.lessonNumber) || toInt(d.lessonContext && d.lessonContext.lessonNumber) || toInt(d.lessonMeta && d.lessonMeta.lessonNumber)
    || toInt(d.design && d.design.lessonMeta && d.design.lessonMeta.lessonNumber)
    || (Array.isArray(d.pages) && d.pages[0] ? toInt(d.pages[0]._lessonNumber || d.pages[0].lessonNumber) : 0);
}
async function lessonFromArtifact(tenant, id) {
  if (!(id > 0)) return 0;
  try {
    const r = await pg().query('SELECT lesson_number, doc FROM artifacts WHERE tenant=$1 AND id=$2', [tenant, id]);
    const row = r.rows[0]; if (!row) return 0;
    const doc = row.doc || {};
    return toInt(row.lesson_number) || toInt(doc.metadata && doc.metadata.lessonNumber) || toInt(doc.content && doc.content.lessonMeta && doc.content.lessonMeta.lessonNumber);
  } catch (_) { return 0; }
}
function watches(channel) { return enabled() && (Object.prototype.hasOwnProperty.call(CHANNEL_STAGE, channel) || channel === CLEAR_CHANNEL); }

async function run(channel, event, args, fn) {
  const tenant = ctx.currentUserId();
  const sch = tenant ? schoolOfTenant(tenant) : null;
  if (!sch) return fn(event, ...args);
  const p = (args && args[0] && typeof args[0] === 'object') ? args[0] : {};
  const nb = toInt(p.notebookId);
  const schoolId = sch.schoolId;

  if (channel === CLEAR_CHANNEL) {
    const r = await fn(event, ...args);
    const pages = p.pptOutline && p.pptOutline.pages;
    const ln = lessonFromPayload(p);
    if (isOk(r) && Array.isArray(pages) && pages.length === 0 && nb > 0 && ln > 0) {
      try { await markRebuild({ schoolId, tenant, nb, ln }); } catch (e) { console.warn('[credit] 标记清空重做失败：' + e.message); }
    }
    return r;
  }

  const stage = CHANNEL_STAGE[channel];
  let ln = lessonFromPayload(p) || await lessonFromArtifact(tenant, toInt(p.designId) || toInt(p.pptArtifactId));
  if (ln > 0 && nb > 0) {
    const sc = ctx.currentScope();
    if (!sc || !sc.lessonNumber) ctx.patchScope({ notebookId: nb, lessonNumber: ln });   // 让这次调用里的配图记到这一节
    const hold = await holdStage({ schoolId, tenant, nb, ln, stage });
    let r;
    try { r = await fn(event, ...args); } catch (e) { await releaseStage(hold).catch(() => {}); throw e; }
    if (isOk(r)) await commitStage({ schoolId, tenant, nb, ln, stage });
    else await releaseStage(hold).catch(() => {});
    return r;
  }
  // 事前定不了节次（没带 lessonNumber / designId）：先按环节额度粗拦，成功后从结果里认节次再扣
  const b = await balance(schoolId);
  if (!b || b.remaining < STAGE_WEIGHTS[stage]) throw quotaError(`学校额度不足：「${STAGE_LABEL[stage]}」需要 ${STAGE_WEIGHTS[stage]} Credit，学校当前剩余 ${Math.max(0, b ? b.remaining : 0)} Credit。请联系学校管理员购买加油包。`);
  const r = await fn(event, ...args);
  ln = isOk(r) ? lessonFromResult(r) : 0;
  if (ln > 0 && nb > 0) await commitStage({ schoolId, tenant, nb, ln, stage });
  else if (isOk(r)) console.warn(`[credit] ${channel} 成功但认不出节次（nb=${nb}），本次未计量`);
  return r;
}
/** 登记任务前的快速预检（只查不占）：让老师立刻看到「额度不足」，而不是等单子跑起来才失败 */
async function precheck(channel, payload, tenant) {
  if (!enabled() || !Object.prototype.hasOwnProperty.call(CHANNEL_STAGE, channel)) return null;
  const sch = schoolOfTenant(tenant); if (!sch) return null;
  const p = payload && typeof payload === 'object' ? payload : {};
  const stage = CHANNEL_STAGE[channel]; const nb = toInt(p.notebookId);
  const ln = lessonFromPayload(p) || await lessonFromArtifact(tenant, toInt(p.designId) || toInt(p.pptArtifactId));
  if (ln > 0 && nb > 0) {
    const ex = (await pg().query('SELECT status FROM credit_ledger WHERE idem_key=$1', [stageKey(tenant, nb, ln, stage)])).rows[0];
    if (ex) return null;
  }
  const b = await balance(sch.schoolId);
  if (b && b.remaining >= STAGE_WEIGHTS[stage]) return null;
  if (b && b.expired) return `学校订阅已于 ${new Date(b.validTo).toLocaleDateString('zh-CN')} 到期，请联系学校管理员续费。`;
  return `学校额度不足：${ln ? `第 ${ln} 节` : ''}「${STAGE_LABEL[stage]}」需要 ${STAGE_WEIGHTS[stage]} Credit，学校当前剩余 ${Math.max(0, b ? b.remaining : 0)} Credit。请联系学校管理员购买加油包。`;
}
/**
 * 课程会话预估（只读 · 2026-09-29 B1）：lessons × stages 里还没扣过（也没在占用）的环节权重累加，与学校余额比较。
 *   会话通道本身不进 CHANNEL_STAGE（子调用走已计量的 handler，同一幂等键只扣一次）；这里只在样章通过 / 批量开跑前算够不够。
 *   没开计量 / 老码 / 管理员 → { metered:false, ok:true }。
 */
async function estimateFlow(tenant, notebookId, lessons, stages) {
  const nb = toInt(notebookId);
  const ls = [...new Set((Array.isArray(lessons) ? lessons : []).map(toInt).filter((n) => n > 0))];
  const st = [...new Set((Array.isArray(stages) ? stages : []).filter((s) => Object.prototype.hasOwnProperty.call(STAGE_WEIGHTS, s)))];
  const base = { metered: false, ok: true, need: 0, remaining: null, items: [] };
  if (!enabled() || !tenant || !(nb > 0)) return base;
  const sch = schoolOfTenant(tenant); if (!sch) return base;
  const keys = [];
  for (const ln of ls) for (const s of st) keys.push({ ln, s, key: stageKey(tenant, nb, ln, s) });
  const have = new Set();
  if (keys.length) {
    const r = await pg().query(`SELECT idem_key FROM credit_ledger WHERE idem_key = ANY($1) AND (status = 'charged' OR (status = 'held' AND updated_at > now() - interval '${HOLD_TTL_MIN} minutes'))`, [keys.map((k) => k.key)]);
    for (const x of r.rows) have.add(x.idem_key);
  }
  const items = keys.filter((k) => !have.has(k.key)).map((k) => ({ lessonNumber: k.ln, stage: k.s, credits: STAGE_WEIGHTS[k.s] }));
  const need = items.reduce((a, b) => a + b.credits, 0);
  const b = await balance(sch.schoolId);
  const remaining = b ? b.remaining : 0;
  return { metered: true, ok: remaining >= need, need, remaining, items, schoolId: sch.schoolId };
}
const meter = { watches, run, estimateFlow };

// ── 管理：建校 / 加油包 / 续期 / 调整 ─────────────────────────────────────
const dayStart = (s) => { const d = s ? new Date(s + (String(s).length <= 10 ? 'T00:00:00+08:00' : '')) : new Date(); if (Number.isNaN(d.getTime())) throw new Error('日期格式应为 YYYY-MM-DD：' + s); return d; };
const dayEnd = (s) => { const d = new Date(String(s) + (String(s).length <= 10 ? 'T23:59:59+08:00' : '')); if (Number.isNaN(d.getTime())) throw new Error('日期格式应为 YYYY-MM-DD：' + s); return d; };
function oneYearLater(from) { const d = new Date(from.getTime()); d.setFullYear(d.getFullYear() + 1); d.setTime(d.getTime() - 1000); return d; }
function tierOf(tier) { const t = TIERS[tier]; if (!t) throw new Error(`档位只能是：${Object.keys(TIERS).join(' / ')}`); return t; }

async function createSchool({ id, name, tier, validFrom, validTo, credits, maxAccounts } = {}) {
  if (!String(name || '').trim()) throw new Error('缺少学校名称');
  const t = tierOf(tier);
  const from = dayStart(validFrom); const to = validTo ? dayEnd(validTo) : oneYearLater(from);
  const sid = id || ('SC-' + crypto.randomBytes(3).toString('hex').toUpperCase());
  const c = toInt(credits) || t.credits;
  const maxA = maxAccounts === undefined ? t.maxAccounts : (maxAccounts == null ? null : toInt(maxAccounts));
  await pg().transaction(async (q) => {
    await q(`INSERT INTO credit_schools (id, name, tier, max_accounts, valid_from, valid_to, period_start) VALUES ($1,$2,$3,$4,$5,$6,$5)`, [sid, String(name).trim(), tier, maxA, from, to]);
    await q(`INSERT INTO credit_ledger (school_id, kind, credits, status, idem_key, note, expires_at) VALUES ($1,'grant',$2,'charged',$3,$4,$5)`, [sid, c, `grant:${sid}:${from.toISOString()}`, `${tier} 年度额度`, to]);
  });
  return balance(sid);
}
async function addPack(schoolId, { lessons, credits, note } = {}) {
  const c = toInt(credits) || PACKS[toInt(lessons)];
  if (!(c > 0)) throw new Error(`加油包只能是 ${Object.keys(PACKS).join(' / ')} 节，或直接给 credits`);
  if (!(await getSchool(schoolId))) throw new Error('学校不存在：' + schoolId);
  const exp = oneYearLater(new Date());
  await pg().query(`INSERT INTO credit_ledger (school_id, kind, credits, status, idem_key, note, expires_at) VALUES ($1,'pack',$2,'charged',$3,$4,$5)`,
    [schoolId, c, `pack:${schoolId}:${crypto.randomBytes(6).toString('hex')}`, note || `加油包 ${c / CREDITS_PER_LESSON} 节`, exp]);
  return balance(schoolId);
}
async function adjust(schoolId, credits, note) {
  const c = toInt(credits); if (!c) throw new Error('credits 不能为 0');
  if (!(await getSchool(schoolId))) throw new Error('学校不存在：' + schoolId);
  const s = await getSchool(schoolId);
  await pg().query(`INSERT INTO credit_ledger (school_id, kind, credits, status, idem_key, note, expires_at) VALUES ($1,'adjust',$2,'charged',$3,$4,$5)`,
    [schoolId, c, `adjust:${schoolId}:${crypto.randomBytes(6).toString('hex')}`, note || '人工调整', c > 0 ? s.valid_to : null]);
  return balance(schoolId);
}
/**
 * 续期：新一期额度 + 结转（上期年度额度与结转部分剩余，最多年度额度的 20%）+ 加油包剩余（在有效期内原样带过去）。
 * 消耗顺序按「先年度额度与结转、后加油包」算（对学校有利）。
 */
async function renew(schoolId, { validFrom, validTo, tier, credits } = {}) {
  return pg().transaction(async (q) => {
    const s = await getSchool(schoolId, q);
    if (!s) throw new Error('学校不存在：' + schoolId);
    await q('SELECT id FROM credit_schools WHERE id=$1 FOR UPDATE', [schoolId]);
    const newTier = tier || s.tier; const t = tierOf(newTier);
    const b = await balance(schoolId, q);
    const base = b.grant + b.carry;
    const usedAll = b.used + b.held;
    const usedFromBase = Math.min(usedAll, base);
    const baseRemaining = Math.max(0, base - usedFromBase);
    const packRemaining = Math.max(0, b.pack - (usedAll - usedFromBase));
    const carry = Math.min(baseRemaining, Math.floor(b.grant * CARRY_RATE));
    const from = validFrom ? dayStart(validFrom) : new Date(new Date(s.valid_to).getTime() + 1000);
    const to = validTo ? dayEnd(validTo) : oneYearLater(from);
    const packExp = (await q(`SELECT MAX(expires_at) AS e FROM credit_ledger WHERE school_id=$1 AND kind IN ('pack','pack_carry') AND expires_at > now()`, [schoolId])).rows[0];
    // 旧一期入账全部收口；从新一期开始重新累计已用
    await q(`UPDATE credit_ledger SET expires_at = LEAST(COALESCE(expires_at, now()), now()), updated_at=now() WHERE school_id=$1 AND credits > 0 AND (expires_at IS NULL OR expires_at > now())`, [schoolId]);
    const newCredits = toInt(credits) || t.credits;
    const periodStart = new Date();
    await q(`UPDATE credit_schools SET tier=$2, max_accounts=$3, valid_from=$4, valid_to=$5, period_start=$6, status='active', updated_at=now() WHERE id=$1`, [schoolId, newTier, t.maxAccounts, from, to, periodStart]);
    const ins = (kind, c, note, exp) => q(`INSERT INTO credit_ledger (school_id, kind, credits, status, idem_key, note, expires_at) VALUES ($1,$2,$3,'charged',$4,$5,$6)`,
      [schoolId, kind, c, `${kind}:${schoolId}:${periodStart.toISOString()}`, note, exp]);
    await ins('grant', newCredits, `${newTier} 年度额度（续期）`, to);
    if (carry > 0) await ins('carry', carry, `上期结转（≤年度额度 20%）`, to);
    if (packRemaining > 0 && packExp && packExp.e) await ins('pack_carry', packRemaining, '上期加油包剩余（有效期不变）', packExp.e);
    return { carry, packRemaining, balance: await balance(schoolId, q) };
  });
}
async function listSchools() {
  const r = await pg().query('SELECT id FROM credit_schools ORDER BY created_at');
  const out = [];
  for (const row of r.rows) out.push({ ...(await balance(row.id)), accounts: accountsOf(row.id).filter((a) => a.role !== 'school_admin' && !a.disabled).length });
  return out;
}

// ── 账号（邀请码）─────────────────────────────────────────────────────────
function accountsOf(schoolId) {
  return [...inviteIndex().codes.values()].filter((c) => c.schoolId === schoolId);
}
async function createSchoolInvite(schoolId, { name, role = 'teacher' } = {}) {
  const s = await getSchool(schoolId);
  if (!s) throw new Error('学校不存在：' + schoolId);
  if (!String(name || '').trim()) throw new Error('请填写老师姓名');
  if (role === 'teacher' && s.max_accounts != null) {
    const n = accountsOf(schoolId).filter((a) => a.role === 'teacher' && !a.disabled).length;
    if (n >= toInt(s.max_accounts)) throw new Error(`账号数已达上限（${s.tier} ${s.max_accounts} 个）。可以先停用不用的账号，或升级档位。`);
  }
  const inv = ctx.createInvite({ name: String(name).trim(), quotaCNY: 0, schoolId, role });
  return { code: inv.code, name: inv.name, role, createdAt: inv.createdAt };
}
function setInviteDisabled(schoolId, code, disabled) {
  const all = ctx.loadInvites();
  const v = all[code];
  if (!v || v.schoolId !== schoolId) throw new Error('该账号不属于本校');
  if (v.role === 'school_admin') throw new Error('不能在这里停用管理员账号');
  v.disabled = Boolean(disabled);
  ctx.saveInvites(all);
  return { code, disabled: v.disabled };
}

// ── 用量（明细 / 汇总 / 报表）────────────────────────────────────────────
async function notebookNames(pairs) {
  const out = new Map();
  for (const [tenant, id] of pairs) {
    const k = tenant + ':' + id; if (out.has(k)) continue;
    try { const r = await pg().query('SELECT doc FROM notebooks WHERE tenant=$1 AND id=$2', [tenant, id]); const d = r.rows[0] && r.rows[0].doc; out.set(k, (d && (d.name || d.title)) || `课程 ${id}`); } catch (_) { out.set(k, `课程 ${id}`); }
  }
  return out;
}
async function usageRows(schoolId, { tenant, limit = 200 } = {}) {
  const s = await getSchool(schoolId); if (!s) return [];
  const params = [schoolId, s.period_start]; let where = "school_id=$1 AND credits < 0 AND status='charged' AND created_at >= $2";
  if (tenant) { params.push(tenant); where += ` AND tenant=$${params.length}`; }
  params.push(Math.min(5000, Math.max(1, toInt(limit) || 200)));
  const r = await pg().query(`SELECT tenant, notebook_id, lesson, stage, kind, credits, note, created_at FROM credit_ledger WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`, params);
  const names = await notebookNames(r.rows.map((x) => [x.tenant, toInt(x.notebook_id)]));
  const who = new Map(accountsOf(schoolId).map((a) => [a.tenant, a.name]));
  return r.rows.map((x) => ({
    at: x.created_at, tenant: x.tenant, teacher: who.get(x.tenant) || x.tenant, notebookId: toInt(x.notebook_id), course: names.get(x.tenant + ':' + toInt(x.notebook_id)) || '',
    lesson: toInt(x.lesson), stage: x.stage, item: x.kind === 'stage' ? STAGE_LABEL[x.stage] : STAGE_LABEL[x.kind] || x.kind, credits: -toInt(x.credits), note: x.note || '',
  }));
}
/** 按账号汇总：本期已用、做过的节数、课件节数、各环节确认率（确认率来自 artifacts 表） */
async function accountSummary(schoolId) {
  const s = await getSchool(schoolId); if (!s) return [];
  const accts = accountsOf(schoolId);
  const rows = [];
  for (const a of accts) {
    const u = (await pg().query(`SELECT COALESCE(SUM(-credits),0)::int AS used, COUNT(DISTINCT (notebook_id, lesson)) FILTER (WHERE kind='stage')::int AS lessons,
                                 COUNT(*) FILTER (WHERE kind='stage' AND stage='ppt')::int AS ppt_lessons, MAX(created_at) AS last_at
                                 FROM credit_ledger WHERE school_id=$1 AND tenant=$2 AND credits < 0 AND status='charged' AND created_at >= $3`, [schoolId, a.tenant, s.period_start])).rows[0];
    let confirmed = 0; let total = 0;
    try {
      const c = (await pg().query(`SELECT COUNT(*) FILTER (WHERE confirmed)::int AS c, COUNT(*)::int AS n FROM artifacts
                                   WHERE tenant=$1 AND stage IN ('design','ppt','lecture','quiz','homework','video') AND COALESCE(status,'') <> 'deleted'`, [a.tenant])).rows[0];
      confirmed = toInt(c.c); total = toInt(c.n);
    } catch (_) { /* 桌面 / JSON 账本没有 artifacts 表 */ }
    rows.push({ code: a.code, name: a.name, role: a.role, disabled: a.disabled, createdAt: a.createdAt, tenant: a.tenant,
      used: toInt(u.used), lessons: toInt(u.lessons), pptLessons: toInt(u.ppt_lessons), lastAt: u.last_at || null,
      confirmed, artifacts: total, confirmRate: total ? Math.round((confirmed / total) * 100) : null });
  }
  return rows;
}
/** 某门课（某老师）累计扣了多少 Credit——课程徽章显示用 */
async function courseUsed(tenant, nb) {
  const r = await pg().query("SELECT COALESCE(SUM(-credits),0)::int AS c FROM credit_ledger WHERE tenant=$1 AND notebook_id=$2 AND credits < 0 AND status='charged'", [tenant, nb]);
  return toInt(r.rows[0] && r.rows[0].c);
}
function csvCell(v) { const s = v == null ? '' : String(v instanceof Date ? v.toISOString().replace('T', ' ').slice(0, 19) : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
async function reportCsv(schoolId) {
  const b = await balance(schoolId); if (!b) throw new Error('学校不存在：' + schoolId);
  const sum = await accountSummary(schoolId);
  const rows = await usageRows(schoolId, { limit: 5000 });
  const L = [];
  L.push(['驭课 Agent 学校用量报表'].map(csvCell).join(','));
  L.push(['学校', b.name, '档位', b.tier, '有效期', new Date(b.validFrom).toLocaleDateString('zh-CN') + ' — ' + new Date(b.validTo).toLocaleDateString('zh-CN'), '导出时间', new Date().toLocaleString('zh-CN')].map(csvCell).join(','));
  L.push(['本期总额度', b.total, '已用', b.used, '生成中占用', b.held, '剩余', b.remaining, '约合节数', b.lessonsLeft].map(csvCell).join(','));
  L.push('');
  L.push(['一、按老师汇总'].map(csvCell).join(','));
  L.push(['老师', '邀请码', '身份', '状态', '本期已用 Credit', '做过的节数', '课件节数', '产物确认率', '最近使用'].map(csvCell).join(','));
  for (const a of sum) L.push([a.name, a.code, a.role === 'school_admin' ? '管理员' : '老师', a.disabled ? '已停用' : '正常', a.used, a.lessons, a.pptLessons, a.confirmRate == null ? '' : a.confirmRate + '%', a.lastAt || ''].map(csvCell).join(','));
  L.push('');
  L.push(['二、扣费明细（本期）'].map(csvCell).join(','));
  L.push(['时间', '老师', '课程', '节次', '项目', 'Credit', '备注'].map(csvCell).join(','));
  for (const r of rows) L.push([r.at, r.teacher, r.course, r.lesson ? `第 ${r.lesson} 节` : '', r.item, r.credits, r.note].map(csvCell).join(','));
  return '﻿' + L.join('\n') + '\n';   // BOM：Excel 直接打开不乱码
}

module.exports = {
  STAGE_WEIGHTS, STAGE_LABEL, TIERS, PACKS, CHANNEL_STAGE, CLEAR_CHANNEL, CREDITS_PER_LESSON, REBUILD_CREDITS, IMAGE_FREE, IMAGE_BLOCK, IMAGE_BLOCK_CREDITS, CARRY_RATE,
  enabled, meterState, setMeterFlag, pgReady, setAdminCodes, schoolOfTenant, codeInfo, balance, getSchool,
  holdStage, commitStage, releaseStage, markRebuild, imageGate, imageAfter, precheck, estimateFlow, meter,
  createSchool, addPack, adjust, renew, listSchools, accountsOf, createSchoolInvite, setInviteDisabled,
  usageRows, accountSummary, reportCsv, courseUsed,
};
