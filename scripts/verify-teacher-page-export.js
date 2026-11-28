'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const JSZip = require('jszip');
const PptxGenJS = require('pptxgenjs');
const {normalizePageList} = require('../src/main/export/ppt')._internals;
const {addReferenceSlides} = require('../src/main/export/reference-slides');
const {buildTeacherSlide} = require('../src/shared/teacher-slide-layout');
const theme = require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));

async function verify() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'yuke-edited-slide-'));
  try {
    const img = path.join(tmp, 'illustration.png');
    await sharp({create:{width:120,height:80,channels:3,background:'#abcdee'}}).png().toFile(img);
    for (const imagePlacement of ['left','right','bottom']) {
      const [page] = normalizePageList([{title:'学习目标',keyContent:['识别目标'],teacherLayout:{fontScale:1.2,imagePlacement},
        diagram:{diagramType:'table',headers:['活动'],rows:[['原表内容']]},imageSource:'diagram',imagePath:img,
        extraIllustration:{imagePath:img},editDraft:{title:'未采用候选'}}]);
      assert.equal(page.editDraft, undefined);
      const plan = buildTeacherSlide(page,theme);
      assert.equal(plan.frames.length,2);
      const extra = plan.frames.find(f => f.role === 'extra');
      if(imagePlacement==='bottom') assert(extra.y > plan.textBox.y);
      else assert.equal(extra.x < plan.textBox.x,imagePlacement==='left');
      const ppt = new PptxGenJS();
      ppt.layout = 'LAYOUT_WIDE';
      await addReferenceSlides(ppt,[page],theme,[]);
      const zip = await JSZip.loadAsync(await ppt.write({outputType:'nodebuffer'}));
      const xml = await zip.file('ppt/slides/slide1.xml').async('string');
      for (const part of ['学习目标','识别目标','<a:tbl>','原表内容','yk-extra-image']) assert(xml.includes(part),part);
      assert(!xml.includes('未采用候选'));
    }
    console.log('PASS: adopted slide, native editable table, extra illustration and all three placements in PPTX');
  } finally {await fs.rm(tmp,{recursive:true,force:true});}
}
verify().catch(error => {console.error(error);process.exitCode=1;});
