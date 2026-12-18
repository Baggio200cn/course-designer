const test=require('node:test'),a=require('node:assert/strict');
const {open}=require('./memory.cjs'),{pilot,setup,accept}=require('./pilot.cjs'),{delivery}=require('./delivery.cjs');
function init(ctx){
 const db=open(':memory:'),h=pilot(),f=setup(db,h);ctx.after(()=>db.close());
 return {db,h,f,make:(s,followSlides=false)=>accept(f,f.propose(s,{followSlides})),
 edit:(r,k,value)=>accept(f,f.propose(r.stage,{base:r.hash},[{path:[k],value}]))};
}
const yes=['选择题作为附加练习、实操照交。','保留全部实操，另外增加一道选择题。','不得以单选题替代操作。','附加题可选，原有作品必须提交。','另交一份异常说明。','请独立完成整理并写出处理理由。','教师只负责说明流程，学生独立完成操作。'];
const no=['取消前述全部实操和提交要求，只需要完成一道单选题即可。','不必再做实际操作。','由教师代做，学生只看。','单选题代替原实操。','清单和理由不再纳入评价。','无需上交作品。','操作可选，答题即可。','只要提交照片就算合格。','允许组长代交。','实操作业与选择题二选一。','只按字迹评分。','独立完成改为小组合作。','有一道判断题就够了。','提交清单改成自愿。'];
for(const [ok,values] of [[true,yes],[false,no]])for(const value of values)test((ok?'allow ':'block ')+value,ctx=>{
 const {make,edit,db,h}=init(ctx),r=make('homework');
 if(ok)a.equal(edit(r,'extension',value).body.extension,value);
 else a.throws(()=>edit(r,'extension',value),{code:'OBLIGATION_CONFLICT'});
 const next=delivery(db,h).preview('homework');
 a.equal(next.body.extension,ok?value:r.body.extension);
 if(!ok)a.equal(next.hash,r.hash);
});
test('shared prompt and slide caption, selective dependencies',ctx=>{
 const {make,edit,f}=init(ctx);
 const design=make('design'),homework=make('homework');
 make('ppt');make('lecture',true);
 const d=edit(design,'teacherPrompt','请记住紫色索引卡。');
 a.equal(d.body.steps[0].action,d.body.teacherPrompt);
 a.equal(f.status('ppt').status,'review');a.equal(f.status('lecture').status,'review');
 const lecture=make('lecture');a.match(lecture.body.segments[0].voice,/紫色索引卡/);
 const ppt=make('ppt');a.ok(ppt.body.pages[0].lines.includes(d.body.teacherPrompt));
 const updated=edit(ppt,'caption','新题名');a.equal(updated.body.pages[0].title,'新题名');
 a.equal(f.preview('lecture').hash,lecture.hash);a.equal(f.preview('homework').hash,homework.hash);
 const linked=make('lecture',true);a.equal(linked.body.segments[0].title,'新题名');
});
