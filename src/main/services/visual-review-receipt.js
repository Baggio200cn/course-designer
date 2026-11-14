'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const fields = ['teachingUnderstanding','teachingUse','imagePrompt'];
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function draftDigest(draft) {
  return digest(fields.map(field => String(draft?.[field] || '').trim()));
}
let signingKey;
function loadSigningKey() {
  if (signingKey) return signingKey;
  const configured = process.env.YUKE_SESSION_SECRET;
  if (configured && configured !== 'yuke-dev-secret-change-me') return signingKey = configured;
  let root = process.env.YUKE_DATA_ROOT;
  if (!root && process.versions.electron) root = require('../host/electron').app.getPath('userData');
  if (!root) return signingKey = crypto.randomBytes(32); // Isolated, single-process tools.
  const file = path.join(root,'.visual-review-signing-key');
  fs.mkdirSync(root,{recursive:true});
  // Exactly one process creates the key. A simultaneous reader can observe an
  // empty file for the instant between exclusive creation and the first write.
  if (!fs.existsSync(file)) {
    try { fs.writeFileSync(file,crypto.randomBytes(32),{mode:0o600,flag:'wx'}); }
    catch(e) { if (e.code!=='EEXIST') throw e; }
  }
  const wait=new Int32Array(new SharedArrayBuffer(4));
  for(let i=0;i<10;i++) {
    const key=fs.readFileSync(file);
    if(key.length===32) return signingKey=key;
    Atomics.wait(wait,0,0,10);
  }
  throw Error('配图复核凭据配置异常');
}
function signature(r) {
  const tenant = require('../../server/context').currentUserId() || '';
  const parts = ['lesson-visual-review-v1',tenant,r.kind,r.notebookId,r.lessonNumber,r.pageId,r.sourceFingerprint,r.originalHash,r.suggestionHash];
  return crypto.createHmac('sha256',loadSigningKey()).update(JSON.stringify(parts)).digest('hex');
}
function signRecord(namespace, tenant, body) {
  return crypto.createHmac('sha256',loadSigningKey()).update(JSON.stringify([namespace,tenant,body])).digest('hex');
}
function receipt(kind,ctx,originalHash,suggestionHash) {
  const r={version:1,kind,notebookId:Number(ctx.notebookId),lessonNumber:Number(ctx.lessonNumber),pageId:String(ctx.pageId),
    sourceFingerprint:ctx.sourceFingerprint,originalHash,suggestionHash};
  return {...r,signature:signature(r)};
}
function authentic(r,kind,ctx) {
  if (!r || r.version!==1 || r.kind!==kind || r.notebookId!==Number(ctx.notebookId) || r.lessonNumber!==Number(ctx.lessonNumber) ||
      r.pageId!==String(ctx.pageId) || !ctx.sourceFingerprint || r.sourceFingerprint!==ctx.sourceFingerprint ||
      !/^[a-f0-9]{64}$/.test(String(r.signature))) return false;
  return crypto.timingSafeEqual(Buffer.from(r.signature,'hex'),Buffer.from(signature(r),'hex'));
}
function makeMachineReceipt(ctx) {
  return receipt('machine',ctx,draftDigest(ctx.original),draftDigest(ctx.suggestion));
}
function hasMachineReceipt(r,ctx,draft) {
  if (!authentic(r,'machine',ctx)) return false;
  const hash=draftDigest(draft);
  return r.originalHash===hash || r.suggestionHash===hash;
}
function makeTeacherReceipt(ctx,draft,planSnapshot) {
  return receipt('teacher',ctx,draftDigest(draft),planSnapshot);
}
function hasTeacherReceipt(r,ctx,draft,planSnapshot) {
  return authentic(r,'teacher',ctx) && r.originalHash===draftDigest(draft) && r.suggestionHash===planSnapshot;
}
module.exports={draftDigest,makeMachineReceipt,hasMachineReceipt,makeTeacherReceipt,hasTeacherReceipt,signRecord};
