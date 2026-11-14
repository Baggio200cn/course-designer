/**
 * dev-api-key.js — 开发侧 API Key 统一读取（2026-08-05）
 *
 * 为什么存在：老师 2026-08-05 触发方舟「突发流量保护」时，我正用同一把 key 跑夜跑实验。
 *   开发与生产共用一把 key 会互相挤，且控制台无法区分「我的实验」与「老师真实使用」。
 *
 * 用法：const { devApiKey } = require('./dev-api-key');  // 或 '../dev-api-key'
 *
 * 约定：
 *   - key 存在 .claude/autopilot/dev-api-key.txt，**该文件在 .gitignore 中，绝不入库**；
 *   - 读不到时回落到历史共用 key，保证脚本不因缺文件而中断（只是用量会混计）。
 */
const fs = require('fs');
const path = require('path');

const FALLBACK = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';   // 历史共用 key（17 个文件的欠账，Web 版账号体系时统一清理）
let _cached = null;

function devApiKey() {
  if (_cached && _cached !== FALLBACK) return _cached;
  try {
    const p = path.join(__dirname, '..', '.claude', 'autopilot', 'dev-api-key.txt');
    const k = fs.readFileSync(p, 'utf8')
      .split('\n').map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))[0];
    if (k && k !== FALLBACK) {
      _cached = k;
      console.log('[dev-api-key] 使用开发侧独立 Key（用量与老师分开统计）');
      return _cached;
    }
  } catch (_) { /* 文件不存在 → 回落 */ }
  if (process.env.YUKE_PLATFORM_NIGHTLY === '1') {
    throw new Error('新版评测须配置独立开发凭据，禁止使用教师共用密钥');
  }
  console.warn('[dev-api-key] ⚠ 未配置 dev-api-key.txt，回落共用 key（用量将与老师混计）');
  _cached = FALLBACK;
  return _cached;
}

module.exports = { devApiKey, FALLBACK };
