// Advisory pacing range, never a measured recording or a quality gate.
export function reviewShot(shot) {
  const line=String(shot.narration || '');
  const units=(line.match(/\p{Script=Han}|[A-Za-z0-9]+|[\p{L}\p{N}]/gu)||[]).length;
  const min=Math.ceil(units/4), max=Math.ceil(units/3);
  return {id:shot.id,seconds:shot.seconds,min,max,tight:min>shot.seconds,subtitle:line,
    method:({teacher:'教师实拍',slide:'课件与代码渲染',ai:'AI 短镜头',jojo:'JOJO 专业制作'})[shot.method] || '待选择',
    review:shot.review};
}
