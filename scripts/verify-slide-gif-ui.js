'use strict';
const assert = require('assert/strict');
const path = require('path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
(async () => {
  const bundle = await build({ stdin: { resolveDir: path.resolve(__dirname, '..'), loader: 'jsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import SlideGifTool from './src/renderer/src/v2/SlideGifTool';
    window.calls=[];window.current=null;window.applied=null;
    const ok=data=>({success:true,data});
    const api={slideGifSources:async()=>ok({steps:['读取资料','核对证据'],videos:[{id:7,name:'已保存演示.mp4'}]}),
      slideGifStatus:async()=>ok(window.current),
      generateSlideGif:async p=>{window.calls.push(p);window.current={id:8,state:'ready',animatedImagePath:'/animation.gif',message:'候选已完成'};return ok(window.current);},
      cancelSlideGif:async()=>ok({cancelled:true}),
      applySlideGif:async p=>{window.applied=p;return ok({patch:{imagePath:'/animation.gif',animatedImagePath:'/animation.gif'},message:'已采用 GIF'});}};
    createRoot(document.getElementById('root')).render(<SlideGifTool api={api} notebookId={1} lessonNumber={2} page={{id:'p1'}} updateCurrentPage={p=>window.patch=p} toLocalImgSrc={x=>x}/>);
  ` }, bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' } });
  const browser = await chromium.launch({ executablePath: require('../src/server/browser-shim').findChromium(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('http://gif.test/**', r => r.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://gif.test/'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: '教学动图 GIF · 制作与预览' }).click();
    await page.getByText('读取资料', { exact: true }).waitFor();
    await page.getByRole('button', { name: '制作 GIF 候选', exact: true }).click();
    await page.getByRole('button', { name: '采用此 GIF 配图', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.applied), null, 'rendering must not implicitly adopt or confirm');
    await page.getByRole('button', { name: '采用此 GIF 配图', exact: true }).click();
    await page.waitForFunction(() => window.patch?.animatedImagePath === '/animation.gif');
    await page.getByLabel('GIF制作方式').selectOption('video');
    assert.equal(await page.getByRole('button', { name: '制作 GIF 候选', exact: true }).isEnabled(), false);
    await page.getByLabel('GIF视频来源').selectOption('7');
    await page.getByLabel('GIF起点').fill('1');
    await page.getByRole('button', { name: '制作 GIF 候选', exact: true }).click();
    assert.equal(await page.evaluate(() => window.calls.at(-1).resourceId), '7');
    assert.equal(await page.evaluate(() => window.calls.at(-1).start), 1);
    assert.deepEqual(errors, []);
    console.log('PASS: real GIF component clicks: open, steps candidate, explicit apply, existing-video selection; no model calls');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
