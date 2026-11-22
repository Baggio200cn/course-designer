'use strict';
const crypto = require('node:crypto');
const ctx = require('./context');
const credit = require('./credit');
const pg = require('../main/database/pg/client');
const credentials = require('../main/database/credential-vault');
const { keys, cleanId, catalog } = require('../main/api/moma-catalog');
const META = 'moma_policy_history_v1';
const SECRETS = ['moma', 'moma_judge_key'];
const rawKey = k => 'api_key_' + k;

function authority(session) {
  if (!session?.userId) throw Error('请登录后管理模型配置');
  const own = ctx.invitesOfAccount(session.userId);
  const info = credit.codeInfo(session.code);
  // An account with invites assigned to different schools must not be a conduit between schools.
  const schools = [...new Set(own.map(i => i.schoolId || ''))];
  if (schools.length > 1) throw Error('账号绑定多个学校或个人邀请码，请管理员先统一归属');
  if (schools[0] && (!info || info.disabled || info.tenant !== session.userId || info.schoolId !== schools[0])) throw Error('当前登录身份无权管理学校账号');
  return { user: session.userId, school: info?.schoolId || null, admin: info?.role === 'school_admin' };
}
function tenants(actor, scope) {
  if (!scope || scope === 'account') return [actor.user];
  if (scope !== 'school' || !actor.admin) throw Error('需要本校管理员授权');
  const members = credit.accountsOf(actor.school).filter(x => !x.disabled);
  return [...new Set(members.map(m => m.tenant).filter(t => ctx.invitesOfAccount(t).every(i => i.schoolId === actor.school)))].sort();
}
function stateFrom(settings, tenant) {
  const read = key => {
    const value = settings[rawKey(key)];
    if (!value) return '';
    return credentials.decode(value, settings[rawKey(key)+'_encrypted'], tenant, rawKey(key));
  };
  const log = settings[META] || { version: 0, previous: [] };
  const models = Object.fromEntries(keys.map(k => [k, read('moma_model_'+k)]));
  return { version: log.version, previous: log.previous || [], approvedSchool:log.approvedSchool || null, models, provider: read('ai_provider'),
    hasKey: !!read('moma'), hasJudgeKey: !!read('moma_judge_key') };
}
function encodeSetting(updates,key,value,tenant) {
  updates[rawKey(key)] = credentials.encode(value,tenant,rawKey(key),process.env.YUKE_PG_URL ? process.env : {});
  updates[rawKey(key)+'_encrypted'] = true;
  updates[rawKey(key)+'_updated_at'] = new Date().toISOString();
}
function stamp(states) {
  return crypto.createHash('sha256').update(JSON.stringify(states.map(([t,s])=>[t,s.version]))).digest('hex');
}
async function pgRows(q,t) {
  const r = await q('SELECT key,value FROM settings WHERE tenant=$1 AND (key=$2 OR LEFT(key,12)=$3 OR LEFT(key,19)=$4)',[t,META,'api_key_moma','api_key_ai_provider']);
  return Object.fromEntries(r.rows.map(x=>[x.key,x.value]));
}
async function snapshots(ids, db) {
  if (process.env.YUKE_PG_URL) {
    await pg.ensureSchema();
    return Promise.all(ids.map(async t=>[t,stateFrom(await pgRows(pg.query,t),t)]));
  }
  if (ids.length !== 1) throw Error('学校批量授权需要 PostgreSQL 后端');
  return [[ids[0],stateFrom(await db.momaAccountSettings())]];
}
async function describe(db, session, scope = 'account') {
  const actor = authority(session);
  const ids = tenants(actor, scope);
  const states = await snapshots(ids,db);
  const self = states.find(([t])=>t===actor.user)?.[1];
  if (!self) throw Error('当前账号不在此学校授权范围内');
  const {previous,...rest} = self;
  const directory = catalog(ctx.DATA_ROOT);
  const relevant = directory.notices.filter(n => n.kind === 'new' || states.some(([,s])=>s.models[n.slot]===n.model));
  return { ...rest, canManage: !actor.school || actor.admin, schoolAdmin:actor.admin, scope, count:ids.length, stamp:stamp(states),
    canRollback:states.every(([,s])=>s.previous.length), catalog:{...directory, notices:relevant} };
}
function prepare(state, actor, payload, scope, tenant = actor.user) {
  const updates = {};
  const previous = state.previous.slice();
  let models = state.models;
  let approvedSchool = state.approvedSchool;
  if (payload.action === 'rollback') {
    if (actor.school && !actor.admin) throw Error('只有学校管理员可回退模型');
    const prior = previous.pop();
    if (!prior) throw Error('该账号没有可回退的配置');
    models = prior.models;
    approvedSchool = prior.approvedSchool || null;
  } else {
    const patch = payload.models || {};
    if (!patch || Array.isArray(patch) || typeof patch !== 'object') throw Error('模型配置格式有误');
    if (Object.keys(patch).length && actor.school && !actor.admin) throw Error('教师仅可更新自己账号的密钥，请管理员设置模型');
    const directory = catalog(ctx.DATA_ROOT);
    for (const [k,v] of Object.entries(patch)) {
      if (!keys.includes(k) || (v !== '' && !cleanId(v))) throw Error('模型用途或 Model ID 无效');
      if ((scope === 'school' || actor.school) && v && v !== state.models[k] && v !== directory.profile[k] &&
          !directory.qualified.some(r=>r.slot===k && r.model===v)) throw Error('该模型尚未完成本用途验证，不能学校批量启用：'+v);
    }
    models = { ...models, ...patch };
    if (models.text && models.text.toLowerCase() === models.judge?.toLowerCase()) throw Error('独立评判候选必须与文字生成模型不同');
    if (Object.keys(patch).length) previous.push({ models:state.models, version:state.version, approvedSchool:state.approvedSchool });
    if (scope==='school') approvedSchool=actor.school;
  }
  if (state.provider === 'moma' && !models.text) throw Error('启用中的 MoMA 必须保留文字模型');
  for (const k of keys) encodeSetting(updates,'moma_model_'+k,models[k]||'',tenant);
  const secrets = payload.secrets || {};
  if (scope === 'school' && Object.keys(secrets).length) throw Error('学校批量配置只分发模型，请在本账号单独填写密钥');
  for (const [k,v] of Object.entries(secrets)) {
    if (!SECRETS.includes(k) || typeof v!=='string' || !v.trim() || v.length>4096 || /[\r\n\0]/.test(v)) throw Error('密钥无效');
    encodeSetting(updates,k,v.trim(),tenant);
  }
  updates[META] = { version:state.version+1, previous:previous.slice(-5), appliedAt:new Date().toISOString(),
    approvedSchool };
  return updates;
}
async function writePg(q,tenant,updates) {
  await q(`INSERT INTO settings(tenant,key,value)
    SELECT $1,key,value FROM jsonb_each($2::jsonb)
    ON CONFLICT (tenant,key) DO UPDATE SET value=EXCLUDED.value`,[tenant,JSON.stringify(updates)]);
}
async function lockIdle(q,ids) {
  // The short DB lock orders this change against INSERT/claim of jobs in both Web and Worker.
  await q('LOCK TABLE jobs IN SHARE ROW EXCLUSIVE MODE');
  const active = await q("SELECT 1 FROM jobs WHERE tenant=ANY($1::text[]) AND status IN ('queued','running') LIMIT 1",[ids]);
  if (active.rows.length) throw Error('目标账号有排队或运行任务，请在批次结束后再应用');
}
async function apply(db,session,payload) {
  const actor=authority(session);
  const scope=payload?.scope || 'account';
  const ids=tenants(actor,scope);
  if (payload?.authorized!==true || !['apply','rollback'].includes(payload.action)) throw Error('请先授权本次模型配置变更');
  const check = rows => {
    if (payload.stamp!==stamp(rows)) throw Error('配置或学校成员已变化，请刷新后重新预览');
    return rows.map(([t,s])=>[t,prepare(s,actor,payload,scope,t)]);
  };
  if(process.env.YUKE_PG_URL) {
    await pg.ensureSchema();
    await pg.transaction(async q=>{
      await lockIdle(q,ids);
      const rows=[];
      for(const t of ids) rows.push([t,stateFrom(await pgRows(q,t),t)]);
      for(const [t,upd] of check(rows)) await writePg(q,t,upd);
    });
  } else {
    if(scope==='school') throw Error('学校批量授权需要 PostgreSQL 后端');
    await db.momaAccountSettings(current=>{
      const [[,updates]]=check([[actor.user,stateFrom(current)]]);
      return updates;
    });
  }
  return describe(db,session,scope);
}
async function selectProvider(db,session,value) {
  const actor = authority(session);
  if (!['ark','moma'].includes(value)) throw Error('请选择火山引擎或 MoMA');
  const allowed = s => {
    if(actor.school && !actor.admin && (value!=='moma' || s.approvedSchool!==actor.school)) throw Error('请由本校管理员先授权模型方案，教师不能自行切换供应商');
    if(value==='moma' && (!s.hasKey || !s.models.text)) throw Error('请先保存所选平台的API密钥和文字模型，再启用');
  };
  if (!process.env.YUKE_PG_URL) {
    await db.momaAccountSettings(current=>{
      allowed(stateFrom(current));
      const changes={}; encodeSetting(changes,'ai_provider',value); return changes;
    });
    return;
  }
  await pg.ensureSchema();
  await pg.transaction(async q=>{
    await lockIdle(q,[actor.user]);
    allowed(stateFrom(await pgRows(q,actor.user),actor.user));
    const changes={}; encodeSetting(changes,'ai_provider',value,actor.user); await writePg(q,actor.user,changes);
  });
}
// Inline requests (e.g. when no worker is available) also use one immutable snapshot
// across their awaits. The Promise lives only in this request's AsyncLocalStorage.
const requestSnapshot = Symbol('provider-model-snapshot');
async function readPinnedKey(db,key,session) {
  if (!session?.userId || !session.scope?.channel || session.scope.channel.startsWith('settings:') ||
      (key!=='ai_provider' && !/^(?:moma|ark)(?:$|_)/.test(key))) return await db.getApiKey(key);
  if (!session[requestSnapshot]) session[requestSnapshot] = Promise.resolve().then(async()=>{
    const settings = await db.momaAccountSettings();
    require('./provider-profile').assertPin(session.scope?.providerPin, settings, session.userId);
    return settings;
  });
  const settings=await session[requestSnapshot];
  session.scope.momaPolicyVersion = (settings[META] || {}).version || 0;
  const value=settings[rawKey(key)];
  return !value ? null : credentials.decode(value, settings[rawKey(key)+'_encrypted'], session.userId, rawKey(key));
}
async function saveArkSetting(db, session, key, value) {
  if (!/^ark(?:$|_)/.test(key) || typeof value !== 'string') throw Error('无效的火山模型配置');
  const actor = authority(session);
  if (actor.school && !actor.admin && /^ark_(?:endpoint|model)/.test(key)) throw Error('请由本校管理员设置模型');
  return await db.momaAccountSettings(() => {
    const updates = {}; encodeSetting(updates, key, value, actor.user); return updates;
  });
}
module.exports={authority, tenants, describe, apply, selectProvider, prepare, stateFrom, readPinnedKey, saveArkSetting, SECRETS};
