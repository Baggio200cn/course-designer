'use strict';

const CHANNEL = 'v2:pptStoryboardPrompts';
const selectors = ['courseGallery', 'courseGalleryAction', 'courseLessonReviewSave', 'courseTeachingPlan','courseLessonMachineReview'];
const common = ['notebookId','courseGalleryAction','lessonNumber','pageId','revision'];
const draft = ['imagePrompt','teachingUse','reuseReason','reviewed'];
const legacy = [...draft,'acceptCharge','confirmedNoActiveOrder']; // Already-open v4.20 tabs send these for all three actions.

function expectFields(p,allowed) {
  if (Object.keys(p).some(k=>!allowed.includes(k))) throw Error('总览请求含有不适用于本操作的字段');
}
function pick(p,keys) {
  return Object.fromEntries(keys.filter(k=>Object.hasOwn(p,k)).map(k=>[k,p[k]]));
}
// Canonical payloads select an exclusive handler branch. Setting 'inline' on a true
// generation request cannot escape the normal Worker path or its persisted guards.
function galleryDispatch(channel,args) {
  if (channel!==CHANNEL) return null;
  const p=args?.[0];
  if (!p || typeof p!=='object' || Array.isArray(p) || !selectors.some(k=>Object.hasOwn(p,k))) return null;
  if (!Array.isArray(args) || args.length!==1 || !Number.isSafeInteger(Number(p.notebookId)) || Number(p.notebookId)<=0)
    throw Error('无效的总览课程请求');
  if (Object.hasOwn(p,'courseGallery')) {
    expectFields(p,['notebookId','courseGallery']);
    if (p.courseGallery!==true) throw Error('无效的总览读取操作');
    return {inline:true,payload:{notebookId:Number(p.notebookId),courseGallery:true}};
  }
  if (Object.hasOwn(p,'courseLessonReviewSave')) {
    expectFields(p,['notebookId','courseLessonReviewSave','lessonNumber','reviewPages','replaceExisting']);
    if (p.courseLessonReviewSave!==true || !Array.isArray(p.reviewPages)) throw Error('无效的课次配图保存请求');
    return {inline:true,payload:pick(p,['notebookId','courseLessonReviewSave','lessonNumber','reviewPages','replaceExisting'])};
  }
  if (Object.hasOwn(p,'courseTeachingPlan')) {
    const fields=['notebookId','courseTeachingPlan','lessons','pageKeys','draftOnly'];
    expectFields(p,fields);
    if (p.courseTeachingPlan!==true || !Array.isArray(p.lessons) || !Array.isArray(p.pageKeys))
      throw Error('请选择要规划的课次和页面');
    return {inline:false,payload:pick(p,fields)};
  }
  if (Object.hasOwn(p,'courseLessonMachineReview')) {
    const fields=['notebookId','courseLessonMachineReview','lessonNumber','reviewPages','repairExceptions'];
    expectFields(p,fields);
    if(Object.hasOwn(p,'repairExceptions') && typeof p.repairExceptions!=='boolean') throw Error('复核请求的 repairExceptions 必须为布尔值');
    if(p.courseLessonMachineReview!==true || !Array.isArray(p.reviewPages))throw Error('请选择需机器复核的页');
    return {inline:false,payload:pick(p,fields)};
  }
  const action=p.courseGalleryAction;
  if (action==='reviewSources' || action==='rebind') {
    const allowed=action==='reviewSources'?common:[...common,'sourceFingerprint','evidenceIds','acceptSourceReview','teachingUse','imagePrompt'];
    expectFields(p,allowed);
    return {inline:true,payload:pick(p,allowed)};
  }
  const actions = {
    proposeEdit:['instruction','screenshot','intent'], generateEdit:['draftId','acceptCharge'],
    adoptEdit:['draftId'], discardEdit:['draftId']
  };
  if (Object.hasOwn(actions,action)) {
    const fields = [...common,...actions[action]];
    expectFields(p,fields);
    if (typeof p.revision!=='string' || !p.pageId || !Number.isSafeInteger(Number(p.lessonNumber)) || Number(p.lessonNumber)<1) throw Error('无效的本页编辑请求');
    if (action==='proposeEdit') {
      if (p.instruction && (typeof p.instruction!=='string' || p.instruction.length>2000)) throw Error('请将本次修改要求限制在2000字内');
      if (p.screenshot && (typeof p.screenshot!=='string' || p.screenshot.length>5592436)) throw Error('截图不得超过4 MB');
    } else if (typeof p.draftId!=='string' || !p.draftId) throw Error('缺少本页候选版本');
    return {inline:action==='adoptEdit'||action==='discardEdit',payload:pick(p,fields)};
  }
  expectFields(p,[...common,...legacy]);
  if (!['save','reconcile','generate'].includes(action)) throw Error('未知的总览操作');
  if (action!=='generate' && p.acceptCharge===true) throw Error('保存或核对操作不可请求计费');
  if (action!=='reconcile' && p.confirmedNoActiveOrder===true) throw Error('该操作不是订单核对');
  const fields=action==='save'?draft:action==='reconcile'?['confirmedNoActiveOrder']:['acceptCharge'];
  return {inline:action!=='generate',payload:pick(p,[...common,...fields])};
}
module.exports={galleryDispatch};
