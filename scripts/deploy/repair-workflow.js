#!/usr/bin/env node
'use strict';
// 此工具只记录证据，不运行日志里的命令，也不替老师批准评测/合并/部署。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { lock, writeJson } = require('./nightly-ops');
function advance(item, target, evidence) {
  const next = { candidate: 'reproduced', reproduced: 'tested', tested: 'pr', pr: 'closed' };
  if (next[item.state] !== target) throw new Error(`不允许 ${item.state} → ${target}`);
  if (['human-review', 'instrument'].includes(item.category) && target === 'reproduced' && !evidence.classification) throw new Error('必须先分类：仪器、缺材料、语义待复核不直接当产品故障');
  if (target === 'reproduced' && !(evidence.reproduction && evidence.classification)) throw new Error('缺复现步骤或分类');
  if (target === 'tested' && !(/^codex\//.test(evidence.branch || '') && /^[0-9a-f]{40}$/.test(evidence.commit || '')
    && Array.isArray(evidence.checks) && evidence.checks.length && evidence.checks.every(c => c.command && c.exitCode === 0 && c.log))) throw new Error('缺分支、完整commit或通过的回归日志');
  if (target === 'pr' && !/^https:\/\/github.com\/Baggio200cn\/course-designer\/pull\/\d+$/.test(evidence.url || '')) throw new Error('缺本仓库PR地址');
  if (target === 'closed' && !(evidence.approvedBy && evidence.approvalReference && evidence.deployedCommit && evidence.healthCheck)) throw new Error('缺老师批准出处、部署版本或健康检查；未再出现不能自动关闭');
  return { ...item, state: target, history: [...(item.history || []), { state: target, at: new Date().toISOString(), evidence }] };
}
function main() {
  const [queueFile, id, target, evidenceFile] = process.argv.slice(2);
  if (!queueFile) throw new Error('用法：node scripts/deploy/repair-workflow.js <repair-queue.json> [id 状态 evidence.json]');
  if (!id) { const q = JSON.parse(fs.readFileSync(queueFile)); console.log(JSON.stringify(Object.values(q.items), null, 2)); return; }
  const release = lock(`${queueFile}.lock`);
  try {
    const q = JSON.parse(fs.readFileSync(queueFile));
    if (!q.items[id]) throw new Error('候选ID不存在');
    const raw = fs.readFileSync(path.resolve(evidenceFile));
    const evidence = JSON.parse(raw); evidence.recordHash = crypto.createHash('sha256').update(raw).digest('hex');
    q.items[id] = advance(q.items[id], target, evidence); writeJson(queueFile, q);
    console.log(`${id}: ${target}（只记录处置证据，未执行合并/部署）`);
  } finally { release(); }
}
module.exports = { advance };
if (require.main === module) { try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; } }
