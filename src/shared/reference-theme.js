'use strict';
// Course styling has one source: the teacher-confirmed reference. No preset palette.
const COLOR = /^#[0-9a-f]{6}$/i;
const clean = (x, n = 300) => String(x || '').trim().slice(0, n);
function normalizeTheme(value) {
  if (!value || typeof value !== 'object') return null;
  const t = {};
  for (const k of ['background', 'textColor', 'accentColor']) t[k] = COLOR.test(value[k]) ? value[k].toUpperCase() : '';
  for (const k of ['titleFont', 'bodyFont', 'density', 'layout', 'imageStyle']) t[k] = clean(value[k]);
  t.marginPercent = Number.isFinite(Number(value.marginPercent)) ? Number(value.marginPercent) : 0;
  t.contentLayout = ['side-by-side', 'stacked'].includes(value.contentLayout) ? value.contentLayout : '';
  return t;
}
function themeErrors(value) {
  const t = normalizeTheme(value);
  if (!t) return ['尚未确认课程视觉主题'];
  const errors = [];
  for (const [k, label] of Object.entries({ background: '背景色', textColor: '文字色', accentColor: '强调色', titleFont: '标题字体', bodyFont: '正文字体', density: '文字密度', layout: '排版规则' })) if (!t[k]) errors.push(`缺少${label}`);
  for (const k of ['titleFont', 'bodyFont']) if (t[k] && (t[k].length > 60 || /[，。；：、\n]|建议|推荐|确认|近似/.test(t[k]))) errors.push(`${k === 'titleFont' ? '标题' : '正文'}字体请填写单个字体名称，建议与不确定性请写在解读说明中`);
  if (t.marginPercent < 3 || t.marginPercent > 15) errors.push('页面留白须为 3%–15%');
  if (!t.contentLayout) errors.push('请选择图文排列方式');
  if (t.background && t.background === t.textColor) errors.push('背景与文字不能同色');
  return errors;
}
function fingerprint(value) {
  let h = 2166136261;
  for (const c of JSON.stringify(value)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
}
function resolveReferenceTheme(refs) {
  const ref = (Array.isArray(refs) ? refs : []).find(r => r && r.purpose === 'style' && r.confirmed === true);
  if (!ref || themeErrors(ref.courseTheme).length) return null;
  const theme = normalizeTheme(ref.courseTheme);
  return { ...theme, sourceId: clean(ref._rid), sourceName: clean(ref.filename || ref.name || ref.sourceUrl || '老师填写的风格参考'), fingerprint: fingerprint({ theme, digest: ref.digest || '' }), confirmed: true };
}
function requireTheme(theme) {
  const errors = themeErrors(theme);
  if (errors.length || theme?.confirmed !== true) throw new Error('课程视觉主题未确认：请到「课程 → 课件参考」核对颜色、字体、留白和排版后确认；系统不再套用默认模板。' + errors.join('；'));
  return theme;
}
function templateFromTheme(theme) {
  if (!theme || themeErrors(theme).length || theme.confirmed !== true) return null;
  return { ...theme, key: 'reference', name: theme.sourceName, variant: 'reference', heroBackground: theme.background, paperBackground: theme.background, ruleColor: theme.accentColor, mutedColor: theme.textColor, accentColorName: theme.accentColor, primaryColor: theme.accentColor, titleFont: theme.titleFont, bodyFont: theme.bodyFont, imageStyle: theme.imageStyle, courseTheme: theme };
}
function templateFromRefs(refs) { return templateFromTheme(resolveReferenceTheme(refs)); }
function exportStyle(theme) {
  requireTheme(theme);
  const hex = v => v.slice(1);
  return { bg: hex(theme.background), title: hex(theme.textColor), accent: hex(theme.accentColor), accentLight: hex(theme.background), gradientEnd: hex(theme.background), decorColor: hex(theme.accentColor), panel: hex(theme.background), sub: hex(theme.textColor), titleFont: theme.titleFont, bodyFont: theme.bodyFont };
}
module.exports = { normalizeTheme, themeErrors, fingerprint, resolveReferenceTheme, requireTheme, templateFromTheme, templateFromRefs, exportStyle };
