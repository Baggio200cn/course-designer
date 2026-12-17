'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');

const stageNames={design:'教学设计',lecture:'讲稿',quiz:'测验',homework:'作业'};
const stageUnits={design:'活动',lecture:'段落',quiz:'题目',homework:'任务'};
function lessons(stage) {
  return [1,2,3].map(n=>({lessonNumber:n,topic:'第'+n+'节主题',status:n===1?'confirmed':'draft',upstreamReady:n!==3,
    issues:n===3?['上游本节讲稿需要复核']:[],artifactId:stage+'-'+n,version:'v1',sourceVersion:'source-'+n,
    units:['a','b'].map(id=>({id,title:stageUnits[stage]+id,fields:[{key:'body',label:'正文',value:'原稿'+id}],
      sources:[{label:'教学资料',text:'来源 '+stage+' '+n+' '+id}]}))}));
}
async function main(){
  const bundle=await build({stdin:{contents:`
    import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import LessonWorkbench from './src/renderer/src/v2/workbench/LessonWorkbench.jsx';
    const api=Object.fromEntries(['stageUnitReadV2','stageUnitSaveV2','stageUnitReviewV2','stageUnitConfirmV2','batchExportStageV2'].map(k=>[k,p=>window.rpc(k,p)]));
    api.batchRunStatusV2=async()=>({success:true,data:{}});
    function App(){const [stage,setStage]=useState('design'),[sample,setSample]=useState(false);
      return <><div>{['design','lecture','quiz','homework'].map(s=><button key={s} onClick={()=>setStage(s)}>{s}</button>)}</div>
        <button onClick={()=>setSample(true)}>样章模式</button>
        <LessonWorkbench tab="lesson" product={stage} lesson={2} reviewSampleLesson={sample?2:0} unlocked={['design','lecture','quiz','homework']} lessons={[1,2,3].map(n=>({lessonNumber:n,topic:'课次'+n}))}
          revisionReview={{api,notebookId:45,stage,lessonNumber:2,onSaved:()=>{}}}><div>已有单节工作区</div></LessonWorkbench></>;}
    createRoot(document.getElementById('root')).render(<App/>);`,
    resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},outfile:'stage-test.js',bundle:true,write:false,
    loader:{'.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  const db=Object.fromEntries(Object.keys(stageNames).map(s=>[s,lessons(s)])),calls=[];
  let failReview=false;
  const page=await browser.newPage({viewport:{width:1250,height:850}});
  await page.exposeFunction('rpc',async(k,p)=>{
    calls.push({k,p});
    assert.equal(p.notebookId,45);
    const group=db[p.stage], l=group.find(l=>l.lessonNumber===p.lessonNumber);
    if(k==='batchExportStageV2'){
      assert.deepEqual(p.selection.map(x=>x.lessonNumber),[2]);
      const zip=new (require('jszip'))();zip.file('第2节/示例.txt','内容');
      return {success:true,data:{base64:await zip.generateAsync({type:'base64'}),filename:'选中课次.zip',exported:[2],skipped:[]}};
    }
    if(k==='stageUnitReadV2')return {success:true,data:{lessons:group}};
    if(l.version!==p.version || l.sourceVersion!==p.sourceVersion || l.artifactId!==p.artifactId)return {success:false,error:'版本已变化'};
    const bump=()=>{l.version='v'+(Number(l.version.slice(1))+1);};
    if(k==='stageUnitConfirmV2'){
      if(!l.upstreamReady)return {success:false,error:'上游未确认'};
      if(p.stage==='lecture' && !p.acknowledgeSkippedReview)return {success:false,code:'REVIEW_SKIPPED',error:'有讲稿片段未执行复核，请知情确认'};
      bump();l.status='confirmed';return {success:true,data:{lesson:l}};
    }
    if(k==='stageUnitReviewV2' && failReview){failReview=false;return {success:false,error:'本次复核超时'};}
    const reviews=[];
    for(const update of p.units){
      const u=l.units.find(u=>u.id===update.id),v=update.values.body;
      if(k==='stageUnitReviewV2'){
        const proposal={body:v+'（复核）'};
        u.lastReview={unitId:u.id,before:{body:v},proposal,changes:[{key:'body',label:'正文',before:v,after:proposal.body}],note:'已核对本节材料'};
        u.fields[0].value=proposal.body;u.needsReview=false;reviews.push(u.lastReview);
      }else{u.fields[0].value=v;u.needsReview=!u.lastReview || ![u.lastReview.before.body,u.lastReview.proposal.body].includes(v);}
    }
    bump();l.status='draft';return {success:true,data:{lesson:l,reviews}};
  });
  try{
    await page.setContent('<div id="root"></div>');
    await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text});
    await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text});
    const button=(name,root=page)=>root.getByRole('button',{name,exact:true});
    for(const [stage,label] of Object.entries(stageNames)){
      await button(stage).click();await page.getByTestId('wb-unit-studio').click();
      const dlg=page.getByRole('dialog',{name:label+'逐节审阅'});await dlg.waitFor();
      const firstInitial=JSON.stringify(db[stage][0]),secondInitial=structuredClone(db[stage][1]);
      await dlg.getByRole('navigation',{name:'课次总览'}).getByRole('button',{name:/第3节/}).click();
      await dlg.getByLabel('正文').fill('只保存待核草稿'+stage);
      await button('保存本节修改',dlg).click();
      await dlg.getByText('本节修改已保存。').waitFor();
      assert.equal(await button('② 确认本节'+label,dlg).isEnabled(),false);
      if(stage==='design'){
        await dlg.getByLabel('正文').fill('服务器变更前的未保存文字');
        db.design[2].sourceVersion='changed-upstream';
        await button('保存本节修改',dlg).click();await dlg.getByRole('alert').waitFor();
        await button('重新读取',dlg).click();await dlg.getByText(/本节或上游已有更新/).waitFor();
        assert.equal(await dlg.getByLabel('正文').isEnabled(),false);
        page.once('dialog',d=>d.accept());
        await button('放弃本节未保存修改，读取最新版',dlg).click();
        assert.equal(await dlg.getByLabel('正文').inputValue(),'只保存待核草稿'+stage);
      }
      const thirdSaved=JSON.stringify(db[stage][2]);
      await dlg.getByRole('navigation',{name:'课次总览'}).getByRole('button',{name:/第2节/}).click();
      await dlg.getByRole('navigation',{name:stageUnits[stage]+'目录'}).getByRole('button',{name:'2 · '+stageUnits[stage]+'b'}).click();
      await dlg.getByLabel('正文').fill('新稿'+stage);
      failReview=true;await button('① 复核并更新修改项（1）',dlg).click();
      await dlg.getByRole('alert').getByText(/本次复核超时/).waitFor();
      assert.equal(db[stage][1].version,'v1');assert.equal(await dlg.getByLabel('正文').inputValue(),'新稿'+stage);
      await button('① 复核并更新修改项（1）',dlg).click();
      await dlg.getByText('已核对本节材料').waitFor();
      assert.equal(await dlg.getByLabel('正文').inputValue(),'新稿'+stage+'（复核）');
      if(stage==='design'){
        fs.mkdirSync('reports',{recursive:true});
        await dlg.screenshot({path:path.resolve('reports/stage-unit-review-ui.png')});
      }
      assert.deepEqual(calls.filter(c=>c.p.stage===stage && c.k==='stageUnitReviewV2').map(c=>c.p.units.map(u=>u.id)),[['b'],['b']]);
      assert.deepEqual(db[stage][1].units[0],secondInitial.units[0]);
      await button('关闭',dlg).click();await page.getByTestId('wb-unit-studio').click();
      await dlg.getByRole('navigation',{name:stageUnits[stage]+'目录'}).getByRole('button',{name:'2 · '+stageUnits[stage]+'b'}).click();
      assert.equal(await dlg.getByLabel('正文').inputValue(),'新稿'+stage+'（复核）');
      await dlg.getByText('已核对本节材料').waitFor();
      if(stage==='homework'){
        await button('恢复老师稿',dlg).click();await button('保存本节修改',dlg).click();
        assert.equal(db.homework[1].units[1].fields[0].value,'新稿homework');
      }
      await button('② 确认本节'+label,dlg).click();
      if(stage==='lecture'){
        await dlg.getByText(/有讲稿片段未执行复核/).waitFor();
        assert.notEqual(db.lecture[1].status,'confirmed');
        await button('已知悉，确认本节',dlg).click();
      }
      await dlg.getByText('已确认本节。').waitFor();
      assert.deepEqual(calls.filter(c=>c.p.stage===stage && c.k==='stageUnitConfirmV2').map(c=>c.p.lessonNumber),stage==='lecture'?[2,2]:[2]);
      assert.equal(db[stage][1].status,'confirmed');assert.equal(JSON.stringify(db[stage][0]),firstInitial);assert.equal(JSON.stringify(db[stage][2]),thirdSaved);
      await dlg.getByLabel('选入第2节').check();
      const downloading=page.waitForEvent('download');
      await button('下载所选 1 节 ZIP',dlg).click();
      assert.equal((await downloading).suggestedFilename(),'选中课次.zip');
      await page.setViewportSize({width:480,height:800});
      assert.ok(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await button('关闭',dlg).click();
      await page.setViewportSize({width:1250,height:850});
    }
    await button('样章模式').click();await button('样章单元审阅').click();
    const sample=page.getByRole('dialog');
    await sample.getByRole('navigation',{name:'课次总览'}).getByRole('button',{name:/第2节/}).waitFor();
    assert.equal(await sample.getByRole('navigation',{name:'课次总览'}).getByRole('button').count(),1);
    assert.equal(calls.filter(c=>c.k==='stageUnitReadV2').at(-1).p.lessonNumber,2);
    assert.equal(await sample.getByText(/选入本批/).count(),0);
    console.log('PASS: production workbench opens 4 stage studios, unit-only edits and machine revision, isolated failure/retry, blocked draft, reopen, exact lesson confirmation, mobile layout, and sample-only scope.');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
