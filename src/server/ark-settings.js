'use strict';

const {createHash} = require('node:crypto');
const fs=require('node:fs'), path=require('node:path');
const {authority, encodeSetting} = require('./moma-policy');
const slots = {
  default: 'ark_endpoint_text', course_context: 'ark_endpoint_purpose_course_context',
  schedule: 'ark_endpoint_purpose_schedule', text: 'ark_endpoint_purpose_teaching_text',
  lecture_formal: 'ark_endpoint_lecture_formal', vision: 'ark_endpoint_purpose_vision',
  visual_world: 'ark_endpoint_purpose_visual_world', image: 'ark_endpoint_image',
  micro_planner: 'ark_endpoint_purpose_micro_planner', video: 'ark_endpoint_video_t2v',
  speaker: 'voice_clone_speaker_id',
};
const secretKeys = {key:'ark', voiceKey:'voice_clone_api_key'};
function read(settings, key) {
  const raw = settings['api_key_' + key];
  if (!raw) return '';
  return settings['api_key_' + key + '_encrypted'] ? Buffer.from(raw,'base64').toString('utf8') : String(raw);
}
function view(settings, canManage) {
  const models = Object.fromEntries(Object.entries(slots).map(([slot,key])=>[slot,read(settings,key)]));
  models.image ||= read(settings,'ark_endpoint');
  const stamp = createHash('sha256').update(JSON.stringify(
    [...Object.values(slots), ...Object.values(secretKeys), 'ark_endpoint'].map(key=>[
      read(settings,key),settings['api_key_'+key+'_updated_at']||'',
    ]))).digest('hex');
  return {models, stamp, canManage, hasKey:!!read(settings,'ark'), hasVoiceKey:!!read(settings,'voice_clone_api_key')};
}
async function settings(db,session,payload) {
  const actor = session?.userId ? authority(session) : null;
  const canManage = !actor?.school || actor.admin;
  if (payload) await db.momaAccountSettings(current=>{
    if (view(current,canManage).stamp!==payload.stamp) throw Error('配置已更新，请重新打开设置核对后保存。');
    const changes={};
    for (const [slot,value] of Object.entries(payload.models||{})) {
      if (!Object.hasOwn(slots,slot) || typeof value!=='string' || value.length>200 || (value && !/^[a-zA-Z0-9._:/-]+$/.test(value))) throw Error('接入点或音色 ID 格式无效');
      if (slot!=='speaker' && !canManage) throw Error('请由本校管理员设置模型');
      encodeSetting(changes,slots[slot],value);
      if(slot==='image') encodeSetting(changes,'ark_endpoint',value);
    }
    for(const [slot,value] of Object.entries(payload.secrets||{})) {
      if(!Object.hasOwn(secretKeys,slot) || typeof value!=='string' || !value.trim() || value.length>4096 || /[\r\n\0]/.test(value)) throw Error('密钥无效，请重新填写');
      encodeSetting(changes,secretKeys[slot],value.trim());
    }
    return changes;
  });
  const result=view(await db.momaAccountSettings(),canManage);
  // The formal Ark evaluator reads this deployment-wide calibrated endpoint.
  let judge='';
  try {judge=fs.readFileSync(path.resolve(__dirname,'../../.claude/autopilot/judge-endpoint.txt'),'utf8').trim();}catch(e){if(e.code!=='ENOENT')throw e;}
  return {...result, judgeEndpoint:/^ep-[\w-]+$/.test(judge)?judge:null};
}
module.exports={settings};
