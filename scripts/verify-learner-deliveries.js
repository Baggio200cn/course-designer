'use strict';
// Split the presence of the right task, its required deliverables and its rubric.
const path=require('node:path'),root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {align}=require(path.join(root,'src/main/services/lesson-evidence-graph.service'));
const results=[];
function example(id,deliverables,full,grade=true,planned='交回成衣和局部缝合录像'){
 const p={id:'s',title:'面料与针法',objective:'学生独立缝制样衣',disposition:'required',sourceNote:'合成'};
 const l={session:2,minutes:45,activities:[{kind:'practice',minutes:25,pointIds:['s'],evidence:planned,rubric:'走针均匀且针法适合面料'}]};
 const unit={pointIds:['s'],description:'学生根据面料选择针法并独立缝制样衣。',deliverables,
    evaluationCriteria:grade?['走针均匀','针法适合面料']:['走针均匀','材质适宜']};
 const doc={id:7,stage:'homework',type:'homework_set',metadata:{lessonNumber:2},confirmed:true,content:{tasks:[unit]}};
 const args=[{points:[p],lessons:[l]},l,[doc],'v1'],before=JSON.stringify(args);
 const g=align(...args),r=g.fulfilment?.[0],reported=r?.state==='linked';
 const criteria=!!r?.withCriteria?.length;
 const pass=before===JSON.stringify(args)&&g.fulfilment.length===1&&reported&&r.units.length===1&&
   criteria===(full&&grade)&&!!r.deliveryReason===!full&&!!r.criteriaReason===!grade&&
   ((full&&grade)||g.unknown.length>0);
 results.push({id,full,grade,reported,criteria,delivery:r?.deliveryReason,reason:r?.criteriaReason,pass});
}
const garment='每名学员交回自己缝制的样衣';
const both=garment+'和缝制过程录像。';
example('partial-both',garment+'。',false,false);
example('partial-video',garment+'。',false);
example('partial-criterion',both,true,false);
example('complete',both,true);
example('different-medium',garment+'和样衣照片。',false);
example('unrelated-recording',garment+'和陶艺制作录像。',false);
example('teacher-recording',garment+'和教师示范录像。',false);
example('optional-recording',garment+'，缝制过程录像选交。',false);
example('cancelled',garment+'，无需提交缝制过程录像。',false);
example('separate',garment+'，再提交缝制过程视频。',true);
example('option',garment+'。',true,true,'提交成衣或缝制过程视频');
example('alternate-medium',garment+'和样衣照片。',true,true,'提交成衣及样衣照片');
example('video-instead-of-photo',both,false,true,'提交成衣及样衣照片');
example('unrelated-photo',garment+'和手绘花瓶照片。',false,true,'提交成衣及样衣照片');
example('product-alone',garment+'。',true,true,'展示亲手缝制的成衣。');
example('two-required',both,false,true,'提交样衣、缝制过程录像和样衣照片。');
example('all-three',garment+'、缝制过程录像和样衣照片。',true,true,'提交样衣、缝制过程录像和样衣照片。');
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
