'use strict';
const assert = require('node:assert/strict');
const {extract} = require(process.env.YUKE_VERIFY_SOURCE_MODULE || '../src/main/services/lecture-public-source.service');

async function verify(url) {
  const {data} = await extract(url, {fullText:true});
  assert.equal(data.method, 'public-http+pdf');
  assert.match(data.text, /【第 1 页】/);
  assert(data.text.length > 1000);
  assert(data.extraction.totalPages >= 1);
  console.log(JSON.stringify({url, pages:data.extraction.totalPages, withText:data.extraction.pagesWithText, chars:data.text.length, state:data.extraction.state}));
}
Promise.all(process.argv.slice(2).map(verify)).catch(error => {console.error(error.message);process.exitCode=1;});
