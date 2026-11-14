// Merge edits only when the two writers touched different materials. A deletion
// versus an edit is a conflict too; never silently prefer either copy.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(k => !['segments', 'segmentCount', 'chars'].includes(k)).map(k => [k, canonical(value[k])]));
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
export function mergeMaterialDraft(base, local, remote) {
  const lists = [base, local, remote];
  if (lists.some(items => items.some(m => !m?.id) || new Set(items.map(m => String(m.id))).size !== items.length)) {
    return { materials: null, conflicts: ['素材编号缺失或重复，请下载本页副本后重新载入核对'] };
  }
  const [before, ours, theirs] = lists.map(items => new Map(items.map(m => [String(m.id), m])));
  const materials = [], conflicts = [];
  for (const id of new Set([...theirs.keys(), ...ours.keys(), ...before.keys()])) {
    const b = before.get(id), l = ours.get(id), r = theirs.get(id);
    let chosen;
    if (same(l, b)) chosen = r;
    else if (same(r, b) || same(l, r)) chosen = l;
    else { conflicts.push(l?.fileName || r?.fileName || b?.fileName || id); continue; }
    if (chosen) materials.push(chosen);
  }
  return { materials: conflicts.length ? null : materials, conflicts };
}
