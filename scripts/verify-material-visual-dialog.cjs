'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const sharp = require('sharp');
async function main() {
  const bytes = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#185555' } }).png().toBuffer();
  const dataUrl = 'data:image/png;base64,' + bytes.toString('base64');
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
    import Dialog from './src/renderer/src/v2/MaterialOriginalDialog';
    import Understanding from './src/renderer/src/v2/MaterialUnderstandingPanel';
    window.calls=[]; window.root=createRoot(document.getElementById('root'));
    window.mount=(fail=false)=>window.root.render(<Dialog notebookId={5} material={{id:'m1',fileName:'合成图课件.pptx',text:'原生上下文'}}
      citation={{materialId:'m1',locator:'slide:1/image:1/ocr/part:1',origin:'ocr-model',imageSha256:'${'b'.repeat(64)}',sourceSha256:'${'a'.repeat(64)}',excerpt:'AI识别的图中文字'}}
      api={{getMaterialVisualV2:async payload=>{window.calls.push(payload);return fail?{success:false}:{success:true,data:{dataUrl:${JSON.stringify(dataUrl)},imageSha256:'${'b'.repeat(64)}'}}}}} onClose={()=>{window.dialogClosed=true}}/>);window.mount();
    const draft={draftId:99,expectedFingerprint:'fp',scheduleFingerprint:'sp',summary:'已读文字，剩余图片可继续',suggestions:[],pairs:[],conflicts:[],coverage:{totalCharacters:10,coveredCharacters:10,totalChunks:1,coveredChunks:1,unrecognizedImageText:2,eligibleUnrecognizedImageText:2}};
    window.mountResume=()=>window.root.render(<Understanding notebookId={5} materialFingerprint="fp" materials={[{id:'m1',fileName:'合成图课件.pptx'}]} preparationStep="classify" savedUnderstanding={{latestDraft:draft}} api={{draftMaterialUnderstandingV2:async payload=>{window.resumePayload=payload;return {success:true,data:{...draft,draftId:100,coverage:{...draft.coverage,unrecognizedImageText:0,eligibleUnrecognizedImageText:0}}}}}}/>);`;
  const bundle = await build({ stdin: { contents: entry, resolveDir: path.resolve(__dirname, '..'), loader: 'jsx' }, bundle: true, write: false, loader: { '.png': 'dataurl', '.webp': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' } });
  const found = require('../src/server/browser-shim').findChromium();
  const executablePath = typeof found === 'string' ? found : found?.executablePath;
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<div id="root"></div>'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByText('AI 识别文字，待老师核对', { exact: true }).waitFor();
    const image = page.getByAltText('这段AI识别文字对应的已保存原图'); await image.waitFor();
    await page.waitForFunction(() => document.querySelector('img')?.naturalWidth === 32);
    assert.deepEqual(await page.evaluate(() => window.calls[0]), { notebookId: 5, materialId: 'm1', locator: 'slide:1/image:1/ocr/part:1', expectedSourceSha256: 'a'.repeat(64), expectedImageSha256: 'b'.repeat(64) });
    await page.evaluate(() => window.mount(true));
    await page.getByRole('alert').waitFor(); assert.equal(await page.locator('img').count(), 0, '失败不能留旧图误导老师');
    await page.getByText('AI识别的图中文字', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭原文' }).click(); assert.equal(await page.evaluate(() => window.dialogClosed), true);
    await page.evaluate(() => window.mountResume());
    await page.getByRole('button', { name: '继续识别剩余图中文字（2 处）' }).click();
    await page.waitForFunction(() => window.resumePayload?.continueVisualDraftId === 99);
    assert.equal(await page.evaluate(() => window.resumePayload.expectedFingerprint), 'fp');
    await page.getByRole('button', { name: '继续识别剩余图中文字（2 处）' }).waitFor({state:'detached'});
    assert.deepEqual(errors, []);
    console.log('PASS actual browser original-image dialog: exact SHA/locator API payload, decoded image shown alongside AI pending label, failure removes stale image, close action. Mock read API only.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
