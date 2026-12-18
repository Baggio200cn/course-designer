'use strict';

function videoUrl(value) {
  try {
    const url = new URL(value);
    return /\.(?:mp4|mov|webm|m3u8)(?:$|\/)/i.test(url.pathname) || /\/(?:video|videos|shipin|shipaishipin)\//i.test(url.pathname) ||
      (/(^|\.)cneb\.gov\.cn$/i.test(url.hostname) && /\/(?:kepudonghua|shipaishipin|kepushipin)\/|\/VIDE\d/i.test(url.pathname)) ||
      /^(?:www\.|m\.)?(?:youtube\.com|youtu\.be|bilibili\.com|v\.qq\.com|haokan\.baidu\.com)$/i.test(url.hostname);
  } catch (_) { return false; }
}

function nonTextUrl(value) {
  if (videoUrl(value)) return true;
  try {
    const url = new URL(value);
    return /(^|\.)cneb\.gov\.cn$/i.test(url.hostname) && /\/shushuoyingji\//i.test(url.pathname);
  } catch (_) { return false; }
}

function evidenceKind(source) {
  if (videoUrl(source?.url || source?.sourceUrl)) return 'video-page';
  if (nonTextUrl(source?.url || source?.sourceUrl)) return 'image-page';
  if (!source?.excerpt) return 'none';
  const excerpt = source.excerpt.trim();
  const footer = /(国家应急广播网版权所有|未经书面授权禁止使用|授权联系电话|网上传播视听节目许可证号|京ICP备)/u.exec(excerpt);
  if (footer && /科普动画|实拍视频|科普视频/u.test(excerpt.slice(0, footer.index)) &&
      footer.index <= 110 && !/[。！？；]/u.test(excerpt.slice(0, footer.index))) return 'video-page';
  if (footer && !/[。！？；]/u.test(excerpt.slice(0, footer.index)) && excerpt.slice(0,footer.index).trim().length < 120) return 'none';
  if (source.scopeOnly || /^编号\s*[:：]\s*[A-Z]\d{2}\s*[;；].{0,50}课程名称/u.test(excerpt)) return 'catalog';
  return 'excerpt';
}

const evidenceLabels = Object.freeze({
  'video-page': '视频正文未读取 · 当前只有标题与版权信息',
  'image-page': '图解正文未读取 · 需要可核对的文字资料',
  catalog: '目录只说明选题与适用学段',
  excerpt: '已有文字片段 · 需核对能否支撑本知识点',
  none: '教学依据待补充',
});

// Recreate both views from the same lesson snapshot. Never join by display order.
function lessonMaps(points,activities){
  const known=new Map(points.map(p=>[p.id,p]));
  const links=new Map(),missing=new Set(),skills=[];
  const taskKinds=new Set(['practice','review']);
  activities.forEach((a,index)=>{
    const ids=[...new Set(a.pointIds||[])];
    for(const id of ids){
      if(!known.has(id)){missing.add(id);continue;}
      if(!links.has(id))links.set(id,[]);
      links.get(id).push(index+1);
    }
    if(!taskKinds.has(a.kind))return;
    const goals=ids.map(id=>known.get(id)?.objective||'目标待核');
    const standards=[a.rubric,a.criteria,a.experiment?.acceptance].filter(Boolean);
    const criteria=standards.filter(v=>typeof v==='string'&&v.trim());
    skills.push({order:index+1,goals,work:a.evidence||'',criteria,
      structured:standards.some(v=>typeof v==='object'&&Object.keys(v).length>0)});
  });
  const knowledge=points.map(p=>({title:p.title,required:p.disposition==='required',
    prerequisites:(p.prerequisiteIds||[]).map(id=>known.get(id)?.title||'跨节或缺失，回整课核对'),
    orders:links.get(p.id)||[],evaluated:activities.some(a=>taskKinds.has(a.kind)&&a.pointIds?.includes(p.id))}));
  return {knowledge,skills,unresolved:missing.size};
}

module.exports = { lessonMaps, evidenceKind, evidenceLabels, videoUrl, nonTextUrl };
