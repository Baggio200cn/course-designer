/**
 * import-replace.handlers.js — 导入替代生成（v4.8 第④批 · 老师拍板 C 方案 · 2026-09-06）
 *
 * 老师场景：「我手上已经有课件，只想要讲稿。」教学设计与讲稿早有导入入口（v2:importDesign / v2:importLectureArtifact），
 * 课件一直没有——这里补上：老师的 .pptx → 逐页文字 → 课件页骨架 → 走**同一个** v2:confirmPptStage 确认
 * （userForceAccept：老师自己的课件不按 AI 生成的页数门槛卡），产物标 metadata.imported = { sourceKind:'老师导入' … }。
 * 事实链不断：下游讲稿仍"基于课件逐页"，只是课件的来源换成老师。
 *
 * 只提取文字，不搬图片（与风格参考解析同一 pptx-parser；图片再大都无关）。
 */
const path = require('path');
const { invokeHandler } = require('../_invoke');

function bufferFrom({ base64, filePath }) {
  if (base64) return Buffer.from(String(base64), 'base64');
  const p = String(filePath || '').trim();
  if (!p) throw new Error('文件内容为空');
  if (!path.isAbsolute(p)) throw new Error('文件路径无效');
  if (global.__yukeFileReadGuard) global.__yukeFileReadGuard(p);   // Web 版路径越权闸（与 system.handlers 同一钩子）
  const fs = require('fs');
  const st = fs.statSync(p);
  if (!st.isFile()) throw new Error('不是文件');
  return fs.readFileSync(p);
}

/** 逐页文字 → 课件页骨架（纯函数，供断言） */
function slidesToPages(slides, { courseName = '课程', lessonNumber = 0 } = {}) {
  const list = Array.isArray(slides) ? slides : [];
  return list.map((line, i) => {
    const parts = String(line || '').split(' · ').map((s) => s.trim()).filter(Boolean);
    const title = (parts[0] || `第 ${i + 1} 页`).slice(0, 60);
    const key = parts.slice(1, 7);
    const last = i === list.length - 1;
    return {
      pageNumber: i + 1,
      pageType: i === 0 ? '封面页' : (last && list.length > 2 ? '总结页' : '内容页'),
      title,
      keyContent: key,
      summary: key.join('；').slice(0, 200),
      needImage: false,            // 老师自己的课件不再配 AI 图
      imagePrompt: `${courseName}·${title}：老师导入课件，保留原版式，不配图。`,
      _lessonNumber: Number(lessonNumber) || 0,
      _imported: true,
    };
  });
}

function isConfirmed(a) { return a && a.status !== 'deleted' && a.confirmed === true && ['confirmed', 'exported', 'review_needed'].includes(String(a.status || '')); }
function lessonNumberOf(a) { const m = a.metadata || {}; return Number(m.lessonNumber) || Number(m.lessonContext && m.lessonContext.lessonNumber) || Number(a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber) || 0; }

function register(ipcMain, getDeps) {
  ipcMain.handle('v2:importPptOutline', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!Number.isFinite(lessonNumber) || lessonNumber <= 0) return { success: false, error: '请先选这份课件属于第几节' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const filename = String(payload.filename || '');
      if (!/\.pptx$/i.test(filename)) return { success: false, error: '只支持 .pptx（.ppt 请先在 PowerPoint 另存为 .pptx）' };

      const { parsePptxBuffer } = require('../../services/pptx-parser.service');
      const parsed = await parsePptxBuffer(bufferFrom(payload));
      if (!parsed || parsed.slideCount === 0) return { success: false, error: '未提取到任何幻灯片（文件可能损坏或加密）' };

      // 本节上下文：优先已确认的教学设计，其次进度表行
      const arts = await db.listArtifacts({ notebookId });
      const design = arts.filter((a) => a.type === 'design_doc' && isConfirmed(a) && lessonNumberOf(a) === lessonNumber).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
      let topic = design ? String((design.metadata || {}).topic || (design.content && design.content.lessonMeta && design.content.lessonMeta.topic) || '') : '';
      let totalHours = design ? (Number((design.metadata || {}).theoryHours) || 0) + (Number((design.metadata || {}).practiceHours) || 0) : 0;
      if (!topic || !totalHours) {
        const sch = arts.filter((a) => a.type === 'schedule_table' && isConfirmed(a)).sort((a, b) => Number(b.id) - Number(a.id))[0];
        const row = sch && sch.content && Array.isArray(sch.content.schedule) ? sch.content.schedule.find((r) => Number(r.session) === lessonNumber) : null;
        if (row) { topic = topic || String(row.content || ''); totalHours = totalHours || Number(row.hours) || 0; }
      }
      const courseName = notebook.name || '课程';
      const pages = slidesToPages(parsed.slides, { courseName, lessonNumber });
      const templateKey = String(payload.templateKey || 'magazine_editorial');

      const c = await invokeHandler('v2:confirmPptStage', {
        notebookId, pptPages: pages, templateKey,
        lessonContext: { lessonNumber, topic, totalHours: totalHours || undefined },
        userForceAccept: true,    // 老师自己的课件：不按 AI 生成的页数门槛卡
      });
      if (!c || !c.success) return { success: false, error: `确认导入课件失败：${(c && c.error) || '未知'}` };

      const after = (await db.listArtifacts({ notebookId })).filter((a) => a.type === 'ppt_outline' && a.stage === 'ppt' && isConfirmed(a) && lessonNumberOf(a) === lessonNumber).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
      if (after) {
        const meta = { ...(after.metadata || {}), imported: { sourceKind: '老师导入', fileName: filename, slideCount: parsed.slideCount, totalChars: parsed.totalChars, at: new Date().toISOString() } };
        if (meta.autoPath) meta.autoPath = { ...meta.autoPath, reviewed: true, replacedByImport: true };
        await db.updateArtifact(after.id, { metadata: meta });
      }
      return { success: true, data: { artifactId: after ? after.id : null, lessonNumber, topic, slideCount: parsed.slideCount, pageCount: pages.length, forceAccepted: Boolean(c.data && c.data.pptForceAccepted) } };
    } catch (e) {
      console.error('[v2:importPptOutline]', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register, slidesToPages };
