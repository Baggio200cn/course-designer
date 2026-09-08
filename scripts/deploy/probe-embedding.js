#!/usr/bin/env node
'use strict';
/**
 * probe-embedding.js — 线上探一次向量接口（2026-09-08）
 *   用法（服务器）：cd /opt/yuke/app && set -a && source /opt/yuke/pg.env && set +a && YUKE_DATA_ROOT=/opt/yuke/data node scripts/deploy/probe-embedding.js
 *   打印：端点 / 维度 / 耗时 / 两段文本的余弦（同义 vs 无关），确认多模态向量接口的请求与响应形状对得上。
 *   只调接口，不写账本。
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
process.env.YUKE_TENANT = process.env.YUKE_TENANT || '_system';
(async () => {
  const { resolveEmbeddingConfig, ArkEmbeddingClient } = require(path.join(ROOT, 'src/main/api/ark-embedding-client.js'));
  const { cosine } = require(path.join(ROOT, 'src/main/services/material-index.service.js'));
  let db = null;
  try { const M = require(path.join(ROOT, 'src/main/database/db-pg.js')); db = (M.DatabaseManagerPg || M).fromTenant(process.env.YUKE_TENANT); } catch (e) { console.log('（没连上账本，只用 env 里的密钥/端点）', e.message); }
  const cfg = await resolveEmbeddingConfig(db);
  console.log('端点：', cfg.endpointId, '  API Key：', cfg.apiKey ? '(set)' : '(empty)', '  enabled：', cfg.enabled);
  if (!cfg.enabled) { console.log('未启用：缺 API Key（settings.ark）或 YUKE_VECTOR_RETRIEVAL=0'); process.exit(2); }
  const c = new ArkEmbeddingClient({ apiKey: cfg.apiKey, endpointId: cfg.endpointId });
  const t0 = Date.now();
  const a = await c.embedText('光电传感器的工作原理是光电效应');
  const t1 = Date.now();
  const b = await c.embedText('感光器件把光信号变成电信号');
  const d = await c.embedText('食堂今天供应酸菜鱼');
  console.log(`维度：${a.length}   首次耗时：${t1 - t0} ms`);
  console.log(`余弦（同义）：${cosine(a, b).toFixed(3)}   余弦（无关）：${cosine(a, d).toFixed(3)}   → 同义应明显高于无关`);
  try { const client = require(path.join(ROOT, 'src/main/database/pg/client.js')); await client.closeAll(); } catch (_) { /* ignore */ }
  process.exit(0);
})().catch((e) => { console.error('探测失败：', e && e.message || e); process.exit(1); });
