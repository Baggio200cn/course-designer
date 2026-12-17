'use strict';
const assert=require('node:assert/strict');
const {resolveEdit,fieldAllowed,segment}=require('../src/shared/teacher-turn-policy');
const field={path:['body'],text:'① 任务。\r\n② 独立完成。\r\n③ 提交。'};
const cases=[];
function contract(label,condition){assert(condition,label);cases.push(label);}
const located=resolveEdit('修改第二段，第一段不要改。');
const find=(f,policy=located)=>segment.locate(policy,f);
const two={
  ...field,text:'序言\r\n第一行\r\n\r\n  第二段开头\r\n第二段结尾。 \r\n\r\n结束。'
};
contract('CRLF is one separator',find(field)?.value==='② 独立完成。');
contract('blank lines take precedence',find(two)?.value==='第二段开头\r\n第二段结尾。');
contract('allow replacement in original offsets',segment.validate(find(two),two.text.replace('第二段开头\r\n第二段结尾。','替换内容')));
contract('forbid injected newline',!segment.validate(find(field),field.text.replace('独立','分组\n共同')));
contract('forbid removing terminal punctuation',!segment.validate(find(field),field.text.slice(0,-1)));
contract('unrelated path denied',!find({...field,path:['phases',1,'title']}));
contract('index of phase is not a paragraph',!find({path:['phases',1,'teacherActions'],text:'填写表格。'}));
contract('structured paragraph selected',find({path:['paragraphs',1,'text'],text:'原有段落'})?.value==='原有段落');
contract('structured paragraph outside scope denied',!find({path:['paragraphs',2,'text'],text:'第三段。'}));
contract('explicit label wins over line number',find({...field,text:'第二段：有效内容。\n第一段：保留。'})?.value==='有效内容。');
contract('duplicate labels ambiguous',!find({...field,text:'第二段：甲。\n第二段：乙。'}));
contract('scope alias requires unique field',find({path:['ending'],text:'结尾'},resolveEdit('只改结尾。'))?.value==='结尾');
contract('ending is not any final line',!find(field,resolveEdit('只改结尾。')));
contract('no fallback for missing paragraph',!find(field,resolveEdit('只修改第十段。')));
contract('disjoint edits separated by conjunction',resolveEdit('只修改第二段并保留第一段。').allowed?.[0]==='paragraph:2');
contract('no expansion of a list into all paragraphs',!fieldAllowed(resolveEdit('只改第一、二段。'),field.path,field));
contract('no expansion of a range into all paragraphs',!fieldAllowed(resolveEdit('只润色第一至三段。'),field.path,field));
contract('source references are not edits',resolveEdit('按教材第二段内容修改标题。').allowed?.join()==='title');
contract('proposal alone not a directive',resolveEdit('等我点头后再修订第二段。').readOnly);
contract('quote never sets a target',resolveEdit('只把标题改成「朗读第二段」。').allowed?.join()==='title');
contract('contradictory target cannot be saved',resolveEdit('只改第二段，但第二段不要动。').readOnly);
console.log(JSON.stringify({total:cases.length,cases}));
