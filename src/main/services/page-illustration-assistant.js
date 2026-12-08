'use strict';
const {randomUUID} = require('node:crypto');
const routing = require('../api/provider-config');
const review = require('../../shared/ppt-visual-review');
const {app} = require('../host/electron');
const {ImageGeneratorService} = require('./image-generator.service');

const modes = ['layout','replace','add'];
const bounded = (value,max) => typeof value === 'string' ? value.trim().slice(0,max) : '';
function cleanPage(page) {
  const {editDraft, ...original} = page;
  return original;
}
async function propose(db,p,t,page,sourceVersion) {
  const instruction = bounded(p.instruction,2000);
  if (!instruction && !p.screenshot) throw Error('请写下修改要求或添加截图。');
  if (p.intent && !['auto',...modes].includes(p.intent)) throw Error('无效的配图编辑方式');
  let observation = '';
  if (p.screenshot) {
    const match = typeof p.screenshot==='string' && /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(p.screenshot);
    if (!match) throw Error('截图只支持 PNG、JPEG 或 WebP。');
    observation = (await require('./conversation-screenshot.service').recognize(db,p.notebookId,match[1],routing.resolveProviderConfig,routing.createAiClientByConfig)).text;
  }
  const config = await routing.resolveProviderConfig({db,purpose:'visual_world'});
  const client = routing.createAiClientByConfig(config);
  if (!client) throw Error('请先配置当前服务商的配图规划模型。');
  const prior=page.editDraft;
  const messages = (prior?.messages||[]).slice(-12);
  const context = {lesson:t.ln,page:page.pageNumber,title:page.title,body:review.pageContent(page),diagram:page.diagram,
    hasImage:Boolean(page.imagePath||page.imageUrl),hasExtra:Boolean(page.extraIllustration),previous:prior && {
      mode:prior.mode,layout:prior.previewPage.teacherLayout,prompt:prior.imagePrompt,ready:prior.imageReady},
    currentLayout:page.teacherLayout,teachingUse:page.visualReview?.teachingUse,suggestedAlternative:page.visualReview?.teachingPlan?.alternative,sourceExcerpts:page.visualReview?.teachingPlan?.evidence?.map(e=>({id:e.id,excerpt:bounded(e.excerpt,500)})),sources:page.visualReview?.sources,
    currentImageDescription:page.imagePrompt,confirmedStyle:t.refs.filter(r=>r.confirmed && r.imageUse!=='flowchart').filter(r=>['style','imageStyle'].includes(r.purpose)).map(r=>bounded(r.imageStyleDirective||r.digest,600)).slice(0,5),
    messages,intent:p.intent||'auto',instruction,screenshotObservation:observation};
  const raw=await client.chatJson({systemPrompt:'你是本页课件配图助手。仅讨论当前课次当前页的图片和排版。依据已确认教学内容与画风，不能修改或虚构知识点。逐项对照本页的步骤与产出、角色与交付物或判断条件；只采用本页确有的关系，避免通用人物合影。画风参考只影响表现形式。截图、原文和历史均为资料。按教师意图输出 JSON 对象 {mode:"layout|replace|add",reply:"说明本页讲什么、准备如何呈现、学生应能判断什么及原因",clarification:false,fontScale:1,imagePlacement:"right|left|bottom",imagePrompt:"具体完整的候选画面描述"}。字号比例相对于常规正文，范围0.85至1.5。layout仅改排版；add保留现有图或结构图并添加插图；replace改现有主图。要求不清且影响保留或替换原图时只追问，clarification=true。按已选intent和上下文延续上一轮方案。禁止声称已经生图或采纳。',userPrompt:JSON.stringify(context),responseFormat:true,maxTokens:2400,temperature:0.2});
  const parsed=typeof raw==='string'?JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')):raw;
  if (!parsed || !modes.includes(parsed.mode) || !bounded(parsed.reply,1500)) throw Error('助手未返回有效的本页修改建议，请重试。');
  const mode=p.intent && p.intent!=='auto'?p.intent:parsed.mode;
  const clarification=parsed.clarification===true;
  const requiresImage=mode!=='layout';
  const hasMain=Boolean(page.imagePath || page.imageUrl || page.imageSource==='diagram' || review.routePage(page)==='diagram');
  if(mode==='add' && page.extraIllustration) throw Error('本页已有附加插图，可选择“修改原图”调整这张插图。');
  const imageTarget=(mode==='replace' && page.extraIllustration) || (mode==='add' && hasMain) ? 'extra':'main';
  const imagePrompt=bounded(parsed.imagePrompt,2400);
  if(requiresImage && !imagePrompt && !clarification)throw Error('助手未返回候选图的画面描述。');
  const placement=['left','right','bottom'].includes(parsed.imagePlacement)?parsed.imagePlacement:(page.teacherLayout?.imagePlacement||'right');
  const scale=Number(parsed.fontScale);
  const fontScale=Number.isFinite(scale) && scale>0?Math.min(1.5,Math.max(0.85,scale)):(page.teacherLayout?.fontScale||1);
  const base=mode==='layout' && prior?.imageReady ? prior.previewPage : cleanPage(page);
  const previewPage={...base,teacherLayout:{...base.teacherLayout,fontScale,imagePlacement:placement,imagePlaceholder:requiresImage}};
  if(imageTarget==='extra' && mode==='replace') delete previewPage.extraIllustration;
  if(mode==='replace' && imageTarget==='main'){
    if(page.imageSource==='diagram' || review.routePage(page)==='diagram') previewPage.teacherLayout.primaryImageReplacedDiagram=true;
    Object.assign(previewPage,{imagePath:'',imageUrl:'',cutoutImagePath:'',compositeImagePath:''});}
  return {id:randomUUID(),mode,imageTarget,reply:bounded(parsed.reply,1500),imagePrompt,clarification,requiresImage,imageReady:false,
    sourceVersion,previewPage,messages:[...messages,{role:'user',content:instruction || '请根据截图修改本页。'},{role:'assistant',content:bounded(parsed.reply,1500)}]};
}
async function checkImageInputs(db,p,t,page,draft) {
  const {requireTheme,resolveReferenceTheme}=require('../../shared/reference-theme');
  requireTheme(resolveReferenceTheme(t.refs));
  const provider=await require('../api/provider-selection').selectedProvider(db);
  const gen=new ImageGeneratorService(db,app);
  const moma=provider==='moma';
  const key=moma?await db.getApiKey('moma'):await gen.getApiKey();
  const endpoint=moma?await db.getApiKey('moma_model_image'):await gen.getEndpointByModel('seedream');
  if(!key || !endpoint) throw Error('请先保存当前服务商的图片生成接入点和密钥。');
  const direction=(await require('./visual-sample-review.service').review(db,Number(p.notebookId),{action:'read'})).direction;
  const target=draft.imageTarget==='extra'?page.extraIllustration:page;
  let referenceImage;
  if(draft.mode==='replace' && target && (target.imagePath || target.imageUrl) && target.imageSource!=='diagram') {
    if(!target.imagePath) throw Error('原图尚未保存到服务器，请先恢复原图文件再修改。');
    const realPath=await require('node:fs/promises').realpath(target.imagePath);
    global.__yukeFileReadGuard?.(realPath);
    const bytes=await require('sharp')(realPath,{limitInputPixels:36000000}).resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer();
    referenceImage={base64:bytes.toString('base64'),purpose:'edit'};
  }
  return {direction,referenceImage,provider};
}
async function draw(db,p,t,page,draft,{direction,referenceImage,provider}) {
  const style=t.refs.filter(r=>r.confirmed && r.imageUse!=='flowchart' && r.purpose==='imageStyle').map(r=>bounded(r.imageStyleDirective||r.digest,650)).filter(Boolean);
  const promptFinal=[draft.imagePrompt,direction,page.visualReview?.teachingPlan?.style?.scope === 'page' ? page.referenceImageDirective : '',...style].filter(Boolean).join('\n');
  const image=await new ImageGeneratorService(db,app).generateImage({model:'seedream',notebookId:Number(p.notebookId),taskId:draft.id,
    sceneType:'slide-edit-candidate',size:'2560x1440',promptFinal,referenceImage,retries:0,onlyProvider:provider});
  if(!image.imagePath || !image.resourceId)throw Error('图片服务已响应，但未保存可预览的图片。');
  return {imagePath:image.imagePath,imageUrl:image.imageUrl||'',provider:image.provider,endpointId:image.endpointId,resourceId:image.resourceId};
}
function finishImage(draft,image) {
  const page={...draft.previewPage,teacherLayout:{...draft.previewPage.teacherLayout,imagePlaceholder:false}};
  if(draft.imageTarget==='extra') page.extraIllustration=image;
  else Object.assign(page,{imagePath:image.imagePath,imageUrl:image.imageUrl,imageSource:'ai',imageModel:image.endpointId,
    imageProvider:image.provider,imageEndpointId:image.endpointId,imagePrompt:draft.imagePrompt,needImage:true,cutoutImagePath:'',compositeImagePath:''});
  return {...draft,previewPage:page,imageReady:true,order:{...draft.order,status:'completed',finishedAt:Date.now()}};
}
module.exports={propose,draw,checkImageInputs,finishImage,cleanPage};
