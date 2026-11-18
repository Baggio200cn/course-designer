'use strict';
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const sharp = require('sharp');
const { sha256 } = require('./office-extraction-evidence');
const { assemble } = require('../agent/prompt-assembler');
const { FRAGMENT_TYPE, LIFETIME } = require('../agent/source-registry');

/** Called only during an explicit understanding draft. No DB writes, retries, or provider fallback. */
async function readOfficeVisualText({ buffer, evidence, aiClient, maxPages = 3, maxImages = 6, onProgress = async () => {} }) {
  const paragraphs=[],warnings=[];
  if (!buffer || sha256(buffer) !== evidence?.sourceSha256) throw new Error('原件版本与图片提取记录不一致，请重新读取资料');
  const sourcePages=evidence.format==='pptx'?(evidence.pages||[]):[{locator:'document',text:(evidence.paragraphs||[]).map(p=>p.text).join('\n'),visuals:evidence.visuals||[]}];
  const candidates=sourcePages.filter(p=>String(p.nativeText||p.text||'').replace(/\s/g,'').length<320 && (p.visuals||[]).some(v=>v.textStatus==='pending-ocr'));
  const selected=candidates.slice(0,Math.max(1,Math.min(6,Number(maxPages)||3)));
  const planned=selected.flatMap(p=>(p.visuals||[]).filter(v=>v.textStatus==='pending-ocr' && v.sha256).map(v=>({...v,pageLocator:p.locator})));
  const limit=Math.max(1,Math.min(6,Number(maxImages)||6));
  if(!planned.length)return {paragraphs,warnings,attemptedImages:0,pendingImages:0,unselectedPages:0,coverage:'native-text-sufficient'};
  if(typeof aiClient?.chatVision!=='function') return {paragraphs,warnings:[{code:'VISION_UNAVAILABLE',message:'当前模型不支持图像识别，图片内容尚未理解。'}],attemptedImages:0,pendingImages:planned.length,coverage:'not-read'};
  const zip=await JSZip.loadAsync(buffer),cache=new Map();let attemptedImages=0,totalBytes=0;
  const content=fs.readFileSync(path.join(__dirname,'../../../prompts/material-visual-extract.md'),'utf8');
  const systemPrompt=assemble([{meta:{id:'material-visual-extract',type:FRAGMENT_TYPE.TASK_GOAL,priority:50,source:'prompts/material-visual-extract.md',lifetime:LIFETIME.TASK,scope:'material-visual-read'},content}]);
  for(const image of planned){
    if(!cache.has(image.sha256)){
      if(attemptedImages>=limit){warnings.push({code:'VISUAL_BUDGET',locator:image.locator,message:'本次图片识别额度已用完，该图片仍待识别。'});continue;}
      const file=zip.file(String(image.part||''));
      if(!file){warnings.push({code:'VISUAL_MISSING',locator:image.locator,message:'原件中找不到对应图片。'});continue;}
      if(file._data?.uncompressedSize>4*1024*1024){warnings.push({code:'VISUAL_LIMIT',locator:image.locator,message:'该图超出本次识别大小范围，仍待核对。'});continue;}
      const bytes=await file.async('nodebuffer');
      if(sha256(bytes)!==image.sha256)throw new Error('原图哈希不匹配，停止识别');
      if(!/^image\/(png|jpeg|webp)$/.test(image.mime)||bytes.length>4*1024*1024||totalBytes+bytes.length>8*1024*1024){warnings.push({code:'VISUAL_LIMIT',locator:image.locator,message:'该图格式或大小超出本次识别范围，仍待核对。'});continue;}
      // No SVG/active content and no arbitrary file paths; only bytes of the verified archive part.
      let metadata;
      try{metadata=await sharp(bytes,{limitInputPixels:25000000}).metadata();}catch(_){warnings.push({code:'VISUAL_UNREADABLE',locator:image.locator,message:'该图片无法解码，仍待核对。'});continue;}
      if(!metadata.width||!metadata.height||metadata.width*metadata.height>25000000){warnings.push({code:'VISUAL_LIMIT',locator:image.locator,message:'图片尺寸超出识别范围。'});continue;}
      attemptedImages++;totalBytes+=bytes.length;
      await onProgress({phase:'reading_image',message:`正在识别 ${image.locator} 的图表文字`,locator:image.locator});
      try{
        const raw=await aiClient.chatVision({systemPrompt,userPrompt:JSON.stringify({locator:image.locator,task:'read-visible-text-and-relations'}),imageData:bytes.toString('base64'),imageFormat:image.mime.split('/')[1],temperature:0.1,maxTokens:2200});
        const text=String(raw||'').trim();
        if(!text||text.length>8000)throw new Error('识别结果为空或超出限定长度');
        cache.set(image.sha256,{text,textSha256:sha256(text)});
      }catch(error){
        cache.set(image.sha256,null);warnings.push({code:'VISION_FAILED',locator:image.locator,message:'图像识别未成功，仍保留待核对状态；未自动重试。'});
        // A provider-wide rejection or an uncertain submission must not multiply across the remaining images.
        if(error.retryable===false || [401,402,403,429].includes(Number(error.status)) || ['TIMEOUT','NETWORK_ERROR','GENERATION_CANCELLED'].includes(error.code)){
          warnings.push({code:'VISION_STOPPED',message:'图片理解服务暂不可用，本轮其余图片保持待识别，未继续发送请求。'});
          break;
        }
      }
    }
    const result=cache.get(image.sha256);
    if(result)paragraphs.push({...result,locator:image.locator+'/ocr',pageLocator:image.pageLocator,imageSha256:image.sha256,sourceSha256:evidence.sourceSha256,origin:'ocr-model',reviewed:false});
  }
  if(candidates.length>selected.length)warnings.push({code:'PAGE_BUDGET',message:'本次仅识别部分文字不足的图文页，其余页仍待识别。'});
  return {paragraphs,warnings,attemptedImages,pendingImages:planned.length-paragraphs.length,unselectedPages:candidates.length-selected.length,coverage:paragraphs.length===planned.length&&candidates.length===selected.length?'selected-images-read':'partial'};
}
module.exports={readOfficeVisualText};
