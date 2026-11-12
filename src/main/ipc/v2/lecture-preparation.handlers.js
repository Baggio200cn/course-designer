'use strict';
const preparation = require('../../services/lecture-preparation.service');
function register(ipcMain, getDeps) {
  ipcMain.handle('v2:lecturePrepare', async (_event, payload = {}) => {
    try {
      if (!(Number(payload.notebookId)>0) || !(Number(payload.lessonNumber)>0)) throw new Error('请选择课程与课次');
      const result = await preparation.load(getDeps().db, payload.notebookId, payload.lessonNumber);
      return { success:true, data:result.preparation };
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
      if (payload.action === 'parse') {
        if (!/^https?:\/\//i.test(url)) throw new Error('请输入 http(s) 链接');
        const result = await require('../../services/web-extractor.service').extractPublicFromUrl(url);
        if (result?.success === false) throw new Error(result.error || '链接解析失败');
        const body = result?.data || result || {};
        const text = String(body.text || body.content || body.markdown || '').trim();
        if (!text) throw new Error('链接没有可读取正文，请上传文件或粘贴正文');
        return {success:true,data:{preview:true,name:body.title || url,text,url}};
      }
      if (payload.action !== 'save' || payload.teacherReviewed !== true) throw new Error('请先阅读并确认补充材料正文');
      const text = String(payload.text || '').trim();
      if (!text || text.length>200000) throw new Error('请提供正文，单份最多20万字');
      const name = String(payload.name || '讲稿补充材料').trim().slice(0,120);
      const material = { kind:'教材原文', tags:['content'], fileName:`第${lessonNumber}课-${name}`, text, chars:text.length, sourceUrl:url || undefined, adoptedAt:new Date().toISOString() };
      const materials = Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [];
      if (!materials.some(m => m.fileName===material.fileName && m.text===text)) await db.updateNotebook(notebookId,{courseMaterials:[...materials,material]});
      return {success:true,data:{saved:true,lessonNumber,name:material.fileName}};
    } catch(e) { return {success:false,error:e.message}; }
  });
}
module.exports={register};
