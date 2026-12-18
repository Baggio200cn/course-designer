const {decide,dimensions}=require('./decision.cjs'),t=require('node:test'),a=require('node:assert/strict');
const complete=Object.fromEntries(Object.keys(dimensions).map(k=>[k,{status:'confirmed'}]));
for(const [text,action,facts,override] of [
 ['我想教归档','guide'],['请直接代拟','outline'],['什么是归档？','answer'],['先解释再修改标题','answerThenDiscuss'],
 ['“可以”','clarify'],['可以，先别写','pause',complete,'draft'],['请生成蓝图','outline',complete],
 ['请生成蓝图','guide'],['请生成蓝图','guide',complete,'guide'],['暂停','pause'],['只审核不改稿','answer']
])t(text,()=>{const d=decide(text,facts,override);a.equal(d.action,action);a.equal(d.write,false)});
