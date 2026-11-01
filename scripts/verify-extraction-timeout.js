'use strict';
const assert = require('node:assert/strict');
const { postJsonWithRetry } = require('../src/main/api/request-utils');
(async () => {
  const original = global.fetch;
  let calls = 0;
  try {
    global.fetch = async (url, { signal }) => {
      calls++;
      return { ok: true, text: () => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('body aborted')), {once:true});
      }) };
    };
    await assert.rejects(postJsonWithRetry('https://example.invalid', 'test', {},
      {retries:0, timeoutMs:30, timeoutIncludesBody:true}), e=>e.code==='TIMEOUT');
    assert.equal(calls,1);
    global.fetch = async () => ({ok:true,text:async ()=>' {"ok":true} '});
    assert.deepEqual(await postJsonWithRetry('https://example.invalid','test',{},
      {retries:0,timeoutMs:100,timeoutIncludesBody:true}),{ok:true});
    console.log('Extraction whole-response timeout and no-retry checks passed');
  } finally { global.fetch = original; }
})().catch(e=>{console.error(e);process.exitCode=1;});
