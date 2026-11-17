'use strict';
/**
 * notebook-slim.service.js — 给渲染层的课程对象「瘦身」（2026-09-08 老师「刷新后延迟严重」）
 *
 * 病根：课程本体把备课空间素材全文揣在身上（一门课 1.1 MB），而页面加载课程上下文的十几个请求里
 * 有 4 个原样把课程本体吐回浏览器（getById / 讲稿 / 课件 / 微课的 stage data），列表页更是每门课都吐——
 * 一次刷新 4–5 MB 出站，ECS 出口带宽一卡，所有小请求跟着排队到 4 秒，老师看到的是「空态 + 长等」。
 * 渲染层没有任何地方读 courseMaterials[].text（备课资料页走 v2:getCourseContext 单独拿全文），
 * 所以这里把 text 剥掉、留 chars，主进程内部调 db.getNotebookById 的路径不受影响。
 */
/** 单条素材瘦身：剥 text（75 万字节）与 segments（预切段落，190 万字节——线上实测比正文还肥），只留计数 */
function slimMaterial(m, { keepText = false } = {}) {
  if (!m || typeof m !== 'object') return m;
  const { text, segments, ...rest } = m;
  const out = { ...rest, chars: typeof text === 'string' ? text.length : (Number(m.chars) || 0), segmentCount: Array.isArray(segments) ? segments.length : (Number(m.segmentCount) || 0) };
  if (keepText) out.text = text; else out.textOmitted = true;
  // 兜底：以后再长出别的大字段（>4KB 的字符串 / 长数组）也不许出主进程——渲染层只认计数
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (k !== 'text' && ((typeof v === 'string' && v.length > 4096) || (Array.isArray(v) && v.length > 64))) { out[k + 'Omitted'] = true; delete out[k]; }
  }
  return out;
}
function slimNotebook(nb) {
  if (!nb || typeof nb !== 'object') return nb;
  const { courseMaterialVersions, ...slimmed } = nb;
  if (Array.isArray(nb.courseMaterials)) slimmed.courseMaterials = nb.courseMaterials.map((m) => slimMaterial(m));
  return slimmed;
}

/** 包 IPC 返回：{ success, data: { notebook } } 或 { success, data: notebook } */
function slimResult(r, { dataIsNotebook = false } = {}) {
  if (!r || !r.success || !r.data) return r;
  if (dataIsNotebook) return { ...r, data: slimNotebook(r.data) };
  if (r.data.notebook) return { ...r, data: { ...r.data, notebook: slimNotebook(r.data.notebook) } };
  return r;
}

module.exports = { slimNotebook, slimMaterial, slimResult };
