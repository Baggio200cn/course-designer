/**
 * ref-purpose.js — 课件参考「用途」的纯规则（2026-09-30 老师线上反馈：9 份课程 md 想当内容素材，
 *   却因素材池里标了「学样式」出现在风格参考候选里，选用后全成了风格参考，内容素材 0，且没法改用途只能删了重来）。
 *
 * 三件事，都只写在这里（PptStage 只调这里，门禁 verify-ppt-reference-gate ⑧ 直接跑这些函数）：
 *   ① poolCandidates：素材池候选——风格页签只列标了「学样式」的；内容页签先列「举例子 / 讲内容」，
 *      再列**未标用途**的（放后面、标注「未标用途」）；
 *   ② usedKey / usedPoolKeys：「✓ 已选用」按 (用途, 文件名) 判——同一份素材可分别作风格参考和内容素材各选一次；
 *   ③ changeRefPurpose：参考改用途（风格参考 ⇄ 内容素材；配图风格是图片，不参与文本互转）——只改 purpose，
 *      内容与确认状态不变；改成风格参考且它已确认时，沿用「风格参考只保留一份」规则把旧的已确认风格参考退回待确认。
 *
 * 纯函数、零依赖、零 AI（服务器闸门 ppt-reference-gate 从库读参考，改用途经 v2:savePptReferences 落库后结论随之变）。
 */

const PURPOSE_TAG_KEYS = ['boundary', 'content', 'example', 'style', 'outcome'];   // 与 MaterialStage / material-library.service 的 PURPOSE_TAGS 同一套键
const TAG_LABEL = { boundary: '定边界', content: '讲内容', example: '举例子', style: '学样式', outcome: '报成效' };
const REF_PURPOSE_LABEL = { style: '风格参考', content: '内容素材', imageStyle: '配图风格' };
const TEXT_PURPOSES = ['style', 'content'];

const purposeOf = (r) => (r && r.purpose) || 'content';   // 没写 purpose 的视为内容素材（与服务器闸门同规则）
const purposeTagsOf = (m) => (Array.isArray(m && m.tags) ? m.tags.filter((t) => PURPOSE_TAG_KEYS.includes(t)) : []);
const tagLabelsOf = (m) => purposeTagsOf(m).map((t) => TAG_LABEL[t] || t);

/** 已选用的键：同一份素材按用途分开算 */
function usedKey(filename, purpose, id, revision) {
  const identity = id != null ? JSON.stringify([String(id), revision || '']) : String(filename || '');
  return `${purpose || 'content'}|${identity}`;
}
function usedPoolKeys(refs) {
  return new Set((Array.isArray(refs) ? refs : []).filter((r) => r && r.kind === 'pool').map((r) => usedKey(r.filename, purposeOf(r), r.materialId, r.materialRevision)));
}

/**
 * 素材池候选。
 * @returns {Array<{ m, untagged: boolean, tagLabels: string[] }>} 对口的在前，未标用途的在后（仅内容页签有）
 */
function poolCandidates(materials, refTab) {
  const list = Array.isArray(materials) ? materials.filter((m) => m && typeof m === 'object' && !m.materialIntakeReview?.excluded) : [];
  if (refTab === 'imageStyle') return [];   // 素材池只存文本，配图风格走图片上传
  const want = refTab === 'style' ? ['style'] : ['example', 'content'];
  const hit = []; const untagged = [];
  for (const m of list) {
    const tags = purposeTagsOf(m);
    const row = { m, untagged: tags.length === 0, tagLabels: tags.map((t) => TAG_LABEL[t] || t) };
    if (tags.some((t) => want.includes(t))) hit.push(row);
    else if (refTab !== 'style' && tags.length === 0) untagged.push(row);
  }
  return hit.concat(untagged);
}

/** 两条参考是不是同一份来源（改用途前查重：目标用途里已有同一份就不再造第二条） */
function sameSource(a, b) {
  if (!a || !b || a === b) return false;
  if (String(a.kind || '') !== String(b.kind || '')) return false;
  if (a.materialId != null || b.materialId != null) return a.materialId != null && b.materialId != null && String(a.materialId) === String(b.materialId) && a.materialRevision === b.materialRevision;
  if (a.kind === 'text' || !(a.filename || a.sourceUrl)) return false;   // 粘贴文本没有来源名，不判重
  return String(a.filename || '') === String(b.filename || '') && String(a.sourceUrl || '') === String(b.sourceUrl || '');
}

/**
 * 参考改用途。
 * @param {Array} refs         当前参考清单
 * @param {(r, i) => boolean} pred  选中要改的那一条
 * @param {'style'|'content'} to
 * @returns {{ ok: boolean, refs: Array, note: string, demoted: string[] }}  ok=false 时 refs 原样返回，note 是给老师的原因
 */
function changeRefPurpose(refs, pred, to) {
  const list = Array.isArray(refs) ? refs : [];
  const idx = list.findIndex((r, i) => pred(r, i));
  const r = idx >= 0 ? list[idx] : null;
  const name = (r && (r.filename || r.sourceUrl)) || '粘贴文本';
  if (!r) return { ok: false, refs: list, note: '没找到这条参考（可能刚被删除）', demoted: [] };
  const from = purposeOf(r);
  if (!TEXT_PURPOSES.includes(to) || !TEXT_PURPOSES.includes(from) || r.kind === 'image') {
    return { ok: false, refs: list, note: '只有文字类参考能在「风格参考 / 内容素材」之间改用途（配图风格是图片，不参与互转）', demoted: [] };
  }
  if (from === to) return { ok: false, refs: list, note: `「${name}」已经是${REF_PURPOSE_LABEL[to]}`, demoted: [] };
  if (r.status === 'analyzing') return { ok: false, refs: list, note: `「${name}」还在解读中，解读完再改用途`, demoted: [] };
  if (list.some((x, i) => i !== idx && purposeOf(x) === to && sameSource(x, r))) {
    return { ok: false, refs: list, note: `「${name}」已经有一条${REF_PURPOSE_LABEL[to]}了——不用再改，删掉这一条即可`, demoted: [] };
  }
  const demoted = [];
  const next = list.map((x, i) => {
    if (i === idx) return { ...x, purpose: to };   // 只改用途：内容 / 解读 / 确认状态一律不动
    // 风格参考只保留一份（与「确认为正式参考」同规则）：已确认的改成风格参考 → 旧的已确认风格参考退回待确认
    if (to === 'style' && r.confirmed && x && x.confirmed && purposeOf(x) === 'style') {
      demoted.push(x.filename || x.sourceUrl || '粘贴文本');
      return { ...x, confirmed: false, status: 'analyzed' };
    }
    return x;
  });
  const note = `已把「${name}」从${REF_PURPOSE_LABEL[from]}改为${REF_PURPOSE_LABEL[to]}`
    + (r.confirmed ? '（仍是已确认，内容不变，生成时按新用途注入）' : '（仍待确认）')
    + `——切到「${REF_PURPOSE_LABEL[to]}」页签可见。`
    + (demoted.length ? `风格参考只保留一份：原来的「${demoted.join('、')}」已退回待确认。` : '')
    + '解读是按原用途写的，想按新用途重写可点「✎ 重新编辑」。';
  return { ok: true, refs: next, note, demoted };
}

export { PURPOSE_TAG_KEYS, TAG_LABEL, REF_PURPOSE_LABEL, purposeOf, purposeTagsOf, tagLabelsOf, usedKey, usedPoolKeys, poolCandidates, sameSource, changeRefPurpose };
