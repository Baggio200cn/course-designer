'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core'), { findChromium } = require('../src/server/browser-shim');
const root = path.resolve(__dirname, '..'), pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-visual-'));
  const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject).listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
  const base = `http://127.0.0.1:${port}/yuke`;
  fs.writeFileSync(path.join(data, 'invites.json'), JSON.stringify({ 'YK-INTAKE-A': { name: '首轮普通教师', quotaCNY: 100, disabled: false, createdAt: new Date().toISOString() } }));
  const child = spawn(process.execPath, [...process.execArgv, 'scripts/fixtures/material-intake-audit-http-server.cjs'], { cwd: root, env: { ...process.env, YUKE_DATA_ROOT: data, YUKE_PORT: String(port),
    YUKE_PG_URL: 'pglite://memory', YUKE_WORKER: 'inprocess', YUKE_WORKER_POLL_MS: '50', YUKE_ADMIN_CODES: 'YK-NOBODY' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => child.once('exit', resolve)); let logs = '', browser;
  child.stdout.on('data', value => { logs += value; }); child.stderr.on('data', value => { logs += value; });
  async function request(route, body, cookie = '') {
    const response = await fetch(base + route, { method: body == null ? 'GET' : 'POST', headers: { Cookie: cookie, ...(body == null ? {} : { 'Content-Type': 'application/json' }) }, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { status: response.status, json: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const ipc = async (channel, payload, cookie) => (await request('/api/ipc/' + encodeURIComponent(channel), { args: [payload] }, cookie)).json.__result;
  try {
    let ready;
    for (let attempt = 0; attempt < 160; attempt++) { try { ready = (await request('/healthz')).status === 200; } catch {} if (ready) break; if (child.exitCode != null) throw Error('Fixture exited'); await pause(150); }
    assert(ready);
    const cookie = (await request('/api/login', { code: 'YK-INTAKE-A' })).cookie;
    const created = await ipc('notebook:create', { name: '从 Agent Skills 到个人课程开发工作流', courseMaterials: [] }, cookie);
    assert(created.success,created.error);
    browser = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(15000);
    await page.goto(base + '/login.html'); await page.locator('#code').fill('YK-INTAKE-A'); await page.locator('#go').click();
    const back=page.getByRole('button',{name:/我的课程/});
    await back.or(page.locator('.yk-home-hero')).first().waitFor();
    if (await page.locator('.yk-splash-skip').isVisible()) await page.locator('.yk-splash-skip').click();
    await page.locator('.yk-splash').waitFor({state:'hidden',timeout:13000});
    await pause(1500);
    if(await back.isVisible()) await back.click();
    await page.locator('.yk-home-hero').waitFor();
    await page.locator('.yk-card-body').first().waitFor();
    const sizes=[1440,1024,390];
    async function check(name){
      for(const width of sizes){
        await page.setViewportSize({width,height:width>700?900:844});
        await pause(300);
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
        console.log(name,width,overflow);
        if(process.env.VISUAL_OUT)await page.screenshot({path:path.join(process.env.VISUAL_OUT,name+width+'.png')});
        assert(overflow<=1);
        if(name!=='home'){
          const bottom=await page.locator('.v2-topbar').evaluate(el=>Math.max(...Array.from(el.children,c=>c.getBoundingClientRect().bottom)));
          const top=await page.locator('.yk-conversation-navigation').evaluate(el=>el.getBoundingClientRect().top);
          assert(bottom<=top+1,'toolbar overlaps stage navigation');
        }
        assert.equal(await page.locator('.yk-legal a').getAttribute('href'),'https://beian.miit.gov.cn/');
      }
      await page.setViewportSize({width:1440,height:900});
    }
    await check('home');
    await page.locator('.yk-home-hero button').click();
    await page.locator('.yk-prep-divider').waitFor();
    await check('prep');
    const divider=page.locator('.yk-prep-divider');
    await divider.press('ArrowRight');
    assert.equal(await divider.getAttribute('aria-valuenow'),'40');
    await page.getByRole('button',{name:'课程蓝图',exact:true}).click();
    await page.getByRole('heading',{name:'课程蓝图助手'}).waitFor();
    await check('blueprint');
    assert.deepEqual(errors,[]);
    console.log('PASS teacher visual');
  } catch (error) { console.error(logs.slice(-3500)); throw error; }
  finally { if (browser) await browser.close(); child.kill(); await exited; assert.equal(path.dirname(path.resolve(data)), path.resolve(os.tmpdir())); assert(path.basename(data).startsWith('yuke-visual-')); fs.rmSync(data, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
