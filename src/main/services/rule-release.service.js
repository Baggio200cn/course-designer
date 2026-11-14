'use strict';

const { createHash } = require('node:crypto');
const pg = require('../database/pg/client');
const store = require('./norm-pack-store.service');
const access = require('./norm-pack-access.service');
const candidates = require('./rule-candidate.service');
const { compare } = require('./rule-validation.service');

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
let ready;
async function ensure() {
  if (!ready) ready = (async () => {
    await candidates.ensure();
    await store.ensureTable();
    await pg.query(`
      CREATE TABLE IF NOT EXISTS teaching_rule_plans (
        plan_hash text PRIMARY KEY,
        candidate_id bigint NOT NULL REFERENCES teaching_rule_candidates(id),
        dataset_hash text NOT NULL,
        frozen_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await pg.query(`
      CREATE TABLE IF NOT EXISTS teaching_rule_evaluations (
        id bigserial PRIMARY KEY,
        candidate_id bigint NOT NULL REFERENCES teaching_rule_candidates(id),
        receipt_hash text NOT NULL,
        passed boolean NOT NULL,
        receipt jsonb NOT NULL,
        pack_doc jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (candidate_id, receipt_hash)
      )
    `);
    await pg.query(`
      CREATE TABLE IF NOT EXISTS teaching_rule_publications (
        candidate_id bigint PRIMARY KEY REFERENCES teaching_rule_candidates(id),
        evaluation_id bigint NOT NULL REFERENCES teaching_rule_evaluations(id),
        publisher text NOT NULL,
        pack_id text NOT NULL,
        pack_version integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        withdrawn_at timestamptz,
        withdrawn_by text
      )
    `);
    await pg.query('ALTER TABLE teaching_rule_publications ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz, ADD COLUMN IF NOT EXISTS withdrawn_by text');
  })().catch(error => { ready = null; throw error; });
  return ready;
}

async function candidateOf(query, candidateId, lock = false) {
  if (!Number.isSafeInteger(candidateId) || candidateId < 1) throw new Error('候选编号无效。');
  const { rows: [row] } = await query(
    `SELECT id, organization_id, author, rule_text FROM teaching_rule_candidates WHERE id=$1${lock ? ' FOR UPDATE' : ''}`,
    [candidateId],
  );
  if (!row) throw new Error('候选不存在或无权访问。');
  return { id: Number(row.id), organizationId: row.organization_id, author: row.author, ruleText: row.rule_text };
}

// Internal evaluation runner entry. Pin the complete baseline and derive the
// trial here so release cannot swap in untested rules or visibility.
async function prepare({ candidateId, baseId, baseVersion }) {
  await ensure();
  if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) throw new Error('请选择确切的基线版本。');
  const candidate = await candidateOf(pg.query, candidateId);
  const { pack, builtin, status } = await store.getPack(baseId, baseVersion);
  const { rows: [org] } = await pg.query('SELECT id,name FROM teaching_organizations WHERE id=$1', [candidate.organizationId]);
  const grants = store.visibleToOf(pack);
  if (store.resolvedRules(pack).some(rule => rule.id === `candidate-${candidate.id}`)) throw new Error('基线存在同编号的规则。');
  if ((!builtin && status !== 'active') || !access.permits(pack, { tenant: '', organizations: [org] })
    || (!builtin && !grants.includes('*') && !grants.includes(`org:${org.id}`))) {
    throw new Error('该候选所在学校不能使用所选基线。');
  }
  const baselinePack = { ...pack, extraRules: store.resolvedRules(pack) };
  delete baselinePack.visibleTo;
  if (baselinePack.extraRules.some(rule => rule.text === candidate.ruleText)) throw new Error('基线已有该规则。');
  const trialPack = {
    ...baselinePack, id: `school-rule-${candidate.id}`, version: 1, name: `${org.name} · 规则候选 ${candidate.id}`,
    description: '经校本回归验证的规则包', visibleTo: [`org:${org.id}`],
    extraRules: [...baselinePack.extraRules, { id: `candidate-${candidate.id}`, text: candidate.ruleText }],
  };
  const validated = store.validateDoc(trialPack);
  if (!validated.ok) throw new Error(validated.errors.join('；'));
  // Preserve the source policy fields. validateDoc's administrative form
  // normalization does not round-trip fields used by built-in packs.
  const plan = { candidate, baselinePack, trialPack: { ...trialPack, match: null } };
  return { ...plan, planHash: hash(plan) };
}

async function freezePlan(input, cases) {
  const plan = await prepare(input);
  const datasetHash = hash(cases);
  const planKey = hash({ planHash: plan.planHash, datasetHash });
  await pg.query(`
    INSERT INTO teaching_rule_plans (plan_hash,candidate_id,dataset_hash)
    VALUES ($1,$2,$3) ON CONFLICT DO NOTHING
  `, [planKey, plan.candidate.id, datasetHash]);
  return { ...plan, planKey };
}

async function verifyPlan(plan, planKey, cases) {
  const datasetHash = hash(cases);
  if (hash({ planHash: plan.planHash, datasetHash }) !== planKey) throw new Error('冻结用例或计划已变化。');
  const { rows: [stored] } = await pg.query(`
    SELECT frozen_at FROM teaching_rule_plans WHERE plan_hash=$1 AND candidate_id=$2 AND dataset_hash=$3
  `, [planKey, plan.candidate.id, datasetHash]);
  if (!stored) throw new Error('缺少预先冻结的评测计划。');
  return new Date(stored.frozen_at);
}

// Called by the trusted runner process after paired generation and judging.
// No IPC or HTTP route accepts decisions or a precomputed receipt.
async function recordEvaluation({ candidateId, baseId, baseVersion, planHash, planKey, frozenCases, ...run }) {
  const plan = await prepare({ candidateId, baseId, baseVersion });
  if (plan.planHash !== planHash) throw new Error('评测计划版本已变化。');
  await verifyPlan(plan, planKey, frozenCases);
  if (hash(run.cases.map(({ inputHash, ...item }) => item)) !== hash(frozenCases)) throw new Error('运行考题与冻结题面不符。');
  const receipt = compare({ ...run, candidate: plan.candidate });
  const evidence = { planHash, planKey, baseId, baseVersion, ...receipt };
  const receiptHash = hash(evidence);
  return pg.transaction(async query => {
    await candidateOf(query, candidateId, true);
    const published = await query('SELECT 1 FROM teaching_rule_publications WHERE candidate_id=$1', [candidateId]);
    if (published.rows.length) throw new Error('规则已发布，请提交新的候选以继续验证。');
    const result = await query(`
      INSERT INTO teaching_rule_evaluations (candidate_id, receipt_hash, passed, receipt, pack_doc)
      VALUES ($1,$2,$3,$4::jsonb,$5::jsonb) ON CONFLICT (candidate_id,receipt_hash) DO NOTHING
    `, [candidateId, receiptHash, receipt.passed, JSON.stringify(evidence), JSON.stringify(plan.trialPack)]);
    return { receiptHash, passed: receipt.passed, recorded: result.rowCount > 0 };
  });
}

async function reviewList(db, { organizationId } = {}) {
  const identity = await access.actor(db);
  const role = identity.organizations.find(org => org.id === organizationId)?.role;
  if (!role) throw new Error('未获得该学校的操作授权。');
  await ensure();
  const { rows } = await pg.query(`
    SELECT c.id,c.rule_text,c.author,e.receipt_hash,e.passed,e.receipt,e.pack_doc,p.pack_id,p.pack_version,p.withdrawn_at
    FROM teaching_rule_candidates c
    LEFT JOIN LATERAL (
      SELECT id,receipt_hash,passed,receipt,pack_doc FROM teaching_rule_evaluations
      WHERE candidate_id=c.id ORDER BY id DESC LIMIT 1
    ) e ON true
    LEFT JOIN teaching_rule_publications p ON p.candidate_id=c.id
    WHERE c.organization_id=$1 AND (c.author=$2 OR $3)
    ORDER BY c.id DESC LIMIT 100
  `, [organizationId, db.tenant, ['reviewer', 'admin'].includes(role)]);
  return rows.map(row => ({
    id: Number(row.id), text: row.rule_text, receiptHash: row.receipt_hash,
    status: row.withdrawn_at ? 'withdrawn' : row.pack_id ? 'published' : row.passed ? 'validated' : row.receipt_hash ? 'validation_failed' : 'proposed',
    pack: row.pack_id ? { id: row.pack_id, version: row.pack_version } : null,
    results: row.receipt?.results ?? [],
    validation: row.receipt ? {
      baseId: row.receipt.baseId, baseVersion: row.receipt.baseVersion,
      datasetHash: row.receipt.datasetHash, runnerHash: row.receipt.runnerHash, judgeHash: row.receipt.judgeHash,
      packName: row.pack_doc?.name,
    } : null,
    canPublish: !row.pack_id && row.passed === true && role === 'admin' && row.author !== db.tenant,
    canWithdraw: Boolean(row.pack_id && !row.withdrawn_at && role === 'admin'),
  }));
}

async function publish(db, { organizationId, candidateId, receiptHash } = {}) {
  const identity = await access.actor(db);
  if (!identity.organizations.some(org => org.id === organizationId && org.role === 'admin')) {
    throw new Error('只有本校授权管理员可发布规则。');
  }
  await ensure();
  return pg.transaction(async query => {
    const { rows: [member] } = await query(
      `SELECT role FROM teaching_memberships WHERE organization_id=$1 AND tenant=$2 AND active FOR UPDATE`,
      [organizationId, db.tenant],
    );
    if (member?.role !== 'admin') throw new Error('学校管理员授权已变化。');
    const candidate = await candidateOf(query, candidateId, true);
    if (candidate.organizationId !== organizationId || candidate.author === db.tenant) {
      throw new Error('需由本校另一位授权管理员审核发布。');
    }
    const { rows: [published] } = await query('SELECT pack_id,pack_version,withdrawn_at FROM teaching_rule_publications WHERE candidate_id=$1', [candidateId]);
    if (published?.withdrawn_at) throw new Error('该规则包已撤回。');
    if (published) return { id: published.pack_id, version: published.pack_version };
    const { rows: [evaluation] } = await query(`
      SELECT id,receipt_hash,passed,pack_doc FROM teaching_rule_evaluations
      WHERE candidate_id=$1 ORDER BY id DESC LIMIT 1
    `, [candidateId]);
    if (!evaluation?.passed || evaluation.receipt_hash !== receiptHash) {
      throw new Error('请刷新并审阅最新通过的回归凭据。');
    }
    const doc = evaluation.pack_doc;
    await query('INSERT INTO norm_packs (id,version,doc,status,created_by) VALUES ($1,$2,$3::jsonb,$4,$5)',
      [doc.id, doc.version, JSON.stringify(doc), 'active', db.tenant]);
    await query(`
      INSERT INTO teaching_rule_publications (candidate_id,evaluation_id,publisher,pack_id,pack_version)
      VALUES ($1,$2,$3,$4,$5)
    `, [candidateId, evaluation.id, db.tenant, doc.id, doc.version]);
    return { id: doc.id, version: doc.version };
  });
}

async function withdraw(db, { organizationId, candidateId } = {}) {
  const identity = await access.actor(db);
  if (!identity.organizations.some(org => org.id === organizationId && org.role === 'admin')) {
    throw new Error('只有本校授权管理员可撤回规则。');
  }
  await ensure();
  return pg.transaction(async query => {
    const { rows: [member] } = await query(
      'SELECT role FROM teaching_memberships WHERE organization_id=$1 AND tenant=$2 AND active FOR UPDATE',
      [organizationId, db.tenant],
    );
    if (member?.role !== 'admin') throw new Error('学校管理员授权已变化。');
    const candidate = await candidateOf(query, candidateId, true);
    if (candidate.organizationId !== organizationId) throw new Error('候选不存在或无权访问。');
    const { rows: [publication] } = await query('SELECT * FROM teaching_rule_publications WHERE candidate_id=$1', [candidateId]);
    if (!publication) throw new Error('该规则尚未发布。');
    if (!publication.withdrawn_at) {
      await query('UPDATE norm_packs SET status=$1 WHERE id=$2 AND version=$3',
        ['withdrawn', publication.pack_id, publication.pack_version]);
      await query('UPDATE teaching_rule_publications SET withdrawn_at=now(),withdrawn_by=$2 WHERE candidate_id=$1',
        [candidateId, db.tenant]);
    }
    return { id: publication.pack_id, version: publication.pack_version, status: 'withdrawn' };
  });
}

module.exports = { prepare, freezePlan, verifyPlan, recordEvaluation, reviewList, publish, withdraw };
