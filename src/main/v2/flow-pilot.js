'use strict';
/**
 * flow-pilot.js — 课程会话试点白名单的唯一判定入口（2026-09-29 课程会话重构 B3）
 *
 * 老师拍板⑧：FDE 课试点，B4 验收通过后新课才默认进课程会话。试点期间 notebook.flowMode='flow' 只对白名单租户开放：
 *   环境变量 YUKE_FLOW_PILOT = 逗号分隔的租户（账号）列表；'*' = 全部租户；不设 = 谁都不开（生产默认安全）。
 * 前端不硬编码白名单：v2:courseFlowGet 回 data.pilot（本函数的结论），入口按它显示；
 * v2:courseFlowOpen 在服务器端再判一次（白名单外回 FLOW_NOT_PILOT），不信前端。
 * 纯函数，零 IO。全局铁律 6：限定到部分租户的行为只许一个判定入口——别处禁止自己读 YUKE_FLOW_PILOT（门禁静态断言）。
 */

function pilotList(env = process.env) {
  return String((env && env.YUKE_FLOW_PILOT) || '').split(',').map((x) => x.trim()).filter(Boolean);
}

/** @returns {{ allowed:boolean, reason:string }} */
function pilotOf(tenant, env = process.env) {
  const list = pilotList(env);
  if (!list.length) return { allowed: false, reason: '课程会话还在试点，本服务器没开放（YUKE_FLOW_PILOT 未设）' };
  if (list.includes('*')) return { allowed: true, reason: '试点：全部账号开放' };
  const t = String(tenant || '').trim();
  if (t && list.includes(t)) return { allowed: true, reason: '试点：本账号在白名单里' };
  return { allowed: false, reason: '课程会话还在试点，本账号不在试点名单里' };
}

module.exports = { pilotOf, pilotList };
