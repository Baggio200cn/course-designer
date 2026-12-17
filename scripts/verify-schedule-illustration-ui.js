'use strict';
const assert = require('node:assert/strict');
const path = require('path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
(async () => {
  const bundle = await build({ stdin: { contents: `
    import React, {useState} from 'react'; import {createRoot} from 'react-dom/client';
    import Stage from './src/renderer/src/v2/ScheduleStage.jsx';
    window.__YUKE_WEB__={base:'/yuke'}; window.calls=[]; window.fail=true;
    function Test(){const [state,setState]=useState({artifactId:123,schedule:{header:{courseName:'测试课程',totalHours:2,hoursPerSession:2},schedule:[{chapter:'一',chapterTitle:'主题',session:1,hours:2,content:'练习'}]}});
      const api={generateScheduleV2:async(p)=>{window.calls.push(p);return {success:true,data:{illustration:window.fail?{status:'failed',error:'模拟配图失败'}:{status:'ready',imagePath:'/course/test.png'}}};}};
      return <Stage notebookId={456} scheduleState={state} setScheduleState={setState} api={api} artifacts={[]} dt={String} courseName="测试课程"/>;
    } createRoot(document.getElementById('root')).render(<Test/>);
  `, resolveDir: path.resolve(__dirname, '..'), loader: 'jsx' }, loader: { '.png': 'dataurl', '.webp': 'dataurl' }, outfile: 'schedule-test.js', bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' } });
  const browser = await chromium.launch({ executablePath: require('../src/server/browser-shim').findChromium(), headless: true });
  try {
    const page = await browser.newPage();
    await page.route('http://yuke.test/**', route => route.request().url().includes('/files?')
      ? route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64') })
      : route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://yuke.test/');
    for (const css of bundle.outputFiles.filter(file => file.path.endsWith('.css'))) await page.addStyleTag({content:css.text});
    await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js')).text });
    const button = page.getByRole('button', { name: '生成 / 补生成 Seedream 配图', exact: true });
    await button.click(); await page.getByText('模拟配图失败', { exact: true }).waitFor();
    await page.evaluate(() => { window.fail = false; }); await button.click();
    await page.getByAltText('教学进度表课程主题配图').waitFor();
    await page.waitForFunction(() => document.querySelector('img[alt="教学进度表课程主题配图"]')?.naturalWidth > 0);
    assert.match(await page.getByAltText('教学进度表课程主题配图').getAttribute('src'), /^\/yuke\/files\?p=/);
    assert.deepEqual(await page.evaluate(() => window.calls), [{ notebookId: 456, artifactId: 123, illustrationOnly: true }, { notebookId: 456, artifactId: 123, illustrationOnly: true }]);
    assert.equal(await button.count(), 0);
    console.log('Schedule UI: actual clicks, failure visibility, image-only retry and saved image preview passed.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
