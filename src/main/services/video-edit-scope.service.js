'use strict';
// Validate what the teacher asked to preserve independently of the model's edit list.
const same=require('node:util').isDeepStrictEqual;
function rules(request){
  const text=String(request||'').split('\n已确认的理解：')[0].replace(/\s/g,'');
  const keep=n=>text.split(/[。；]/).some(s=>new RegExp('(?:保留|保持|不动|不改|不变更|别动|不要修改|不得改动)[^。；，]{0,14}(?:'+n+')|(?:'+n+')[^。；，]{0,12}(?:保持不变|不变|维持原样|不动|不要改)').test(s));
  const all=/(?:统一|全部|所有|每个|整片|全片|全套|整节|所有镜头|[一二三四五六七八九十0-9]+(?:个)?镜(?:头)?都).{0,16}(?:画风|画面|视觉|风格|色调|配色)|(?:画风|视觉风格|色调|配色).{0,12}统一/.test(text);
  const just=text.match(/(?:只|仅)(?:改|动|调整|修改|重做|替换|改动)?第(\d+)(?:个)?镜/);
  const visuals=/(?:画面|画风|视觉|镜头风格|色调|配色|特写|分镜图)/.test(text)&&!/(?:口播|解说|旁白)(?:改为|改成|调整)|(?:调整|修改|重写|改动)(?:所有|每个)?(?:口播|解说|旁白)/.test(text);
  return {all,just:just&&Number(just[1]),preserveVoice:keep('口播|旁白|解说')||visuals,
    preserveTime:keep('时长|时间|秒数')||visuals&&!/(?:改为|改成|变成|延长|缩短|加长|拉长|压缩|调整时长)/.test(text)};
}
function validate(request,plan,targets){
  const {all,just,preserveVoice}=rules(request);
  if(preserveVoice&&targets.some(t=>t.field==='narration'))throw Error('修改范围包含应保留的口播，原稿未动。');
  if(just&&!all&&targets.some(t=>t.id!==just))throw Error('修改范围超出指定镜头，原稿未动。');
  if(all&&!plan.shots.every(s=>targets.some(t=>t.id===s.id&&['visual','prompt'].includes(t.field))))
    throw Error('画面调整没有覆盖全部镜头，原稿未动。');
}
function legacy(request,old,next){
  const {just,all,preserveVoice,preserveTime}=rules(request);
  const durations=p=>p.storyboard.map(s=>[s.shotNumber,s.duration]);
  if(preserveVoice&&!same(old.narrationScript,next.narrationScript))throw Error('新方案改动了应保留的口播，未采用。');
  if(preserveTime&&!same(durations(old),durations(next)))throw Error('新方案改动了应保留的时长，未采用。');
  if(just&&!all)for(const key of ['storyboard','jimengPrompts']){
    const others=p=>(p[key]||[]).filter(s=>Number(s.shotNumber)!==just);
    if(!same(others(old),others(next)))throw Error('新方案涉及其他镜头，未采用。');
  }
}
module.exports={validate,legacy,rules};
