'use strict';
const policy=require('../../shared/teacher-turn-policy');
const {signal}=require('./quality-signal.service');
function checkedDiscussion(text,stage){
  const issue=policy.problem(text);
  if(!issue)return text;
  signal(issue,stage);
  return '本轮只讨论，原稿没有改动。回复含未经核实的操作或内部字段，请重新核对本轮问题。';
}
function draftOnly(p){
  if(policy.discussionOnly(p))throw Error('本轮只审核，不会起草或覆盖正文。请在助手对话中核对。');
}
module.exports={checkedDiscussion,draftOnly};
