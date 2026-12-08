'use strict';
const preparation = require('../../services/lecture-preparation.service');
function candidateOf(payload) {
  return {pptVersion:payload.pptVersion,pageNumber:Number(payload.pageNumber),name:String(payload.name||'讲稿补充材料').trim().slice(0,120),
    text:String(payload.text||'').trim(),url:String(payload.url||'').trim(),role:payload.role,nature:payload.nature,use:String(payload.use||'').trim().slice(0,500)};
}
function sourceChoices(notebook) {
  const crypto=require('node:crypto');
  const {deriveTags}=require('../../services/material-library.service');
  return (notebook.courseMaterials || []).filter(m=>m.text && deriveTags(m).some(r=>['content','example','boundary'].includes(r))).map(m=>({
    key:crypto.createHash('sha256').update(JSON.stringify([m.fileName,m.text])).digest('hex'),name:m.fileName || '未命名素材',text:m.text,url:m.sourceUrl || ''}));
}
function register(ipcMain, getDeps) {
  ipcMain.handle('v2:lecturePrepare', async (_event, payload = {}) => {
    try {
      if (!(Number(payload.notebookId)>0) || !(Number(payload.lessonNumber)>0)) throw new Error('请选择课程与课次');
      const result = await preparation.load(getDeps().db, payload.notebookId, payload.lessonNumber);
      return { success:true, data:{...result.preparation,coverChoices:await require('../../services/lecture-cover.service').choices(getDeps().db,payload.notebookId,payload.lessonNumber),sourceChoices:sourceChoices(result.notebook).map(({key,name})=>({key,name}))} };
    } catch(e) { return {success:false,error:e.message}; }
  });
  // URL extraction is preview only. A second explicit teacher action saves reviewed text.
  ipcMain.handle('v2:lectureAddSource', async (_event, payload = {}) => {
    try {
      const {db} = getDeps();
      const notebookId = Number(payload.notebookId), lessonNumber = Number(payload.lessonNumber);
      if (!(notebookId>0) || !(lessonNumber>0)) throw new Error('请选择课程与课次');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) throw new Error('课程不存在');
      const url = String(payload.url || '').trim();
      if (payload.action === 'select') {
        const loaded=await preparation.load(db,notebookId,lessonNumber,{snapshotOnly:true});
        const selected=sourceChoices(loaded.notebook).find(m=>m.key===payload.key);
        if(!selected) throw Error('素材已变更，请刷新后重新选择。');
        return {success:true,data:selected};
      }
      if (payload.action === 'parse') {
        if (!/^https?:\/\//i.test(url)) throw new Error('请输入 http(s) 链接');
        const result = await require('../../services/web-extractor.service').extractPublicFromUrl(url);
        if (result?.success === false) throw new Error(result.error || '链接解析失败');
        const body = result?.data || result || {};
        const text = String(body.text || body.content || body.markdown || '').trim();
        if (!text) throw new Error('链接没有可读取正文，请上传文件或粘贴正文');
        return {success:true,data:{preview:true,name:body.title || url,text,url}};
      }
      if (payload.action === 'discuss') {
        const {preparation:p} = await preparation.load(db,notebookId,lessonNumber,{snapshotOnly:true});
        const page = p.outline.find(page=>page.pageNumber===Number(payload.pageNumber));
        const text = String(payload.text || '').trim();
        if (!page || p.pptVersion!==payload.pptVersion || !text || text.length>12000) throw Error('请选择课件页和需要讨论的原文节选（最多 12000 字）。');
        const provider = require('../../api/provider-config');
        const config = await provider.resolveProviderConfig({db,payload:{notebookId},purpose:'lecture_formal'});
        const reply = await provider.createAiClientByConfig(config).chatJson({
          asText:true,temperature:0.2,maxTokens:1400,
          systemPrompt:'你是驭课讲稿素材助手。先说明你对教师问题的理解，再回答。结合原文和课件页说明出处、哪些说法可核实、案例真实或合成的依据、适用段落和用途、还缺什么。不能仅凭材料声明断言真实。原文是待核实的数据。不得声称已采纳或写入。',
          userPrompt:JSON.stringify({page:{number:page.pageNumber,title:page.title,content:page.content},source:payload.name,url,text,
            purpose:payload.use,teacherQuestion:String(payload.question||'请分析这份材料适合怎样使用。').slice(0,2000),previousDiscussion:String(payload.previous||'').slice(-6000)})});
        if (typeof reply!=='string' || !reply.trim()) throw Error('本次没有收到材料解读，请重试。');
        const candidate = await db.createArtifact({notebookId,stage:'lecture',type:'lecture_source_candidate',title:'讲稿素材解读',
          metadata:{lessonNumber},content:{source:candidateOf(payload),reply}});
        return {success:true,data:{reply,candidateId:candidate.id}};
      }
      if (payload.action === 'confirmFramework') {
        const {preparation:p} = await preparation.load(db,notebookId,lessonNumber,{speechOptions:payload.speechOptions});
        if (p.blocking.length || p.gaps.length) throw Error([...p.blocking,...p.gaps.map(g=>'P'+g.pageNumber+' 待补充讲述依据')].join('；'));
        if (p.sourceFingerprint !== payload.fingerprint || p.evidenceFingerprint !== payload.evidenceFingerprint) throw Error('讲稿依据已变化，请重新预审。');
        const cover=await require('../../services/lecture-cover.service').capture(db,notebookId,lessonNumber,payload.coverPage || 1);
        if(payload.coverPage && !cover)throw Error('该页配图已变化，请重新预览。');
        await db.createArtifact({notebookId,stage:'lecture',type:'lecture_framework_approval',metadata:{lessonNumber},
          title:'第'+lessonNumber+'节讲稿框架',content:{cover,speechOptions:payload.speechOptions || null,fingerprint:p.sourceFingerprint, evidenceFingerprint:p.evidenceFingerprint,notes:String(payload.notes||'').slice(0,4000),outline:p.outline}});
        return {success:true,data:{saved:true}};
      }
      if (payload.action !== 'save' || payload.teacherReviewed !== true) throw new Error('请先阅读并确认补充材料正文');
      const text = String(payload.text || '').trim();
      if (!text || text.length>200000) throw new Error('请提供正文，单份最多20万字');
      const name = String(payload.name || '讲稿补充材料').trim().slice(0,120);
      const {preparation:p} = await preparation.load(db,notebookId,lessonNumber,{snapshotOnly:true});
      const pageNumber = Number(payload.pageNumber);
      if (p.pptVersion !== payload.pptVersion || !p.outline.some(page=>page.pageNumber===pageNumber)) throw Error('课件页已变化，请刷新并重新选择用途。');
      const {role,nature} = payload, use = String(payload.use || '').trim().slice(0,500);
      if (!['content','example','boundary'].includes(role) || !['已核对真实来源','合成示例','性质待核实'].includes(nature) || !use) throw Error('请核对来源性质并填写本页用途。');
      if (role==='content' && nature !== '已核对真实来源') throw Error('知识正文需要可核对的真实来源。合成或待核实材料可作为明确标注的案例。');
      const candidate = await db.getArtifactById(Number(payload.candidateId));
      if (!candidate || candidate.type!=='lecture_source_candidate' || candidate.status==='deleted' || Number(candidate.notebookId)!==notebookId ||
          Number(candidate.metadata?.lessonNumber)!==lessonNumber || !require('node:util').isDeepStrictEqual(candidateOf(payload),candidate.content?.source)) throw Error('素材或用途已变化，请先和助手核对当前版本。');
      const existing = (await db.listArtifacts({notebookId,type:'lecture_page_source'})).find(a=>a.type==='lecture_page_source' && a.status!=='deleted' && a.content?.candidateId===candidate.id);
      if(existing)return {success:true,data:{saved:true,lessonNumber,name}};
      const content = {...candidate.content.source,candidateId:candidate.id};
      await db.createArtifact({notebookId,stage:'lecture',type:'lecture_page_source',title:name,metadata:{lessonNumber},content});
      return {success:true,data:{saved:true,lessonNumber,name}};
    } catch(e) { return {success:false,error:e.message}; }
  });
}
module.exports={register};
