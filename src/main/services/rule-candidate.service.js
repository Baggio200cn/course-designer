'use strict';

const pg = require('../database/pg/client');
const { organizations } = require('./school-assets.service');
const { ruleEvidence, listRuleEvidence } = require('./teacher-feedback-store.service');
const { MAX_RULE_CHARS } = require('./norm-pack-store.service');

let ready;
function ensure() {
  if (!ready) ready = pg.query(`
    CREATE TABLE IF NOT EXISTS teaching_rule_candidates (
      id bigserial PRIMARY KEY,
      organization_id text NOT NULL REFERENCES teaching_organizations(id),
      author text NOT NULL,
      feedback_id bigint NOT NULL,
      rule_text text NOT NULL,
      evidence jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (organization_id, author, feedback_id, rule_text)
    )
  `).catch(error => { ready = null; throw error; });
  return ready;
}

async function checkCourse(db, { organizationId, notebookId }) {
  const { items } = await organizations(db);
  if (!items.some(org => org.id === organizationId)) throw new Error('未获得该学校的操作授权。');
  if (!Number.isSafeInteger(notebookId) || notebookId <= 0 || !(await db.getNotebookById(notebookId))) {
    throw new Error('课程不存在或无权访问。');
  }
}

async function list(db, payload) {
  await checkCourse(db, payload);
  const { organizationId, notebookId } = payload;
  await ensure();
  const { rows } = await pg.query(`
    SELECT id, feedback_id, rule_text FROM teaching_rule_candidates
    WHERE organization_id=$1 AND author=$2 AND (evidence->>'notebookId')=$3
    ORDER BY id DESC LIMIT 100
  `, [organizationId, db.tenant, String(notebookId)]);
  return { evidence: await listRuleEvidence(db, notebookId), candidates: rows.map(row => ({
    id: Number(row.id), feedbackId: Number(row.feedback_id), text: row.rule_text, status: 'proposed',
  })) };
}

async function submit(db, { organizationId, notebookId, feedbackId, ruleText } = {}) {
  const rule = typeof ruleText === 'string' ? ruleText.trim() : '';
  if (!rule || rule.length > MAX_RULE_CHARS) throw new Error(`请填写不超过 ${MAX_RULE_CHARS} 字的候选规则。`);
  await checkCourse(db, { organizationId, notebookId });
  const evidence = await ruleEvidence(db, { notebookId, feedbackId });
  if (!evidence) throw new Error('请选择有修改理由及前后版本凭据的本课样章反馈。');
  await ensure();
  return pg.transaction(async query => {
    const membership = await query(
      'SELECT 1 FROM teaching_memberships WHERE organization_id=$1 AND tenant=$2 AND active=true FOR UPDATE',
      [organizationId, db.tenant],
    );
    if (!membership.rows.length) throw new Error('学校成员授权已变更。');
    const values = [organizationId, db.tenant, feedbackId, rule];
    const created = await query(`
      INSERT INTO teaching_rule_candidates (organization_id, author, feedback_id, rule_text, evidence)
      VALUES ($1, $2, $3, $4, $5::jsonb)
      ON CONFLICT (organization_id, author, feedback_id, rule_text) DO NOTHING
      RETURNING id
    `, [...values, JSON.stringify(evidence)]);
    const row = created.rows[0] || (await query(`
      SELECT id FROM teaching_rule_candidates
      WHERE organization_id=$1 AND author=$2 AND feedback_id=$3 AND rule_text=$4
    `, values)).rows[0];
    return { id: Number(row.id), status: 'proposed' };
  });
}

module.exports = { submit, list, ensure };
