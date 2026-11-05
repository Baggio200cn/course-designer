import { reviewShot } from '../../../../shared/micro-shot-review';
import { addFrameBoards, frameBrief, findSlide, spokenCue } from './micro-frame-boards';
import JSZip from 'jszip';
export const METHOD_LABELS = { teacher: '教师实拍', slide: '课件与代码渲染', ai: 'AI 短镜头', jojo: 'JOJO 专业制作' };
const timestamp = seconds => `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')},000`;
export async function addMicroPackage(zip, proposal, state, options={}) {
  const plan = proposal.plan; let at = 0;
  const frames=await addFrameBoards(zip,plan,state,options.readImage || (async path => {
    const r=await window.electronAPI?.readFileAsBase64V2?.(path);
    return r?.success ? r.data : '';
  }));
  const lines = [`# ${plan.title}`, plan.goal, `课程：${state.courseName} · 第${state.lessonNumber}节 · ${plan.durationSec}秒`,
    '制作草案，尚未生成视频。请核对专业内容、素材授权和实际口播时长。',
    '使用顺序：先看本包里的「分镜首尾总览」：每行一个镜头，左首帧、右尾帧。再按分镜试读口播，需要看大图时打开「分镜参考图」。虚线框里的 JOJO 表示老师的站位；实拍时请换成您自己。字幕在录音完成后校时。专业制作人员另看「JOJO交接」。',
    ...plan.shots.flatMap(s => [`## 镜头${s.id} · ${s.seconds}秒 · ${METHOD_LABELS[s.method]}`, `画面：${s.visual}`, `口播：${s.narration}`, `提示词：${s.prompt || '无需生视频提示词'}`, `来源ID：${s.sources.join('、')}`, `核对：${s.review}`]),
    '## 教师准备', ...plan.teacherTasks.map(x => `- ${x}`)];
  const subtitles = plan.shots.map(s => { const start = at; at += s.seconds; const cue=spokenCue(s.narration); return cue ? `${s.id}\n${timestamp(start)} --> ${timestamp(at)}\n${cue}\n` : ''; }).filter(Boolean).join('\n');
  lines.push('## 逐镜试读（估计，不含停顿；请按实际录音校准）', ...plan.shots.map(reviewShot).map(s => '镜头'+s.id+'：预留'+s.seconds+'秒，试读估计'+s.min+'–'+s.max+'秒'+(s.tight?'，建议精简':'')));
  zip.file('制作说明.md', lines.join('\n\n'));
  const frameText=['# 逐镜提示词设计稿','参考图尺寸：1920 × 1080，16:9。以下是拍摄和制作建议，不改动已确认口播；教师实拍不需要视频模型。'];
  for(const shot of plan.shots){
    const b=frameBrief(shot,findSlide(shot,state.slideCards));
    const [first,last]=frames.filter(f=>f.shot===shot.id);
    frameText.push('## 镜头 '+shot.id+' · '+METHOD_LABELS[shot.method]+' · '+first.time+'–'+last.time+' 秒',
      '已确认的画面：'+shot.visual,'口播原稿：'+shot.narration,
      '**首帧**（'+first.file+'）  '+b.start,'**尾帧**（'+last.file+'）  '+b.end,
      '**首尾连续性**：'+b.continuity,'画面依据：'+first.source+'。核对：'+shot.review);
    if(b.modelPrompt)frameText.push('已确认的生成或交接提示词：'+b.modelPrompt);
  }
  zip.file('逐镜提示词设计稿.md',frameText.join('\n\n'));
  const handoff=zip.folder('JOJO交接');
  handoff.file('交接使用说明.md',[
    '# 给 JOJO Director 制作人员',plan.title+' · '+plan.durationSec+' 秒 · '+plan.shots.length+' 镜',
    '1. 保留整个 ZIP 的目录结构。打开上一级「制作说明.md」和「逐镜提示词设计稿.md」核对镜号、时长、口播和拍摄要求。',
    '2. JOJO-handoff.json 是本课次的交接清单，含课程、来源版本、镜头方案和参考图相对路径（从本节目录起算）。分镜与提示词.json 是同一方案的逐镜数据。若制作工具未验证支持导入，请按设计稿人工建镜，无需老师打开或修改 JSON。',
    '3. 在 1920 × 1080 横屏时间线上按镜号排列，对照每镜首、尾两张 PNG 设置构图、揭示顺序和剪辑点。PNG 是静态拍摄参考。虚线框 JOJO 只标站位；实拍替换老师，勿把占位图当作实际教师。',
    '4. 使用已确认的口播和原课件；有“文字重排”或“构图示意”标记的帧请对照原素材。技术界面、操作步骤和演示数字不要自行补画。',
    '5. 需要 AI 素材时，只提交指定的短镜头，不把整条片头当作一个视频请求。导入上一级 SRT，按实录人声校时，再将各镜剪成成片。下载本包不会自动提交视频订单。'
  ].join('\n\n'));
  handoff.file('分镜与提示词.json', JSON.stringify(plan, null, 2));
  zip.file('字幕草稿-需按录音校时.srt', subtitles);
  handoff.file('JOJO-handoff.json', JSON.stringify({ referenceFrames:frames, frameSize:[1920,1080], format: 'yuke-micro-intro/v1', course: state.courseName, lessonNumber: state.lessonNumber, sourceVersion: proposal.sourceVersion, sources: state.sources.map(({ preview, previewTruncated, ...s }) => s), plan, videoGenerated: false, integration: 'manual-package-import', model: proposal.model, exportedAt: new Date().toISOString() }, null, 2));
}
async function download(zip,filename,isCurrent=()=>true) {
  const blob=await zip.generateAsync({type:'blob'});
  if(!isCurrent()) return;
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function exportMicroPackage(proposal, state) {
  const zip = new JSZip(); await addMicroPackage(zip, proposal, state);
  await download(zip, `第${state.lessonNumber}节-微课片头制作包.zip`);
}
export async function exportMicroCourse(states,pending,{isCurrent=()=>true,onProgress=()=>{}}={}) {
  const zip=new JSZip(),exported=[],skipped=[...pending];
  for (const state of states) {
    if(!isCurrent()) return null;
    onProgress('正在打包第'+state.lessonNumber+'节 · 已完成 '+exported.length+'/'+states.length+' 节');
    const plan = state.currentPlan._introPackage;
    const dir='第'+state.lessonNumber+'节/';
    try {
      await addMicroPackage(zip.folder(dir),{plan,sourceVersion:plan.sourceVersion},state);
      exported.push(state);
    } catch(e) {
      zip.remove(dir);
      skipped.push({lessonNumber:state.lessonNumber,reason:'打包失败：'+e.message});
    }
  }
  if(!exported.length) throw Error(skipped.map(s=>'第'+s.lessonNumber+'节：'+s.reason).join('；')||'没有可输出的制作包');
  zip.file('制作包清单.md',['# 本次勾选的片头制作包',...exported.map(s=>'第'+s.lessonNumber+'节 · '+s.currentPlan._introPackage.title),
    ...skipped.map(x=>'跳过第'+x.lessonNumber+'节 · '+x.reason),'包内含制作文字和静态分镜参考图；视频需另行制作。'].join('\n'));
  await download(zip,'所选'+exported.length+'节-微课片头制作包.zip',isCurrent);
  return {exported:exported.length,skipped};
}
