'use strict';
const assert=require('node:assert/strict');
const {wantsSearch,screenshotTopics,searchRequest}=require('../src/main/services/preparation-search-request.service');
const {evidenceKind}=require('../src/shared/blueprint-evidence');
const {search}=require('../src/main/services/preparation-public-search.service');
const make=(i)=>({url:'https://test.example/'+i,id:'id-'+i,excerpt:'这段可读的材料记录课堂练习如何安排。'+i,title:'文字'+i});
async function main(){
 const message='我要求把截图中涉及的素材，要求你利用web搜索能力，全部找出来，然后放入右边框中，以文本的形式输出，让我先来审核';
 assert.ok(wantsSearch(message));assert.ok(wantsSearch('请重新搜索'));assert.ok(!wantsSearch('不用再搜索相关资料'));
 const shot='1.（展开状态，带向下三角标识）\n▼ 地质灾害的防范措施——制作防灾地图 · 可读内容已处理 · 1/1\n应急食品如何储备 · 可读内容已处理\n2. 版权所有与授权联系电话';
 assert.deepEqual(screenshotTopics(shot),['地质灾害的防范措施——制作防灾地图','应急食品如何储备']);
 const old=make(1),vid={...make(2),url:'https://test.example/video/2.html'},footer={...make(3),excerpt:'本站资料 责编：张三 国家应急广播网版权所有 授权联系电话：0000'};
 assert.equal(evidenceKind(vid),'video-page');assert.notEqual(evidenceKind(footer),'excerpt');
 const attempted=[];const options={courseTitle:'目录课程',teacher:message,screenshot:shot,previous:{topics:[],sources:[old]}};
 const result=await searchRequest(async(q,o)=>{attempted.push(q);assert.equal(o.existing[0].id,old.id);return [old,vid,footer,make(4)]},options);
 assert.equal(attempted.length,2);assert.deepEqual(result.sources.map(x=>x.id),['id-4']);
 const full=await searchRequest(async()=>[old],{courseTitle:'目录课程',teacher:'请继续搜索',previous:{sources:[old],topics:[{title:'防灾地图',status:'ready',sourceIds:[old.id]}]}});
 assert.equal(full.sources.length,0);assert.match(full.note,/没有新增/);
 let looked='';await searchRequest(async q=>{looked=q;return []},{courseTitle:'目录课程',teacher:'帮我搜索雷电预警的文字资料'});assert.equal(looked,'雷电预警');
 const existing=Array.from({length:4},(_,i)=>({url:'https://www.mem.gov.cn/test/'+i+'.html',excerpt:'防汛演练的老师和学生需要了解现场分工与流程，并且在课堂活动后共同复盘。'}));
 const load=async url=>{const page=url.includes('/test/');
 const links=Array.from({length:6},(_,i)=>'<a href="https://www.mem.gov.cn/test/'+i+'.html">校园防汛演练'+i+'</a>').join('');
 return {url,html:page?'<html><head><title>校园防汛演练</title></head><body><article><p>'+existing[0].excerpt+'</p></article></body></html>':links}};
 const got=await search('防汛演练',{load,existing});assert.ok(got.some(i=>i.url.endsWith('/4.html')));assert.ok(!got.some(i=>existing.some(e=>e.url===i.url)));
 console.log('PASS explicit re-search, screenshot topics, failed/duplicate sources, fifth fresh result');
}
main().catch(error=>{console.error(error);process.exitCode=1});
