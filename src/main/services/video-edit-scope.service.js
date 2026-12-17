'use strict';
// Model proposals describe a requested change. Derive the upper limit and
// the required coverage independently, including global themes with a focus.
const same=require('node:util').isDeepStrictEqual;
const {resolveEdit}=require('../../shared/teacher-turn-policy');
const {parts}=require('../../shared/teacher-edit-fields');
const name=k=>k==='videoPrompt'?'prompt':k;
function rules(request){
  const text=String(request||'').split('\n已确认的理解：')[0].normalize('NFKC').replace(/\s/g,'')
    .replace(/[「“‘"][^」”’"\n]{1,500}[」”’"]/g,'引文');
  const policy=resolveEdit(text);
  const keep=new Set(policy.protected.map(name));
  const clauses=text.split(/[。；，,;!?！？\n]/);
  const asks=clauses.filter(s=>!(/保留|维持|保持|不动|不改|不变|别动|不要|不得|不许|不调整/.test(s)));
  const changes=new Set(asks.flatMap(parts).map(name).filter(f=>['narration','visual','prompt','title','duration'].includes(f)));
  const all=asks.some(s=>/(?:统一|全部|所有|每个|每一|整片|全片|全套|整节|各镜|逐镜|[一二三四五六七八九十0-9]+(?:个)?镜(?:头)?都).{0,16}(?:画风|画面|视觉|风格|色调|配色)|(?:画风|视觉风格|色调|配色).{0,12}统一/.test(s));
  if(all)changes.add('visual');
  const fieldSet=policy.allowed?.map(name).filter(f=>changes.has(f));
  const selected=new Set(fieldSet?.length?fieldSet:changes);
  const shots=(policy.units||[]).filter(u=>u.kind==='shot');
  const editsVisual=selected.has('visual');
  const preserveVoice=keep.has('narration')||!!selected.size&&!selected.has('narration');
  const preserveTime=keep.has('duration')||!!selected.size&&!selected.has('duration')&&!asks.some(s=>/延长|缩短|加长|拉长|压缩|(?:改为|改成|变成)\d+秒/.test(s));
  const just=shots.length===1?shots[0].n:null;
  function permits(id,field){
    const includes=keys=>!keys?.length||keys.some(k=>name(k)===field||name(k)==='visual'&&field==='prompt');
    if(keep.has(field)||keep.has('visual')&&field==='prompt')return false;
    if((policy.except||[]).some(u=>u.kind==='shot'&&u.n===id&&includes(u.fields)))return false;
    if(selected.size&&!selected.has(field)&&!(field==='prompt'&&editsVisual))return false;
    if(all&&(field==='visual'||field==='prompt'))return true;
    return !shots.length||shots.some(u=>u.n===id&&includes(u.fields));
  }
  return {all,just,shots,selected,permits,preserveTime,preserveVoice,readOnly:policy.readOnly};
}
function validate(request,plan,targets){
  const rule=rules(request);
  if(rule.readOnly)throw Error('本轮只核对，片头稿未改动。');
  if(rule.preserveVoice&&targets.some(t=>t.field==='narration'))throw Error('修改范围包含应保留的口播，原稿未动。');
  if(targets.some(t=>!rule.permits(t.id,t.field)))throw Error('修改范围超出指定镜头或内容，原稿未动。');
  if(rule.all&&!plan.shots.every(s=>targets.some(t=>t.id===s.id&&t.field==='visual')))
    throw Error('画面调整没有覆盖全部镜头，原稿未动。');
  // A prompt can accompany a visual edit but cannot stand in for the edit.
  for(const field of rule.selected){
    if(field==='duration')continue; // Duration is validated by the planning service.
    if(!targets.some(t=>t.field===field))throw Error('本轮没有覆盖要求修改的内容，请核对修改范围。');
  }
  if(!rule.all&&rule.shots.some(s=>!targets.some(t=>t.id===s.n)))
    throw Error('本轮未覆盖指定镜头，请核对修改范围。');
}
function legacy(request,old,next){
  const rule=rules(request);
  if(rule.readOnly)throw Error('本轮只核对，片头稿未改动。');
  const durations=p=>p.storyboard.map(s=>[s.shotNumber,s.duration]);
  if(rule.preserveVoice&&(!same(old.narrationScript,next.narrationScript)||
    !same(old.storyboard.map(x=>x.linkedNarration),next.storyboard.map(x=>x.linkedNarration))))
    throw Error('新方案改动了应保留的口播，未采用。');
  if(rule.preserveTime&&!same(durations(old),durations(next)))throw Error('新方案改动了应保留的时长，未采用。');
  const outside=()=>{throw Error('修改涉及本轮范围之外的镜头或文字，原稿已保留。');};
  const shots=doc=>doc.storyboard.map(s=>Number(s.shotNumber));
  if((rule.selected.size||rule.shots.length)&&!same(shots(old),shots(next)))outside();
  for(const [i,shot] of old.storyboard.entries()){
    const id=Number(shot.shotNumber),updated=next.storyboard[i];
    if(!updated)continue;
    for(const k of new Set([...Object.keys(shot),...Object.keys(updated)])){
      if(same(shot[k],updated[k]))continue;
      const field=k==='linkedNarration'?'narration':k==='duration'?'duration':'visual';
      if(!rule.permits(id,field))outside();
    }
    if(rule.all&&shot.visualDescription===updated.visualDescription)
      throw Error('部分镜头的画面描述没有变动，未确认全片已修改。');
  }
  if(rule.shots.length){
    const strip=p=>(p.jimengPrompts||[]).filter(s=>!rule.permits(Number(s.shotNumber),'prompt'));
    if(!same(strip(old),strip(next)))outside();
    const narration=p=>({...p.narrationScript,body:(p.narrationScript?.body||[]).map((row,i)=>
      rule.permits(Number(p.storyboard[i]?.shotNumber),'narration')?null:row)});
    if(!same(narration(old),narration(next)))outside();
  }
}
module.exports={validate,legacy,rules};
