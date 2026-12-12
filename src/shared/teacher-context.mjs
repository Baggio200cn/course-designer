// Preserve short drafts verbatim. For a long draft, carry labelled excerpts into the existing model call.
export function focusContext(value, request, history = '', limit = 20000, stage = '') {
  const raw = typeof value === 'string' ? value : JSON.stringify(value) || '';
  if (raw.length <= limit) return raw;
  function terms(input) {
    const words = String(input).toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]+/g) || [];
    return [...new Set(words.flatMap(w => /[\u3400-\u9fff]/.test(w) && w.length > 2
      ? Array.from({length:w.length-1}, (_,i)=>w.slice(i,i+2)) : [w]))];
  }
  const current = terms(request), prior = terms(history.slice(-1200));
  const locations = text => [...text.matchAll(/第\s*\d+\s*(?:项作业|题|节|页|镜)|\bP\d+\b/gi)]
    .map(m => m[0].replace(/\s/g,'').replace(/^p(\d+)$/i,'第$1页'));
  const requestedLocations = locations(request);
  const anchors = requestedLocations.length ? requestedLocations : locations(history.slice(-1200));
  const blocks = [];
  function visit(item, path) {
    if (item == null) return;
    if (Array.isArray(item)) {
      const unit = /questions$/.test(path) || (path==='正文' && stage==='quiz') ? '题' :
        /assignments$/.test(path) || (path==='正文' && stage==='homework') ? '项作业' : '项';
      item.forEach((v,i)=>visit(v, path+' 第'+(i+1)+unit));
      return;
    }
    if (typeof item === 'object') {
      const labels = [item.pageNumber && '第'+item.pageNumber+'页', item.lessonNumber && '第'+item.lessonNumber+'节',
        Array.isArray(item.path) && item.path.join('/'), typeof item.title==='string' && item.title.slice(0,80)].filter(Boolean);
      for (const [field,v] of Object.entries(item)) visit(v, [path,...labels,field].join(' '));
      return;
    }
    const str = String(item);
    for (let i=0;i<str.length;i+=600) {
      const body=str.slice(i,i+600);
      const hay=(path+' '+body).toLowerCase();
      const hits=words=>words.reduce((count,term)=>count+Number(hay.includes(term)),0);
      blocks.push({order:blocks.length,score:3*hits(current)+hits(prior)+40*anchors.filter(a=>hay.includes(a)).length,text:path+' ['+(i+1)+'] '+body});
    }
  }
  visit(value,'正文');
  const header='当前稿件节选（仅覆盖列出的位置）\n';
  const chosen=[];
  let left=limit-header.length;
  for(const block of blocks.sort((a,b)=>b.score-a.score || a.order-b.order)){
    if(block.text.length+1>left)continue;
    chosen.push(block);left-=block.text.length+1;
  }
  return header+chosen.sort((a,b)=>a.order-b.order).map(b=>b.text).join('\n');
}
