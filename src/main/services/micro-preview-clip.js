'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
function describe(state) {
  const proposal=state.session?.content?.proposal;
  const current=proposal?.sourceVersion===state.sourceVersion && proposal.targetVersion===state.targetVersion && !proposal.appliedArtifactId ? proposal.plan : null;
  const saved=state.target?.content?._introPackage;
  const plan=current || (!state.target?.dirty && saved?.sourceVersion===state.sourceVersion ? saved : null);
  if (!plan?.shots?.length) return null;
  const parts=[[0,8],[8,15]].map(([start,end])=>{
    const lines=['教学片头示意。使用虚构场景与匿名人物，不模仿具体教师，不生成数字、字幕或课件文字。'];
    let at=0;
    for(const shot of plan.shots) {
      const until=at+shot.seconds, overlap=Math.min(until,end)-Math.max(at,start);
      if(overlap>0) lines.push('镜头'+shot.id+'（本段'+overlap+'秒）：'+shot.visual+(shot.prompt?'。'+shot.prompt:''));
      at=until;
      if(at>=end) break;
    }
    return lines.join('\n');
  });
  const prompt=parts.map((part,i)=>(i?'第2段 7秒':'第1段 8秒')+'\n'+part).join('\n\n');
  const key=crypto.createHash('sha256').update(JSON.stringify([state.notebookId,state.lessonNumber,state.sourceVersion,prompt])).digest('hex');
  return {key,prompt,parts,videoPath:state.clip?.content?.key===key ? state.clip.content.videoPath : null};
}
async function generate({db,app,videoGeneratorService},p) {
  const planner=require('./micro-planner.service');
  const state=await planner.read(db,p), info=describe(state);
  if(!info || info.key!==p.previewKey) throw Error('请刷新本节并核对当前提示词，再开始制作。');
  if(p.approvedCharge!==true) throw Error('生成前需要老师确认计费。');
  if(info.videoPath) return {videoPath:info.videoPath,reused:true};
  const model=await db.getApiKey('moma_model_video');
  if(await require('../api/provider-selection').selectedProvider(db)!=='moma' || !await db.getApiKey('moma') || !model) throw Error('请先在本账号启用 MoMA 并配置视频模型。');
  if(/seedance[^a-z]*2[._-]?5/i.test(model)) throw Error('本账号仍配置 Seedance 2.5。请在设置中选择已开通的 Seedance 2.0 后再制作。');
  if(model!==p.expectedVideoModel) throw Error('视频模型配置已经变化，请重新核对后确认计费。');
  const dir=path.join(app.getPath('userData'),'generated-videos'); fs.mkdirSync(dir,{recursive:true});
  const receipt=path.join(dir,'micro-preview-'+info.key+'.json');
  try { fs.writeFileSync(receipt,JSON.stringify({state:'submitted',at:new Date().toISOString()}),{flag:'wx',mode:0o600}); }
  catch(e) {
    if(e.code!=='EEXIST') throw e;
    const prior=JSON.parse(fs.readFileSync(receipt,'utf8'));
    if(prior.videoPath && fs.existsSync(prior.videoPath)) return {videoPath:prior.videoPath,reused:true};
    throw Error('这份提示词已有提交记录，请在过程栏核对运行单，避免重复计费。');
  }
  let result;
  try { result=await videoGeneratorService.generateVideo({prompt:info.prompt,notebookId:state.notebookId,durationSec:15,withBgm:false,onlyProvider:'moma',expectedVideoModel:model,previewPrompts:info.parts}); }
  catch (error) {
    // A timeout or a later segment can still cost money; keep its exclusive marker.
    // Only an explicit refusal of the FIRST create, with no accepted task, may be retried by the teacher.
    if (error.momaFirstCreateRejected === true) {
      fs.renameSync(receipt, receipt + '.refused-' + crypto.randomUUID());
      error.message += ' 核实可用券额后，可在原稿上重新确认计费。';
    }
    throw error;
  }
  fs.writeFileSync(receipt,JSON.stringify({state:'completed',videoPath:result.videoPath}));
  await db.createArtifact({notebookId:state.notebookId,type:'micro_planner_clip',stage:'video',title:'第'+state.lessonNumber+'节 · 15秒AI示意视频',status:'draft',confirmed:false,metadata:{lessonNumber:state.lessonNumber},content:{key:info.key,videoPath:result.videoPath,resourceId:result.resourceId}});
  return result;
}
module.exports={describe,generate};
