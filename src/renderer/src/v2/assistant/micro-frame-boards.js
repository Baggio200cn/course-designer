// Camera boards, not video frames or generated likenesses. All copy comes from the approved shot.
import westie from './assets/jojo-westie.webp';
const W=1920,H=1080, ink='#202c2a',muted='#64716a',paper='#faf7f0',gold='#b97b39',dark='#193832';
const font=(n,bold=false)=>(bold?'600 ':'400 ')+n+'px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
function label(c,t,x,y,n=30,color=ink,bold=false){c.fillStyle=color;c.font=font(n,bold);c.fillText(t,x,y);}
function wrap(c,t,x,y,w,n,max,color=ink){
  c.fillStyle=color;c.font=font(n);const lines=[];let row='';
  for (const ch of String(t||'')){if(ch==='\n'||(row && c.measureText(row+ch).width>w)){lines.push(row);row='';}if(ch!=='\n')row+=ch;}
  if(row)lines.push(row);
  lines.slice(0,max).forEach((line,i)=>c.fillText(i===max-1&&lines.length>max?line.slice(0,-1)+'…':line,x,y+i*(n*1.4)));
}
function rect(c,x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h);}
function fullImage(c,img,x,y,w,h){
  const q=Math.min(w/img.width,h/img.height);
  c.drawImage(img,x+(w-img.width*q)/2,y+(h-img.height*q)/2,img.width*q,img.height*q);
}
const quotes=s=>[...String(s).matchAll(/['“「‘]([^'”」’\n]{2,100})['”」’]/gu)].map(m=>m[1]);
// Trailing recording directions are kept verbatim in the shooting notes, not spoken as captions.
export const spokenCue=text=>String(text||'').replace(/[（(](?:也可静默留白|停顿约?\d+秒|按实录校时)[^（）()]*[）)]\s*$/u,'').trim();
export function frameBrief(shot, slide){
  const questions=(shot.visual.split(/[：:]/).at(-1).match(/[^？?。；：:]{1,32}[？?]/g)||[]).map(q=>q.trim());
  const numberFocus=/(\d+\/\d+)\s*(?:与|和|、|，|及)\s*(\d+%)/u.exec(shot.visual);
  const values=numberFocus?numberFocus.slice(1,3).join('、'):'';
  const asks=/[？?][」”）)\s]*$/.test(shot.narration);
  const base='16:9 横幅。'+shot.visual+'。';
  let start,end,continuity;
  if(shot.method==='teacher'){
    start='保持方案指定的景别；未指定时建议眼平、中近景。老师正视镜头，肩部放松，双手自然落在画面下缘，给第一句留出起势。';
    end=asks?'机位不动，提问时掌心微微打开，收住手势，目光停在镜头。问完留一拍再切，不提前转头。':'机位不动，在最后一句轻轻点头，手势收回，视线停在镜头，给下一镜留剪辑点。';
    continuity='JOJO 仅作虚线标注的站位替身，实拍换为老师。同一位出镜教师、服装、背景、光向、镜头高度与轴线；下方留字幕安全区。示意图不模拟真人身份，实拍替换。';
  }else if(questions.length>1){
    start='保留同一页课件底图，只揭示第一问「'+questions[0]+'」，其余暂不揭示。';
    end='按口播次序逐条揭示，到尾帧同时保留：'+questions.join('、')+'。不代填答案。';
    continuity='课件、页码、四周边距和各项位置保持一致；只改变已揭示的条目。';
  }else if(values && /高亮|标出|突出/.test(shot.visual)){
    start='先交代完整的课件页面和两组演示数字所在的上下文；保留原稿指定的说明字幕。';
    end='在同一课件上突出原值 '+values+'，保留限定条件与说明字幕；不推断数字含义。';
    continuity='保持原页、数值、单位、事实边界和字幕一致，勿用生图模型重写课件或数据。';
  }else if(/模板|表单/.test(shot.visual)){
    start='展示原模板的整体结构，字段留白，使观众看清这是一张待填的表。';
    end='收近到模板字段，保留原稿指定的字幕。填写项维持空白，不造客户数据。';
    continuity='同一份模板、字段顺序和书写方向；未提供原模板时只给构图提示，拍前补原件。';
  }else if(/标题页|封面/.test(shot.visual)){
    start='标题页完整入镜，按已确认的节名排字，四周保留安全边距。';
    end=/淡出/.test(shot.review+' '+shot.visual)?'保持同一标题位置，压低亮度进入淡出，随后衔接正课。':'保持标题可读，画面停稳后切到正课。';
    continuity='整镜沿用同一页标题、字形、比例与版式，不改课名。';
  }else{
    start='以能辨认主体和空间关系的全貌入镜；把本镜要观察的对象放在视觉中心。';
    end='保持轴线，收近本镜正在说明的对象；如未规定动作结果，停在同一状态，不自行补画结果。';
    continuity='主体、物体数量、方向与光线连续；专业操作、工具和结论以原资料为准。';
  }
  return {start:base+start,end:base+end,continuity,asks,questions,values,slide,modelPrompt:shot.prompt||''};
}
export function findSlide(shot,cards=[]){
  if(shot.method!=='slide')return null;
  const n=/第\s*(\d+)\s*页/.exec(shot.visual)?.[1];
  if(n)return cards.find(s=>s.number===Number(n))||null;
  return cards.find(s=>s.title?.length>3 && shot.visual.includes(s.title))||null;
}
async function loadImage(url){if(!url || !/^data:image\/(?:png|jpeg|webp);base64,/i.test(url))return null;
  const img=new Image();img.src=url;try{await img.decode();return img;}catch{return null;}
}
export async function addFrameBoards(zip,plan,state,readImage){
  let seconds=0;const frames=[],cache=new Map();
  let mascot=null;if(plan.shots.some(s=>s.method==='teacher')){mascot=new Image();mascot.src=westie;await mascot.decode();}
  let sheet=null, sheetCtx=null;
  const rows=6, tw=640, th=360;
  for(const [index,shot] of plan.shots.entries()){
    const row=index%rows;
    if(row===0){
      sheet=document.createElement('canvas');sheet.width=2*tw+36;sheet.height=64+Math.min(rows,plan.shots.length-index)*(th+12);
      sheetCtx=sheet.getContext('2d');if(!sheetCtx)throw Error('浏览器无法绘制分镜总览');
      rect(sheetCtx,0,0,sheet.width,sheet.height,paper);sheetCtx.textBaseline='top';
      label(sheetCtx,'分镜总览   /   每行一镜，左为首帧、右为尾帧',16,14,27,dark,true);
    }
    const slide=findSlide(shot,state.slideCards),src=slide?.compositePath;
    let img=null;
    if(src && readImage){
      if(!cache.has(src))cache.set(src,Promise.resolve().then(()=>readImage(src)).then(loadImage).catch(()=>null));
      img=await cache.get(src);
    }
    const form=state.frameForms?.[shot.id];
    const ref=img?'课件第'+slide.number+'页'+(slide.imageLabel||'合成图'):slide?'课件第'+slide.number+'页文字重排（非截图）':shot.method==='teacher'?'JOJO 占位 · 实拍时换老师':form?.fields?.length?form.title+'（按原字段重排）':'分镜构图示意，非现场实证';
    const brief=frameBrief(shot,slide);
    for(const last of [false,true]){
      const edge=last?'尾帧':'首帧',time=seconds+(last?shot.seconds:0),base='镜头'+String(shot.id).padStart(2,'0')+'-'+edge+'.png';
      const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
      const c=canvas.getContext('2d');if(!c)throw Error('浏览器无法绘制分镜参考图');
      c.textBaseline='top';rect(c,0,0,W,H,paper);
      label(c,'微课片头   /   拍摄参考',72,38,30,muted,true);label(c,'镜头 '+String(shot.id).padStart(2,'0')+'    '+edge+'   ·   '+time+' 秒',1420,38,32,dark,true);
      const x=72,y=104,w=1184,h=666;rect(c,x,y,w,h,dark);
      c.save();c.beginPath();c.rect(x,y,w,h);c.clip();
      if(img)fullImage(c,img,x,y,w,h);
      else if(shot.method==='teacher'){
        // A steady talking head keeps the same camera axis at both endpoints.
        rect(c,x+38,y+38,w-76,h-76,'#30554b');rect(c,x+78,y+78,220,365,'#abc4b3');
        rect(c,x+180,y+78,9,365,dark);rect(c,x+78,y+251,220,8,dark);
        const bx=x+450,by=y+60,bw=396,bh=480;
        // Crop the actual transparent mascot to head and shoulders: a blocking mark, not the cast.
        const ih=Math.round(mascot.height*.79), scale=Math.min((bw-14)/mascot.width,(bh-14)/ih);
        c.drawImage(mascot,0,0,mascot.width,ih,bx+(bw-mascot.width*scale)/2,by+(bh-ih*scale)/2,mascot.width*scale,ih*scale);
        c.save();c.strokeStyle='#f4d784';c.lineWidth=5;c.setLineDash([16,12]);c.strokeRect(bx,by,bw,bh);c.restore();
        rect(c,x+55,y+49,241,83,dark);label(c,last?'收镜 · 停一拍':'入镜 · 看镜头',x+69,y+69,30,'#fff',true);
        label(c,last?(brief.asks?'问完停住':'轻轻点头'):'眼平机位',x+889,y+155,31,'#f4d784',true);
        c.beginPath();c.moveTo(x+850,y+196);c.lineTo(x+1032,y+196);c.strokeStyle='#f4d784';c.lineWidth=3;c.stroke();
        rect(c,x+26,y+h-90,w-52,68,'#193832');label(c,'JOJO 占位 · 实拍时换老师',x+50,y+h-75,33,'#fff',true);
      }else{
        const marks=quotes(shot.visual), questions=shot.visual.split(/[：:]/).at(-1).match(/[^？?。；：:]{1,32}[？?]/g)||[];
        const forms=state.frameForms?.[shot.id];
        if(forms?.fields?.length){
          label(c,forms.title,x+72,y+92,44,'#fff',true);const items=forms.fields.slice(0,12);
          (last?items.slice(0,4):items).forEach((f,i)=>{const yy=y+160+Math.floor(i/2)*(last?145:72),xx=x+72+(i%2)*550;label(c,f,xx,yy,last?32:25,'#e7eee7');rect(c,xx,yy+(last?74:43),494,2,'#779c8e');});
        }else if(questions.length>1){
          label(c,'随口播逐项呈现',x+65,y+55,34,'#ccdbce');
          questions.slice(0,last?6:1).forEach((q,i)=>label(c,q.trim(),x+80,y+155+i*72,38,'#fff',true));
        }else{
          const title=slide?.title || marks[0] || shot.visual;
          wrap(c,title,x+68,y+94,w-136,52,3,'#fff');
          if(slide)wrap(c,slide.lines.slice(0,last?4:1).join('\n'),x+72,y+355,w-144,32,5,'#cbded4');
          else if(!marks.length && shot.method!=='slide'){
            c.strokeStyle='#78948a';c.lineWidth=4;c.strokeRect(x+80,y+350,w-160,210);
            label(c,'场景按已确认描述取材，实拍或制作前核对',x+124,y+429,30,'#cee0d6');
          }
        }
      }
      if(img && brief.questions.length>1){
        rect(c,x+56,y+54,w-112,h-108,'#193832f5');
        label(c,'随口播逐项呈现',x+102,y+100,31,'#d1e0d3');
        brief.questions.slice(0,last?6:1).forEach((q,i)=>label(c,q,x+110,y+197+i*65,40,'#fff',true));
      }
      if(last && brief.values){
        rect(c,x+66,y+90,w-132,123,'#173c35ee');label(c,'演示数字   '+brief.values,x+98,y+114,54,'#fff',true);
      }
      if(last && /淡出/.test(shot.visual+' '+shot.review))rect(c,x,y,w,h,'#101a1766');
      // Draw the exact mandatory caption on both endpoints; never invent technical labels.
      const caption=/字幕\s*['“「‘]([^'”」’]{1,90})['”」’]/u.exec(shot.visual)?.[1];
      if(caption){const cy=/顶部字幕/.test(shot.visual)?y+4:y+h-86;rect(c,x+12,cy,w-24,72,'#152520');wrap(c,caption,x+34,cy+14,w-64,32,1,'#fff');}
      c.restore();
      const rx=1304;label(c,'画面依据',rx,116,30,gold,true);wrap(c,ref,rx,175,530,31,3);
      label(c,'画面安排',rx,334,30,gold,true);wrap(c,(last?brief.end:brief.start).slice(('16:9 横幅。'+shot.visual+'。').length).replace(/^[。；，\s]+/,''),rx,398,528,32,8);
      rect(c,72,810,1776,2,'#c1ccc1');label(c,last?'收尾口播':'入镜口播',72,842,31,gold,true);
      const words=spokenCue(shot.narration).match(/[^。！？!?]+[。！？!?]?/gu)?.map(s=>s.trim()).filter(Boolean)||['（静默）'];
      wrap(c,last?words.at(-1):words[0],72,901,1760,40,2);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw Error('镜头'+shot.id+edge+'导出失败');
      const name='分镜参考图/'+base;zip.file(name,blob);
      sheetCtx.drawImage(canvas,12+(last?tw+12:0),60+row*(th+12),tw,th);
      frames.push({shot:shot.id,edge,time,file:name,source:ref});canvas.width=canvas.height=1;
    }
    if(row===rows-1 || index===plan.shots.length-1){
      const page=plan.shots.length>rows?'-'+String(Math.floor(index/rows)+1).padStart(2,'0'):'';
      const blob=await new Promise(resolve=>sheet.toBlob(resolve,'image/jpeg',0.90));if(!blob)throw Error('分镜总览导出失败');
      zip.file('分镜首尾总览'+page+'.jpg',blob);sheet.width=sheet.height=1;
    }
    seconds+=shot.seconds;
  }
  return frames;
}
