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
    const newImage = path.join(tmp, 'adopted.png');
    await sharp({create:{width:80,height:120,channels:3,background:'#cc7530'}}).png().toFile(newImage);
    for (const imagePlacement of ['left','right','bottom']) {
      const [page] = normalizePageList([{title:'学习目标',keyContent:['识别目标'],teacherLayout:{fontScale:1.2,imagePlacement},
        diagram:{diagramType:'table',headers:['活动'],rows:[['原表内容']]},imageSource:'diagram',imagePath:img,
        extraIllustration:{imagePath:newImage},editDraft:{title:'未采用候选'}}]);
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
      // Follow the actual picture relationship, as PowerPoint does when displaying this page.
      const picture = xml.match(/<p:pic>[\s\S]*?<\/p:pic>/g).find(block => block.includes('yk-extra-image'));
      const id = picture.match(/r:embed="([^"]+)"/)[1];
      const rels = await zip.file('ppt/slides/_rels/slide1.xml.rels').async('string');
      const relationship = rels.match(/<Relationship\s[^>]+>/g).find(rel => rel.includes('Id="'+id+'"'));
      const part = path.posix.join('ppt/slides',relationship.match(/Target="([^"]+)"/)[1]);
      assert.deepEqual(await zip.file(part).async('nodebuffer'),await fs.readFile(newImage),'extra picture must contain the exact adopted bytes');
      assert(!xml.includes('未采用候选'));
    }
    console.log('PASS: adopted slide, native editable table, extra illustration and all three placements in PPTX');
  } finally {await fs.rm(tmp,{recursive:true,force:true});}
}
verify().catch(error => {console.error(error);process.exitCode=1;});
