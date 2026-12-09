'use strict';
// Column-oriented comparison data from older lesson drafts can describe a native table.
module.exports = function slideTable(page) {
  if (page.layoutType !== 'table' || page.teacherLayout || page.extraIllustration) return null;
  const d = page.diagram;
  if (d?.diagramType !== 'compare' || page.imagePath || page.imageUrl || page.cutoutImagePath) return null;
  const columns = d.columns;
  const count = columns?.[0]?.points?.length;
  if (!Array.isArray(columns) || columns.length < 2 || !count || !columns.every(c =>
    typeof c?.header === 'string' && c.header.trim() && Array.isArray(c.points) && c.points.length === count &&
    c.points.every(v => typeof v === 'string' && v.trim()))) return null;
  return {headers:columns.map(c=>c.header), rows:Array.from({length:count},(_,i)=>columns.map(c=>c.points[i]))};
};
