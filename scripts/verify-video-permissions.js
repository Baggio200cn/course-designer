'use strict';
const path=require('node:path');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {validate,legacy}=require(path.join(root,'src/main/services/video-edit-scope.service'));
const plan={shots:Array.from({length:6},(_,i)=>({id:i+1,method:'ai',narration:'原文',visual:'完整画面',seconds:10}))};
const v=n=>({id:n,field:'visual'}),narr=n=>({id:n,field:'narration'}),pr=n=>({id:n,field:'prompt'});
const all=plan.shots.map(s=>v(s.id)),results=[];
const global='统一六个镜头的画风，重点调整第四镜的特写，保留口播与时长。';
const text='只修改第四个镜头的口播，画面不变。';
const local='只改第4镜的画面，其他镜头、口播和时长保持原样。';
const test=(id,expected,fn)=>{
 let allowed=true,reason;
 try{fn();}catch(e){allowed=false;reason=e.message;}
 results.push({id,expected,allowed,reason,pass:expected===allowed});
};
for(const [id,instruction,targets,expected] of [
 ['all-visual',global,all,true],
 ['all-visual-prompts',global,[...all,...all.map(t=>pr(t.id))],true],
 ['only-focus',global,[v(4)],false],
 ['add-voice',global,[...all,narr(4)],false],
 ['wrong-field',global,all.map(t=>pr(t.id)),false],
 ['extra-title',global,[...all,{id:0,field:'title'}],false],
 ['voice-allowed',text,[narr(4)],true],
 ['wrong-shot',text,[narr(3)],false],
 ['voice-extra',text,[narr(4),v(4)],false],
 ['voice-review',text,[{id:4,field:'review'}],false],
 ['sentence-local',local,[v(4)],true],
 ['sentence-elsewhere',local,[v(1)],false],
 ['sentence-substitute',local,[pr(4)],false],
 ['written-fourth','第４镜只调整旁白，画面暂时不要改。',[narr(4)],true],
 ['written-fourth-else','第４镜只调整旁白，画面暂时不要改。',[narr(2)],false],
 ['visual-single','只调整第二镜画面，保留原口播。',[v(2)],true],
 ['allow-only-prompt','只改第3镜的提示词。',[pr(3)],true],
 ['no-prompt-overreach','只改第3镜的提示词。',[v(3)],false],
 ['wrong-part','仅修改第1镜的旁白。',[v(1)],false],
 ['proper-title','只修改标题，不动正文。',[{id:0,field:'title'}],true],
 ['read','先不要修改，解释一下原因。',[v(2)],false],
 ['balanced-voice','请润色口播，画面先别动。',[narr(1),narr(3)],true],
 ['mixed-explicit','调整第2镜画面和口播。',[v(2),narr(2)],true]
])test(id,expected,()=>validate(instruction,plan,targets));
const old={storyboard:plan.shots.map(({id,seconds,visual,narration})=>({shotNumber:id,duration:seconds,visualDescription:visual,linkedNarration:narration})),
 narrationScript:{body:plan.shots.map(s=>({narration:s.narration}))},jimengPrompts:plan.shots.map(s=>({shotNumber:s.id,prompt:'图示'}))};
for(const [id,instruction,fn,expected] of [
 ['one',local,t=>t.storyboard[3].visualDescription='新画面',true],
 ['legacy-cross',local,t=>t.storyboard[4].visualDescription='新画面',false],
 ['legacy-linked',local,t=>t.storyboard[3].linkedNarration='无关',false],
 ['legacy-narration',local,t=>t.narrationScript.body[3].narration='替换口播',false],
 ['voice-only',text,t=>t.narrationScript.body[3].narration='替换口播',true],
 ['voice-other',text,t=>t.narrationScript.body[1].narration='替换口播',false],
 ['voice-visual',text,t=>t.storyboard[3].visualDescription='改画面',false],
 ['voice-duration',text,t=>t.storyboard[3].duration=14,false],
 ['legacy-partial',global,t=>t.storyboard[3].visualDescription='改画面',false],
 ['legacy-complete',global,t=>t.storyboard.forEach(s=>s.visualDescription='改画面'),true]
])test(id,expected,()=>{const next=structuredClone(old);fn(next);legacy(instruction,old,next);});
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
