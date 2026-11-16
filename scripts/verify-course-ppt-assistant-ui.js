'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

async function main() {
  const bundle = await build({
    stdin: {
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import CoursePptAssistant from './src/renderer/src/v2/workbench/CoursePptAssistant.jsx';
        import StageSection, { StageDivider } from './src/renderer/src/v2/StageSection.jsx';
        const api = Object.fromEntries(['revisionReadV2', 'revisionSuggestV2', 'revisionApplyV2']
          .map(name => [name, payload => window.rpc(name, payload)]));
        const items = [
          { lessonNumber: 1, artifactId: 41, status: 'warn' },
          { lessonNumber: 2, artifactId: 42, status: 'warn' },
          { lessonNumber: 3, status: 'missing' },
        ];
        function Fixture() {
          const [session, updateSession] = useState({});
          const [shown, setShown] = useState(true);
          return <><StageDivider title="课次分隔标题" />
            <StageSection step={3} title="单节精修" defaultOpen={false} reveal>课件预览区</StageSection>
            <button onClick={() => setShown(value => !value)}>切换课件视图</button>
            {shown && <CoursePptAssistant api={api} notebookId={21} items={items} session={session}
              updateSession={updateSession} onSaved={() => window.rpc('refresh', {})} />}</>;
        }
        createRoot(document.getElementById('root')).render(<Fixture />);
      `,
      resolveDir: path.resolve(__dirname, '..'),
      loader: 'jsx',
    },
    bundle: true, write: false, outfile: 'test.js', loader: { '.webp': 'dataurl' },
  });
  const browser = await chromium.launch({ executablePath: require('../src/server/browser-shim').findChromium(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1290, height: 900 } });
    const calls = [];
    let fail = true;
    await page.exposeFunction('rpc', (name, payload) => {
      calls.push({ name, payload });
      if (name === 'refresh') return;
      const { lessonNumber } = payload;
      assert.equal(payload.notebookId, 21);
      assert.equal(payload.stage, 'ppt');
      if (name === 'revisionReadV2') return { success: true, data: { artifactId: 40 + lessonNumber, version: 'v1' } };
      if (name === 'revisionApplyV2') return { success: true, data: { saved: true } };
      if (lessonNumber === 2 && fail) { fail = false; return { success: false, error: '模型暂不可用' }; }
      return { success: true, data: {
        changes: ['title', 'summary'].map(field => ({ path: ['pages', 0, field], pageNumber: 1, before: '旧正文', text: '修订后的' + field })),
        pending: ['请核对考核依据'],
      } };
    });
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js')).text });
    await page.getByText('课次分隔标题', { exact: true }).waitFor();
    await page.getByText('课件预览区', { exact: true }).waitFor();
    await page.getByRole('button', { name: '选择全部' }).click();
    await page.getByRole('button', { name: '起草所选 2 节' }).click();
    await page.getByText('起草失败', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.name === 'revisionApplyV2').length, 0);
    await page.getByRole('button', { name: '查看结果' }).nth(1).click();
    await page.getByRole('button', { name: '重新起草本节' }).click();
    await page.getByText('仍需老师核对').waitFor();
    assert.deepEqual(calls.filter(call => call.name === 'revisionSuggestV2').map(call => call.payload.lessonNumber), [1, 2, 2]);
    await page.getByRole('button', { name: '切换课件视图' }).click();
    await page.getByRole('button', { name: '切换课件视图' }).click();
    await page.getByText('仍需老师核对').waitFor();
    await page.getByRole('textbox', { name: '告诉助手本节怎么处理' }).fill('保留评价维度，去掉未经确认的评分比例');
    await page.getByRole('button', { name: '按我的意见重新起草本节' }).click();
    await page.getByText('仍需老师核对').waitFor();
    const followup = calls.filter(call => call.name === 'revisionSuggestV2').at(-1).payload;
    assert.equal(followup.lessonNumber, 2);
    assert.match(followup.instruction, /去掉未经确认的评分比例/);
    fail = true;
    await page.getByRole('textbox', { name: '告诉助手本节怎么处理' }).fill('再核对一次');
    await page.getByRole('button', { name: '按我的意见重新起草本节' }).click();
    await page.getByRole('alert').filter({ hasText: '上次结果已保留' }).waitFor();
    await page.getByText(/修订后的title/).waitFor();
    await page.getByRole('checkbox', { name: '采用这处修改' }).first().check();
    await page.getByRole('button', { name: '采用所选修改并保存' }).click();
    await page.getByText('已保存 · 待重新确认', { exact: true }).waitFor();
    assert.deepEqual(calls.filter(call => call.name === 'revisionApplyV2').map(call => call.payload), [{
      notebookId: 21, stage: 'ppt', lessonNumber: 2, artifactId: 42, version: 'v1',
      changes: [{ path: ['pages', 0, 'title'], text: '修订后的title' }],
    }]);
    assert.equal(calls.filter(call => call.name === 'refresh').length, 1);
    console.log('PASS: two-lesson drafting, failed-lesson retry, selected field save and refresh');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
