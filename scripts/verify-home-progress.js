/**
 * verify-home-progress.js — 首页卡片进度环防回归（v4.5.1 · 2026-07-14）
 *
 * 背景 bug：首页课程卡的 "X/8" 环旧用 currentStage 的下标当"已完成数"，
 *   回看早期阶段会把环误归零——8 阶段全做完的课点进第①阶段就显示 0/8，
 *   而详情阶段卡（按"已确认主产物"判定）却正确显示已完成。两套判据不一致。
 * 修复：notebook:getAll 后端按"已确认主产物的阶段数"算 stageProgress，
 *   前端 ykProgress 优先用它（currentStage 下标仅作 fallback）。
 *
 * 本脚本守两点：
 *   1. 后端 handler 确实按 STAGE_PRIMARY_TYPE + confirmed 算 stageProgress（非 currentStage 下标）
 *   2. 前端 ykProgress 优先读 nb.stageProgress
 *   + 用真契约跑一遍计数规则（fixture），锁住语义。
 */
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ok = (m) => { pass++; console.log('  ✓ ' + m); };
const bad = (m) => { fail++; console.log('  ✗ ' + m); };

console.log('═══ verify-home-progress · 首页进度环防回归 ═══');

// ── 1. 后端 handler 静态断言 ───────────────────────────
const HANDLER = path.join(__dirname, '..', 'src', 'main', 'ipc', 'notebook.handlers.js');
const hs = fs.readFileSync(HANDLER, 'utf8');
const getAllBlock = hs.slice(hs.indexOf("'notebook:getAll'"), hs.indexOf("'notebook:getById'"));
if (/stageProgress/.test(getAllBlock)) ok('notebook:getAll 返回 stageProgress');
else bad('notebook:getAll 缺 stageProgress（首页进度环会退回老 bug）');
if (/STAGE_PRIMARY_TYPE/.test(getAllBlock)) ok('stageProgress 用 STAGE_PRIMARY_TYPE 判主产物');
else bad('stageProgress 未用 STAGE_PRIMARY_TYPE');
if (/confirmed\s*===\s*true/.test(getAllBlock)) ok('按 confirmed===true 计已完成阶段');
else bad('未按 confirmed 计已完成阶段');
if (/listArtifacts/.test(getAllBlock)) ok('从 listArtifacts 拉真实 artifacts');
else bad('未拉 artifacts');

// ── 2. 前端 ykProgress 静态断言 ────────────────────────
const V2 = path.join(__dirname, '..', 'src', 'renderer', 'src', 'v2', 'V2App.jsx');
const vs = fs.readFileSync(V2, 'utf8');
const ykBlock = vs.slice(vs.indexOf('function ykProgress'), vs.indexOf('function ykProgress') + 700);
if (/stageProgress/.test(ykBlock)) ok('ykProgress 优先读 nb.stageProgress');
else bad('ykProgress 未读 stageProgress（又只看 currentStage 下标 = 老 bug）');

// "进行到：X" 用最远已确认阶段（lastStageKey），非 currentStage（回看会倒退）
if (/lastStageKey/.test(hs)) ok('后端 stageProgress 带 lastStageKey（最远已确认阶段）');
else bad('后端缺 lastStageKey');
if (/lastStageKey/.test(vs)) ok('前端「进行到」用 lastStageKey（不再随 currentStage 倒退）');
else bad('前端「进行到」未用 lastStageKey');

// ── 2.5 D8 启动竞态防回归（2026-07-14）──────────────────
// loadNotebookList 必须带失败重试：渲染层赶在 handler/db 就绪前拉列表时，
// 不允许一次失败就定格"还没有课程"（有课的库看起来像全丢）。
const lnl = vs.slice(vs.indexOf('const loadNotebookList'), vs.indexOf('const loadNotebookList') + 1200);
if (/for\s*\(let attempt/.test(lnl) && /getAllNotebooks/.test(lnl)) ok('loadNotebookList 带启动竞态重试循环（D8）');
else bad('loadNotebookList 无重试——启动竞态会让首页误显示"还没有课程"（D8 回归！）');
if (/catch/.test(lnl)) ok('loadNotebookList 捕获 invoke 拒绝（handler 未注册场景）');
else bad('loadNotebookList 未捕获 invoke 拒绝');

// ── 3. 计数规则行为断言（用真契约）────────────────────
const { STAGE_ORDER, STAGE_PRIMARY_TYPE } = require('../src/main/v2/contracts');
// Phase-10（2026-08-05）：新增 material 起点 → 9 阶段
if (STAGE_ORDER.length === 9) ok('STAGE_ORDER = 9 阶段'); else bad('STAGE_ORDER 非 9 阶段：' + STAGE_ORDER.length);
const isConfirmed = (a) => a && a.confirmed === true
  && ['confirmed', 'exported', 'review_needed'].includes(String(a.status || ''));
const countDone = (arts) => STAGE_ORDER.filter((stage) =>
  arts.some((a) => a.type === STAGE_PRIMARY_TYPE[stage] && isConfirmed(a))).length;

// fixture A：schedule/design/report 三个主产物已确认 → 期望 3
const fxA = [
  { type: 'schedule_table', confirmed: true, status: 'confirmed' },
  { type: 'design_doc', confirmed: true, status: 'exported' },
  { type: 'implementation_report', confirmed: true, status: 'review_needed' },
  { type: 'ppt_page_image', confirmed: false, status: 'draft' },   // 非主产物且未确认
];
if (countDone(fxA) === 3) ok('fixture A：3 个已确认主产物 → 3/9'); else bad('fixture A 计数错：' + countDone(fxA));

// fixture B：主产物存在但未 confirmed → 期望 0（草稿不算完成）
const fxB = [{ type: 'schedule_table', confirmed: false, status: 'draft' }];
if (countDone(fxB) === 0) ok('fixture B：主产物未确认 → 0/9（草稿不算完成）'); else bad('fixture B 计数错：' + countDone(fxB));

// fixture C：全 9 主产物已确认 → 期望 9（与 currentStage 无关）
const fxC = STAGE_ORDER.map((s) => ({ type: STAGE_PRIMARY_TYPE[s], confirmed: true, status: 'confirmed' }));
if (countDone(fxC) === 9) ok('fixture C：9 主产物全确认 → 9/9（不受 currentStage 影响）'); else bad('fixture C 计数错：' + countDone(fxC));

console.log(`═══ 结果：${pass}/${pass + fail} 通过 ═══`);
if (fail > 0) process.exit(1);
