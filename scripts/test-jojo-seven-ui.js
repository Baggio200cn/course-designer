'use strict';
const assert=require('node:assert/strict');
const planner=require('../src/main/services/micro-planner.service');
module.exports=async function seven({page,click,button,send,input}) {
  const artifacts=['design_doc','ppt_outline','lecture_final'].map((type,i)=>({id:i+1,type,confirmed:true,status:'confirmed',metadata:{lessonNumber:2},content:{text:'学生对照原文填写一张观察记录卡。',pptPages:[{pageNumber:4,title:'观察记录卡',keyContent:['先观察，再记录。']}]}}));
  const db={getNotebookById:async()=>({name:'课堂测试'}),getArtifactsByNotebook:async()=>artifacts,listArtifacts:async({type})=>artifacts.filter(a=>a.type===type),
    createArtifact:async item=>{const a={...item,id:100+artifacts.length,createdAt:new Date().toISOString()};artifacts.push(a);return a;},
    updateArtifact:async(id,patch)=>Object.assign(artifacts.find(a=>a.id===id),patch,{updatedAt:new Date().toISOString()})};
  const call=(name,args)=>({id:name,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const client={endpointId:'fixture',chatAgent:async({messages})=>{
    const workspace=JSON.parse(messages[1].content);
    if(workspace.request && !workspace.turnRoute){
      const answer=/视频示例|进行浏览/.test(workspace.request);
      return {content:JSON.stringify({kind:answer?'answer':'edit',reply:answer?'可以查看本节分镜。':'我理解您的本轮要求，确认后更新对应的开场内容。',wholePackage:workspace.request.includes('教学包'),targets:[]})};
    }
    if(messages.at(-1).role==='user' && workspace.turnRoute==='directions')return {role:'assistant',tool_calls:[call('present_directions',{options:['先看现象','先问问题'].map((title,i)=>({title,opening:i?'先看这张卡。再记录依据。':'观察图像。记录发现。',why:'引出观察任务'}))})]};
    if(messages.at(-1).role==='user' && workspace.turnRoute==='direction_edit')return {role:'assistant',tool_calls:[call('revise_direction',{text:'同学们看到了什么？'})]};
    if(messages.at(-1).role==='user' && workspace.turnRoute==='shot')return {role:'assistant',tool_calls:[call('write_shot',{text:'你注意到了什么？'})]};
    if(workspace.turnRoute==='package'){
      if(!messages.some(m=>m.role==='tool'))return {role:'assistant',tool_calls:[2,3].map(id=>({...call('read_source',{id:String(id)}),id:'read'+id}))};
      if(!messages.some(m=>m.role==='tool'&&m.tool_call_id==='set_plan'))return {role:'assistant',tool_calls:[call('set_plan',{plan:{title:'观察与记录',goal:'开始练习',shots:[{method:'teacher',seconds:5},{method:'slide',seconds:55}].map(x=>({...x,visual:'课件第4页',narration:'观察后做记录。',sources:['2','3'],review:'核对原图'}))},evidence:[2,3].map(id=>({sourceId:String(id),quote:'学生对照原文填写一张观察记录卡'}))})]};
    }
    return {role:'assistant',content:'已处理。'};
  }};
  await page.exposeFunction('sevenRead',async p=>({success:true,data:planner.publicState(await planner.read(db,p))}));
  await page.exposeFunction('sevenChat',async p=>({success:true,data:await planner.chat(db,p,client)}));
  await page.evaluate(()=>{sessionStorage.clear();Object.assign(window.electronAPI,{microPlannerReadV2:window.sevenRead,microPlannerChatV2:window.sevenChat,getApiKey:async k=>({success:true,data:k==='ai_provider'?'moma':'seedance-2.0-fixture'}),generateVideoT2V:async p=>{window.previewSubmission=p;return {success:true,data:{videoPath:'/fixture/preview.mp4'}};}});});
  await click(button('切换第2节'));await page.getByText('浏览器测试课 · 第 2 节').waitFor();
  const agree=async()=>{
    const b=button('理解正确，更新草稿');
    await b.waitFor();await click(b);
    await page.waitForFunction(()=>!document.querySelector('#mp-message').disabled);
  };
  const propose=async text=>{await send(text);await agree();};
  await propose('老师口播类');await propose('从课件第4页给我两个开场方向，先别改稿。');
  assert.equal(await button('用这个方向写第一镜').count(),2);
  await click(button('用这个方向写第一镜').nth(1));await agree();await page.getByLabel('局部作品草稿').getByText('第1镜').waitFor();await input.waitFor({state:'visible'});
  await propose('确认');await page.getByLabel('局部作品草稿').getByText('口播 · 已采用').waitFor();
  await propose('按照这个开头的建议，请生成完整的提示词，脚本，分镜头的教学包，然后我们再讨论，确认后再输出，可以吗');await page.getByRole('heading',{name:'观察与记录 · 60秒'}).waitFor();
  await send('你可以生成一个60秒的完整视频示例，让我看一下吗');await click(button('试看前15秒分镜'));await page.getByLabel('预演进度').waitFor();
  await send('好的，我了解了，请你帮助我生成正式版的交付包，可以让我逐一进行浏览；');
  await click(button('字幕'));await page.locator('.mp-result .v2-panel').getByText('你注意到了什么？',{exact:true}).waitFor();
  assert(!(await button('下载制作包').isEnabled()));await click(button('制作15秒 MoMA 示意视频…'));await page.getByText(/本账号视频模型：seedance-2.0-fixture/).waitFor();
  assert.equal(await page.evaluate(()=>!!window.previewSubmission),false);
  await click(button('确认计费并生成15秒视频'));await page.getByLabel('15秒AI示意视频').waitFor();
  assert(await page.evaluate(()=>window.previewSubmission.approvedCharge && window.previewSubmission.lessonNumber===2));
  const current=()=>artifacts.find(a=>a.type==='micro_planner_session').content;
  const previous=structuredClone(current().proposal.plan);
  await propose('给我两个教师口播开场，各两句话。');
  assert.equal(current().receipt.route,'directions');
  assert.equal(await page.locator('.mp-result .mp-choices[open] article:visible').count(),2);
  assert(!current().messages.at(-1).text.includes('记录发现'));
  assert.deepEqual(current().proposal.plan,previous);
  await propose('保留第二版，只把第一句改成向学生提问。');
  await page.getByLabel('本轮首句修改').getByText('改为：同学们看到了什么？').waitFor();
  assert.equal(current().receipt.route,'direction_edit');
  assert.equal(current().proposal.plan.shots[0].narration,'同学们看到了什么？再记录依据。');
  const expected=structuredClone(previous); expected.shots[0].narration=current().proposal.plan.shots[0].narration;
  assert.deepEqual(current().proposal.plan,expected);
  assert.equal(current().proposal.appliedArtifactId,undefined);
  assert(await page.locator('.mp-messages .user').last().getByText('老师您：',{exact:true}).isVisible());
  console.log('Two alternate openings over an existing package, active variant, first sentence patch and untouched shots PASS');
  console.log('Seven reviewed changes from a blank lesson, source-bound options, adopted line, package tabs, storyboard preview and explicit clip order PASS');
};
