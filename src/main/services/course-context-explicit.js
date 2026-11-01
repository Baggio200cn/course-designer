'use strict';

// Only literal, unambiguous declarations in a course standard. Never infer totals
// from chapter sums, parse hypothetical examples, or override a contradictory value.
function reconcileExplicit(parsed, material) {
  if (material?.kind !== '课程标准') return parsed;
  const text = String(material.text || '');
  const totals = [...text.matchAll(/(?:^|[\n。；;])\s*总学时\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:学时)?\s*(?=[。；;\n]|$)/g)].map(m=>Number(m[1]));
  const unique = [...new Set(totals)];
  const result = { ...parsed };
  if (unique.length === 1 && unique[0] > 0) {
    if (result.totalHours != null && result.totalHours !== '' && Number(result.totalHours) !== unique[0]) throw new Error('总学时抽取与课程标准明文不一致，请核对原文');
    result.totalHours = unique[0];
  }
  const literal = [...text.matchAll(/(?:^|[\n。；;])\s*第([一二三四五六七八九十百零〇两\d]+)章\s*[:：]\s*([^\n。；;，,]{1,100})\s*[，,]\s*(\d+(?:\.\d+)?)\s*学时\s*(?=[。；;\n]|$)/g)];
  const uniqueNos = new Set(literal.map(m=>m[1]));
  const original = Array.isArray(result.chapters) ? result.chapters : [];
  // Only reconstruct when every returned chapter belongs to this explicit list.
  if (literal.length && uniqueNos.size === literal.length && original.every(c=>literal.some(m=>m[2].trim()===String(c.title||'').trim()))) {
    result.chapters = literal.map(m=>{
      const old=original.find(c=>String(c.title||'').trim()===m[2].trim());
      if (old?.hours != null && old.hours !== '' && Number(old.hours)!==Number(m[3])) throw new Error('章节学时抽取与课程标准明文不一致，请核对原文');
      return {...old,no:m[1],title:m[2].trim(),hours:Number(m[3]),practiceItems:old?.practiceItems||[],
        _evidence:{sourceKind:material.kind,quote:m[0].trim(),confidence:'high'}};
    });
  }
  // Drop only missing-value questions actually resolved by literal evidence.
  result.unresolved=(Array.isArray(result.unresolved)?result.unresolved:[]).filter(u=>{
    if(u.field==='totalHours' && unique.length===1)return false;
    const m=String(u.field||'').match(/^chapters\[(\d+)\]\.(title|hours)$/);
    return !(m && result.chapters!==original && result.chapters?.[Number(m[1])]?.[m[2]] != null);
  });
  return result;
}
module.exports={reconcileExplicit};
