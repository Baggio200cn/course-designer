'use strict';

// Curated from the project's dated account tests and supplied MoMA model documentation.
const fs = require('node:fs');
const path = require('node:path');
const MARKET = 'https://www.mobileopentokenaccess.com/maas/portal/algorithmShop';
const SLOTS = {
  course_context: '资料抽取', schedule: '教学进度表', visual_world: '视觉世界与配图规划',
  micro_planner: '微课助手', text: '教学文字生成', lecture_formal: '正式讲稿',
  vision: '图片理解', image: '图片生成', video: '视频生成', judge: '独立评判候选',
};
const PROFILE = {
  course_context: 'deepseek-v4-pro-fy', schedule: 'deepseek-v4-pro-fy', visual_world: 'deepseek-v4-pro-fy',
  micro_planner: 'kimi-k3', text: 'kimi-k3', lecture_formal: 'kimi-k3', vision: 'DoubaoSeed20Lite-auto-c',
  image: 'doubao-seedream-5-0-260128', video: 'doubao-seedance-2-0-260128', judge: 'deepseek-v4-pro-fy',
};
const keys = Object.keys(SLOTS);
const cleanId = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(s);
function dateOnly(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
}
function loadNotices(dataRoot) {
  const file = path.join(dataRoot, 'moma-model-notices.json');
  let list;
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return { notices: [], status: e.code === 'ENOENT' ? '尚未导入服务商公告' : '公告文件不可读，更新建议已停用' }; }
  if (!Array.isArray(list)) return { notices: [], status: '公告文件格式有误' };
  const notices = list.filter(n => {
    if (!n || !keys.includes(n.slot) || !['new','retiring'].includes(n.kind) || !cleanId(n.model)
        || !dateOnly(n.observedOn) || !dateOnly(n.effectiveOn) || n.observedOn > new Date().toISOString().slice(0,10)
        || (n.replacement && !cleanId(n.replacement))) return false;
    try { const url = new URL(n.source); return url.protocol === 'https:' && url.hostname === 'www.mobileopentokenaccess.com' && !url.username && !url.password; }
    catch { return false; }
  }).map(({slot,kind,model,observedOn,effectiveOn,source,replacement}) => ({slot,kind,model,observedOn,effectiveOn,source,replacement:replacement || null}));
  return { notices, status: notices.length === list.length ? '已读取人工核对的服务商公告' : '部分公告缺少来源或日期，已排除' };
}
function catalog(dataRoot) {
  let qualified = [];
  try {
    const records = JSON.parse(fs.readFileSync(path.join(dataRoot,'moma-qualified-models.json'),'utf8'));
    if (Array.isArray(records)) qualified = records.filter(r=>r && keys.includes(r.slot) && cleanId(r.model)
      && dateOnly(r.reviewedOn) && r.reviewedOn<=new Date().toISOString().slice(0,10) && typeof r.evaluationReceipt==='string' && /^[a-zA-Z0-9._-]{1,140}$/.test(r.evaluationReceipt))
      .map(({slot,model,reviewedOn,evaluationReceipt})=>({slot,model,reviewedOn,evaluationReceipt}));
  } catch { /* An unavailable qualification file cannot authorize any new model. */ }
  return { slots: SLOTS, profile: PROFILE, qualified, source: MARKET, reviewedOn: '2026-11-04', ...loadNotices(dataRoot) };
}
module.exports = { keys, cleanId, catalog, PROFILE, SLOTS };
