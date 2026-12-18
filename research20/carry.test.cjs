const test=require('node:test'),a=require('node:assert/strict');
test('spoken punctuation retains decimals and sentence boundaries',()=>{
 const {spoken}=require('./products.cjs');a.equal(spoken(['1.25 元。','为什么？','看这里','结束。']),'1.25 元。为什么？看这里。结束。');
});
test('waived list identifies artifact',()=>{
 const {conflict}=require('./homework-obligations.cjs');
 a.equal(conflict({extension:'整理清单不必上交'}).requirement,'交付作品');
});
