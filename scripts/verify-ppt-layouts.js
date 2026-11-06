/** 2026-11-02: user approved removal of all preset slide renderers.
 * Keep this regression entry point; validate teacher theme and editable rendering instead.
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const rt = require('../src/shared/reference-theme');
const { addReferenceSlides } = require('../src/main/export/reference-slides');
const pipe = require('../src/main/script/ppt-pipeline-v2');
const theme = rt.resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
async function main() {
let count = 0;
for (const layoutType of pipe.VALID_LAYOUT_TYPES) {
  const texts = [], backgrounds = [];
  const ppt = { addSlide: () => ({ set background(v) { backgrounds.push(v.color); }, addText: (text, opts) => texts.push({ text, opts }), addImage: () => {}, addNotes: () => {} }) };
  await addReferenceSlides(ppt, [{ title: '科学依据', keyContent: ['完整的一条教学内容'], layoutType }], theme);
  assert(backgrounds.every(c => c === 'FFFFFF'));
  assert(texts.some(t => t.text === '科学依据' && t.opts.color === '465566'));
  assert(texts.some(t => t.text === '完整的一条教学内容'));
  count++;
}
await assert.rejects(() => addReferenceSlides({}, [], null), /未确认/);
assert(!fs.existsSync(require('path').join(__dirname, '../src/main/export/ppt-layouts.js')), 'preset renderers must be removed');
console.log(`PASS: ${count} content structures use confirmed theme, editable text retained, missing theme rejected, preset renderers removed`);

}
main().catch(err => { console.error(err); process.exitCode = 1; });
