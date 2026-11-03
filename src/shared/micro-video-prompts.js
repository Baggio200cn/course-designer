/*
 * micro-video-prompts.js — 视频生成提示词的确定性拼装（2026-08-26 F23，老师需求）
 *
 * 背景：即梦 Seedance 已支持一条提示词生成 3 分钟内多镜头长视频（超长视频模式），
 * 老师逐镜复制 7 条 15 秒提示词再拼接的旧交付形态过时了。本模块把方案里的分镜数据
 * **确定性重排**为两种投喂形态（零 AI 调用、旧产物立即受益）：
 *   ① buildFullVideoPrompt  —— 整段长视频提示词：全局风格头 + 时间轴逐镜段落，
 *      直接粘贴即梦（选「超长视频」、16:9、时长 ≥ 总时长）一次生成整条片头视频
 *   ② buildSimulationBrief  —— 微课创作平台（JOJO Director）投喂稿：一句话需求 +
 *      2D/3D 形式建议（平台主打类虚拟仿真的 2D/3D 内容，与即梦实拍/生成式分工）
 *
 * 单一实现供 renderer（文档视图/复制按钮）与主进程（Word 导出）共用，防两份口径漂移。
 * CommonJS 导出：主进程直接 require；renderer 侧 Vite CJS interop import。
 */

// 与 prompts/micro-video.md「视频风格视觉语言规范」同源（门禁断言锁双向关键词）
const VIDEO_STYLE_LANG = {
  '写实教学风': '真实课堂/实训室实拍质感，真人教师与真实工具材料出镜，自然光或柔光，纪实感运镜，色调自然',
  '扁平卡通风': '矢量扁平插画风，明快色块与简洁几何图形，知识点用拟人化图形与图标动画呈现，轻快弹性动效，无真人出镜',
  '国风简约': '水墨与留白构图，宣纸纹理底，淡雅低饱和配色（黛青/赭石/留白），毛笔笔触点缀，缓慢舒展的运镜',
};

const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

/** 整段长视频提示词（时间轴多镜头，一次生成不用拼接） */
function buildFullVideoPrompt(mv) {
  if (mv?._introPackage?.schemaVersion === 1) {
    const p = mv._introPackage;
    return [`《${p.title}》微课片头制作计划，总时长${p.durationSec}秒。按镜头制作后剪辑合成，不是一次视频生成请求。`,
      ...p.shots.map(s => `镜头${s.id} · ${s.seconds}秒 · ${s.method}\n画面：${s.visual}\n口播：${s.narration}\n${s.prompt ? `提示词：${s.prompt}\n` : ''}核对：${s.review}`)].join('\n\n');
  }
  const shots = Array.isArray(mv?.storyboard) ? mv.storyboard : [];
  const prompts = Array.isArray(mv?.jimengPrompts) ? mv.jimengPrompts : [];
  if (!shots.length) return '';
  const style = (prompts[0] && prompts[0].style) || '写实教学风';
  const total = shots.reduce((a, s) => a + num(s.duration), 0);
  let t = 0;
  const segs = shots.map((s) => {
    const jp = prompts.find((p) => Number(p.shotNumber) === Number(s.shotNumber)) || {};
    const dur = num(s.duration);
    const body = String(jp.prompt || '').trim()
      || [s.visualDescription, s.cameraAngle, s.lighting].filter(Boolean).join('，');
    const line = `镜头${s.shotNumber}（第${t}-${t + dur}秒）：${body}`;
    t += dur;
    return line;
  });
  return [
    `《${mv?.videoTopic || '本节课'}》课堂片头导入视频，总时长约${total}秒，横屏16:9，多镜头连贯长视频。`,
    `整体风格：${style}——${VIDEO_STYLE_LANG[style] || ''}。全片风格统一，画面不出现任何文字、字幕、水印、品牌标识。`,
    ...segs,
    '镜头之间自然转场，节奏先快后慢，结尾镜头收束并引出课堂主题。',
  ].join('\n');
}

/** 微课创作平台投喂稿（一句话需求 + 2D/3D 形式建议） */
function buildSimulationBrief(mv) {
  const shots = Array.isArray(mv?.storyboard) ? mv.storyboard : [];
  const total = shots.reduce((a, s) => a + num(s.duration), 0) || 120;
  const kps = (mv?.narrationScript?.body || []).map((b) => String(b?.section || '').trim()).filter(Boolean);
  // 2D/3D 启发式：涉及设备/结构/操作 → 3D 演示；原理/流程讲解为主 → 2D 动画图解。
  //   确定性关键词判定（零 AI），老师可在平台里自行改选。
  const text = JSON.stringify({ t: mv?.videoTopic, k: kps, v: shots.map((s) => s.visualDescription) });
  const want3d = /(设备|仪器|机床|工位|车间|流水线|安装|装配|拆解|操作台|结构|空间|立体|工艺流程)/.test(text);
  const form = want3d
    ? '3D 演示动画（内容涉及设备/结构/操作，空间关系用 3D 呈现更清楚）'
    : '2D 动画图解（内容以原理/流程/要点讲解为主，图形动画更直观）';
  const points = shots.map((s) => String(s.visualDescription || '').trim()).filter(Boolean).slice(0, 10);
  return [
    `做一个《${mv?.videoTopic || '本节课'}》的课堂片头微课：讲清楚${kps.slice(0, 3).join('、') || '本节核心要点'}，约${total}秒，最后拼成完整视频。`,
    `建议形式：${form}。`,
    points.length ? `分段要点：${points.join('；')}。` : '',
  ].filter(Boolean).join('\n');
}


// F24：平台甄别的确定性兜底（AI 判定缺失/旧产物时用；判定标准与 prompts/micro-video.md 同源）
const JOJO_HINT = /(内部结构|剖面|光路|电流|电路|磁场|受力|分子|原子|波形|波的传播|交互演示|虚拟仿真|仿真演示|实验演示|操作流程|工艺流程|装配|拆解|机床|仪器|光学实验|电学实验|三维演示|3D演示)/;
function inferPlatformAdvice(mv) {
  const pa = mv && mv.platformAdvice;
  if (pa && (pa.target === 'jimeng' || pa.target === 'jojo')) return pa;
  const text = JSON.stringify({
    t: mv && mv.videoTopic,
    k: ((mv && mv.narrationScript && mv.narrationScript.body) || []).map((b) => b && b.section),
    v: ((mv && mv.storyboard) || []).map((s) => s && s.visualDescription),
  });
  const m = JOJO_HINT.exec(text);
  return m
    ? { target: 'jojo', reason: '内容涉及「' + m[0] + '」等仿真演示对象（规则兜底判定）', mixNote: '', inferred: true }
    : { target: 'jimeng', reason: '内容以场景叙事/案例导入为主（规则兜底判定）', mixNote: '', inferred: true };
}

module.exports = { buildFullVideoPrompt, buildSimulationBrief, inferPlatformAdvice, VIDEO_STYLE_LANG };
