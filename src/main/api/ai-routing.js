'use strict';
/**
 * ai-routing.js — 按用途选推理档位（2026-09-08 老师拍板「抽取类用不到推理」）
 *
 * 为什么按 IPC 通道而不是逐个调用点打标：45 个调 AI 的通道、59 个创建客户端的地方，逐点打标漏一个就
 * 没路由。而每次 handler 调用（API 内联 / Worker 领单）都已经 ctx.setScope({ channel }) 记了通道
 * （用量归因用），这里顺着读同一个 scope，一处生效、门禁查完整性（verify-ai-routing.js）。
 *
 * 档位落到请求上是 Ark 的 `reasoning_effort`（seed-2.0：minimal / low / medium / high；minimal = 不思考直接答）。
 * extract 类发 minimal；视觉世界 visual 类发 high；其余类别不发参数。
 * 换档 = 换口径，须走 H15（全卷重考 + 判官），视觉世界按老师授权隔离测试；MoMA 使用独立适配器，不发送 Ark 档位。
 * 安全阀：YUKE_AI_ROUTING=0 → 全部不发。
 */
const path = require('path');
const table = require(path.join(__dirname, 'ai-routing.json'));

const CLASS_EFFORT = {
  extract: 'minimal',
  visual: 'high',
  create: null,
  review: null,
  schedule: null,
  media: null,
};

function classForChannel(channel) {
  return (channel && table.channels && table.channels[channel]) || null;
}
function classForPurpose(purpose) {
  return (purpose && table.purposes && table.purposes[purpose]) || null;
}
function currentChannel() {
  try {
    const ctx = require('../../server/context');
    const sc = typeof ctx.currentScope === 'function' ? ctx.currentScope() : null;
    return sc && sc.channel ? String(sc.channel) : null;
  } catch (_) { return null; }   // 桌面版没有 server/context
}

/**
 * 解析本次调用的推理档位。显式 purpose 优先（course_context 等），其次当前 scope 里的通道。
 * @returns {{ effort: string|null, cls: string|null, via: string }}
 */
function routeFor({ purpose = null, channel = null } = {}) {
  if (process.env.YUKE_AI_ROUTING === '0') return { effort: null, cls: null, via: 'disabled' };
  const p = classForPurpose(purpose);
  if (p) return { effort: CLASS_EFFORT[p] || null, cls: p, via: 'purpose:' + purpose };
  const ch = channel || currentChannel();
  const c = classForChannel(ch);
  if (c) return { effort: CLASS_EFFORT[c] || null, cls: c, via: 'channel:' + ch };
  return { effort: null, cls: null, via: 'none' };
}

module.exports = { routeFor, classForChannel, classForPurpose, currentChannel, CLASS_EFFORT, TABLE: table };
