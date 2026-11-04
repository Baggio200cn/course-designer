import { reviewShot } from '../../../../shared/micro-shot-review';
import JSZip from 'jszip';
export const METHOD_LABELS = { teacher: '教师实拍', slide: '课件与代码渲染', ai: 'AI 短镜头', jojo: 'JOJO 专业制作' };
const timestamp = seconds => `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')},000`;
export function addMicroPackage(zip, proposal, state) {
  const plan = proposal.plan; let at = 0;
  const lines = [`# ${plan.title}`, plan.goal, `课程：${state.courseName} · 第${state.lessonNumber}节 · ${plan.durationSec}秒`,
    '制作草案，尚未生成视频。请核对专业内容、素材授权和实际口播时长。',
    'Seedance 2.0：生成前核对MoMA实际模型ID、时长能力和价格；不把整条片头当作一个视频请求。',
    'FFmpeg渲染不消耗LLM tokens；视频模型、配音、CPU、存储和流量另计。',
    ...plan.shots.flatMap(s => [`## 镜头${s.id} · ${s.seconds}秒 · ${METHOD_LABELS[s.method]}`, `画面：${s.visual}`, `口播：${s.narration}`, `提示词：${s.prompt || '无需生视频提示词'}`, `来源ID：${s.sources.join('、')}`, `核对：${s.review}`]),
    '## 教师准备', ...plan.teacherTasks.map(x => `- ${x}`)];
  const subtitles = plan.shots.map(s => { const start = at; at += s.seconds; return `${s.id}\n${timestamp(start)} --> ${timestamp(at)}\n${s.narration}\n`; }).join('\n');
  lines.push('## 逐镜试读（估计，不含停顿；请按实际录音校准）', ...plan.shots.map(reviewShot).map(s => '镜头'+s.id+'：预留'+s.seconds+'秒，试读估计'+s.min+'–'+s.max+'秒'+(s.tight?'，建议精简':'')));
  zip.file('制作说明.md', lines.join('\n\n'));
  zip.file('分镜与提示词.json', JSON.stringify(plan, null, 2));
  zip.file('字幕草稿-需按录音校时.srt', subtitles);
  zip.file('JOJO-handoff.json', JSON.stringify({ format: 'yuke-micro-intro/v1', course: state.courseName, lessonNumber: state.lessonNumber, sourceVersion: proposal.sourceVersion, sources: state.sources.map(({ preview, previewTruncated, ...s }) => s), plan, videoGenerated: false, integration: 'manual-package-import', model: proposal.model, exportedAt: new Date().toISOString() }, null, 2));
}
async function download(zip, filename) {
  const blob = await zip.generateAsync({ type: 'blob' }), url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function exportMicroPackage(proposal, state) {
  const zip = new JSZip(); addMicroPackage(zip, proposal, state);
  await download(zip, `第${state.lessonNumber}节-微课片头制作包.zip`);
}
export async function exportMicroCourse(states, pending) {
  const zip = new JSZip();
  for (const state of states) {
    const plan = state.currentPlan._introPackage;
    addMicroPackage(zip.folder(`第${state.lessonNumber}节`), { plan, sourceVersion: plan.sourceVersion }, state);
  }
  zip.file('待处理课次.md', pending.map(x => `第${x.lessonNumber}节 ${x.topic}：${x.reason}`).join('\n') || '全部课次方案已确认；实际视频仍需制作与审核。');
  await download(zip, '整课-微课片头已确认制作包.zip');
}
