'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const { STAGE_EXPORT } = require('./auto-archive.service');
const allowed = new Set(['design','lecture','quiz','homework']);

function validateSelection(stage, selection) {
  if (!allowed.has(stage) || !Array.isArray(selection) || !selection.length || selection.length > 200)
    throw Error('请选择本环节需要处理的课次。');
  const unique = new Set();
  for (const row of selection) {
    if (!Number.isSafeInteger(row?.lessonNumber) || row.lessonNumber < 1 || unique.has(row.lessonNumber))
      throw Error('课次选择无效或重复。');
    unique.add(row.lessonNumber);
  }
}
function currentRows(db, notebookId, stage) {
  return require('./stage-unit-review.service').readStageUnits(db,{notebookId,stage,includeSources:false});
}
async function prepareSelectedDrafts(db, {notebookId,stage,selection}) {
  validateSelection(stage,selection);
  const { lessons } = await currentRows(db,notebookId,stage);
  const items=[],skipped=[];
  for (const picked of selection) {
    const row=lessons.find(x=>x.lessonNumber===picked.lessonNumber);
    const reason=!row?'课程中找不到该课次':!row.upstreamReady?'上游资料待核对':
      row.status!=='missing'?'本节已有内容，请进入审阅修改':picked.sourceVersion!==row.sourceVersion?'上游已更新，请刷新选课清单':'';
    if (reason) { skipped.push({lessonNumber:picked.lessonNumber,reason}); continue; }
    let payload={topic:row.topic};
    if (stage==='lecture') {
      const {confirmedDesignFor,lessonMetaFromDesign}=require('../ipc/v2/batch-step.handlers');
      const design=await confirmedDesignFor(db,notebookId,row.lessonNumber);
      if (!design) { skipped.push({lessonNumber:row.lessonNumber,reason:'缺本节已确认的教学设计'}); continue; }
      payload={lessonMeta:lessonMetaFromDesign(design)};
    }
    items.push({lessonNumber:row.lessonNumber,payload,sourceVersion:row.sourceVersion});
  }
  return {items,skipped};
}
function eligibleExport(row,picked) {
  return row && row.upstreamReady && row.status==='confirmed' && !row.units.some(unit=>unit.needsReview) && row.artifactId===picked.artifactId &&
    row.version===picked.version && row.sourceVersion===picked.sourceVersion;
}
async function exportSelected(db,{notebookId,stage,selection}) {
  validateSelection(stage,selection);
  const {lessons}=await currentRows(db,notebookId,stage);
  const nb=await db.getNotebookById(notebookId);
  if (!nb) throw Error('课程不存在或无权访问');
  const items=await db.getArtifactsByNotebook(notebookId);
  const spec=STAGE_EXPORT[stage];
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yuke-selected-export-'));
  const files=[], skipped=[], candidates=[];
  let bytes=0;
  try {
    for (const selected of selection) {
      const lessonNumber=selected.lessonNumber, row=lessons.find(x=>x.lessonNumber===lessonNumber);
      if (!eligibleExport(row,selected)) {skipped.push({lessonNumber,reason:'本节或上游已变化，请重新确认'});continue;}
      const artifact=items.find(a=>Number(a.id)===Number(row.artifactId) && a.type===spec.type);
      if (!artifact || require('./artifact-revision.service').version(artifact)!==row.version) {
        skipped.push({lessonNumber,reason:'当前产物版本已变化'}); continue;
      }
      const makeFile=async(name,writer)=>{
        const outputPath=path.join(tmp,lessonNumber+'-'+name);
        files.push(outputPath);
        await writer(outputPath);
        const info=await fs.stat(outputPath);
        bytes+=info.size;
        if (bytes>32*1024*1024) throw Error('本次输出超过 32 MB，请减少课次后分批下载');
        return [name,await fs.readFile(outputPath)];
      };
      try {
        const entries=[];
        if(stage==='quiz'){
          const questions=require('../export/quiz-classroom-html').normalizeForHtml(artifact.content);
          if(!questions.length)throw Error('本节没有可输出的题目');
          const student=questions.map(q=>[q.n+'. '+q.stem,...q.options.map(o=>o.key+'　'+o.text)].join('\n')).join('\n\n');
          const answers=questions.map(q=>q.n+'. '+q.correctAnswer+'\n'+q.explanation).join('\n\n');
          entries.push(['学生题卷.txt',student],['教师答案与解析.txt',answers]);
          entries.push(await makeFile('教师课堂互动.html',outputPath=>spec.run({nb,artifact,outputPath,items,lessonNumber,db})));
        }else{
          const filename=stage==='homework'?'学生作业.docx':spec.label+spec.ext;
          entries.push(await makeFile(filename,outputPath=>spec.run({nb,artifact,outputPath,items,lessonNumber,db})));
          if(stage==='homework')entries.push(await makeFile('教师评价与参考.docx',outputPath=>
            require('../export/homework-word').exportHomeworkWord({homeworkSet:artifact.content,
              meta:{courseName:nb.name,lessonNumber},version:'teacher',outputPath})));
        }
        candidates.push({selected,entries});
      }catch(e){if(bytes>32*1024*1024)throw e;skipped.push({lessonNumber,reason:'本节导出失败，请单节检查生成内容'});}
    }
    const fresh=(await currentRows(db,notebookId,stage)).lessons;
    const zip=new JSZip(), exported=[];
    for(const {selected,entries} of candidates){
      const ln=selected.lessonNumber;
      if(!eligibleExport(fresh.find(r=>r.lessonNumber===ln),selected)){skipped.push({lessonNumber:ln,reason:'输出期间版本已变化'});continue;}
      for(const [name,data] of entries)zip.file('第'+ln+'节/'+name,data);
      exported.push(ln);
    }
    if(!exported.length)return {exported,skipped};
    if(skipped.length)zip.file('未输出课次.txt',skipped.map(s=>'第'+s.lessonNumber+'节　'+s.reason).join('\n'));
    const filename=spec.label+'-已确认课次.zip';
    const archiveBytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
    const receipt=await require('./course-delivery.service').recordExport(db,{
      notebookId,stage,filename,bytes:archiveBytes,
      selection:candidates.filter(c=>exported.includes(c.selected.lessonNumber)).map(c=>c.selected),
    });
    return {exported,skipped,filename,base64:archiveBytes.toString('base64'),receipt};
  }finally{
    for(const f of files)await fs.unlink(f).catch(e=>{if(e.code!=='ENOENT')throw e;});
    await fs.rmdir(tmp);
  }
}
module.exports={prepareSelectedDrafts,exportSelected,eligibleExport};
