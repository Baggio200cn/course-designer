const rt = require('../../shared/reference-theme');
'use strict';
/**
 * ppt-reference-gate.service.js — 课件生成「其他学校参考」模式的服务器端单一闸门（2026-09-29 老师实测缺陷）
 *
 * 老师现象：还在「课程 → 课件参考」上传三类参考（风格参考 / 内容素材 / 配图风格）时，课次页的课件已经在生成
 *   （运行单 #885「批量运行单」，P1-P6 待配图）。
 * 根因三处：
 *   ① 默认版式模式在前后端十几处 `|| 'gnfz'` 兜底 → 所有学校默认广纺织模式，不需要参考；
 *   ② 三类齐检查只在浏览器（pptBatchPreflight），服务器端批量单 / 批量运行单 / 目标直达都不查；
 *   ③ 目标直达铺课件写死 `externalReferences` 为空数组，完全无视参考与模式。
 * 现在：课件规划的服务器入口 v2:generatePptPlan（单节 / 一节一张单 / 批量运行单 / 目标直达四条路都必经）
 *   调这里做确定性检查——模式为 reference 且三类缺任一 → 返回明确错误，不调 AI、不扣费。
 *   模式与参考一律从库里读（workflowState.pptStyleMode / pptStyleModeExplicit / pptExternalReferences），
 *   前端 payload 里的参考只在库里从未存过参考清单时作兼容。
 *
 * 纪律：规则只写在这里（前端 preflight 经 v2:pptReferenceGate 拿同一份结论，不再自写一套）；默认模式只认
 *   shared/teaching-mode.resolvePptStyleMode。本文件零 AI 调用（H3 同精神：闸门不依赖生成模型）。
 */
const tm = require('../../shared/teaching-mode');

const GATE_CODE = 'PPT_REFS_MISSING';
const REF_KINDS = Object.freeze([
  Object.freeze({ purpose: 'style', label: '风格参考' }),
  Object.freeze({ purpose: 'content', label: '内容素材' }),
  Object.freeze({ purpose: 'imageStyle', label: '配图风格' }),
]);

const purposeOf = (r) => (r && r.purpose) || 'content';

/** 三类里还缺哪几类（只认老师点过「确认为正式参考」的） */
function missingRefKinds(refs) {
  const list = Array.isArray(refs) ? refs : [];
  return REF_KINDS.filter((k) => !list.some((r) => r && r.confirmed && purposeOf(r) === k.purpose));
}

function gateMessage(missingLabels) {
  return `「其他学校参考」模式需先确认：风格参考、内容素材、配图风格（缺 ${missingLabels.join('、')}）。`
    + '去「课程 → 课件参考」对应页签上传 → 解读 → 点「确认为正式参考」。';
}

/**
 * 三类各有几份已确认（2026-09-30 参考可改用途：改完计数随库里的 purpose 变）。
 * 只给只读通道 v2:pptReferenceGate / v2:savePptReferences 的返回用——**不并进 checkPptReferenceGate 的结论**
 * （广纺织金样 verify-norm-golden 冻结了那份结论的逐字形状）。
 */
function confirmedCounts(refs) {
  const list = Array.isArray(refs) ? refs : [];
  const out = {};
  for (const k of REF_KINDS) out[k.purpose] = list.filter((r) => r && r.confirmed && purposeOf(r) === k.purpose).length;
  return out;
}

/** 纯规则：模式 + 参考清单 → 结论 */
function evaluatePptReferenceGate({ mode, refs } = {}) {
  const m = tm.PPT_STYLE_MODE.REFERENCE;
  const missing = missingRefKinds(refs);
  if (!missing.length && !rt.resolveReferenceTheme(refs)) return { ok: false, code: 'PPT_THEME_MISSING', mode: m, missing: ['theme'], missingLabels: ['已确认视觉主题'], error: '请在课件参考中核对并确认背景色、文字色、强调色、字体、留白及排版；不再使用默认模板。' };
  if (!missing.length) return { ok: true, mode: m, missing: [], missingLabels: [], error: '' };
  const labels = missing.map((k) => k.label);
  return { ok: false, code: GATE_CODE, mode: m, missing: missing.map((k) => k.purpose), missingLabels: labels, error: gateMessage(labels) };
}

/** 注入课件管线的参考：库为准（从未存过参考清单才用 payload 兼容）；广纺织标准版式不注入风格参考（与改动前同规则） */
function refsForGeneration(mode, dbRefs, payloadRefs) {
  const base = Array.isArray(dbRefs) ? dbRefs : (Array.isArray(payloadRefs) ? payloadRefs : []);
  return base.filter(Boolean);
}

/**
 * 从库里读这门课的版式模式与已确认参考，给出闸门结论。
 * @returns {{ ok, applicable, mode, defaultMode, explicit, missing, missingLabels, error, code?, refs }}
 *   applicable=false：环境没有 workflowState 存储（只出现在门禁的假库里）——无从读参考，闸门不适用。
 */
async function checkPptReferenceGate(db, notebookId, { notebook = null, wf, payloadRefs = null, textDraftOnly = false } = {}) {
  const nbId = Number(notebookId);
  if (!db || !(nbId > 0) || typeof db.getWorkflowState !== 'function') {
    return { ok: true, applicable: false, mode: null, defaultMode: null, explicit: false, missing: [], missingLabels: [], error: '', refs: Array.isArray(payloadRefs) ? payloadRefs : [] };
  }
  const w = wf !== undefined ? wf : await db.getWorkflowState(nbId);
  const nb = notebook || (typeof db.getNotebookById === 'function' ? await db.getNotebookById(nbId) : null) || {};
  const mode = tm.resolvePptStyleMode(w, nb);
  const dbRefs = w && Array.isArray(w.pptExternalReferences) ? w.pptExternalReferences : null;
  const sourceContract = require('./source-contract.service');
  const refs = sourceContract.resolvePoolReferences(refsForGeneration(mode, dbRefs, payloadRefs), nb.courseMaterials);
  const usableRefs = refs.filter(r => purposeOf(r) !== 'content' || String(r.content || '').trim());
  const verdict = textDraftOnly === true
    ? { ok: true, mode, missing: [], missingLabels: [], error: '' }
    : evaluatePptReferenceGate({ mode, refs: dbRefs ? usableRefs : [] });
  return {
    ...verdict,
    applicable: true,
    courseTheme: rt.resolveReferenceTheme(dbRefs || []),
    defaultMode: tm.defaultPptStyleMode(nb),
    explicit: Boolean(w && w.pptStyleModeExplicit === true),
    refs: textDraftOnly === true ? usableRefs.filter(ref => ref.confirmed === true) : usableRefs,
  };
}

/** 课件模板：库里最近一份课件产物用的模板（目标直达用；拿不到回落调用方给的默认） */
async function persistedPptTemplateKey(db, notebookId, fallback) {
  try {
    const arts = (await db.listArtifacts({ notebookId: Number(notebookId) })) || [];
    const last = arts.filter((a) => a && a.stage === 'ppt' && a.type === 'ppt_outline' && a.status !== 'deleted' && a.content && a.content.templateKey)
      .sort((a, b) => Number(b.id) - Number(a.id))[0];
    return (last && String(last.content.templateKey)) || fallback;
  } catch (_) { return fallback; }
}

module.exports = { GATE_CODE, REF_KINDS, missingRefKinds, confirmedCounts, evaluatePptReferenceGate, refsForGeneration, checkPptReferenceGate, persistedPptTemplateKey };
