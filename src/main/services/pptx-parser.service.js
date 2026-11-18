/**
 * pptx-parser.service.js — 轻量 .pptx 文字提取（v4.3.0 D3）
 *
 * 方案：jszip 解压 + 提取 ppt/slides/slideN.xml 的 <a:t> 文本节点
 * 不引入新依赖（jszip 已在 node_modules）
 * 原生文字逐页保留；图片仅记录可回查证据，未进行 OCR 时绝不声称理解图片。
 */

const JSZip = require('jszip');
const path = require('path').posix;
const evidence = require('./office-extraction-evidence');

/**
 * 从 buffer 解析 .pptx，返回每页文字数组
 * @param {Buffer|Uint8Array} buffer
 * @returns {Promise<{ slides: string[], totalChars: number, slideCount: number }>}
 */
async function parsePptxBuffer(buffer, { includeVisualPages = false, reviewerImageText = [] } = {}) {
  const zip = await JSZip.loadAsync(buffer);
  // 提取所有 ppt/slides/slideN.xml（N 排序）
  let slideFiles = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide(\d+)\.xml$/.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml$/)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml$/)?.[1] || 0);
      return na - nb;
    });

  let slideOrder = 'numeric-part-fallback';
  const presentation = zip.file('ppt/presentation.xml'), presentationRels = zip.file('ppt/_rels/presentation.xml.rels');
  if (presentation && presentationRels) {
    const rels = evidence.relationships(await presentationRels.async('string'), 'ppt');
    const ids = [...(await presentation.async('string')).matchAll(/<p:sldId\b[^>]*>/g)].map(m=>evidence.attributes(m[0])['r:id']);
    slideFiles = ids.map(id => rels.get(id));
    if (slideFiles.some(p=>!p || !zip.file(p) || !/^ppt\/slides\/[^/]+\.xml$/.test(p))) throw new Error('PPT 页面顺序引用不完整，不能可靠定位原页');
    slideOrder = 'presentation-order';
  }
  const slides=[],pages=[],budget={remaining:evidence.MAX_EVIDENCE_CHARS},tableBudget={remaining:20000};
  const preview=includeVisualPages?{remaining:evidence.MAX_PREVIEW_BYTES,pages:[]}:null;
  let originalChars=0;
  for(const [i,fname] of slideFiles.entries()) {
    const xml=await zip.file(fname).async('string'),locator=`slide:${i+1}`;
    const all=evidence.paragraphs(xml,locator+'/');
    originalChars+=all.reduce((n,p)=>n+p.text.length,0);
    const parts=evidence.boundParagraphs(all,budget),text=parts.map(p=>p.text).join('\n');
    const relFile=zip.file(path.join(path.dirname(fname),'_rels',path.basename(fname)+'.rels'));
    const rels=evidence.relationships(relFile?await relFile.async('string'):'',path.dirname(fname));
    const visuals=await evidence.embeddedVisuals(zip,xml,rels,locator+'/',preview);
    const tables=[...xml.matchAll(/<a:tbl\b[\s\S]*?<\/a:tbl>/g)].map((m,n)=>({locator:`${locator}/table:${n+1}`,origin:'native-table',rows:[...m[0].matchAll(/<a:tr\b[\s\S]*?<\/a:tr>/g)].map(r=>[...r[0].matchAll(/<a:tc\b[\s\S]*?<\/a:tc>/g)].map(c=>evidence.boundParagraphs(evidence.paragraphs(c[0],''),tableBudget).map(p=>p.text).join('\n'))),contentMayBeTruncated:tableBudget.remaining===0}));
    slides.push(text);
    pages.push({pageNumber:i+1,locator,part:fname,text,nativeText:text,textSha256:evidence.sha256(text),paragraphs:parts,tables,visuals,truncated:parts.length<all.length||parts.some(p=>p.truncated)});
  }
  const visuals=pages.flatMap(p=>p.visuals);
  evidence.attachReviewerImageText(pages,reviewerImageText,evidence.sha256(buffer));
  return {slides,totalChars:slides.reduce((n,s)=>n+s.length,0),slideCount:slides.length,
    extractionEvidence:{schemaVersion:1,format:'pptx',sourceSha256:evidence.sha256(buffer),locatorScheme:'presentation-slide-and-native-paragraph',pages,coverage:evidence.coverage(originalChars,evidence.MAX_EVIDENCE_CHARS-budget.remaining,visuals,{slideOrder})},
    ...(preview?{visualPreviews:{kind:'embedded-image-not-full-page',sampledImages:preview.pages.length,totalImages:visuals.length,pages:preview.pages}}:{})};
}

/**
 * 转换成给 AI 的"风格参考文本"
 * 包含：总页数 / 每页字数 / 每页 30 字内摘要（让 AI 看排版疏密 + 内容详略，不抄具体文字）
 */
function formatForStyleReference({ slides, slideCount, totalChars }) {
  const lines = [
    `[PPT 风格参考 · 共 ${slideCount} 页 · 总文字量 ${totalChars} 字]`,
    `平均每页 ${Math.round(totalChars / Math.max(1, slideCount))} 字（参考详略密度）`,
    '',
    '─── 每页结构 ───',
  ];
  slides.forEach((s, i) => {
    const preview = s.length > 80 ? s.slice(0, 80) + '…' : s;
    lines.push(`第 ${i + 1} 页（${s.length} 字）：${preview}`);
  });
  return lines.join('\n');
}

function formatForContentReference({slides,extractionEvidence}) {
  return slides.map((s,i)=>`[第 ${i+1} 页 · slide:${i+1} · 原生文字]\n${s||'（本页没有可提取的原生文字，图片内容尚未识别）'}`+(extractionEvidence?.pages?.[i]?.imageText||[]).map(p=>`\n[${p.locator} · 人工补充图中文字 · 待核对]\n${p.text}`).join('')).join('\n\n');
}
module.exports = { parsePptxBuffer, formatForStyleReference, formatForContentReference };
