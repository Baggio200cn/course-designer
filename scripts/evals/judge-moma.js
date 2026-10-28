#!/usr/bin/env node
'use strict';
// One frozen artifact -> one separate diagnostic receipt. Never rewrites the source run.
const fs = require('fs');
const path = require('path');
const { judgeOne, judgingContextHash, CRITERIA_VERSION, STAGE1_POLICY } = require('./judge');
const { makeMomaJudgeClient } = require('./moma-judge-client');

async function main() {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? '' : process.argv[i + 1] || ''; };
  const input = arg('input'), output = arg('output'), generationModel = arg('generation-model');
  if (!input || !output || !generationModel) throw new Error('需要 --input 既有产物JSON --output 新诊断文件 --generation-model 原生成模型');
  const apiKey = process.env.MOMA_JUDGE_API_KEY;
  const model = process.env.MOMA_JUDGE_MODEL || 'deepseek-v4-pro-fy';
  if (!apiKey) throw new Error('请在本机私密环境变量 MOMA_JUDGE_API_KEY 中设置评测密钥；不要写入命令参数或仓库');
  const result = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'));
  if (!result.artifact || !result.case?.product) throw new Error('输入不含完整产物或产物类型');
  const client = await makeMomaJudgeClient({ apiKey, model, generationModel });
  // Reserve a new receipt before any paid call; existing evidence cannot be overwritten.
  const fd = fs.openSync(path.resolve(output), 'wx', 0o600);
  const receipt = { status: 'running', provider: 'moma', model, generationModel,
    caseId: result.case.id, at: new Date().toISOString(), stage1Policy: STAGE1_POLICY,
    criteriaVersion: CRITERIA_VERSION, contextHash: judgingContextHash(result),
    humanConfirmed: false, purpose: 'diagnostic', costCNY: null };
  fs.writeFileSync(fd, JSON.stringify(receipt, null, 2));
  try {
    process.env.YUKE_DEV_ACCOUNTING = '1';
    process.env.YUKE_DEV_TAG = 'moma-judge-diagnostic';
    receipt.judge = await judgeOne(client, result);
    receipt.status = 'pending-human-review';
  } catch (error) {
    receipt.status = 'instrument-failure';
    receipt.error = String(error.message || error).replaceAll(apiKey, '[redacted]');
    receipt.failureEvidence = error.judgeEvidence || null;
    process.exitCode = 1;
  } finally {
    fs.closeSync(fd);
    fs.writeFileSync(path.resolve(output), JSON.stringify(receipt, null, 2), { mode: 0o600 });
  }
  console.log(`MoMA diagnosis: ${receipt.status}; receipt: ${path.resolve(output)}`);
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main };
