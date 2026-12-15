const assert = require('node:assert/strict');
const {buildSync} = require('esbuild');
const {chromium} = require('playwright-core');
const fixture = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import Workspace from './src/renderer/src/v2/TeacherConversationWorkspace';
let state=JSON.parse(sessionStorage.getItem('prepFixture') || 'null') || {turns:[],revision:1,stamp:'prep1'};
const wait=()=>new Promise(r=>setTimeout(r,350));
window.writes=0;
const api={
  confirmTeacherConversationV2:async p=>{
    window.approved=p.purposeDecision;
    state={...state,stamp:'new',prepReady:true,revision:8,confirmed:{...state.confirmed,id:8},purposeReview:{...state.purposeReview,renew:false,mismatch:false},turns:[{...state.turns[0],id:8,confirmedId:8}]};
    sessionStorage.setItem('prepFixture',JSON.stringify(state));return {success:true,data:state};
  },
  getTeacherConversationV2:async()=>({success:true,data:state}),
  readImageContent:async()=>({success:true,data:{text:'图中文字'}}),
  understandTeacherRequestV2:async p=>{await wait();
    if(p.instruction==='重试问题')return {success:false,error:'连接失败，请重试'};
    if(p.instruction==='边界在哪里')return {success:true,data:{kind:'answer',reply:'已确认的边界在备课稿中'}};
    return {success:true,data:{kind:'edit',reply:'分配四学时，再整理五项能力和两课大纲。'}}},
  sendTeacherConversationV2:async p=>{window.writes++;await wait();state={...state,revision:2,turns:[{id:1,current:true,status:'ready',message:'拆分学时',result:{reply:'初稿已整理',materialDraft:'第1课和第2课的大纲初稿',draft:{goal:'梳理知识',audience:'教师',boundaries:'两课',totalHours:4,minutesPerHour:60}}}]};
    if(p.message.includes('模板'))state.turns[0].result.resources=['A卡','B卡','C卡','D卡','教学建议'].map((title,i)=>({title,kind:i<4?'模板':'建议',text:'正文 '+title}));
    sessionStorage.setItem('prepFixture',JSON.stringify(state));return {success:true,data:state}}
};
createRoot(document.querySelector('main')).render(<Workspace api={api} phase={state.phase||'prep'} materials={[{id:'original',fileName:'第1课.md',text:'原教材核验正文'}]} notebookId={1}/>);
`;
(async()=>{
  const files=buildSync({stdin:{contents:fixture,loader:'jsx',resolveDir:process.cwd()},outdir:'out',bundle:true,write:false,loader:{'.webp':'dataurl','.png':'dataurl'} }).outputFiles;
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:process.platform==='win32'?{channel:'msedge'}:{executablePath:'/usr/bin/chromium'});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    await page.route('http://localhost/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html;charset=utf-8',body:'<link rel="stylesheet" href="/app.css"><main></main><script src="/app.js"></script>'});
      const ext=name.split('.').pop();
      return route.fulfill({contentType:ext==='js'?'text/javascript':'text/css',body:files.find(f=>f.path.endsWith('.'+ext)).text});
    });
    await page.goto('http://localhost/');
    const right=page.getByRole('region',{name:'本轮交付'});
    const input=page.getByRole('textbox',{name:'给助手的消息'});
    const send=page.getByRole('button',{name:'发送',exact:true});
    assert.equal(await page.getByRole('button',{name:'添加截图'}).count(),0);
    for(const eventName of ['paste','drop']){
      await input.evaluate((el,type)=>{
        const data=new DataTransfer();
        data.items.add(new File(['image'],'example.png',{type:'image/png'}));
        el.dispatchEvent(type==='drop'?new DragEvent(type,{bubbles:true,dataTransfer:data}):new ClipboardEvent(type,{bubbles:true,clipboardData:data}));
      },eventName);
      await page.getByRole('button',{name:'移除此图'}).click({timeout:3000});
    }
    await input.fill('边界在哪里');await send.click();
    await right.getByText('已确认的边界在备课稿中').waitFor();
    assert.equal(await input.inputValue(),'');
    await page.getByText('边界在哪里',{exact:true}).waitFor();
    await input.fill('重试问题');await send.click();
    await page.getByText('连接失败，请重试',{exact:false}).waitFor();
    assert.equal(await input.inputValue(),'重试问题');
    await input.fill('请拆分两课的学时和五项能力');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await right.getByRole('status').waitFor();
    await right.getByRole('heading',{name:'助手对本轮要求的理解'}).waitFor();
    assert.equal(await page.evaluate(()=>window.writes),0);
    assert.equal(await input.inputValue(),'');
    const divider=page.getByRole('separator');
    const originalWidth=Number(await divider.getAttribute('aria-valuenow'));
    await divider.focus();await page.keyboard.press('ArrowRight');
    assert.equal(Number(await divider.getAttribute('aria-valuenow')),originalWidth+2);
    const bounds=await divider.boundingBox();
    await page.mouse.move(bounds.x+4,bounds.y+12);await page.mouse.down();await page.mouse.move(bounds.x+90,bounds.y+12);await page.mouse.up();
    assert(Number(await divider.getAttribute('aria-valuenow'))>originalWidth+2);
    await right.getByRole('button',{name:'理解正确，更新草稿'}).click();
    await right.getByText('第1课和第2课的大纲初稿').waitFor();
    assert.equal(await page.evaluate(()=>window.writes),1);
    const confirm=right.getByRole('button',{name:'确认备课稿'});
    assert((await confirm.boundingBox()).y<800);
    await input.fill('请做四张模板');await send.click();
    await right.getByRole('button',{name:'理解正确，更新草稿'}).click();
    await right.getByRole('heading',{name:'本轮生成的模板与素材'}).waitFor();
    await page.reload();
    for(const name of ['A卡','B卡','C卡','D卡','教学建议']){
      await right.locator('summary').filter({hasText:name}).click();
      await right.getByText('正文 '+name,{exact:true}).waitFor();
    }
    await right.getByText('原素材 · 第1课.md').click();
    await right.getByText('原教材核验正文',{exact:true}).waitFor();
    const restoreOld=()=>page.evaluate(()=>sessionStorage.setItem('prepFixture',JSON.stringify({revision:123,stamp:'signed',turns:[{
      id:123,status:'ready',confirmedId:4,message:'补充卡片模板\n已确认的理解：生成四张模板',result:{draft:{}}}]})));
    await page.evaluate(()=>sessionStorage.setItem('prepFixture',JSON.stringify({revision:121,stamp:'old',turns:[{
      id:121,status:'ready',current:true,message:'请生成教学要求',missingDelivery:['备课正文 materialDraft'],result:{draft:{goal:'目标',audience:'教师',boundaries:'范围',totalHours:1,minutesPerHour:45}}}]})));
    await page.reload();
    await right.getByRole('button',{name:'按原要求补生成备课稿'}).waitFor();
    assert.equal(await confirm.count(),0);
    await right.getByRole('button',{name:'按原要求补生成备课稿'}).click();
    await right.getByText('第1课和第2课的大纲初稿').waitFor();
    assert.equal(await page.evaluate(()=>window.writes),1);
    await restoreOld();await page.reload();
    await right.getByRole('button',{name:'按已确认要求生成模板'}).click();
    await right.getByRole('heading',{name:'本轮生成的模板与素材'}).waitFor();
    assert.equal(await page.evaluate(()=>window.writes),1);
    await restoreOld();await page.reload();
    await right.getByRole('button',{name:'按已确认要求生成模板'}).waitFor();
    await input.fill('可以');await send.click();
    await right.getByRole('heading',{name:'本轮生成的模板与素材'}).waitFor();
    assert.equal(await input.inputValue(),'');
    assert.equal(await page.evaluate(()=>window.writes),1);
    console.log('PASS approved historical template request dispatches without another understanding round');
    console.log('PASS reload and open original, four templates and supplement');
    await page.evaluate(()=>sessionStorage.setItem('prepFixture',JSON.stringify({revision:3,stamp:'example',turns:[{
      id:3,status:'ready',current:true,message:'调整实操',omittedEquations:['2000分÷50次=40'],result:{draft:{},materialDraft:
        '# 实操课堂\n| 环节 | 教学内容 | 要求 |\n|---|---|---|\n|练习|**圈出分母**<br>2000÷80=25|&#x6838;对<img src=x> |'}
    }]})));
    await page.reload();
    await right.getByRole('heading',{name:'实操课堂'}).waitFor();
    assert.equal(await right.locator('table td').count(),3);
    assert.equal(await right.locator('table strong').innerText(),'圈出分母');
    assert.equal(await right.locator('table img').count(),0);
    assert(!(await right.locator('table').innerText()).includes('<br>'));
    await right.getByText('2000分÷50次=40',{exact:true}).waitFor();
    await page.evaluate(()=>sessionStorage.setItem('prepFixture',JSON.stringify({
      revision:7,stamp:'stale',prepReady:false,confirmed:{id:7,content:{preparationHandoff:{goal:'核算成本',audience:'教师',boundaries:'不讲编程',minutesPerHour:45,totalHours:1}}},
      purposeReview:{renew:true,canRevise:true,mismatch:true,basis:'current',scheduleFingerprint:'none',ready:true,rows:[{
        id:'original',name:'课堂记录.txt',tags:['content'],canTeach:true,purposes:['content'],reason:'原用途'}]},
      turns:[{id:7,confirmedId:7,status:'ready',current:false,message:'备课',result:{materialDraft:'实操25分钟。2000分÷50次=40分/次。'}}]
    })));
    await page.reload();
    await page.getByRole('button',{name:'同意用途，保留正文并更新交接'}).click();
    await page.waitForFunction(()=>window.approved?.basis==='current');
    assert.deepEqual(await page.evaluate(()=>window.approved.rows),[{id:'original',purposes:['content']}]);
    await page.reload();
    await right.getByText(/实操25分钟。2000分÷50次=40分/).first().waitFor();
    assert.equal(await page.getByText('同意用途，保留正文并更新交接').count(),0);
    console.log('PASS signed lesson purpose renewal and reload');
    const engine=require('../src/main/services/learning-lab.service');
    const cases=[80,50,0].map(n=>engine.costs(2000,100,n));
    const activity={kind:'practice',minutes:10,pointIds:['p3'],teacherAnswer:cases.map(engine.answer).join('\n'),cases,
      experiment:engine.experiment(cases[0]),synthetic:true};
    const source={materialId:'record',name:'记录',locator:'paragraph:3',excerpt:'100次调用2000分'};
    const plan={points:[{id:'p3',title:'成功成本',source,additionalSources:[{...source,locator:'paragraph:5',excerpt:'成功改为50次或0次'}]}],
      lessons:[{session:1,activities:[activity]}]};
    const schedule={schedule:[{session:1,content:'成本课',durationMinutes:45}],teachingPlan:plan};
    const state={phase:'blueprint',revision:10,stamp:'bp',prepReady:true,turns:[{id:10,status:'ready',current:true,
      message:'补充实验',result:{schedule,changes:['第1项 · 10分钟 · 实验设计']}}]};
    await page.evaluate(s=>sessionStorage.setItem('prepFixture',JSON.stringify(s)),state);await page.reload();
    await right.getByText('交互实验设计',{exact:false}).first().waitFor();
    assert.equal(await right.getByText('下载 JOJO 实验任务包 ZIP').count(),0);
    await right.getByText(/成功成本 · 2 条资料出处/).click();
    await right.getByText(/记录 · paragraph:5/).waitFor();
    await right.getByText(/50 次 = 40 分/).waitFor();
    await right.getByText(/不可计算，除数不能为零/).waitFor();
    state.turns[0].confirmedId=100;
    state.confirmed={id:100,content:schedule};
    state.labs=[engine.manifest(activity,1,1,100,'signed')];
    await page.evaluate(s=>sessionStorage.setItem('prepFixture',JSON.stringify(s)),state);await page.reload();
    const getting=page.waitForEvent('download',{timeout:10000});
    await right.getByText('下载 JOJO 实验任务包 ZIP').click();
    const file=await getting;
    const zip=await require('jszip').loadAsync(require('node:fs').readFileSync(await file.path()));
    assert.deepEqual(JSON.parse(await zip.file('manifest.json').async('string')),state.labs[0]);
    console.log('PASS browser joint evidence, teacher results, lab design and signed-only ZIP download');
    console.log('PASS prep: progress, understanding preview, teacher approval, delivered draft, keyboard and pointer resize.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
