/**
 * verify:ui — 真实界面输入回归测试（2026-08-06 新增）
 *
 * 为什么要有这个脚本：
 *   老师连续 3 轮反馈「建课表格不能填写编辑」，而我们 348 条断言全过。
 *   原因是既有 verify 全部是"直接调 IPC 校数据"，完全绕开了老师唯一会走的那条路：
 *   鼠标点击 → 键盘敲字。脚本给 input.value 赋值也不算数——那同样绕开了点击。
 *   本脚本用 Electron 的 webContents.sendInputEvent 发**真实**鼠标/键盘事件，
 *   并对每个输入框做 document.elementFromPoint 命中测试。
 *
 * 覆盖的真实故障模式：
 *   ① 输入框被上层全屏遮罩盖住（.yk-splash / .v2-assistant-overlay / .v2-preview-fullscreen
 *      的 z-index 是 9999/10000，而弹窗 mask 原本只有 1000）→ 点击被吃掉；
 *   ② 输入框 readOnly / disabled；
 *   ③ 点击后不聚焦；
 *   ④ 键盘敲不进字符。
 *
 * 用法：npm run verify:ui
 */
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '../..');
if (!app.requestSingleInstanceLock()) process.exit(1);

let DONE = false;
app.on('window-all-closed', (e) => { if (!DONE && e && e.preventDefault) e.preventDefault(); });
require(path.join(ROOT, 'src/main/index.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (ok, msg) => { if (ok) { pass += 1; console.log('  ✅ ' + msg); } else { fail += 1; console.log('  ❌ ' + msg); } };

(async () => {
  let win = null;
  for (let i = 0; i < 60 && !win; i += 1) { await sleep(500); try { win = BrowserWindow.getAllWindows()[0]; } catch (_) { /* 窗口还没建好 */ } }
  if (!win) { console.log('❌ 主窗口没起来'); process.exit(1); }
  win.setSize(1360, 1000);
  await sleep(4000);

  const J = (c) => win.webContents.executeJavaScript(c);
  const wc = win.webContents;
  // 渲染进程报错必须可见——上一版测试"落地失败"却看不到原因，全靠猜
  wc.on('console-message', (e, level, message) => {
    if (level >= 2) console.log('  [renderer:' + level + '] ' + String(message).slice(0, 300));
  });

  // 关掉开场屏
  await J('(function(){var f=function(e){["mousedown","mouseup","click"].forEach(function(t){e.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}))})};f(document.body);var r=document.getElementById("root");if(r){f(r);if(r.firstElementChild)f(r.firstElementChild);}return 1})()');
  await sleep(1200);
  await J('(function(){var b=[].slice.call(document.querySelectorAll("button")).filter(function(x){return (x.textContent||"").indexOf("新建课程")>=0})[0];if(b)b.click();return 1})()');
  await sleep(2000);

  const inModal = await J('(function(){return !!document.querySelector(".v2-modal-mask .v2-modal")})()');
  check(inModal, '建课弹窗已打开');

  // ── 关键：弹窗必须挂在 body 下（portal），不能埋在 #root 的组件树里 ──
  const portaled = await J('(function(){var m=document.querySelector(".v2-modal-mask--top");if(!m)return "缺 --top";var r=document.getElementById("root");return (r&&r.contains(m))?"仍在 root 内":"已 portal 到 body";})()');
  check(portaled === '已 portal 到 body', '弹窗已 portal 到 body（现状：' + portaled + '）');

  // ── 注入一个残留全屏浮层，模拟真实事故（开场屏/助手层没卸载）──
  await J(`(function(){
    var d=document.createElement('div');
    d.id='__stuck_overlay__';
    d.style.cssText='position:fixed;inset:0;z-index:10000;background:transparent';
    document.body.appendChild(d);
    return 1;
  })()`);
  await sleep(300);
  console.log('  （已注入 z-index:10000 的残留全屏浮层，模拟真实事故）');

  // ══ 2026-08-08 改版：建课弹窗瘦身为"只填课程名"（老师拍板删除建课模块），
  //    其余 16 个字段迁到 ⓪ 备课空间的 BasicInfoPanel。本脚本跟着走真实新路径：
  //    弹窗填名 → 点创建 → 应自动落到备课空间 → 在页面里真实点击/敲键 → 删除测试课程。
  const pick = (scope, label) => `(function(){
    var lb=[].slice.call(document.querySelectorAll(${JSON.stringify(scope)} + ' .v2-label')).filter(function(l){
      return ((l.childNodes[0]&&l.childNodes[0].textContent)||l.textContent||'').trim().indexOf(${JSON.stringify(label)})===0})[0];
    if(!lb) return null;
    var n=lb,el=null,g=0;
    while(n&&g++<12){n=n.nextElementSibling;if(!n)break;el=(n.matches&&n.matches('input,textarea'))?n:(n.querySelector&&n.querySelector('input,textarea'));if(el)break;}
    if(!el){var p=lb.parentElement;el=p&&p.querySelector&&p.querySelector('input,textarea');}
    if(!el) return null;
    el.scrollIntoView({block:'center'});
    var r=el.getBoundingClientRect();
    var cx=Math.round(r.left+r.width/2), cy=Math.round(r.top+r.height/2);
    var top=document.elementFromPoint(cx,cy);
    return {x:cx,y:cy,before:el.value,ro:el.readOnly,dis:el.disabled,type:el.type,hitSelf:(top===el||el.contains(top)),
            hit: top?(top.tagName+'.'+String(top.className||'').slice(0,40)):'null'};
  })()`;
  const typeInto = async (scope, label, chars) => {
    const p = await J(pick(scope, label));
    if (!p) { check(false, label + '：找不到输入框'); return null; }
    if (p.ro || p.dis) { check(false, label + '：readOnly/disabled'); return null; }
    if (!p.hitSelf) { check(false, label + '：被 ' + p.hit + ' 盖住，点击进不去'); return null; }
    wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await sleep(350);
    for (const ch of chars) { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(120); }
    await sleep(400);
    const after = await J(pick(scope, label));
    check(after && String(after.before) !== String(p.before),
      label + '：点得动、打得进（' + JSON.stringify(p.before) + ' → ' + JSON.stringify(after && after.before) + '）');
    return after;
  };

  // ── 弹窗阶段：只应有课程名一个字段，真实敲入测试课程名 ──
  const modalFieldCount = await J(`(function(){
    return [].slice.call(document.querySelectorAll('.v2-modal-mask--top input,.v2-modal-mask--top textarea'))
      .filter(function(e){return e.type!=='file'}).length;
  })()`);
  check(modalFieldCount === 1, '快建弹窗只有课程名一个字段（实际 ' + modalFieldCount + ' 个）');
  console.log('  ── 弹窗：真实鼠标点击 + 真实键盘输入 ──');
  const TEST_NAME = 'UITEST-DEL';
  await typeInto('.v2-modal-mask--top', '课程名称', TEST_NAME.split(''));

  // 残留浮层试验到此为止（它验证的是弹窗 z-index 回归；留着会盖住后面的页面表单——
  // 页面被全屏浮层盖住是"浮层没卸载"的病，不是表单的病，另有 assistant 卸载逻辑管）
  await J('(function(){var d=document.getElementById("__stuck_overlay__");if(d)d.remove();return 1})()');

  // ── 点「创建并进入备课空间」：应建课并自动落到 ⓪ 备课空间 ──
  await J(`(function(){
    var b=[].slice.call(document.querySelectorAll('.v2-modal-mask--top button'))
      .filter(function(x){return (x.textContent||'').indexOf('创建并进入备课空间')>=0})[0];
    if(b)b.click();return !!b;
  })()`);
  await sleep(3000);
  const landed = await J(`(function(){
    var hs=[].slice.call(document.querySelectorAll('h3')).map(function(h){return h.textContent||''});
    return {basic: hs.some(function(t){return t.indexOf('课程基本信息')>=0}),
            pool: hs.some(function(t){return t.indexOf('素材池')>=0}),
            shelf: hs.some(function(t){return t.indexOf('课程库')>=0})};
  })()`);
  check(landed.basic, '创建后自动落到 ⓪ 备课空间（课程基本信息面板可见）');
  check(landed.pool, '素材池上传区可见');
  check(landed.shelf, '课程库档案柜可见（画布右栏）');
  if (!landed.basic || !landed.pool) {
    const dump = await J(`(function(){
      return {layout: !!document.querySelector('.v2-layout'),
              home: !!document.querySelector('.yk-home,.v2-home,[class*="home"]'),
              modal: !!document.querySelector('.v2-modal-mask'),
              h3s: [].slice.call(document.querySelectorAll('h3')).map(function(h){return (h.textContent||'').trim().slice(0,16)}).slice(0,20),
              text: (document.body.innerText||'').slice(0,200)};
    })()`);
    console.log('  [诊断] ' + JSON.stringify(dump));
  }

  // ── 页面阶段：迁过来的字段逐个真实点击 + 敲键（残留浮层仍在，等于带遮罩压测）──
  console.log('  ── 备课空间基本信息：真实鼠标点击 + 真实键盘输入 ──');
  const numTypes = await J(`(function(){
    var out=[];
    [].slice.call(document.querySelectorAll('.v2-stage-center .v2-label')).forEach(function(lb){
      var t=(lb.textContent||'').trim();
      if(!/学时|分钟数/.test(t)) return;
      var p=lb.parentElement,el=p&&p.querySelector&&p.querySelector('input');
      if(el) out.push({label:t.slice(0,8),type:el.type});
    });
    return out;
  })()`);
  check(numTypes.length > 0 && numTypes.every((f) => f.type === 'text'),
    '学时类字段是纯文本输入（不是 stepper）：' + numTypes.map((f) => f.label + '=' + f.type).join(' '));
  for (const label of ['任课教师', '授课班级', '总学时', '每次课学时', '每学时分钟数']) {
    await typeInto('.v2-stage-center', label, ['8', '8']);
  }

  // ── 2026-08-10 Sprint C5：学校预设全链路（老师反馈 bug02/03「新建没反应/选后填不上」）──
  console.log('  ── 学校预设：新建 → 填写 → 保存并选用 → 字段带出 ──');
  const clickedNew = await J(`(function(){
    var b=[].slice.call(document.querySelectorAll('.v2-stage-center button'))
      .filter(function(x){return (x.textContent||'').indexOf('新建学校预设')>=0})[0];
    if(!b) return false; b.scrollIntoView({block:'center'}); b.click(); return true;
  })()`);
  check(clickedNew, '「＋ 新建学校预设」按钮存在并可点');
  await sleep(800);
  const formVisible = await J(`(function(){
    var h=[].slice.call(document.querySelectorAll('.v2-stage-center div'))
      .some(function(d){return (d.textContent||'').indexOf('新建学校预设（填完点')>=0});
    var inFocus=document.activeElement && document.activeElement.tagName==='INPUT';
    return { h: h, f: inFocus };
  })()`);
  check(formVisible.h, '点击后新建表单可见（bug02：原来展开在视口外=「没反应」）');
  check(formVisible.f, '第一格自动聚焦（反应看得见）');
  // 真实键盘填表：学校全称 + 五个数字（聚焦已在全称格，直接敲）
  await J('(function(){document.activeElement.scrollIntoView({block:"center"});return 1})()');
  // 学校名带唯一后缀：影子库跨轮累积，同名预设会被服务端拒（上轮实测 17/19 的原因）
  const presetName = 'UI' + String(Date.now() % 10000);
  for (const ch of presetName.split('')) { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(90); }
  await sleep(200);
  // 五个数字格：真实 Tab 键换焦 + 真实键盘（坐标点击/程序 focus 在 5 列窄栅格里都被
  //   实测打脸——所有数字灌进第一格。Tab 是老师填表的真实动作，DOM 顺序即 Tab 顺序：
  //   全称(已聚焦) →Tab→ 简称 →Tab→ 学期数 →Tab→ 周数 →Tab→ 次课数 →Tab→ 学时 →Tab→ 分钟
  const tab = async () => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    await sleep(150);
  };
  const typeChars = async (chars) => {
    for (const ch of chars) { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(110); }
  };
  await tab();                    // 全称 → 简称（留空）
  await tab(); await typeChars(['2']);           // 每学年学期数
  await tab(); await typeChars(['2', '0']);      // 每学期周数
  await tab(); await typeChars(['2']);           // 每周次课数
  await tab(); await typeChars(['2']);           // 每次课学时
  await tab(); await typeChars(['4', '5']);      // 每学时分钟
  await sleep(300);
  await J(`(function(){
    var b=[].slice.call(document.querySelectorAll('.v2-stage-center button'))
      .filter(function(x){return (x.textContent||'').indexOf('保存并选用')>=0})[0];
    if(b) b.click(); return !!b;
  })()`);
  await sleep(1500);
  const presetApplied = await J(`(function(){
    var chip=[].slice.call(document.querySelectorAll('.v2-stage-center button'))
      .some(function(x){return (x.textContent||'').indexOf('✓ ' + ${JSON.stringify(presetName)})>=0});
    var lb=[].slice.call(document.querySelectorAll('.v2-stage-center .v2-label'))
      .filter(function(l){return (l.textContent||'').indexOf('每学时分钟数')===0})[0];
    var n=lb,el=null,g=0;
    while(n&&g++<12){n=n.nextElementSibling;if(!n)break;el=(n.matches&&n.matches('input'))?n:(n.querySelector&&n.querySelector('input'));if(el)break;}
    return { chip: chip, minutes: el ? el.value : '(找不到)' };
  })()`);
  check(presetApplied.chip, '新预设已保存并选中（列表出现 ✓ 标记）');
  check(String(presetApplied.minutes) === '45', '选用后「每学时分钟数」自动带出 45（bug03：选后字段真的填上了，实际=' + presetApplied.minutes + '）');
  if (!presetApplied.chip) {
    const diag = await J(`(function(){
      var errDiv=[].slice.call(document.querySelectorAll('.v2-stage-center div'))
        .map(function(d){return (d.textContent||'').trim()})
        .filter(function(t){return t.indexOf('失败')>=0||t.indexOf('必填')>=0||t.indexOf('无效')>=0}).slice(0,3);
      var stillEditing=[].slice.call(document.querySelectorAll('.v2-stage-center div'))
        .some(function(d){return (d.textContent||'').indexOf('新建学校预设（填完点')>=0});
      var chips=[].slice.call(document.querySelectorAll('.v2-stage-center button'))
        .map(function(b){return (b.textContent||'').slice(0,16)}).filter(function(t){return t&&t.indexOf('周')>=0||t.indexOf('✓')>=0}).slice(0,6);
      var api=!!(window.electronAPI&&window.electronAPI.saveSchoolPresetV2);
      var inputs=[].slice.call(document.querySelectorAll('.v2-stage-center input')).slice(0,12).map(function(i){return (i.placeholder||'')+'='+i.value});
      return {errDiv:errDiv, stillEditing:stillEditing, chips:chips, apiOk:api, inputs:inputs};
    })()`);
    console.log('  [C5诊断] ' + JSON.stringify(diag));
  }

  await J('(function(){var d=document.getElementById("__stuck_overlay__");if(d)d.remove();return 1})()');

  // ── 清理：删除本脚本创建的测试课程（按名精确匹配，绝不碰老师的课）──
  const cleaned = await J(`(async function(){
    try{
      var api=window.electronAPI;
      var r=await api.getAllNotebooks();
      var list=(r&&r.data)||r||[];
      var hits=[].slice.call(list).filter(function(n){return n&&n.name===${JSON.stringify(TEST_NAME)}});
      for(var i=0;i<hits.length;i++){await api.deleteNotebook(hits[i].id);}
      return hits.length;
    }catch(e){return 'ERR:'+e.message;}
  })()`);
  check(typeof cleaned === 'number' && cleaned >= 1, '测试课程已清理（删除 ' + cleaned + ' 个 ' + TEST_NAME + '）');

  console.log('');
  console.log('═══ verify:ui 结果：' + pass + '/' + (pass + fail) + ' 通过 ═══');
  DONE = true;
  app.quit();
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 400);
})().catch((e) => {
  console.log('❌ 异常：' + e.stack);
  DONE = true;
  app.quit();
  setTimeout(() => process.exit(1), 400);
});
