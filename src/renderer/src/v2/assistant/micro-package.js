import JSZip from 'jszip';
export const METHOD_LABELS = { teacher: '教师实拍', slide: '课件与代码渲染', ai: 'AI 短镜头', jojo: 'JOJO 专业制作' };
const timestamp = seconds => `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')},000`;
export async function exportMicroPackage(proposal, state) {
  const plan = proposal.plan, zip = new JSZip(); let at = 0;
  const lines = [`# ${plan.title}`, plan.goal, `课程：${state.courseName} · 第${state.lessonNumber}节 · ${plan.durationSec}秒`,
    '制作草案，尚未生成视频。请核对专业内容、素材授权和实际口播时长。',
    'Seedance 2.0：生成前核对MoMA实际模型ID、时长能力和价格；不把整条片头当作一个视频请求。',
    'FFmpeg渲染不消耗LLM tokens；视频模型、配音、CPU、存储和流量另计。',
    ...plan.shots.flatMap(s => [`## 镜头${s.id} · ${s.seconds}秒 · ${METHOD_LABELS[s.method]}`, `画面：${s.visual}`, `口播：${s.narration}`, `提示词：${s.prompt || '无需生视频提示词'}`, `来源ID：${s.sources.join('、')}`, `核对：${s.review}`]),
    '## 教师准备', ...plan.teacherTasks.map(x => `- ${x}`)];
  const subtitles = plan.shots.map(s => { const start = at; at += s.seconds; return `${s.id}\n${timestamp(start)} --> ${timestamp(at)}\n${s.narration}\n`; }).join('\n');
  zip.file('制作说明.md', lines.join('\n\n'));
  zip.file('分镜与提示词.json', JSON.stringify(plan, null, 2));
  zip.file('字幕草稿-需按录音校时.srt', subtitles);
  zip.file('JOJO-handoff.json', JSON.stringify({ format: 'yuke-micro-intro/v1', course: state.courseName, lessonNumber: state.lessonNumber, sourceVersion: proposal.sourceVersion, sources: state.sources, plan, videoGenerated: false, integration: 'manual-package-import', model: proposal.model, exportedAt: new Date().toISOString() }, null, 2));
  const blob = await zip.generateAsync({ type: 'blob' }), url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = `第${state.lessonNumber}节-微课片头制作包.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
