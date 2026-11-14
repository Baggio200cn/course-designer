'use strict';
// Embedded only in the platform-admin page; API repeats the admin check.
exports.html = `<details id="teaching-auth" style="margin:18px 0;padding:16px;background:white;border:1px solid var(--rule);border-radius:8px">
<summary>校本库 · 学校与成员授权</summary>
<p class="note">此处授予教学资产共享权限，与充值学校、课程填写的学校名称无关。审核员不能审核自己的提交。</p>
<div id="ta-status" role="status"></div>
<form id="ta-create" class="bar"><label>学校编号<input id="ta-id" required pattern="[a-zA-Z0-9_-]{1,100}" maxlength="100"></label><label>学校名称<input id="ta-name" required maxlength="120"></label><button>建立学校共享库</button></form>
<form id="ta-member" class="bar"><label>授权学校<select id="ta-org" required></select></label><label>现有账号<select id="ta-tenant" required></select></label><label>成员角色<select id="ta-role"><option value="teacher">教师 · 提交与查看</option><option value="reviewer">审核员 · 校内审核</option><option value="admin">校内管理员 · 校内审核</option></select></label><label><input type="checkbox" id="ta-active">启用共享权限</label><span id="ta-revision" class="note"></span><button>保存成员授权</button></form>
<button id="ta-refresh" type="button">刷新授权记录</button><p id="ta-summary" class="note"></p>
</details>`;
exports.script = `
(function(){
 var records=null, pending=false;
 function el(id){return document.getElementById('ta-'+id)}
 function status(s){el('status').textContent=s}
 function sync(){var m=records&&records.memberships.find(function(x){return x.organizationId===el('org').value&&x.tenant===el('tenant').value});el('role').value=m?m.role:'teacher';el('active').checked=!!(m&&m.active);el('revision').textContent=m?'当前授权版本 '+m.revision:'尚未授予权限';}
 function check(r){return r.json().then(function(j){if(!r.ok||j.__error)throw Error(j.__error||'读取失败');return j})}
 function loadAuth(){
  return Promise.all([fetch(BASE+'/api/admin/teaching-organizations',{credentials:'include'}).then(check),fetch(BASE+'/api/admin/accounts?days=1',{credentials:'include'}).then(check)]).then(function(values){
   records=values[0];var priorOrg=el('org').value,priorTenant=el('tenant').value;
   el('org').innerHTML=records.organizations.map(function(o){return '<option value="'+esc(o.id)+'">'+esc(o.name)+' ('+esc(o.id)+')</option>'}).join('');
   el('tenant').innerHTML=values[1].rows.map(function(a){return '<option value="'+esc(a.tenant)+'">'+esc(a.name||a.tenant)+' ('+esc(a.tenant)+')'+(a.disabled?' · 账号停用':'')+'</option>'}).join('');
   if(records.organizations.some(function(o){return o.id===priorOrg}))el('org').value=priorOrg;
   if(values[1].rows.some(function(a){return a.tenant===priorTenant}))el('tenant').value=priorTenant;
   el('summary').textContent=records.organizations.length+' 个学校共享库，'+records.memberships.filter(function(m){return m.active}).length+' 条生效的成员授权。请选择账号查看或撤销授权。';sync();
  });
 }
 function save(body){if(pending)return;pending=true;document.querySelectorAll('#teaching-auth button').forEach(function(b){b.disabled=true});status('正在保存授权…');
  fetch(BASE+'/api/admin/teaching-organizations',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(check).then(function(){return loadAuth()}).then(function(){status('授权已保存并核对。')}).catch(function(e){status(e.message+'；请刷新后核对。')}).finally(function(){pending=false;document.querySelectorAll('#teaching-auth button').forEach(function(b){b.disabled=false})});
 }
 el('create').onsubmit=function(e){e.preventDefault();save({action:'create',id:el('id').value.trim(),name:el('name').value.trim()})};
 el('member').onsubmit=function(e){e.preventDefault();if(!records)return;var org=el('org').value,tenant=el('tenant').value;var m=records.memberships.find(function(x){return x.organizationId===org&&x.tenant===tenant});save({action:'member',organizationId:org,tenant:tenant,role:el('role').value,active:el('active').checked,expectedRevision:m?m.revision:0})};
 el('org').onchange=sync;el('tenant').onchange=sync;
 el('refresh').onclick=function(){loadAuth().then(function(){status('已刷新授权记录。')}).catch(function(e){status(e.message)})};
 loadAuth().catch(function(e){status(e.message)});
})();`;
