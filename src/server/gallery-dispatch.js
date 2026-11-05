'use strict';

const CHANNEL = 'v2:pptStoryboardPrompts';
const selectors = ['courseGallery', 'courseGalleryAction'];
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
  expectFields(p,[...common,...legacy]);
  const action=p.courseGalleryAction;
  if (!['save','reconcile','generate'].includes(action)) throw Error('未知的总览操作');
  if (action!=='generate' && p.acceptCharge===true) throw Error('保存或核对操作不可请求计费');
  if (action!=='reconcile' && p.confirmedNoActiveOrder===true) throw Error('该操作不是订单核对');
  const fields=action==='save'?draft:action==='reconcile'?['confirmedNoActiveOrder']:['acceptCharge'];
  return {inline:action!=='generate',payload:pick(p,[...common,...fields])};
}
module.exports={galleryDispatch};
